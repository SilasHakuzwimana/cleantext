#!/usr/bin/env node
/**
 * Browser end-to-end tests. Requires a built public/ folder and Chrome/Chromium.
 *   npm run build && npm run e2e
 * Set CHROME_PATH if Chrome is not at a standard location.
 */
import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import * as PDFLib from "../../src/vendor/pdf-lib/pdf-lib.esm.min.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = 8799;
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_PATH || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]
  .find((p) => existsSync(p));
if (!CHROME) throw new Error("Chrome not found. Set CHROME_PATH.");

const TOOL_PAGES = ["/", "/remove-extra-spaces/", "/remove-line-breaks/", "/remove-duplicate-lines/",
  "/remove-special-characters/", "/clean-pdf-text/", "/uppercase-converter/"];
const PDF_PAGES = ["/pdf-to-text/", "/merge-pdf/", "/split-pdf/", "/organize-pdf/", "/images-to-pdf/", "/sign-pdf/", "/edit-pdf/"];
const PAGES = [...TOOL_PAGES, "/word-counter/", "/pdf-tools/", ...PDF_PAGES, "/about/", "/privacy/", "/contact/", "/terms/", "/affiliate-disclosure/"];

let passed = 0;
let failed = 0;
const results = [];
async function check(name, fn) {
  try {
    await fn();
    passed++;
    results.push(`PASS  ${name}`);
  } catch (e) {
    failed++;
    results.push(`FAIL  ${name}\n      ${String(e.message).split("\n").join("\n      ")}`);
  }
}

// --mock-email: the contact form talks to an in-memory fake mail server, never to Gmail.
const server = spawn(process.execPath, [join(ROOT, "scripts", "serve.mjs"), String(PORT), "--mock-email"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 600));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const context = browser.defaultBrowserContext();
await context.overridePermissions(BASE, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);

/** Open a page and record console errors, page errors and every network request. */
async function open(path, viewport = { width: 1366, height: 900 }) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  // The app scrolls smoothly to the result unless reduced motion is requested;
  // mid-scroll, coordinate-based clicks could land on the wrong element.
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const errors = [];
  const requests = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warn") errors.push(`${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("request", (r) => requests.push(r.url()));
  const res = await page.goto(BASE + path, { waitUntil: "networkidle0" });
  return { page, errors, requests, status: res.status() };
}

async function setInput(page, text) {
  await page.$eval("#input", (el, t) => { el.value = t; el.dispatchEvent(new Event("input", { bubbles: true })); }, text);
}
/** Click "Clean text" and wait until the (asynchronous) cleaning has finished. */
async function clean(page) {
  await page.click("#cleanBtn");
  await page.waitForFunction(() => !document.getElementById("cleanBtn").hasAttribute("aria-busy"));
}
const val = (page, sel) => page.$eval(sel, (el) => el.value);
const text = (page, sel) => page.$eval(sel, (el) => el.textContent.trim());
async function setOption(page, key, value) {
  await page.evaluate((k, v) => {
    const els = [...document.querySelectorAll(`[data-opt="${k}"]`)];
    for (const el of els) {
      if (el.type === "checkbox") el.checked = v;
      else if (el.type === "radio") el.checked = el.value === v;
      else el.value = v;
    }
    els[0].dispatchEvent(new Event("change", { bubbles: true }));
  }, key, value);
}
async function uncheckAll(page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-opt][type="checkbox"]')) el.checked = false;
    document.getElementById("opt-tabs").value = "keep";
    document.getElementById("opt-lineEndings").value = "lf";
    document.querySelector('[data-opt="textCase"][value="none"]').checked = true;
    document.getElementById("tool").dispatchEvent(new Event("change", { bubbles: true }));
  });
}

