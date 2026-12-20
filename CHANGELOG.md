# Changelog

All notable changes to CleanText. Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **Sign PDF** (`/sign-pdf/`): draw, type or upload a signature (white background removed), add the date or a check mark, drag and resize, save.
- **Edit PDF** (`/edit-pdf/`): add text, images, signatures, highlights, white-out, dates and check marks. Optional "flatten" saves pages as pictures so content under white-out is really removed. Text in scripts the standard PDF font cannot show is added as a picture.
- Light and dark themes: follows the device, or switch with the header button (choice remembered on the device only).
- Footer credit: CleanText is a product of Solertia Novarum Ltd, with a link to the company's products; the company is named on the About and Terms pages and as publisher in structured data.

### Fixed
- The footer's fourth column wrapped onto its own row on wide screens.

## [1.1.0] – 2026-12-20

### Added
- **PDF tools** that run entirely in the browser; files are never uploaded:
  - PDF to text (`/pdf-to-text/`), including password-protected PDFs, with the text cleaner on the same page.
  - Merge PDFs (`/merge-pdf/`) in a chosen order.
  - Split PDF (`/split-pdf/`) by page ranges, or every N pages as a ZIP.
  - Organise pages (`/organize-pdf/`): rotate, delete, restore and reorder, with thumbnails.
  - Images to PDF (`/images-to-pdf/`): JPG, PNG and WebP, with page size, orientation and margin.
  - PDF tools overview page (`/pdf-tools/`), linked from the menu and footer.
- Self-hosted copies of `@cantoo/pdf-lib` 2.11.1 and `pdfjs-dist` 6.5.438, loaded only on PDF pages.
- Per-page Content Security Policy for the PDF pages and `/vendor/`.
- Unit and browser tests for every PDF operation (70 unit, 114 browser tests passing).

### Changed
- Deployed as a Cloudflare Worker at https://clean.texttools.workers.dev (Workers + Static Assets).
- Privacy policy explains how files are handled.

## [1.0.0] – 2026-12-20

### Added
- Text cleaner with combinable options: spaces, tabs, trimming, blank and duplicate lines, line breaks, invisible and special characters, and four case modes.
- Dedicated tool pages: remove extra spaces, remove line breaks, remove duplicate lines, remove special characters, clean PDF text, word counter and case converter.
- Copy, download as TXT, Word (.docx) or PDF, undo and statistics.
- Contact form delivering to Gmail via SMTP from Cloudflare, with spam protection and a Google Apps Script fallback.
- About, Contact, Privacy, Terms, Affiliate disclosure and a custom 404 page; sitemap, robots.txt, canonical URLs and structured data.
- Security headers and a strict Content Security Policy.

[1.1.0]: https://github.com/SilasHakuzwimana/cleantext/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/SilasHakuzwimana/cleantext/releases/tag/v1.0.0
