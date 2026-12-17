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

export function downloadBytes(bytesOrBlob, name) {
  const blob = bytesOrBlob instanceof Blob ? bytesOrBlob : new Blob([bytesOrBlob], { type: "application/pdf" });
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
  "\u2212": "-",
  "\u2026": "...",
  "\u2022": "*",
  "\u00A0": " ",
  "\u2192": "->",
  "\u2190": "<-",
  "\u2194": "<->",
  "\u21D2": "=>",
  "\u21D0": "<=",
  "\u2191": "^",
  "\u2193": "v",
  "\u2264": "<=",
  "\u2265": ">=",
  "\u2260": "!=",
  "\u2248": "~",
  "\u221E": "inf",
  "\u2211": "sum",
  "\u221A": "sqrt",
  "\u2206": "Delta",
  "\u0394": "Delta",
  "\u03B1": "alpha",
  "\u03B2": "beta",
  "\u03B3": "gamma",
  "\u03BC": "u",
  "\u00B5": "u",
  "\u03C0": "pi",
  "\u03C3": "sigma",
  "\u03BB": "lambda",
  "\u03B8": "theta",
  "\u03A9": "Omega",
  "\u2713": "[x]",
  "\u2714": "[x]",
  "\u2717": "[ ]",
  "\u2715": "[ ]",
};

export function toWinAnsi(str) {
  return String(str || "")
    .replace(
      /[\u2018\u2019\u201C\u201D\u2013\u2014\u2212\u2026\u2022\u00A0\u2192\u2190\u2194\u21D2\u21D0\u2191\u2193\u2264\u2265\u2260\u2248\u221E\u2211\u221A\u2206\u0394\u03B1\u03B2\u03B3\u03BC\u00B5\u03C0\u03C3\u03BB\u03B8\u03A9\u2713\u2714\u2717\u2715]/g,
      (ch) => WINANSI_MAP[ch] || " "
    )
    .replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, " ");
}

let toastTimer = null;

export function toast(msg, duration = 4800, opts = null) {
  const node = $("toast");
  if (!node) return;
  if (opts?.actionLabel && typeof opts.onAction === "function") {
    node.replaceChildren();
    node.appendChild(el("span", "toast-msg", msg));
    const btn = el("button", "toast-action", opts.actionLabel);
    btn.type = "button";
    btn.onclick = () => {
      hideToast();
      opts.onAction();
    };
    node.appendChild(btn);
    node.classList.add("has-action");
  } else {
    node.classList.remove("has-action");
    node.textContent = msg;
  }
  node.hidden = false;
  clearTimeout(toastTimer);
  if (duration > 0) {
    toastTimer = setTimeout(() => {
      node.hidden = true;
      node.classList.remove("has-action");
    }, duration);
  }
}

export function hideToast() {
  const node = $("toast");
  if (!node) return;
  clearTimeout(toastTimer);
  node.hidden = true;
  node.classList.remove("has-action");
}

export function debounce(fn, wait = 120) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

let loaderDepth = 0;
let loaderTimer = null;

export function showAppLoader(label = "Carregando…", delayMs = 120) {
  loaderDepth++;
  const textNode = $("appLoaderText");
  if (textNode) textNode.textContent = label;
  const node = $("appLoader");
  if (!node || !node.hidden) return;
  clearTimeout(loaderTimer);
  const reveal = () => {
    if (loaderDepth <= 0) return;
    node.hidden = false;
    requestAnimationFrame(() => node.classList.add("is-visible"));
  };
  if (delayMs <= 0) {
    reveal();
  } else {
    loaderTimer = setTimeout(reveal, delayMs);
  }
}

export function hideAppLoader(force = false) {
  loaderDepth = force ? 0 : Math.max(0, loaderDepth - 1);
  if (loaderDepth > 0) return;
  clearTimeout(loaderTimer);
  const node = $("appLoader");
  if (!node) return;
  node.classList.remove("is-visible");
  node.hidden = true;
}

export function cleanPdfText(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/\u00AD/g, "")
    .replace(/\n[ \t]*\n+/g, "\u0000PARA\u0000")
    .replace(/([\p{L}])[\u2010-][ \t]*\n[ \t]*([\p{Ll}])/gu, "$1$2")
    .replace(/\n([ \t]*(?:[-•*]|\d+[.)])[ \t]+)/g, "\u0000LIST\u0000$1")
    .replace(/[ \t]*\n[ \t]*/g, " ")
    .replace(/\u0000LIST\u0000/g, "\n")
    .replace(/\u0000PARA\u0000/g, "\n\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .trim();
}
