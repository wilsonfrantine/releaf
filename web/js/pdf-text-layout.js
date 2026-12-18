/**
 * Layout-aware geometric PDF text extractor.
 * Reconstructs visual lines, headings, paragraphs, and list items from PDF.js TextContent items.
 */

const LIST_ITEM_RX = /^(?:[-•*▪◦–—]|\d+[.)]|[a-zA-Z][.)])\s+/;
const BULLET_PREFIX_RX = /^[•▪◦–—]\s+/;
const CAPTION_RX = /^(?:fig(?:ura|\.)?|tabela|quadro|gr[aá]fico|imagem|mapa|ilustra[cç][aã]o|figure|table|chart|box)\s*(?:\d+(?:[.,-]\d+)*|[ivxlcdm]+)\s*(?:[:.\-–—]|\s|$)/i;
const PAGE_NUM_RX = /^(?:p(?:ág|ag)?\.?\s*)?(?:\d{1,5}|[ivxlcdm]{1,6})$/i;
const BOLD_FONT_RX = /bold|black|heavy|semibold|demi/i;
const TERMINAL_PUNCT_RX = /[.!?…"”»:]$/;
const HYPHEN_END_RX = /([\p{L}])[\u2010-]$/u;
const LOWER_START_RX = /^[\p{Ll}]/u;

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function joinWrappedLine(acc, nextText) {
  if (!acc) return nextText;
  if (!nextText) return acc;
  if (HYPHEN_END_RX.test(acc) && LOWER_START_RX.test(nextText)) {
    return acc.slice(0, -1) + nextText;
  }
  return `${acc} ${nextText}`;
}

export function extractPdfLines(items, styles = {}) {
  const spans = [];
  for (const it of items || []) {
    if (typeof it?.str !== "string") continue;
    const raw = it.str.replace(/\u00AD/g, "");
    if (!raw) continue;
    const t = Array.isArray(it.transform) && it.transform.length >= 6 ? it.transform : [12, 0, 0, 12, 0, 0];
    const fontSize = Math.hypot(Number(t[0]) || 0, Number(t[1]) || 0) || Math.abs(Number(it.height) || 0) || 12;
    const x = Number(t[4]) || 0;
    const y = Number(t[5]) || 0;
    const width = Math.max(0, Number(it.width) || 0);
    const fontMeta = `${it.fontName || ""} ${styles?.[it.fontName]?.fontFamily || ""}`;
    const isBold = BOLD_FONT_RX.test(fontMeta);
    spans.push({
      str: raw,
      x,
      y,
      width,
      rightX: x + width,
      fontSize,
      isBold,
    });
  }

  if (!spans.length) return [];

  // Sort top-to-bottom (PDF y increases upward), then left-to-right
  spans.sort((a, b) => b.y - a.y || a.x - b.x);

  // Cluster spans into visual lines using y-baseline proximity
  const rawLines = [];
  for (const sp of spans) {
    let target = null;
    for (let i = rawLines.length - 1; i >= 0; i--) {
      const cand = rawLines[i];
      const tol = Math.max(2, Math.min(cand.fontSize, sp.fontSize) * 0.42);
      if (Math.abs(cand.y - sp.y) <= tol) {
        target = cand;
        break;
      }
      if (cand.y - sp.y > Math.max(cand.fontSize, sp.fontSize) * 1.5) break;
    }
    if (target) {
      target.spans.push(sp);
      target.ySum += sp.y;
      target.y = target.ySum / target.spans.length;
      target.fontSize = Math.max(target.fontSize, sp.fontSize);
    } else {
      rawLines.push({ y: sp.y, ySum: sp.y, fontSize: sp.fontSize, spans: [sp] });
    }
  }

  rawLines.sort((a, b) => b.y - a.y);

  const lines = [];
  for (const rl of rawLines) {
    rl.spans.sort((a, b) => a.x - b.x);
    let text = "";
    let prev = null;
    let weightedFont = 0;
    let charCount = 0;
    let boldChars = 0;
    let minX = Infinity;
    let maxRightX = -Infinity;

    for (const sp of rl.spans) {
      const nonSpace = sp.str.replace(/\s+/g, "").length;
      if (nonSpace > 0) {
        minX = Math.min(minX, sp.x);
        maxRightX = Math.max(maxRightX, sp.rightX);
        weightedFont += sp.fontSize * nonSpace;
        charCount += nonSpace;
        if (sp.isBold) boldChars += nonSpace;
      }
      if (!prev) {
        text = sp.str;
      } else {
        const gap = sp.x - prev.rightX;
        const avgFont = (prev.fontSize + sp.fontSize) * 0.5;
        const needsSpace =
          !text.endsWith(" ") &&
          !sp.str.startsWith(" ") &&
          gap > Math.max(1, avgFont * 0.16);
        text += (needsSpace ? " " : "") + sp.str;
      }
      prev = sp;
    }

    const clean = text.replace(/[ \t]{2,}/g, " ").trim();
    if (!clean) continue;
    lines.push({
      text: clean,
      x: Number.isFinite(minX) ? minX : 0,
      rightX: Number.isFinite(maxRightX) ? maxRightX : 0,
      y: rl.y,
      fontSize: charCount > 0 ? weightedFont / charCount : rl.fontSize,
      boldRatio: charCount > 0 ? boldChars / charCount : 0,
      charCount,
    });
  }

  return lines;
}

export function computePageLayoutStats(lines) {
  if (!lines.length) {
    return { bodyFontSize: 12, medianLineGap: 15, leftMargin: 0, rightMargin: 0 };
  }

  // Weighted mode of rounded font sizes (0.5pt buckets)
  const buckets = new Map();
  for (const line of lines) {
    const key = Math.round(line.fontSize * 2) / 2;
    buckets.set(key, (buckets.get(key) || 0) + line.charCount);
  }
  let bodyFontSize = lines[0].fontSize;
  let bestWeight = -1;
  for (const [size, weight] of buckets.entries()) {
    if (weight > bestWeight) {
      bestWeight = weight;
      bodyFontSize = size;
    }
  }

  // Normal line spacing (vertical baseline gaps between consecutive lines)
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    const dy = lines[i - 1].y - lines[i].y;
    if (dy >= bodyFontSize * 0.75 && dy <= bodyFontSize * 2.8) {
      gaps.push(dy);
    }
  }
  gaps.sort((a, b) => a - b);
  const medianLineGap = gaps.length ? quantile(gaps, 0.5) : bodyFontSize * 1.25;

  // Body margins (robust against centered headings and indented first lines)
  const bodyLines = lines.filter(
    (l) => Math.abs(l.fontSize - bodyFontSize) <= bodyFontSize * 0.15 && l.charCount >= 18
  );
  const marginPool = bodyLines.length >= 2 ? bodyLines : lines;
  const xs = marginPool.map((l) => l.x).sort((a, b) => a - b);
  const rxs = marginPool.map((l) => l.rightX).sort((a, b) => a - b);

  return {
    bodyFontSize,
    medianLineGap,
    leftMargin: quantile(xs, 0.2),
    rightMargin: quantile(rxs, 0.85),
  };
}

