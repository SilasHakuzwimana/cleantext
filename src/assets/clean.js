/**
 * CleanText core: pure text-cleaning functions with no DOM access.
 * Used by the browser UI (assets/app.js) and by the Node test suite.
 * Nothing in this file sends or stores text anywhere.
 */

/** Default options: every operation off. */
export const DEFAULT_OPTIONS = Object.freeze({
  invisible: false,          // remove zero-width chars, soft hyphens, controls; odd spaces -> normal space
  special: false,            // remove special characters (see specialMode)
  specialMode: "symbols",    // "symbols" | "punctuation" | "custom"
  keepChars: "",             // characters never removed in symbols/punctuation mode
  removeChars: "",           // characters removed in custom mode
  tabs: "keep",              // "keep" | "1" | "2" | "4" | "8" | "remove"
  extraSpaces: false,        // collapse repeated spaces between words
  spaceBeforePunct: false,   // "word ," -> "word,"
  trim: false,               // trim spaces on every line (see trimMode)
  trimMode: "both",          // "both" | "start" (leading only) | "end" (trailing only)
  lineBreaks: false,         // join lines
  lineBreakMode: "paragraphs", // "paragraphs" | "all"
  fixHyphens: false,         // "infor-\nmation" -> "information" while joining
  blankLines: false,         // remove blank lines
  blankLineMode: "all",      // "all" | "collapse"
  duplicates: false,         // remove duplicate lines, keeping the first
  dupIgnoreCase: false,
  dupIgnoreSpaces: true,
  textCase: "none",          // "none" | "upper" | "lower" | "title" | "sentence"
  lineEndings: "keep",       // "keep" | "lf" | "crlf"
});

// Characters that are invisible or never meaningful in copied prose.
// Zero-width joiner/non-joiner (U+200C/U+200D) and bidi marks are deliberately
// NOT included: they change how Persian, Arabic, Indic scripts and emoji render.
const INVISIBLE_RE = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u00AD\u180E\u200B\u2060\uFEFF]/g;
// Unusual spaces that look like a space but are not U+0020. Ideographic space
// (U+3000) is left alone because it is meaningful in Chinese/Japanese text.
const ODD_SPACE_RE = /[\u000B\u000C\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F]/g;
// A run of 2+ space-like characters between two visible characters.
const SPACE_CLASS = "[ \\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F]";
const EXTRA_SPACE_RE = new RegExp(`(\\S)${SPACE_CLASS}{2,}(?=\\S)`, "gu");
const SPACE_BEFORE_PUNCT_RE = new RegExp(`(\\S)${SPACE_CLASS}+(?=[,.;:!?)\\]}](?:\\s|$))`, "gu");
// Full emoji sequences (pictograph + skin tone / variation selector + ZWJ chains),
// flags (regional indicator pairs) and keycaps.
const EMOJI_RE = /(?:\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*)*)|\p{Regional_Indicator}{1,2}|[#*0-9]\uFE0F?\u20E3/gu;
// Symbols (math, currency, arrows, ©, ™ ...) plus common bullet characters, which
// Unicode classifies as punctuation but people consider "special characters".
const SYMBOL_RE = /[\p{S}\u2022\u2023\u2043\u2219\u25E6\uFE0F\u20E3]/gu;
// Anything that is not a letter, combining mark, number, whitespace or ZWJ/ZWNJ.
// Combining marks (\p{M}) are kept so accents and Indic vowel signs survive.
const NON_WORD_RE = /[^\p{L}\p{M}\p{N}\s\u200C\u200D]/gu;
const BLANK_RE = /^\s*$/u;
const HYPHEN_END_RE = /\p{L}[-\u00AD\u2010]$/u;
const LOWER_START_RE = /^\p{Ll}/u;

const MINOR_WORDS = new Set([
  "a", "an", "the", "and", "but", "or", "nor", "for", "so", "yet", "as", "at",
  "by", "in", "of", "off", "on", "per", "to", "up", "via", "vs",
]);

/** Split text into [{t: lineText, e: lineEnding}] keeping the exact line endings. */
export function splitLines(text) {
  const out = [];
  const re = /\r\n|\r|\n/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    out.push({ t: text.slice(last, m.index), e: m[0] });
    last = re.lastIndex;
  }
  out.push({ t: text.slice(last), e: "" });
  return out;
}

