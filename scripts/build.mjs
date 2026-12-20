#!/usr/bin/env node
/**
 * CleanText static site builder. No dependencies: needs only Node.js 18+.
 *
 *   node scripts/build.mjs
 *
 * Reads  site.config.json, src/pages/**.html and src/static/**
 * Writes public/ (the folder you deploy to Cloudflare Pages).
 *
 * Each page file starts with a JSON front-matter comment:
 *   <!--{ "path": "/remove-line-breaks/", "title": "...", "description": "...", ... }-->
 * and may contain these tokens:
 *   {{TOOL}}           the text-cleaning tool, using the page's "preset"
 *   {{COUNTER}}        the live word counter
 *   {{CONTACT_FORM}}   the contact form (posts to /api/contact, a Pages Function)
 *   {{PDF_TOOL:name}}  a PDF tool: text | merge | split | organize | images | sign | edit
 *   {{AD_SLOT}}        an optional ad area: rendered only when ads.enabled is true
 *   {{RELATED}}        links to the other tools
 *   {{SITE_URL}}       the site URL from site.config.json
 *
 * Tool registry (navigation, presets, examples): src/tools.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync, copyFileSync, existsSync, cpSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { TOOLS, PRESETS, SAMPLES } from "../src/tools.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const OUT = join(ROOT, "public");

const config = JSON.parse(readFileSync(join(ROOT, "site.config.json"), "utf8"));
const SITE_URL = String(config.siteUrl || "").replace(/\/+$/, "");
const SITE_NAME = config.siteName || "CleanText";
const GSC_TOKEN = config.googleSiteVerification || "";
const ADS = { enabled: false, ...(config.ads || {}) };
const COMPANY = { name: "Solertia Novarum Ltd", url: "https://solertianovarum.vercel.app/", products: "https://solertianovarum.vercel.app/products", ...(config.company || {}) };
if (!/^https:\/\/[^/]+$/.test(SITE_URL)) throw new Error(`site.config.json: siteUrl must look like https://your-project.pages.dev (got "${SITE_URL}")`);

// Cache-busting version: changes automatically whenever an asset changes.
const ASSET_FILES = ["app.js", "clean.js", "export.js", "counter.js", "contact.js", "pdf-core.js", "pdf-tools.js", "pdf-editor.js", "i18n.js", "theme.js", "style.css"];
const ASSET_VERSION = createHash("sha256")
  .update(ASSET_FILES.map((f) => readFileSync(join(SRC, "assets", f), "utf8")).join("\0"))
  .digest("hex").slice(0, 10);

// Also sent as an HTTP header by src/static/_headers; the meta copy keeps the
// "no network connections" guarantee even if the site is hosted elsewhere.
// Only the contact page may connect, and only to this site (POST /api/contact).
const CSP_META = {
  default: "default-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'",
  contact: "default-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'",
  // PDF tools load helper files (fonts, character maps) from this site and preview images as blob: URLs.
  // Files are never sent anywhere: there is no code that uploads them.
  pdf: "default-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'",
};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* ---------- Text-cleaner option groups ---------- */
const GROUPS = {
  spaces: {
    title: "Spaces &amp; tabs",
    body: () => `
      ${check("extraSpaces", "Remove extra spaces", "Turns repeated spaces between words into one space.")}
      ${check("trim", "Trim spaces on each line", "Removes spaces and tabs at the start and/or end of every line.", `
        ${radio("trimMode", "both", "Leading and trailing spaces")}
        ${radio("trimMode", "start", "Leading spaces only <small>(removes indentation)</small>")}
        ${radio("trimMode", "end", "Trailing spaces only <small>(keeps indentation)</small>")}`)}
      ${check("spaceBeforePunct", "Remove space before punctuation", "“word ,” → “word,”. Leave off for French typography.")}
      <div class="field">
        <label for="opt-tabs">Tabs</label>
        <select id="opt-tabs" data-opt="tabs">
          <option value="keep">Keep tabs</option>
          <option value="1">Replace each tab with 1 space</option>
          <option value="2">Replace each tab with 2 spaces</option>
          <option value="4">Replace each tab with 4 spaces</option>
          <option value="8">Replace each tab with 8 spaces</option>
          <option value="remove">Remove tabs</option>
        </select>
      </div>`,
  },
  lines: {
    title: "Lines",
    body: () => `
      ${check("blankLines", "Remove blank lines", "", `
        ${radio("blankLineMode", "all", "Remove all blank lines")}
        ${radio("blankLineMode", "collapse", "Keep one blank line between paragraphs")}`)}
      ${check("duplicates", "Remove duplicate lines", "Keeps the first copy of each line. Blank lines are not treated as duplicates.", `
        ${check("dupIgnoreCase", "Ignore upper/lower case")}
        ${check("dupIgnoreSpaces", "Ignore extra spaces when comparing")}`)}
      ${check("lineBreaks", "Remove line breaks", "Joins lines with a space.", `
        ${radio("lineBreakMode", "paragraphs", "Keep paragraphs (blank lines)")}
        ${radio("lineBreakMode", "all", "Put everything on one line")}
        ${check("fixHyphens", "Rejoin words split by a hyphen", "“infor-⏎mation” → “information”. May also join real hyphenated words.")}`)}
      <div class="field">
        <label for="opt-lineEndings">Line endings <small>(mixed endings are always unified)</small></label>
        <select id="opt-lineEndings" data-opt="lineEndings">
          <option value="lf">Standard – Unix, macOS, web (LF)</option>
          <option value="crlf">Windows (CRLF) for copy and download</option>
        </select>
      </div>`,
  },
  chars: {
    title: "Characters",
    body: () => `
      ${check("invisible", "Remove invisible characters", "Zero-width spaces, soft hyphens and control codes. Non-breaking spaces become normal spaces.")}
      ${check("special", "Remove special characters", "Optional. Check the preview before you copy.", `
        ${radio("specialMode", "symbols", "Symbols &amp; emoji <small>(©, ™, →, $, •, 😀) – keeps punctuation</small>")}
        ${radio("specialMode", "punctuation", "All punctuation &amp; symbols <small>– keeps only letters, numbers and spaces</small>")}
        ${radio("specialMode", "custom", "Only characters I choose")}
        <div class="field" data-show-when="specialMode:symbols,punctuation">
          <label for="opt-keepChars">Always keep these characters <small>(optional)</small></label>
          <input type="text" id="opt-keepChars" data-opt="keepChars" placeholder="e.g. '-@" autocomplete="off" spellcheck="false">
        </div>
        <div class="field" data-show-when="specialMode:custom">
          <label for="opt-removeChars">Characters to remove <small>(no separators needed)</small></label>
          <input type="text" id="opt-removeChars" data-opt="removeChars" placeholder="e.g. #*_~" autocomplete="off" spellcheck="false">
        </div>`)}
      <p class="note">Letters with accents (é, ñ, ü) and non-Latin scripts are always kept.</p>`,
  },
  case: {
    title: "Letter case",
    body: () => `
      <div class="radio-list" role="radiogroup" aria-label="Letter case">
        ${radio("textCase", "none", "Keep original case")}
        ${radio("textCase", "upper", "UPPERCASE")}
        ${radio("textCase", "lower", "lowercase")}
        ${radio("textCase", "title", "Title Case <small>– acronyms like NASA become Nasa</small>")}
        ${radio("textCase", "sentence", "Sentence case <small>– names may need re-capitalizing</small>")}
      </div>`,
  },
};

