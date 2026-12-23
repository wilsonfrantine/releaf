/** Pure typography, rotation, gesture, jump-history, and reading-metrics helpers for ReflowReaderController. */

import { clamp } from "./utils.js";

const READING_WPM = 220;

export function formatReadingDuration(mins) {
  const m = Math.round(Number(mins) || 0);
  if (m <= 0) return "";
  if (m === 1) return "< 1 min";
  if (m < 60) return `~${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `~${h}h ${rem}min` : `~${h}h`;
}

export function estimateChapterMinutes(wordCount) {
  const wc = Math.max(0, Number(wordCount) || 0);
  if (wc <= 0) return 0;
  return Math.max(1, Math.round(wc / READING_WPM));
}

export function mapRotatedAxis(relX, relY, rotation = 0) {
  const rot = (((Math.round(Number(rotation) || 0) % 360) + 360) % 360);
  if (rot === 90) return relY;
  if (rot === 180) return 1 - relX;
  if (rot === 270) return 1 - relY;
  return relX;
}

export function mapRotatedSwipe(rawDx, rawDy, rotation = 0) {
  const rot = (((Math.round(Number(rotation) || 0) % 360) + 360) % 360);
  if (rot === 90) return { dx: rawDy, dy: -rawDx };
  if (rot === 180) return { dx: -rawDx, dy: -rawDy };
  if (rot === 270) return { dx: -rawDy, dy: rawDx };
  return { dx: rawDx, dy: rawDy };
}

export function isSceneBreakText(text) {
  const cleaned = String(text || "").replace(/[\s\u00A0\u200B\uFEFF]+/g, "");
  if (!cleaned || cleaned.length > 12) return false;
  return /^(?:[*•·▪▫◆◇◈§~≈]+|[-\u2010\u2011\u2012\u2013\u2014\u2015\u2212]{2,}|[❧❦❖✦✧]+)$/.test(cleaned);
}

export function extractReflowScrubberSnippet(chapterText, scrollRatio = 0, maxLen = 68) {
  const raw = String(chapterText || "");
  if (!raw.trim()) return "";
  const ratio = clamp(Number(scrollRatio) || 0, 0, 1);
  const start = Math.floor(ratio * Math.max(0, raw.length - maxLen));
  const slice = raw.slice(start, start + maxLen * 3).replace(/\s+/g, " ").trim();
  if (!slice) return "";
  // Avoid starting mid-word when jumping into the middle of a chapter
  const cleanStart = start > 0 ? slice.replace(/^\S*\s+/, "") : slice;
  const candidate = (cleanStart || slice).trim();
  return candidate.length > maxLen ? `${candidate.slice(0, maxLen).trim()}…` : candidate;
}

export function detectDialogueKind(text) {
  const cleaned = String(text || "").replace(/^[\s\u00A0\u200B\uFEFF]+/, "");
  if (!cleaned || cleaned.length < 2) return "";
  // Ignore scene breaks like "---", "– – –", "— — —"
  if (/^[-\u2010\u2011\u2012\u2013\u2014\u2015\u2212*\s.]+$/.test(cleaned)) return "";
  // Classic Portuguese/European em-dash, en-dash, figure dash, horizontal bar
  if (/^[\u2012\u2013\u2014\u2015](?:\s*[^\s-\u2010\u2011\u2012\u2013\u2014\u2015])/.test(cleaned)) return "emdash";
  // ASCII hyphen, Unicode hyphen, non-breaking hyphen, or minus sign used as dialogue marker
  if (/^[-\u2010\u2011\u2212]\s+(?:[A-ZÀ-Úa-zà-ú“"«¿¡…]|[0-9]+[,.])/.test(cleaned)) return "hyphen";
  if (/^[-\u2010\u2011\u2212][A-ZÀ-Ú“"«¿¡]/.test(cleaned)) return "hyphen";
  // Guillemets / quoted dialogue
  if (/^[«“"]\S/.test(cleaned)) return "quote";
  return "";
}

export function resolvePagedTapAction(axisPos, tapMode = "standard", isCoarse = false) {
  if (tapMode === "off" && !isCoarse) return null;
  if (tapMode === "off" && isCoarse) return null;
  const pos = Number(axisPos);
  if (!Number.isFinite(pos)) return null;
  if (tapMode === "lefthanded") {
    if (pos < 0.28) return "next";
    if (pos > 0.78) return "prev";
    return null;
  }
  if (pos < 0.22) return "prev";
  if (pos > 0.78) return "next";
  return null;
}

export function computeReflowScrollTarget(pct, chapters = [], totalWords = 0) {
  if (!Array.isArray(chapters) || !chapters.length) {
    return { chapterIndex: 0, scrollRatio: 0 };
  }
  const safePct = clamp(Number(pct) || 0, 0, 100);
  const safeTotal = Math.max(0, Number(totalWords) || 0);
  if (safeTotal > 0) {
    const targetWord = (safePct / 100) * safeTotal;
    let found = 0;
    for (let i = 0; i < chapters.length; i++) {
      if ((chapters[i].wordStart || 0) <= targetWord) found = i;
      else break;
    }
    const ch = chapters[found] || { wordStart: 0, wordCount: 0 };
    const chWords = Math.max(0, ch.wordCount || 0);
    const scrollRatio = chWords > 0
      ? clamp((targetWord - (ch.wordStart || 0)) / chWords, 0, 1)
      : safePct >= 100 ? 1 : 0;
    return { chapterIndex: found, scrollRatio: Number(scrollRatio.toFixed(4)) };
  }
  if (safePct >= 100) {
    return { chapterIndex: chapters.length - 1, scrollRatio: 1 };
  }
  const pos = (safePct / 100) * chapters.length;
  const chapterIndex = clamp(Math.floor(pos), 0, chapters.length - 1);
  const scrollRatio = clamp(pos - chapterIndex, 0, 1);
  return { chapterIndex, scrollRatio: Number(scrollRatio.toFixed(4)) };
}

export function pushJumpHistoryItem(history, entry, max = 20) {
  const list = Array.isArray(history) ? [...history] : [];
  if (!entry || typeof entry.chapterIndex !== "number") return list;
  const prev = list.at(-1);
  if (
    prev &&
    prev.chapterIndex === entry.chapterIndex &&
    Math.abs((prev.scrollRatio || 0) - (entry.scrollRatio || 0)) < 0.03
  ) {
    return list;
  }
  list.push({
    chapterIndex: entry.chapterIndex,
    scrollRatio: clamp(Number(entry.scrollRatio) || 0, 0, 1),
    textOffset: typeof entry.textOffset === "number" ? Math.max(0, Math.round(entry.textOffset)) : null,
    label: String(entry.label || `Cap. ${entry.chapterIndex + 1}`),
  });
  while (list.length > Math.max(1, max)) {
    list.shift();
  }
  return list;
}

export function createWheelPageGate({
  threshold = 24,
  idleResetMs = 150,
  notchMinDelta = 80,
  notchCooldownMs = 180,
} = {}) {
  let accum = 0;
  let lastEventAt = -Infinity;
  let lastFiredAt = -Infinity;
  let lastAbsDelta = 0;
  let lockedDir = 0;
  let fired = false;

  return {
    reset() {
      accum = 0;
      lastEventAt = -Infinity;
      lastFiredAt = -Infinity;
      lastAbsDelta = 0;
      lockedDir = 0;
      fired = false;
    },
    push(delta, now = performance.now()) {
      const d = Number(delta) || 0;
      const abs = Math.abs(d);
      const dir = d > 0 ? 1 : d < 0 ? -1 : 0;
      if (dir === 0) return 0;

      const idle = now - lastEventAt > idleResetMs;
      const reversed = lockedDir !== 0 && dir !== lockedDir && abs >= 12;
      const isDiscreteNewNotch =
        fired &&
        dir === lockedDir &&
        abs >= notchMinDelta &&
        abs > lastAbsDelta * 1.35 &&
        now - lastFiredAt >= notchCooldownMs;

      if (idle || reversed || isDiscreteNewNotch) {
        accum = 0;
        fired = false;
        lockedDir = 0;
      }

      lastEventAt = now;
      lastAbsDelta = abs;

      if (fired) return 0;

      accum += d;
      if (Math.abs(accum) >= threshold) {
        const outDir = accum > 0 ? 1 : -1;
        accum = 0;
        fired = true;
        lockedDir = outDir;
        lastFiredAt = now;
        return outDir;
      }
      return 0;
    },
  };
}

export function computeReflowReadingMetrics({
  chapterWords = 0,
  chapterWordStart = 0,
  totalWords = 0,
  chapterIndex = 0,
  chapterCount = 1,
  readFrac = 0,
  remFrac = 1,
  compact = false,
  compactMode = "book",
} = {}) {
  const safeTotal = Math.max(0, Number(totalWords) || 0);
  const safeChWords = Math.max(0, Number(chapterWords) || 0);
  const safeChStart = Math.max(0, Number(chapterWordStart) || 0);
  const safeCount = Math.max(1, Number(chapterCount) || 1);
  const safeRead = clamp(Number(readFrac) || 0, 0, 1);
  const safeRem = clamp(Number(remFrac) || 0, 0, 1);

  let bookPct = 0;
  let wordsDone = 0;
  if (safeTotal > 0) {
    wordsDone = safeChStart + Math.round(safeChWords * safeRead);
    bookPct = clamp(Math.round((wordsDone / safeTotal) * 100), 0, 100);
  } else {
    bookPct = clamp(Math.round(((chapterIndex + safeRead) / safeCount) * 100), 0, 100);
  }

  const remChWords = Math.round(safeChWords * safeRem);
  const minsLeft = remChWords > 0 ? Math.max(1, Math.round(remChWords / READING_WPM)) : 0;

  const remBookWords = safeTotal > 0 ? Math.max(0, safeTotal - wordsDone) : remChWords;
  const bookMinsLeft = remBookWords > 0 ? Math.max(1, Math.round(remBookWords / READING_WPM)) : 0;

  const isMultiChapter = safeCount > 1 && safeTotal > safeChWords;
  const chDur = formatReadingDuration(minsLeft);
  const bookDur = formatReadingDuration(bookMinsLeft);

  let label = "";
  if (!isMultiChapter) {
    const singleStr = bookDur ? `${bookDur} restantes` : "Fim do documento";
    label = `${bookPct}% · ${singleStr}`;
  } else {
    const chStr = chDur ? `${chDur} cap.` : "Fim do cap.";
    const bookStr = bookDur ? `${bookDur} livro` : "Fim do livro";
    if (compact) {
      label = compactMode === "chapter" ? `${bookPct}% · ${chStr}` : `${bookPct}% · ${bookStr}`;
    } else {
      label = `${bookPct}% · ${chStr} · ${bookStr}`;
    }
  }

  return {
    bookPct,
    minsLeft,
    bookMinsLeft,
    isMultiChapter,
    label,
  };
}

