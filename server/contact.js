/**
 * POST /api/contact: validates a contact-form submission and emails it to the
 * site owner. Runtime-independent: the Cloudflare entry point
 * (functions/api/contact.js) passes in connect(), fetch() and the clock, so the
 * same code is unit-tested in Node.
 *
 * Configuration (Cloudflare Pages → Settings → Variables and Secrets):
 *   CONTACT_EMAIL       recipient (your Gmail address)                 required
 *   CONTACT_TRANSPORT   "smtp" (default) or "apps-script"
 *   SMTP_HOST           default smtp.gmail.com
 *   SMTP_PORT           465 (TLS, default) or 587 (STARTTLS)
 *   SMTP_USER           Gmail address that signs in                    required for smtp
 *   SMTP_PASSWORD       Gmail App Password (Encrypt!)                  required for smtp
 *   APPS_SCRIPT_URL     web-app URL                                     required for apps-script
 *   APPS_SCRIPT_SECRET  shared secret (Encrypt!)                        required for apps-script
 *   SITE_NAME           default "CleanText"
 *   ALLOWED_ORIGINS     extra allowed origins, comma-separated (e.g. a custom domain)
 *   CONTACT_RATE_KV     optional KV namespace binding for rate limiting across servers
 */
import { buildMessage } from "./email.js";
import { sendSmtp } from "./smtp.js";
import { sendViaAppsScript } from "./apps-script.js";

export const LIMITS = { name: 100, email: 254, subject: 150, message: 5000, body: 32 * 1024, links: 5 };
export const MIN_MESSAGE = 10;
export const MIN_FILL_MS = 3000;
export const RATE = { max: 3, windowMs: 10 * 60 * 1000 };
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
// Control characters other than tab and newline are never legitimate in a message.
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const SECURITY_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

export function json(status, data, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...SECURITY_HEADERS, ...extra } });
}

/** Validate and normalise visitor input. Returns { values, fields } where fields holds per-field errors. */
export function validateSubmission(body) {
  const str = (v) => (typeof v === "string" ? v : "");
  const values = {
    name: str(body.name).replace(CONTROL_RE, "").replace(/\s+/g, " ").trim(),
    email: str(body.email).trim(),
    subject: str(body.subject).replace(CONTROL_RE, "").replace(/\s+/g, " ").trim(),
    message: str(body.message).replace(/\r\n?/g, "\n").replace(CONTROL_RE, "").trim(),
  };
  const fields = {};
  if (!values.name) fields.name = "Please enter your name.";
  else if (values.name.length > LIMITS.name) fields.name = `Please keep your name under ${LIMITS.name} characters.`;
  if (!values.email) fields.email = "Please enter your email address, so we can reply.";
  else if (values.email.length > LIMITS.email || !EMAIL_RE.test(values.email)) fields.email = "Please enter a valid email address.";
  if (!values.subject) fields.subject = "Please enter a subject.";
  else if (values.subject.length > LIMITS.subject) fields.subject = `Please keep the subject under ${LIMITS.subject} characters.`;
  if (!values.message) fields.message = "Please write a message.";
  else if (values.message.length < MIN_MESSAGE) fields.message = `Please write at least ${MIN_MESSAGE} characters.`;
  else if (values.message.length > LIMITS.message) fields.message = `Your message is too long. The limit is ${LIMITS.message} characters.`;
  else if ((values.message.match(/https?:\/\/|www\./gi) || []).length > LIMITS.links) fields.message = `Please include no more than ${LIMITS.links} links.`;
  return { values, fields };
}

/* ---------- rate limiting ---------- */
// Per-server memory: best effort only, because Cloudflare runs many separate
// instances. Bind a KV namespace as CONTACT_RATE_KV for a shared counter.
const memory = new Map();
export function _resetMemory() { memory.clear(); recent.clear(); }

async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function rateLimited(key, env, now) {
  // In memory
  const hits = (memory.get(key) || []).filter((t) => now - t < RATE.windowMs);
  if (hits.length >= RATE.max) { memory.set(key, hits); return true; }
  hits.push(now);
  memory.set(key, hits);
  if (memory.size > 5000) memory.delete(memory.keys().next().value);
  // In KV (optional). Eventually consistent, so it is a limit, not a guarantee.
  const kv = env.CONTACT_RATE_KV;
  if (kv && typeof kv.get === "function") {
    try {
      const kvKey = `rl:${key}`;
      const n = Number(await kv.get(kvKey)) || 0;
      if (n >= RATE.max) return true;
      await kv.put(kvKey, String(n + 1), { expirationTtl: Math.ceil(RATE.windowMs / 1000) });
    } catch { /* KV problems must not block genuine messages */ }
  }
  return false;
}

