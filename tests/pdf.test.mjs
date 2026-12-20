import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as PDFLib from "../src/vendor/pdf-lib/pdf-lib.esm.min.js";
import { parsePageRanges, mergePdfs, extractPages, splitEvery, organizePdf, imagesToPdf, pageItemsToText, joinPages, outName, loadPdf, PdfToolError,
  pageView, displayToPdf, isWinAnsi, applyEdits, pagesFromImages, TEXT_LAYOUT } from "../src/assets/pdf-core.js";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

// pdf.js 6 closes a document through its loading task.
async function openJs(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0, isEvalSupported: false, useWasm: false });
  const doc = await task.promise;
  doc.close = () => task.destroy();
  return doc;
}

/** A PDF whose page i is (100+i) points wide, so order can be checked from the sizes. */
async function makePdf(n, offset = 0) {
  const d = await PDFLib.PDFDocument.create();
  for (let i = 0; i < n; i++) d.addPage([100 + offset + i, 200]);
  return d.save();
}
const widths = async (bytes) => (await PDFLib.PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getWidth()));

// 1x1 images, generated in code (no binary fixtures).
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("parsePageRanges: single pages, ranges, open ranges, order and errors", () => {
  assert.deepEqual(parsePageRanges("1-3, 5", 10).pages, [0, 1, 2, 4]);
  assert.deepEqual(parsePageRanges("8-", 10).pages, [7, 8, 9]);
  assert.deepEqual(parsePageRanges("-2", 10).pages, [0, 1]);
  assert.deepEqual(parsePageRanges("3, 1", 3).pages, [2, 0]);
  assert.deepEqual(parsePageRanges("2–4", 5).pages, [1, 2, 3], "en dash accepted");
  assert.deepEqual(parsePageRanges(" 1 ; 2 ", 5).pages, [0, 1]);
  for (const bad of ["", "abc", "0", "4-2", "11", "1-11", "1--3"]) assert.ok(parsePageRanges(bad, 10).error, bad);
});

test("merge keeps every page in the given file order", async () => {
  const a = await makePdf(2, 0);
  const b = await makePdf(3, 50);
  assert.deepEqual(await widths(await mergePdfs(PDFLib, [{ bytes: b, name: "b" }, { bytes: a, name: "a" }])), [150, 151, 152, 100, 101]);
});

test("extract pages in the order requested", async () => {
  const src = await makePdf(5);
  assert.deepEqual(await widths(await extractPages(PDFLib, src, [4, 0, 2])), [104, 100, 102]);
});

test("split every N pages, last part may be shorter", async () => {
  const parts = await splitEvery(PDFLib, await makePdf(5), 2);
  assert.deepEqual(parts.map((p) => [p.from, p.to]), [[1, 2], [3, 4], [5, 5]]);
  assert.deepEqual(await widths(parts[1].bytes), [102, 103]);
  assert.equal((await splitEvery(PDFLib, await makePdf(3), 1)).length, 3);
});

test("organize: reorder, rotate (adds to existing rotation) and delete", async () => {
  const d = await PDFLib.PDFDocument.create();
  for (let i = 0; i < 4; i++) d.addPage([100 + i, 200]);
  d.getPage(1).setRotation(PDFLib.degrees(90));
  const out = await PDFLib.PDFDocument.load(await organizePdf(PDFLib, await d.save(), [{ index: 3, rotate: 0 }, { index: 1, rotate: 270 }, { index: 0, rotate: 90 }]));
  assert.deepEqual(out.getPages().map((p) => Math.round(p.getWidth())), [103, 101, 100]);
  assert.deepEqual(out.getPages().map((p) => p.getRotation().angle), [0, 0, 90]);
  await assert.rejects(organizePdf(PDFLib, await d.save(), []), PdfToolError);
});

