import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handleContact, validateSubmission, _resetMemory, LIMITS } from "../server/contact.js";
import { buildMessage, encodeWord, headerText } from "../server/email.js";
import { sendSmtp, dataBlock, SmtpError } from "../server/smtp.js";
import { sendViaAppsScript } from "../server/apps-script.js";
import { fakeConnect } from "../scripts/lib/fake-smtp.mjs";
import { randomBytes } from "node:crypto";

// No credentials in source: throwaway values generated for each test run.
const randLetters = (n) => Array.from(randomBytes(n), (b) => String.fromCharCode(97 + (b % 26))).join("");
const FAKE_PASS = randLetters(16);
const FAKE_PASS_SPACED = FAKE_PASS.match(/.{4}/g).join(" ");
const FAKE_SECRET = randLetters(32);

const ORIGIN = "https://cleantext-test.pages.dev";
const NOW = 1_800_000_000_000;
const ENV = { CONTACT_EMAIL: "owner@example.com", SMTP_USER: "site@example.com", SMTP_PASSWORD: FAKE_PASS_SPACED };
const GOOD = { name: "Ann Example", email: "ann@example.com", subject: "Bug report", message: "The copy button did nothing on my phone.", started: NOW - 20000 };

let ipCounter = 0;
function req(body, { origin = ORIGIN, type = "application/json", method = "POST", ip } = {}) {
  const headers = { "CF-Connecting-IP": ip || `203.0.113.${++ipCounter % 250}` };
  if (origin) headers.Origin = origin;
  if (type) headers["Content-Type"] = type;
  return new Request(`${ORIGIN}/api/contact`, { method, headers, body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined });
}
async function call(body, opts = {}, env = ENV, smtp = {}) {
  const outbox = [];
  const log = [];
  const res = await handleContact(req(body, opts), env, { connect: fakeConnect({ outbox, log, ...smtp }), now: () => NOW, fetch: smtp.fetch });
  return { res, data: await res.json(), outbox, log };
}
const bodyOf = (raw) => Buffer.from(raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");
const headersOf = (raw) => raw.split("\r\n\r\n")[0];

beforeEach(() => _resetMemory());

test("valid submission is emailed to the configured recipient with all required details", async () => {
  const { res, data, outbox, log } = await call(GOOD);
  assert.equal(res.status, 200);
  assert.deepEqual(data, { ok: true });
  assert.equal(outbox.length, 1);
  const m = outbox[0];
  assert.deepEqual(m.to, ["owner@example.com"]);
  assert.equal(m.from, "site@example.com");
  assert.equal(m.auth.user, "site@example.com");
  const h = headersOf(m.raw);
  assert.match(h, /^Reply-To: Ann Example <ann@example\.com>$/m);
  assert.match(h, /^Subject: \[CleanText contact\] Bug report$/m);
  assert.match(h, /^Content-Transfer-Encoding: base64$/m);
  const b = bodyOf(m.raw);
  for (const s of ["Name:     Ann Example", "Email:    ann@example.com", "Subject:  Bug report", "Sent:     2027-01-15 08:00:00 UTC", "Website:  CleanText (https://cleantext-test.pages.dev)", "The copy button did nothing on my phone."]) {
    assert.ok(b.includes(s), `body includes ${s}`);
  }
  // TLS from the start on port 465; the password is never logged
  assert.deepEqual(log[0].address, { hostname: "smtp.gmail.com", port: 465 });
  assert.equal(log[0].options.secureTransport, "on");
  assert.ok(!JSON.stringify(log).includes(FAKE_PASS.slice(0, 4)), "password not logged by the test server either");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
});

test("App Password with spaces is sent without spaces; port 587 uses STARTTLS", async () => {
  const { res, log } = await call(GOOD, {}, { ...ENV, SMTP_PORT: "587" }, { password: FAKE_PASS });
  assert.equal(res.status, 200);
  assert.equal(log[0].options.secureTransport, "starttls");
  assert.ok(log.some((e) => e.event === "startTls"));
  const cmds = log.filter((e) => e.event === "command").map((e) => e.line);
  assert.deepEqual(cmds.slice(0, 3), ["EHLO cleantext-test.pages.dev", "STARTTLS", "EHLO cleantext-test.pages.dev"]);
});

test("missing name, invalid email, empty message and too-long message are rejected with field errors", async () => {
  const cases = [
    [{ ...GOOD, name: "  " }, "name"],
    [{ ...GOOD, email: "not-an-email" }, "email"],
    [{ ...GOOD, email: "a@b" }, "email"],
    [{ ...GOOD, email: "ann@example.com\r\nBcc: victim@example.com" }, "email"],
    [{ ...GOOD, subject: "" }, "subject"],
    [{ ...GOOD, message: "" }, "message"],
    [{ ...GOOD, message: "short" }, "message"],
    [{ ...GOOD, message: "x".repeat(LIMITS.message + 1) }, "message"],
    [{ ...GOOD, name: "n".repeat(LIMITS.name + 1) }, "name"],
    [{ ...GOOD, message: "Buy now http://a.example http://b.example http://c.example http://d.example http://e.example http://f.example" }, "message"],
  ];
  for (const [body, field] of cases) {
    const { res, data, outbox } = await call(body);
    assert.equal(res.status, 400, field);
    assert.ok(data.fields[field], `error for ${field}`);
    assert.equal(outbox.length, 0);
  }
});

test("header injection through name and subject is neutralised", async () => {
  const { res, outbox } = await call({ ...GOOD, name: "Eve\r\nBcc: victim@example.com", subject: "Hello\nBcc: victim@example.com\r\nX-Evil: 1" });
  assert.equal(res.status, 200);
  const h = headersOf(outbox[0].raw);
  assert.deepEqual(outbox[0].to, ["owner@example.com"], "only the configured recipient");
  assert.ok(!/^Bcc:/mi.test(h) && !/^X-Evil:/mi.test(h), "no injected header lines");
  for (const line of h.split("\r\n")) assert.ok(/^[A-Za-z-]+: |^ =\?UTF-8\?B\?/.test(line), `well-formed header line: ${line}`);
});

test("HTML/script in the message is sent as plain text only", async () => {
  const msg = '<script>alert(1)</script> <img src=x onerror=alert(2)> "quotes" & ampersands';
  const { outbox } = await call({ ...GOOD, message: msg });
  assert.ok(bodyOf(outbox[0].raw).includes(msg));
  assert.match(headersOf(outbox[0].raw), /Content-Type: text\/plain; charset=UTF-8/);
});

test("Unicode names, subjects and messages survive", async () => {
  const { outbox } = await call({ ...GOOD, name: "Élodie Ngabo", subject: "Igitekerezo – café ☕", message: "Murakoze cyane! Привет 👋🏽 naïve" });
  const h = headersOf(outbox[0].raw);
  assert.match(h, /^Reply-To: =\?UTF-8\?B\?/m);
  assert.match(h, /^Subject: =\?UTF-8\?B\?/m);
  assert.ok(bodyOf(outbox[0].raw).includes("Murakoze cyane! Привет 👋🏽 naïve"));
});

test("honeypot: bots get a success response but nothing is sent", async () => {
  const { res, data, outbox, log } = await call({ ...GOOD, website: "http://spam.example" });
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.equal(outbox.length, 0);
  assert.equal(log.length, 0, "no SMTP connection opened");
});

test("submissions faster than 3 seconds, or without a start time, are refused", async () => {
  assert.equal((await call({ ...GOOD, started: NOW - 1000 })).res.status, 400);
  const { started, ...noStart } = GOOD;
  assert.equal((await call(noStart)).res.status, 400);
});

test("identical repeated submission is sent once only", async () => {
  const outbox = [];
  const deps = { connect: fakeConnect({ outbox }), now: () => NOW };
  const r1 = await handleContact(req(GOOD, { ip: "198.51.100.1" }), ENV, deps);
  const r2 = await handleContact(req(GOOD, { ip: "198.51.100.1" }), ENV, deps);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).duplicate, true);
  assert.equal(outbox.length, 1);
});

