# Testing

## How to run the tests

```bash
npm test                 # unit tests: text engine, exporters, contact form + SMTP (Node only, no install)
node scripts/build.mjs
node scripts/check.mjs --dev   # static checks: SEO tags, links, sitemap, headings, secret-leak scan
npm install              # once: installs puppeteer-core (dev only)
npm run e2e              # browser tests in headless Chrome (set CHROME_PATH if Chrome is elsewhere)
npm run test:all         # all of the above
npm run smtp:test        # YOUR Gmail credentials from .dev.vars: sign-in only; add -- --send for one real email
```

The browser tests start the local server with `--mock-email`: the contact form talks to an in-memory fake mail server, so the automated tests **never send real email**.

## Results of the last full run (20 December 2026, Node 22.23, Chrome on Linux/WSL2)

| Suite | Result |
|---|---|
| Unit tests (`npm test`) | **70 passed, 0 failed** |
| Static checks (`check.mjs --dev`) | **All checks passed** (20 pages, 19 sitemap URLs, 1 local secret value compared, no leak) |
| Browser tests (`npm run e2e`) | **114 passed, 0 failed** |
| Gmail SMTP from Node, **fake** credentials | Ports 465 (TLS) and 587 (STARTTLS): connection, TLS, EHLO and AUTH reached; Gmail replied 535 (wrong credentials) as expected |
| Pages Function in Cloudflare's local runtime (Wrangler 4.176 / workerd), **fake** credentials | Function compiled; `cloudflare:sockets` opened TLS to `smtp.gmail.com:465`; Gmail replied 535 at AUTH; visitor got the safe 502 message; log line `contact: smtp delivery failed at AUTH (535)`. Invalid email → 400, GET → 405. `_headers` per-page CSP override confirmed. |

| Workers deployment (`wrangler.jsonc` + `worker/index.js`) in `wrangler dev` / workerd, **fake** credentials | Pages 200; `/about` → `/about/`; unknown URL → CleanText 404 page with status 404; `/api/other` → 404; per-page CSP from `_headers`; `/api/contact` reached Gmail AUTH (535) → safe 502 |
| Live site before the Workers fix (20 Dec 2026) | Static pages, assets, sitemap and headers OK; `/api/contact` 404 (Pages `functions/` is ignored by Workers); bare 404 for unknown URLs; placeholder canonical URLs. All three fixed by the Workers config and `siteUrl`, and live after the next deploy. |

## What is covered automatically

### Text processing (`tests/clean.test.mjs`)
Multiple spaces · tabs (keep/replace/remove) · blank lines (remove all / collapse) · duplicate lines (case/whitespace options) · line-break removal (paragraph mode, single line, hyphen repair) · trim both / leading only / trailing only · invisible characters · special characters (symbols, punctuation, custom, keep-list) · emoji sequences, skin tones, flags, ZWJ · accented letters and non-Latin scripts · mixed capitalisation, all four case modes · punctuation · empty and non-string input · no-option input left byte-identical · Windows (CRLF), Unix (LF) and old Mac (CR) endings · multi-paragraph text · 1 MB+ text performance · word/character/line/paragraph/sentence counts · top-word frequency.

Bugs found and fixed during this testing:
- Windows line breaks (CRLF) were treated as paragraph breaks by Sentence case, so every line was capitalised in Windows text but not in Unix text. This bug predated this work.
- The same pattern would have miscounted paragraphs in Windows text.
- Chinese and Japanese full stops (。！？) were not counted as sentence ends.

### Exporters (`tests/export.test.mjs`)
Valid .docx ZIP structure and XML escaping, PDF structure, WinAnsi encoding, line wrapping and the empty-text case.

### PDF operations (`tests/pdf.test.mjs`)
Page-range parsing (single pages, ranges, open ranges, duplicates, invalid input) · merge order · extract pages · split every N · rotate/delete/reorder · images to PDF page sizes and margins · non-PDF, damaged and encrypted input give clear error codes · text joining and file names.