test("images to PDF: fit, A4 portrait/landscape with margins", async () => {
  const img = { bytes: PNG_1x1, type: "png", width: 400, height: 200 };
  const fit = await PDFLib.PDFDocument.load(await imagesToPdf(PDFLib, [img], { pageSize: "fit" }));
  assert.deepEqual([fit.getPage(0).getWidth(), fit.getPage(0).getHeight()], [400, 200]);
  const auto = await PDFLib.PDFDocument.load(await imagesToPdf(PDFLib, [img, { ...img, width: 100, height: 300 }], { pageSize: "a4" }));
  assert.equal(auto.getPageCount(), 2);
  assert.ok(auto.getPage(0).getWidth() > auto.getPage(0).getHeight(), "wide image → landscape page");
  assert.ok(auto.getPage(1).getWidth() < auto.getPage(1).getHeight(), "tall image → portrait page");
  const letter = await PDFLib.PDFDocument.load(await imagesToPdf(PDFLib, [img], { pageSize: "letter", orientation: "portrait" }));
  assert.deepEqual([letter.getPage(0).getWidth(), letter.getPage(0).getHeight()], [612, 792]);
  await assert.rejects(imagesToPdf(PDFLib, []), PdfToolError);
});

test("clear errors for non-PDF, damaged and password-protected files", async () => {
  await assert.rejects(loadPdf(PDFLib, new TextEncoder().encode("hello world"), "notes.txt"), (e) => e.code === "not-pdf" && /notes\.txt is not a PDF/.test(e.message));
  await assert.rejects(loadPdf(PDFLib, new TextEncoder().encode("%PDF-1.7\ngarbage"), "bad.pdf"), (e) => e.code === "damaged");
  const d = await PDFLib.PDFDocument.create();
  d.addPage();
  const pw = randomBytes(9).toString("hex");
  d.encrypt({ userPassword: pw, ownerPassword: pw });
  await assert.rejects(mergePdfs(PDFLib, [{ bytes: await d.save(), name: "locked.pdf" }]), (e) => e.code === "encrypted" && /locked\.pdf is password-protected/.test(e.message));
});

test("text assembly from pdf.js items and page joining", () => {
  const items = [{ str: "Hello", hasEOL: false }, { str: " world  ", hasEOL: true }, { type: "beginMarkedContent" }, { str: "next", hasEOL: true }, { str: "", hasEOL: true }, { str: "", hasEOL: true }, { str: "end", hasEOL: false }];
  assert.equal(pageItemsToText(items), "Hello world\nnext\n\nend");
  assert.equal(joinPages(["a", "b"]), "a\n\nb");
  assert.equal(joinPages(["a", "", "b"], "marker"), "--- Page 1 ---\na\n\n--- Page 2 ---\n\n\n--- Page 3 ---\nb");
  assert.equal(joinPages(["a", "b"], "none"), "a\nb");
});

test("output file names are safe", () => {
  assert.equal(outName("Report 2026.pdf", "merged"), "Report 2026-merged.pdf");
  assert.equal(outName('a/b:c*?"<>|.pdf', "pages-1-3"), "a_b_c_.pdf".replace(".pdf", "-pages-1-3.pdf"));
  assert.equal(outName("", "", "txt"), "document.txt");
  assert.equal(outName("photo.jpeg", "", "pdf"), "photo.pdf");
});

/** One page per rotation, with an offset crop box, to check every coordinate case. */
async function rotatedPdf() {
  const d = await PDFLib.PDFDocument.create();
  for (const r of [0, 90, 180, 270]) {
    const p = d.addPage([400, 600]);
    p.setCropBox(20, 30, 300, 500);
    p.setRotation(PDFLib.degrees(r));
  }
  return d.save();
}

test("displayToPdf matches pdf.js's own page transform for 0/90/180/270° and offset crop boxes", async () => {
  const bytes = await rotatedPdf();
  const lib = await PDFLib.PDFDocument.load(bytes);
  const js = await openJs(bytes);
  for (let i = 0; i < 4; i++) {
    const v = pageView(lib.getPage(i));
    const vp = (await js.getPage(i + 1)).getViewport({ scale: 1 });
    assert.equal(Math.round(vp.width), v.Dw, `page ${i + 1} width`);
    assert.equal(Math.round(vp.height), v.Dh, `page ${i + 1} height`);
    for (const [dx, dy] of [[0, 0], [10, 25], [v.Dw, v.Dh], [123.5, 77]]) {
      const [ex, ey] = vp.convertToPdfPoint(dx, dy);
      const got = displayToPdf(dx, dy, v);
      assert.ok(Math.abs(got.x - ex) < 1e-6 && Math.abs(got.y - ey) < 1e-6, `rotation ${v.rotate}: (${dx},${dy}) → (${got.x},${got.y}), expected (${ex},${ey})`);
    }
  }
  await js.close();
});

