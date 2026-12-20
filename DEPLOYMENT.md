# Deploying CleanText (free)

This guide takes you from the project folder to a live site on a free Cloudflare address, with a working contact form that emails your Gmail inbox. Nothing here costs money.

The project runs on **either** of Cloudflare's two free hosting products, with the same code:

| | Cloudflare **Workers** (current live site) | Cloudflare **Pages** |
|---|---|---|
| Address | `https://cleantext-tools.hakusilas.workers.dev` | `https://<project>.pages.dev` |
| Config used | `wrangler.jsonc` + `worker/index.js` | `functions/api/contact.js` |
| Contact form | `/api/contact` runs the Worker; pages are static assets | `/api/contact` runs the Pages Function |

Cloudflare's dashboard now recommends Workers for new projects. Follow the **Workers** steps unless you deliberately created a Pages project.

**Time needed:** about 1 hour the first time.

**What you need:** a GitHub account, a Cloudflare account and a Gmail account with 2-Step Verification. All three are free.

> **Why Git, not drag-and-drop?** The contact form needs server code (`worker/index.js` on Workers, `functions/` on Pages). Drag-and-drop uploads deploy static files only, so the site would load but the form would not work. Deploy from GitHub (recommended) or with the Wrangler command line (section 4B).

---

## 0. Before you start: protect your existing `.env` file

The project folder contains a `.env` file with Gmail credentials (`EMAIL_PASS` …). It is **not** used by this website and must never be uploaded:

- `.gitignore` already excludes `.env`, `.env.*` and `.dev.vars`, so Git will not commit them.
- The delivered ZIP does not contain them.
- `node scripts/check.mjs` fails if any of their secret values appear in a deployable file.

The website uses **different names** (`SMTP_USER`, `SMTP_PASSWORD` …), which you will enter in Cloudflare's encrypted secret store in step 6. After that, delete `.env` from your computer. If you think that App Password was ever shared or uploaded, revoke it at <https://myaccount.google.com/apppasswords> and create a new one.

## 1. Check that the project builds (on your computer)

You need Node.js 18 or newer from <https://nodejs.org> (LTS version).

```bash
cd clean-text
node scripts/build.mjs        # creates public/
npm test                      # 61 unit tests, no install needed
node scripts/check.mjs --dev  # SEO, links and secret-leak checks
npm run dev                   # preview at http://localhost:8788 (contact form uses a fake mail server)
```

## 2. Put the project on GitHub

1. Create a free account at <https://github.com>.
2. Create a **new repository**, for example `cleantext`. *Private* is fine: Cloudflare can still deploy it.
3. Upload the project. Either:
   - **With Git** (recommended):
     ```bash
     cd clean-text
     git init
     git add .
     git status          # make sure .env, .dev.vars, node_modules/ and public/ are NOT listed
     git commit -m "CleanText website"
     git branch -M main
     git remote add origin https://github.com/<your-user>/cleantext.git
     git push -u origin main
     ```
   - **Or in the browser:** on the repository page choose *Add file → Upload files* and drag in the project files. Do **not** upload `.env`, `.dev.vars`, `node_modules/` or `public/`.

## 3. Create the Cloudflare project

### 3A. Workers (recommended; this is how the live site was created)

1. Create a free account at <https://dash.cloudflare.com/sign-up>.
2. **Workers & Pages → Create → Import a repository** (Connect to Git). Authorise GitHub and choose the repository.
3. **Project name** must be `cleantext-tools`, the same as `"name"` in `wrangler.jsonc`. If you choose another name, change it in that file too. The address becomes `https://cleantext-tools.<your-account>.workers.dev`.
4. Build settings (Worker → **Settings → Build**):
   | Setting | Value |
   |---|---|
   | Build command | `node scripts/build.mjs` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | *(leave empty)* |
5. Deploy. `wrangler.jsonc` tells Cloudflare to serve `public/` as static files (free, unlimited), to run the Worker only for `/api/*`, and to show the CleanText 404 page for unknown URLs.

### 3B. Pages (alternative)

1. **Workers & Pages → Create → Pages → Connect to Git**, then choose the repository.
2. **Project name:** this becomes your address, e.g. `cleantext-tools` → `https://cleantext-tools.pages.dev`.
3. Build settings:
   | Setting | Value |
   |---|---|
   | Framework preset | None |
   | Build command | `node scripts/build.mjs` |
   | Build output directory | `public` |
   | Root directory | *(leave empty)* |
4. Click **Save and Deploy**. The `functions/` folder is detected automatically.

## 4. Set your real address and redeploy

