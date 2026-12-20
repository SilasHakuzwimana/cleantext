# Security and privacy design

This document describes how CleanText protects visitors and the owner's credentials, what was reviewed, and what remains your responsibility.

## Threat model in one paragraph

CleanText is a static website plus a single server-side endpoint (`POST /api/contact`, served by `worker/index.js` on Workers or `functions/` on Pages). The tools never send visitor text anywhere. The valuable assets are (1) visitors' trust that their text stays private, (2) the owner's Gmail App Password, and (3) the owner's inbox, which spam could flood. The main risks are cross-site scripting in the tools, credential leakage, email header injection and contact-form abuse.

## Text tools: data never leaves the browser

| Control | Where |
|---|---|
| All processing is in client-side JavaScript; no code sends text. | `src/assets/clean.js`, `app.js`, `counter.js` |
| CSP `connect-src 'none'` and `form-action 'none'` on every tool page, both as an HTTP header and as a `<meta>` tag, so the browser itself blocks network requests from the page. | `src/static/_headers`, `CSP_META` in `scripts/build.mjs` |
| No cookies, `localStorage`, analytics, ads or third-party scripts. The browser tests fail if any page requests another origin. | `tests/e2e/run.mjs` |
| User text is only placed into `<textarea>.value` or `textContent`, never `innerHTML`. The word list on the counter is built with `createElement` and `textContent`. | e2e tests "HTML is shown as text" |
| Sample texts are embedded as JSON with `<` escaped, so they cannot close the script element. | `build.mjs` |

## Contact form

| Risk | Control | Where |
|---|---|---|
| Credentials in the browser | The frontend contains no email address, SMTP host or password; it only POSTs to `/api/contact` on the same site. Verified by an e2e test. | `src/assets/contact.js` |
| Credentials in Git | `.env`, `.env.*`, `.dev.vars*` are in `.gitignore`. `check.mjs` fails if `.gitignore` stops excluding them, and also compares the real secret values from your local `.env`/`.dev.vars` against every deployable file and every server file. | `.gitignore`, `scripts/check.mjs` |
| Credentials at runtime | Read only from Cloudflare encrypted secrets (`context.env`). The password is never logged; SMTP errors contain only the stage and the reply code. App Password spaces are stripped server-side. | `server/contact.js`, `server/smtp.js` |
| Transport security | Port 465 uses TLS from the first byte; port 587 requires STARTTLS. Any other port is refused. Cloudflare validates the certificate against public CAs and requires TLS 1.2 or newer. Plain-text SMTP is impossible through configuration. | `server/smtp.js` |
| Header injection | The recipient comes only from `CONTACT_EMAIL`. Name and subject are stripped of all control characters (including CR/LF) and RFC 2047-encoded when needed. The email address must match a strict pattern without whitespace or `<>`. The body is base64-encoded. Unit tests try `\r\nBcc:` in every field. | `server/email.js`, `tests/contact.test.mjs` |
| Cross-site form abuse (CSRF) | Requests must carry an `Origin` header equal to the site's own origin (or one listed in `ALLOWED_ORIGINS`), and `Content-Type: application/json`, which other sites cannot send without a CORS preflight that this endpoint does not grant. | `server/contact.js` |
| Spam and flooding | Honeypot field (bots get a fake success); submissions faster than 3 s are refused; at most 3 messages per IP per 10 minutes (in memory, plus shared via optional KV); identical messages are delivered only once; at most 5 links per message; size limits on every field and a 32 KB request limit. | `server/contact.js` |
| Error leakage | Visitors see only generic messages. Detailed causes go to Cloudflare logs without visitor data. | `server/contact.js` |
| Response hardening | JSON responses carry `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. `_headers` rules do not apply to Worker/Function responses, so the code sets these itself. | `server/contact.js` |
| Privacy of the rate limit | IP addresses are stored only as SHA-256 hashes, for about 10 minutes. | `server/contact.js` |

**What this does not do.** No spam protection is perfect. A determined attacker who rotates IP addresses can still send a few messages. If that happens, add Cloudflare Turnstile (free CAPTCHA alternative). It needs a third-party script, so the CSP of `/contact/` and the privacy policy must be updated first. Gmail's own sending limits also apply.

## HTTP security headers (all static pages)

From `src/static/_headers`:

- `Content-Security-Policy`: everything `'self'` only, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`; `connect-src 'none'` and `form-action 'none'` except on `/contact/`, which allows `'self'`.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy` disabling camera, microphone, geolocation, payment and USB.
- `Cross-Origin-Opener-Policy: same-origin`.
- `Strict-Transport-Security: max-age=31536000`.

External links use `rel="noopener"`. Any future affiliate links must use `rel="sponsored noopener"`.

## Dependencies

- **Runtime (server):** none. The Worker uses only web-platform APIs and Cloudflare's built-in `cloudflare:sockets`.
- **Runtime (browser, PDF pages only):** `@cantoo/pdf-lib` 2.11.1 (MIT) and `pdfjs-dist` 6.5.438 (Apache-2.0), copied into `src/vendor/` and served from the site itself, so no third-party domain is contacted. pdf.js runs with `isEvalSupported: false` and without WebAssembly; the CSP for the PDF pages allows only `'self'` scripts and workers plus `blob:` images. Files are read with `FileReader`/`arrayBuffer()` and never sent anywhere (`connect-src` is limited to the site's own font/cmap files).
- **Updating them:** check the projects' security advisories every few months (`npm audit`, GitHub releases). To update: `npm install --save-dev @cantoo/pdf-lib@latest pdfjs-dist@latest`, then `node scripts/vendor.mjs`, then `npm run test:all`, then commit `src/vendor/`.
- **Development only:** `puppeteer-core` (browser tests). It is never deployed. Wrangler is run on demand with `npx`.

## Review performed (20 December 2026)

- Searched all source for `innerHTML`, `insertAdjacentHTML`, `document.write`, `eval` and `new Function`. No uses with user data. (`replaceChildren` with text nodes is used instead.)
- Confirmed no email addresses or credentials in any file under `public/` (automated).
- Confirmed the real `EMAIL_PASS` value from the local `.env` does not appear in any deployable or server file (automated, value not printed).
- Header-injection, honeypot, timing, rate-limit, duplicate, origin, content-type, size and failure-path tests: see TESTING.md.

## Your responsibilities

1. **Never commit `.env` or `.dev.vars`.** Run `git status` before every first commit. If a secret was ever committed or shared, revoke it immediately at <https://myaccount.google.com/apppasswords> and create a new one. Deleting the file from Git history is not enough.
2. Keep 2-Step Verification on for the Gmail account.
3. Store `SMTP_PASSWORD` and `APPS_SCRIPT_SECRET` as **Encrypted** secrets in Cloudflare, not as plain-text variables.
4. Before adding analytics, ads, Turnstile or any third-party script: update the CSP in `src/static/_headers` **and** `CSP_META` in `scripts/build.mjs`, then update the privacy policy.
5. Remove the existing `.env` from your computer after moving its values to Cloudflare (DEPLOYMENT.md, step 0).

## Reporting a vulnerability

Use the site's contact form with the subject "Security". Please do not include exploit details that would put visitors at risk in public channels.