let currentOpts = {};
function check(key, label, hint = "", children = "") {
  const id = `opt-${key}`;
  const on = currentOpts[key] === true || (currentOpts[key] === undefined && key === "dupIgnoreSpaces");
  return `<div class="opt${children ? " has-children" : ""}">
        <input type="checkbox" id="${id}" data-opt="${key}"${on ? " checked" : ""}${hint ? ` aria-describedby="${id}-hint"` : ""}>
        <label for="${id}">${label}</label>${hint ? `\n        <p class="hint" id="${id}-hint">${hint}</p>` : ""}${children ? `\n        <div class="sub" data-parent="${key}">${children}\n        </div>` : ""}
      </div>`;
}
const RADIO_DEFAULTS = { blankLineMode: "all", lineBreakMode: "paragraphs", specialMode: "symbols", textCase: "none", trimMode: "both" };
function radio(name, value, label) {
  const sel = (currentOpts[name] ?? RADIO_DEFAULTS[name]) === value;
  return `<label class="radio"><input type="radio" name="${name}" value="${value}" data-opt="${name}"${sel ? " checked" : ""}> <span>${label}</span></label>`;
}
function selectDefaults(html) {
  // mark <option> matching the preset value as selected
  return html.replace(/<select id="opt-(\w+)" data-opt="\1">([\s\S]*?)<\/select>/g, (m, key, inner) => {
    const val = currentOpts[key];
    if (val === undefined) return m;
    return m.replace(`<option value="${val}">`, `<option value="${val}" selected>`);
  });
}

