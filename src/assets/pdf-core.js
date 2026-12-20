/**
 * CleanText PDF core: pure functions for the PDF tools. They take the pdf-lib
 * module as an argument, so the same code runs in the browser and in the Node
 * unit tests. No DOM access, no network: files are processed on the device.
 */

export class PdfToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PdfToolError";
    this.code = code;
  }
}

/**
 * Parse a page selection such as "1-3, 5, 8-" (1-based, "8-" = to the end)
 * into 0-based page indices, in the order written. Duplicates are kept,
 * because "1, 1" is a legitimate request for two copies.
 * Returns { pages } or { error }.
 */
export function parsePageRanges(input, pageCount) {
  const text = String(input || "").trim();
  if (!text) return { error: "Enter the pages you want, for example 1-3, 5." };
  const pages = [];
  for (const raw of text.split(/[,;]+/)) {
    const part = raw.trim().replace(/[\u2013\u2014]/g, "-");
    if (!part) continue;
    const m = part.match(/^(\d+)?\s*(-)?\s*(\d+)?$/);
    if (!m || (!m[1] && !m[3])) return { error: `“${raw.trim()}” is not a page or range. Use numbers like 2 or 4-7.` };
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : pageCount) : from;
    if (from < 1 || to < 1) return { error: "Page numbers start at 1." };
    if (from > pageCount || to > pageCount) return { error: `This PDF has ${pageCount} page${pageCount === 1 ? "" : "s"}; “${raw.trim()}” is outside it.` };
    if (from > to) return { error: `“${raw.trim()}” goes backwards. Write the smaller number first.` };
    for (let p = from; p <= to; p++) pages.push(p - 1);
  }
  if (!pages.length) return { error: "Enter the pages you want, for example 1-3, 5." };
  return { pages };
}

/** Open a PDF with pdf-lib, turning library errors into clear messages. */
export async function loadPdf(PDFLib, bytes, name = "This file") {
  if (!bytes || bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") {
    // Some PDFs have a few junk bytes before the header; look in the first 1 KB.
    const head = new TextDecoder("latin1").decode(bytes ? bytes.subarray(0, 1024) : new Uint8Array());
    if (!head.includes("%PDF-")) throw new PdfToolError("not-pdf", `${name} is not a PDF file.`);
  }
  let doc;
  try {
    doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (e && (e.name === "EncryptedPDFError" || /encrypt/i.test(String(e.message)))) {
      throw new PdfToolError("encrypted", `${name} is password-protected or encrypted. Remove the protection first, then try again.`);
    }
    throw new PdfToolError("damaged", `${name} could not be read. It may be damaged or use features this tool does not support.`);
  }
  // pdf-lib is lenient: a broken file can "load" with no pages at all.
  let count = 0;
  try { count = doc.getPageCount(); } catch { count = 0; }
  if (count === 0) throw new PdfToolError("damaged", `${name} could not be read: no pages were found. It may be damaged.`);
  return doc;
}

function stamp(doc, PDFLib) {
  doc.setProducer("CleanText (in-browser)");
  doc.setModificationDate(new Date());
  return doc;
}

/** Merge several PDFs (in the given order) into one. */
export async function mergePdfs(PDFLib, files) {
  if (!files.length) throw new PdfToolError("empty", "Add at least one PDF.");
  const out = await PDFLib.PDFDocument.create();
  for (const f of files) {
    const src = await loadPdf(PDFLib, f.bytes, f.name);
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  return stamp(out, PDFLib).save();
}

/** New PDF containing the given 0-based pages of the source, in that order. */
export async function extractPages(PDFLib, bytes, indices, name) {
  const src = await loadPdf(PDFLib, bytes, name);
  const out = await PDFLib.PDFDocument.create();
  const pages = await out.copyPages(src, indices);
  for (const p of pages) out.addPage(p);
  return stamp(out, PDFLib).save();
}

/** Split into consecutive parts of `size` pages. Returns [{ from, to, bytes }] (1-based page numbers). */
export async function splitEvery(PDFLib, bytes, size = 1, name) {
  const src = await loadPdf(PDFLib, bytes, name);
  const count = src.getPageCount();
  const n = Math.max(1, Math.floor(Number(size) || 1));
  const parts = [];
  for (let start = 0; start < count; start += n) {
    const idx = [];
    for (let i = start; i < Math.min(start + n, count); i++) idx.push(i);
    const out = await PDFLib.PDFDocument.create();
    for (const p of await out.copyPages(src, idx)) out.addPage(p);
    parts.push({ from: start + 1, to: start + idx.length, bytes: await stamp(out, PDFLib).save() });
  }
  return parts;
}

/**
 * Reorder, rotate and delete pages. `plan` lists the pages to keep, in the new
 * order: [{ index: 0-based source page, rotate: 0|90|180|270 extra clockwise }].
 */
export async function organizePdf(PDFLib, bytes, plan, name) {
  if (!plan.length) throw new PdfToolError("empty", "At least one page must remain.");
  const src = await loadPdf(PDFLib, bytes, name);
  const out = await PDFLib.PDFDocument.create();
  const copied = await out.copyPages(src, plan.map((p) => p.index));
  copied.forEach((page, i) => {
    const extra = ((Number(plan[i].rotate) || 0) % 360 + 360) % 360;
    if (extra) page.setRotation(PDFLib.degrees((page.getRotation().angle + extra) % 360));
    out.addPage(page);
  });
  return stamp(out, PDFLib).save();
}

const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };

