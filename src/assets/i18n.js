/**
 * Interface messages for the browser scripts. The page language comes from
 * <html lang>, which the build sets for each language version of a page.
 * t("key", { n: 3 }) replaces {n}; missing translations fall back to English.
 */
export const LANG = (document.documentElement.lang || "en").slice(0, 2).toLowerCase();

const DICT = {
  en: {
    // PDF editor (sign & edit)
    "ed.opening": "Opening…",
    "ed.saving": "Saving…",
    "ed.protected": "This PDF is password-protected. Signing and editing protected PDFs is not supported: remove the password first, for example by printing it to a new PDF with the password entered.",
    "ed.ready": "{name} is open ({n} pages). Choose what to add from the toolbar, then drag it into place.",
    "ed.ready1": "{name} is open. Choose what to add from the toolbar, then drag it into place.",
    "ed.pageLabel": "Page {n}",
    "ed.yourText": "Your text",
    "ed.nothing": "Add a signature, text or another item first.",
    "ed.saved": "Done: {name} ({size}) has been downloaded. Your original file is unchanged.",
    "ed.flattening": "Flattening page {i} of {n}…",
    "ed.added": "{what} added to page {n}. Drag it to move it, or use the arrow keys.",
    "ed.removed": "{what} removed.",
    "ed.unsaved": "You have changes that are not saved yet.",
    "ed.itemHelp": "{what} on page {n}. Arrow keys move it (Shift for bigger steps), plus and minus resize it, Delete removes it.",
    "ed.delete": "Delete",
    "ed.what.text": "Text",
    "ed.what.date": "Date",
    "ed.what.check": "Check mark",
    "ed.what.signature": "Signature",
    "ed.what.image": "Image",
    "ed.what.whiteout": "White-out box",
    "ed.what.highlight": "Highlight",
    "ed.noPdf": "Choose a PDF first.",
    "ed.imageError": "That image could not be opened. Use a JPG or PNG file.",
    "sig.empty": "Draw, type or upload a signature first.",
    "sig.uploadEmpty": "No signature was found in that image. Use a clear photo or scan on a plain background.",
  },
};

export function t(key, vars = {}) {
  const s = DICT[LANG]?.[key] ?? DICT.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
}

/** Register extra messages (used by language files). */
export function addMessages(lang, messages) {
  DICT[lang] = { ...(DICT[lang] || {}), ...messages };
}