test("rate limit: the 4th message from one address within 10 minutes is refused", async () => {
  const outbox = [];
  const deps = { connect: fakeConnect({ outbox }), now: () => NOW };
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    const r = await handleContact(req({ ...GOOD, message: `Message number ${i} for the rate test.` }, { ip: "198.51.100.9" }), ENV, deps);
    statuses.push(r.status);
  }
  assert.deepEqual(statuses, [200, 200, 200, 429]);
  assert.equal(outbox.length, 3);
  // a different address is not affected
  const other = await handleContact(req({ ...GOOD, message: "Another visitor writes in." }, { ip: "198.51.100.10" }), ENV, deps);
  assert.equal(other.status, 200);
});

test("optional KV rate limit is used when bound", async () => {
  const store = new Map();
  const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } };
  const deps = { connect: fakeConnect({}), now: () => NOW };
  for (let i = 0; i < 3; i++) await handleContact(req({ ...GOOD, message: `KV message ${i} goes here.` }, { ip: "192.0.2.7" }), { ...ENV, CONTACT_RATE_KV: kv }, deps);
  assert.equal([...store.values()][0], "3");
  assert.ok(![...store.keys()][0].includes("192.0.2.7"), "IP is stored hashed");
  _resetMemory(); // simulate a different Cloudflare server: memory empty, KV remembers
  const r = await handleContact(req({ ...GOOD, message: "KV message 4 goes here." }, { ip: "192.0.2.7" }), { ...ENV, CONTACT_RATE_KV: kv }, deps);
  assert.equal(r.status, 429);
});

