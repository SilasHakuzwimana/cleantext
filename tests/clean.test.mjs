import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanText, getStats, splitLines, joinLines, detectLineEnding, toTitleCase, toSentenceCase, hasOperation, countChars, countParagraphs, countSentences, topWords } from "../src/assets/clean.js";

const c = (text, opts) => cleanText(text, opts).text;

test("empty and non-string input", () => {
  assert.equal(c("", { extraSpaces: true }), "");
  assert.equal(c(undefined, { extraSpaces: true }), "");
  assert.deepEqual(getStats(""), { words: 0, chars: 0, charsNoSpaces: 0, lines: 0, paragraphs: 0 });
});

test("no options selected leaves text byte-for-byte identical", () => {
  const s = "  Mixed\r\nendings\n\n\ttabs  and   spaces \r café 🎉 ";
  assert.equal(c(s, {}), s);
  assert.equal(hasOperation({}), false);
  assert.equal(hasOperation({ trim: true }), true);
});

test("splitLines/joinLines round-trip preserves every line ending", () => {
  const s = "a\r\nb\nc\rd\n";
  assert.equal(joinLines(splitLines(s)), s);
  assert.equal(detectLineEnding("a\r\nb\r\nc\nd"), "\r\n");
  assert.equal(detectLineEnding("a\nb"), "\n");
  assert.equal(detectLineEnding("abc"), "\n");
});

test("extra spaces: collapses runs between words, keeps indentation and tabs", () => {
  assert.equal(c("This    text  has   extra spaces.", { extraSpaces: true }), "This text has extra spaces.");
  assert.equal(c("    indented  line", { extraSpaces: true }), "    indented line");
  assert.equal(c("a\tb", { extraSpaces: true }), "a\tb");
  assert.equal(c("a \u00A0 b", { extraSpaces: true }), "a b");
  assert.equal(c("line one  \nline  two", { extraSpaces: true }), "line one  \nline two");
});

test("space before punctuation", () => {
  assert.equal(c("Hello , world . Fine !", { spaceBeforePunct: true }), "Hello, world. Fine!");
  assert.equal(c("see .gitignore", { spaceBeforePunct: true }), "see .gitignore", "only removes the space when the punctuation ends a word");
});

test("trim leading and trailing spaces on every line", () => {
  assert.equal(c("  a  \n\t b \t\n   ", { trim: true }), "a\nb\n");
  assert.equal(c("\u00A0nbsp\u00A0", { trim: true }), "nbsp");
});

test("tabs: keep, replace, remove", () => {
  assert.equal(c("a\tb", { tabs: "keep" }), "a\tb");
  assert.equal(c("a\tb", { tabs: "4" }), "a    b");
  assert.equal(c("a\t\tb", { tabs: "1" }), "a  b");
  assert.equal(c("a\tb", { tabs: "remove" }), "ab");
  assert.equal(c("a\t\tb", { tabs: "1", extraSpaces: true }), "a b");
});

test("blank lines: remove all", () => {
  const r = cleanText("a\n\n  \nb\n\t\nc\n", { blankLines: true });
  assert.equal(r.text, "a\nb\nc");
  assert.equal(r.report.blankLinesRemoved, 4);
  assert.equal(c("\n\n\n", { blankLines: true }), "");
});

test("blank lines: collapse to one", () => {
  assert.equal(c("\n\nPara 1\n\n\n\nPara 2\nline\n\n", { blankLines: true, blankLineMode: "collapse" }), "Para 1\n\nPara 2\nline");
  assert.equal(c("a\r\n\r\n\r\nb", { blankLines: true, blankLineMode: "collapse" }), "a\r\n\r\nb");
});

test("duplicate lines: keeps first occurrence and order", () => {
  const r = cleanText("apple\nbanana\napple\ncherry\nbanana", { duplicates: true });
  assert.equal(r.text, "apple\nbanana\ncherry");
  assert.equal(r.report.duplicatesRemoved, 2);
});