1. Open `site.config.json` and set `siteUrl` to the address from step 3, **without** a trailing slash. It is already set for the live Worker:
   ```json
   "siteUrl": "https://cleantext-tools.hakusilas.workers.dev"
   ```
2. Run `node scripts/build.mjs && node scripts/check.mjs`. It must end with **All checks passed.**
3. Commit and push (`git commit -am "Set site URL" && git push`). Cloudflare redeploys automatically.

Canonical URLs, Open Graph tags, the sitemap and robots.txt all come from `siteUrl`. Never leave the placeholder in a live site.

### 4B. Alternative: deploy from your computer with Wrangler (no GitHub)

```bash
node scripts/build.mjs
npx wrangler deploy                                              # Workers
# or: npx wrangler pages deploy public --project-name=<project>  # Pages
```
Run this from the project folder. The first run asks you to log in to Cloudflare. Secrets are set the same way as in step 6.

## 5. Create a Gmail App Password

Gmail does not accept your normal password from programs. It accepts an **App Password**: a separate 16-character password that only allows sending and receiving mail, and that you can revoke at any time.

1. Turn on **2-Step Verification**: <https://myaccount.google.com/signinoptions/twosv>. App Passwords are only available when it is on.
2. Open <https://myaccount.google.com/apppasswords> (sign in again if asked).
   If the page says the setting is not available, your account may use only security keys, be a work or school account whose administrator disabled it, or have Advanced Protection turned on. In that case use the Apps Script option (section 6B).
3. Enter a name such as `CleanText website` and click **Create**.
4. Google shows a 16-letter password in four groups, like `xxxx xxxx xxxx xxxx`. **Copy it now**: it is shown only once. Spaces don't matter; the site removes them.
5. Do **not** paste it into any project file, chat or email. It goes only into Cloudflare (next step) and, if you want to test locally, into `.dev.vars`.

## 6. Add the contact-form settings to Cloudflare

In the Cloudflare dashboard: **Workers & Pages → your project → Settings → Variables and Secrets → Add**. (On Pages, add them for the **Production** environment.)

| Name | Value | Type |
|---|---|---|
| `CONTACT_EMAIL` | the Gmail address that should receive messages | Text |
| `SMTP_USER` | your full Gmail address (the account that created the App Password) | Text |
| `SMTP_PASSWORD` | the 16-character App Password | **Secret (Encrypt)** |
| `SMTP_PORT` | `465` (optional; this is the default) | Text |
| `SMTP_HOST` | `smtp.gmail.com` (optional; this is the default) | Text |

`CONTACT_EMAIL` and `SMTP_USER` are usually the same address. After you save a secret, Cloudflare never shows it again; that is expected.

**Workers:** saving a variable or secret in the dashboard deploys it immediately. `wrangler.jsonc` sets `"keep_vars": true`, so your next Git deploy will not delete them.
**Pages:** variables only take effect in a **new deployment**. Go to **Deployments → Retry deployment** (or push any commit), and make sure **Settings → Runtime → Compatibility date** is set.

Optional extra protection: create a KV namespace (**Storage & Databases → KV → Create**), then bind it with the variable name `CONTACT_RATE_KV`. On Pages, use **Settings → Bindings**. On Workers, add it to `wrangler.jsonc` as `"kv_namespaces": [{ "binding": "CONTACT_RATE_KV", "id": "<namespace id>" }]`; bindings added only in the dashboard are replaced on the next deploy. This makes the "3 messages per 10 minutes" limit shared across all Cloudflare servers. KV's free tier is enough.

### 6A. Test the live contact form (required)

Direct Gmail SMTP from Cloudflare has been **tested locally in Cloudflare's own runtime** (workerd), and works up to Gmail's sign-in step (see TESTING.md). Whether Cloudflare's **production** network lets your Function reach `smtp.gmail.com` can only be confirmed on the live site:

1. Open `https://cleantext-tools.hakusilas.workers.dev/contact/` (or your Pages address), fill in the form with your own details, wait a few seconds and press **Send message**.
2. **Expected:** "Thank you! Your message has been sent." The email arrives in `CONTACT_EMAIL` within a minute. Check the spam folder the first time, and mark it *Not spam*.
3. If you see "could not be sent right now":
   - Read the logs. Workers: your Worker → **Observability → Logs** (or **Logs → Begin log stream**). Pages: project → **Functions → Real-time logs**. Send the form again and find the line starting with `contact:`:
     | Log says | Meaning and fix |
     |---|---|
     | `not configured` / `missing` | A variable is missing or misspelled, or you didn't redeploy after adding it (step 6). |
     | `failed at AUTH (535)` | Gmail rejected the App Password. Create a new one, update `SMTP_PASSWORD`, redeploy. |
     | `failed at AUTH (534)` | Google blocked the sign-in. Open the Gmail account's security alerts and approve it, or use 6B. |
     | `failed at connection` or `timeout` | Cloudflare could not reach Gmail. Try `SMTP_PORT` = `587`, redeploy and test again. If it still fails, use 6B. |
