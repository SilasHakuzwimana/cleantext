/**
 * CleanText PDF tools (browser UI). Files are read with the File API and
 * processed in this tab with pdf-lib and pdf.js, which are served from this
 * site (/vendor/). No code here sends a file, or anything from it, over the network.
 */
import {
  mergePdfs, extractPages, splitEvery, organizePdf, imagesToPdf, pageItemsToText, joinPages,
  parsePageRanges, outName, formatBytes, loadPdf, PdfToolError,
} from "./pdf-core.js?v=1";

const $ = (id) => document.getElementById(id);
const root = $("pdfTool");

const LARGE_TOTAL = 150 * 1024 * 1024; // warn above this: phones may run out of memory
const PDFJS_OPTIONS = {
  cMapUrl: "/vendor/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
  wasmUrl: "/vendor/pdfjs/wasm/",
  useWasm: false,        // WebAssembly stays disabled by the CSP; pdf.js uses its JavaScript fallbacks
  isEvalSupported: false,
  enableXfa: false,
  verbosity: 0,          // errors only
};

let pdfLibPromise = null;
let pdfJsPromise = null;
const pdfLib = () => (pdfLibPromise ||= import("/vendor/pdf-lib/pdf-lib.esm.min.js"));
const pdfJs = () => (pdfJsPromise ||= import("/vendor/pdfjs/pdf.min.mjs").then((m) => {
  m.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
  return m;
}));
let zipPromise = null;
const zipLib = () => (zipPromise ||= import("./export.js?v=1"));

/* ---------- shared UI ---------- */
const state = { files: [], busy: false };
let nextId = 1;

function setStatus(msg, kind = "info") {
  const el = $("pdfStatus");
  el.textContent = msg;
  el.className = `status status-${kind}`;
}

