/**
 * CleanText word counter. Counts update as you type; everything runs in this
 * browser tab and nothing is sent over the network or saved.
 */
import { getStats, countSentences, topWords } from "./clean.js?v=1";

const $ = (id) => document.getElementById(id);

// Typical adult rates, used only for rough estimates (see the page text).
const READING_WPM = 238;
const SPEAKING_WPM = 140;

function duration(words, wpm) {
  if (!words) return "0 sec";
  const totalSec = Math.max(1, Math.round((words / wpm) * 60));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (!min) return `${sec} sec`;
  return sec ? `${min} min ${sec} sec` : `${min} min`;
}

function init() {
  const input = $("counterInput");
  const status = $("counterStatus");
  const ignore = $("ignoreCommon");
  const list = $("topWords");
  const empty = $("topWordsEmpty");
  const fmt = new Intl.NumberFormat();
  let undoText = null;
  let timer = 0;

  function setStatus(msg, kind = "ok") {
    status.textContent = msg;
    status.className = `status status-${kind}`;
  }

  function render() {
    const text = input.value;
    const s = getStats(text);
    $("cWords").textContent = fmt.format(s.words);
    $("cChars").textContent = fmt.format(s.chars);
    $("cNoSpaces").textContent = fmt.format(s.charsNoSpaces);
    $("cSentences").textContent = fmt.format(countSentences(text));
    $("cParagraphs").textContent = fmt.format(s.paragraphs);
    $("cLines").textContent = fmt.format(s.lines);
    $("cReading").textContent = duration(s.words, READING_WPM);
    $("cSpeaking").textContent = duration(s.words, SPEAKING_WPM);
    $("cAvg").textContent = s.words ? (s.charsNoSpaces / s.words).toFixed(1) : "–";

    const top = topWords(text, 10, ignore.checked);
    list.replaceChildren(...top.map(({ word, count }) => {
      const li = document.createElement("li");
      const w = document.createElement("span");
      w.className = "tw-word";
      w.textContent = word; // textContent: user text is never parsed as HTML
      const c = document.createElement("span");
      c.className = "tw-count";
      c.textContent = `${fmt.format(count)}×`;
      li.append(w, c);
      return li;
    }));
    empty.hidden = top.length > 0;
    $("counterCopy").disabled = !text;
    $("counterUndo").disabled = undoText === null;
  }

  function schedule() {
    clearTimeout(timer);
    // Debounce very long texts so typing stays responsive on slow phones.
    if (input.value.length < 50000) render();
    else timer = setTimeout(render, 250);
  }

  input.addEventListener("input", () => {
    if (undoText !== null && input.value) undoText = null;
    schedule();
  });
  ignore.addEventListener("change", render);

  $("counterSample").addEventListener("click", () => {
    if (input.value) undoText = input.value;
    input.value = JSON.parse($("sampleText").textContent);
    render();
    setStatus("Example loaded.", "info");
    input.focus();
  });

  $("counterClear").addEventListener("click", () => {
    if (!input.value) { input.focus(); return; }
    undoText = input.value;
    input.value = "";
    render();
    setStatus("Cleared. Press “Undo” to restore your text.", "ok");
    input.focus();
  });

  $("counterUndo").addEventListener("click", () => {
    if (undoText === null) return;
    input.value = undoText;
    undoText = null;
    render();
    setStatus("Your text is back.", "ok");
  });

  $("counterCopy").addEventListener("click", async () => {
    if (!input.value) return;
    try {
      await navigator.clipboard.writeText(input.value);
      setStatus("Text copied to your clipboard.", "ok");
    } catch {
      input.focus();
      input.select();
      setStatus("Your browser blocked automatic copying. The text is selected: press Ctrl+C (or ⌘+C).", "error");
    }
  });

  render();
  $("counter").classList.add("is-ready");
}

if ($("counter")) init();
