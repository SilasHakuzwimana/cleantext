import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, zip, toDocx, toPdf, pdfUnsupported, wrapLine } from "../src/assets/export.js";

const latin1 = (u8) => Buffer.from(u8).toString("latin1");

test("crc32 matches the standard check value", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("zip has correct signatures and directory", () => {
  const z = zip([{ name: "a.txt", data: "hello" }]);
  const v = new DataView(z.buffer);
  assert.equal(v.getUint32(0, true), 0x04034b50);
  assert.equal(v.getUint32(z.length - 22, true), 0x06054b50);
  assert.equal(v.getUint16(z.length - 22 + 10, true), 1);
});

test("docx contains every line, escapes XML and drops invalid characters", () => {
  const doc = latin1(toDocx("Tom & Jerry <3\n\nTab\there\nbad\u0001char café 👋🏽"));
  assert.ok(doc.startsWith("PK"));
  const xml = Buffer.from(toDocx("Tom & Jerry <3\n\nTab\there\nbad\u0001char café 👋🏽")).toString("utf8");
  assert.match(xml, /Tom &amp; Jerry &lt;3/);
  assert.match(xml, /<w:p\/>/);
  assert.match(xml, /Tab<\/w:t><w:tab\/><w:t xml:space="preserve">here/);
  assert.match(xml, /badchar café 👋🏽/);
  const body = xml.slice(xml.indexOf("<w:body>"), xml.indexOf("</w:body>"));
  assert.ok(!body.includes("\u0001"));
});

test("pdfUnsupported detects characters outside Windows-1252", () => {
  assert.deepEqual(pdfUnsupported("Café “quotes” – €5 ™ naïve\tok\r\n"), []);
  assert.deepEqual(pdfUnsupported("e\u0301"), [], "decomposed accent is normalized first");
  assert.deepEqual(pdfUnsupported("Hi 👋 Привет 日本").sort(), ["👋", "П", "р", "и", "в", "е", "т", "日", "本"].sort());
});

test("wrapLine breaks at spaces and hard-wraps long words", () => {
  assert.deepEqual(wrapLine("aaa bbb ccc", 7), ["aaa bbb", "ccc"]);
  assert.deepEqual(wrapLine("abcdefghij", 4), ["abcd", "efgh", "ij"]);
  assert.deepEqual(wrapLine("short", 80), ["short"]);
});

test("pdf structure: header, xref offsets point at objects, multiple pages", () => {
  const text = Array.from({ length: 130 }, (_, i) => `Line ${i + 1} (paren) back\\slash café €`).join("\n");
  const pdf = latin1(toPdf(text));
  assert.ok(pdf.startsWith("%PDF-1.4"));
  assert.ok(pdf.trimEnd().endsWith("%%EOF"));
  const startxref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.ok(pdf.slice(startxref).startsWith("xref"));
  const offsets = [...pdf.slice(startxref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(pdf.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
  assert.match(pdf, /\/Count 3/); // 130 lines / 59 per page
  assert.match(pdf, /\(Line 1 \\\(paren\\\) back\\\\slash caf\\351 \\200\) Tj/);
});

test("empty text still produces a valid one-page pdf", () => {
  assert.match(latin1(toPdf("")), /\/Count 1/);
});