test("requests from other websites, wrong methods and wrong formats are refused", async () => {
  assert.equal((await call(GOOD, { origin: "https://evil.example" })).res.status, 403);
  assert.equal((await call(GOOD, { origin: null })).res.status, 403);
  assert.equal((await call(GOOD, { type: "text/plain" })).res.status, 415);
  assert.equal((await call(GOOD, { method: "GET" })).res.status, 405);
  assert.equal((await call("{not json", {})).res.status, 400);
  assert.equal((await call("[1,2]", {})).res.status, 400);
  assert.equal((await call("x".repeat(LIMITS.body + 10), {})).res.status, 413);
  // ALLOWED_ORIGINS adds e.g. a custom domain
  assert.equal((await call(GOOD, { origin: "https://www.example.org" }, { ...ENV, ALLOWED_ORIGINS: "https://www.example.org/" })).res.status, 200);
});

test("failed email delivery returns a safe error without secrets and allows a retry", async () => {
  const errors = [];
  const orig = console.error;
  console.error = (m) => errors.push(String(m));
  try {
    for (const failAt of ["AUTH", "RCPT", "MESSAGE", "GREETING"]) {
      _resetMemory();
      const { res, data } = await call(GOOD, {}, ENV, { failAt });
      assert.equal(res.status, 502, failAt);
      assert.equal(data.error, "Sorry, your message could not be sent right now. Please try again later.");
      assert.ok(!JSON.stringify(data).includes(FAKE_PASS.slice(0, 4)));
    }
  } finally { console.error = orig; }
  assert.ok(errors.some((e) => /smtp delivery failed at AUTH \(535\)/.test(e)), errors.join("\n"));
  assert.ok(errors.every((e) => !e.includes(FAKE_PASS.slice(0, 4)) && !/ann@example|Ann Example/.test(e)), "logs contain no secrets or visitor data");
  // after a failure the same message can be sent again
  _resetMemory();
  const outbox = [];
  const deps = { connect: fakeConnect({ outbox, failAt: "AUTH" }), now: () => NOW };
  console.error = () => {};
  try { await handleContact(req(GOOD, { ip: "198.51.100.77" }), ENV, deps); } finally { console.error = orig; }
  const ok = await handleContact(req(GOOD, { ip: "198.51.100.77" }), ENV, { connect: fakeConnect({ outbox }), now: () => NOW });
  assert.equal(ok.status, 200);
  assert.equal(outbox.length, 1);
});

