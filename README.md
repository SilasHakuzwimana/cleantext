# CleanText

**Free online tools for text, writing and productivity.**
Paste your text. Clean it. Format it. Copy or download it. No account required.

CleanText is a fast, private website of text utilities. All text processing happens in the visitor's browser: text is never uploaded or stored. The site is static HTML, CSS and vanilla JavaScript, hosted for free on Cloudflare (live at <https://clean.texttools.workers.dev>). The one server-side part is a small Cloudflare Worker endpoint that emails contact-form messages to the owner's Gmail inbox. The same code also deploys on Cloudflare Pages.

## Features

| Area | What it does |
|---|---|
| Spaces & tabs | Remove extra spaces · trim leading, trailing or both on every line · remove space before punctuation · keep, convert (1–8 spaces) or remove tabs |
| Lines | Remove blank lines (all, or keep one between paragraphs) · remove duplicate lines (case/whitespace options) · remove line breaks (keep paragraphs, or one line) · rejoin hyphenated words · normalise line endings (LF/CRLF) |
| Characters | Remove invisible characters · remove special characters (symbols & emoji / all punctuation / a custom list) with an "always keep" list. Accents and non-Latin scripts are always kept. |
| Case | UPPERCASE · lowercase · Title Case · Sentence case |
| Analysis | Words, characters, characters without spaces, lines and paragraphs on every tool; the word counter adds sentences, reading/speaking time, average word length and most frequent words |
| Output | Original text preserved · preview · copy · download TXT, Word (.docx) or PDF · use the result as new input · undo (25 steps) · clear · example text · Ctrl/⌘+Enter |
| PDF tools | Sign PDF (draw, type or upload a signature; date; check marks) · Edit PDF (add text, images, highlights, white-out; optional flattening that really removes covered content) · PDF to text (with password support, then clean the result) · merge PDFs · split PDF (page ranges, or every N pages as a ZIP) · organise pages (rotate, delete, reorder, with thumbnails) · images (JPG/PNG/WebP) to PDF. Everything runs in the browser; files are never uploaded. |
| Look | Light and dark themes (follows the device, or chosen with the header button and remembered in local storage) |
| Contact | Accessible form → server-side validation and spam protection → Gmail (SMTP with App Password; Google Apps Script fallback) |

**Pages:** `/` (all options), `/remove-extra-spaces/`, `/remove-line-breaks/`, `/remove-duplicate-lines/`, `/remove-special-characters/`, `/clean-pdf-text/`, `/word-counter/`, `/uppercase-converter/`, `/pdf-tools/`, `/sign-pdf/`, `/edit-pdf/`, `/pdf-to-text/`, `/merge-pdf/`, `/split-pdf/`, `/organize-pdf/`, `/images-to-pdf/`, `/about/`, `/contact/`, `/privacy/`, `/terms/`, `/affiliate-disclosure/` and a custom 404 page.

## Technologies

HTML5, CSS3 and vanilla JavaScript (ES modules). There is no framework. The text tools have no runtime dependency; the PDF pages lazily load two vendored, self-hosted libraries (pdf-lib fork `@cantoo/pdf-lib`, MIT, and Mozilla `pdfjs-dist`, Apache-2.0) from `/vendor/`. A dependency-free Node.js script builds the pages. The contact form runs on Cloudflare Workers (or Pages Functions) using the built-in `cloudflare:sockets` TCP API. Tests use Node's built-in test runner, plus `puppeteer-core` for browser tests (development only).

## File structure

