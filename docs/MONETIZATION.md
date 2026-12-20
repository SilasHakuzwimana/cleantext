# Monetisation readiness: AdSense, affiliates, digital products

**Status: nothing is monetised.** The site has no ads, no affiliate links, no paid products and no tracking. The [disclosure page](../src/pages/affiliate-disclosure.html) says so. This document explains how to add each revenue source later without hurting visitors, the privacy promise or your chances of approval.

User value comes first. No approval, ranking or income is guaranteed.

## Ground rules (all revenue types)

1. The tools keep working exactly as they do now: no paywalls, interstitials, pop-ups or forced waits.
2. Nothing is placed between the input box, the options and the result.
3. Every ad is labelled "Advertisement"; every affiliate recommendation is labelled next to the link.
4. Visitor text is never sent to a partner. No "check this text in X" buttons that put text in a URL.
5. **Before** anything that loads third-party code or sets cookies, update in this order:
   1. the privacy policy (`src/pages/privacy.html`),
   2. the disclosure page (`src/pages/affiliate-disclosure.html`),
   3. the CSP in `src/static/_headers` **and** `CSP_META` in `scripts/build.mjs`,
   4. a consent banner, where the law or the network requires one (see AdSense below).

---

## 1. Google AdSense

### Can a `*.workers.dev` or `*.pages.dev` site be approved?

Probably not reliably. Google's help page on adding sites says you can only add **domains, and subdomains of platforms that are on the Public Suffix List** ([support.google.com/adsense/answer/12170421](https://support.google.com/adsense/answer/12170421)). Whether `workers.dev` or `pages.dev` qualifies, and whether Google accepts it in practice, is not confirmed. Community reports say AdSense often rejects shared-platform subdomains such as `*.vercel.app` ([dev.to report](https://dev.to/morinaga/why-google-adsense-will-not-approve-a-vercelapp-site-110b)), but that is anecdotal. **Plan to apply with a custom domain** once the site has traffic and content. A domain costs money, so do this only when the site is working and growing (DEPLOYMENT.md §11).

### Readiness checklist (what the site already has)

- ✅ Original content on every page and working tools; no copied text
- ✅ About, Contact (working form), Privacy Policy, Terms of Use, and the advertising and affiliate disclosure
- ✅ Clear navigation, custom 404, mobile-friendly layout, fast loading
- ✅ No deceptive UI, no "click here" near future ad areas
- ☐ A custom domain (see above)
- ☐ Some months of real organic traffic and more content (see SEO.md)
- ☐ Never click your own ads, never ask others to click, never buy traffic: these get accounts closed

### How to apply (when ready)

1. Read the AdSense Program Policies and Google Publisher Policies.
2. Sign up at <https://adsense.google.com> with your domain. Google gives you a code snippet and a publisher ID (`pub-…`).
3. Put the verification snippet in place as Google instructs. It must be added to `scripts/build.mjs` (`layout()`), and the CSP must allow Google's ad domains. Do this on a branch and test it.
4. Create `ads.txt`: put the line Google gives you in `site.config.json` → `"ads": { "adsTxt": "google.com, pub-XXXXXXXX, DIRECT, f08c47fec0942fa0" }`. The build writes `/ads.txt`. Copy the line exactly from your AdSense account; this template value is not yours.
5. Update the privacy policy to describe Google's advertising cookies and link to Google's "How Google uses information from sites that use our services". For visitors in the EEA, UK and Switzerland, Google requires a certified consent management platform (Google offers its own free "Privacy & messaging" CMP inside AdSense).
6. Wait for review. If rejected, fix the stated reason and apply again.

### Prepared ad areas

`{{AD_SLOT}}` markers sit **after** the main content and **before** "Related tools" on every tool page. They render nothing until you set:

```json
"ads": { "enabled": true }
```

Then the build outputs `<aside class="ad-slot" aria-label="Advertisement">` with a visible "Advertisement" label. Paste the ad unit code inside `adSlot()` in `scripts/build.mjs`. With ads enabled, `check.mjs` refuses to pass until the privacy policy mentions advertising. There are deliberately no ad areas inside or beside the tool.

---

## 2. Affiliate marketing