test("duplicate lines: case and whitespace options, blank lines untouched", () => {
  assert.equal(c("Apple\napple\nAPPLE", { duplicates: true }), "Apple\napple\nAPPLE");
  assert.equal(c("Apple\napple\nAPPLE", { duplicates: true, dupIgnoreCase: true }), "Apple");
  assert.equal(c("a b\n  a   b  ", { duplicates: true }), "a b");
  assert.equal(c("a b\n  a   b  ", { duplicates: true, dupIgnoreSpaces: false }), "a b\n  a   b  ");
  assert.equal(c("p1\n\np2\n\np1", { duplicates: true }), "p1\n\np2\n");
  assert.equal(c("Ünïcödé\nünïcödé", { duplicates: true, dupIgnoreCase: true }), "Ünïcödé");
});

test("line breaks: keep paragraphs", () => {
  const s = "This is a line\nthat was wrapped\nby a PDF.\n\nSecond paragraph\nhere.";
  const r = cleanText(s, { lineBreaks: true });
  assert.equal(r.text, "This is a line that was wrapped by a PDF.\n\nSecond paragraph here.");
  assert.equal(r.report.lineBreaksRemoved, 3);
  assert.equal(c("a  \n  b\r\n\r\n\r\nc", { lineBreaks: true }), "a b\r\n\r\nc");
});

test("line breaks: everything on one line", () => {
  assert.equal(c("one\ntwo\n\nthree\r\nfour\rfive\n", { lineBreaks: true, lineBreakMode: "all" }), "one two three four five");
});

test("line breaks: hyphen repair only when enabled and next line starts lowercase", () => {
  const s = "the infor-\nmation is well-\nKnown";
  assert.equal(c(s, { lineBreaks: true }), "the infor- mation is well- Known");
  const r = cleanText(s, { lineBreaks: true, fixHyphens: true });
  assert.equal(r.text, "the information is well- Known");
  assert.equal(r.report.hyphensFixed, 1);
  assert.equal(c("x 2-\n3", { lineBreaks: true, fixHyphens: true }), "x 2- 3", "digits are not de-hyphenated");
});

test("invisible characters: removed, odd spaces normalized, ZWJ/ZWNJ kept", () => {
  assert.equal(c("zero\u200Bwidth\uFEFF soft\u00ADhyphen", { invisible: true }), "zerowidth softhyphen");
  assert.equal(c("non\u00A0breaking\u2009thin", { invisible: true }), "non breaking thin");
  assert.equal(c("می\u200Cخواهم", { invisible: true }), "می\u200Cخواهم");
  assert.equal(c("👨\u200D👩\u200D👧", { invisible: true }), "👨\u200D👩\u200D👧");
  assert.equal(c("日本\u3000語", { invisible: true }), "日本\u3000語");
  assert.equal(c("page\fbreak", { invisible: true }), "page break");
});

test("special characters: symbols mode keeps punctuation, accents and scripts", () => {
  const s = "Café © 2024 — “quoted”, naïve™ → résumé! 价格 $5 • item ★";
  assert.equal(c(s, { special: true, specialMode: "symbols" }), "Café  2024 — “quoted”, naïve  résumé! 价格 5  item ");
  assert.equal(c(s, { special: true, specialMode: "symbols", extraSpaces: true, trim: true }), "Café 2024 — “quoted”, naïve résumé! 价格 5 item");
});

test("special characters: emoji sequences removed whole", () => {
  assert.equal(c("Hi 👋🏽 family 👨‍👩‍👧 flag 🇷🇼 key 1️⃣ ok ❤️", { special: true }), "Hi  family  flag  key  ok ");
});

test("special characters: punctuation mode keeps letters, marks, numbers", () => {
  assert.equal(c("Hello, world! It's 9:30 a.m. — ok?", { special: true, specialMode: "punctuation" }), "Hello world Its 930 am  ok");
  // decomposed accent (e + combining acute) and Hindi vowel signs must survive
  assert.equal(c("Cafe\u0301! नमस्ते।", { special: true, specialMode: "punctuation" }), "Cafe\u0301 नमस्ते");
  assert.equal(c("Привет, мир! Ελληνικά; עברית.", { special: true, specialMode: "punctuation" }), "Привет мир Ελληνικά עברית");
  assert.equal(c("It's a-ok.", { special: true, specialMode: "punctuation", keepChars: "'-" }), "It's a-ok");
});