try {
  /* ---------- every page loads cleanly ---------- */
  for (const path of [...PAGES, "/does-not-exist/"]) {
    await check(`page ${path} loads without errors, only same-origin requests`, async () => {
      const { page, errors, requests, status } = await open(path);
      assert.equal(status, path === "/does-not-exist/" ? 404 : 200);
      // the 404 page itself is reported by Chrome as a failed resource; that is expected
      assert.deepEqual(errors.filter((e) => !(path === "/does-not-exist/" && /status of 404/.test(e))), []);
      const external = requests.filter((u) => !u.startsWith(BASE) && !u.startsWith("data:"));
      assert.deepEqual(external, [], "no third-party requests");
      assert.equal(await page.$$eval("h1", (h) => h.length), 1, "exactly one h1");
      await page.close();
    });
  }

  /* ---------- mobile and tablet layout ---------- */
  for (const [label, vp] of [["phone 360px", { width: 360, height: 740, isMobile: true, hasTouch: true }], ["tablet 768px", { width: 768, height: 1024, isMobile: true, hasTouch: true }]]) {
    for (const path of [...PAGES, "/does-not-exist/"]) {
      await check(`page ${path} has no horizontal overflow on ${label}`, async () => {
        const { page } = await open(path, vp);
        const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
        assert.ok(sw <= iw, `scrollWidth ${sw} > innerWidth ${iw}`);
        await page.close();
      });
    }
  }

  /* ---------- SEO metadata in the rendered pages ---------- */
  await check("every indexable page has a unique title, description, canonical and Open Graph tags", async () => {
    const seen = new Set();
    for (const path of PAGES) {
      const { page } = await open(path);
      const m = await page.evaluate(() => ({
        title: document.title,
        desc: document.querySelector('meta[name="description"]')?.content,
        canonical: document.querySelector('link[rel="canonical"]')?.href,
        og: document.querySelector('meta[property="og:title"]')?.content,
      }));
      assert.ok(m.title && m.desc && m.canonical && m.og, `${path}: ${JSON.stringify(m)}`);
      assert.ok(m.canonical.endsWith(path), `${path} canonical ${m.canonical}`);
      assert.ok(!seen.has(m.title), `duplicate title ${m.title}`);
      seen.add(m.title);
      await page.close();
    }
  });

  /* ---------- tool behaviour on every tool page ---------- */
  const EXPECT = {
    "/": ["  Hello   world  \n\n\n\nSecond\u200B line ", "Hello world\n\nSecond line"],
    "/remove-extra-spaces/": ["  too    many   spaces  \nok", "too many spaces\nok"],
    "/remove-line-breaks/": ["one\ntwo\n\nthree\nfour", "one two\n\nthree four"],
    "/remove-duplicate-lines/": ["a\nb\na\n  b\nc", "a\nb\nc"],
    "/remove-special-characters/": ["Price™ → $5 🎉 café!", "Price 5 café!"],
    "/clean-pdf-text/": ["The infor-\nmation was\u00A0col-\nlected  here.\n\nNext para.", "The information was collected here.\n\nNext para."],
    "/uppercase-converter/": ["naïve café ß 👍🏽 straße", "NAÏVE CAFÉ SS 👍🏽 STRASSE"],
  };
  for (const path of TOOL_PAGES) {
    await check(`tool ${path}: preset cleans sample input correctly, network stays silent`, async () => {
      const { page, errors, requests } = await open(path);
      const before = requests.length;
      await setInput(page, EXPECT[path][0]);
      await clean(page);
      await page.waitForFunction(() => document.getElementById("output").value !== "");
      assert.equal(await val(page, "#output"), EXPECT[path][1]);
      assert.equal(await val(page, "#input"), EXPECT[path][0], "input is preserved");
      assert.match(await text(page, "#status"), /^Done:/);
      assert.equal(requests.length, before, "cleaning made no network requests");
      assert.deepEqual(errors, []);
      await page.close();
    });
    await check(`tool ${path}: "Try an example" loads text that the preset changes`, async () => {
      const { page } = await open(path);
      await page.click("#sampleBtn");
      const sample = await val(page, "#input");
      assert.ok(sample.length > 50);
      await clean(page);
      await page.waitForFunction(() => document.getElementById("output").value !== "");
      assert.notEqual(await val(page, "#output"), sample);
      await page.close();
    });
  }

  /* ---------- detailed interactions on the home page ---------- */
  const { page, errors } = await open("/");

  await check("buttons are disabled until there is a result", async () => {
    for (const id of ["copyBtn", "downloadBtn", "replaceBtn"]) {
      assert.equal(await page.$eval(`#${id}`, (b) => b.disabled), true, id);
    }
  });

  await check("empty input shows an error and does not clean", async () => {
    await setInput(page, "");
    await clean(page);
    assert.match(await text(page, "#status"), /Paste or type some text first/);
    assert.equal(await page.$eval("#status", (e) => e.className), "status status-error");
    assert.equal(await val(page, "#output"), "");
  });

  await check("no options selected shows an error", async () => {
    await uncheckAll(page);
    await setInput(page, "abc");
    await clean(page);
    assert.match(await text(page, "#status"), /Select at least one cleaning option/);
    assert.equal(await val(page, "#output"), "");
  });

  await check("each case conversion works", async () => {
    await uncheckAll(page);
    await setInput(page, "the QUICK brown fox. it jumps");
    const cases = { upper: "THE QUICK BROWN FOX. IT JUMPS", lower: "the quick brown fox. it jumps", title: "The Quick Brown Fox. It Jumps", sentence: "The quick brown fox. It jumps" };
    for (const [mode, expected] of Object.entries(cases)) {
      await setOption(page, "textCase", mode);
      await clean(page);
      await page.waitForFunction((e) => document.getElementById("output").value === e, { timeout: 2000 }, expected);
    }
    await setOption(page, "textCase", "none");
  });

  await check("sub-options are hidden until their parent is ticked", async () => {
    await uncheckAll(page);
    const hidden = () => page.$eval('.sub[data-parent="lineBreaks"]', (e) => getComputedStyle(e).display === "none");
    assert.equal(await hidden(), true);
    await page.click("#opt-lineBreaks");
    assert.equal(await hidden(), false);
    await page.click("#opt-lineBreaks");
  });

  await check("special characters: custom mode shows its own input and removes listed characters", async () => {
    await uncheckAll(page);
    await page.click("#opt-special");
    await page.click('[data-opt="specialMode"][value="custom"]');
    assert.equal(await page.$eval("#opt-removeChars", (e) => e.closest(".field").hidden), false);
    assert.equal(await page.$eval("#opt-keepChars", (e) => e.closest(".field").hidden), true);
    await page.type("#opt-removeChars", "*#");
    await setInput(page, "**bold** #tag");
    await clean(page);
    assert.equal(await val(page, "#output"), "bold tag", await text(page, "#status"));
  });

  await check("Ctrl+Enter cleans", async () => {
    await uncheckAll(page);
    await setOption(page, "textCase", "upper");
    await setInput(page, "shortcut");
    await page.focus("#input");
    await page.keyboard.down("Control");
    await page.keyboard.press("Enter");
    await page.keyboard.up("Control");
    await page.waitForFunction(() => document.getElementById("output").value === "SHORTCUT");
    assert.equal(await val(page, "#output"), "SHORTCUT");
  });

  await check("stale-result badge appears when input changes after cleaning", async () => {
    assert.equal(await text(page, "#previewBadge"), "Preview");
    await page.type("#input", "!");
    assert.match(await text(page, "#previewBadge"), /Out of date/);
  });

  await check("copy puts the result on the clipboard", async () => {
    await uncheckAll(page);
    await setOption(page, "extraSpaces", true);
    await setInput(page, "copy   me 👍🏽 café");
    await clean(page);
    await page.click("#copyBtn");
    await page.waitForFunction(() => /Copied/.test(document.getElementById("status").textContent));
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(clip, "copy me 👍🏽 café");
    assert.match(await text(page, "#status"), /Copied 14 characters/);
  });

  await check("download saves a UTF-8 .txt file with the exact result", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cleantext-dl-"));
    const cdp = await page.createCDPSession();
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir });
    await page.click("#downloadBtn");
    let file = null;
    for (let i = 0; i < 50 && !file; i++) {
      await new Promise((r) => setTimeout(r, 100));
      file = readdirSync(dir).find((f) => f === "cleaned-text.txt");
    }
    assert.ok(file, "file downloaded");
    assert.equal(readFileSync(join(dir, file), "utf8"), "copy me 👍🏽 café");
    assert.match(await text(page, "#status"), /Downloaded cleaned-text\.txt/);
  });

  await check("Word and PDF downloads produce valid files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cleantext-dl-"));
    const cdp = await page.createCDPSession();
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir });
    await uncheckAll(page);
    await setOption(page, "extraSpaces", true);
    await setInput(page, "Résumé   “draft” – €5\nSecond   line");
    await clean(page);
    for (const [btn, name, magic] of [["#docxBtn", "cleaned-text.docx", "PK"], ["#pdfBtn", "cleaned-text.pdf", "%PDF-1.4"]]) {
      await page.click(btn);
      let file = null;
      for (let i = 0; i < 50 && !file; i++) { await new Promise((r) => setTimeout(r, 100)); file = readdirSync(dir).find((f) => f === name); }
      assert.ok(file, `${name} downloaded`);
      const bytes = readFileSync(join(dir, file));
      assert.equal(bytes.subarray(0, magic.length).toString("latin1"), magic);
      assert.match(await text(page, "#status"), new RegExp(`Downloaded ${name.replace(".", "\\.")}`));
    }
    const pdf = readFileSync(join(dir, "cleaned-text.pdf")).toString("latin1");
    assert.ok(pdf.includes(String.raw`(R\351sum\351 \223draft\224 \226 \2005) Tj`), "accents and typographic characters encoded");
    const docx = readFileSync(join(dir, "cleaned-text.docx")).toString("utf8");
    assert.match(docx, /Résumé “draft” – €5/);
  });

  await check("PDF with emoji or non-Latin text falls back to the browser's Save as PDF", async () => {
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await setInput(page, "Привет   👋");
    await clean(page);
    await page.click("#pdfBtn");
    await page.waitForFunction(() => window.__printed === 1);
    assert.match(await text(page, "#status"), /Save as PDF/);
    assert.equal(await page.$eval("#printArea", (e) => e.textContent), "Привет 👋");
    assert.equal(await page.evaluate(() => document.body.classList.contains("print-result")), true);
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    assert.equal(await page.evaluate(() => document.body.classList.contains("print-result")), false);
  });

  await check("use as input, undo, clear and undo again restore the right state", async () => {
    await uncheckAll(page);
    await setOption(page, "extraSpaces", true);
    const prevOutput = await val(page, "#output");
    await setInput(page, "copy   me 👍🏽 café");
    await clean(page);
    await page.click("#replaceBtn");
    assert.equal(await val(page, "#input"), "copy me 👍🏽 café");
    assert.equal(await val(page, "#output"), "");
    await page.click("#undoBtn");
    assert.equal(await val(page, "#input"), "copy   me 👍🏽 café");
    assert.equal(await val(page, "#output"), "copy me 👍🏽 café");
    await page.click("#clearBtn");
    assert.equal(await val(page, "#input"), "");
    assert.equal(await val(page, "#output"), "");
    assert.match(await text(page, "#inputStats"), /^0 words/);
    await page.click("#undoBtn");
    assert.equal(await val(page, "#input"), "copy   me 👍🏽 café");
    assert.equal(await val(page, "#output"), "copy me 👍🏽 café");
    await page.click("#undoBtn"); // undo the clean itself
    assert.equal(await val(page, "#output"), prevOutput);
  });

  await check("statistics count words, characters, characters without spaces and lines", async () => {
    await setInput(page, "Hello wörld 👋🏽\r\nsecond line");
    assert.equal(await text(page, "#inputStats"), "5 words · 25 characters · 21 without spaces · 2 lines · 1 paragraph");
    await setInput(page, "One.\n\nTwo.\n\n\nThree.");
    assert.match(await text(page, "#inputStats"), /6 lines · 3 paragraphs$/);
  });

  await check("Windows (CRLF) line endings are kept in copied and downloaded text", async () => {
    // Browsers normalize CRLF to LF inside <textarea>, so the app must keep the exact result itself.
    await uncheckAll(page);
    await setOption(page, "lineEndings", "crlf");
    await setInput(page, "a\r\nb\rc\nd");
    await clean(page);
    assert.equal(await val(page, "#output"), "a\nb\nc\nd", await text(page, "#status"));
    await page.click("#copyBtn");
    await page.waitForFunction(() => /Copied/.test(document.getElementById("status").textContent));
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "a\r\nb\r\nc\r\nd");
    const dir = mkdtempSync(join(tmpdir(), "cleantext-dl-"));
    const cdp = await page.createCDPSession();
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir });
    await page.click("#downloadBtn");
    let file = null;
    for (let i = 0; i < 50 && !file; i++) { await new Promise((r) => setTimeout(r, 100)); file = readdirSync(dir).find((f) => f === "cleaned-text.txt"); }
    assert.equal(readFileSync(join(dir, file), "utf8"), "a\r\nb\r\nc\r\nd");
    await setOption(page, "lineEndings", "lf");
  });

  await check("very long text (1 MB) cleans with busy state and without errors", async () => {
    await uncheckAll(page);
    await setOption(page, "extraSpaces", true);
    await setOption(page, "duplicates", true);
    const big = "Line   with  spaces and émoji 🎉\n".repeat(32000);
    await setInput(page, big);
    // Measure inside the page: from click until the result is shown and the button is re-enabled.
    const ms = await page.evaluate(() => new Promise((resolve) => {
      const btn = document.getElementById("cleanBtn");
      const t0 = performance.now();
      const obs = new MutationObserver(() => {
        if (!btn.disabled) { obs.disconnect(); requestAnimationFrame(() => resolve(Math.round(performance.now() - t0))); }
      });
      obs.observe(btn, { attributes: true });
      btn.click();
    }));
    assert.equal(await val(page, "#output"), "Line with spaces and émoji 🎉\n");
    assert.match(await text(page, "#status"), /31,999 duplicate lines removed/);
    const inPage = await page.evaluate(async (t) => {
      const { cleanText } = await import("/assets/clean.js");
      const s = performance.now();
      cleanText(t, { extraSpaces: true, duplicates: true });
      return Math.round(performance.now() - s);
    }, big);
    results.push(`      (1 MB: ${inPage} ms cleaning, ${ms} ms from click to result shown)`);
  });

  await check("trim mode: leading only keeps trailing spaces, trailing only keeps indentation", async () => {
    await uncheckAll(page);
    await setOption(page, "trim", true);
    await setOption(page, "trimMode", "start");
    await setInput(page, "   a   \n  b  ");
    await clean(page);
    assert.equal(await val(page, "#output"), "a   \nb  ");
    await setOption(page, "trimMode", "end");
    await clean(page);
    assert.equal(await val(page, "#output"), "   a\n  b");
    await setOption(page, "trimMode", "both");
  });

  await check("user text containing HTML is shown as text, never as markup", async () => {
    await uncheckAll(page);
    await setOption(page, "extraSpaces", true);
    await setInput(page, '<img src=x onerror="window.__xss=1"> <b>bold</b>');
    await clean(page);
    assert.equal(await val(page, "#output"), '<img src=x onerror="window.__xss=1"> <b>bold</b>');
    assert.equal(await page.evaluate(() => window.__xss), undefined);
  });

  await check("keyboard: every control is reachable with Tab", async () => {
    const ids = await page.evaluate(() => [...document.querySelectorAll("#tool button, #tool textarea, #tool input, #tool select")]
      .filter((el) => !el.disabled && el.offsetParent !== null && el.tabIndex >= 0).length);
    assert.ok(ids > 15);
  });

  await check("no JavaScript errors during the whole home-page session", async () => {
    assert.deepEqual(errors, []);
  });
  await page.close();

  /* ---------- word counter ---------- */
  {
    const { page: wc, errors: wcErrors, requests } = await open("/word-counter/");
    await check("word counter: live counts, reading time and frequent words", async () => {
      const before = requests.length;
      await wc.focus("#counterInput");
      await wc.keyboard.type("Dr. Smith arrived. She was late!\n\nThe meeting started, late late.");
      const t = (id) => wc.$eval(`#${id}`, (e) => e.textContent);
      assert.equal(await t("cWords"), "11");
      assert.equal(await t("cSentences"), "3");
      assert.equal(await t("cParagraphs"), "2");
      assert.equal(await t("cLines"), "3");
      assert.equal(await t("cChars"), "65");
      assert.equal(await t("cReading"), "3 sec");
      const top = await wc.$$eval("#topWords li", (lis) => lis.map((l) => l.textContent));
      assert.equal(top[0], "late3×");
      assert.equal(requests.length, before, "counting made no network requests");
    });
    await check("word counter: clear, undo and example", async () => {
      const t = (id) => wc.$eval(`#${id}`, (e) => e.textContent);
      await wc.click("#counterClear");
      assert.equal(await t("cWords"), "0");
      assert.equal(await wc.$eval("#topWordsEmpty", (e) => e.hidden), false);
      await wc.click("#counterUndo");
      assert.equal(await t("cWords"), "11");
      await wc.click("#counterSample");
      assert.ok(Number(await t("cWords")) > 20);
      await wc.click("#counterCopy");
      await wc.waitForFunction(() => /copied/.test(document.getElementById("counterStatus").textContent));
    });
    await check("word counter: HTML in text is displayed as text in the word list", async () => {
      await wc.$eval("#counterInput", (el) => { el.value = "<b>x</b> <b>x</b> <img src=q onerror=window.__x=1>"; el.dispatchEvent(new Event("input")); });
      assert.equal(await wc.$$eval("#topWords b, #topWords img", (e) => e.length), 0);
      assert.equal(await wc.evaluate(() => window.__x), undefined);
    });
    await check("word counter: no JavaScript errors", async () => assert.deepEqual(wcErrors, []));
    await wc.close();
  }

  /* ---------- contact form (fake mail server) ---------- */
  {
    const outbox = async () => (await fetch(`${BASE}/__outbox`)).json();
    const { page: cf, errors: cfErrors } = await open("/contact/");
    const fill = async (v) => {
      for (const [k, val] of Object.entries(v)) await cf.$eval(`#cf-${k}`, (el, x) => { el.value = x; }, val);
    };
    const submit = async () => {
      await cf.click("#cf-submit");
      await cf.waitForFunction(() => !document.getElementById("cf-submit").hasAttribute("aria-busy") && document.getElementById("cf-status").textContent !== "Sending your message…");
    };
    const status = () => cf.$eval("#cf-status", (e) => e.textContent);

    await check("contact: empty form shows accessible field errors and sends nothing", async () => {
      await submit();
      assert.match(await status(), /correct the highlighted fields/);
      for (const f of ["name", "email", "subject", "message"]) {
        assert.equal(await cf.$eval(`#cf-${f}`, (e) => e.getAttribute("aria-invalid")), "true", f);
        assert.equal(await cf.$eval(`#cf-${f}-err`, (e) => e.hidden), false, f);
      }
      assert.equal(await cf.evaluate(() => document.activeElement.id), "cf-name", "focus moves to first error");
      assert.equal((await outbox()).length, 0);
    });

    await check("contact: invalid email is rejected in the browser", async () => {
      await fill({ name: "Test Person", email: "not-an-email", subject: "Hello", message: "This is a test message." });
      await submit();
      assert.match(await cf.$eval("#cf-email-err", (e) => e.textContent), /valid email/);
      assert.equal(await cf.$eval("#cf-name", (e) => e.getAttribute("aria-invalid")), null);
    });

    await check("contact: too-fast submission is refused by the server", async () => {
      await cf.$eval("#cf-started", (e) => { e.value = String(Date.now()); });
      await fill({ email: "test@example.com" });
      await submit();
      assert.match(await status(), /very fast/);
      assert.equal((await outbox()).length, 0);
    });

    await check("contact: valid submission shows loading state, success, resets the form and is delivered once", async () => {
      await cf.$eval("#cf-started", (e) => { e.value = String(Date.now() - 10000); });
      await fill({ name: "Test Person", email: "test@example.com", subject: "Hello <b>there</b>", message: "Line one\nLine two with café 👍🏽" });
      // double click: only one request may be sent
      await cf.evaluate(() => { const b = document.getElementById("cf-submit"); b.click(); b.click(); });
      await cf.waitForFunction(() => /Thank you/.test(document.getElementById("cf-status").textContent));
      assert.equal(await cf.$eval("#cf-name", (e) => e.value), "", "form reset");
      assert.equal(await cf.evaluate(() => document.activeElement.id), "cf-status", "status message receives focus");
      const box = await outbox();
      assert.equal(box.length, 1, "delivered exactly once");
      const body = Buffer.from(box[0].raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");
      assert.match(body, /Name: {5}Test Person/);
      assert.match(body, /Line two with café 👍🏽/);
      assert.match(box[0].raw, /Reply-To: Test Person <test@example\.com>/);
    });

    await check("contact: page source contains no email address or credentials", async () => {
      const html = await (await fetch(`${BASE}/contact/`)).text();
      const js = await (await fetch(`${BASE}/assets/contact.js`)).text();
      for (const src of [html, js]) {
        const found = (src.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).filter((e) => !/@(example\.com|something\.tld)/.test(e));
        assert.deepEqual(found, [], "no real email addresses");
        assert.ok(!/SMTP_PASSWORD|EMAIL_PASS|smtp\.gmail/i.test(src), "no SMTP details");
      }
    });

    await check("contact: works on a phone-sized screen", async () => {
      const { page: m } = await open("/contact/", { width: 360, height: 740, isMobile: true, hasTouch: true });
      await m.$eval("#cf-started", (e) => { e.value = String(Date.now() - 10000); });
      for (const [k, v] of Object.entries({ name: "Mobile User", email: "mobile@example.com", subject: "From my phone", message: "Sent from a small screen." })) await m.type(`#cf-${k}`, v);
      await m.tap("#cf-submit");
      await m.waitForFunction(() => /Thank you/.test(document.getElementById("cf-status").textContent));
      await m.close();
    });

    await check("contact: no JavaScript errors (expected 400 responses excluded)", async () => {
      assert.deepEqual(cfErrors.filter((e) => !/status of 400/.test(e)), []);
    });
    await cf.close();
  }

  /* ---------- PDF tools ---------- */
  {
    const fx = mkdtempSync(join(tmpdir(), "cleantext-fx-"));
    async function makePdf(name, pages, { offset = 0, password = null } = {}) {
      const d = await PDFLib.PDFDocument.create();
      const font = await d.embedFont(PDFLib.StandardFonts.Helvetica);
      for (let i = 0; i < pages; i++) {
        const p = d.addPage([300 + offset + i, 400]);
        p.drawText(`Hello CleanText page ${i + 1}`, { x: 20, y: 360, size: 12, font });
        p.drawText("The infor-", { x: 20, y: 340, size: 12, font });
        p.drawText("mation is here.", { x: 20, y: 325, size: 12, font });
      }
      if (password) d.encrypt({ userPassword: password, ownerPassword: password });
      const file = join(fx, name);
      writeFileSync(file, await d.save());
      return file;
    }
    const PW = randomBytes(6).toString("hex");
    const pdf3 = await makePdf("three.pdf", 3);
    const pdf2 = await makePdf("two.pdf", 2, { offset: 50 });
    const locked = await makePdf("locked.pdf", 1, { password: PW });
    const notPdf = join(fx, "notes.txt");
    writeFileSync(notPdf, "just text");
    const png = join(fx, "dot.png");
    writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

    const downloadsTo = async (page) => {
      const dir = mkdtempSync(join(tmpdir(), "cleantext-pdf-dl-"));
      const cdp = await page.createCDPSession();
      await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir });
      return dir;
    };
    const waitFile = async (dir, name) => {
      for (let i = 0; i < 100; i++) {
        const f = readdirSync(dir).find((x) => x === name);
        if (f) { await new Promise((r) => setTimeout(r, 100)); return readFileSync(join(dir, f)); }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`${name} was not downloaded; files: ${readdirSync(dir).join(", ")}`);
    };
    const waitIdle = (page) => page.waitForFunction(() => !document.getElementById("runBtn").hasAttribute("aria-busy"), { timeout: 20000 });
    const status = (page) => page.$eval("#pdfStatus", (e) => e.textContent);
    const onlySameOrigin = (reqs) => assert.deepEqual(reqs.filter((u) => !u.startsWith(BASE) && !u.startsWith("blob:") && !u.startsWith("data:")), []);

    await check("PDF to text: extracts every page into the cleaner, then cleans it; nothing uploaded", async () => {
      const { page, errors, requests } = await open("/pdf-to-text/");
      const posts = [];
      page.on("request", (r) => { if (r.method() !== "GET") posts.push(r.url()); });
      const input = await page.$("#fileInput");
      await input.uploadFile(pdf3);
      await page.waitForFunction(() => /Extracted text from 3 pages/.test(document.getElementById("pdfStatus").textContent), { timeout: 20000 });
      const txt = await val(page, "#input");
      for (const n of [1, 2, 3]) assert.ok(txt.includes(`Hello CleanText page ${n}`), txt);
      await clean(page);
      assert.match(await val(page, "#output"), /The information is here\./);
      assert.deepEqual(posts, [], "no uploads");
      onlySameOrigin(requests);
      assert.ok(requests.every((u) => !u.includes("/api/")), "no API calls");
      assert.deepEqual(errors, []);
      await page.close();
    });

    await check("PDF to text: password-protected PDF asks for the password, rejects a wrong one, accepts the right one", async () => {
      const { page, errors } = await open("/pdf-to-text/");
      await (await page.$("#fileInput")).uploadFile(locked);
      await page.waitForFunction(() => !document.getElementById("pdfPasswordField").hidden, { timeout: 20000 });
      assert.match(await status(page), /password-protected/);
      await page.type("#pdfPassword", "wrong-password");
      await page.click("#runBtn");
      await page.waitForFunction(() => /not correct/.test(document.getElementById("pdfStatus").textContent), { timeout: 20000 });
      await page.$eval("#pdfPassword", (e) => { e.value = ""; });
      await page.type("#pdfPassword", PW);
      await page.click("#runBtn");
      await page.waitForFunction(() => /Extracted text from 1 page/.test(document.getElementById("pdfStatus").textContent), { timeout: 20000 });
      assert.match(await val(page, "#input"), /Hello CleanText page 1/);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await check("Merge PDF: order controls, merged file has all pages in order", async () => {
      const { page, errors } = await open("/merge-pdf/");
      const dir = await downloadsTo(page);
      await (await page.$("#fileInput")).uploadFile(pdf3, pdf2);
      await page.waitForFunction(() => document.querySelectorAll("#fileList li").length === 2);
      await page.click('#fileList li:first-child button[aria-label="Move three.pdf down"]');
      assert.deepEqual(await page.$$eval("#fileList strong", (s) => s.map((x) => x.textContent)), ["two.pdf", "three.pdf"]);
      await page.click("#runBtn");
      await waitIdle(page);
      const out = await PDFLib.PDFDocument.load(await waitFile(dir, "two-merged.pdf"));
      assert.deepEqual(out.getPages().map((p) => Math.round(p.getWidth())), [350, 351, 300, 301, 302]);
      assert.match(await status(page), /Done: two-merged\.pdf/);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await check("Merge PDF: non-PDF files are refused with a message; encrypted PDF gives a clear error", async () => {
      const { page } = await open("/merge-pdf/");
      await (await page.$("#fileInput")).uploadFile(notPdf);
      assert.match(await status(page), /Skipped notes\.txt: not a PDF/);
      await (await page.$("#fileInput")).uploadFile(locked, pdf2);
      await page.waitForFunction(() => document.querySelectorAll("#fileList li").length === 2);
      await page.click("#runBtn");
      await waitIdle(page);
      assert.match(await status(page), /locked\.pdf is password-protected/);
      await page.close();
    });

    await check("Split PDF: range extraction and split-every into a ZIP", async () => {
      const { page, errors } = await open("/split-pdf/");
      const dir = await downloadsTo(page);
      await (await page.$("#fileInput")).uploadFile(pdf3);
      await page.waitForFunction(() => /has 3 pages/.test(document.getElementById("pdfStatus").textContent), { timeout: 20000 });
      await page.type("#splitRange", "4");
      await page.click("#runBtn");
      await waitIdle(page);
      assert.match(await status(page), /outside it/);
      await page.$eval("#splitRange", (e) => { e.value = ""; });
      await page.type("#splitRange", "3, 1");
      await page.click("#runBtn");
      await waitIdle(page);
      const part = await PDFLib.PDFDocument.load(await waitFile(dir, "three-pages-3_1.pdf"));
      assert.deepEqual(part.getPages().map((p) => Math.round(p.getWidth())), [302, 300]);
      await page.click('[name="splitMode"][value="every"]');
      await page.click("#runBtn");
      await waitIdle(page);
      const zipBytes = await waitFile(dir, "three-split.zip");
      assert.equal(zipBytes.subarray(0, 2).toString("latin1"), "PK");
      for (const n of [1, 2, 3]) assert.ok(zipBytes.includes(Buffer.from(`three-page-${n}.pdf`)), `zip contains page ${n}`);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await check("Organise PDF: previews render; rotate, delete and reorder are saved", async () => {
      const { page, errors } = await open("/organize-pdf/");
      const dir = await downloadsTo(page);
      await (await page.$("#fileInput")).uploadFile(pdf3);
      await page.waitForFunction(() => document.querySelectorAll(".page-card").length === 3, { timeout: 20000 });
      await page.waitForFunction(() => document.querySelectorAll(".page-thumb canvas").length === 3, { timeout: 20000 });
      await page.click('button[aria-label="Rotate page 1 right"]');
      await page.click('button[aria-label="Delete page 2"]');
      await page.click('button[aria-label="Move page 3 earlier"]');
      assert.match(await status(page), /2 of 3 pages will be kept/);
      await page.click("#runBtn");
      await waitIdle(page);
      const out = await PDFLib.PDFDocument.load(await waitFile(dir, "three-edited.pdf"));
      assert.deepEqual(out.getPages().map((p) => [Math.round(p.getWidth()), p.getRotation().angle]), [[300, 90], [302, 0]]);
      assert.deepEqual(errors, []);
      await page.close();
    });

    /** Draw a PDF (bytes) with the site's own pdf.js and return the colour at each [fx, fy] (fractions of the page). */
    async function samplePdf(page, bytes, pageNo, points) {
      return page.evaluate(async (b64, n, pts) => {
        const pdfjs = await import("/vendor/pdfjs/pdf.min.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
        const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const task = pdfjs.getDocument({ data, useWasm: false, isEvalSupported: false, verbosity: 0, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/" });
        const doc = await task.promise;
        const pg = await doc.getPage(n);
        const vp = pg.getViewport({ scale: 1 });
        const c = document.createElement("canvas");
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        await pg.render({ canvas: c, viewport: vp }).promise;
        const g = c.getContext("2d");
        const out = pts.map(([fx, fy]) => [...g.getImageData(Math.round(fx * c.width), Math.round(fy * c.height), 1, 1).data.slice(0, 3)]);
        const text = (await pg.getTextContent()).items.map((t) => t.str).join("|");
        await task.destroy();
        return { colours: out, text };
      }, Buffer.from(bytes).toString("base64"), pageNo, points);
    }
    const boxOf = (page, sel) => page.$eval(sel, (el) => ({ l: parseFloat(el.style.left) / 100, t: parseFloat(el.style.top) / 100, w: parseFloat(el.style.width) / 100, h: parseFloat(el.style.height) / 100 }));

    // A black page rotated 90°: the hardest case for placing things where the user sees them.
    const blackRotated = join(fx, "rotated.pdf");
    {
      const d = await PDFLib.PDFDocument.create();
      const p = d.addPage([400, 600]);
      p.drawRectangle({ x: 0, y: 0, width: 400, height: 600, color: PDFLib.rgb(0, 0, 0) });
      p.setRotation(PDFLib.degrees(90));
      d.addPage([400, 600]);
      writeFileSync(blackRotated, await d.save());
    }

    await check("Sign PDF: draw a signature, add the date, drag, save; signature and date are in the PDF", async () => {
      const { page, errors, requests } = await open("/sign-pdf/");
      const dir = await downloadsTo(page);
      await (await page.$("#fileInput")).uploadFile(pdf3);
      await page.waitForFunction(() => document.querySelectorAll(".ed-page").length === 3, { timeout: 20000 });
      await page.waitForFunction(() => document.querySelector(".ed-page canvas").width > 0, { timeout: 20000 });
      assert.match(await status(page), /three\.pdf is open \(3 pages\)/);
      await page.click('[data-add="signature"]');
      await page.waitForSelector("#sigDialog[open]");
      const pad = await (await page.$("#sigPad")).boundingBox();
      await page.mouse.move(pad.x + 30, pad.y + 100);
      await page.mouse.down();
      for (let i = 1; i <= 20; i++) await page.mouse.move(pad.x + 30 + i * 12, pad.y + 100 + Math.sin(i / 2) * 30);
      await page.mouse.up();
      await page.click("#sigUse");
      await page.waitForSelector(".ed-item.ed-signature img");
      assert.equal(await page.$eval("#sigDialog", (d) => d.open), false, "dialog closed");
      // drag the signature 60 px right and 40 px down
      const before = await boxOf(page, ".ed-signature");
      const b = await (await page.$(".ed-signature")).boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2 + 40, { steps: 5 });
      await page.mouse.up();
      const after = await boxOf(page, ".ed-signature");
      assert.ok(after.l > before.l && after.t > before.t, "signature moved");
      await page.click('[data-add="date"]');
      await page.waitForSelector(".ed-date");
      await page.click("#runBtn");
      await waitIdle(page);
      const bytes = await waitFile(dir, "three-signed.pdf");
      assert.ok(Buffer.from(bytes).includes("/Subtype /Image"), "signature image embedded");
      const year = String(new Date().getFullYear());
      const { text: t1 } = await samplePdf(page, bytes, 1, []);
      assert.ok(t1.includes(year), `date text on page 1: ${t1}`);
      assert.equal((await PDFLib.PDFDocument.load(bytes)).getPageCount(), 3);
      assert.ok(requests.every((u) => u.startsWith(BASE) || u.startsWith("blob:") || u.startsWith("data:")), "no third-party requests");
      assert.deepEqual(errors, []);
      await page.close();
    });

    await check("Edit PDF: white-out on a 90°-rotated page lands exactly where it was shown", async () => {
      const { page, errors } = await open("/edit-pdf/");
      const dir = await downloadsTo(page);
      await (await page.$("#fileInput")).uploadFile(blackRotated);
      await page.waitForFunction(() => document.querySelectorAll(".ed-page").length === 2, { timeout: 20000 });
      const ratio = await page.$eval(".ed-page", (el) => el.style.aspectRatio);
      assert.match(ratio, /^600 \/ 400$/, "rotated page shown landscape");
      await page.select("#edPage", "0");
      await page.click('[data-add="whiteout"]');
      await page.waitForSelector(".ed-whiteout");
      const box = await boxOf(page, ".ed-whiteout");
      await page.click("#runBtn");
      await waitIdle(page);
      const bytes = await waitFile(dir, "rotated-edited.pdf");
      const inside = [box.l + box.w / 2, box.t + box.h / 2];
      const corner = [box.l + box.w * 0.05, box.t + box.h * 0.1];
      const outside = [box.l + box.w / 2, Math.max(0.02, box.t - 0.05)];
      const left = [Math.max(0.01, box.l - 0.03), box.t + box.h / 2];
      const { colours } = await samplePdf(page, bytes, 1, [inside, corner, outside, left]);
      assert.deepEqual(colours[0], [255, 255, 255], "centre of the box is white");
      assert.deepEqual(colours[1], [255, 255, 255], "near its corner is white");
      assert.deepEqual(colours[2], [0, 0, 0], "above the box is still black");
      assert.deepEqual(colours[3], [0, 0, 0], "left of the box is still black");
      assert.deepEqual(errors, []);
      await page.close();
    });

    await check("Edit PDF: text (Latin as real text, Chinese as picture), keyboard move/delete, flatten", async () => {
      const { page, errors } = await open("/edit-pdf/");
      const dir = await downloadsTo(page);
      await (await page.$("#fileInput")).uploadFile(pdf2);
      await page.waitForFunction(() => document.querySelectorAll(".ed-page").length === 2, { timeout: 20000 });
      await page.click('[data-add="text"]');
      await page.waitForSelector(".ed-item.ed-text");
      assert.equal(await page.evaluate(() => document.activeElement.id), "edText", "text box focused for typing");
      await page.$eval("#edText", (el) => { el.value = "Signed <b>by</b> Zoë"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      assert.equal(await page.$eval(".ed-text .ed-text, .ed-item.ed-text .ed-text", (el) => el.innerHTML), "Signed &lt;b&gt;by&lt;/b&gt; Zoë", "shown as text, not HTML");
      // keyboard: focus, move right 10 points, grow
      await page.focus(".ed-item.ed-text");
      const l0 = await page.$eval(".ed-item.ed-text", (el) => parseFloat(el.style.left));
      await page.keyboard.down("Shift"); await page.keyboard.press("ArrowRight"); await page.keyboard.up("Shift");
      assert.ok(await page.$eval(".ed-item.ed-text", (el) => parseFloat(el.style.left)) > l0, "arrow key moves");
      await page.keyboard.press("+");
      assert.equal(await page.$eval("#edSize", (s) => s.value), "16", "+ steps to the next listed size")
      // a second text in Chinese, then remove a check mark with the keyboard
      await page.click('[data-add="text"]');
      await page.$eval("#edText", (el) => { el.value = "你好"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      await page.click('[data-add="check"]');
      await page.waitForSelector(".ed-check");
      await page.focus(".ed-check");
      await page.keyboard.press("Delete");
      assert.equal(await page.$(".ed-check"), null, "Delete key removes the item");
      await page.click('[data-add="highlight"]');
      await page.click("#runBtn");
      await waitIdle(page);
      const bytes = await waitFile(dir, "two-edited.pdf");
      const { text } = await samplePdf(page, bytes, 1, []);
      assert.ok(text.includes("Signed <b>by</b> Zoë"), `Latin text is real text: ${text}`);
      assert.ok(!text.includes("你好"), "Chinese saved as a picture");
      assert.ok(Buffer.from(bytes).includes("/Subtype /Image"), "picture embedded");
      // flatten: the same edits, saved as page pictures, contain no text at all
      await page.click("#edFlatten");
      await page.click("#runBtn");
      await waitIdle(page);
      await new Promise((r) => setTimeout(r, 300));
      const flat = readFileSync(join(dir, readdirSync(dir).filter((f) => f.startsWith("two-edited")).sort().pop()));
      const { text: flatText } = await samplePdf(page, flat, 1, []);
      assert.equal(flatText.replace(/\|/g, ""), "", "flattened PDF has no selectable text");
      assert.deepEqual(errors, []);
      await page.close();
    });

    await check("Edit PDF: password-protected PDF gives a clear message", async () => {
      const { page, errors } = await open("/edit-pdf/");
      await (await page.$("#fileInput")).uploadFile(locked);
      await waitIdle(page);
      await page.waitForFunction(() => /password-protected/.test(document.getElementById("pdfStatus").textContent), { timeout: 15000 });
      assert.equal(await page.$$eval(".ed-page", (x) => x.length), 0);
      assert.deepEqual(errors.filter((e) => !/password/i.test(e)), []);
      await page.close();
    });

    await check("Images to PDF: PNG and JPEG become one page each", async () => {
      const { page, errors } = await open("/images-to-pdf/");
      const dir = await downloadsTo(page);
      const jpgB64 = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 40; c.height = 20; const x = c.getContext("2d"); x.fillStyle = "#c00"; x.fillRect(0, 0, 40, 20); return c.toDataURL("image/jpeg", 0.9).split(",")[1]; });
      const jpg = join(fx, "red.jpg");
      writeFileSync(jpg, Buffer.from(jpgB64, "base64"));
      await (await page.$("#fileInput")).uploadFile(png, jpg);
      await page.waitForFunction(() => document.querySelectorAll("#fileList img").length === 2);
      await page.select("#imgPageSize", "fit");
      await page.click("#runBtn");
      await waitIdle(page);
      const out = await PDFLib.PDFDocument.load(await waitFile(dir, "images.pdf"));
      assert.deepEqual(out.getPages().map((p) => [p.getWidth(), p.getHeight()]), [[1, 1], [40, 20]]);
      assert.deepEqual(errors, []);
      await page.close();
    });
  }

  /* ---------- theme and footer ---------- */
  await check("theme switch: system → light → dark, remembered on the next page, dark colours applied", async () => {
    const { page, errors } = await open("/");
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(await page.$eval("#themeBtn", (b) => b.dataset.mode), "system");
    await page.click("#themeBtn");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
    await page.click("#themeBtn");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
    assert.equal(await bg(), "rgb(11, 17, 32)");
    assert.match(await page.$eval("#themeBtn", (b) => b.getAttribute("aria-label")), /dark/i);
    await page.goto(BASE + "/word-counter/", { waitUntil: "networkidle0" });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "remembered");
    assert.equal(await bg(), "rgb(11, 17, 32)");
    await page.click("#themeBtn");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), undefined, "back to system");
    assert.equal(await page.evaluate(() => localStorage.getItem("ct-theme")), null, "nothing stored for system");
    // a dark device with no saved choice gets dark colours automatically
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    assert.equal(await bg(), "rgb(11, 17, 32)");
    assert.deepEqual(errors, []);
    await page.close();
  });

  await check("footer credits Solertia Novarum Ltd with a link to its products on every page", async () => {
    for (const path of ["/", "/sign-pdf/", "/privacy/"]) {
      const { page } = await open(path);
      const links = await page.$$eval(".footer-company a", (as) => as.map((a) => [a.textContent, a.href, a.rel]));
      assert.deepEqual(links[0], ["Solertia Novarum Ltd", "https://solertianovarum.vercel.app/", "noopener"]);
      assert.equal(links[1][1], "https://solertianovarum.vercel.app/products");
      await page.close();
    }
  });

  /* ---------- links ---------- */
  await check("all internal links on all pages resolve (no 404s)", async () => {
    const links = new Set();
    for (const path of PAGES) {
      const { page: p } = await open(path);
      for (const href of await p.$$eval("a[href]", (as) => as.map((a) => a.href))) {
        if (href.startsWith(BASE)) links.add(href.split("#")[0]);
      }
      await p.close();
    }
    const bad = [];
    for (const href of links) {
      const res = await fetch(href, { redirect: "manual" });
      if (res.status !== 200) bad.push(`${href} → ${res.status}`);
    }
    assert.deepEqual(bad, []);
    results.push(`      (${links.size} unique internal links checked)`);
  });
} finally {
  await browser.close();
  server.kill();
}

console.log(results.join("\n"));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