function renderTool(presetName) {
  const preset = PRESETS[presetName];
  if (!preset) throw new Error(`Unknown preset "${presetName}"`);
  currentOpts = preset.opts;
  const order = [preset.first, ...Object.keys(GROUPS).filter((g) => g !== preset.first)];
  const groups = order.map((g) => `
    <fieldset class="group${g === preset.first ? " group-main" : ""}">
      <legend>${GROUPS[g].title}</legend>${GROUPS[g].body()}
    </fieldset>`).join("");
  return selectDefaults(`
<section class="tool" id="tool" aria-labelledby="tool-title" data-preset="${presetName}">
  <h2 id="tool-title" class="visually-hidden">Text cleaner</h2>
  <div class="tool-grid">
    <div class="tool-col">
      <div class="panel">
        <div class="panel-head">
          <label for="input" class="panel-label">Your text</label>
          <div class="panel-tools">
            <button type="button" class="link-btn" id="sampleBtn">Try an example</button>
            <button type="button" class="link-btn" id="undoBtn" disabled>Undo</button>
            <button type="button" class="link-btn" id="clearBtn">Clear all</button>
          </div>
        </div>
        <textarea id="input" spellcheck="false" placeholder="Paste or type your text here…" aria-describedby="inputStats"></textarea>
        <p class="stats" id="inputStats" aria-live="off">0 words · 0 characters · 0 without spaces · 0 lines · 0 paragraphs</p>
      </div>
      <div class="options" aria-label="Cleaning options">${groups}
      </div>
      <div class="clean-row">
        <button type="button" class="btn btn-primary" id="cleanBtn">Clean text</button>
        <span class="kbd-hint">or press <kbd>Ctrl</kbd> + <kbd>Enter</kbd></span>
      </div>
    </div>
    <div class="tool-col">
      <div class="panel panel-output">
        <div class="panel-head">
          <label for="output" class="panel-label">Cleaned result</label>
          <span class="badge" id="previewBadge" hidden>Preview</span>
        </div>
        <textarea id="output" spellcheck="false" readonly placeholder="Your cleaned text will appear here. Your original text stays unchanged until you choose to replace it." aria-describedby="outputStats"></textarea>
        <p class="stats" id="outputStats">0 words · 0 characters · 0 without spaces · 0 lines · 0 paragraphs</p>
        <div class="actions">
          <button type="button" class="btn btn-secondary" id="copyBtn" disabled>Copy</button>
          <div class="download-group" role="group" aria-labelledby="dlLabel">
            <span class="dl-label" id="dlLabel">Download as</span>
            <button type="button" class="btn btn-secondary" id="downloadBtn" disabled>TXT</button>
            <button type="button" class="btn btn-secondary" id="docxBtn" disabled>Word</button>
            <button type="button" class="btn btn-secondary" id="pdfBtn" disabled>PDF</button>
          </div>
          <button type="button" class="btn btn-ghost" id="replaceBtn" disabled title="Put the cleaned text in the input box so you can clean it again">Use as input</button>
        </div>
        <p class="status" id="status" role="status" aria-live="polite"></p>
      </div>
    </div>
  </div>
  <pre class="print-area" id="printArea" aria-hidden="true"></pre>
  <noscript><p class="status status-error">The text cleaner needs JavaScript. Your text would still be processed only in your browser.</p></noscript>
  <script type="application/json" id="sampleText">${JSON.stringify(SAMPLES[presetName]).replace(/</g, "\\u003c")}</script>
</section>`);
}

/* ---------- Word counter ---------- */
function renderCounter() {
  const stat = (id, label) => `<div class="stat"><dt>${label}</dt><dd id="${id}">0</dd></div>`;
  return `
<section class="tool counter" id="counter" aria-labelledby="counter-title">
  <h2 id="counter-title" class="visually-hidden">Word counter</h2>
  <div class="tool-grid">
    <div class="panel">
      <div class="panel-head">
        <label for="counterInput" class="panel-label">Your text</label>
        <div class="panel-tools">
          <button type="button" class="link-btn" id="counterSample">Try an example</button>
          <button type="button" class="link-btn" id="counterCopy" disabled>Copy text</button>
          <button type="button" class="link-btn" id="counterUndo" disabled>Undo</button>
          <button type="button" class="link-btn" id="counterClear">Clear</button>
        </div>
      </div>
      <textarea id="counterInput" spellcheck="true" placeholder="Paste or type your text here. The counts update as you type."></textarea>
      <p class="status" id="counterStatus" role="status" aria-live="polite"></p>
    </div>
    <div class="panel">
      <p class="panel-label" id="countsTitle">Counts</p>
      <dl class="stat-grid" aria-labelledby="countsTitle">
        ${stat("cWords", "Words")}${stat("cChars", "Characters")}${stat("cNoSpaces", "Characters without spaces")}
        ${stat("cSentences", "Sentences")}${stat("cParagraphs", "Paragraphs")}${stat("cLines", "Lines")}
        ${stat("cReading", "Reading time")}${stat("cSpeaking", "Speaking time")}${stat("cAvg", "Average word length (characters)")}
      </dl>
      <div class="top-words">
        <div class="panel-head">
          <p class="panel-label" id="topWordsTitle">Most frequent words</p>
          <label class="radio"><input type="checkbox" id="ignoreCommon" checked> <span>Ignore common English words</span></label>
        </div>
        <ol id="topWords" class="top-list" aria-labelledby="topWordsTitle"></ol>
        <p class="note" id="topWordsEmpty">Type or paste text to see which words you use most.</p>
      </div>
    </div>
  </div>
  <noscript><p class="status status-error">The word counter needs JavaScript. Your text would still be processed only in your browser.</p></noscript>
  <script type="application/json" id="sampleText">${JSON.stringify(SAMPLES.counter).replace(/</g, "\\u003c")}</script>
</section>`;
}