```
site.config.json        ← site URL, Search Console token, ad settings (edit before launch)
src/
  tools.mjs             ← tool registry: navigation, presets, example texts
  pages/*.html          ← page content, with JSON front matter at the top of each file
  assets/clean.js       ← text engine: pure functions, unit-tested
  assets/app.js         ← text-cleaner user interface
  assets/counter.js     ← word-counter user interface
  assets/contact.js     ← contact-form user interface (no secrets)
  assets/export.js      ← Word/PDF builders, loaded only when used
  assets/pdf-core.js    ← PDF operations (merge, split, organise, images, text): pure, unit-tested
  assets/pdf-tools.js   ← PDF tools user interface (loads /vendor/ libraries on demand)
  assets/pdf-editor.js  ← Sign / Edit PDF editor and signature pad (loaded only on those pages)
  assets/i18n.js        ← interface messages for the browser scripts
  assets/theme.js       ← light/dark theme switch (tiny, loaded in <head>)
  vendor/               ← self-hosted copies of pdf-lib and pdf.js (refresh with scripts/vendor.mjs)
  assets/style.css
  static/               ← copied as-is: _headers (security headers), favicons, og-image.png
wrangler.jsonc          ← Cloudflare Workers config: public/ as static assets, Worker only for /api/*
worker/index.js         ← Workers entry point: POST /api/contact (thin wrapper)
functions/api/contact.js ← same endpoint for a Cloudflare Pages deployment (thin wrapper)
server/
  contact.js            ← validation, spam protection, rate limiting, transport choice
  email.js              ← builds the MIME email (header-injection safe)
  smtp.js               ← minimal SMTP client (TLS 465 / STARTTLS 587, AUTH PLAIN)
  apps-script.js        ← optional Google Apps Script transport
apps-script/Code.gs     ← paste into script.google.com, only for the fallback
scripts/
  build.mjs             ← builds src/ → public/
  check.mjs             ← pre-launch checks: SEO, links, sitemap, secret-leak scan
  serve.mjs             ← local server that behaves like Cloudflare Pages (incl. /api/contact)
  smtp-test.mjs         ← test your Gmail credentials locally
  vendor.mjs            ← copies the PDF libraries from node_modules into src/vendor
  lib/                  ← Node socket adapter and fake SMTP server (dev/test only)
tests/                  ← unit tests (*.test.mjs) and browser tests (e2e/run.mjs)
public/                 ← GENERATED by the build. Cloudflare serves it. Not committed.
docs/                   ← SEO.md, MONETIZATION.md, ROADMAP.md
.dev.vars.example       ← template for local secrets (copy to .dev.vars; never commit)
```

## Local development

You need Node.js 18 or newer. Chrome is needed only for browser tests.

```bash
npm run dev          # build, then preview at http://localhost:8788 (contact form → fake mail server; see /__outbox)
npm test             # unit tests
npm run check:dev    # static checks
npm install && npm run e2e   # browser tests
npm run test:all     # everything
```

To try the contact form against real Gmail locally: `cp .dev.vars.example .dev.vars`, fill it in, then run `npm run smtp:test` (sign-in only) or `node scripts/serve.mjs` (the form really sends).

### Adding a new tool

1. Add an entry to `TOOLS` in `src/tools.mjs`. It appears in the header, the footer and "Related tools" automatically.
2. If the tool is a text-cleaner preset, add a `PRESETS` and a `SAMPLES` entry, and use `{{TOOL}}` in the page. For a different kind of tool, add a renderer in `scripts/build.mjs` (see `renderCounter`) and a script in `src/assets/` (see `counter.js`), and add the file name to `ASSET_FILES`.
3. Create `src/pages/<tool>.html` with front matter (`path`, `title`, `description`, `breadcrumb`, `updated`) and genuinely useful content: explanation, examples, common problems.
4. Add the path to `TOOL_PAGES` or `PAGES` in `tests/e2e/run.mjs`, then run `npm run test:all`.

Put new text logic in `clean.js` (or a new pure module) with unit tests, and keep it free of DOM access.

## Deployment

See **[DEPLOYMENT.md](DEPLOYMENT.md)**: GitHub → Cloudflare Workers (or Pages), Gmail App Password, Cloudflare secrets, the live contact-form test, Search Console and monitoring.

Two required settings:
1. `siteUrl` in `site.config.json` (set to `https://clean.texttools.workers.dev`).
2. The contact-form variables in Cloudflare (below).

## Contact form architecture

```
Browser (/contact/)                      Cloudflare Worker (or Pages Function)     Google
contact.js ── POST /api/contact (JSON) ─▶ server/contact.js ── TLS SMTP :465 ──▶ smtp.gmail.com ─▶ your inbox
  validation (convenience only)           origin + type checks, validation,
  loading state, no double submit         honeypot, timing, rate limit, dedupe,
                                          builds MIME email (server/email.js)
                                          secrets from Cloudflare env only
```

**Why direct SMTP works here:** Cloudflare Workers can open outbound TCP connections with `connect()` from `cloudflare:sockets`. Cloudflare blocks only port 25 for this; Gmail's submission ports are 465 (TLS) and 587 (STARTTLS). Node's Nodemailer does **not** run unchanged on Workers, so the project contains a small SMTP client written for that socket API (`server/smtp.js`, about 150 lines). It was tested against Gmail itself, from Node and inside Cloudflare's local runtime, with fake credentials (see TESTING.md). One step is unverifiable without deploying: Cloudflare's production network reaching Gmail. If that fails, switch to the **Google Apps Script** transport with one variable. That transport uses Google's MailApp service, not SMTP.

