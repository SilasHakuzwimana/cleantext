/**
 * CleanText PDF editor: sign PDFs and add text, dates, check marks, images,
 * white-out and highlights. Pages are drawn with pdf.js; the additions are
 * written into the PDF with pdf-lib by applyEdits() in pdf-core.js.
 * Everything happens in this tab: no file or signature is uploaded.
 *
 * Positions are kept in "display points": PDF units on the page as the user
 * sees it (origin top-left). The overlay uses percentages of the page, so it
 * stays correct at any screen size.
 */
import { applyEdits, pagesFromImages, isWinAnsi, TEXT_LAYOUT, outName, formatBytes, PdfToolError } from "./pdf-core.js?v=1";
import { t, LANG } from "./i18n.js?v=1";

const FONT = 'Helvetica, Arial, "Liberation Sans", sans-serif'; // matches the PDF's Helvetica closely
const MIN = 6; // smallest box, in points

export function setupEditor(ctx) {
  const { $, pdfLib, pdfJs, PDFJS_OPTIONS, setStatus, busy, saveFile, readBytes, state, imageForPdf, setOnFilesChanged } = ctx;
  const TOOL = ctx.tool; // "sign" | "edit"
  const view = $("edPages");
  let pages = [];   // { Dw, Dh, el, layer, canvas, rendered }
  let items = [];   // { id, type, page, x, y, w, h, text?, size?, color?, bytes?, format?, url?, el }
  let selected = null;
  let task = null;
  let doc = null;
  let observer = null;
  let token = 0;
  let nextId = 1;
  let dirty = false;

  /* ---------- open / close ---------- */
  async function close() {
    token++;
    observer?.disconnect();
    observer = null;
    for (const it of items) if (it.url) URL.revokeObjectURL(it.url);
    items = [];
    pages = [];
    selected = null;
    view.replaceChildren();
    $("edPage").replaceChildren();
    showProps();
    dirty = false;
    if (task) { const tk = task; task = null; doc = null; await tk.destroy().catch(() => {}); }
  }

  setOnFilesChanged(async () => {
    await close();
    if (state.files.length) await busy(t("ed.opening"), open);
  });

  async function open() {
    const f = state.files[0];
    const my = token;
    const pdfjs = await pdfJs();
    let locked = false;
    task = pdfjs.getDocument({ ...PDFJS_OPTIONS, data: await readBytes(f.file) });
    task.onPassword = () => { locked = true; task.destroy(); };
    try {
      doc = await task.promise;
    } catch {
      task = null;
      throw new PdfToolError(locked ? "encrypted" : "damaged", locked ? t("ed.protected") : `${f.file.name} could not be read. It may be damaged or not a real PDF.`);
    }
    if (my !== token) return;
    f.pages = doc.numPages;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < doc.numPages; i++) {
      const vp = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
      if (my !== token) return;
      const pg = { Dw: vp.width, Dh: vp.height, rendered: false };
      pg.el = document.createElement("div");
      pg.el.className = "ed-page";
      pg.el.style.aspectRatio = `${vp.width} / ${vp.height}`;
      pg.el.dataset.index = String(i);
      pg.canvas = document.createElement("canvas");
      pg.canvas.setAttribute("role", "img");
      pg.canvas.setAttribute("aria-label", t("ed.pageLabel", { n: i + 1 }));
      pg.layer = document.createElement("div");
      pg.layer.className = "ed-layer";
      pg.layer.addEventListener("pointerdown", (e) => { if (e.target === pg.layer) select(null); });
      const cap = document.createElement("p");
      cap.className = "ed-caption";
      cap.textContent = t("ed.pageLabel", { n: i + 1 });
      pg.el.append(pg.canvas, pg.layer);
      frag.append(pg.el, cap);
      pages.push(pg);
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = String(i + 1);
      $("edPage").append(opt);
    }
    view.append(frag);
    $("edPageWrap").hidden = pages.length < 2;
    // Scale for the overlay: CSS pixels per PDF point, kept current on resize.
    const ro = new ResizeObserver(() => { for (const pg of pages) pg.layer.style.setProperty("--k", String(pg.layer.clientWidth / pg.Dw)); });
    for (const pg of pages) ro.observe(pg.layer);
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) render(Number(e.target.dataset.index), my);
    }, { rootMargin: "800px 0px" });
    for (const pg of pages) observer.observe(pg.el);
    const prevDisconnect = observer.disconnect.bind(observer);
    observer.disconnect = () => { prevDisconnect(); ro.disconnect(); };
    renderList();
    setStatus(pages.length > 1 ? t("ed.ready", { name: f.file.name, n: pages.length }) : t("ed.ready1", { name: f.file.name }), "info");
  }

  function renderList() { ctx.renderList(); }

  async function render(i, my) {
    const pg = pages[i];
    if (!pg || pg.rendered || !doc) return;
    pg.rendered = true;
    try {
      const page = await doc.getPage(i + 1);
      const cssWidth = pg.el.clientWidth || 800;
      const scale = Math.min(cssWidth * Math.min(window.devicePixelRatio || 1, 2), 2400) / pg.Dw;
      const vp = page.getViewport({ scale });
      pg.canvas.width = Math.ceil(vp.width);
      pg.canvas.height = Math.ceil(vp.height);
      await page.render({ canvas: pg.canvas, viewport: vp }).promise;
      page.cleanup();
    } catch {
      if (my === token) pg.rendered = false; // try again when it scrolls back into view
    }
  }

  /* ---------- items ---------- */
  const what = (it) => t(`ed.what.${it.kind || it.type}`);
  const isText = (it) => it.type === "text";
  const keepsRatio = (it) => it.type === "image";

  let measureCtx = null;
  function measure(it) {
    measureCtx ||= document.createElement("canvas").getContext("2d");
    measureCtx.font = `${it.size}px ${FONT}`;
    const lines = String(it.text).split("\n");
    it.w = Math.max(it.size * 0.5, ...lines.map((l) => measureCtx.measureText(l).width));
    it.h = lines.length * TEXT_LAYOUT.lineHeight * it.size;
  }

  function clampToPage(it) {
    const pg = pages[it.page];
    it.w = Math.min(it.w, pg.Dw);
    it.h = Math.min(it.h, pg.Dh);
    it.x = Math.min(Math.max(0, it.x), pg.Dw - it.w);
    it.y = Math.min(Math.max(0, it.y), pg.Dh - it.h);
  }

  function place(it) {
    const pg = pages[it.page];
    if (isText(it)) measure(it);
    clampToPage(it);
    const s = it.el.style;
    s.left = `${(it.x / pg.Dw) * 100}%`;
    s.top = `${(it.y / pg.Dh) * 100}%`;
    s.width = `${(it.w / pg.Dw) * 100}%`;
    s.height = `${(it.h / pg.Dh) * 100}%`;
    if (isText(it)) {
      s.fontSize = `calc(var(--k, 1) * ${it.size}px)`;
      s.color = it.color;
      it.el.firstChild.textContent = it.text; // textContent: user text is never parsed as HTML
    }
    it.el.setAttribute("aria-label", t("ed.itemHelp", { what: what(it), n: it.page + 1 }));
  }

  function makeEl(it) {
    const el = document.createElement("div");
    el.className = `ed-item ed-${it.type}${it.kind ? ` ed-${it.kind}` : ""}`;
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    if (isText(it)) {
      const span = document.createElement("span");
      span.className = "ed-text";
      el.append(span);
    } else if (it.type === "image") {
      const img = document.createElement("img");
      img.src = it.url;
      img.alt = "";
      img.draggable = false;
      el.append(img);
    }
    if (!isText(it)) {
      const h = document.createElement("span");
      h.className = "ed-handle";
      h.setAttribute("aria-hidden", "true");
      h.addEventListener("pointerdown", (e) => startDrag(e, it, true));
      el.append(h);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ed-del";
    del.textContent = "×";
    del.setAttribute("aria-label", `${t("ed.delete")} – ${what(it)}`);
    del.tabIndex = -1; // the Delete key and the panel button do the same for keyboard users
    del.addEventListener("pointerdown", (e) => e.stopPropagation());
    del.addEventListener("click", () => remove(it));
    el.append(del);
    el.addEventListener("pointerdown", (e) => startDrag(e, it, false));
    el.addEventListener("keydown", (e) => onKey(e, it));
    el.addEventListener("focus", () => select(it, false));
    el.addEventListener("dblclick", () => { if (isText(it)) $("edText").focus(); });
    it.el = el;
    return el;
  }

  function add(it, focus = true) {
    it.id = nextId++;
    pages[it.page].layer.append(makeEl(it));
    place(it);
    items.push(it);
    dirty = true;
    select(it, false);
    if (focus) it.el.focus({ preventScroll: true });
    setStatus(t("ed.added", { what: what(it), n: it.page + 1 }), "info");
    return it;
  }

  function remove(it) {
    const i = items.indexOf(it);
    if (i < 0) return;
    items.splice(i, 1);
    it.el.remove();
    if (it.url && !items.some((o) => o.url === it.url)) URL.revokeObjectURL(it.url);
    if (selected === it) select(null);
    dirty = items.length > 0;
    setStatus(t("ed.removed", { what: what(it) }), "info");
    const next = items[Math.min(i, items.length - 1)];
    (next ? next.el : $("edToolbar").querySelector("button"))?.focus();
  }

  function select(it, focusPanel) {
    if (selected?.el) selected.el.classList.remove("is-selected");
    selected = it;
    if (it?.el) it.el.classList.add("is-selected");
    showProps();
    if (focusPanel && it && isText(it)) { $("edText").focus(); $("edText").select(); }
  }

  function showProps() {
    const p = $("edProps");
    const it = selected;
    p.hidden = !it;
    if (!it) return;
    $("edPropsTitle").textContent = `${what(it)} · ${t("ed.pageLabel", { n: it.page + 1 })}`;
    $("edTextFields").hidden = !isText(it);
    if (isText(it)) {
      $("edText").value = it.text;
      $("edSize").value = String(it.size);
      $("edColor").value = it.color;
    }
  }

  /* ---------- pointer and keyboard ---------- */
  function startDrag(e, it, resize) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    select(it, false);
    it.el.focus({ preventScroll: true });
    const pg = pages[it.page];
    const k = pg.layer.clientWidth / pg.Dw;
    const start = { px: e.clientX, py: e.clientY, x: it.x, y: it.y, w: it.w, h: it.h };
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const moveFn = (ev) => {
      const dx = (ev.clientX - start.px) / k;
      const dy = (ev.clientY - start.py) / k;
      if (resize) {
        it.w = Math.max(MIN, Math.min(start.w + dx, pg.Dw - it.x));
        it.h = keepsRatio(it) ? it.w * (start.h / start.w) : Math.max(MIN, Math.min(start.h + dy, pg.Dh - it.y));
        if (keepsRatio(it) && it.y + it.h > pg.Dh) { it.h = pg.Dh - it.y; it.w = it.h * (start.w / start.h); }
      } else {
        it.x = start.x + dx;
        it.y = start.y + dy;
      }
      place(it);
      dirty = true;
    };
    const up = () => {
      target.removeEventListener("pointermove", moveFn);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
    };
    target.addEventListener("pointermove", moveFn);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  function resizeBy(it, factor) {
    if (isText(it)) {
      // step through the sizes offered in the panel
      const sizes = [...$("edSize").options].map((o) => Number(o.value));
      const next = factor > 1 ? sizes.find((n) => n > it.size) : [...sizes].reverse().find((n) => n < it.size);
      if (next) it.size = next;
    } else {
      const cx = it.x + it.w / 2;
      const cy = it.y + it.h / 2;
      it.w = Math.max(MIN, it.w * factor);
      it.h = Math.max(MIN, it.h * factor);
      it.x = cx - it.w / 2;
      it.y = cy - it.h / 2;
    }
    place(it);
    showProps();
  }

  function onKey(e, it) {
    if (e.target !== it.el) return;
    const step = e.shiftKey ? 10 : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      it.x += moves[e.key][0];
      it.y += moves[e.key][1];
      place(it);
      dirty = true;
    } else if (e.key === "+" || e.key === "=") { e.preventDefault(); resizeBy(it, 1.1); dirty = true; }
    else if (e.key === "-" || e.key === "_") { e.preventDefault(); resizeBy(it, 1 / 1.1); dirty = true; }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(it); }
    else if (e.key === "Enter" && isText(it)) { e.preventDefault(); select(it, true); }
    else if (e.key === "Escape") { select(null); }
  }

  /* ---------- adding things ---------- */
  function targetPage() {
    const i = Number($("edPage").value) || 0;
    return Math.min(Math.max(0, i), pages.length - 1);
  }

  /** Centre of the visible part of a page, in display points. */
  function visibleCentre(i) {
    const pg = pages[i];
    const r = pg.el.getBoundingClientRect();
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, window.innerHeight);
    if (bottom - top < 40) {
      pg.el.scrollIntoView({ block: "center", behavior: "auto" });
      return { cx: pg.Dw / 2, cy: pg.Dh / 2 };
    }
    return { cx: pg.Dw / 2, cy: (((top + bottom) / 2 - r.top) / r.height) * pg.Dh };
  }

  function addCentred(it) {
    const { cx, cy } = visibleCentre(it.page);
    if (isText(it)) measure(it);
    it.x = cx - it.w / 2;
    it.y = cy - it.h / 2;
    clampToPage(it);
    // Don't drop a new item on top of one already there: move it down (or up near the bottom).
    const pg = pages[it.page];
    const overlaps = () => items.some((o) => o.page === it.page && it.x < o.x + o.w && o.x < it.x + it.w && it.y < o.y + o.h && o.y < it.y + it.h);
    for (let tries = 0, dir = 1; overlaps() && tries < 40; tries++) {
      if (it.y + it.h + 8 > pg.Dh) dir = -1;
      const blocker = items.find((o) => o.page === it.page && it.x < o.x + o.w && o.x < it.x + it.w && it.y < o.y + o.h && o.y < it.y + it.h);
      it.y = dir > 0 ? blocker.y + blocker.h + 8 : blocker.y - it.h - 8;
      if (it.y < 0) { it.y = 0; break; }
      clampToPage(it);
    }
    return add(it);
  }

  function addText(kind) {
    if (!pages.length) { setStatus(t("ed.noPdf"), "error"); return; }
    const page = targetPage();
    const text = kind === "date"
      ? new Intl.DateTimeFormat(LANG, { dateStyle: "long" }).format(new Date())
      : kind === "check" ? "✓" : t("ed.yourText");
    const it = addCentred({ type: "text", kind, page, text, size: kind === "check" ? 20 : 14, color: "#000000", x: 0, y: 0, w: 0, h: 0 });
    if (kind === "text") select(it, true);
  }

  function addBox(kind) {
    if (!pages.length) { setStatus(t("ed.noPdf"), "error"); return; }
    const page = targetPage();
    const pg = pages[page];
    const w = kind === "whiteout" ? Math.min(160, pg.Dw * 0.4) : Math.min(200, pg.Dw * 0.5);
    addCentred({ type: kind, page, w, h: kind === "whiteout" ? 28 : 16, x: 0, y: 0 });
  }

  function addImage(img, kind) {
    const page = targetPage();
    const pg = pages[page];
    const maxW = kind === "signature" ? Math.min(180, pg.Dw * 0.4) : Math.min(240, pg.Dw * 0.6);
    const ratio = img.height / img.width;
    let w = Math.min(maxW, img.width);
    let h = w * ratio;
    if (h > pg.Dh * 0.6) { h = pg.Dh * 0.6; w = h / ratio; }
    const url = URL.createObjectURL(new Blob([img.bytes], { type: img.type === "png" ? "image/png" : "image/jpeg" }));
    addCentred({ type: "image", kind, page, bytes: img.bytes, format: img.type, url, w, h, x: 0, y: 0 });
  }

  $("edImageInput").addEventListener("change", async () => {
    const file = $("edImageInput").files[0];
    $("edImageInput").value = "";
    if (!file || !pages.length) return;
    try { addImage(await imageForPdf(file), "image"); } catch (e) { setStatus(e instanceof PdfToolError ? e.message : t("ed.imageError"), "error"); }
  });

  for (const b of $("edToolbar").querySelectorAll("[data-add]")) {
    b.addEventListener("click", async () => {
      const kind = b.dataset.add;
      if (!pages.length) { setStatus(t("ed.noPdf"), "error"); return; }
      if (kind === "signature") {
        const sig = await signatureDialog(ctx);
        if (sig) addImage(sig, "signature");
        else b.focus();
      } else if (kind === "image") $("edImageInput").click();
      else if (kind === "whiteout" || kind === "highlight") addBox(kind);
      else addText(kind);
    });
  }

  /* ---------- properties panel ---------- */
  $("edText").addEventListener("input", () => {
    if (!selected || !isText(selected)) return;
    selected.text = $("edText").value.replace(/\r\n?/g, "\n").replace(/\t/g, "    ") || " ";
    place(selected);
    dirty = true;
  });
  $("edSize").addEventListener("change", () => { if (selected && isText(selected)) { selected.size = Number($("edSize").value); place(selected); dirty = true; } });
  $("edColor").addEventListener("change", () => { if (selected && isText(selected)) { selected.color = $("edColor").value; place(selected); dirty = true; } });
  $("edDelete").addEventListener("click", () => { if (selected) remove(selected); });
  $("edDone").addEventListener("click", () => { const it = selected; select(null); it?.el.focus(); });

  // Keep "Add to page" on the page being looked at, unless the user is choosing one.
  let raf = 0;
  window.addEventListener("scroll", () => {
    if (raf || !pages.length || document.activeElement === $("edPage")) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      let best = 0;
      let bestArea = -1;
      pages.forEach((pg, i) => {
        const r = pg.el.getBoundingClientRect();
        const area = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
        if (area > bestArea) { bestArea = area; best = i; }
      });
      $("edPage").value = String(best);
    });
  }, { passive: true });

  window.addEventListener("beforeunload", (e) => { if (dirty && items.length) { e.preventDefault(); e.returnValue = t("ed.unsaved"); } });

  /* ---------- saving ---------- */
  async function textAsPng(it) {
    // For scripts the built-in PDF font cannot show (Chinese, Cyrillic, ✓ …), the text is saved as a picture.
    const S = 4;
    const lines = String(it.text).split("\n");
    const c = document.createElement("canvas");
    const g = c.getContext("2d");
    g.font = `${it.size * S}px ${FONT}`;
    c.width = Math.max(1, Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width))));
    c.height = Math.max(1, Math.ceil(lines.length * TEXT_LAYOUT.lineHeight * it.size * S));
    g.font = `${it.size * S}px ${FONT}`;
    g.fillStyle = it.color;
    g.textBaseline = "alphabetic";
    lines.forEach((l, i) => g.fillText(l, 0, (TEXT_LAYOUT.baseline + i * TEXT_LAYOUT.lineHeight) * it.size * S));
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    return { type: "image", page: it.page, x: it.x, y: it.y, w: c.width / S, h: c.height / S, bytes: new Uint8Array(await blob.arrayBuffer()), format: "png" };
  }

  async function flatten(L, bytes) {
    const pdfjs = await pdfJs();
    const tk = pdfjs.getDocument({ ...PDFJS_OPTIONS, data: bytes });
    const d = await tk.promise;
    const out = [];
    try {
      for (let i = 1; i <= d.numPages; i++) {
        setStatus(t("ed.flattening", { i, n: d.numPages }), "info");
        const page = await d.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 3000 / Math.max(base.width, base.height)); // about 144 dpi
        const vp = page.getViewport({ scale });
        const c = document.createElement("canvas");
        c.width = Math.ceil(vp.width);
        c.height = Math.ceil(vp.height);
        const g = c.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvas: c, viewport: vp }).promise;
        page.cleanup();
        const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
        out.push({ bytes: new Uint8Array(await blob.arrayBuffer()), format: "jpg", Dw: base.width, Dh: base.height });
      }
    } finally {
      await tk.destroy();
    }
    return pagesFromImages(L, out);
  }

  $("runBtn").addEventListener("click", () => busy(t("ed.saving"), async () => {
    const f = state.files[0];
    if (!f || !pages.length) { setStatus(t("ed.noPdf"), "error"); return; }
    if (!items.length) { setStatus(t("ed.nothing"), "error"); return; }
    const L = await pdfLib();
    const list = [];
    for (const it of items) {
      const base = { page: it.page, x: it.x, y: it.y, w: it.w, h: it.h };
      if (isText(it)) list.push(isWinAnsi(it.text) ? { ...base, type: "text", text: it.text, size: it.size, color: it.color } : await textAsPng(it));
      else if (it.type === "image") list.push({ ...base, type: "image", bytes: it.bytes, format: it.format });
      else list.push({ ...base, type: it.type });
    }
    let out = await applyEdits(L, await readBytes(f.file), list, f.file.name);
    if ($("edFlatten").checked) out = await flatten(L, out.slice());
    const name = outName(f.file.name, TOOL === "sign" ? "signed" : "edited");
    saveFile(out, name);
    dirty = false;
    setStatus(t("ed.saved", { name, size: formatBytes(out.length) }), "ok");
  }));
}

