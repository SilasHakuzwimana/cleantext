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