export function joinLines(lines) {
  let s = "";
  for (const l of lines) s += l.t + l.e;
  return s;
}

/** The most common line ending in the text, defaulting to "\n". */
export function detectLineEnding(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?<!\r)\n/g) || []).length;
  const cr = (text.match(/\r(?!\n)/g) || []).length;
  if (crlf >= lf && crlf >= cr && crlf > 0) return "\r\n";
  if (cr > lf) return "\r";
  return "\n";
}

/** Keep the lines for which keep(line) is true, without leaving a stray final line ending. */
function filterLines(lines, keep) {
  const lastOriginal = lines[lines.length - 1];
  const kept = lines.filter(keep);
  if (kept.length === 0) return [{ t: "", e: "" }];
  if (kept[kept.length - 1] !== lastOriginal) kept[kept.length - 1] = { ...kept[kept.length - 1], e: "" };
  return kept;
}

const mapText = (lines, fn) => lines.map((l) => ({ t: fn(l.t), e: l.e }));
const isBlank = (s) => BLANK_RE.test(s);

function removeChars(str, re, keep) {
  return str.replace(re, (m) => (keep.has(m) ? m : ""));
}

function joinPair(left, right, fixHyphens) {
  const l = left.replace(/[ \t]+$/, "");
  const r = right.replace(/^[ \t]+/, "");
  if (fixHyphens && HYPHEN_END_RE.test(l) && LOWER_START_RE.test(r)) return { text: l.slice(0, -1) + r, hyphen: true };
  if (!l) return { text: r, hyphen: false };
  if (!r) return { text: l, hyphen: false };
  return { text: `${l} ${r}`, hyphen: false };
}

function joinGroup(group, fixHyphens, report) {
  let text = group[0];
  for (let i = 1; i < group.length; i++) {
    const j = joinPair(text, group[i], fixHyphens);
    text = j.text;
    report.lineBreaksRemoved++;
    if (j.hyphen) report.hyphensFixed++;
  }
  return text;
}

export function toTitleCase(str) {
  return str.split(/(\r\n|\r|\n)/).map((line) => {
    const words = [...line.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu)];
    let out = "";
    let pos = 0;
    words.forEach((m, i) => {
      const before = line.slice(pos, m.index);
      const word = m[0].toLowerCase();
      const startsPhrase = i === 0 || /[:.!?—–]["'”’)\]]*\s*["'“‘(\[]*$/u.test(line.slice(0, m.index));
      const isLast = i === words.length - 1;
      const minor = MINOR_WORDS.has(word) && !startsPhrase && !isLast;
      out += before + (minor ? word : capitalizeFirst(word));
      pos = m.index + m[0].length;
    });
    return out + line.slice(pos);
  }).join("");
}

function capitalizeFirst(word) {
  const first = String.fromCodePoint(word.codePointAt(0));
  return first.toUpperCase() + word.slice(first.length);
}

