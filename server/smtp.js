/**
 * Minimal SMTP client for Cloudflare Workers / Pages Functions TCP sockets
 * (`connect()` from "cloudflare:sockets"). No dependencies.
 *
 * Supports exactly what Gmail needs:
 *   - port 465 with TLS from the start   (secure: "on")       <- default
 *   - port 587 with STARTTLS             (secure: "starttls")
 *   - AUTH PLAIN with an App Password, one recipient, one message.
 * TLS is always required when used through handleContact(); "off" exists only
 * so the protocol can be unit-tested against a local fake server.
 *
 * Errors never contain the password: only the SMTP stage and reply code.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export class SmtpError extends Error {
  constructor(stage, code, detail = "") {
    super(`SMTP ${stage} failed${code ? ` (${code})` : ""}${detail ? `: ${detail}` : ""}`);
    this.name = "SmtpError";
    this.stage = stage;
    this.code = code;
  }
}

function base64Utf8(s) {
  const bytes = enc.encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Reads CRLF-terminated SMTP replies (including multi-line "250-..." replies). */
class ReplyReader {
  constructor(readable) {
    this.reader = readable.getReader();
    this.buf = "";
  }
  async line() {
    for (;;) {
      const i = this.buf.indexOf("\n");
      if (i >= 0) {
        const l = this.buf.slice(0, i).replace(/\r$/, "");
        this.buf = this.buf.slice(i + 1);
        return l;
      }
      if (this.buf.length > 64 * 1024) throw new SmtpError("read", 0, "reply too long");
      const { value, done } = await this.reader.read();
      if (done) throw new SmtpError("read", 0, "connection closed by server");
      this.buf += dec.decode(value, { stream: true });
    }
  }
  async reply() {
    const lines = [];
    for (;;) {
      const l = await this.line();
      if (!/^\d{3}[ -]/.test(l) && !/^\d{3}$/.test(l)) throw new SmtpError("read", 0, "malformed reply");
      lines.push(l);
      if (l[3] !== "-") return { code: Number(l.slice(0, 3)), lines };
    }
  }
  release() { try { this.reader.releaseLock(); } catch { /* already released */ } }
}

/** Dot-stuffing and CRLF normalisation for the DATA section. */
export function dataBlock(raw) {
  const body = raw.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
  return body.endsWith("\r\n") ? `${body}.\r\n` : `${body}\r\n.\r\n`;
}

function assertAddress(a, what) {
  if (typeof a !== "string" || !/^[^\s<>@]+@[^\s<>@]+$/.test(a)) throw new SmtpError("config", 0, `invalid ${what} address`);
}

/**
 * Send one message.
 * @param {object} p
 * @param {Function} p.connect   connect() from cloudflare:sockets (or a compatible test double)
 * @param {string}   p.host      e.g. smtp.gmail.com
 * @param {number}   p.port      465 or 587
 * @param {"on"|"starttls"|"off"} p.secure
 * @param {string}   p.user      full Gmail address
 * @param {string}   p.pass      Gmail App Password
 * @param {string}   p.from      envelope sender (normally the same as user)
 * @param {string}   p.to        recipient
 * @param {string}   p.raw       complete message source (see email.js)
 * @param {string}   [p.helo]    name sent in EHLO
 * @param {number}   [p.timeoutMs]
 * @param {boolean}  [p.verifyOnly]  sign in, then disconnect without sending (credential check)
 */
export async function sendSmtp({ connect, host, port, secure = "on", user, pass, from, to, raw, helo = "localhost", timeoutMs = 20000, verifyOnly = false }) {
  assertAddress(from, "sender");
  assertAddress(to, "recipient");
  if (!user || !pass) throw new SmtpError("config", 0, "missing credentials");
  if (/[\r\n]/.test(helo)) throw new SmtpError("config", 0, "invalid helo");

  let socket = connect({ hostname: host, port }, { secureTransport: secure === "starttls" ? "starttls" : secure, allowHalfOpen: false });
  let reader = new ReplyReader(socket.readable);
  let writer = socket.writable.getWriter();
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new SmtpError("timeout", 0, `no answer within ${timeoutMs} ms`)), timeoutMs); });

  const send = (line) => writer.write(enc.encode(`${line}\r\n`));
  const expect = async (stage, ok) => {
    const r = await reader.reply();
    if (!ok.includes(r.code)) throw new SmtpError(stage, r.code);
    return r;
  };
  const cmd = async (stage, line, ok) => { await send(line); return expect(stage, ok); };

  const run = async () => {
    await expect("greeting", [220]);
    let ehlo = await cmd("EHLO", `EHLO ${helo}`, [250]);

    if (secure === "starttls") {
      if (!ehlo.lines.some((l) => /^250[ -]STARTTLS\b/i.test(l))) throw new SmtpError("STARTTLS", 0, "server does not offer STARTTLS");
      await cmd("STARTTLS", "STARTTLS", [220]);
      reader.release();
      writer.releaseLock();
      socket = socket.startTls(); // the plain socket is closed; continue on the TLS one
      reader = new ReplyReader(socket.readable);
      writer = socket.writable.getWriter();
      ehlo = await cmd("EHLO", `EHLO ${helo}`, [250]);
    }

    // AUTH PLAIN: authorization id (empty), user, password. Never logged.
    await cmd("AUTH", `AUTH PLAIN ${base64Utf8(`\u0000${user}\u0000${pass}`)}`, [235]);
    if (verifyOnly) {
      try { await send("QUIT"); await reader.reply(); } catch { /* signed in successfully */ }
      return { accepted: false, verified: true };
    }
    await cmd("MAIL FROM", `MAIL FROM:<${from}>`, [250]);
    await cmd("RCPT TO", `RCPT TO:<${to}>`, [250, 251]);
    await cmd("DATA", "DATA", [354]);
    await writer.write(enc.encode(dataBlock(raw)));
    const accepted = await expect("message", [250]);
    try { await send("QUIT"); await reader.reply(); } catch { /* the message is already accepted */ }
    return { accepted: true, reply: accepted.lines[accepted.lines.length - 1] };
  };

  try {
    return await Promise.race([run(), timeout]);
  } catch (e) {
    if (e instanceof SmtpError) throw e;
    throw new SmtpError("connection", 0, e && e.message ? String(e.message).slice(0, 120) : "unknown error");
  } finally {
    clearTimeout(timer);
    try { reader.release(); } catch { /* ignore */ }
    try { writer.releaseLock(); } catch { /* ignore */ }
    try { await socket.close(); } catch { /* ignore */ }
  }
}