Categories that genuinely fit the audience: grammar and writing assistants, PDF editors, OCR software (for scanned PDFs, which CleanText cannot handle), note-taking and productivity apps, study resources, design tools.

Rules:
- Join a programme first and read its terms. **No affiliate URLs, commissions, cookie durations or payout terms are included in this project**, because none have been verified, and none should be invented.
- Recommend only products you have used and that solve the problem on that page. For example, an OCR tool on `/clean-pdf-text/`, where the page already says scanned PDFs need OCR.
- One recommendation per page at most, placed after the main content.
- Links use `rel="sponsored noopener"`; the box is labelled near the link.
- Update the disclosure page: replace "Current status" with the programmes you belong to, and add any statement a programme requires word-for-word (Amazon Associates, for example, has one).

Snippet for a tool page (after the content, before `{{AD_SLOT}}`), styled by `.recommendation` in `style.css`:

```html
<aside class="recommendation" aria-label="Recommendation">
  <p class="label">Recommended tool · affiliate link</p>
  <h2>PRODUCT NAME</h2>
  <p>One honest sentence about why it helps with this task, based on your own use.</p>
  <p><a href="REAL-AFFILIATE-URL" rel="sponsored noopener" target="_blank">Visit PRODUCT NAME</a>
     · <a href="/affiliate-disclosure/">How we make money</a></p>
</aside>
```

Plain links need no CSP change. Partner widgets that load scripts or images from the partner's domain do, and they need a privacy-policy update.

Disclosure law: in the US, the FTC Endorsement Guides require clear disclosure near the link. Other countries, including Rwanda, have their own consumer-protection rules, and each programme has its own terms. Check them for your situation.

---

## 3. Digital products (templates, guides, cheat sheets)

Ideas that match the site's audience: CV and cover-letter templates, academic formatting checklists, citation guides, Java and Python cheat sheets, productivity templates. Start with **free** downloads to build trust and test interest. Free files can be hosted in `src/static/downloads/` with no extra cost.

For paid products, use a hosted platform rather than building payments into the site. **Eligibility, fees and payout methods change, and you must confirm each on the platform's official pages before relying on them.** What could and could not be verified on 20 December 2026:

| Platform | Rwanda payouts | Notes | Source |
|---|---|---|---|
| Gumroad | Rwanda appears on Gumroad's **bank payout** country list (local currency). PayPal is offered where bank payouts are unavailable. | Fees: check Gumroad's current pricing page. One third-party guide says PayPal payouts carry a 2% processing fee. | [Gumroad help: getting paid](https://gumroad.com/help/article/13-getting-paid), [third-party guide](https://getpaidatlas.com/guides/gumroad-payout-countries) |
| Lemon Squeezy | Rwanda appears on its supported-countries list. | **Caution:** a third-party guide says new sign-ups closed on 16 Nov 2026 and processing ends 31 Mar 2027. Not verified against an official announcement. Check before choosing it. | [Lemon Squeezy supported countries](https://docs.lemonsqueezy.com/help/getting-started/supported-countries), [third-party report](https://dev.to/getpaidatlas/lemon-squeezy-is-shutting-down-where-to-move-if-stripe-managed-payments-doesnt-cover-your-country-2gm3) |
| Payhip | **Not verified.** Payhip pays out through your own PayPal or Stripe account, so availability depends on those services in Rwanda. | Check Payhip's pricing and whether you can open a PayPal or Stripe account that receives funds in Rwanda. | [comparison article](https://finzil.com/blog/gumroad-vs-payhip-vs-lemon-squeezy) |
| PayPal (as a payout method) | Availability of *receiving* money in Rwanda **not verified** here. | Check paypal.com for Rwanda. | — |
| African platforms (e.g. Selar) and mobile-money options | **Not verified** in this research. | Worth checking for local buyers and MTN MoMo or Airtel Money support. | — |

Suggested order: (1) free downloadable resources and the SEO pages that go with them; (2) if downloads are popular, one paid product on a platform you have verified; (3) a "Resources" page that lists products clearly as paid.

Before selling: update the privacy policy (the platform processes buyer data), add refund terms, and make sure product pages state the price and what the buyer gets.