function isStandalonePageNumber(line, idx, lines, pageHeight, medianLineGap) {
  const isEdge = idx === 0 || idx === lines.length - 1;
  if (!isEdge || !PAGE_NUM_RX.test(line.text)) return false;
  if (pageHeight > 0) {
    return line.y > pageHeight * 0.88 || line.y < pageHeight * 0.12;
  }
  if (lines.length < 2) return false;
  const gap = idx === 0 ? lines[0].y - lines[1].y : lines[lines.length - 2].y - line.y;
  return gap > medianLineGap * 1.75;
}

function classifyHeadingLevel(line, gapAbove, stats, isFirst) {
  const txt = line.text;
  if (txt.length > 140 || /[,;]$/.test(txt) || LIST_ITEM_RX.test(txt) || CAPTION_RX.test(txt)) {
    return 0;
  }

  const ratio = line.fontSize / Math.max(1, stats.bodyFontSize);
  if (ratio >= 1.62) return 1;
  if (ratio >= 1.28) return 2;
  if (ratio >= 1.15) return 3;

  const isolatedAbove = isFirst || gapAbove > stats.medianLineGap * 1.35;
  if (!isolatedAbove || txt.length > 90) return 0;

  const isBoldHeading = line.boldRatio >= 0.8 && !/[.!?]$/.test(txt);
  const isAllCapsHeading =
    txt.length >= 3 &&
    txt.length <= 75 &&
    txt === txt.toUpperCase() &&
    /\p{L}/u.test(txt) &&
    !/[.!?]$/.test(txt);

  if (isBoldHeading || isAllCapsHeading) return 3;
  return 0;
}

