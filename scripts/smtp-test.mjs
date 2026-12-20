#!/usr/bin/env node
/**
 * Check your Gmail SMTP settings from your own computer, using .dev.vars.
 *
 *   npm run smtp:test              sign in to Gmail and disconnect (sends nothing)
 *   npm run smtp:test -- --send    also send ONE test email to CONTACT_EMAIL
 *
 * Reads CONTACT_EMAIL, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD from .dev.vars.
 * The password is never printed. This uses Node's TLS, not Cloudflare's, so it
 * proves your credentials work; the live site test (DEPLOYMENT.md) proves Cloudflare does.
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sendSmtp } from "../server/smtp.js";
import { buildMessage } from "../server/email.js";
import { nodeConnect } from "./lib/node-connect.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = join(ROOT, ".dev.vars");
if (!existsSync(file)) {
  console.error("No .dev.vars file. Copy .dev.vars.example to .dev.vars and fill it in.");
  process.exit(1);
}
const env = {};
for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
}
const missing = ["CONTACT_EMAIL", "SMTP_USER", "SMTP_PASSWORD"].filter((k) => !env[k]);
if (missing.length) { console.error(`Missing in .dev.vars: ${missing.join(", ")}`); process.exit(1); }

const send = process.argv.includes("--send");
const port = Number(env.SMTP_PORT || 465);
const host = env.SMTP_HOST || "smtp.gmail.com";
const user = env.SMTP_USER.trim();
const pass = env.SMTP_PASSWORD.replace(/\s+/g, "");
console.log(`Connecting to ${host}:${port} as ${user} (password: ${pass.length} characters, not shown)…`);

const values = { name: "CleanText setup test", email: user, subject: "SMTP test message", message: "If you can read this, the CleanText contact form can send email with these settings." };
const msg = buildMessage(values, { from: user, fromName: "CleanText contact form", to: env.CONTACT_EMAIL, siteName: "CleanText", siteUrl: "http://localhost" });
try {
  const r = await sendSmtp({ connect: nodeConnect(), host, port, secure: port === 465 ? "on" : "starttls", user, pass, from: user, to: env.CONTACT_EMAIL, raw: msg.raw, verifyOnly: !send });
  if (r.verified) console.log("OK: Gmail accepted the sign-in. Nothing was sent. Run with --send to send one test email.");
  else console.log(`OK: Gmail accepted the message for ${env.CONTACT_EMAIL}. Check that inbox (and the spam folder).`);
} catch (e) {
  console.error(`FAILED: ${e.message}`);
  if (e.code === 535) console.error("Gmail rejected the username or App Password. Create a new App Password (DEPLOYMENT.md, section 5) and use your full Gmail address as SMTP_USER.");
  process.exit(1);
}