/**
 * Build a PDF from images. Each image: { bytes, type: "jpg" | "png", width, height }
 * (pixel size). Options: pageSize "fit" | "a4" | "letter", margin in points,
 * orientation "auto" | "portrait" | "landscape".
 */
export async function imagesToPdf(PDFLib, images, { pageSize = "a4", margin = 28, orientation = "auto" } = {}) {
  if (!images.length) throw new PdfToolError("empty", "Add at least one image.");
  const doc = await PDFLib.PDFDocument.create();
  for (const img of images) {
    const embedded = img.type === "png" ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
    const iw = img.width || embedded.width;
    const ih = img.height || embedded.height;
    if (pageSize === "fit") {
      // One image pixel = one point (1/72 inch), so the page has the image's proportions.
      const page = doc.addPage([iw, ih]);
      page.drawImage(embedded, { x: 0, y: 0, width: iw, height: ih });
      continue;
    }
    let [pw, ph] = PAGE_SIZES[pageSize] || PAGE_SIZES.a4;
    const landscape = orientation === "landscape" || (orientation === "auto" && iw > ih);
    if (landscape) [pw, ph] = [ph, pw];
    const m = Math.max(0, Math.min(Number(margin) || 0, Math.min(pw, ph) / 4));
    const scale = Math.min((pw - 2 * m) / iw, (ph - 2 * m) / ih, Infinity);
    const w = iw * scale;
    const h = ih * scale;
    const page = doc.addPage([pw, ph]);
    page.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  return stamp(doc, PDFLib).save();
}

/* ---------- Sign & edit: add text, images and boxes on top of pages ---------- */

/**
 * How a page is shown: crop box (W×H at x0,y0 in PDF units) and clockwise
 * rotation. Dw×Dh is the size as displayed (width and height swap at 90°/270°).
 */
export function pageView(page) {
  const cb = page.getCropBox();
  const rotate = (((page.getRotation().angle || 0) % 360) + 360) % 360;
  const side = rotate === 90 || rotate === 270;
  return { W: cb.width, H: cb.height, x0: cb.x, y0: cb.y, rotate, Dw: side ? cb.height : cb.width, Dh: side ? cb.width : cb.height };
}

/**
 * Convert a point on the displayed page (dx, dy in points, origin top-left, as
 * the user sees it) into PDF user space (origin bottom-left, unrotated).
 */
export function displayToPdf(dx, dy, v) {
  let x, y;
  switch (v.rotate) {
    case 90: x = dy; y = dx; break;
    case 180: x = v.W - dx; y = dy; break;
    case 270: x = v.W - dy; y = v.H - dx; break;
    default: x = dx; y = v.H - dy;
  }
  return { x: x + v.x0, y: y + v.y0 };
}

// Characters the built-in PDF font (Helvetica, WinAnsi encoding) can show.
const WIN_ANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
/** True when text can be written as real (selectable) PDF text with the standard font. */
export function isWinAnsi(text) {
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (ch === "\n" || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRA.includes(ch)) continue;
    return false;
  }
  return true;
}

/** Text layout shared by the on-screen preview and the saved PDF. */
export const TEXT_LAYOUT = { lineHeight: 1.2, baseline: 0.9465 };