4. Also test: an invalid email address (an error appears under the field), and sending the same message twice (only one email arrives).

### 6B. Fallback: Google Apps Script (only if SMTP does not work)

This uses Google's **MailApp** service from your Google account instead of SMTP. It is free, needs no App Password, and is limited by Google's daily email quota for consumer accounts (Google lists the current quotas at <https://developers.google.com/apps-script/guides/services/quotas>).

1. Go to <https://script.google.com> → **New project**. Replace the code with the contents of `apps-script/Code.gs` from this project and save.
2. **Project Settings → Script properties → Add**: `SHARED_SECRET` = a long random string (at least 24 characters, e.g. from a password manager). Optionally `RECIPIENT` = the address to send to (defaults to your own).
3. **Deploy → New deployment → Select type: Web app.** *Execute as:* **Me**. *Who has access:* **Anyone**. Click **Deploy** and authorise the permissions it asks for (sending email as you).
4. Copy the **Web app URL** (it ends with `/exec`).
5. In Cloudflare, add: `CONTACT_TRANSPORT` = `apps-script`, `APPS_SCRIPT_URL` = the URL, `APPS_SCRIPT_SECRET` = the same secret (**Encrypt**). Redeploy and repeat test 6A.

"Anyone" means anyone with the URL could call the script, but without the secret it refuses to send. Keep the URL and secret private.

## 7. Check the live website

- Open every page from the footer. Visit `/sitemap.xml`, `/robots.txt`, and a made-up URL such as `/xyz` (you should see the CleanText 404 page).
- On a tool page, open DevTools → **Network**, clean some text, and confirm that **no request** is made.
- DevTools → Network → the page → *Response headers*: the tool pages show `Content-Security-Policy … connect-src 'none'`; `/contact/` shows `connect-src 'self'`.
- Open the site on a real phone: paste, clean, copy, download, and send a contact message.
- Run <https://pagespeed.web.dev> on `/` and `/word-counter/`.

## 8. Connect Google Search Console and submit the sitemap

`*.workers.dev` and `*.pages.dev` addresses cannot use a *Domain* property (that needs DNS access). Use a **URL-prefix** property:

1. <https://search.google.com/search-console> → **Add property → URL prefix** → `https://cleantext-tools.hakusilas.workers.dev/`.
2. Choose **HTML tag** verification. Copy only the `content="…"` value.
3. Put it in `site.config.json` as `"googleSiteVerification": "…"`, then push. The tag is added to the home page only.
4. Click **Verify**.
5. **Sitemaps** → submit `sitemap.xml`.
6. **URL inspection** → enter the home page and each tool page → **Request indexing**.

Search Console data appears after days to weeks. Indexing and rankings are never guaranteed.

## 9. Monitor

| What | Where | How often |
|---|---|---|
| Contact form errors | Workers: Observability → Logs. Pages: Functions → Real-time logs. (Lines start with `contact:`.) | when a message seems missing |
| Worker/Function usage | Cloudflare → Workers & Pages → overview. The free plan allows 100,000 requests per day to Workers/Functions; static files don't count, and only `/api/*` runs code here. | monthly |
| Indexing problems, search queries | Search Console → Pages, Performance | weekly at first, then monthly |
| Speed | Search Console → Core Web Vitals (after enough visits), PageSpeed Insights | monthly |
| Gmail | Make sure contact emails don't land in spam; keep 2-Step Verification on | monthly |

Send yourself a test message through the form once a month: Google can revoke App Passwords, for example after you change your Google password.

## 10. Updating the site

Edit files → `npm run test:all` → commit and push. Cloudflare rebuilds in about a minute. You can roll back under **Deployments**.

## 11. Moving to your own domain later

1. Worker → **Settings → Domains & Routes → Add → Custom domain** (Pages: project → **Custom domains**), then follow the DNS steps.
2. Change `siteUrl` in `site.config.json`, and add the new origin to `ALLOWED_ORIGINS` only if the form must also work on the old address.
3. Add the new domain to Search Console (a *Domain* property works now) and submit the sitemap again.
4. Optionally redirect the `workers.dev`/`pages.dev` address to the domain with a Cloudflare redirect rule. The canonical tags already point to `siteUrl`.
