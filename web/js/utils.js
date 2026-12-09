/** DOM and formatting helpers for Releaf. */

export const $ = (id) => document.getElementById(id);

export const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

export const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));

export function fmtSize(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${idx && value < 10 ? value.toFixed(1) : Math.round(value)} ${units[idx]}`;
}

export function cleanName(str, fallback = "documento") {
  return (
    (str || "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "")
      .slice(0, 100) || fallback
  );
}

export function pdfFilename(name, fallback = "documento") {
  const cleaned = cleanName(name, fallback);
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
}

export function fileStem(name) {
  return (name || "documento").replace(/\.(pdf|epub|md|markdown|txt)$/i, "");
}

export function fillTemplate(template, seg, index, total, bookName) {
  const pad = String(index).padStart(Math.max(2, String(total).length), "0");
  return template.replace(
    /\{(stem|index|name|start|end|pages)\}/g,
    (_, key) =>
      ({
        stem: fileStem(bookName),
        index: pad,
        name: seg.name,
        start: seg.start,
        end: seg.end,
        pages: seg.end - seg.start + 1,
      }[key])
  );
}

export function downloadBytes(bytes, name) {
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function downloadText(text, filename, mime = "text/markdown;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function uid() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const WINANSI_MAP = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u2013": "-",
  "\u2014": "--",
  "\u2026": "...",
  "\u2022": "*",
  "\u00A0": " ",
};

export function toWinAnsi(str) {
  return String(str || "")
    .replace(/[\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u2022\u00A0]/g, (ch) => WINANSI_MAP[ch] || " ")
    .replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, " ");
}

let toastTimer = null;

export function toast(msg, duration = 4800) {
  const node = $("toast");
  if (!node) return;
  node.textContent = msg;
  node.hidden = false;
  clearTimeout(toastTimer);
  if (duration > 0) {
    toastTimer = setTimeout(() => {
      node.hidden = true;
    }, duration);
  }
}

export function hideToast() {
  const node = $("toast");
  if (!node) return;
  clearTimeout(toastTimer);
  node.hidden = true;
}

export function debounce(fn, wait = 120) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