/* ---------- signature dialog: draw, type or upload ---------- */
let sigSetup = null;

function signatureDialog(ctx) {
  const { $ } = ctx;
  const dlg = $("sigDialog");
  if (!sigSetup) sigSetup = initSignature(ctx);
  return new Promise((resolve) => {
    sigSetup.resolve = resolve;
    $("sigError").textContent = "";
    dlg.showModal();
    sigSetup.sizePad();
    sigSetup.showMode();
  });
}

function initSignature(ctx) {
  const { $, readBytes } = ctx;
  const dlg = $("sigDialog");
  const pad = $("sigPad");
  const g = pad.getContext("2d");
  const api = { resolve: null, hasInk: false, upload: null };
  const mode = () => dlg.querySelector('[name="sigMode"]:checked').value;

  api.sizePad = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(pad.clientWidth * dpr);
    const h = Math.round(pad.clientHeight * dpr);
    if (pad.width === w && pad.height === h) return;
    const old = api.hasInk ? g.getImageData(0, 0, pad.width, pad.height) : null;
    pad.width = w;
    pad.height = h;
    if (old) g.putImageData(old, 0, 0);
  };
  api.showMode = () => {
    for (const p of dlg.querySelectorAll("[data-sig-panel]")) p.hidden = p.dataset.sigPanel !== mode();
    if (mode() === "type") drawTyped();
  };
  for (const r of dlg.querySelectorAll('[name="sigMode"]')) r.addEventListener("change", () => { api.showMode(); if (mode() === "draw") api.sizePad(); });

  // Drawing
  let last = null;
  const point = (e) => { const r = pad.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * pad.width, y: ((e.clientY - r.top) / r.height) * pad.height }; };
  pad.addEventListener("pointerdown", (e) => { e.preventDefault(); pad.setPointerCapture(e.pointerId); last = point(e); dot(last); });
  pad.addEventListener("pointermove", (e) => {
    if (!last) return;
    const p = point(e);
    g.strokeStyle = $("sigColor").value;
    g.lineWidth = 2.6 * Math.min(window.devicePixelRatio || 1, 2);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    g.moveTo(last.x, last.y);
    g.lineTo(p.x, p.y);
    g.stroke();
    last = p;
    api.hasInk = true;
  });
  const end = () => { last = null; };
  pad.addEventListener("pointerup", end);
  pad.addEventListener("pointercancel", end);
  function dot(p) {
    g.fillStyle = $("sigColor").value;
    g.beginPath();
    g.arc(p.x, p.y, 1.3 * Math.min(window.devicePixelRatio || 1, 2), 0, Math.PI * 2);
    g.fill();
    api.hasInk = true;
  }
  $("sigClear").addEventListener("click", () => { g.clearRect(0, 0, pad.width, pad.height); api.hasInk = false; });

  // Typing
  const typed = $("sigTypePreview");
  function drawTyped() {
    const tg = typed.getContext("2d");
    const name = $("sigName").value.trim();
    typed.width = 1200;
    typed.height = 300;
    tg.clearRect(0, 0, typed.width, typed.height);
    if (!name) return;
    let size = 150;
    tg.font = `${$("sigFont").value.includes("italic") ? "italic " : ""}${size}px ${$("sigFont").value.replace("italic ", "")}`;
    while (tg.measureText(name).width > typed.width - 40 && size > 30) {
      size -= 6;
      tg.font = `${$("sigFont").value.includes("italic") ? "italic " : ""}${size}px ${$("sigFont").value.replace("italic ", "")}`;
    }
    tg.fillStyle = $("sigColor").value;
    tg.textBaseline = "middle";
    tg.fillText(name, 20, typed.height / 2);
  }
  for (const id of ["sigName", "sigFont", "sigColor"]) $(id).addEventListener("input", () => { if (mode() === "type") drawTyped(); });

  // Upload (a photo or scan of a signature on paper)
  async function drawUpload() {
    const up = $("sigUploadPreview");
    const ug = up.getContext("2d");
    if (!api.upload) { up.width = 1; up.height = 1; return; }
    const b = api.upload;
    const scale = Math.min(1, 1400 / Math.max(b.width, b.height));
    up.width = Math.max(1, Math.round(b.width * scale));
    up.height = Math.max(1, Math.round(b.height * scale));
    ug.drawImage(b, 0, 0, up.width, up.height);
    if ($("sigRemoveBg").checked) {
      const img = ug.getImageData(0, 0, up.width, up.height);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        d[i + 3] = Math.round(d[i + 3] * Math.min(1, Math.max(0, (225 - lum) / 70)));
      }
      ug.putImageData(img, 0, 0);
    }
  }
  $("sigFile").addEventListener("change", async () => {
    const file = $("sigFile").files[0];
    $("sigError").textContent = "";
    if (!file) return;
    try {
      api.upload?.close?.();
      api.upload = await createImageBitmap(new Blob([await readBytes(file)], { type: file.type }), { imageOrientation: "from-image" });
    } catch {
      api.upload = null;
      $("sigError").textContent = t("ed.imageError");
    }
    drawUpload();
  });
  $("sigRemoveBg").addEventListener("change", drawUpload);

  function finish(value) {
    dlg.close();
    const r = api.resolve;
    api.resolve = null;
    r?.(value);
  }
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
  $("sigCancel").addEventListener("click", () => finish(null));
  $("sigUse").addEventListener("click", async () => {
    const m = mode();
    const source = m === "draw" ? (api.hasInk ? pad : null) : m === "type" ? ($("sigName").value.trim() ? typed : null) : (api.upload ? $("sigUploadPreview") : null);
    if (!source) { $("sigError").textContent = t("sig.empty"); return; }
    const out = await trimToPng(source);
    if (!out) { $("sigError").textContent = m === "upload" ? t("sig.uploadEmpty") : t("sig.empty"); return; }
    finish(out);
  });
  return api;
}

/** Crop to the visible ink (plus a small margin) and encode as PNG with transparency. */
async function trimToPng(canvas) {
  const g = canvas.getContext("2d");
  const { width: w, height: h } = canvas;
  const d = g.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 12) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const c = document.createElement("canvas");
  c.width = x1 - x0 + 1;
  c.height = y1 - y0 + 1;
  c.getContext("2d").drawImage(canvas, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "png", width: c.width, height: c.height };
}