// Identical messages within the window are accepted once only (double submits, retries).
const recent = new Map();
function isDuplicate(fp, now) {
  for (const [k, t] of recent) if (now - t > RATE.windowMs) recent.delete(k);
  if (recent.has(fp)) return true;
  recent.set(fp, now);
  return false;
}

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  const own = new URL(request.url).origin;
  const extra = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
  return origin === own || extra.includes(origin);
}

const log = (msg) => console.error(`contact: ${msg}`); // shows in Cloudflare real-time logs; never includes visitor data or secrets

/**
 * @param {Request} request
 * @param {object} env   environment variables, secrets and bindings
 * @param {{connect?: Function, fetch?: Function, now?: () => number}} deps
 */
export async function handleContact(request, env = {}, deps = {}) {
  const now = (deps.now || Date.now)();
  if (request.method !== "POST") return json(405, { ok: false, error: "Method not allowed." }, { Allow: "POST" });
  if (!allowedOrigin(request, env)) return json(403, { ok: false, error: "Please send the form from the CleanText contact page." });
  if (!/^application\/json\b/i.test(request.headers.get("Content-Type") || "")) return json(415, { ok: false, error: "Unsupported request format." });
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > LIMITS.body) return json(413, { ok: false, error: "Your message is too long." });

  let body;
  try {
    const text = await request.text();
    if (text.length > LIMITS.body) return json(413, { ok: false, error: "Your message is too long." });
    body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
  } catch {
    return json(400, { ok: false, error: "The form data could not be read. Please reload the page and try again." });
  }

  // Honeypot: real visitors never see this field. Pretend success so bots learn nothing.
  if (typeof body.website === "string" && body.website.trim() !== "") return json(200, { ok: true });

  const { values, fields } = validateSubmission(body);
  if (Object.keys(fields).length) return json(400, { ok: false, error: "Please correct the highlighted fields.", fields });

  const started = Number(body.started);
  if (!Number.isFinite(started) || now - started < MIN_FILL_MS) {
    return json(400, { ok: false, error: "That was very fast. Please wait a few seconds and send the form again." });
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await rateLimited(await sha256Hex(`cleantext-rl:${ip}`), env, now)) {
    return json(429, { ok: false, error: "You have sent several messages in a short time. Please wait 10 minutes and try again." }, { "Retry-After": "600" });
  }
  const fingerprint = await sha256Hex(JSON.stringify(values));
  if (isDuplicate(fingerprint, now)) return json(200, { ok: true, duplicate: true });

  const siteName = String(env.SITE_NAME || "CleanText").slice(0, 60);
  const siteUrl = new URL(request.url).origin;
  const transport = String(env.CONTACT_TRANSPORT || "smtp").toLowerCase();
  const notConfigured = () => json(503, { ok: false, error: "The contact form is not available at the moment. Please try again later." });

  try {
    if (transport === "apps-script") {
      if (!env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_SECRET) { log("apps-script transport selected but APPS_SCRIPT_URL / APPS_SCRIPT_SECRET missing"); return notConfigured(); }
      const msg = buildMessage(values, { from: "noreply@invalid.invalid", fromName: `${siteName} contact form`, to: "owner@invalid.invalid", siteName, siteUrl, date: new Date(now) });
      await sendViaAppsScript({
        fetch: deps.fetch || fetch, url: env.APPS_SCRIPT_URL, secret: env.APPS_SCRIPT_SECRET,
        replyTo: values.email, replyName: values.name, subject: msg.subject, body: msg.body,
      });
    } else {
      const to = String(env.CONTACT_EMAIL || "").trim();
      const user = String(env.SMTP_USER || "").trim();
      if (!to || !user || !env.SMTP_PASSWORD || !deps.connect) { log("smtp transport selected but CONTACT_EMAIL / SMTP_USER / SMTP_PASSWORD missing"); return notConfigured(); }
      const port = Number(env.SMTP_PORT || 465);
      if (port !== 465 && port !== 587) { log("SMTP_PORT must be 465 or 587"); return notConfigured(); }
      const msg = buildMessage(values, { from: user, fromName: `${siteName} contact form`, to, siteName, siteUrl, date: new Date(now) });
      await sendSmtp({
        connect: deps.connect,
        host: String(env.SMTP_HOST || "smtp.gmail.com").trim(),
        port,
        secure: port === 465 ? "on" : "starttls",
        user,
        // App Passwords are shown in four groups separated by spaces; Gmail expects them without.
        pass: String(env.SMTP_PASSWORD).replace(/\s+/g, ""),
        from: user,
        to,
        raw: msg.raw,
        helo: new URL(request.url).hostname,
      });
    }
  } catch (e) {
    recent.delete(fingerprint); // let the visitor retry the same message after a failure
    log(`${transport} delivery failed at ${e && e.stage ? e.stage : "unknown"}${e && e.code ? ` (${e.code})` : ""}`);
    return json(502, { ok: false, error: "Sorry, your message could not be sent right now. Please try again later." });
  }
  return json(200, { ok: true });
}
