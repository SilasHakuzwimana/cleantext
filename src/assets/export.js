/**
 * CleanText exporters: build .docx and .pdf files in the browser with no
 * libraries and no network access. Loaded only when the user asks for one.
 */

const enc = new TextEncoder();

/* ===================== Word (.docx) ===================== */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP writer (stored, no compression), enough for an Office document. */
export function zip(files, date = new Date()) {
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return concat([...chunks, ...central, new Uint8Array(end.buffer)]);
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Characters XML 1.0 does not allow (control codes, lone surrogates, U+FFFE/FFFF).
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Build a .docx with one Word paragraph per line. Tabs become Word tabs. */
export function toDocx(text, date) {
  const lines = text.replace(XML_INVALID, "").split(/\r\n|\r|\n/);
  const paras = lines.map((line) => {
    if (!line) return "<w:p/>";
    const runs = line.split("\t").map((part) => (part ? `<w:t xml:space="preserve">${xmlEscape(part)}</w:t>` : "")).join("<w:tab/>");
    return `<w:p><w:r>${runs}</w:r></w:p>`;
  }).join("");
  const files = [
    { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: "word/document.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>` },
  ];
  return zip(files, date);
}

/* ===================== PDF ===================== */

// Windows-1252 (WinAnsiEncoding) bytes 0x80–0x9F; the rest of 0xA0–0xFF equals Latin-1.
const WIN_ANSI_EXTRA = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89,
  "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95,
  "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};
function winAnsi(ch) {
  const c = ch.codePointAt(0);
  if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) return c;
  return WIN_ANSI_EXTRA[ch] ?? -1;
}

/**
 * Characters the built-in PDF font cannot show (e.g. emoji, Cyrillic, Chinese).
 * Returns an array of distinct characters; empty means a direct PDF is possible.
 */
export function pdfUnsupported(text) {
  const bad = new Set();
  for (const ch of text.normalize("NFC")) {
    if (ch === "\n" || ch === "\r" || ch === "\t") continue;
    if (winAnsi(ch) < 0) bad.add(ch);
  }
  return [...bad];
}

const PAGE_W = 595.28; // A4 in points
const PAGE_H = 841.89;
const MARGIN = 56.69; // 2 cm
const FONT_SIZE = 10;
const LEADING = 13;
const CHARS_PER_LINE = Math.floor((PAGE_W - 2 * MARGIN) / (FONT_SIZE * 0.6)); // Courier: every glyph is 0.6 em wide
const LINES_PER_PAGE = Math.floor((PAGE_H - 2 * MARGIN) / LEADING);

/** Wrap one line to the page width, breaking at spaces where possible. */
export function wrapLine(line, width = CHARS_PER_LINE) {
  const chars = Array.from(line);
  if (chars.length <= width) return [line];
  const out = [];
  let start = 0;
  while (chars.length - start > width) {
    let cut = -1;
    for (let i = start + width; i > start; i--) if (chars[i] === " ") { cut = i; break; }
    if (cut === -1) { out.push(chars.slice(start, start + width).join("")); start += width; }
    else { out.push(chars.slice(start, cut).join("")); start = cut + 1; }
  }
  out.push(chars.slice(start).join(""));
  return out;
}

function pdfString(s) {
  let out = "(";
  for (const ch of s) {
    const b = winAnsi(ch);
    if (b < 0) out += "?";
    else if (ch === "(" || ch === ")" || ch === "\\") out += "\\" + ch;
    else if (b < 0x80) out += ch;
    else out += "\\" + b.toString(8).padStart(3, "0");
  }
  return out + ")";
}

/**
 * Build an A4 PDF using the standard Courier font (no font embedding needed).
 * Only characters in Windows-1252 can be shown: check pdfUnsupported() first.
 */
export function toPdf(text, title = "Cleaned text") {
  const lines = text.normalize("NFC").replace(/\t/g, "    ").split(/\r\n|\r|\n/).flatMap((l) => wrapLine(l));
  const pages = [];
  for (let i = 0; i < lines.length; i += LINES_PER_PAGE) pages.push(lines.slice(i, i + LINES_PER_PAGE));
  if (!pages.length) pages.push([""]);

  const objects = []; // index = object number - 1
  const add = (body) => { objects.push(body); return objects.length; };
  const catalog = add(null);
  const pagesObj = add(null);
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  const pageIds = [];
  for (const pageLines of pages) {
    const y0 = (PAGE_H - MARGIN - FONT_SIZE).toFixed(2);
    const body = `BT\n/F1 ${FONT_SIZE} Tf\n${LEADING} TL\n${MARGIN.toFixed(2)} ${y0} Td\n` +
      pageLines.map((l) => `${pdfString(l)} Tj T*`).join("\n") + "\nET";
    const content = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const info = add(`<< /Title ${pdfString(title)} /Producer (CleanText) >>`);

  // Every byte above is ASCII, so string length equals byte length.
  let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(latin1Length(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = latin1Length(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return latin1Bytes(pdf);
}

const latin1Length = (s) => s.length;
function latin1Bytes(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}