### Contact form and email (`tests/contact.test.mjs`)
| Scenario | Expected and verified |
|---|---|
| Valid submission | 200; exactly one email to `CONTACT_EMAIL` with name, email, subject, message, UTC date/time and site name/URL; Reply-To = visitor; TLS on 465 |
| Port 587 | STARTTLS, then EHLO again |
| Missing name / subject / message, invalid email, too-short or too-long message, long name, >5 links | 400 with per-field errors; nothing sent |
| Header injection (`\r\nBcc:` in name, subject, email) | No injected header; recipient unchanged |
| HTML/script in message | Delivered as plain text |
| Unicode in name, subject, message (Kinyarwanda, French, Cyrillic, emoji) | RFC 2047-encoded headers; body intact |
| Honeypot filled | Fake success; no SMTP connection |
| Submitted in under 3 s, or without a start time | 400 |
| Same message twice | Delivered once |
| 4 messages from one IP in 10 min | 4th gets 429; other IPs unaffected |
| Optional KV binding | Counter shared; IP stored hashed |
| Wrong origin / no origin / wrong content type / GET / bad JSON / oversized | 403 / 403 / 415 / 405 / 400 / 413 |
| Gmail rejects AUTH, RCPT or message; server unavailable at greeting; timeout | 502 with a generic message; log has stage + code only, no visitor data or password; same message can be retried |
| Missing configuration, port 25 | 503 |
| Apps Script transport | Posts secret + message; error reply → 502; non-Google URL refused |

### Website in a real browser (`tests/e2e/run.mjs`)
- Every page loads with HTTP 200 (404 page → 404), no console errors, only same-origin requests, exactly one `<h1>`.
- No horizontal scrolling on any page at **360 px (phone)** and **768 px (tablet)**.
- Unique title, description, canonical and Open Graph tags on every page.
- Every tool page cleans its preset correctly, keeps the input unchanged, makes no network request while cleaning, and "Try an example" works.
- Empty input and no-option errors; all case modes; sub-options show/hide; custom special characters; Ctrl+Enter; out-of-date badge.
- Copy to clipboard (including emoji, and CRLF preservation); TXT, Word and PDF downloads verified byte by byte; PDF fallback to "Save as PDF" for non-Latin text.
- Use as input → Undo → Clear → Undo restores the exact states.
- Statistics including paragraphs; trim modes; HTML in user text is never rendered; 1 MB text (about 45 ms to clean).
- Keyboard reachability of all controls.
- Word counter: live counts, sentences, paragraphs, reading time, frequent words, clear/undo/example/copy, HTML safety.
- Contact form: empty form → accessible errors with focus on the first error; invalid email; too-fast refusal; double click sends **once**; loading state; success message receives focus; form resets; delivered email content checked; no email address or SMTP detail in page source; works with touch input on a 360 px phone.
- PDF tools (fixtures generated with pdf-lib during the test): PDF to text extracts every page and feeds the cleaner; a password-protected PDF asks for the password, rejects a wrong one and accepts the right one; merge keeps file order; non-PDF and encrypted files give clear errors; split by range and every-N (ZIP); organiser thumbnails, rotate, delete/restore and move; images to PDF with page size, orientation and margin. No file data is sent over the network.
- All internal links on all pages return 200.

## Tests that require your action

These cannot be done without your Gmail credentials, a live deployment or real devices:

| # | Test | How | Why it can't be automated here |
|---|---|---|---|
| 1 | **Real email delivery from the live site** | DEPLOYMENT.md §6A | Needs your App Password in Cloudflare, and Cloudflare's production network. This is the only step that proves Cloudflare → Gmail works in production. |
| 2 | Your credentials work (optional, before deploying) | `cp .dev.vars.example .dev.vars`, fill in, `npm run smtp:test` | Needs your App Password |
| 3 | Gmail spam placement | Check the first message isn't in Spam; mark it *Not spam* | Depends on your mailbox |
| 4 | Failed-delivery behaviour on the live site | Temporarily set a wrong `SMTP_PASSWORD`, redeploy, submit → you should see "could not be sent", and the log shows `AUTH (535)`. Restore it. | Live environment |
| 5 | Rate limit on the live site | Send 4 different messages within 10 minutes → the 4th is refused (best effort without KV) | Live environment |
| 6 | Real devices | iPhone Safari and Android Chrome: paste, clean, copy, all downloads, PDF print fallback, contact form | Automated tests use desktop Chrome with device emulation only |
| 7 | Search Console verification and sitemap | DEPLOYMENT.md §8 | Needs your Google account and the live URL |
| 8 | PageSpeed Insights / Core Web Vitals | <https://pagespeed.web.dev> on the live URL | Needs the live URL |
| 9 | Screen reader pass | NVDA (Windows) or VoiceOver (iPhone/Mac) on `/`, `/word-counter/` and `/contact/` | Manual |
| 10 | Firefox and Safari desktop | Quick check of one tool page and the contact form | Only Chrome is automated |

## Manual pre-release checklist

- [ ] `npm run test:all` passes
- [ ] `node scripts/check.mjs` (without `--dev`) prints **All checks passed**
- [ ] `git status` does not list `.env` or `.dev.vars`
- [ ] Live contact form test (§6A) delivered one email
- [ ] All footer links open on the live site; `/xyz` shows the 404 page
- [ ] Privacy policy matches what the site actually does (update it before adding analytics, ads or affiliate links)
