# Roadmap: prioritised future development

Ordered by value to visitors and search traffic relative to effort and risk. Each new tool follows "Adding a new tool" in README.md.

## P0: launch (your actions; see DEPLOYMENT.md)

1. Move the Gmail values from `.env` to Cloudflare secrets; delete `.env`.
2. Deploy via GitHub → Cloudflare Pages; set `siteUrl`; redeploy.
3. Run the **live contact-form test** (§6A). If SMTP from Cloudflare fails, switch to the Apps Script transport.
4. Search Console verification and sitemap; request indexing.
5. Real-device test on an iPhone and an Android phone (TESTING.md, "Tests that require your action").

## P1: first month after launch

6. PageSpeed Insights on `/` and `/word-counter/`; fix anything flagged.
7. Optional cookieless statistics (Cloudflare Web Analytics) to learn which tools people use. Update the CSP and privacy policy first.
8. Optional KV binding `CONTACT_RATE_KV` if spam appears; add Cloudflare Turnstile if it continues (CSP and privacy update required).
9. Review Search Console queries and improve titles and descriptions (docs/SEO.md §4).

## Done (20 December 2026)

- PDF tools phase 1: PDF to text, merge, split, organise (rotate/delete/reorder), images to PDF, all in the browser.

## P2: high-value tools (each can be its own landing page)

- **PDF tools phase 2:** sign PDF (draw or type a signature and place it), image format converter (JPG/PNG/WebP), password-protect a PDF and remove a password you know (pdf-lib fork supports encryption; verify output in Adobe Reader, Chrome and macOS Preview before release). Word/Excel ↔ PDF needs heavy software and stays out of scope.

10. **Show invisible characters**: display spaces, tabs, non-breaking and zero-width characters, so people can see *why* text is messy.
11. **Sort lines** (A→Z, Z→A, natural, by length) and "keep only duplicates / remove all copies".
12. **Find and replace**, with optional regular expressions, including "replace line breaks with commas".
13. **Text compare (diff)** between two texts.
14. **Developer tools** (pure client-side; easy to make reliable): JSON formatter/validator, Base64, URL encode/decode, HTML entities. A SQL formatter later; it is harder to do correctly.
15. **Remove accents** (é → e) for slugs and file names.
16. **Character counter with a limit** (SMS, forms, social posts).
17. Opt-in "remember my options" in `localStorage` (options only, never text). Requires a privacy-policy update.

## P3: quality and reach

18. Direct PDF download for all scripts by lazily embedding a font subset.
19. Word segmentation for Chinese, Japanese and Thai via `Intl.Segmenter`.
20. Web Worker for inputs over ~5 MB.
21. Offline support / installable PWA.
22. Dark theme (`prefers-color-scheme`).
23. Translations (French, Kinyarwanda, Swahili, Spanish) with `hreflang`.

## P4: business (only once traffic justifies it; see docs/MONETIZATION.md)

24. Custom domain, then the AdSense application.
25. Free downloadable resources (CV/cover-letter templates, academic formatting checklist, Java/Python cheat sheets), then possibly one paid product on a verified platform.
26. First carefully chosen affiliate recommendation (for example an OCR tool on `/clean-pdf-text/`), with the disclosure page updated first.
27. Document and productivity guides (formatting guides, writing templates, academic checklists).