/* ---------- Contact form ---------- */
const LIMITS = { name: 100, email: 254, subject: 150, message: 5000 };
function renderContactForm() {
  return `
<form class="contact-form" id="contactForm" action="/api/contact" method="post" novalidate>
  <div class="form-field">
    <label for="cf-name">Your name</label>
    <input type="text" id="cf-name" name="name" autocomplete="name" required maxlength="${LIMITS.name}" aria-describedby="cf-name-err">
    <p class="field-error" id="cf-name-err" hidden></p>
  </div>
  <div class="form-field">
    <label for="cf-email">Your email address <small>(so we can reply)</small></label>
    <input type="email" id="cf-email" name="email" autocomplete="email" required maxlength="${LIMITS.email}" inputmode="email" spellcheck="false" aria-describedby="cf-email-err">
    <p class="field-error" id="cf-email-err" hidden></p>
  </div>
  <div class="form-field">
    <label for="cf-subject">Subject</label>
    <input type="text" id="cf-subject" name="subject" required maxlength="${LIMITS.subject}" aria-describedby="cf-subject-err">
    <p class="field-error" id="cf-subject-err" hidden></p>
  </div>
  <div class="form-field">
    <label for="cf-message">Message</label>
    <textarea id="cf-message" name="message" required maxlength="${LIMITS.message}" rows="8" aria-describedby="cf-message-help cf-message-err"></textarea>
    <p class="hint" id="cf-message-help"><span id="cf-count">0</span> / ${LIMITS.message.toLocaleString("en")} characters. Please don’t include passwords or confidential text.</p>
    <p class="field-error" id="cf-message-err" hidden></p>
  </div>
  <div class="hp" aria-hidden="true">
    <label for="cf-website">Leave this field empty</label>
    <input type="text" id="cf-website" name="website" tabindex="-1" autocomplete="off">
  </div>
  <input type="hidden" name="started" id="cf-started" value="">
  <p class="form-note">By sending this form you agree that your name, email address and message are emailed to the CleanText owner so we can reply. See the <a href="/privacy/#contact">privacy policy</a>.</p>
  <div class="form-actions">
    <button type="submit" class="btn btn-primary" id="cf-submit">Send message</button>
  </div>
  <div class="form-status" id="cf-status" role="status" aria-live="polite" tabindex="-1"></div>
  <noscript><p class="status status-error">The contact form needs JavaScript to send your message.</p></noscript>
</form>`;
}