export function toSentenceCase(str) {
  let s = str.toLowerCase();
  // Capitalize the first letter of the text, of each paragraph (after a blank line)
  // and after sentence-ending punctuation followed by whitespace
  // (except after common abbreviations such as "e.g." and "Dr.").
  s = s.replace(/(^|(?<!(?:^|[^\p{L}])(?:e\.g|i\.e|vs|cf|mr|mrs|ms|dr|prof|st))[.!?]["'”’)\]]*\s+|(?:\r\n|\r(?!\n)|\n)[^\S\r\n]*(?:\r\n|\r(?!\n)|\n)\s*)(["'“‘(\[]*)(\p{Ll})/gu,
    (_, lead, open, letter) => lead + open + letter.toUpperCase());
  // The English pronoun "I" and its contractions, but not "i.e.".
  s = s.replace(/(?<![\p{L}\p{N}\p{M}'’.])i(?=$|['’]\p{L}|[^\p{L}\p{N}\p{M}.]|\.(?!\p{L}))/gu, "I");
  return s;
}

/**
 * Apply the selected operations in a fixed, documented order:
 * 1 invisible chars, 2 special chars, 3 tabs, 4 extra spaces, 5 trim,
 * 6 join line breaks, 7 blank lines, 8 duplicates, 9 case, 10 line endings.
 * Returns { text, report } where report counts what changed.
 */
export function cleanText(input, options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const report = { blankLinesRemoved: 0, duplicatesRemoved: 0, lineBreaksRemoved: 0, hyphensFixed: 0 };
  if (typeof input !== "string" || input === "") return { text: "", report };

  const eol = o.lineEndings === "crlf" ? "\r\n" : o.lineEndings === "lf" ? "\n" : detectLineEnding(input);
  let lines = splitLines(input);

  if (o.invisible) lines = mapText(lines, (t) => t.replace(INVISIBLE_RE, "").replace(ODD_SPACE_RE, " "));

  if (o.special) {
    const keep = new Set(Array.from(o.keepChars || ""));
    if (o.specialMode === "custom") {
      const remove = new Set(Array.from(o.removeChars || "").filter((c) => !/\s/.test(c)));
      if (remove.size) lines = mapText(lines, (t) => Array.from(t).filter((c) => !remove.has(c)).join(""));
    } else {
      lines = mapText(lines, (t) => {
        let s = removeChars(t, EMOJI_RE, keep);
        s = removeChars(s, o.specialMode === "punctuation" ? NON_WORD_RE : SYMBOL_RE, keep);
        return s;
      });
    }
  }

  if (o.tabs !== "keep") {
    const rep = o.tabs === "remove" ? "" : " ".repeat(Number(o.tabs) || 1);
    lines = mapText(lines, (t) => t.replace(/\t/g, rep));
  }

  if (o.extraSpaces) lines = mapText(lines, (t) => t.replace(EXTRA_SPACE_RE, "$1 "));
  if (o.spaceBeforePunct) lines = mapText(lines, (t) => t.replace(SPACE_BEFORE_PUNCT_RE, "$1"));
  if (o.trim) {
    const re = o.trimMode === "start" ? /^\s+/u : o.trimMode === "end" ? /\s+$/u : /^\s+|\s+$/gu;
    lines = mapText(lines, (t) => t.replace(re, ""));
  }

  if (o.lineBreaks) {
    if (o.lineBreakMode === "all") {
      const content = lines.map((l) => l.t).filter((t) => !isBlank(t));
      report.lineBreaksRemoved += lines.length - 1 - Math.max(0, content.length - 1);
      lines = [{ t: content.length ? joinGroup(content, o.fixHyphens, report) : "", e: "" }];
    } else {
      const paragraphs = [];
      let group = [];
      for (const l of lines) {
        if (isBlank(l.t)) {
          if (group.length) paragraphs.push(group);
          group = [];
        } else group.push(l.t);
      }
      if (group.length) paragraphs.push(group);
      lines = [];
      paragraphs.forEach((g, i) => {
        lines.push({ t: joinGroup(g, o.fixHyphens, report), e: i < paragraphs.length - 1 ? eol : "" });
        if (i < paragraphs.length - 1) lines.push({ t: "", e: eol });
      });
      if (!lines.length) lines = [{ t: "", e: "" }];
    }
  }

  if (o.blankLines) {
    const countBlank = (ls) => (ls.length === 1 && ls[0].t === "" ? 0 : ls.filter((l) => isBlank(l.t)).length);
    const before = countBlank(lines);
    if (o.blankLineMode === "collapse") {
      let first = lines.findIndex((l) => !isBlank(l.t));
      if (first === -1) first = lines.length;
      let lastContent = -1;
      for (let i = lines.length - 1; i >= 0; i--) if (!isBlank(lines[i].t)) { lastContent = i; break; }
      const src = lines;
      lines = filterLines(src, (l, i) => i >= first && i <= lastContent && !(isBlank(l.t) && isBlank(src[i - 1].t)))
        .map((l) => (isBlank(l.t) ? { t: "", e: l.e } : l));
    } else {
      lines = filterLines(lines, (l) => !isBlank(l.t));
    }
    report.blankLinesRemoved = before - countBlank(lines);
  }

  if (o.duplicates) {
    const seen = new Set();
    const before = lines.length;
    lines = filterLines(lines, (l) => {
      if (isBlank(l.t)) return true;
      let key = o.dupIgnoreSpaces ? l.t.trim().replace(/\s+/gu, " ") : l.t;
      if (o.dupIgnoreCase) key = key.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    report.duplicatesRemoved = before - lines.length;
  }

  let text = joinLines(lines);

  switch (o.textCase) {
    case "upper": text = text.toUpperCase(); break;
    case "lower": text = text.toLowerCase(); break;
    case "title": text = toTitleCase(text); break;
    case "sentence": text = toSentenceCase(text); break;
    default: break;
  }

  if (o.lineEndings !== "keep") text = text.replace(/\r\n|\r|\n/g, eol);

  return { text, report };
}

let segmenter = null;
try {
  segmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
} catch { segmenter = null; }

const CLUSTER_EXTRA_RE = /\r(?=\n)|[\p{M}\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]|\p{Regional_Indicator}(?=\p{Regional_Indicator})/gu;
const ZWJ_SEQ_RE = /\u200D\p{Extended_Pictographic}/gu;
const SEGMENT_LIMIT = 100000;

/**
 * Count user-perceived characters: an emoji with a skin tone, a letter with a
 * combining accent, and a Windows line break (CRLF) each count as 1.
 * Very long texts use a fast approximation instead of Intl.Segmenter.
 */
export function countChars(text) {
  if (!text) return 0;
  // Fast path: pure ASCII without \r\n has one character per code unit.
  if (!/[^\x00-\x7F]|\r\n/.test(text)) return text.length;
  if (segmenter && text.length <= SEGMENT_LIMIT) {
    let n = 0;
    for (const _ of segmenter.segment(text)) n++;
    return n;
  }
  let codePoints = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0xdc00 || c > 0xdfff) codePoints++; // skip low surrogates
  }
  return codePoints - (text.match(CLUSTER_EXTRA_RE) || []).length - 2 * (text.match(ZWJ_SEQ_RE) || []).length;
}

/** Paragraphs are blocks of non-blank lines separated by one or more blank lines. */
export function countParagraphs(text) {
  if (!text || !/\S/u.test(text)) return 0;
  return text.split(/(?:\r\n|\r(?!\n)|\n)[^\S\r\n]*(?:(?:\r\n|\r(?!\n)|\n)[^\S\r\n]*)+/u).filter((p) => /\S/u.test(p)).length;
}

export function getStats(text) {
  const t = text || "";
  const trimmed = t.trim();
  return {
    words: trimmed ? trimmed.split(/\s+/u).length : 0,
    chars: countChars(t),
    charsNoSpaces: countChars(t.replace(/\s+/gu, "")),
    lines: t === "" ? 0 : (t.match(/\r\n|\r|\n/g) || []).length + 1,
    paragraphs: countParagraphs(t),
  };
}

/**
 * Sentences: runs of text ending in . ! ? (or the end of a paragraph) that
 * contain at least one letter or number. An approximation: abbreviations such
 * as "e.g." are skipped, but other abbreviations may still be counted.
 */
export function countSentences(text) {
  if (!text) return 0;
  const parts = text
    .replace(/\b(e\.g|i\.e|etc|vs|cf|mr|mrs|ms|dr|prof|st)\./giu, "$1")
    .split(/[.!?\u2026]+["'\u201D\u2019)\]]*(?=\s|$)|[\u3002\uFF01\uFF1F]+|(?:\r\n|\r(?!\n)|\n)[^\S\r\n]*(?:\r\n|\r(?!\n)|\n)/u);
  return parts.filter((p) => /[\p{L}\p{N}]/u.test(p)).length;
}

const STOP_WORDS = new Set(("a about above after again against all am an and any are as at be because been before being below between both but by " +
  "can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into " +
  "is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some " +
  "such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where " +
  "which while who whom why will with would you your yours yourself yourselves").split(" "));

/**
 * The most frequent words (case-insensitive), optionally ignoring common
 * English words. Returns [{ word, count }] sorted by count, then alphabetically.
 */
export function topWords(text, limit = 10, ignoreCommon = true) {
  const counts = new Map();
  for (const m of (text || "").toLowerCase().matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'\u2019-]*/gu)) {
    const w = m[0].replace(/['\u2019-]+$/u, "");
    if (ignoreCommon && (STOP_WORDS.has(w) || w.length < 2)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts].map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, limit);
}

/** True if no operation is selected. */
export function hasOperation(options) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  return o.invisible || o.special || o.tabs !== "keep" || o.extraSpaces || o.spaceBeforePunct || o.trim ||
    o.lineBreaks || o.blankLines || o.duplicates || o.textCase !== "none" || o.lineEndings !== "keep";
}
