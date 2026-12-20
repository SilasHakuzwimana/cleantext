import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as PDFLib from "../src/vendor/pdf-lib/pdf-lib.esm.min.js";
import { parsePageRanges, mergePdfs, extractPages, splitEvery, organizePdf, imagesToPdf, pageItemsToText, joinPages, outName, loadPdf, PdfToolError } from "../src/assets/pdf-core.js";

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