test("missing configuration gives 503 and a generic message", async () => {
  const orig = console.error; console.error = () => {};
  try {
    const { res, data } = await call(GOOD, {}, { CONTACT_EMAIL: "owner@example.com" });
    assert.equal(res.status, 503);
    assert.match(data.error, /not available/);
    assert.equal((await call({ ...GOOD, message: "Port check message here." }, {}, { ...ENV, SMTP_PORT: "25" })).res.status, 503);
  } finally { console.error = orig; }
});

test("SMTP timeout is reported as a failure", async () => {
  const silent = () => ({ readable: new ReadableStream(), writable: new WritableStream(), close: async () => {} });
  await assert.rejects(
    sendSmtp({ connect: silent, host: "h", port: 465, user: "u@x.y", pass: FAKE_PASS, from: "u@x.y", to: "o@x.y", raw: "x", timeoutMs: 50 }),
    (e) => e instanceof SmtpError && e.stage === "timeout");
});

test("DATA block: dot-stuffing and CRLF", () => {
  assert.equal(dataBlock("a\n.b\r\n..c"), "a\r\n..b\r\n...c\r\n.\r\n");
});

test("encodeWord / headerText", () => {
  assert.equal(headerText("a\r\nb\u0000c\u2028d"), "a b c d");
  assert.equal(encodeWord("Plain subject: ok"), "Plain subject: ok");
  assert.match(encodeWord('Name "with" quotes', { phrase: true }), /^=\?UTF-8\?B\?/);
  const long = encodeWord("é".repeat(100));
  for (const w of long.split("\r\n ")) assert.ok(w.length <= 75, `encoded word ≤ 75: ${w.length}`);
  const decoded = long.split("\r\n ").map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8")).join("");
  assert.equal(decoded, "é".repeat(100));
});

test("validateSubmission trims and strips control characters", () => {
  const { values, fields } = validateSubmission({ name: "  Ann\u0007  ", email: " ann@example.com ", subject: "Hi\tthere", message: "Line one\r\nLine two\u0000 " });
  assert.deepEqual(fields, {});
  assert.deepEqual(values, { name: "Ann", email: "ann@example.com", subject: "Hi there", message: "Line one\nLine two" });
  assert.ok(Object.keys(validateSubmission({ name: 5, email: {}, subject: [], message: null }).fields).length === 4);
});

test("buildMessage: base64 body lines are at most 76 characters", () => {
  const { raw } = buildMessage({ ...GOOD, message: "word ".repeat(1000) }, { from: "a@b.co", fromName: "Site", to: "c@d.co", siteName: "CleanText", siteUrl: ORIGIN, date: new Date(NOW) });
  for (const line of raw.split("\r\n\r\n")[1].split("\r\n")) assert.ok(line.length <= 76);
});

test("Apps Script transport: posts message and secret, checks the reply", async () => {
  const calls = [];
  const fetchOk = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response('{"ok":true}', { status: 200 }); };
  const env = { CONTACT_TRANSPORT: "apps-script", APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfy-test_123/exec", APPS_SCRIPT_SECRET: FAKE_SECRET };
  const { res } = await call(GOOD, {}, env, { fetch: fetchOk });
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.replyTo, "ann@example.com");
  assert.equal(calls[0].body.secret, FAKE_SECRET);
  assert.match(calls[0].body.body, /The copy button did nothing/);
  const orig = console.error; console.error = () => {};
  try {
    const bad = async () => new Response('{"ok":false,"error":"unauthorized"}', { status: 200 });
    assert.equal((await call({ ...GOOD, message: "Second message for failure." }, {}, env, { fetch: bad })).res.status, 502);
    await assert.rejects(sendViaAppsScript({ fetch: fetchOk, url: "https://evil.example/exec", secret: FAKE_SECRET }));
  } finally { console.error = orig; }
});

test("verifyOnly signs in and disconnects without sending a message", async () => {
  const outbox = [];
  const log = [];
  const r = await sendSmtp({ connect: fakeConnect({ outbox, log }), host: "h", port: 465, user: "u@x.y", pass: FAKE_PASS, from: "u@x.y", to: "o@x.y", raw: "x", verifyOnly: true });
  assert.equal(r.verified, true);
  assert.equal(outbox.length, 0);
  assert.ok(!log.some((e) => e.line && /^(MAIL|RCPT|DATA)/.test(e.line)));
});
