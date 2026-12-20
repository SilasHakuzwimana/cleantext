# SEO: implementation, content plan and demand validation

No rankings, traffic or revenue are promised. Search performance depends on competition, links, content quality and time, often months for a new site.

## 1. Implemented (✅ checked automatically by `scripts/check.mjs` or the browser tests)

| | Item | Where |
|---|---|---|
| ✅ | Unique `<title>` per page | front matter in `src/pages/*.html` |
| ✅ | Unique meta description per page | front matter |
| ✅ | Exactly one `<h1>` per page and a logical h2/h3 hierarchy | layout and pages |
| ✅ | Absolute canonical URL on every indexable page, built from `siteUrl` | `build.mjs` |
| ✅ | Custom 404 page: `noindex`, HTTP 404 | `src/pages/404.html` |
| ✅ | `sitemap.xml` with all 13 indexable pages and `lastmod` | generated |
| ✅ | `robots.txt` allowing everything, pointing to the sitemap | generated |
| ✅ | Open Graph and Twitter card tags with a 1200×630 image | `build.mjs` |
| ✅ | Structured data: `WebSite` (home), `WebApplication` (tool pages, free offer), `BreadcrumbList` (inner pages) | `build.mjs`; JSON validity checked |
| ✅ | Semantic HTML, labelled controls, descriptive internal links (header, footer, "Related tools", in-text) | layout |
| ✅ | Mobile-friendly at 360 px and 768 px; no third-party requests; about 45 KB of uncompressed JS+CSS on tool pages | e2e tests |
| ✅ | HTTPS URLs only; no placeholder domain can pass `check.mjs` | `check.mjs` |

FAQ sections are plain HTML, without `FAQPage` markup. Google limits FAQ rich results to authoritative government and health sites, so that markup would not help here.

## 2. Pages and the search intent each one serves

Each page has a working tool and its own explanation, examples and troubleshooting. None is a keyword-swapped copy of another.

| URL | Main intent | Distinct content |
|---|---|---|
| `/` | clean text online, online text cleaner, clean copied text | All options, order of operations, options that change meaning |
| `/remove-extra-spaces/` | remove extra spaces online, remove double spaces | Option table, sources of extra spaces, non-breaking spaces |
| `/remove-line-breaks/` | remove line breaks from text, join lines | Paragraph vs single-line modes, hyphen repair, CR/LF |
| `/remove-duplicate-lines/` | remove duplicate lines, dedupe a list | Matching rules, case/whitespace options, use cases |
| `/remove-special-characters/` | remove special characters, remove emoji from text | Three removal levels, keep list, Unicode safety |
| `/clean-pdf-text/` | fix text copied from PDF | Why PDF text breaks, step by step (no PDF upload is claimed) |
| `/word-counter/` | word counter, character counter | Counting rules table, common limits, why counts differ between tools |
| `/uppercase-converter/` | convert text to uppercase, case converter | Four modes, ß and Turkish i edge cases, combining with cleaning |

## 3. Content plan (next candidates)

Build a page only when it has **its own tool behaviour** and you can write content that answers the searcher's actual problem. Each idea below needs demand validation (section 4) first.

| Candidate page | Intent it would serve | Tool behaviour needed |
|---|---|---|
| `/remove-blank-lines/` | remove empty lines | Preset exists (`blankLines`); write a distinct guide about spreadsheets and code |
| `/lowercase-converter/`, `/title-case-converter/` | convert to lowercase / title case | Presets only; title-case rules deserve their own explanation |
| `/character-counter/` | character limits (SMS, forms, social posts) | Counter with a configurable limit and remaining-characters bar |
| `/text-compare/` | compare two texts, find differences | New line-diff tool |
| `/json-formatter/`, `/base64-encode-decode/`, `/url-encode-decode/`, `/html-entities/` | developer utilities | New tools (see ROADMAP.md) |
| `/remove-emojis/` | remove emoji from text | Preset with symbols mode |
| Guides: "How to remove line breaks in Word / Google Docs / Excel" | how-to questions | Link to the tool; screenshots you make yourself |

Writing rules: no copied text; real before/after examples that you produced with the tool; no invented statistics; update the `updated` date when content changes meaningfully.

## 4. Validating search demand (free)

Do not trust anyone's search-volume numbers without checking them. These free methods show **relative** interest:

1. **Google Trends** (<https://trends.google.com>): compare up to five phrases ("remove line breaks" vs "remove extra spaces" vs "word counter") over 5 years, worldwide and in your target countries. Use it to pick wording and to spot seasonality (e.g. student terms). Trends shows relative interest, not absolute numbers.
2. **Google autocomplete and "People also ask":** type the start of a query in a private window and note the completions and questions. These are phrases real people search.
3. **Google Search Console** (after launch, the most reliable source): *Performance → Search results → Queries* shows the actual searches where your pages appeared, with impressions, clicks, CTR and position. After 4–8 weeks:
   - queries with impressions but position 8–20 → improve that page's content and title;
   - high impressions with low CTR → rewrite the title and description;
   - queries with no matching page → candidates for a new page (section 3).
4. **Google Keyword Planner** (inside Google Ads; free to use, but account setup may ask for billing details): gives broad volume ranges. You don't need it to start.

## 5. After launch (manual)

- ☐ Set `siteUrl`; `node scripts/check.mjs` passes.
- ☐ Verify Search Console (URL-prefix property) and submit `sitemap.xml` (DEPLOYMENT.md §8).
- ☐ Request indexing for the tool pages.
- ☐ Test `/` and one tool page with the Rich Results Test and PageSpeed Insights (mobile).
- ☐ Review Search Console monthly, as in section 4.3.
- ☐ Earn links honestly: answer questions where people ask how to clean copied text and link when it genuinely helps; list the site in reputable free-tool directories; link it from your own profiles. Never buy links.
