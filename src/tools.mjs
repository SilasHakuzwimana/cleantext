/**
 * Tool registry: the single place to add a new tool.
 *
 * - TOOLS      drives the header navigation, the footer and the "Related tools" cards.
 * - PRESETS    the options pre-selected by a text-cleaner page ("preset" in its front matter).
 * - SAMPLES    the text loaded by "Try an example" on that page.
 *
 * To add a tool page: add an entry to TOOLS, add a preset + sample if it uses the
 * text cleaner ({{TOOL}}), then create src/pages/<name>.html. See README.md.
 */

export const TOOLS = [
  { path: "/", name: "Text cleaner", short: "All tools", desc: "Every cleaning option in one place.", nav: false },
  { path: "/remove-extra-spaces/", name: "Remove extra spaces", short: "Extra spaces", desc: "Collapse repeated spaces and trim lines." },
  { path: "/remove-line-breaks/", name: "Remove line breaks", short: "Line breaks", desc: "Join wrapped lines, keep paragraphs." },
  { path: "/remove-duplicate-lines/", name: "Remove duplicate lines", short: "Duplicates", desc: "Keep the first copy of every line." },
  { path: "/remove-special-characters/", name: "Remove special characters", short: "Special characters", desc: "Strip symbols, emoji or punctuation." },
  { path: "/clean-pdf-text/", name: "Clean PDF text", short: "PDF text", desc: "Fix text copied out of PDF files." },
  { path: "/word-counter/", name: "Word counter", short: "Word counter", desc: "Count words, sentences and reading time." },
  { path: "/uppercase-converter/", name: "Uppercase converter", short: "Case converter", desc: "UPPERCASE, lowercase, Title or Sentence case." },
];

export const PRESETS = {
  home: { first: "spaces", opts: { invisible: true, extraSpaces: true, trim: true, blankLines: true, blankLineMode: "collapse" } },
  spaces: { first: "spaces", opts: { invisible: true, extraSpaces: true, trim: true } },
  linebreaks: { first: "lines", opts: { trim: true, extraSpaces: true, lineBreaks: true, lineBreakMode: "paragraphs" } },
  duplicates: { first: "lines", opts: { duplicates: true, dupIgnoreSpaces: true } },
  special: { first: "chars", opts: { special: true, specialMode: "symbols", extraSpaces: true, trim: true } },
  pdf: { first: "lines", opts: { invisible: true, extraSpaces: true, trim: true, lineBreaks: true, lineBreakMode: "paragraphs", fixHyphens: true } },
  upper: { first: "case", opts: { textCase: "upper" } },
};

export const SAMPLES = {
  home: "  Welcome   to CleanText!   \n\n\n\nThis text was   copied from a web page,\u00A0an email\u200B and a PDF.  \n\t\nIt has   extra spaces, empty lines and invisible characters.\n\n\n\nClick “Clean text” to tidy it up.   ",
  spaces: "This    sentence   has    far too many spaces.\n   Lines can also start and end with spaces.      \nCopied text often hides\u00A0non-breaking\u00A0spaces too.",
  linebreaks: "When you copy text from a PDF or an email,\nevery visual line often ends with a hard\nline break, even in the middle of a sentence.\n\nA blank line marks a new paragraph, and\nCleanText keeps those breaks by default.",
  duplicates: "alice@example.com\nbob@example.com\nalice@example.com\ncarol@example.com\nBob@example.com\nbob@example.com  \ndave@example.com",
  special: "★ Special offer™ — save 20%! → Limited time © 2025 ✨\n• Fast • Free • Private 👍🏽\nPrices: $10 / €9 / £8 — naïve café résumé stay intact.",
  pdf: "Researchers found that the new\u00A0method im-\nproved accuracy by 12%  across all\ntest sets.\u00AD The results were con-\nsistent with earlier studies.\n\n2\n\nFurther work is needed to under-\nstand why    smaller datasets\nbehave differently.",
  upper: "Meeting agenda – quarterly review\nAttendees: finance, sales and the IT team\nNote: bring your résumé and the café receipts (naïve estimates welcome).",
  counter: "Paste an essay, article or report here to count its words.\n\nCleanText counts words, characters, sentences and paragraphs as you type. It also estimates how long the text takes to read or to say out loud.",
};