test("applyEdits puts upright text where it was placed, on every rotation", async () => {
  const bytes = await rotatedPdf();
  const items = [0, 1, 2, 3].map((page) => ({ type: "text", page, x: 40, y: 60, size: 20, color: "#000000", text: `Hello ${page}` }));
  const out = await applyEdits(PDFLib, bytes, items, "t.pdf");
  const js = await openJs(out);
  for (let i = 0; i < 4; i++) {
    const page = await js.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    const item = (await page.getTextContent()).items.find((t) => t.str === `Hello ${i}`);
    assert.ok(item, `text on page ${i + 1}`);
    const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
    assert.ok(Math.abs(x - 40) < 0.01 && Math.abs(y - (60 + TEXT_LAYOUT.baseline * 20)) < 0.01, `page ${i + 1}: baseline at (${x},${y})`);
    // upright as displayed: the text direction, after the page rotation, points right
    const [a, b] = item.transform;
    const t = vp.transform; // includes the page rotation
    const dirX = t[0] * a + t[2] * b;
    const dirY = t[1] * a + t[3] * b;
    assert.ok(dirX > 0 && Math.abs(dirY) < 1e-6, `page ${i + 1}: text reads left to right`);
  }
  await js.close();
});

test("applyEdits: multi-line text, images, white-out and highlight; errors for bad input", async () => {
  const bytes = await makePdf(2);
  const out = await applyEdits(PDFLib, bytes, [
    { type: "text", page: 0, x: 5, y: 5, size: 10, color: "#1d4ed8", text: "Line one\nLigne deux – été" },
    { type: "image", page: 1, x: 10, y: 10, w: 40, h: 20, bytes: PNG_1x1, format: "png" },
    { type: "image", page: 0, x: 10, y: 100, w: 40, h: 20, bytes: PNG_1x1, format: "png" },
    { type: "whiteout", page: 0, x: 0, y: 0, w: 50, h: 50 },
    { type: "highlight", page: 1, x: 0, y: 0, w: 50, h: 10 },
  ], "e.pdf");
  const js = await openJs(out);
  const strs = (await (await js.getPage(1)).getTextContent()).items.map((t) => t.str).filter(Boolean);
  assert.deepEqual(strs, ["Line one", "Ligne deux – été"]);
  await js.close();
  assert.equal((await PDFLib.PDFDocument.load(out)).getPageCount(), 2, "page count unchanged");
  await assert.rejects(applyEdits(PDFLib, bytes, [{ type: "text", page: 0, x: 0, y: 0, size: 10, text: "你好" }], "x"), (e) => e.code === "charset");
  await assert.rejects(applyEdits(PDFLib, bytes, [{ type: "whiteout", page: 5, x: 0, y: 0, w: 1, h: 1 }], "x"), (e) => e.code === "page");
});

test("isWinAnsi: Latin text yes, other scripts and symbols no", () => {
  assert.ok(isWinAnsi("Façade – “quoted” € 100\nnext line"));
  for (const s of ["你好", "Привет", "✓", "😀", "\t"]) assert.equal(isWinAnsi(s), false, s);
});

test("pagesFromImages builds one page per picture at the given size", async () => {
  const out = await pagesFromImages(PDFLib, [{ bytes: PNG_1x1, format: "png", Dw: 300, Dh: 500 }, { bytes: PNG_1x1, format: "png", Dw: 500, Dh: 300 }]);
  const d = await PDFLib.PDFDocument.load(out);
  assert.deepEqual(d.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]), [[300, 500], [500, 300]]);
});