### Environment variables (Cloudflare → your Worker → Settings → Variables and Secrets)

| Name | Required | Description |
|---|---|---|
| `CONTACT_EMAIL` | yes (smtp) | Recipient: your Gmail address |
| `SMTP_USER` | yes (smtp) | Gmail address used to sign in |
| `SMTP_PASSWORD` | yes (smtp) | Gmail **App Password**. Store as an **encrypted secret**. |
| `SMTP_HOST` | no | Default `smtp.gmail.com` |
| `SMTP_PORT` | no | `465` (default, TLS) or `587` (STARTTLS) |
| `CONTACT_TRANSPORT` | no | `smtp` (default) or `apps-script` |
| `APPS_SCRIPT_URL` | apps-script only | Your Apps Script web-app URL |
| `APPS_SCRIPT_SECRET` | apps-script only | Shared secret, ≥ 24 characters. Encrypted secret. |
| `SITE_NAME` | no | Default `CleanText` (used in the email) |
| `ALLOWED_ORIGINS` | no | Extra origins allowed to post the form, comma-separated (e.g. a custom domain) |
| `CONTACT_RATE_KV` | no | KV namespace **binding** for rate limiting shared across servers |

The older `.env` file in this folder uses different names (`EMAIL_*`) and is **not used** by the website. Move its values into Cloudflare as above, then delete the file. See DEPLOYMENT.md, step 0.

## Security and privacy

See **[SECURITY.md](SECURITY.md)**. In short: strict CSP with `connect-src 'none'` on all tool pages (the browser blocks any upload), no cookies, no third-party code, no secrets in the frontend or in Git, header-injection-safe email, and layered spam protection.

## SEO

See **[docs/SEO.md](docs/SEO.md)**: what is implemented (titles, descriptions, canonical URLs, Open Graph, structured data, sitemap, robots.txt, 404), the content plan, and how to validate search demand with Google Trends and Search Console. Rankings and traffic cannot be guaranteed.

## AdSense, affiliates and digital products

See **[docs/MONETIZATION.md](docs/MONETIZATION.md)**. Nothing is monetised yet. The site has a Terms of Use page, a Privacy Policy, an About page, a contact form and an advertising and affiliate disclosure page. Optional ad areas exist in the layout and stay **off** until `ads.enabled` is set after approval. No ad code is included. AdSense approval is never guaranteed, and a shared `*.workers.dev` address may not be accepted (see that document).

## Known limitations

- Live email delivery from Cloudflare's production network to Gmail must be confirmed after deployment (DEPLOYMENT.md §6A). If it fails, use the Apps Script fallback.
- Rate limiting is best-effort without the optional KV binding (Cloudflare runs many isolated servers). No form can block all spam.
- The contact form needs JavaScript. Without it, a message explains this. No email address is published as an alternative, by design.
- Sign PDF adds a picture of a signature (an electronic signature), not a certificate-based digital signature. Edit PDF cannot change text already in the PDF, and white-out only hides content unless "Flatten" is ticked.
- PDF tools: scanned PDFs contain images, not text, so PDF to text finds nothing (no OCR). Very large files (roughly 100 MB+) can be slow or run out of memory, especially on phones. Encrypted PDFs need their password for text extraction; merge, split and organise refuse encrypted files.
- Direct PDF download supports Western European characters only; other scripts use the browser's "Save as PDF".
- Word and sentence counts are rule-based approximations: languages written without spaces (Chinese, Japanese, Thai) are not split into words, and unusual abbreviations can end a sentence early. Reading and speaking times are averages.
- Title Case and Sentence case cannot know proper nouns and acronyms.
- Browser tests run in Chrome only. Safari, Firefox and real phones should be checked by hand (TESTING.md).
- `*.workers.dev` / `*.pages.dev` addresses cannot use a Search Console *Domain* property and may not be accepted by AdSense.

## Roadmap

See **[docs/ROADMAP.md](docs/ROADMAP.md)** for the prioritised plan, including developer tools (JSON, Base64, URL, HTML entities), text comparison and document resources.