function saveFile(bytes, name, type = "application/pdf") {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function button(label, aria, onClick, extraClass = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `btn btn-secondary btn-sm ${extraClass}`.trim();
  b.textContent = label;
  b.setAttribute("aria-label", aria);
  b.addEventListener("click", onClick);
  return b;
}

function renderList() {
  const list = $("fileList");
  const multiple = $("fileInput").multiple;
  list.replaceChildren(...state.files.map((f, i) => {
    const li = document.createElement("li");
    li.className = "file-item";
    if (f.preview) {
      const img = document.createElement("img");
      img.src = f.preview;
      img.alt = "";
      img.className = "file-thumb";
      li.append(img);
    }
    const info = document.createElement("span");
    info.className = "file-info";
    const name = document.createElement("strong");
    name.textContent = f.file.name; // textContent: file names are never parsed as HTML
    const meta = document.createElement("span");
    meta.className = "file-meta";
    meta.textContent = [formatBytes(f.file.size), f.pages ? `${f.pages} page${f.pages === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
    info.append(name, meta);
    li.append(info);
    const tools = document.createElement("span");
    tools.className = "file-tools";
    if (multiple && state.files.length > 1) {
      const up = button("↑", `Move ${f.file.name} up`, () => move(i, -1));
      const down = button("↓", `Move ${f.file.name} down`, () => move(i, 1));
      up.disabled = i === 0;
      down.disabled = i === state.files.length - 1;
      tools.append(up, down);
    }
    tools.append(button("Remove", `Remove ${f.file.name}`, () => removeFile(i)));
    li.append(tools);
    return li;
  }));
  $("pdfBody").hidden = state.files.length === 0;
  const total = state.files.reduce((n, f) => n + f.file.size, 0);
  if (total > LARGE_TOTAL) setStatus(`These files total ${formatBytes(total)}. Very large files can be slow or fail on phones; a computer works best.`, "info");
}

function move(i, d) {
  const j = i + d;
  if (j < 0 || j >= state.files.length) return;
  [state.files[i], state.files[j]] = [state.files[j], state.files[i]];
  renderList();
  // keep keyboard focus on the same control of the moved row
  const row = $("fileList").children[j];
  const btn = row && [...row.querySelectorAll("button")].find((b) => b.textContent === (d < 0 ? "↑" : "↓") && !b.disabled);
  (btn || row?.querySelector("button"))?.focus();
}

function removeFile(i) {
  const [f] = state.files.splice(i, 1);
  if (f?.preview) URL.revokeObjectURL(f.preview);
  renderList();
  onFilesChanged();
  setStatus(`Removed ${f.file.name}.`, "info");
  $("fileInput").focus();
}

function reset() {
  for (const f of state.files) if (f.preview) URL.revokeObjectURL(f.preview);
  state.files = [];
  $("fileInput").value = "";
  renderList();
  onFilesChanged();
  setStatus("", "info");
}

async function busy(label, fn) {
  if (state.busy) return;
  state.busy = true;
  const run = $("runBtn");
  const original = run.textContent;
  run.disabled = true;
  run.setAttribute("aria-busy", "true");
  run.textContent = label;
  try {
    await fn();
  } catch (e) {
    console.error(e);
    setStatus(e instanceof PdfToolError ? e.message : "Something went wrong while processing the file. Nothing was uploaded; please try again or use another file.", "error");
  } finally {
    state.busy = false;
    run.disabled = false;
    run.removeAttribute("aria-busy");
    run.textContent = original;
  }
}

const readBytes = async (file) => new Uint8Array(await file.arrayBuffer());

/* ---------- tool-specific behaviour ---------- */
const TOOL = root ? root.dataset.tool : null;
let onFilesChanged = () => {};

async function addFiles(fileList) {
  const multiple = $("fileInput").multiple;
  let files = [...fileList];
  if (!files.length) return;
  if (!multiple) { reset(); files = files.slice(0, 1); }
  const isImage = TOOL === "images";
  const rejected = [];
  for (const file of files) {
    const ok = isImage ? /^image\//.test(file.type) || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name)
      : file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (!ok) { rejected.push(file.name); continue; }
    state.files.push({ id: nextId++, file, preview: isImage ? URL.createObjectURL(file) : null });
  }
  renderList();
  if (rejected.length) setStatus(`Skipped ${rejected.join(", ")}: not ${isImage ? "an image" : "a PDF"}.`, "error");
  else setStatus(`${files.length} file${files.length === 1 ? "" : "s"} added.`, "info");
  await onFilesChanged();
}

/* PDF → text */
function setupText() {
  let pdfDoc = null;
  onFilesChanged = async () => {
    pdfDoc = null;
    $("pdfPasswordField").hidden = true;
    $("pdfPassword").value = "";
    if (state.files.length) await busy("Extracting…", extract);
  };
  async function extract() {
    const f = state.files[0];
    if (!f) return;
    const pdfjs = await pdfJs();
    setStatus("Reading the PDF…", "info");
    const task = pdfjs.getDocument({ ...PDFJS_OPTIONS, data: await readBytes(f.file) });
    let asked = false;
    let needsPassword = false;
    task.onPassword = (update, reason) => {
      const field = $("pdfPasswordField");
      const pw = $("pdfPassword").value;
      if (!asked && pw) { asked = true; update(pw); return; }
      needsPassword = true;
      field.hidden = false;
      setStatus(reason === 2 ? "That password is not correct. Try again, then press Extract text." : "This PDF is password-protected. Enter its password, then press Extract text.", "error");
      $("pdfPassword").focus();
      task.destroy();
    };
    try {
      pdfDoc = await task.promise;
    } catch (e) {
      if (needsPassword || (e && e.name === "PasswordException")) return; // message shown by onPassword
      throw new PdfToolError("damaged", `${f.file.name} could not be read. It may be damaged or not a real PDF.`);
    }
    const pages = [];
    for (let i = 1; i <= pdfDoc.numPages; i++) {
      setStatus(`Extracting text: page ${i} of ${pdfDoc.numPages}…`, "info");
      const page = await pdfDoc.getPage(i);
      pages.push(pageItemsToText((await page.getTextContent()).items));
      page.cleanup();
    }
    f.pages = pdfDoc.numPages;
    renderList();
    await task.destroy(); // frees the worker and memory (pdf.js 6: destroy via the loading task)
    const text = joinPages(pages, $("pdfSeparator").value);
    if (!text.replace(/[-\s]|Page \d+/g, "")) {
      setStatus("No text was found. This PDF probably contains scanned images of pages; extracting text from it needs OCR (optical character recognition), which this tool does not do.", "error");
      return;
    }
    const input = $("input");
    if (input) {
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    setStatus(`Extracted text from ${pages.length} page${pages.length === 1 ? "" : "s"}. It is in the “Your text” box below: choose cleaning options and press Clean text, or copy it from there.`, "ok");
    $("tool")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
  $("runBtn").addEventListener("click", () => busy("Extracting…", extract));
  $("pdfPassword").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); busy("Extracting…", extract); } });
}

/* Merge */
function setupMerge() {
  $("runBtn").addEventListener("click", () => busy("Merging…", async () => {
    if (state.files.length < 2) { setStatus("Add at least two PDFs to merge.", "error"); return; }
    const L = await pdfLib();
    const files = [];
    for (const f of state.files) files.push({ bytes: await readBytes(f.file), name: f.file.name });
    setStatus(`Merging ${files.length} files…`, "info");
    const out = await mergePdfs(L, files);
    const name = outName(state.files[0].file.name, "merged");
    saveFile(out, name);
    setStatus(`Done: ${name} (${formatBytes(out.length)}) has been downloaded.`, "ok");
  }));
}

async function countPages(f) {
  const L = await pdfLib();
  const doc = await loadPdf(L, await readBytes(f.file), f.file.name);
  f.pages = doc.getPageCount();
  renderList();
  return f.pages;
}

/* Split */
function setupSplit() {
  onFilesChanged = async () => {
    if (!state.files.length) return;
    await busy("Reading…", async () => {
      const n = await countPages(state.files[0]);
      $("splitRange").placeholder = n > 1 ? `1-${Math.min(3, n)}` : "1";
      setStatus(`${state.files[0].file.name} has ${n} page${n === 1 ? "" : "s"}. Choose how to split it.`, "info");
    });
  };
  $("splitRange").addEventListener("focus", () => { document.querySelector('[name="splitMode"][value="range"]').checked = true; });
  $("splitEvery").addEventListener("focus", () => { document.querySelector('[name="splitMode"][value="every"]').checked = true; });
  $("runBtn").addEventListener("click", () => busy("Splitting…", async () => {
    const f = state.files[0];
    if (!f) { setStatus("Choose a PDF first.", "error"); return; }
    const L = await pdfLib();
    const bytes = await readBytes(f.file);
    const pages = f.pages || await countPages(f);
    const mode = document.querySelector('[name="splitMode"]:checked').value;
    if (mode === "range") {
      const r = parsePageRanges($("splitRange").value, pages);
      if (r.error) { setStatus(r.error, "error"); $("splitRange").focus(); return; }
      const out = await extractPages(L, bytes, r.pages, f.file.name);
      const name = outName(f.file.name, `pages-${$("splitRange").value.replace(/[^\d,-]+/g, "").replace(/,/g, "_").slice(0, 40)}`);
      saveFile(out, name);
      setStatus(`Done: ${name} with ${r.pages.length} page${r.pages.length === 1 ? "" : "s"} has been downloaded.`, "ok");
      return;
    }
    const every = Math.floor(Number($("splitEvery").value));
    if (!(every >= 1)) { setStatus("Enter how many pages each file should have (1 or more).", "error"); $("splitEvery").focus(); return; }
    const parts = await splitEvery(L, bytes, every, f.file.name);
    if (parts.length === 1) {
      saveFile(parts[0].bytes, outName(f.file.name, "copy"));
      setStatus("The PDF has no more pages than that, so one file was downloaded.", "ok");
      return;
    }
    const { zip } = await zipLib();
    const files = parts.map((p) => ({ name: outName(f.file.name, p.from === p.to ? `page-${p.from}` : `pages-${p.from}-${p.to}`), data: p.bytes }));
    const name = outName(f.file.name, "split", "zip");
    saveFile(zip(files), name, "application/zip");
    setStatus(`Done: ${parts.length} PDF files were downloaded together in ${name}.`, "ok");
  }));
}

/* Organise: rotate, delete, reorder */
function setupOrganize() {
  let plan = [];      // [{ index, rotate, deleted, canvas }]
  let renderToken = 0;
  const grid = () => $("pageGrid");

  function draw(focusSel) {
    const g = grid();
    g.replaceChildren(...plan.map((p, i) => {
      const card = document.createElement("div");
      card.className = `page-card${p.deleted ? " is-deleted" : ""}`;
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", `Page ${p.index + 1}${p.deleted ? " (will be deleted)" : ""}${p.rotate ? `, rotated ${p.rotate}°` : ""}`);
      const frame = document.createElement("div");
      frame.className = "page-thumb";
      if (p.canvas) { p.canvas.style.transform = `rotate(${p.rotate}deg)`; frame.append(p.canvas); }
      else { const s = document.createElement("span"); s.className = "page-placeholder"; s.textContent = String(p.index + 1); frame.append(s); }
      const label = document.createElement("p");
      label.className = "page-label";
      label.textContent = `Page ${p.index + 1}`;
      const tools = document.createElement("div");
      tools.className = "page-tools";
      const n = p.index + 1;
      const act = (lbl, aria, fn, key) => { const b = button(lbl, aria, () => { fn(); draw(`[data-key="${key}-${p.index}"]`); }); b.dataset.key = `${key}-${p.index}`; return b; };
      const left = act("←", `Move page ${n} earlier`, () => { if (i > 0) [plan[i - 1], plan[i]] = [plan[i], plan[i - 1]]; }, "left");
      const right = act("→", `Move page ${n} later`, () => { if (i < plan.length - 1) [plan[i + 1], plan[i]] = [plan[i], plan[i + 1]]; }, "right");
      left.disabled = i === 0;
      right.disabled = i === plan.length - 1;
      tools.append(
        act("⟲", `Rotate page ${n} left`, () => { p.rotate = (p.rotate + 270) % 360; }, "rotl"),
        act("⟳", `Rotate page ${n} right`, () => { p.rotate = (p.rotate + 90) % 360; }, "rotr"),
        left, right,
        act(p.deleted ? "Restore" : "Delete", `${p.deleted ? "Restore" : "Delete"} page ${n}`, () => { p.deleted = !p.deleted; }, "del"),
      );
      card.append(frame, label, tools);
      return card;
    }));
    if (focusSel) g.querySelector(focusSel)?.focus();
    const kept = plan.filter((p) => !p.deleted).length;
    $("runBtn").disabled = kept === 0;
    if (plan.length) setStatus(`${kept} of ${plan.length} pages will be kept.${kept === 0 ? " Restore at least one page to save." : ""}`, kept ? "info" : "error");
  }

  onFilesChanged = async () => {
    plan = [];
    grid().replaceChildren();
    const token = ++renderToken;
    const f = state.files[0];
    if (!f) return;
    await busy("Reading…", async () => {
      const n = await countPages(f);
      plan = Array.from({ length: n }, (_, index) => ({ index, rotate: 0, deleted: false, canvas: null }));
      draw();
    });
    // Page previews are drawn in the background; the buttons work before they appear.
    const pdfjs = await pdfJs();
    const task = pdfjs.getDocument({ ...PDFJS_OPTIONS, data: await readBytes(f.file) });
    const doc = await task.promise.catch(() => null);
    if (!doc) return;
    const limit = Math.min(doc.numPages, 300);
    for (let i = 1; i <= limit && token === renderToken; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 130 / Math.max(base.width, base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute("aria-hidden", "true");
      try { await page.render({ canvas, viewport }).promise; } catch { /* keep the placeholder */ }
      page.cleanup();
      const item = plan.find((p) => p.index === i - 1);
      if (item && token === renderToken) {
        item.canvas = canvas;
        const card = grid().children[plan.indexOf(item)];
        const frame = card?.querySelector(".page-thumb");
        if (frame) { canvas.style.transform = `rotate(${item.rotate}deg)`; frame.replaceChildren(canvas); }
      }
    }
    await task.destroy();
  };

  $("runBtn").addEventListener("click", () => busy("Saving…", async () => {
    const f = state.files[0];
    if (!f) { setStatus("Choose a PDF first.", "error"); return; }
    const keep = plan.filter((p) => !p.deleted).map((p) => ({ index: p.index, rotate: p.rotate }));
    const out = await organizePdf(await pdfLib(), await readBytes(f.file), keep, f.file.name);
    const name = outName(f.file.name, "edited");
    saveFile(out, name);
    setStatus(`Done: ${name} with ${keep.length} page${keep.length === 1 ? "" : "s"} has been downloaded.`, "ok");
  }));
}

/* Images → PDF */
async function imageForPdf(file) {
  // PNG is embedded as it is (lossless, keeps transparency). Other formats, and
  // JPEG photos whose EXIF orientation must be applied, are redrawn as JPEG.
  const isPng = file.type === "image/png" || /\.png$/i.test(file.name);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PdfToolError("image", `${file.name} could not be opened. Your browser may not support this image format (for example HEIC); convert it to JPG or PNG first.`);
  }
  const { width, height } = bitmap;
  if (isPng) { bitmap.close(); return { bytes: await readBytes(file), type: "png", width, height }; }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // JPEG has no transparency
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  if (!blob) throw new PdfToolError("image", `${file.name} is too large to convert in this browser.`);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "jpg", width, height };
}

function setupImages() {
  $("runBtn").addEventListener("click", () => busy("Creating…", async () => {
    if (!state.files.length) { setStatus("Add at least one image.", "error"); return; }
    const images = [];
    for (const [i, f] of state.files.entries()) {
      setStatus(`Preparing image ${i + 1} of ${state.files.length}…`, "info");
      images.push(await imageForPdf(f.file));
    }
    const out = await imagesToPdf(await pdfLib(), images, {
      pageSize: $("imgPageSize").value, orientation: $("imgOrientation").value, margin: Number($("imgMargin").value),
    });
    const name = state.files.length === 1 ? outName(state.files[0].file.name, "") : "images.pdf";
    saveFile(out, name);
    setStatus(`Done: ${name} with ${images.length} page${images.length === 1 ? "" : "s"} (${formatBytes(out.length)}) has been downloaded.`, "ok");
  }));
}

function init() {
  const input = $("fileInput");
  const zone = $("dropzone");
  input.addEventListener("change", () => addFiles(input.files).finally(() => { input.value = ""; }));
  for (const ev of ["dragenter", "dragover"]) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add("is-over"); });
  for (const ev of ["dragleave", "drop"]) zone.addEventListener(ev, () => zone.classList.remove("is-over"));
  zone.addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); });
  // Dropping a file anywhere else on the page must not navigate away from it.
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => e.preventDefault());
  $("resetBtn").addEventListener("click", reset);
  if (TOOL === "sign" || TOOL === "edit") {
    // The editor is a separate file, loaded only on the Sign and Edit pages.
    import("./pdf-editor.js?v=1").then((m) => {
      m.setupEditor({
        $, pdfLib, pdfJs, PDFJS_OPTIONS, setStatus, busy, saveFile, readBytes, state, imageForPdf, renderList, tool: TOOL,
        setOnFilesChanged: (fn) => { onFilesChanged = fn; },
      });
      root.classList.add("is-ready");
    });
    return;
  }
  ({ text: setupText, merge: setupMerge, split: setupSplit, organize: setupOrganize, images: setupImages })[TOOL]();
  root.classList.add("is-ready");
}

if (root) init();