/* ---------- PDF tools ---------- */
/* Sign & edit: shared editor markup. `adds` lists the toolbar buttons in order. */
const ED_BUTTONS = {
  signature: ["✍", "Signature"], text: ["T", "Text"], date: ["▦", "Date"], check: ["✓", "Check mark"],
  image: ["▣", "Image"], whiteout: ["▭", "White-out"], highlight: ["▬", "Highlight"],
};
function editorMarkup(adds) {
  const sizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48].map((n) => `<option value="${n}"${n === 14 ? " selected" : ""}>${n} pt</option>`).join("");
  return `
      <div class="ed-bar">
        <div class="ed-toolbar" id="edToolbar" role="toolbar" aria-label="Add to the PDF">
          <span class="ed-page-pick" id="edPageWrap"><label for="edPage">Add to page</label> <select id="edPage"></select></span>
          ${adds.map((a, i) => `<button type="button" class="btn ${i === 0 ? "btn-accent" : "btn-secondary"} btn-sm" data-add="${a}"><span class="ed-ico" aria-hidden="true">${ED_BUTTONS[a][0]}</span> ${ED_BUTTONS[a][1]}</button>`).join("\n          ")}
          <input type="file" id="edImageInput" accept="image/*" class="visually-hidden" tabindex="-1" aria-hidden="true">
        </div>
        <div class="ed-props" id="edProps" hidden>
          <p class="ed-props-title" id="edPropsTitle"></p>
          <div class="ed-text-fields" id="edTextFields">
            <div class="field ed-text-field"><label for="edText">Text</label><textarea id="edText" rows="2" spellcheck="true"></textarea></div>
            <div class="field"><label for="edSize">Size</label><select id="edSize">${sizes}</select></div>
            <div class="field"><label for="edColor">Colour</label><select id="edColor"><option value="#000000">Black</option><option value="#1d3fbf">Blue</option><option value="#b91c1c">Red</option></select></div>
          </div>
          <div class="ed-props-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="edDelete">Delete</button>
            <button type="button" class="btn btn-secondary btn-sm" id="edDone">Done</button>
          </div>
        </div>
      </div>
      <div class="ed-pages" id="edPages"></div>
      <div class="opt ed-flatten">
        <input type="checkbox" id="edFlatten" aria-describedby="edFlatten-hint">
        <label for="edFlatten">Flatten pages into images</label>
        <p class="hint" id="edFlatten-hint">Makes the additions part of the page and removes anything hidden under white-out. Text can no longer be selected or searched, and the file gets larger.</p>
      </div>
      <dialog class="sig-dialog" id="sigDialog" aria-labelledby="sigTitle">
        <h2 id="sigTitle">Create your signature</h2>
        <fieldset class="sig-modes">
          <legend class="visually-hidden">How to create it</legend>
          <label class="radio"><input type="radio" name="sigMode" value="draw" checked> <span>Draw</span></label>
          <label class="radio"><input type="radio" name="sigMode" value="type"> <span>Type</span></label>
          <label class="radio"><input type="radio" name="sigMode" value="upload"> <span>Upload a picture</span></label>
        </fieldset>
        <div data-sig-panel="draw">
          <canvas class="sig-pad" id="sigPad" aria-label="Signature drawing area: draw with your mouse, finger or pen"></canvas>
          <button type="button" class="link-btn" id="sigClear">Clear drawing</button>
        </div>
        <div data-sig-panel="type" hidden>
          <div class="field"><label for="sigName">Your name</label><input type="text" id="sigName" autocomplete="name" maxlength="60"></div>
          <div class="field"><label for="sigFont">Style</label>
            <select id="sigFont">
              <option value='"Segoe Script", "Brush Script MT", "Snell Roundhand", "URW Chancery L", cursive'>Handwriting</option>
              <option value='italic "Palatino Linotype", Palatino, "URW Palladio L", Georgia, serif'>Classic italic</option>
              <option value='"Bradley Hand", "Comic Sans MS", "Segoe Print", cursive'>Casual</option>
            </select>
            <p class="hint">Styles use fonts installed on your device, so they look different on each computer.</p>
          </div>
          <canvas class="sig-preview" id="sigTypePreview" aria-hidden="true"></canvas>
        </div>
        <div data-sig-panel="upload" hidden>
          <div class="field"><label for="sigFile">Photo or scan of your signature</label><input type="file" id="sigFile" accept="image/*"></div>
          <label class="radio"><input type="checkbox" id="sigRemoveBg" checked> <span>Remove the white background</span></label>
          <canvas class="sig-preview" id="sigUploadPreview" aria-hidden="true"></canvas>
        </div>
        <div class="field"><label for="sigColor">Ink colour</label>
          <select id="sigColor"><option value="#111827">Black</option><option value="#1d3fbf">Blue</option></select></div>
        <p class="field-error" id="sigError" role="alert"></p>
        <div class="sig-actions">
          <button type="button" class="btn btn-primary" id="sigUse">Add signature</button>
          <button type="button" class="btn btn-ghost" id="sigCancel">Cancel</button>
        </div>
      </dialog>`;
}
const PDF_TOOLS = {
  text: { multiple: false, accept: "application/pdf,.pdf", drop: "Choose a PDF", action: "Extract text", options: `
      <div class="field">
        <label for="pdfSeparator">Between pages</label>
        <select id="pdfSeparator">
          <option value="blank">A blank line</option>
          <option value="marker">A “--- Page N ---” heading</option>
          <option value="none">Nothing (continuous text)</option>
        </select>
      </div>
      <div class="field" id="pdfPasswordField" hidden>
        <label for="pdfPassword">This PDF needs a password to open</label>
        <input type="password" id="pdfPassword" autocomplete="off">
        <p class="hint">Only enter a password you are entitled to use. It stays in your browser.</p>
      </div>` },
  merge: { multiple: true, accept: "application/pdf,.pdf", drop: "Choose PDF files", action: "Merge PDFs", options: "" },
  split: { multiple: false, accept: "application/pdf,.pdf", drop: "Choose a PDF", action: "Split PDF", options: `
      <fieldset class="group pdf-options">
        <legend>How to split</legend>
        <label class="radio"><input type="radio" name="splitMode" value="range" checked> <span>Extract these pages into one PDF</span></label>
        <div class="field sub-field">
          <label for="splitRange">Pages <small>(for example 1-3, 5, 8-)</small></label>
          <input type="text" id="splitRange" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="1-3, 5">
        </div>
        <label class="radio"><input type="radio" name="splitMode" value="every"> <span>Split into separate files, every</span></label>
        <div class="field sub-field">
          <label for="splitEvery">Pages per file</label>
          <input type="number" id="splitEvery" min="1" step="1" value="1">
        </div>
      </fieldset>` },
  organize: { multiple: false, accept: "application/pdf,.pdf", drop: "Choose a PDF", action: "Save PDF", options: `
      <div class="page-grid" id="pageGrid" aria-label="Pages"></div>` },
  images: { multiple: true, accept: "image/*", drop: "Choose images", action: "Create PDF", options: `
      <fieldset class="group pdf-options">
        <legend>Page settings</legend>
        <div class="field"><label for="imgPageSize">Page size</label>
          <select id="imgPageSize"><option value="a4">A4</option><option value="letter">US Letter</option><option value="fit">Same as each image</option></select></div>
        <div class="field"><label for="imgOrientation">Orientation</label>
          <select id="imgOrientation"><option value="auto">Automatic (match each image)</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></div>
        <div class="field"><label for="imgMargin">Margin</label>
          <select id="imgMargin"><option value="0">None</option><option value="28" selected>Small (1 cm)</option><option value="57">Large (2 cm)</option></select></div>
      </fieldset>` },
  sign: { multiple: false, accept: "application/pdf,.pdf", drop: "Choose a PDF to sign", action: "Save signed PDF", options: editorMarkup(["signature", "date", "text", "check"]) },
  edit: { multiple: false, accept: "application/pdf,.pdf", drop: "Choose a PDF to edit", action: "Save PDF", options: editorMarkup(["text", "signature", "image", "whiteout", "highlight", "date", "check"]) },
};
function renderPdfTool(name) {
  const t = PDF_TOOLS[name];
  if (!t) throw new Error(`Unknown PDF tool "${name}"`);
  return `
<section class="tool pdf-tool" id="pdfTool" data-tool="${name}" aria-labelledby="pdf-tool-title">
  <h2 id="pdf-tool-title" class="visually-hidden">${esc(t.action)}</h2>
  <div class="dropzone" id="dropzone">
    <input type="file" id="fileInput" accept="${t.accept}"${t.multiple ? " multiple" : ""} class="visually-hidden">
    <label for="fileInput" class="btn btn-primary">${t.drop}</label>
    <p class="dropzone-hint">or drop ${t.multiple ? "files" : "a file"} here. Files are processed on your device and never uploaded.</p>
  </div>
  <ol class="file-list" id="fileList" aria-label="Selected files"></ol>
  <div class="pdf-body" id="pdfBody" hidden>${t.options}
    <div class="clean-row pdf-actions">
      <button type="button" class="btn btn-primary" id="runBtn">${t.action}</button>
      <button type="button" class="btn btn-ghost" id="resetBtn">Start over</button>
    </div>
  </div>
  <p class="status" id="pdfStatus" role="status" aria-live="polite"></p>
  <noscript><p class="status status-error">This tool needs JavaScript. Your files would still be processed only on your device.</p></noscript>
</section>`;
}

