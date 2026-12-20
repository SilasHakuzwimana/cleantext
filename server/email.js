/**
 * Builds the contact-form email as an RFC 5322 / MIME message.
 *
 * Header-injection defence, in three layers:
 *   1. every visitor-supplied header value is passed through headerText(), which
 *      removes CR, LF and all other control characters;
 *   2. non-ASCII or special characters are sent as RFC 2047 encoded-words, so a
 *      value can never start a new header line;
 *   3. the body is base64-encoded, so it cannot end the DATA section or add headers.
 * The recipient never comes from the visitor: it is set by server configuration.
 */

const enc = new TextEncoder();

/** Base64 of the UTF-8 bytes of a string (works in Workers and Node). */
export function b64(str) {
  const bytes = enc.encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Single-line, control-character-free text for use in a header. */
export function headerText(s, max = 200) {
  return String(s ?? "")
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * RFC 2047 encoding for a header value. Plain printable ASCII without
 * characters that have meaning in address headers is left as is; anything
 * else becomes one or more =?UTF-8?B?...?= words of at most 75 characters.
 */
export function encodeWord(s, { phrase = false } = {}) {
  const t = headerText(s);
  const safe = phrase ? /^[A-Za-z0-9 .'_-]*$/ : /^[\x20-\x7E]*$/;
  if (safe.test(t) && !t.includes("=?")) return t;
  const words = [];
  let chunk = "";
  for (const ch of t) {
    // 45 UTF-8 bytes -> 60 base64 chars -> 72-char encoded word.
    if (enc.encode(chunk + ch).length > 45) { words.push(chunk); chunk = ""; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${b64(w)}?=`).join("\r\n ");
}

/** Wrap base64 text at 76 characters per line, as MIME requires. */
function wrap76(s) {
  return s.replace(/.{1,76}/g, "$&\r\n").replace(/\r\n$/, "");
}

/** UTC date in a readable form, e.g. "2026-12-20 14:05:09 UTC". */
export function utcStamp(date) {
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

/** The plain-text body of the notification. Visitor text is included verbatim. */
export function buildBody({ name, email, subject, message }, { siteName, siteUrl, date }) {
  return [
    `New message from the ${siteName} contact form`,
    "",
    `Name:     ${name}`,
    `Email:    ${email}`,
    `Subject:  ${subject}`,
    `Sent:     ${utcStamp(date)}`,
    `Website:  ${siteName} (${siteUrl})`,
    "",
    "Message:",
    "----------------------------------------",
    message.replace(/\r\n?/g, "\n"),
    "----------------------------------------",
    "",
    "Press Reply to answer the sender: Reply-To is set to their address.",
    "This message was sent automatically. The sender's address is not verified.",
  ].join("\n");
}

/**
 * Full message source with CRLF line endings, ready for SMTP DATA.
 * `from` and `to` are trusted configuration values; `values` came from the visitor.
 */
export function buildMessage(values, { from, fromName, to, siteName, siteUrl, date = new Date(), messageId }) {
  const subject = `[${siteName} contact] ${headerText(values.subject, 150)}`;
  const body = buildBody(values, { siteName, siteUrl, date });
  const host = (() => { try { return new URL(siteUrl).hostname; } catch { return "localhost"; } })();
  const id = messageId || `${crypto.randomUUID()}@${host}`;
  const headers = [
    `From: ${encodeWord(fromName, { phrase: true })} <${from}>`,
    `To: <${to}>`,
    `Reply-To: ${encodeWord(values.name, { phrase: true })} <${headerText(values.email, 254)}>`,
    `Subject: ${encodeWord(subject)}`,
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${id}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "Auto-Submitted: auto-generated",
    "X-CleanText-Form: contact",
  ];
  return { subject, body, raw: `${headers.join("\r\n")}\r\n\r\n${wrap76(b64(body))}\r\n` };
}
