#!/usr/bin/env node
/**
 * Pre-launch checks on the built site (public/). No dependencies.
 *   node scripts/check.mjs            all checks
 *   node scripts/check.mjs --dev      skip the "configured for launch" checks
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public");
const DEV = process.argv.includes("--dev");
const config = JSON.parse(readFileSync(join(ROOT, "site.config.json"), "utf8"));
const SITE = config.siteUrl.replace(/\/+$/, "");

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = walk(OUT);
const htmlFiles = files.filter((f) => f.endsWith(".html"));
const get = (html, re) => (html.match(re) || [])[1];
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");

function resolveLink(href) {
  const path = href.split("#")[0].split("?")[0];
  if (!path) return true;
  const p = join(OUT, path);
  if (path.endsWith("/")) return existsSync(join(p, "index.html"));
  return existsSync(p);
}

const titles = new Map();
const descs = new Map();
for (const file of htmlFiles) {
  const rel = "/" + relative(OUT, file).replace(/\\/g, "/");
  const html = readFileSync(file, "utf8");
  const is404 = rel === "/404.html";
  const title = decode(get(html, /<title>([^<]*)<\/title>/) || "");
  const desc = decode(get(html, /<meta name="description" content="([^"]*)"/) || "");
  const canonical = get(html, /<link rel="canonical" href="([^"]*)"/);
  if (!/<html lang="en">/.test(html)) err(`${rel}: missing lang`);
  if (!title) err(`${rel}: missing <title>`);
  if (title.length > 70) warn(`${rel}: title is ${title.length} chars (may be truncated in results)`);
  if (!desc) err(`${rel}: missing meta description`);
  if (desc.length < 70 || desc.length > 165) warn(`${rel}: meta description is ${desc.length} chars (aim for ~120–160)`);
  if (titles.has(title)) err(`${rel}: duplicate title with ${titles.get(title)}`);
  if (descs.has(desc)) err(`${rel}: duplicate description with ${descs.get(desc)}`);
  titles.set(title, rel);
  descs.set(desc, rel);
  if (!is404) {
    const expected = SITE + rel.replace(/index\.html$/, "");
    if (canonical !== expected) err(`${rel}: canonical is ${canonical}, expected ${expected}`);
    if (!/property="og:image"/.test(html)) err(`${rel}: missing og:image`);
  } else if (!/name="robots" content="noindex"/.test(html)) err("404.html should be noindex");
  const h1 = (html.match(/<h1[\s>]/g) || []).length;
  if (h1 !== 1) err(`${rel}: has ${h1} <h1> elements`);
  for (const m of html.matchAll(/<img\b[^>]*>/g)) if (!/\balt=/.test(m[0])) err(`${rel}: <img> without alt`);
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(m[1]); } catch { err(`${rel}: invalid JSON-LD`); }
  }
  for (const m of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    const href = m[1];
    if (/^(https?:|mailto:|#|data:)/.test(href)) continue;
    if (!resolveLink(href)) err(`${rel}: broken internal link ${href}`);
  }
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    if ((html.match(new RegExp(`\\bid="${m[1]}"`, "g")) || []).length > 1) { err(`${rel}: duplicate id "${m[1]}"`); break; }
  }
  for (const m of html.matchAll(/<label for="([^"]+)"/g)) if (!html.includes(`id="${m[1]}"`)) err(`${rel}: label for missing id "${m[1]}"`);
  if (/\{\{[A-Z_]+\}\}/.test(html)) err(`${rel}: unreplaced template token`);
  if (/lorem ipsum|TODO|FIXME/i.test(html)) err(`${rel}: placeholder text found`);
  if (/<script\b[^>]*\bsrc="https?:/.test(html)) err(`${rel}: third-party script`);
}

// sitemap
const sitemap = readFileSync(join(OUT, "sitemap.xml"), "utf8");
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
for (const loc of locs) {
  if (!loc.startsWith(SITE + "/")) err(`sitemap: ${loc} not on ${SITE}`);
  else if (!resolveLink(loc.slice(SITE.length))) err(`sitemap: ${loc} has no page`);
}
const indexable = htmlFiles.filter((f) => !f.endsWith("404.html")).length;
if (locs.length !== indexable) err(`sitemap lists ${locs.length} URLs but there are ${indexable} indexable pages`);
const robots = readFileSync(join(OUT, "robots.txt"), "utf8");
if (!robots.includes(`Sitemap: ${SITE}/sitemap.xml`)) err("robots.txt: missing sitemap line");
if (/Disallow:\s*\/\s*$/m.test(robots)) err("robots.txt blocks the whole site");

// size budget
const kb = (f) => statSync(join(OUT, f)).size / 1024;
const jsCss = ["assets/app.js", "assets/clean.js", "assets/style.css"].reduce((a, f) => a + kb(f), 0);
if (jsCss > 60) warn(`JS + CSS on a tool page is ${jsCss.toFixed(1)} KB uncompressed (budget 60 KB)`);

// required pages and footer links (AdSense / trust basics)
for (const p of ["/about/", "/contact/", "/privacy/", "/terms/", "/affiliate-disclosure/", "/404.html"]) {
  if (!resolveLink(p)) err(`required page ${p} is missing`);
}
const home = readFileSync(join(OUT, "index.html"), "utf8");
for (const p of ["/about/", "/contact/", "/privacy/", "/terms/"]) if (!home.includes(`href="${p}"`)) err(`footer/home is missing a link to ${p}`);

// secrets must never be deployed: scan every file in public/ and the server code paths
const SECRET_PATTERNS = [
  [/\b(SMTP_PASSWORD|EMAIL_PASS|APPS_SCRIPT_SECRET)\s*[=:]\s*["']?[^\s"'<]{6,}/, "a secret assignment"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
];
// Real secret values from local secret files (compared, never printed).
const localSecrets = [];
for (const name of [".env", ".dev.vars"]) {
  const p = join(ROOT, name);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]*(?:PASS|SECRET|TOKEN|KEY)[A-Z0-9_]*)\s*=\s*["']?(.*?)["']?\s*$/);
    if (m && m[2].length >= 8) localSecrets.push({ key: m[1], values: [m[2], m[2].replace(/\s+/g, "")] });
  }
}
const leaks = (txt) => localSecrets.filter((s) => s.values.some((v) => txt.includes(v))).map((s) => s.key);
for (const f of files) {
  const base = f.split(/[\\/]/).pop();
  if (/^\.env|^\.dev\.vars/.test(base)) err(`public/${relative(OUT, f)}: environment/secret file must not be deployed`);
  if (!/\.(html|js|css|txt|xml|json|svg|_headers)$|_headers$/.test(f)) continue;
  const txt = readFileSync(f, "utf8");
  for (const [re, what] of SECRET_PATTERNS) if (re.test(txt)) err(`public/${relative(OUT, f)}: contains ${what}`);
  for (const key of leaks(txt)) err(`public/${relative(OUT, f)}: contains the value of ${key} from your local secrets file`);
}
if (existsSync(join(ROOT, "functions"))) {
  for (const f of ["functions", "server", "worker"].filter((d) => existsSync(join(ROOT, d))).flatMap((d) => walk(join(ROOT, d)))) {
    const txt = readFileSync(f, "utf8");
    for (const [re, what] of SECRET_PATTERNS) if (re.test(txt)) err(`${relative(ROOT, f)}: contains ${what}`);
    for (const key of leaks(txt)) err(`${relative(ROOT, f)}: contains the value of ${key} from your local secrets file`);
  }
}
const gitignore = existsSync(join(ROOT, ".gitignore")) ? readFileSync(join(ROOT, ".gitignore"), "utf8") : "";
for (const pat of [".env", ".dev.vars"]) if (!gitignore.split(/\r?\n/).some((l) => l.trim().startsWith(pat))) err(`.gitignore does not exclude ${pat}`);

// launch configuration
if (!DEV) {
  if (/YOUR-PROJECT/.test(SITE)) err("site.config.json: siteUrl is still the placeholder https://YOUR-PROJECT.pages.dev");
  if (config.ads && config.ads.enabled && !/advertis/i.test(readFileSync(join(OUT, "privacy", "index.html"), "utf8").split("Changes to this policy")[0])) {
    err("ads.enabled is true but the privacy policy does not describe advertising yet");
  }
}

console.log(`Checked ${htmlFiles.length} HTML pages, ${locs.length} sitemap URLs. JS+CSS: ${jsCss.toFixed(1)} KB uncompressed. Secret-leak scan: ${localSecrets.length} local secret value(s) compared.`);
for (const w of warnings) console.log(`warning: ${w}`);
for (const e of errors) console.log(`ERROR:   ${e}`);
if (errors.length) { console.log(`\n${errors.length} error(s).`); process.exit(1); }
console.log("All checks passed.");