/* ---------- Optional ad area (off until ads.enabled is true in site.config.json) ---------- */
function adSlot() {
  if (!ADS.enabled) return "";
  // Paste the ad unit provided by your approved ad network inside this element.
  return `<aside class="ad-slot" aria-label="Advertisement"><p class="ad-label">Advertisement</p></aside>`;
}

/* ---------- Navigation ---------- */
function header(path) {
  const inPdf = TOOLS.some((t) => t.group === "pdf" && t.path === path);
  const current = (t) => t.path === path || (inPdf && t.path === "/pdf-tools/");
  const links = TOOLS.filter((t) => t.nav !== false).map((t) => `<li><a href="${t.path}"${current(t) ? ' aria-current="page"' : ""}>${t.short}</a></li>`).join("");
  return `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="/"${path === "/" ? ' aria-current="page"' : ""}>${LOGO}<span>CleanText</span></a>
    <nav aria-label="Tools"><ul class="nav">${links}</ul></nav>
    <div class="header-actions">${THEME_BTN}</div>
  </div>
</header>`;
}
const THEME_BTN = `<button type="button" class="icon-btn theme-btn" id="themeBtn" data-mode="system" aria-label="Theme: same as your device" data-label-system="Theme: same as your device. Press for light." data-label-light="Theme: light. Press for dark." data-label-dark="Theme: dark. Press to follow your device.">
      <svg class="i-system" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
      <svg class="i-light" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
      <svg class="i-dark" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>
    </button>`;