export function hexToRgb(PDFLib, hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  const n = m ? parseInt(m[1], 16) : 0;
  return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * Draw additions onto pages. Each item has `page` (0-based) and a box in
 * displayed-page points (x, y from the top-left; w, h):
 *   { type: "text", text, size, color }      real PDF text (must pass isWinAnsi)
 *   { type: "image", bytes, format: "png"|"jpg" }
 *   { type: "whiteout" } | { type: "highlight" }
 * Everything is drawn upright as displayed, also on rotated pages.
 */
export async function applyEdits(PDFLib, bytes, items, name) {
  const doc = await loadPdf(PDFLib, bytes, name);
  const count = doc.getPageCount();
  let font = null;
  const images = new Map();
  for (const it of items) {
    if (!(it.page >= 0 && it.page < count)) throw new PdfToolError("page", `Page ${it.page + 1} does not exist in this PDF.`);
    const page = doc.getPage(it.page);
    const v = pageView(page);
    const rotate = PDFLib.degrees(v.rotate);
    if (it.type === "text") {
      if (!isWinAnsi(it.text)) throw new PdfToolError("charset", "This text contains characters the standard PDF font cannot show.");
      font ||= await doc.embedFont(PDFLib.StandardFonts.Helvetica);
      const color = hexToRgb(PDFLib, it.color);
      String(it.text).split("\n").forEach((line, i) => {
        if (!line) return;
        const p = displayToPdf(it.x, it.y + (TEXT_LAYOUT.baseline + i * TEXT_LAYOUT.lineHeight) * it.size, v);
        page.drawText(line, { x: p.x, y: p.y, size: it.size, font, color, rotate });
      });
    } else if (it.type === "image") {
      let img = images.get(it.bytes);
      if (!img) {
        img = it.format === "png" ? await doc.embedPng(it.bytes) : await doc.embedJpg(it.bytes);
        images.set(it.bytes, img);
      }
      const p = displayToPdf(it.x, it.y + it.h, v); // the image's lower-left corner as displayed
      page.drawImage(img, { x: p.x, y: p.y, width: it.w, height: it.h, rotate });
    } else if (it.type === "whiteout" || it.type === "highlight") {
      const a = displayToPdf(it.x, it.y, v);
      const b = displayToPdf(it.x + it.w, it.y + it.h, v);
      const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
      if (it.type === "whiteout") page.drawRectangle({ ...box, color: PDFLib.rgb(1, 1, 1) });
      else page.drawRectangle({ ...box, color: PDFLib.rgb(1, 0.91, 0.2), opacity: 0.45, blendMode: PDFLib.BlendMode.Multiply });
    } else {
      throw new PdfToolError("item", `Unknown item type "${it.type}".`);
    }
  }
  return stamp(doc, PDFLib).save();
}

/**
 * Rebuild a PDF from pictures of its pages ("flatten"): [{ bytes, format, Dw, Dh }].
 * Nothing hidden under white-out survives, but text can no longer be selected.
 */
export async function pagesFromImages(PDFLib, pages) {
  const doc = await PDFLib.PDFDocument.create();
  for (const p of pages) {
    const img = p.format === "png" ? await doc.embedPng(p.bytes) : await doc.embedJpg(p.bytes);
    doc.addPage([p.Dw, p.Dh]).drawImage(img, { x: 0, y: 0, width: p.Dw, height: p.Dh });
  }
  return stamp(doc, PDFLib).save();
}

/**
 * Turn pdf.js text items of one page into plain text. pdf.js marks the end of a
 * visual line with hasEOL; items on the same line are joined as they are.
 */
export function pageItemsToText(items) {
  let s = "";
  for (const it of items) {
    if (typeof it.str !== "string") continue; // marked-content markers
    s += it.str;
    if (it.hasEOL) s += "\n";
  }
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Join extracted pages. separator: "blank" | "marker" | "none". */
export function joinPages(pages, separator = "blank") {
  if (separator === "marker") return pages.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join("\n\n");
  if (separator === "none") return pages.filter(Boolean).join("\n");
  return pages.filter(Boolean).join("\n\n");
}

/** File name helpers: "Report.pdf" -> "Report-merged.pdf" etc. */
export function outName(original, suffix, ext = "pdf") {
  const base = String(original || "document").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "_").slice(0, 80) || "document";
  return `${base}${suffix ? `-${suffix}` : ""}.${ext}`;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