test("special characters: custom list", () => {
  assert.equal(c("**bold** _x_ #tag", { special: true, specialMode: "custom", removeChars: "*_#" }), "bold x tag");
  assert.equal(c("a, b", { special: true, specialMode: "custom", removeChars: " " }), "a, b", "whitespace in the list is ignored");
  assert.equal(c("a🎉b", { special: true, specialMode: "custom", removeChars: "🎉" }), "ab");
});

test("case: upper and lower handle Unicode", () => {
  assert.equal(c("Straße café ÉCOLE ñ", { textCase: "upper" }), "STRASSE CAFÉ ÉCOLE Ñ");
  assert.equal(c("ÉCOLE ΣΟΦΙΑ Ünïcödé", { textCase: "lower" }), "école σοφια ünïcödé");
});

test("case: title case", () => {
  assert.equal(toTitleCase("the lord of the rings"), "The Lord of the Rings");
  assert.equal(toTitleCase("a tale OF two cities: the end"), "A Tale of Two Cities: The End");
  assert.equal(toTitleCase("don't stop believin'"), "Don't Stop Believin'");
  assert.equal(toTitleCase("élan vital and well-known ñandú"), "Élan Vital and Well-Known Ñandú");
  assert.equal(toTitleCase("first line\nsecond of"), "First Line\nSecond Of");
});

test("case: sentence case", () => {
  assert.equal(toSentenceCase("HELLO WORLD. THIS IS A TEST! is it? yes"), "Hello world. This is a test! Is it? Yes");
  assert.equal(toSentenceCase("i think i'm right, i.e. correct."), "I think I'm right, i.e. correct.");
  assert.equal(toSentenceCase("first para\n\nsecond para"), "First para\n\nSecond para");
  assert.equal(toSentenceCase("wrapped line\ncontinues here."), "Wrapped line\ncontinues here.");
  assert.equal(toSentenceCase("ÉTÉ CHAUD. «OUI»"), "Été chaud. «oui»");
  assert.equal(toSentenceCase("ask dr. smith, e.g. today. ok"), "Ask dr. smith, e.g. today. Ok");
  assert.equal(toSentenceCase("he said \"STOP.\" then left"), "He said \"stop.\" Then left");
});

test("line endings: normalize to LF or CRLF", () => {
  assert.equal(c("a\r\nb\rc\nd", { lineEndings: "lf" }), "a\nb\nc\nd");
  assert.equal(c("a\r\nb\rc\nd", { lineEndings: "crlf" }), "a\r\nb\r\nc\r\nd");
  assert.equal(c("a\r\n\r\nb", { blankLines: true }), "a\r\nb", "Windows endings preserved when not normalizing");
});

test("Windows and Unix input give the same result apart from endings", () => {
  const unix = "  One  two \n\n\nOne  two\nthree\n";
  const win = unix.replace(/\n/g, "\r\n");
  const opts = { extraSpaces: true, trim: true, blankLines: true, duplicates: true };
  assert.equal(c(win, opts), c(unix, opts).replace(/\n/g, "\r\n"));
  assert.equal(c(unix, opts), "One two\nthree");
});

test("combined operations on multi-paragraph text", () => {
  const s = "  The   QUICK brown fox.  \n\n\n\njumps over\tthe lazy dog.\n\nThe   QUICK brown fox.";
  const r = cleanText(s, { extraSpaces: true, trim: true, tabs: "1", blankLines: true, blankLineMode: "collapse", duplicates: true, textCase: "sentence" });
  assert.equal(r.text, "The quick brown fox.\n\nJumps over the lazy dog.\n");
});

test("emoji, punctuation and accents survive whitespace operations", () => {
  const s = "¡Hola!   ¿Qué tal?  👋🏽  Ça va…  “Oui” — 日本語 テキスト";
  assert.equal(c(s, { extraSpaces: true, trim: true, blankLines: true, duplicates: true, invisible: true }), "¡Hola! ¿Qué tal? 👋🏽 Ça va… “Oui” — 日本語 テキスト");
});

