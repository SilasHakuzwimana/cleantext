/**
 * CleanText user interface. All processing happens in this browser tab:
 * text is never sent over the network or saved to storage.
 */
import { cleanText, getStats, hasOperation } from "./clean.js?v=1";

const $ = (id) => document.getElementById(id);
const tool = $("tool");
if (tool) init();

function init() {
  const input = $("input");
  const output = $("output");
  const status = $("status");
  const cleanBtn = $("cleanBtn");
  const undoBtn = $("undoBtn");
  const copyBtn = $("copyBtn");
  const downloadBtn = $("downloadBtn");
  const replaceBtn = $("replaceBtn");
  const badge = $("previewBadge");
  const optionEls = [...tool.querySelectorAll("[data-opt]")];
  const history = [];
  const HISTORY_LIMIT = 25;
  const fmt = new Intl.NumberFormat();
  let lastCleanKey = null;
  // Browsers turn CRLF into LF inside <textarea> values, so the exact result
  // (which may use Windows line endings) is kept here for Copy and Download.
  let result = "";
  const toLF = (s) => s.replace(/\r\n?/g, "\n");
  const resultText = () => (toLF(result) === output.value ? result : output.value);

  /* ----- options ----- */
  function readOptions() {
    const o = {};
    for (const el of optionEls) {
      const key = el.dataset.opt;
      if (el.type === "checkbox") o[key] = el.checked;
      else if (el.type === "radio") { if (el.checked) o[key] = el.value; }
      else o[key] = el.value;
    }
    // Textarea text always uses LF already, so LF output is not an extra operation.
    if (o.lineEndings === "lf") o.lineEndings = "keep";
    return o;
  }

  function syncOptionUI() {
    const o = readOptions();
    for (const sub of tool.querySelectorAll(".sub[data-parent]")) {
      const on = !!o[sub.dataset.parent];
      sub.classList.toggle("is-off", !on);
      for (const el of sub.querySelectorAll("input, select")) el.disabled = !on;
    }
    for (const el of tool.querySelectorAll("[data-show-when]")) {
      const [key, values] = el.dataset.showWhen.split(":");
      el.hidden = !values.split(",").includes(o[key]);
    }
  }

  /* ----- stats ----- */
  const statText = (s) =>
    `${fmt.format(s.words)} ${s.words === 1 ? "word" : "words"} · ${fmt.format(s.chars)} characters · ` +
    `${fmt.format(s.charsNoSpaces)} without spaces · ${fmt.format(s.lines)} ${s.lines === 1 ? "line" : "lines"} · ` +
    `${fmt.format(s.paragraphs)} ${s.paragraphs === 1 ? "paragraph" : "paragraphs"}`;
  let statsTimer = 0;
  function updateStats(immediate = false) {
    clearTimeout(statsTimer);
    const run = () => {
      $("inputStats").textContent = statText(getStats(input.value));
      $("outputStats").textContent = statText(getStats(output.value));
    };
    // Debounce for long texts so typing stays responsive.
    if (immediate || input.value.length < 50000) run();
    else statsTimer = setTimeout(run, 250);
  }

  /* ----- state ----- */
  const currentKey = () => JSON.stringify([input.value, readOptions()]);
  function refreshButtons() {
    const has = output.value.length > 0;
    copyBtn.disabled = !has;
    downloadBtn.disabled = !has;
    $("docxBtn").disabled = !has;
    $("pdfBtn").disabled = !has;
    replaceBtn.disabled = !has;
    undoBtn.disabled = history.length === 0;
    const stale = has && lastCleanKey !== null && lastCleanKey !== currentKey();
    badge.hidden = !has;
    badge.textContent = stale ? "Out of date – press Clean text" : "Preview";
    badge.classList.toggle("badge-warn", stale);
  }

  function setStatus(msg, kind = "ok") {
    status.textContent = msg;
    status.className = `status status-${kind}`;
  }

  function snapshot() {
    history.push({ input: input.value, output: resultText(), key: lastCleanKey });
    if (history.length > HISTORY_LIMIT) history.shift();
  }

  function restore(s) {
    input.value = s.input;
    output.value = s.output;
    result = s.output;
    lastCleanKey = s.key;
    updateStats(true);
    refreshButtons();
  }

  /* ----- actions ----- */
  function clean() {
    const opts = readOptions();
    if (!input.value) {
      setStatus("Paste or type some text first.", "error");
      input.focus();
      return;
    }
    if (!hasOperation(opts)) {
      setStatus("Select at least one cleaning option.", "error");
      return;
    }
    const big = input.value.length > 200000;
    cleanBtn.disabled = true;
    cleanBtn.setAttribute("aria-busy", "true");
    cleanBtn.textContent = "Cleaning…";
    if (big) setStatus("Cleaning a long text…", "info");
    // Let the browser paint the busy state before heavy work.
    setTimeout(() => {
      try {
        const before = getStats(input.value);
        const { text, report } = cleanText(input.value, opts);
        snapshot();
        output.value = text;
        result = text;
        lastCleanKey = currentKey();
        updateStats(true);
        setStatus(summary(before, getStats(text), report, text === input.value), "ok");
        revealOutput();
      } catch (err) {
        console.error(err);
        setStatus("Something went wrong while cleaning. Your original text is unchanged.", "error");
      } finally {
        cleanBtn.disabled = false;
        cleanBtn.removeAttribute("aria-busy");
        cleanBtn.textContent = "Clean text";
        refreshButtons();
      }
    }, big ? 30 : 0);
  }

  // On small screens the result is below the options: bring it into view.
  function revealOutput() {
    const r = output.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight - 120) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      output.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
    }
  }

  function summary(before, after, r, unchanged) {
    if (unchanged) return "No changes were needed with the selected options.";
    const parts = [];
    const n = (v, one, many) => `${fmt.format(v)} ${v === 1 ? one : many}`;
    if (r.duplicatesRemoved) parts.push(n(r.duplicatesRemoved, "duplicate line", "duplicate lines") + " removed");
    if (r.blankLinesRemoved) parts.push(n(r.blankLinesRemoved, "blank line", "blank lines") + " removed");
    if (r.lineBreaksRemoved) parts.push(n(r.lineBreaksRemoved, "line break", "line breaks") + " removed");
    if (r.hyphensFixed) parts.push(n(r.hyphensFixed, "split word", "split words") + " rejoined");
    parts.push(`characters ${fmt.format(before.chars)} → ${fmt.format(after.chars)}`);
    return `Done: ${parts.join(" · ")}. Review the result, then copy or download it.`;
  }

  async function copy() {
    if (!output.value) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(resultText());
      ok = true;
    } catch {
      output.focus();
      output.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
    }
    if (ok) {
      setStatus(`Copied ${fmt.format(getStats(output.value).chars)} characters to your clipboard.`, "ok");
      copyBtn.textContent = "Copied ✓";
      setTimeout(() => { copyBtn.textContent = "Copy"; }, 1600);
    } else {
      output.focus();
      output.select();
      setStatus("Your browser blocked automatic copying. The result is selected: press Ctrl+C (or ⌘+C) to copy.", "error");
    }
  }

  function saveFile(data, name, type) {
    const blob = new Blob([data], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Downloaded ${name}. Check your downloads folder.`, "ok");
  }

  let exporter = null; // loaded on first use to keep the page light
  const loadExporter = () => (exporter ||= import("./export.js?v=1"));

  async function download(format) {
    if (!output.value) return;
    const text = resultText();
    try {
      if (format === "txt") return saveFile(text, "cleaned-text.txt", "text/plain;charset=utf-8");
      setStatus(`Preparing your ${format === "docx" ? "Word" : "PDF"} file…`, "info");
      const ex = await loadExporter();
      if (format === "docx") {
        return saveFile(ex.toDocx(text), "cleaned-text.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      }
      const unsupported = ex.pdfUnsupported(text);
      if (unsupported.length === 0) return saveFile(ex.toPdf(text), "cleaned-text.pdf", "application/pdf");
      printResult(text, unsupported);
    } catch (err) {
      console.error(err);
      setStatus("The download could not be created. Try another format, or use Copy.", "error");
    }
  }

  // The built-in PDF font covers Western European text only. For anything else
  // (emoji, Cyrillic, Chinese …) use the browser's own "Save as PDF", which
  // supports every script installed on the device.
  function printResult(text, unsupported) {
    const area = $("printArea");
    area.textContent = text;
    const sample = unsupported.slice(0, 5).join(" ");
    setStatus(`Your text contains characters the quick PDF font cannot show (${sample}). ` +
      "In the print window, choose “Save as PDF” as the printer.", "info");
    document.body.classList.add("print-result");
    const done = () => { document.body.classList.remove("print-result"); area.textContent = ""; };
    window.addEventListener("afterprint", done, { once: true });
    window.print();
  }

  function useAsInput() {
    if (!output.value) return;
    snapshot();
    input.value = output.value;
    output.value = "";
    lastCleanKey = null;
    updateStats(true);
    refreshButtons();
    setStatus("The cleaned text is now in the input box. Press Undo to go back.", "ok");
    input.focus();
  }

  function clearAll() {
    if (!input.value && !output.value) { input.focus(); return; }
    snapshot();
    input.value = "";
    output.value = "";
    lastCleanKey = null;
    updateStats(true);
    refreshButtons();
    setStatus("Cleared. Press Undo to restore your text.", "ok");
    input.focus();
  }

  function undo() {
    const s = history.pop();
    if (!s) return;
    restore(s);
    setStatus("Undone. The previous text is back.", "ok");
  }

  function loadSample() {
    const sample = JSON.parse($("sampleText").textContent);
    if (input.value === sample) { input.focus(); return; }
    if (input.value || output.value) snapshot();
    input.value = sample;
    output.value = "";
    lastCleanKey = null;
    updateStats(true);
    refreshButtons();
    setStatus("Example loaded. Press Clean text to see the result.", "info");
    input.focus();
  }

  /* ----- events ----- */
  cleanBtn.addEventListener("click", clean);
  copyBtn.addEventListener("click", copy);
  downloadBtn.addEventListener("click", () => download("txt"));
  $("docxBtn").addEventListener("click", () => download("docx"));
  $("pdfBtn").addEventListener("click", () => download("pdf"));
  replaceBtn.addEventListener("click", useAsInput);
  $("clearBtn").addEventListener("click", clearAll);
  undoBtn.addEventListener("click", undo);
  $("sampleBtn").addEventListener("click", loadSample);
  input.addEventListener("input", () => { updateStats(); refreshButtons(); });
  tool.addEventListener("change", () => { syncOptionUI(); refreshButtons(); });
  tool.addEventListener("input", (e) => { if (e.target.matches("input[type=text]")) refreshButtons(); });
  tool.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); clean(); }
  });

  syncOptionUI();
  updateStats(true);
  refreshButtons();
  tool.classList.add("is-ready");
}
