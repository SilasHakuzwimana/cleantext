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
  // group: "text" | "pdf". nav: false keeps a tool out of the (short) header menu.
  { path: "/", name: "Text cleaner", short: "All tools", desc: "Every cleaning option in one place.", group: "text", nav: false },
  { path: "/remove-extra-spaces/", name: "Remove extra spaces", short: "Extra spaces", desc: "Collapse repeated spaces and trim lines.", group: "text" },
  { path: "/remove-line-breaks/", name: "Remove line breaks", short: "Line breaks", desc: "Join wrapped lines, keep paragraphs.", group: "text" },
  { path: "/remove-duplicate-lines/", name: "Remove duplicate lines", short: "Duplicates", desc: "Keep the first copy of every line.", group: "text" },
  { path: "/remove-special-characters/", name: "Remove special characters", short: "Special characters", desc: "Strip symbols, emoji or punctuation.", group: "text", nav: false },
  { path: "/clean-pdf-text/", name: "Clean PDF text", short: "PDF text", desc: "Fix text copied out of PDF files.", group: "text", nav: false },
  { path: "/word-counter/", name: "Word counter", short: "Word counter", desc: "Count words, sentences and reading time.", group: "text" },
  { path: "/uppercase-converter/", name: "Uppercase converter", short: "Case converter", desc: "UPPERCASE, lowercase, Title or Sentence case.", group: "text" },
  { path: "/pdf-tools/", name: "All PDF tools", short: "PDF tools", desc: "Sign, edit, merge, split and convert PDFs privately.", group: "pdf" },
  { path: "/sign-pdf/", name: "Sign PDF", short: "Sign PDF", desc: "Draw, type or upload a signature and place it.", group: "pdf", nav: false },
  { path: "/edit-pdf/", name: "Edit PDF", short: "Edit PDF", desc: "Add text, images, highlights and white-out.", group: "pdf", nav: false },
  { path: "/pdf-to-text/", name: "PDF to text", short: "PDF to text", desc: "Extract the text from a PDF, then clean it.", group: "pdf", nav: false },
  { path: "/merge-pdf/", name: "Merge PDF", short: "Merge PDF", desc: "Combine several PDFs into one file.", group: "pdf", nav: false },
  { path: "/split-pdf/", name: "Split PDF", short: "Split PDF", desc: "Extract pages or split into several files.", group: "pdf", nav: false },
  { path: "/organize-pdf/", name: "Rotate, delete and reorder PDF pages", short: "Organise PDF", desc: "Rotate, delete and rearrange pages.", group: "pdf", nav: false },
  { path: "/images-to-pdf/", name: "Images to PDF", short: "Images to PDF", desc: "Turn JPG, PNG and other photos into a PDF.", group: "pdf", nav: false },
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
