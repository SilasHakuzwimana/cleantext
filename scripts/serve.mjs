#!/usr/bin/env node
/**
 * Minimal local preview server for public/ that behaves like Cloudflare Pages:
 * /path/ serves /path/index.html, /path redirects to /path/, unknown URLs get
 * 404.html with status 404, and headers from public/_headers are applied
 * (including "! Header" detach rules). POST /api/contact runs the same code as
 * the Cloudflare Pages Function (server/contact.js).
 *
 *   node scripts/serve.mjs [port]                 (default 8788)
 *   node scripts/serve.mjs [port] --mock-email    contact form uses a fake mail server;
 *                                                 accepted messages: GET /__outbox
 *
 * Without --mock-email, the contact form reads secrets from .dev.vars (same format
 * as Cloudflare's local dev file) and REALLY sends email through SMTP.
 */
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { handleContact } from "../server/contact.js";
import { nodeConnect } from "./lib/node-connect.mjs";
import { fakeConnect } from "./lib/fake-smtp.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const args = process.argv.slice(2);
const MOCK = args.includes("--mock-email");
const PORT = Number(args.find((a) => /^\d+$/.test(a)) || process.env.PORT || 8788);

// Secrets for local testing of the contact form (never committed; see .dev.vars.example).
function loadDevVars() {
  const file = join(ROOT, "..", ".dev.vars");
  const env = {};
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return env;
}
const outbox = [];
const contactEnv = MOCK
  ? { CONTACT_EMAIL: "owner@example.com", SMTP_USER: "site@example.com", SMTP_PASSWORD: crypto.randomUUID(), SITE_NAME: "CleanText" }
  : loadDevVars();
const contactDeps = { connect: MOCK ? fakeConnect({ outbox }) : nodeConnect(), fetch };

async function apiContact(req, res, url) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 1e6) break; chunks.push(c); }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  headers.set("CF-Connecting-IP", req.socket.remoteAddress || "127.0.0.1");
  const request = new Request(url.href, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const response = await handleContact(request, contactEnv, contactDeps);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".bcmap": "application/octet-stream", ".pfb": "application/octet-stream", ".ttf": "font/ttf", ".zip": "application/zip", ".pdf": "application/pdf",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8",
};

function parseHeaders() {
  const file = join(ROOT, "_headers");
  if (!existsSync(file)) return [];
  const rules = [];
  let cur = null;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) { cur = { pattern: line.trim(), headers: [] }; rules.push(cur); continue; }
    const t = line.trim();
    if (cur && t.startsWith("! ")) { cur.headers.push([t.slice(2).trim(), null]); continue; }
    const i = t.indexOf(":");
    if (cur && i > 0) cur.headers.push([t.slice(0, i).trim(), t.slice(i + 1).trim()]);
  }
  return rules;
}
const rules = parseHeaders();
const matches = (pattern, path) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(path);

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `localhost:${PORT}`}`);
  let path = decodeURIComponent(url.pathname);
  // Like Cloudflare: _headers does not apply to Functions.
  if (path === "/api/contact") { try { await apiContact(req, res, url); } catch (e) { console.error(e); res.writeHead(500).end(); } return; }
  if (MOCK && path === "/__outbox") { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(outbox)); return; }
  // Like Cloudflare: repeated headers are joined with ", "; "! Name" removes what earlier rules set.
  const out = {};
  for (const r of rules) {
    if (!matches(r.pattern, path)) continue;
    for (const [k, v] of r.headers) {
      if (v === null) delete out[k];
      else out[k] = out[k] ? `${out[k]}, ${v}` : v;
    }
  }
  for (const [k, v] of Object.entries(out)) res.setHeader(k, v);
  if (path.includes("\0")) { res.writeHead(400).end(); return; }
  let file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!path.endsWith("/")) { res.writeHead(308, { Location: `${path}/${url.search}` }).end(); return; }
    file = join(file, "index.html");
  } else if (path.endsWith(".html") && path !== "/404.html") {
    // Cloudflare Pages serves /about/index.html at /about/ and redirects /about/index.html there
    const clean = path.replace(/(index)?\.html$/, "").replace(/([^/])$/, "$1/");
    res.writeHead(308, { Location: clean }).end();
    return;
  }
  let status = 200;
  if (!existsSync(file) || statSync(file).isDirectory()) { file = join(ROOT, "404.html"); status = 404; }
  res.writeHead(status, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(PORT, () => console.log(`Serving public/ at http://localhost:${PORT}/${MOCK ? " (contact form: mock email, see /__outbox)" : ""}`));