const LOGO = `<svg class="logo" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="8" fill="#4338ca"/><path d="M9 11h14M9 16h10M9 21h12" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="24" cy="21" r="2.2" fill="#a5f3fc"/></svg>`;

function footer() {
  const list = (g) => TOOLS.filter((t) => t.group === g).map((t) => `<li><a href="${t.path}">${t.name}</a></li>`).join("");
  return `<footer class="site-footer">
  <div class="wrap footer-grid">
    <div>
      <a class="brand" href="/">${LOGO}<span>CleanText</span></a>
      <p class="footer-note">Free text and PDF tools that run entirely in your browser. No account, no installation, no uploads.</p>
    </div>
    <nav aria-label="Text tools"><h2 class="footer-h">Text tools</h2><ul class="footer-tools">${list("text")}</ul></nav>
    <nav aria-label="PDF tools"><h2 class="footer-h">PDF tools</h2><ul class="footer-tools">${list("pdf")}</ul></nav>
    <nav aria-label="About CleanText"><h2 class="footer-h">CleanText</h2><ul>
      <li><a href="/about/">About</a></li>
      <li><a href="/contact/">Contact</a></li>
      <li><a href="/privacy/">Privacy policy</a></li>
      <li><a href="/terms/">Terms of use</a></li>
      <li><a href="/affiliate-disclosure/">Advertising &amp; affiliate disclosure</a></li>
    </ul></nav>
  </div>
  <div class="wrap footer-bottom">
    <p>© ${new Date().getFullYear()} CleanText. Text and files you use with our tools are processed in your browser and never uploaded.</p>
    <p class="footer-company">CleanText is a product of <a href="${COMPANY.url}" rel="noopener">${COMPANY.name}</a>, Rwanda. <a href="${COMPANY.products}" rel="noopener">See our other products</a>.</p>
  </div>
</footer>`;
}

function related(path) {
  const own = TOOLS.find((t) => t.path === path);
  const group = own ? own.group : "text";
  // Same-group tools first; one link across to the other group's main page.
  const other = group === "pdf" ? TOOLS.find((t) => t.path === "/") : TOOLS.find((t) => t.path === "/pdf-tools/");
  const picks = [...TOOLS.filter((t) => t.group === group && t.path !== path), other].filter((t) => t && t.path !== path);
  const items = picks.map((t) => `
    <li><a class="related-card" href="${t.path}"><strong>${t.name}</strong><span>${t.desc}</span></a></li>`).join("");
  return `<section class="related" aria-labelledby="related-title">
  <h2 id="related-title">${group === "pdf" ? "More PDF tools" : "Related text tools"}</h2>
  <ul class="related-grid">${items}
  </ul>
</section>`;
}

/* ---------- Structured data ---------- */
function jsonLd(page, url) {
  const graph = [];
  if (page.path === "/") {
    graph.push({ "@type": "WebSite", "@id": `${SITE_URL}/#website`, url: `${SITE_URL}/`, name: SITE_NAME, inLanguage: "en",
      publisher: { "@type": "Organization", name: COMPANY.name, url: COMPANY.url } });
  }
  if (page.tool || page.counter || page.pdfTool) {
    graph.push({
      "@type": "WebApplication",
      name: page.appName || page.h1 || SITE_NAME,
      url,
      description: page.description,
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any (runs in a web browser)",
      browserRequirements: "Requires JavaScript",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    });
  }
  if (page.path !== "/" && !page.noindex) {
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "CleanText", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: page.breadcrumb, item: url },
      ],
    });
  }
  if (!graph.length) return "";
  return `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c")}</script>`;
}

/* ---------- Page template ---------- */
function layout(page, content) {
  const url = SITE_URL + (page.path === "/404.html" ? "/" : page.path);
  const ogImage = `${SITE_URL}/og-image.png`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP_META[page.csp || "default"]}">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}">