test("stats: words, characters with and without spaces, lines", () => {
  assert.deepEqual(getStats("Hello world\nsecond line"), { words: 4, chars: 23, charsNoSpaces: 20, lines: 2, paragraphs: 1 });
  assert.deepEqual(getStats("a\r\nb"), { words: 2, chars: 3, charsNoSpaces: 2, lines: 2, paragraphs: 1 });
  assert.equal(countChars("👋🏽é"), 2);
  assert.equal(countChars("e\u0301"), 1);
  assert.equal(getStats("   ").words, 0);
  assert.equal(getStats("\n").lines, 2);
  // the fast approximation used for very long text agrees with Intl.Segmenter on common text
  const sample = "Café 👋🏽 e\u0301 🇷🇼 👨‍👩‍👧 1️⃣ ok\r\nnext ";
  assert.equal(countChars(sample.repeat(20000)), countChars(sample) * 20000);
});

test("very long text is processed quickly and correctly", () => {
  const line = "Lorem   ipsum dolor sit amet,  café 👍🏽\t\n\n";
  const big = line.repeat(50000); // ~2.1 MB, 100k lines
  const t0 = performance.now();
  const r = cleanText(big, { invisible: true, extraSpaces: true, trim: true, tabs: "1", blankLines: true, duplicates: true, textCase: "title" });
  const t1 = performance.now();
  assert.equal(r.text, "Lorem Ipsum Dolor Sit Amet, Café 👍🏽");
  assert.equal(r.report.duplicatesRemoved, 49999);
  const s0 = performance.now();
  const st = getStats(big);
  const s1 = performance.now();
  assert.equal(st.lines, 100001);
  console.log(`  clean: ${(t1 - t0).toFixed(0)} ms, stats: ${(s1 - s0).toFixed(0)} ms for ${big.length} chars`);
  assert.ok(t1 - t0 < 3000);
});

test("trim modes: leading only, trailing only, both", () => {
  const s = "  \tindented  \n   both   ";
  assert.equal(c(s, { trim: true }), "indented\nboth");
  assert.equal(c(s, { trim: true, trimMode: "both" }), "indented\nboth");
  assert.equal(c(s, { trim: true, trimMode: "start" }), "indented  \nboth   ");
  assert.equal(c(s, { trim: true, trimMode: "end" }), "  \tindented\n   both");
  assert.equal(c("a  \r\n  b  \r\n", { trim: true, trimMode: "end" }), "a\r\n  b\r\n", "CRLF kept");
});

test("paragraph count: blocks separated by blank lines, any line ending", () => {
  assert.equal(countParagraphs(""), 0);
  assert.equal(countParagraphs("  \n\t\n"), 0);
  assert.equal(countParagraphs("one line"), 1);
  assert.equal(countParagraphs("a\nb\n\nc"), 2);
  assert.equal(countParagraphs("a\r\n\r\n\r\nb\r\n  \r\nc\n"), 3);
  assert.equal(countParagraphs("\n\na\n\n"), 1);
});

test("sentence count: punctuation, paragraphs, abbreviations, decimals", () => {
  assert.equal(countSentences(""), 0);
  assert.equal(countSentences("Hello. How are you? Fine!"), 3);
  assert.equal(countSentences("No final stop"), 1);
  assert.equal(countSentences("Title without stop\n\nBody text here."), 2);
  assert.equal(countSentences("See e.g. the docs. Dr. Who agrees."), 2);
  assert.equal(countSentences("Version 3.5 costs $2.50 today."), 1);
  assert.equal(countSentences("Wait... what?! Really…"), 3);
  assert.equal(countSentences("你好。谢谢！"), 2);
  assert.equal(countSentences("... !!! ???"), 0);
});

test("top words: case-insensitive, ignores common words, Unicode-aware", () => {
  assert.deepEqual(topWords("The cat and the CAT. Café café café!", 5), [{ word: "café", count: 3 }, { word: "cat", count: 2 }]);
  assert.deepEqual(topWords("the the the a", 5, false), [{ word: "the", count: 3 }, { word: "a", count: 1 }]);
  assert.deepEqual(topWords("", 5), []);
  assert.equal(topWords("w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12", 10).length, 10);
});

test("CRLF line breaks are not mistaken for paragraph breaks (sentence case, paragraphs, sentences)", () => {
  assert.equal(toSentenceCase("hello there\r\nworld again"), toSentenceCase("hello there\nworld again").replace("\n", "\r\n"));
  assert.equal(toSentenceCase("one\r\n\r\ntwo"), "One\r\n\r\nTwo");
  assert.equal(countParagraphs("a\r\nb\r\nc"), 1);
  assert.equal(countSentences("line one\r\nline two"), 1);
});
