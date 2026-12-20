/**
 * In-memory fake SMTP server with the same socket interface as Cloudflare's
 * connect(). Used by the unit tests and by `node scripts/serve.mjs --mock-email`.
 * It never sends anything: accepted messages are pushed to `outbox`.
 *   fakeConnect({ outbox, failAt: "AUTH" })  makes the given command fail.
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

export function fakeConnect({ outbox = [], failAt = null, log = [], password = null } = {}) {
  return function connect(address, options = {}) {
    log.push({ event: "connect", address, options });
    let controller;
    const readable = new ReadableStream({ start(c) { controller = c; } });
    const say = (s) => controller.enqueue(enc.encode(`${s}\r\n`));
    let inData = false;
    let data = "";
    let buf = "";
    const env = { from: null, to: [] };
    const fail = (cmd) => failAt && cmd.toUpperCase().startsWith(failAt);

    function handle(line) {
      if (inData) {
        if (line === ".") {
          inData = false;
          if (failAt === "MESSAGE") { say("552 5.3.4 Message too big"); return; }
          outbox.push({ ...env, raw: data.replace(/^\.\./gm, ".") });
          data = "";
          say("250 2.0.0 OK queued");
        } else data += `${line}\r\n`;
        return;
      }
      log.push({ event: "command", line: line.startsWith("AUTH") ? "AUTH ***" : line });
      const cmd = line.split(" ")[0].toUpperCase();
      if (fail(cmd)) { say(cmd === "AUTH" ? "535 5.7.8 Username and Password not accepted" : "550 5.0.0 Rejected"); return; }
      switch (cmd) {
        case "EHLO": say("250-fake.smtp at your service"); say("250-AUTH LOGIN PLAIN"); say("250-STARTTLS"); say("250 8BITMIME"); break;
        case "STARTTLS": say("220 2.0.0 Ready to start TLS"); break;
        case "AUTH": {
          const [, , b64] = line.split(" ");
          const [, user, pass] = atob(b64).split("\u0000");
          env.auth = { user };
          if (password !== null && pass !== password) say("535 5.7.8 Username and Password not accepted");
          else say("235 2.7.0 Accepted");
          break;
        }
        case "MAIL": env.from = line.match(/<(.*)>/)[1]; say("250 2.1.0 OK"); break;
        case "RCPT": env.to.push(line.match(/<(.*)>/)[1]); say("250 2.1.5 OK"); break;
        case "DATA": inData = true; say("354 Go ahead"); break;
        case "QUIT": say("221 2.0.0 Bye"); controller.close(); break;
        default: say("502 5.5.1 Unrecognized command");
      }
    }

    const writable = new WritableStream({
      write(chunk) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf("\r\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); handle(l); }
      },
    });
    const socket = {
      readable, writable, opened: Promise.resolve(),
      close: async () => { try { controller.close(); } catch { /* closed */ } },
      startTls() { log.push({ event: "startTls" }); return socket; },
    };
    queueMicrotask(() => { if (failAt === "GREETING") say("421 Service not available"); else say("220 fake.smtp ESMTP ready"); });
    return socket;
  };
}