${page.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">`}
${GSC_TOKEN && page.path === "/" ? `<meta name="google-site-verification" content="${esc(GSC_TOKEN)}">\n` : ""}<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0b1120" media="(prefers-color-scheme: dark)">
<meta name="color-scheme" content="light dark">
<script src="/assets/theme.js?v=${ASSET_VERSION}"></script>
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/assets/style.css?v=${ASSET_VERSION}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="${esc(page.ogTitle || page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="CleanText – free online text cleaner">
<meta name="twitter:card" content="summary_large_image">
${jsonLd(page, url)}
${page.tool ? `<script type="module" src="/assets/app.js?v=${ASSET_VERSION}"></script>` : ""}${page.counter ? `<script type="module" src="/assets/counter.js?v=${ASSET_VERSION}"></script>` : ""}${page.contactForm ? `<script type="module" src="/assets/contact.js?v=${ASSET_VERSION}"></script>` : ""}${page.pdfTool ? `<script type="module" src="/assets/pdf-tools.js?v=${ASSET_VERSION}"></script>` : ""}
</head>
<body>
${header(page.path)}
<main id="main">
${content}
</main>
${footer()}
</body>
</html>
`;
}

/* ---------- Build ---------- */
function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// static files (css, js, images, _headers ...)
for (const file of walk(join(SRC, "static"))) {
  const dest = join(OUT, relative(join(SRC, "static"), file));
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(file, dest);
}
// Vendored libraries (src/vendor, created by scripts/vendor.mjs) are copied as-is.
if (existsSync(join(SRC, "vendor"))) cpSync(join(SRC, "vendor"), join(OUT, "vendor"), { recursive: true });
mkdirSync(join(OUT, "assets"), { recursive: true });
for (const f of ASSET_FILES) {
  let code = readFileSync(join(SRC, "assets", f), "utf8");
  if (f.endsWith(".js")) code = code.replace(/"\.\/(clean|export|pdf-core|pdf-editor|i18n)\.js\?v=1"/g, `"./$1.js?v=${ASSET_VERSION}"`);
  writeFileSync(join(OUT, "assets", f), code);
}

const pages = [];
for (const file of walk(join(SRC, "pages")).filter((f) => f.endsWith(".html"))) {
  const raw = readFileSync(file, "utf8");
  const m = raw.match(/^<!--\s*(\{[\s\S]*?\})\s*-->\s*/);
  if (!m) throw new Error(`${file}: missing front matter`);
  const page = JSON.parse(m[1]);
  let body = raw.slice(m[0].length);
  page.tool = body.includes("{{TOOL}}");
  page.counter = body.includes("{{COUNTER}}");
  page.contactForm = body.includes("{{CONTACT_FORM}}");
  if (page.contactForm) page.csp = "contact";
  const pdfMatch = body.match(/\{\{PDF_TOOL:(\w+)\}\}/);
  page.pdfTool = pdfMatch ? pdfMatch[1] : null;
  if (page.pdfTool) page.csp = "pdf";
  if (page.tool && !page.preset) throw new Error(`${file}: {{TOOL}} used without "preset"`);
  body = body
    .replace("{{TOOL}}", () => renderTool(page.preset))
    .replace("{{COUNTER}}", () => renderCounter())
    .replace("{{CONTACT_FORM}}", () => renderContactForm())
    .replace(/\{\{PDF_TOOL:(\w+)\}\}/, (_, name) => renderPdfTool(name))
    .replaceAll("{{AD_SLOT}}", () => adSlot())
    .replace("{{RELATED}}", () => related(page.path))
    .replaceAll("{{SITE_URL}}", SITE_URL);
  const html = layout(page, body.trim());
  const dest = page.path.endsWith(".html") ? join(OUT, page.path) : join(OUT, page.path, "index.html");
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, html);
  pages.push(page);
}

// sitemap.xml and robots.txt
const urls = pages.filter((p) => !p.noindex).sort((a, b) => a.path.localeCompare(b.path)).map((p) =>
  `  <url><loc>${SITE_URL}${p.path}</loc>${p.updated ? `<lastmod>${p.updated}</lastmod>` : ""}</url>`).join("\n");
writeFileSync(join(OUT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
if (ADS.adsTxt) writeFileSync(join(OUT, "ads.txt"), String(ADS.adsTxt).trim() + "\n");
writeFileSync(join(OUT, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);

const warnings = [];
if (SITE_URL.includes("YOUR-PROJECT")) warnings.push("siteUrl is still the placeholder. Set it in site.config.json before deploying.");
if (ADS.enabled) warnings.push("ads.enabled is true: ad areas are shown. Update the privacy policy, CSP and disclosure page first (docs/MONETIZATION.md).");
console.log(`Built ${pages.length} pages into ${relative(ROOT, OUT)}/`);
for (const w of warnings) console.warn(`WARNING: ${w}`);
if (!existsSync(join(OUT, "404.html"))) console.warn("WARNING: no 404.html generated");