export function extractStructuredPdfBlocks(
  items,
  { styles = {}, pageHeight = 0, stripPageNumbers = true } = {}
) {
  let lines = extractPdfLines(items, styles);
  if (!lines.length) return [];

  const initialStats = computePageLayoutStats(lines);
  if (stripPageNumbers && lines.length > 1) {
    lines = lines.filter(
      (line, idx) => !isStandalonePageNumber(line, idx, lines, pageHeight, initialStats.medianLineGap)
    );
    if (!lines.length) return [];
  }

  const stats = computePageLayoutStats(lines);
  const blocks = [];
  let prevLine = null;
  let current = null;

  const flush = () => {
    if (current && current.text) blocks.push(current);
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const gapAbove = prevLine ? prevLine.y - line.y : 0;
    const headingLevel = classifyHeadingLevel(line, gapAbove, stats, i === 0);

    if (headingLevel > 0) {
      const canMergeHeading =
        current &&
        current.type === "heading" &&
        current.level === headingLevel &&
        gapAbove <= Math.max(line.fontSize * 1.65, stats.medianLineGap * 1.35);
      if (canMergeHeading) {
        current.text = joinWrappedLine(current.text, line.text);
      } else {
        flush();
        current = { type: "heading", level: headingLevel, text: line.text };
      }
      prevLine = line;
      continue;
    }

    const isCaption = CAPTION_RX.test(line.text) && line.text.length <= 240;
    if (isCaption) {
      flush();
      current = { type: "caption", text: line.text };
      prevLine = line;
      continue;
    }

    const isList = LIST_ITEM_RX.test(line.text);
    if (isList) {
      flush();
      current = { type: "list", text: line.text };
      prevLine = line;
      continue;
    }

    if (!current || current.type === "heading") {
      flush();
      current = { type: "paragraph", text: line.text };
      prevLine = line;
      continue;
    }

    // Decide whether this line starts a new paragraph or wraps the current block
    const largeVerticalGap = gapAbove > stats.medianLineGap * 1.35;
    const firstLineIndent = line.x - stats.leftMargin > stats.bodyFontSize * 0.85;
    const hasReliableRightMargin = stats.rightMargin - stats.leftMargin > stats.bodyFontSize * 8;
    const prevWasShortSentenceEnd =
      Boolean(prevLine) &&
      hasReliableRightMargin &&
      TERMINAL_PUNCT_RX.test(prevLine.text) &&
      prevLine.rightX < stats.rightMargin - stats.bodyFontSize * 2.4;

    const startsNewParagraph =
      largeVerticalGap ||
      (current.type === "caption" && (prevWasShortSentenceEnd || line.fontSize > prevLine.fontSize * 1.08)) ||
      (current.type === "paragraph" && (firstLineIndent || prevWasShortSentenceEnd)) ||
      (current.type === "list" && prevWasShortSentenceEnd && line.x <= stats.leftMargin + stats.bodyFontSize * 0.5);

    if (startsNewParagraph) {
      flush();
      current = { type: "paragraph", text: line.text };
    } else {
      current.text = joinWrappedLine(current.text, line.text);
    }
    prevLine = line;
  }

  flush();
  return blocks;
}

export function renderStructuredBlocks(blocks, { format = "txt" } = {}) {
  const list = Array.isArray(blocks) ? blocks : [];
  if (!list.length) return "";
  const isMd = format === "md";
  const parts = [];

  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b?.text) continue;
    let rendered = b.text;
    if (isMd) {
      if (b.type === "heading") {
        // Reserve # for document title; map levels 1/2/3 -> ## / ### / ####
        const hashes = "#".repeat(Math.min(4, Math.max(2, (b.level || 3) + 1)));
        rendered = `${hashes} ${b.text}`;
      } else if (b.type === "caption") {
        rendered = `> *${b.text}*`;
      } else if (b.type === "list") {
        rendered = b.text.replace(BULLET_PREFIX_RX, "- ");
      }
    }
    const prev = i > 0 ? list[i - 1] : null;
    if (prev && prev.type === "list" && b.type === "list") {
      parts[parts.length - 1] += `\n${rendered}`;
    } else {
      parts.push(rendered);
    }
  }

  return parts.join("\n\n");
}

/**
 * Stitches broken paragraphs across consecutive PDF pages when page N ends mid-sentence
 * and page N+1 begins with a lowercase continuation paragraph.
 */
export function stitchStructuredPages(pageEntries) {
  const pages = (Array.isArray(pageEntries) ? pageEntries : []).map((entry) => ({
    page: entry.page,
    blocks: (entry.blocks || []).map((b) => ({ ...b })),
  }));

  for (let i = 0; i < pages.length - 1; i++) {
    const cur = pages[i];
    const next = pages[i + 1];
    if (!cur.blocks.length || !next.blocks.length) continue;
    const lastBlock = cur.blocks[cur.blocks.length - 1];
    const firstNext = next.blocks[0];
    if (
      lastBlock.type === "paragraph" &&
      firstNext.type === "paragraph" &&
      !TERMINAL_PUNCT_RX.test(lastBlock.text) &&
      LOWER_START_RX.test(firstNext.text)
    ) {
      lastBlock.text = joinWrappedLine(lastBlock.text, firstNext.text);
      next.blocks.shift();
    }
  }

  return pages.filter((p) => p.blocks.length > 0);
}
