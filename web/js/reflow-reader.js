import { renderMarkdownEmbed } from "./markdown-engine.js";
import {
  getNotesFolderStatus,
  isImageFilePath,
  parseEmbedSizeSpec,
  parseTargetRef,
  readVaultNoteText,
  resolveCurrentDocVaultPath,
  resolveVaultImageUrl,
  revokeVaultBlobUrls,
  trackVaultBlobUrl,
} from "./markdown-vault.js";
import { supportsDirectoryPicker } from "./sources.js";
import {
  S,
  getActiveReflowPrefs,
  isEbookPaged,
  isMobileViewport,
  isTextReflowKind,
  resolveAnnotStyle,
  resolveReflowMaxWidth,
} from "./state.js";
import { $, clamp, debounce, el } from "./utils.js";
import { ensureKaTeX, ensureMermaid } from "./vendor-loader.js";

const EBOOK_SPREAD_MIN_WIDTH = 720;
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

const FONT_STACKS = {
  serif: "'Literata', Georgia, Cambria, 'Times New Roman', serif",
  sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  dyslexic: "'Atkinson Hyperlegible', 'Inter', sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
};

export class ReflowReaderController {
  constructor({
    onChapterChange,
    onProgressSave,
    onAfterRender,
    onBeforeScrollJump,
    onFontSizeDelta,
    onFontSizeCommit,
    onJumpHistoryChange,
    onActiveHeadingChange,
    readShelfNoteText,
  } = {}) {
    this.onChapterChange = onChapterChange;
    this.onProgressSave = onProgressSave;
    this.onAfterRender = onAfterRender;
    this.onBeforeScrollJump = onBeforeScrollJump;
    this.onFontSizeDelta = onFontSizeDelta;
    this.onFontSizeCommit = onFontSizeCommit;
    this.onJumpHistoryChange = onJumpHistoryChange;
    this.onActiveHeadingChange = onActiveHeadingChange;
    this.readShelfNoteText = readShelfNoteText;

    this.reflowView = $("reflowView");
    this.viewport = $("reflowViewport");
    this.article = $("reflowArticle");
    this.chapterMeta = $("reflowChapterMeta");
    this.runningHeader = $("reflowRunningHeader");
    this.readingRuler = $("reflowReadingRuler");
    this.content = $("reflowContent");
    this.marginComments = $("reflowMarginComments");
    this.pageNotesBtn = $("reflowPageNotesBtn");
    this.pageNotesPopover = $("reflowPageNotesPopover");
    this.pageNotesList = $("reflowPageNotesList");
    this.pageNotesCloseBtn = $("reflowPageNotesCloseBtn");
    this.pinsLayer = $("reflowPinsLayer");
    this.pagedSentinel = $("reflowPagedSentinel");
    this.edgePrevBtn = $("rfPagedEdgePrev");
    this.edgeNextBtn = $("rfPagedEdgeNext");
    this.metricsBar = $("reflowMetricsBar");
    this.footnotePopover = $("footnotePopover");
    this.footnoteBody = $("footnotePopoverBody");
    this.footnoteJumpBtn = $("footnoteJumpBtn");
    this.footnoteCloseBtn = $("footnoteCloseBtn");
    this.footerNav = $("reflowFooterNav");
    this.prevBtn = $("rfPrevChapterBtn");
    this.nextBtn = $("rfNextChapterBtn");
    this.posLabel = $("rfChapterPosLabel");

    this.pagedIndex = 0;
    this.pagedTotal = 1;
    this.jumpHistory = [];
    this._scrollTimer = null;
    this._wheelGate = createWheelPageGate();
    this._touchStart = null;
    this._hadSelectionOnDown = false;
    this._pendingFootnoteTarget = null;
    this._renderSeq = 0;
    this._pendingScrollRatio = null;
    this._pendingTextOffset = null;
    this._userScrolled = false;
    this._pinchZoom = null;
    this._pinchRaf = 0;
    this._wheelZoomAccum = 0;
    this._metricsCompactMode = "book";
    this._preloadedNextIdx = -1;
    this._isApplyingPrefs = false;
    this._lastRotation = 0;
    this._lastLayout = null;
    this._fadeTimer = null;
    this._headingSpyRaf = 0;
    this._activeHeadingId = "";
    this._mermaidSeq = 0;
    this._embedSeq = 0;

    this.#bindEvents();
  }

  #bindEvents() {
    this.content?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const folderTrigger = e.target.closest?.('[data-md-needs-folder="1"]');
      if (folderTrigger) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("releaf:request-notes-folder"));
      }
    });

    this.content?.addEventListener("click", async (e) => {
      const folderTrigger = e.target.closest('[data-md-needs-folder="1"]');
      if (folderTrigger) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("releaf:request-notes-folder"));
        return;
      }

      const embedOpenBtn = e.target.closest(".md-embed-open-btn[data-md-open-note]");
      if (embedOpenBtn) {
        e.preventDefault();
        e.stopPropagation();
        const target = embedOpenBtn.getAttribute("data-md-open-note") || "";
        const heading = embedOpenBtn.getAttribute("data-md-open-heading") || "";
        if (target) {
          window.dispatchEvent(new CustomEvent("releaf:open-wikilink", { detail: { target, heading } }));
        }
        return;
      }

      const mermaidToggleBtn = e.target.closest("[data-md-mermaid-toggle]");
      if (mermaidToggleBtn) {
        e.preventDefault();
        e.stopPropagation();
        const block = mermaidToggleBtn.closest(".md-code-block[data-md-mermaid]");
        if (block) {
          const showSrc = !block.classList.contains("is-mermaid-source");
          block.classList.toggle("is-mermaid-source", showSrc);
          mermaidToggleBtn.textContent = showSrc ? "Diagrama" : "Código";
          if (this.isPaged()) this.measurePagedColumns({ keepIndex: true });
          this.updateMetricsUI();
        }
        return;
      }

      const mermaidZoomBtn = e.target.closest("[data-md-mermaid-zoom]");
      if (mermaidZoomBtn) {
        e.preventDefault();
        e.stopPropagation();
        const svg = mermaidZoomBtn.closest(".md-code-block[data-md-mermaid]")?.querySelector(".md-mermaid-canvas svg");
        if (!svg) return;
        try {
          const clone = svg.cloneNode(true);
          if (!clone.getAttribute("xmlns")) {
            clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
          }
          const serialized = new XMLSerializer().serializeToString(clone);
          const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
          const url = trackVaultBlobUrl(URL.createObjectURL(blob));
          window.dispatchEvent(
            new CustomEvent("releaf:open-lightbox", {
              detail: { src: url, alt: "Diagrama", caption: "" },
            }),
          );
        } catch {
          // ignore serialization errors
        }
        return;
      }

      const foldBtn = e.target.closest(".md-fold-btn");
      if (foldBtn) {
        e.preventDefault();
        e.stopPropagation();
        const heading = foldBtn.closest("h1, h2, h3, h4, h5, h6");
        if (heading) {
          const isAccordion = this.#isManualIndexDoc() && /^H2$/i.test(heading.tagName);
          this.toggleHeadingFold(heading, { accordion: isAccordion });
        }
        return;
      }

      if (this.#isManualIndexDoc() && S.markdownPrefs?.foldHeadings !== false) {
        const idxHeading = e.target.closest(".reflow-content > h2");
        if (idxHeading && !e.target.closest("a")) {
          e.preventDefault();
          this.toggleHeadingFold(idxHeading, { accordion: true });
          return;
        }
      }

      const tagBtn = e.target.closest(".md-tag[data-md-tag]");
      if (tagBtn) {
        e.preventDefault();
        e.stopPropagation();
        const tag = tagBtn.getAttribute("data-md-tag") || "";
        if (tag) {
          window.dispatchEvent(new CustomEvent("releaf:md-tag-click", { detail: { tag } }));
        }
        return;
      }

      const wikiLink = e.target.closest("a.md-wikilink.is-external[data-md-wikilink]");
      if (wikiLink) {
        e.preventDefault();
        e.stopPropagation();
        const target = wikiLink.getAttribute("data-md-wikilink") || "";
        const heading = wikiLink.getAttribute("data-md-wikilink-heading") || "";
        if (target) {
          window.dispatchEvent(new CustomEvent("releaf:open-wikilink", { detail: { target, heading } }));
        }
        return;
      }

      const extEmbed = e.target.closest(".md-embed-external[data-md-embed-target]");
      if (extEmbed) {
        const target = extEmbed.getAttribute("data-md-embed-target") || "";
        if (target && !/\.(?:png|jpe?g|gif|webp|avif|svg|pdf)$/i.test(target)) {
          e.preventDefault();
          e.stopPropagation();
          window.dispatchEvent(new CustomEvent("releaf:open-wikilink", { detail: { target, heading: "" } }));
          return;
        }
      }

      const link = e.target.closest("a[data-rf-chapter], a[data-rf-anchor]");
      if (link) {
        e.preventDefault();
        const chAttr = link.getAttribute("data-rf-chapter");
        const anchorId = link.getAttribute("data-rf-anchor") || "";
        const GUIDE_DOC_NAMES = new Set([
          "Manual-do-Releaf.md",
          "Guia-Rapido-Releaf.md",
          "Estante-e-Organizacao.md",
          "Leitura-e-Aparencia.md",
          "Anotacoes-e-Estudo.md",
          "Markdown-e-Notas.md",
          "Guia-Pasta-de-Notas.md",
          "Exemplo-Nota-Conectada.md",
          "Ferramentas-PDF.md",
          "Guia-Nuvem-e-Drive.md",
          "Arquivos-Backup-e-Privacidade.md",
          "Atalhos-e-Duvidas.md",
        ]);
        if (anchorId.startsWith("releaf-action-") && (S.doc?.isBuiltInGuide || GUIDE_DOC_NAMES.has(S.doc?.name || ""))) {
          window.dispatchEvent(
            new CustomEvent("releaf:guide-action", {
              detail: { action: anchorId.slice("releaf-action-".length) },
            }),
          );
          return;
        }
        const targetCh = chAttr != null && chAttr !== "" ? Number(chAttr) : S.chapterIndex;
        if (Number.isFinite(targetCh)) {
          if (anchorId && (await this.#tryOpenFootnote(link, targetCh, anchorId))) {
            return;
          }
          this.closeFootnotePopover();
    this.closePageNotesPopover();
          this.goToChapter(targetCh, anchorId, { recordJump: true });
        }
        return;
      }

      const copyBtn = e.target.closest("[data-md-copy-code]");
      if (copyBtn) {
        e.preventDefault();
        const codeEl = copyBtn.closest(".md-code-block")?.querySelector("pre code");
        const text = codeEl?.textContent || "";
        if (!text) return;
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
          }
          copyBtn.textContent = "Copiado!";
          copyBtn.classList.add("is-copied");
          clearTimeout(copyBtn._copyTimer);
          copyBtn._copyTimer = setTimeout(() => {
            copyBtn.textContent = "Copiar";
            copyBtn.classList.remove("is-copied");
          }, 1600);
        } catch {
          // ignore clipboard errors
        }
        return;
      }

      const img = e.target.closest("img");
      if (img && img.src && !window.getSelection()?.toString().trim()) {
        e.preventDefault();
        e.stopPropagation();
        const fig = img.closest("figure");
        const caption = fig?.querySelector("figcaption")?.textContent?.replace(/\s+/g, " ").trim() || "";
        window.dispatchEvent(
          new CustomEvent("releaf:open-lightbox", {
            detail: { src: img.currentSrc || img.src, alt: img.alt || "", caption },
          }),
        );
        return;
      }

      const mark = e.target.closest("mark.rf-highlight");
      if (mark?.dataset.annotId && !window.getSelection()?.toString().trim()) {
        window.dispatchEvent(
          new CustomEvent("releaf:open-annot", { detail: { id: mark.dataset.annotId, rect: mark.getBoundingClientRect() } }),
        );
      }
    });

    this.footnoteCloseBtn?.addEventListener("click", () => this.closeFootnotePopover());
    this.pageNotesBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.togglePageNotesPopover();
    });
    this.pageNotesCloseBtn?.addEventListener("click", () => this.closePageNotesPopover());
    document.addEventListener("pointerdown", (e) => {
      if (
        this.pageNotesPopover &&
        !this.pageNotesPopover.hidden &&
        !this.pageNotesPopover.contains(e.target) &&
        !e.target.closest("#reflowPageNotesBtn")
      ) {
        this.closePageNotesPopover();
      }
    });
    this.metricsBar?.addEventListener("click", () => {
      if (!isMobileViewport()) return;
      this._metricsCompactMode = this._metricsCompactMode === "book" ? "chapter" : "book";
      this.updateMetricsUI();
    });
    this.footnoteJumpBtn?.addEventListener("click", () => {
      const tgt = this._pendingFootnoteTarget;
      this.closeFootnotePopover();
    this.closePageNotesPopover();
      if (tgt) this.goToChapter(tgt.chapterIndex, tgt.anchorId, { recordJump: true });
    });
    document.addEventListener("pointerdown", (e) => {
      if (
        this.footnotePopover &&
        !this.footnotePopover.hidden &&
        !this.footnotePopover.contains(e.target) &&
        !e.target.closest("a[data-rf-anchor]")
      ) {
        this.closeFootnotePopover();
    this.closePageNotesPopover();
      }
    });

    this.prevBtn?.addEventListener("click", () => this.prev());
    this.nextBtn?.addEventListener("click", () => this.next());
    this.edgePrevBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.prev();
    });
    this.edgeNextBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.next();
    });

    this.content?.addEventListener(
      "load",
      (e) => {
        if (e.target?.tagName === "IMG" && S.doc?.isReflow) {
          if (this.isPaged()) {
            const anchor = !this._userScrolled && this._pendingTextOffset != null
              ? { textOffset: this._pendingTextOffset, scrollRatio: this._pendingScrollRatio || 0 }
              : this.captureReadingAnchor();
            this.measurePagedColumns({ keepIndex: false });
            this.restoreReadingAnchor(anchor);
            this.#syncEdgeButtons();
          } else {
            this.renderMarginComments();
          }
          this.updateMetricsUI();
        }
      },
      true,
    );

    // Mouse wheel / trackpad turns exactly 1 page per gesture in Paged mode
    this.viewport?.addEventListener(
      "wheel",
      (e) => {
        this._userScrolled = true;
        this._pendingScrollRatio = null;
        this._pendingTextOffset = null;
        if (!S.doc?.isReflow || !this.isPaged() || e.ctrlKey || e.metaKey) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(delta) < 1) return;
        e.preventDefault();
        const step = this._wheelGate.push(delta, performance.now());
        if (step > 0) this.next();
        else if (step < 0) this.prev();
      },
      { passive: false },
    );

    // Desktop Ctrl/Cmd + Wheel adjusts ebook font size instead of browser page zoom
    window.addEventListener(
      "wheel",
      (e) => {
        const ws = $("viewWorkspace");
        if (
          !(e.ctrlKey || e.metaKey) ||
          !ws ||
          ws.hidden ||
          S.mode !== "read" ||
          !S.doc?.isReflow
        ) {
          return;
        }
        e.preventDefault();
        if (Math.abs(e.deltaY) >= 40) {
          this._wheelZoomAccum = 0;
          this.onFontSizeDelta?.(e.deltaY < 0 ? 1 : -1);
          return;
        }
        this._wheelZoomAccum += e.deltaY;
        if (Math.abs(this._wheelZoomAccum) >= 24) {
          const dir = this._wheelZoomAccum < 0 ? 1 : -1;
          this._wheelZoomAccum = 0;
          this.onFontSizeDelta?.(dir);
        }
      },
      { passive: false },
    );

    // Mobile 2-finger pinch adjusts ebook font size smoothly (preview via CSS var, commit on touchend)
    this.reflowView?.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2 && S.mode === "read" && S.doc?.isReflow) {
          e.preventDefault();
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
          const activePrefs = getActiveReflowPrefs();
          this._pinchZoom = {
            startDist: Math.max(10, startDist),
            startSize: activePrefs.fontSize,
            targetSize: activePrefs.fontSize,
            anchor: this.captureReadingAnchor(),
          };
        }
      },
      { passive: false },
    );
    this.reflowView?.addEventListener(
      "touchmove",
      (e) => {
        if (!this._pinchZoom || e.touches.length !== 2) return;
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const ratio = dist / this._pinchZoom.startDist;
        const targetSize = clamp(Math.round(this._pinchZoom.startSize * ratio), 14, 28);
        if (targetSize !== this._pinchZoom.targetSize) {
          this._pinchZoom.targetSize = targetSize;
          if (!this._pinchRaf) {
            this._pinchRaf = requestAnimationFrame(() => {
              this._pinchRaf = 0;
              if (this._pinchZoom && this.reflowView) {
                this.reflowView.style.setProperty("--rf-font-size", `${this._pinchZoom.targetSize}px`);
              }
            });
          }
        }
      },
      { passive: false },
    );
    const endPinchZoom = (e) => {
      if (!this._pinchZoom) return;
      if (e.touches && e.touches.length >= 2) return;
      if (this._pinchRaf) {
        cancelAnimationFrame(this._pinchRaf);
        this._pinchRaf = 0;
      }
      const { targetSize, anchor } = this._pinchZoom;
      this._pinchZoom = null;
      const curFontSize = getActiveReflowPrefs().fontSize;
      if (targetSize !== curFontSize) {
        if (this.onFontSizeCommit) {
          this.onFontSizeCommit(targetSize, anchor);
        } else {
          this.onFontSizeDelta?.(targetSize - curFontSize);
        }
      } else if (this.reflowView) {
        this.reflowView.style.setProperty("--rf-font-size", `${curFontSize}px`);
      }
    };
    this.reflowView?.addEventListener("touchend", endPinchZoom, { passive: true });
    this.reflowView?.addEventListener("touchcancel", endPinchZoom, { passive: true });
    for (const evt of ["gesturestart", "gesturechange", "gestureend"]) {
      this.reflowView?.addEventListener(
        evt,
        (e) => {
          if (S.mode === "read" && S.doc?.isReflow) {
            e.preventDefault();
          }
        },
        { passive: false },
      );
    }

    // Track active text selection on pointerdown so clearing selection doesn't flip pages
    this.viewport?.addEventListener(
      "pointerdown",
      () => {
        this._hadSelectionOnDown = Boolean(window.getSelection()?.toString().trim());
      },
      { passive: true },
    );

    // Horizontal touch swipe turns pages in Paged mode (avoiding active selection gestures)
    this.viewport?.addEventListener(
      "touchstart",
      (e) => {
        this._userScrolled = true;
        this._pendingScrollRatio = null;
        this._pendingTextOffset = null;
        if (!S.doc?.isReflow || !this.isPaged() || e.touches.length !== 1) {
          this._touchStart = null;
          return;
        }
        if (window.getSelection()?.toString().trim()) {
          this._touchStart = null;
          return;
        }
        const t = e.touches[0];
        this._touchStart = { x: t.clientX, y: t.clientY, time: performance.now() };
      },
      { passive: true },
    );

    this.viewport?.addEventListener(
      "touchend",
      (e) => {
        const st = this._touchStart;
        this._touchStart = null;
        if (!st || !S.doc?.isReflow || !this.isPaged()) return;
        if (this._hadSelectionOnDown || window.getSelection()?.toString().trim()) return;
        const t = e.changedTouches?.[0];
        if (!t) return;
        const { dx, dy } = mapRotatedSwipe(t.clientX - st.x, t.clientY - st.y, S.ebookRotation || 0);
        const elapsed = performance.now() - st.time;
        if (elapsed < 650 && Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0) this.next();
          else this.prev();
        }
      },
      { passive: true },
    );

    this.viewport?.addEventListener(
      "scroll",
      () => {
        if (!S.doc?.isReflow) return;
        if (this.isPaged()) {
          const stride = Math.max(1, this.viewport.clientWidth);
          if (this._animatingPagedTarget !== null) {
            const targetLeft = this._animatingPagedTarget * stride;
            const arrived = Math.abs(this.viewport.scrollLeft - targetLeft) <= 3;
            const expired = performance.now() > this._animatingUntil;
            if (!arrived && !expired) {
              return;
            }
            this._animatingPagedTarget = null;
            this._animatingUntil = 0;
          }
          this.pagedIndex = Math.max(0, Math.round(this.viewport.scrollLeft / stride));
          this.#syncEdgeButtons();
          this.#syncRunningHeader();
        } else {
          this.#maybePreloadNextChapter();
          if (S.doc?.kind === "md" && this.onActiveHeadingChange && !this._headingSpyRaf) {
            this._headingSpyRaf = requestAnimationFrame(() => {
              this._headingSpyRaf = 0;
              const nextId = this.#findActiveMarkdownAnchor();
              if (nextId !== this._activeHeadingId) {
                this._activeHeadingId = nextId;
                this.onActiveHeadingChange?.(nextId);
              }
            });
          }
        }
        this.updateMetricsUI();
        this.onChapterChange?.(S.chapterIndex);
        clearTimeout(this._scrollTimer);
        this._scrollTimer = setTimeout(() => {
          this.onProgressSave?.(this.getProgressState());
        }, 250);
      },
      { passive: true },
    );

    this.viewport?.addEventListener("click", (e) => {
      if (!S.doc?.isReflow) return;
      if (!this.isPaged()) return;
      if (this._hadSelectionOnDown) {
        this._hadSelectionOnDown = false;
        return;
      }
      if (window.getSelection()?.toString().trim()) return;
      if (e.target.closest("a, button, img, mark.rf-highlight, .reflow-margin-card, .footnote-popover, input, select, .rf-scroll-wrap")) return;

      const rect = this.viewport.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
      const axisPos = mapRotatedAxis(relX, relY, S.ebookRotation || 0);
      const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
      const action = resolvePagedTapAction(axisPos, getActiveReflowPrefs().tapMode || "standard", isCoarse);
      if (action === "prev") this.prev();
      else if (action === "next") this.next();
    });

    // Reading ruler (optional focus band following pointer/touch)
    this.reflowView?.addEventListener(
      "pointermove",
      (e) => {
        if (!getActiveReflowPrefs().readingRuler || !this.readingRuler || this.readingRuler.hidden) return;
        const rect = this.reflowView.getBoundingClientRect();
        const y = clamp(e.clientY - rect.top, 20, Math.max(20, rect.height - 20));
        this.readingRuler.style.setProperty("--ruler-y", `${Math.round(y)}px`);
      },
      { passive: true },
    );

    window.addEventListener(
      "resize",
      debounce(() => {
        if (!S.doc?.isReflow) return;
        const anchor = this.captureReadingAnchor();
        this.closeFootnotePopover();
    this.closePageNotesPopover();
        this.#syncSpreadClass();
        if (this.isPaged()) {
          this.measurePagedColumns({ keepIndex: false });
          this.restoreReadingAnchor(anchor);
          this.#syncEdgeButtons();
        }
        this.updateMetricsUI();
        this.renderMarginComments();
      }, 160),
    );
  }

  isPaged() {
    return isEbookPaged(getActiveReflowPrefs());
  }

  isSpreadActive() {
    if (getActiveReflowPrefs().layout !== "spread") return false;
    const w = this.viewport?.clientWidth || window.innerWidth;
    return w >= EBOOK_SPREAD_MIN_WIDTH;
  }

  #syncSpreadClass() {
    const spread = this.isSpreadActive();
    this.reflowView?.classList.toggle("is-spread-mode", spread);
    this.viewport?.classList.toggle("is-spread", spread);
  }

  open(doc, savedState = null) {
    const rawIdx =
      typeof savedState?.chapterIndex === "number"
        ? savedState.chapterIndex
        : typeof savedState?.page === "number"
          ? savedState.page - 1
          : 0;
    const chIdx = clamp(rawIdx, 0, Math.max(0, doc.chapters.length - 1));
    this.clearJumpHistory();
    this._lastLayout = getActiveReflowPrefs().layout;
    this._lastRotation = S.ebookRotation || 0;
    this.applyPreferences({ skipAnchorRestore: true });
    return this.renderChapter(chIdx, {
      scrollRatio: typeof savedState?.scrollRatio === "number" ? savedState.scrollRatio : 0,
      textOffset: typeof savedState?.textOffset === "number" ? savedState.textOffset : null,
    });
  }

  clear() {
    this._renderSeq++;
    this._renderPromise = null;
    revokeVaultBlobUrls();
    if (this.content) {
      this.content.innerHTML = "";
      this.content.removeAttribute("lang");
    }
    if (this.readingRuler) this.readingRuler.hidden = true;
    if (this.chapterMeta) {
      this.chapterMeta.replaceChildren();
      this.chapterMeta.hidden = false;
    }
    if (this.runningHeader) {
      this.runningHeader.replaceChildren();
      this.runningHeader.hidden = true;
    }
    if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
    if (this.marginComments) {
      this.marginComments.innerHTML = "";
      this.marginComments.hidden = true;
    }
    if (this.pinsLayer) this.pinsLayer.innerHTML = "";
    this.reflowView?.classList.remove("has-margin-comments", "is-paged-mode", "is-spread-mode", "md-hide-properties", "md-folding-enabled", "md-accordion-mode");
    this.viewport?.classList.remove("is-paged", "is-spread");
    if (this.reflowView) {
      this.reflowView.dataset.rotation = "0";
      this.reflowView.dataset.docKind = "";
    }
    if (this.edgePrevBtn) this.edgePrevBtn.hidden = true;
    if (this.edgeNextBtn) this.edgeNextBtn.hidden = true;
    if (this.metricsBar) this.metricsBar.textContent = "";
    this.closeFootnotePopover();
    this.closePageNotesPopover();
    if (this.pageNotesBtn) this.pageNotesBtn.hidden = true;
    this.clearJumpHistory();
    this._wheelGate.reset();
    this.pagedIndex = 0;
    this.pagedTotal = 1;
    this._pendingScrollRatio = null;
    this._pendingTextOffset = null;
    this._userScrolled = false;
    this._animatingPagedTarget = null;
    this._animatingUntil = 0;
    this._preloadedNextIdx = -1;
    this._lastLayout = null;
    this._lastRotation = 0;
    clearTimeout(this._fadeTimer);
    this.article?.classList.remove("is-chapter-turning");
  }

  clearJumpHistory() {
    this.jumpHistory = [];
    this.onJumpHistoryChange?.(this.jumpHistory);
  }

  recordJumpFrom(customEntry = null) {
    if (!S.doc?.isReflow) return;
    const entry = customEntry || (() => {
      const st = this.getProgressState();
      const anchor = this.captureReadingAnchor();
      const ch = S.doc.chapters[S.chapterIndex];
      const base = `Cap. ${S.chapterIndex + 1}`;
      const pageSuffix = this.isPaged() && this.pagedTotal > 1 ? ` · ${this.pagedIndex + 1}/${this.pagedTotal}` : "";
      return {
        chapterIndex: S.chapterIndex,
        scrollRatio: st.scrollRatio || 0,
        textOffset: anchor?.textOffset ?? null,
        label: ch?.title ? `${base}${pageSuffix}` : base,
      };
    })();
    this.jumpHistory = pushJumpHistoryItem(this.jumpHistory, entry);
    this.onJumpHistoryChange?.(this.jumpHistory);
  }

  jumpBack() {
    if (!S.doc?.isReflow || !this.jumpHistory.length) return false;
    const target = this.jumpHistory.pop();
    this.onJumpHistoryChange?.(this.jumpHistory);
    if (!target) return false;
    this.goToChapter(target.chapterIndex, "", {
      scrollRatio: target.scrollRatio || 0,
      textOffset: typeof target.textOffset === "number" ? target.textOffset : null,
    });
    return true;
  }

  #getNodeTextOffset(targetNode, nodeOffset = 0) {
    if (!this.content || !targetNode) return 0;
    const walker = document.createTreeWalker(this.content, NodeFilter.SHOW_TEXT);
    let total = 0;
    let node;
    while ((node = walker.nextNode())) {
      if (node === targetNode) {
        return total + Math.max(0, Math.min(node.nodeValue?.length || 0, nodeOffset));
      }
      total += node.nodeValue?.length || 0;
    }
    return 0;
  }

  #findTextOffsetForElement(elNode) {
    if (!this.content || !elNode) return 0;
    const walker = document.createTreeWalker(elNode, NodeFilter.SHOW_TEXT);
    const firstText = walker.nextNode();
    if (!firstText) return 0;
    return this.#getNodeTextOffset(firstText, 0);
  }

  #getRangeForTextOffset(charOffset) {
    if (!this.content) return null;
    const target = Math.max(0, Math.round(Number(charOffset) || 0));
    const walker = document.createTreeWalker(this.content, NodeFilter.SHOW_TEXT);
    let cursor = 0;
    let lastNode = null;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.nodeValue?.length || 0;
      if (len === 0) continue;
      lastNode = node;
      if (cursor + len > target) {
        const range = document.createRange();
        const start = target - cursor;
        range.setStart(node, start);
        range.setEnd(node, Math.min(len, start + 1));
        return { range, node, localOffset: start };
      }
      cursor += len;
    }
    if (lastNode) {
      const range = document.createRange();
      const len = lastNode.nodeValue?.length || 0;
      range.setStart(lastNode, Math.max(0, len - 1));
      range.setEnd(lastNode, len);
      return { range, node: lastNode, localOffset: Math.max(0, len - 1) };
    }
    return null;
  }

  #getSnippetFromOffset(charOffset, maxLen = 76) {
    if (!this.content) return "";
    const fullText = this.content.textContent || "";
    const start = clamp(Math.round(Number(charOffset) || 0), 0, fullText.length);
    const raw = fullText.slice(start, start + maxLen * 2).replace(/\s+/g, " ").trim();
    if (!raw) return "";
    return raw.length > maxLen ? `${raw.slice(0, maxLen).trim()}…` : raw;
  }

  captureReadingAnchor() {
    if (!S.doc?.isReflow || !this.content || !this.viewport) {
      return { chapterIndex: S.chapterIndex, textOffset: 0, scrollRatio: 0 };
    }
    const progress = this.getProgressState();
    const vpRect = this.viewport.getBoundingClientRect();
    if (!vpRect.width || !vpRect.height) {
      return { chapterIndex: S.chapterIndex, textOffset: 0, scrollRatio: progress.scrollRatio };
    }
    const blocks = this.content.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, table, figure");
    const rot = S.ebookRotation || 0;
    const paged = this.isPaged();
    let bestEl = null;

    if (paged) {
      // Find first block intersecting the visible viewport area along the reading axis
      for (const blk of blocks) {
        if (!blk.textContent?.trim()) continue;
        const r = blk.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const intersects =
          r.right > vpRect.left + 8 &&
          r.left < vpRect.right - 8 &&
          r.bottom > vpRect.top + 8 &&
          r.top < vpRect.bottom - 8;
        if (intersects) {
          bestEl = blk;
          break;
        }
      }
      // If a single long paragraph spans columns, sample caret position inside the actual visible text area
      if (bestEl && document.caretRangeFromPoint && rot === 0) {
        const contentRect = this.content.getBoundingClientRect();
        const sampleLeft = Math.max(vpRect.left, contentRect.left);
        const sampleTop = Math.max(vpRect.top, contentRect.top);
        const sampleX = Math.min(vpRect.right - 16, sampleLeft + 16);
        const sampleY = Math.min(vpRect.bottom - 16, sampleTop + 20);
        const caret = document.caretRangeFromPoint(sampleX, sampleY);
        if (caret && this.content.contains(caret.startContainer) && caret.startContainer.nodeType === 3) {
          const cr = caret.getBoundingClientRect?.();
          const inView =
            cr &&
            cr.left >= vpRect.left - 8 &&
            cr.left < vpRect.right - 4 &&
            cr.top >= vpRect.top - 8 &&
            cr.top < vpRect.bottom - 4;
          if (inView) {
            return {
              chapterIndex: S.chapterIndex,
              textOffset: this.#getNodeTextOffset(caret.startContainer, caret.startOffset),
              scrollRatio: progress.scrollRatio,
            };
          }
        }
      }
    } else {
      for (const blk of blocks) {
        if (!blk.textContent?.trim()) continue;
        const r = blk.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (rot === 0) {
          if (r.bottom > vpRect.top + 12) {
            bestEl = blk;
            break;
          }
        } else if (
          r.right > vpRect.left + 8 &&
          r.left < vpRect.right - 8 &&
          r.bottom > vpRect.top + 8 &&
          r.top < vpRect.bottom - 8
        ) {
          bestEl = blk;
          break;
        }
      }
    }

    const textOffset = bestEl ? this.#findTextOffsetForElement(bestEl) : 0;
    return {
      chapterIndex: S.chapterIndex,
      textOffset,
      scrollRatio: progress.scrollRatio,
    };
  }

  restoreReadingAnchor(anchor, { smooth = false } = {}) {
    if (!anchor || !this.viewport || !S.doc?.isReflow) return;
    if (typeof anchor.textOffset === "number" && anchor.textOffset > 0 && this.content?.textContent?.length) {
      this.scrollToTextOffset(anchor.textOffset, { smooth });
      return;
    }
    const ratio = clamp(Number(anchor.scrollRatio) || 0, 0, 1);
    if (this.isPaged()) {
      const targetCol = Math.round(ratio * Math.max(0, this.pagedTotal - 1));
      this.goToPagedColumn(targetCol, smooth);
    } else {
      const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
      this.viewport.scrollTo({
        top: Math.round(maxScroll * ratio),
        behavior: smooth ? "smooth" : "instant",
      });
    }
  }

  scrollToTextOffset(textOffset, { smooth = false } = {}) {
    if (!this.content || !this.viewport) return false;
    const found = this.#getRangeForTextOffset(textOffset);
    if (!found) return false;
    const { range, node } = found;
    if (this.isPaged()) {
      const stride = Math.max(1, this.viewport.clientWidth);
      if (S.ebookRotation) {
        const elTarget = node.parentElement;
        elTarget?.scrollIntoView({ behavior: "instant", block: "nearest", inline: "start" });
        const snapped = Math.round(this.viewport.scrollLeft / stride);
        this.goToPagedColumn(snapped, smooth);
      } else {
        const rect = range.getClientRects()[0] || node.parentElement?.getBoundingClientRect();
        if (!rect) return false;
        const vpRect = this.viewport.getBoundingClientRect();
        const absLeft = rect.left - vpRect.left + this.viewport.scrollLeft;
        const col = Math.floor(Math.max(0, absLeft + 2) / stride);
        this.goToPagedColumn(col, smooth);
      }
      return true;
    }
    if (S.ebookRotation) {
      node.parentElement?.scrollIntoView({ behavior: smooth ? "smooth" : "instant", block: "start" });
      return true;
    }
    const rect = range.getClientRects()[0] || node.parentElement?.getBoundingClientRect();
    if (!rect) return false;
    const vpRect = this.viewport.getBoundingClientRect();
    const targetTop = rect.top - vpRect.top + this.viewport.scrollTop - 24;
    this.viewport.scrollTo({
      top: Math.max(0, Math.round(targetTop)),
      behavior: smooth ? "smooth" : "instant",
    });
    return true;
  }

  applyPreferences({ skipAnchorRestore = false, explicitAnchor = null } = {}) {
    if (!this.reflowView) return;
    const hasDoc = Boolean(S.doc?.isReflow);
    const shouldRestore = hasDoc && !skipAnchorRestore && Boolean(this.content?.innerHTML);
    const anchor = explicitAnchor || (shouldRestore ? this.captureReadingAnchor() : null);

    const p = getActiveReflowPrefs();
    const isMd = S.doc?.kind === "md";
    const isTextDoc = isTextReflowKind(S.doc?.kind);
    const isPaged = this.isPaged();
    const PARAGRAPH_GAP_MAP = { compact: "0.38em", normal: "1.0em", airy: "1.45em" };
    this.reflowView.dataset.docKind = S.doc?.kind || "";
    this.reflowView.style.setProperty("--rf-font-family", FONT_STACKS[p.font] || FONT_STACKS.serif);
    this.reflowView.style.setProperty("--rf-font-size", `${clamp(Number(p.fontSize) || 18, 14, 28)}px`);
    this.reflowView.style.setProperty("--rf-line-height", String(clamp(Number(p.lineHeight) || 1.7, 1.3, 2.2)));
    this.reflowView.style.setProperty("--rf-max-width", resolveReflowMaxWidth(p.width, p.customWidthPx, { isPaged }));
    this.reflowView.style.setProperty("--rf-text-align", p.align === "justify" ? "justify" : "left");
    this.reflowView.style.setProperty("--rf-para-gap", PARAGRAPH_GAP_MAP[p.paragraphSpacing] || PARAGRAPH_GAP_MAP.normal);
    this.reflowView.style.setProperty("--rf-text-indent", !isTextDoc && p.firstLineIndent ? "1.45em" : "0");
    this.reflowView.style.setProperty("--rf-hyphens", p.hyphenate !== false ? "auto" : "none");
    this.reflowView.classList.toggle("rf-original-styles", !isTextDoc && p.preserveStyles !== false);
    this.reflowView.classList.toggle("rf-dim-images-dark", p.dimImagesDark !== false);
    this.reflowView.classList.toggle("rf-invert-images-dark", Boolean(p.invertImagesDark));
    this.reflowView.classList.toggle("rf-has-indent", !isTextDoc && Boolean(p.firstLineIndent));
    this.reflowView.classList.toggle("rf-dialogue-style", !isTextDoc && Boolean(p.dialogueStyle));
    this.reflowView.classList.toggle("md-hide-properties", isMd && p.showProperties === false);
    this.reflowView.classList.toggle("md-folding-enabled", isMd && p.foldHeadings !== false);
    if (!isTextDoc && p.dialogueStyle && hasDoc && this.content) {
      this.#annotateDialogueParagraphs();
    }
    if (isMd && p.foldHeadings === false && this.content) {
      this.setAllMarkdownSectionsFolded(false);
    }
    if (this.readingRuler) {
      this.readingRuler.hidden = !hasDoc || !p.readingRuler;
    }
    if (this.content && hasDoc) {
      if (S.doc.language) this.content.setAttribute("lang", S.doc.language);
      else this.content.removeAttribute("lang");
    }

    const effectiveRotation = isTextDoc ? 0 : S.ebookRotation || 0;
    this.reflowView.dataset.rotation = String(effectiveRotation);
    this.reflowView.classList.toggle("is-paged-mode", isPaged);
    this.viewport?.classList.toggle("is-paged", isPaged);
    this.#syncSpreadClass();
    if (this.footerNav) {
      this.footerNav.hidden = isPaged || (isMd && (S.doc?.chapters?.length || 1) <= 1);
    }
    if (this.edgePrevBtn) this.edgePrevBtn.hidden = !isPaged;
    if (this.edgeNextBtn) this.edgeNextBtn.hidden = !isPaged;
    this._wheelGate.reset();
    this._lastLayout = p.layout;
    this._lastRotation = effectiveRotation;

    if (hasDoc) {
      this.#syncRunningHeader();
      requestAnimationFrame(() => {
        this.#syncSpreadClass();
        if (isPaged) {
          this.measurePagedColumns({ keepIndex: !shouldRestore });
        } else {
          this.pagedIndex = 0;
          this.pagedTotal = 1;
          if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
          if (this.viewport) this.viewport.scrollLeft = 0;
        }
        if (shouldRestore && anchor) {
          this.restoreReadingAnchor(anchor, { smooth: false });
        }
        this.#syncEdgeButtons();
        this.#syncRunningHeader();
        this.updateMetricsUI();
        this.renderMarginComments();
        this.onChapterChange?.(S.chapterIndex);
      });
    }
  }

  #waitForChapterImages(timeoutMs = 600) {
    if (!this.content) return Promise.resolve();
    const pending = [...this.content.querySelectorAll("img")].filter((img) => !img.complete);
    if (!pending.length) return Promise.resolve();
    const waiters = pending.map((img) => {
      if (typeof img.decode === "function") {
        return img.decode().catch(() => {});
      }
      return new Promise((resolve) => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
      });
    });
    return Promise.race([
      Promise.allSettled(waiters),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  #triggerChapterFade() {
    if (!this.article) return;
    clearTimeout(this._fadeTimer);
    this.article.classList.add("is-chapter-turning");
    this._fadeTimer = setTimeout(() => {
      this.article?.classList.remove("is-chapter-turning");
    }, 150);
  }

  #maybePreloadNextChapter() {
    if (!S.doc?.isReflow || !this.viewport || this.isPaged()) return;
    const nextIdx = S.chapterIndex + 1;
    if (nextIdx >= S.doc.chapters.length || this._preloadedNextIdx === nextIdx) return;
    const maxScroll = Math.max(1, this.viewport.scrollHeight - this.viewport.clientHeight);
    if (this.viewport.scrollTop >= maxScroll * 0.65) {
      this._preloadedNextIdx = nextIdx;
      const ch = S.doc.chapters[nextIdx];
      if (ch && ch.html === null) {
        S.doc.loadChapter?.(nextIdx).catch(() => {});
      }
    }
  }

  renderChapter(index, opts = {}) {
    if (!S.doc?.isReflow || !this.content) return Promise.resolve(false);
    const chapters = S.doc.chapters;
    const prevChapter = S.chapterIndex;
    const chIdx = clamp(Number(index) || 0, 0, Math.max(0, chapters.length - 1));
    if (opts.recordJump && (chIdx !== prevChapter || opts.anchorId || typeof opts.scrollRatio === "number" || typeof opts.textOffset === "number")) {
      this.recordJumpFrom();
    }
    S.chapterIndex = chIdx;
    S.readPage = chIdx + 1;

    const seq = ++this._renderSeq;
    this._userScrolled = false;
    this._pendingScrollRatio =
      typeof opts.scrollRatio === "number" && opts.scrollRatio > 0
        ? clamp(opts.scrollRatio, 0, 1)
        : null;
    this._pendingTextOffset = typeof opts.textOffset === "number" ? Math.max(0, opts.textOffset) : null;
    this._wheelGate.reset();

    const run = async () => {
      const loaded = await S.doc.loadChapter?.(chIdx);
      if (seq !== this._renderSeq || !S.doc?.isReflow) return false;

      this.closeFootnotePopover();
    this.closePageNotesPopover();
      const chapter = loaded || chapters[chIdx];
      const isMd = S.doc?.kind === "md";
      this.#renderChapterMeta(chapter, chIdx, chapters.length);
      this.content.innerHTML = chapter?.html || "";
      if (!isMd) {
        this.#annotateDialogueParagraphs();
      } else {
        revokeVaultBlobUrls();
        this.#attachMarkdownHeadingFolds();
        await this.#resolveMarkdownVaultAndEmbeds(seq);
        if (seq !== this._renderSeq || !S.doc?.isReflow) return false;
        if (S.doc?.hasMath || this.content.querySelector("[data-math-tex]")) {
          await this.#renderMarkdownMath();
          if (seq !== this._renderSeq || !S.doc?.isReflow) return false;
        }
        if (S.doc?.hasMermaid || this.content.querySelector('[data-md-mermaid="1"]')) {
          await this.#renderMarkdownMermaid(seq);
          if (seq !== this._renderSeq || !S.doc?.isReflow) return false;
        }
      }
      if (
        S.doc?.isBuiltInGuide ||
        new Set([
          "Manual-do-Releaf.md",
          "Guia-Rapido-Releaf.md",
          "Estante-e-Organizacao.md",
          "Leitura-e-Aparencia.md",
          "Anotacoes-e-Estudo.md",
          "Markdown-e-Notas.md",
          "Guia-Pasta-de-Notas.md",
          "Exemplo-Nota-Conectada.md",
          "Ferramentas-PDF.md",
          "Guia-Nuvem-e-Drive.md",
          "Arquivos-Backup-e-Privacidade.md",
          "Atalhos-e-Duvidas.md",
        ]).has(S.doc?.name || "")
      ) {
        this.#decorateGuideActionLinks();
      }
      if (this.pinsLayer) this.pinsLayer.innerHTML = "";

      if (opts.transition && this.isPaged()) {
        this.#triggerChapterFade();
      }

      this.#syncFooterButtons(chIdx, chapters.length);
      this._animatingPagedTarget = null;
      this._animatingUntil = 0;
      this.pagedIndex = 0;
      if (this.viewport) {
        this.viewport.scrollTo({ left: 0, top: 0, behavior: "instant" });
      }
      this.renderChapterAnnotations({ remeasure: false });

      const isPaged = this.isPaged();
      this.onBeforeScrollJump?.();

      // Wait one animation frame for DOM & column layout
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (seq !== this._renderSeq || !S.doc?.isReflow || !this.viewport) return false;

      this.#syncSpreadClass();
      if (isPaged) {
        this.measurePagedColumns({ keepIndex: false });
        if (opts.anchorId) {
          this.scrollToAnchor(opts.anchorId, { smooth: false });
        } else if (opts.atEnd) {
          this.goToPagedColumn(this.pagedTotal - 1, false);
        } else if (typeof opts.textOffset === "number" && opts.textOffset > 0) {
          this.scrollToTextOffset(opts.textOffset, { smooth: false });
        } else if (typeof opts.scrollRatio === "number" && opts.scrollRatio > 0) {
          const targetCol = Math.round(clamp(opts.scrollRatio, 0, 1) * Math.max(0, this.pagedTotal - 1));
          this.goToPagedColumn(targetCol, false);
        } else {
          this.goToPagedColumn(0, false);
        }
      } else {
        if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
        if (opts.anchorId) {
          this.scrollToAnchor(opts.anchorId, { smooth: false });
        } else if (opts.atEnd) {
          const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
          this.viewport.scrollTo({ top: maxScroll, behavior: "instant" });
        } else if (typeof opts.textOffset === "number" && opts.textOffset > 0) {
          this.scrollToTextOffset(opts.textOffset, { smooth: false });
        } else if (typeof opts.scrollRatio === "number" && opts.scrollRatio > 0) {
          const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
          this.viewport.scrollTo({ top: Math.round(maxScroll * clamp(opts.scrollRatio, 0, 1)), behavior: "instant" });
        } else {
          this.viewport.scrollTo({ top: 0, behavior: "instant" });
        }
        this.renderMarginComments();
      }

      // Now run post-render hooks (e.g. search highlight) AFTER columns & scrollLeft are settled
      this.onAfterRender?.();

      this.#syncEdgeButtons();
      this.#syncRunningHeader();
      this.updateMetricsUI();
      this.onChapterChange?.(chIdx);
      this.onProgressSave?.(this.getProgressState());

      // Settle internal images in background (bounded) and re-sync paged columns if needed
      const hasPendingImgs = [...this.content.querySelectorAll("img")].some((img) => !img.complete);
      if (hasPendingImgs) {
        await this.#waitForChapterImages(650);
        if (seq !== this._renderSeq || !S.doc?.isReflow || !this.viewport) return false;
        if (this.isPaged()) {
          const hadUserScroll = this._userScrolled;
          const anchor = hadUserScroll ? this.captureReadingAnchor() : null;
          this.measurePagedColumns({ keepIndex: false });
          if (hadUserScroll && anchor) {
            this.restoreReadingAnchor(anchor, { smooth: false });
          } else if (opts.atEnd) {
            this.goToPagedColumn(this.pagedTotal - 1, false);
          } else if (typeof this._pendingTextOffset === "number" && this._pendingTextOffset > 0) {
            this.scrollToTextOffset(this._pendingTextOffset, { smooth: false });
          } else if (this._pendingScrollRatio) {
            const targetCol = Math.round(this._pendingScrollRatio * Math.max(0, this.pagedTotal - 1));
            this.goToPagedColumn(targetCol, false);
          } else {
            this.goToPagedColumn(this.pagedIndex, false);
          }
          this.#syncEdgeButtons();
          this.#syncRunningHeader();
          this.updateMetricsUI();
        }
      }

      if ((this._pendingScrollRatio || this._pendingTextOffset != null) && document.fonts?.ready) {
        document.fonts.ready.then(() => {
          if (seq !== this._renderSeq || this._userScrolled || !this.viewport) return;
          if (this.isPaged()) {
            this.measurePagedColumns({ keepIndex: false });
            if (typeof this._pendingTextOffset === "number" && this._pendingTextOffset > 0) {
              this.scrollToTextOffset(this._pendingTextOffset, { smooth: false });
            } else if (this._pendingScrollRatio) {
              const targetCol = Math.round(this._pendingScrollRatio * Math.max(0, this.pagedTotal - 1));
              this.goToPagedColumn(targetCol, false);
            }
          } else if (typeof this._pendingTextOffset === "number" && this._pendingTextOffset > 0) {
            this.scrollToTextOffset(this._pendingTextOffset, { smooth: false });
          } else if (this._pendingScrollRatio) {
            const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
            this.viewport.scrollTo({ top: Math.round(maxScroll * this._pendingScrollRatio), behavior: "instant" });
          }
          this.updateMetricsUI();
          this.#syncRunningHeader();
        });
      }

      return true;
    };

    this._renderPromise = run();
    return this._renderPromise;
  }

  closeFootnotePopover() {
    if (this.footnotePopover) this.footnotePopover.hidden = true;
    this._pendingFootnoteTarget = null;
  }

  closePageNotesPopover() {
    if (this.pageNotesPopover) this.pageNotesPopover.hidden = true;
  }

  togglePageNotesPopover() {
    if (!this.pageNotesPopover) return;
    if (!this.pageNotesPopover.hidden) {
      this.closePageNotesPopover();
      return;
    }
    this.#renderPageNotesPopover();
    this.pageNotesPopover.hidden = false;
  }

  #getVisiblePageNotes() {
    if (!this.content || !this.viewport || !S.doc?.isReflow) return [];
    const commented = S.annotations
      .filter((a) => a.chapterIndex === S.chapterIndex && (a.comment || a.note)?.trim())
      .sort((a, b) => (a.startOffset ?? 0) - (b.startOffset ?? 0));
    if (!commented.length) return [];
    const vpRect = this.viewport.getBoundingClientRect();
    const visible = [];
    for (const annot of commented) {
      const mark = this.content.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(annot.id)}"]`);
      if (!mark) continue;
      const r = mark.getBoundingClientRect();
      const inView =
        r.right > vpRect.left + 4 &&
        r.left < vpRect.right - 4 &&
        r.bottom > vpRect.top + 4 &&
        r.top < vpRect.bottom - 4;
      if (inView) visible.push({ annot, mark });
    }
    return visible;
  }

  #renderPageNotesPopover() {
    if (!this.pageNotesList) return;
    this.pageNotesList.replaceChildren();
    const items = this.#getVisiblePageNotes();
    if (!items.length) {
      this.pageNotesList.appendChild(el("li", "outline-empty", "Nenhuma nota visível nesta página."));
      return;
    }
    for (const { annot, mark } of items) {
      const li = el("li", "page-notes-item");
      const btn = el("button", "page-notes-jump");
      btn.type = "button";
      const style = resolveAnnotStyle(annot);
      btn.style.setProperty("--annot-color", style.stroke);
      const q = annot.quote ? `“${annot.quote.slice(0, 64)}${annot.quote.length > 64 ? "…" : ""}”` : "Nota";
      btn.append(
        el("span", "margin-card-quote", q),
        el("span", "margin-card-note", annot.comment || annot.note),
      );
      btn.onclick = () => {
        this.closePageNotesPopover();
        window.dispatchEvent(
          new CustomEvent("releaf:open-annot", { detail: { id: annot.id, rect: mark.getBoundingClientRect() } }),
        );
      };
      li.appendChild(btn);
      this.pageNotesList.appendChild(li);
    }
  }

  #syncPageNotesPill() {
    if (!this.pageNotesBtn) return;
    const isWideScroll = window.innerWidth >= 1280 && !this.isPaged() && !S.ebookRotation;
    if (!S.doc?.isReflow || isWideScroll) {
      this.pageNotesBtn.hidden = true;
      this.closePageNotesPopover();
      return;
    }
    const items = this.#getVisiblePageNotes();
    if (!items.length) {
      this.pageNotesBtn.hidden = true;
      this.closePageNotesPopover();
      return;
    }
    this.pageNotesBtn.hidden = false;
    this.pageNotesBtn.textContent =
      items.length === 1 ? "1 nota nesta pág." : `${items.length} notas nesta pág.`;
  }

  async #tryOpenFootnote(link, targetCh, anchorId) {
    if (!this.footnotePopover || !this.footnoteBody || !this.reflowView || !anchorId) return false;
    const clean = anchorId.replace(/^#/, "");
    let root = null;
    if (targetCh === S.chapterIndex) {
      root = this.content;
    } else {
      await S.doc?.loadChapter?.(targetCh);
      const chHtml = S.doc?.chapters?.[targetCh]?.html;
      if (!chHtml) return false;
      root = document.createElement("div");
      root.innerHTML = chHtml;
    }

    const esc = CSS.escape(clean);
    let targetEl = root.querySelector(`[id="${esc}"], a[name="${esc}"]`);
    if (!targetEl) return false;

    const looksFootnote =
      link.dataset.rfNoteref === "1" ||
      /^(?:fn|ftn|note|nt|footnote|endnote|bib)[-_:]?\w*/i.test(clean) ||
      /footnote|endnote|rearnote/i.test(targetEl.getAttribute("data-rf-epub-type") || "") ||
      /footnote|endnote/i.test(targetEl.className || "");
    if (!looksFootnote) return false;

    if (!targetEl.textContent?.trim() || targetEl.tagName?.toLowerCase() === "a") {
      const container = targetEl.closest("aside, li, dd, p, div");
      if (container && container.textContent?.trim()) {
        targetEl = container;
      }
    }

    const clone = targetEl.cloneNode(true);
    for (const back of clone.querySelectorAll("a[href]")) {
      const txt = back.textContent?.trim() || "";
      if (txt.length <= 4 || /^[↑↩←]/.test(txt) || /back/i.test(back.className || "")) {
        back.remove();
      }
    }
    const text = clone.textContent?.replace(/\s+/g, " ").trim() || "";
    if (!text) return false;

    this.footnoteBody.textContent = text;
    this._pendingFootnoteTarget = { chapterIndex: targetCh, anchorId: clean };
    this.footnotePopover.hidden = false;

    const viewRect = this.reflowView.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    const popW = Math.min(360, viewRect.width - 24);
    this.footnotePopover.style.width = `${popW}px`;
    const popH = this.footnotePopover.offsetHeight || 120;

    let left;
    let top;
    if (S.ebookRotation) {
      left = Math.round((viewRect.width - popW) / 2);
      top = clamp(Math.round(viewRect.height - popH - 64), 16, Math.max(16, viewRect.height - popH - 16));
    } else {
      left = clamp(
        linkRect.left + linkRect.width / 2 - viewRect.left - popW / 2,
        12,
        Math.max(12, viewRect.width - popW - 12),
      );
      const spaceBelow = viewRect.bottom - linkRect.bottom;
      top =
        spaceBelow >= popH + 18
          ? linkRect.bottom - viewRect.top + 8
          : clamp(linkRect.top - viewRect.top - popH - 8, 12, Math.max(12, viewRect.height - popH - 12));
    }
    this.footnotePopover.style.left = `${Math.round(left)}px`;
    this.footnotePopover.style.top = `${Math.round(top)}px`;
    return true;
  }

  getReadingMetrics() {
    if (!S.doc?.isReflow || !this.viewport) {
      return { bookPct: 0, minsLeft: 0, bookMinsLeft: 0, isMultiChapter: false, label: "" };
    }
    const ch = S.doc.chapters[S.chapterIndex] || { wordCount: 0, wordStart: 0 };
    const totalWords = Math.max(0, S.doc.totalWords || 0);
    let readFrac = 0;
    let remFrac = 1;

    if (this.isPaged()) {
      const tot = Math.max(1, this.pagedTotal);
      if (tot <= 1) {
        const isLastChapter = S.chapterIndex >= S.doc.chapters.length - 1;
        readFrac = isLastChapter ? 1 : 0;
        remFrac = isLastChapter ? 0 : 1;
      } else {
        readFrac = clamp(this.pagedIndex / (tot - 1), 0, 1);
        remFrac = 1 - readFrac;
      }
    } else {
      const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
      if (maxScroll <= 2) {
        const isSingle = S.doc.chapters.length <= 1;
        const isLastChapter = S.chapterIndex >= S.doc.chapters.length - 1;
        readFrac = isSingle || isLastChapter ? 1 : 0;
        remFrac = 1 - readFrac;
      } else {
        readFrac = clamp(this.viewport.scrollTop / maxScroll, 0, 1);
        remFrac = 1 - readFrac;
      }
    }

    return computeReflowReadingMetrics({
      chapterWords: ch.wordCount || 0,
      chapterWordStart: ch.wordStart || 0,
      totalWords,
      chapterIndex: S.chapterIndex,
      chapterCount: S.doc.chapters.length,
      readFrac,
      remFrac,
      compact: isMobileViewport(),
      compactMode: this._metricsCompactMode,
    });
  }

  updateMetricsUI() {
    if (!this.metricsBar || !S.doc?.isReflow) return;
    const m = this.getReadingMetrics();
    this.metricsBar.textContent = m.label;
    const interactive = Boolean(m.isMultiChapter && isMobileViewport());
    this.metricsBar.classList.toggle("is-interactive", interactive);
    this.#syncPageNotesPill();
    if (interactive) {
      this.metricsBar.title =
        this._metricsCompactMode === "book"
          ? "Toque para ver tempo do capítulo"
          : "Toque para ver tempo do livro";
    } else {
      this.metricsBar.removeAttribute("title");
    }
  }

  #syncRunningHeader() {
    if (!this.runningHeader) return;
    if (!S.doc?.isReflow || !this.isPaged()) {
      this.runningHeader.hidden = true;
      this.runningHeader.replaceChildren();
      return;
    }
    const ch = S.doc.chapters[S.chapterIndex];
    const isCoverOnly = !ch?.text?.trim() && /<img|<image/i.test(ch?.html || "");
    if (isCoverOnly) {
      this.runningHeader.hidden = true;
      this.runningHeader.replaceChildren();
      return;
    }
    this.runningHeader.hidden = false;
    this.runningHeader.replaceChildren();
    const bookLabel = (S.doc.title || "").trim();
    const chLabel = (ch?.title || `Capítulo ${S.chapterIndex + 1}`).trim();
    const leftText = bookLabel && bookLabel !== chLabel ? bookLabel : chLabel;
    const rightText = this.pagedTotal > 1 ? `p. ${this.pagedIndex + 1} de ${this.pagedTotal}` : `Cap. ${S.chapterIndex + 1}`;
    this.runningHeader.append(
      el("span", "rf-running-left", leftText),
      ...(bookLabel && bookLabel !== chLabel ? [el("span", "rf-running-center", chLabel)] : []),
      el("span", "rf-running-right", rightText),
    );
  }

  #renderChapterMeta(chapter, chIdx, total) {
    if (!this.chapterMeta) return;
    this.chapterMeta.replaceChildren();
    if (S.doc?.kind === "md" && total <= 1) {
      this.chapterMeta.hidden = true;
      return;
    }
    const isCoverOnly = !chapter?.text?.trim() && /<img|<image/i.test(chapter?.html || "");
    if (isCoverOnly) {
      this.chapterMeta.hidden = true;
      return;
    }
    this.chapterMeta.hidden = false;
    const bookLabel = (S.doc?.title || "").trim();
    const chLabel = (chapter?.title || `Capítulo ${chIdx + 1}`).trim();
    if (bookLabel && bookLabel !== chLabel) {
      this.chapterMeta.append(
        el("span", "rf-meta-book", bookLabel),
        el("span", "rf-meta-sep", "•"),
        el("span", "rf-meta-chapter", chLabel),
      );
    } else {
      this.chapterMeta.append(
        el("span", "rf-meta-book", chLabel),
        el("span", "rf-meta-sep", "•"),
      );
    }
    this.chapterMeta.append(el("span", "rf-meta-count", `Capítulo ${chIdx + 1} de ${total}`));
  }

  #annotateDialogueParagraphs() {
    if (!this.content) return;
    for (const node of this.content.querySelectorAll("p, div")) {
      if (node.tagName === "DIV") {
        // Only treat leaf text divs as paragraphs (skip layout wrappers)
        if (node.querySelector("p, div, h1, h2, h3, h4, h5, h6, ul, ol, table, blockquote, pre, figure")) {
          continue;
        }
      }
      if (node.closest("blockquote, pre, table, li, figcaption")) continue;
      const rawText = node.textContent || "";
      if (isSceneBreakText(rawText)) {
        node.setAttribute("data-rf-scenebreak", "1");
        node.removeAttribute("data-rf-dialogue");
        continue;
      }
      node.removeAttribute("data-rf-scenebreak");
      const kind = detectDialogueKind(rawText);
      if (kind) node.setAttribute("data-rf-dialogue", kind);
      else node.removeAttribute("data-rf-dialogue");
    }
  }

  #decorateGuideActionLinks() {
    if (!this.content) return;
    const ICONS = {
      topbar: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`,
      sidebar: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>`,
      appearance: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h6M7 4l-4 16M7 4l4 16M4.5 14h5M15 20v-7a3 3 0 0 1 6 0v7M15 16h6"/></svg>`,
      more: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none"/></svg>`,
      home: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
      "notes-folder": `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,
      cloud: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
      cmdk: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
      export: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
      backup: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`,
      join: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="8" height="16" rx="2"/><rect x="13" y="4" width="8" height="16" rx="2"/></svg>`,
      bookmark: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z"/></svg>`,
    };
    for (const a of this.content.querySelectorAll('a[data-rf-anchor^="releaf-action-"]')) {
      const action = (a.getAttribute("data-rf-anchor") || "").slice("releaf-action-".length);
      const markup = ICONS[action];
      if (!markup || a.querySelector("svg")) continue;
      a.insertAdjacentHTML("afterbegin", markup);
    }
  }

  #syncFooterButtons(chIdx, total) {
    if (this.prevBtn) this.prevBtn.disabled = chIdx <= 0;
    if (this.nextBtn) this.nextBtn.disabled = chIdx >= total - 1;
    if (this.posLabel) this.posLabel.textContent = `Capítulo ${chIdx + 1} de ${total}`;
  }

  #syncEdgeButtons() {
    const chTotal = S.doc?.chapters?.length || 1;
    const atStart = S.chapterIndex <= 0 && this.pagedIndex <= 0;
    const atEnd = S.chapterIndex >= chTotal - 1 && this.pagedIndex >= this.pagedTotal - 1;
    if (this.edgePrevBtn) this.edgePrevBtn.disabled = atStart;
    if (this.edgeNextBtn) this.edgeNextBtn.disabled = atEnd;
  }

  goToChapter(index, anchorId = "", opts = {}) {
    if (!S.doc?.isReflow) return Promise.resolve(false);
    const chIdx = clamp(Number(index) || 0, 0, S.doc.chapters.length - 1);
    if (chIdx === S.chapterIndex && !opts.forceRender && (anchorId || typeof opts.textOffset === "number" || typeof opts.scrollRatio === "number")) {
      this._userScrolled = true;
      this._pendingScrollRatio = null;
      this._pendingTextOffset = null;
      if (opts.recordJump) this.recordJumpFrom();
      if (anchorId) {
        this.scrollToAnchor(anchorId, { smooth: opts.smooth !== false });
      } else if (typeof opts.textOffset === "number") {
        this.scrollToTextOffset(opts.textOffset, { smooth: opts.smooth !== false });
      } else if (typeof opts.scrollRatio === "number") {
        const ratio = clamp(opts.scrollRatio, 0, 1);
        if (this.isPaged()) {
          const targetCol = Math.round(ratio * Math.max(0, this.pagedTotal - 1));
          this.goToPagedColumn(targetCol, opts.smooth !== false);
        } else if (this.viewport) {
          const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
          this.viewport.scrollTo({ top: Math.round(maxScroll * ratio), behavior: opts.smooth !== false ? "smooth" : "instant" });
        }
      }
      return Promise.resolve(true);
    }
    return this.renderChapter(chIdx, { ...opts, anchorId });
  }

  goToBookmark(bm) {
    if (!bm || !S.doc?.isReflow) return Promise.resolve(false);
    this.recordJumpFrom();
    const chIdx = clamp(Number(bm.chapterIndex ?? (bm.page - 1)) || 0, 0, Math.max(0, S.doc.chapters.length - 1));
    return this.goToChapter(chIdx, "", {
      textOffset: typeof bm.textOffset === "number" ? bm.textOffset : null,
      scrollRatio: Number(bm.scrollRatio) || 0,
      smooth: false,
    });
  }

  getCurrentBookmarkPosition() {
    if (!S.doc?.isReflow) return null;
    const ch = S.doc.chapters[S.chapterIndex];
    const st = this.getProgressState();
    const anchor = this.captureReadingAnchor();
    const textOffset = typeof anchor?.textOffset === "number" ? anchor.textOffset : 0;
    const snippet = this.#getSnippetFromOffset(textOffset, 76);
    return {
      chapterIndex: S.chapterIndex,
      page: S.chapterIndex + 1,
      pagedIndex: this.isPaged() ? this.pagedIndex : undefined,
      scrollRatio: st.scrollRatio || 0,
      textOffset,
      snippet,
      title: ch?.title || `Capítulo ${S.chapterIndex + 1}`,
      label: this.getPageStatusLabel() || `Cap. ${S.chapterIndex + 1}`,
    };
  }

  goToPage(pageNo, opts = {}) {
    return this.goToChapter((Number(pageNo) || 1) - 1, "", opts);
  }

  isAtDocumentEnd() {
    if (!S.doc?.isReflow) return false;
    const atLastCh = S.chapterIndex >= S.doc.chapters.length - 1;
    if (!atLastCh) return false;
    if (this.isPaged()) {
      return this.pagedIndex >= Math.max(0, this.pagedTotal - 1);
    }
    if (!this.viewport) return false;
    const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
    return maxScroll <= 8 || this.viewport.scrollTop >= maxScroll - 96;
  }

  next() {
    if (!S.doc?.isReflow) return;
    this._userScrolled = true;
    this._pendingScrollRatio = null;
    this._pendingTextOffset = null;
    if (this.isPaged()) {
      if (this.pagedIndex < this.pagedTotal - 1) {
        this.goToPagedColumn(this.pagedIndex + 1, true);
        return;
      }
    }
    if (S.chapterIndex < S.doc.chapters.length - 1) {
      this.renderChapter(S.chapterIndex + 1, { transition: true });
    }
  }

  prev() {
    if (!S.doc?.isReflow) return;
    this._userScrolled = true;
    this._pendingScrollRatio = null;
    this._pendingTextOffset = null;
    if (this.isPaged()) {
      if (this.pagedIndex > 0) {
        this.goToPagedColumn(this.pagedIndex - 1, true);
        return;
      }
    }
    if (S.chapterIndex > 0) {
      this.renderChapter(S.chapterIndex - 1, { atEnd: true, transition: true });
    }
  }

  measurePagedColumns({ keepIndex = true } = {}) {
    if (!this.viewport || !this.isPaged()) return;
    if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
    const stride = Math.max(1, this.viewport.clientWidth);
    const total = Math.max(1, Math.ceil((this.viewport.scrollWidth - 8) / stride));
    if (this.pagedSentinel) {
      this.pagedSentinel.style.left = `${total * stride - 1}px`;
    }
    this.pagedTotal = total;
    if (keepIndex) {
      this.pagedIndex = clamp(this.pagedIndex, 0, total - 1);
      this._animatingPagedTarget = null;
      this._animatingUntil = 0;
      this.viewport.scrollTo({ left: this.pagedIndex * stride, behavior: "instant" });
    } else {
      this.pagedIndex = clamp(this.pagedIndex, 0, total - 1);
    }
    this.#syncEdgeButtons();
    this.#syncRunningHeader();
  }

  goToPagedColumn(colIndex, smooth = true) {
    if (!this.viewport) return;
    const stride = Math.max(1, this.viewport.clientWidth);
    const nextIdx = clamp(colIndex, 0, Math.max(0, this.pagedTotal - 1));
    const targetLeft = nextIdx * stride;
    this.pagedIndex = nextIdx;
    if (smooth && Math.abs(this.viewport.scrollLeft - targetLeft) > 2) {
      this._animatingPagedTarget = nextIdx;
      this._animatingUntil = performance.now() + 500;
      this.viewport.scrollTo({ left: targetLeft, behavior: "smooth" });
    } else {
      this._animatingPagedTarget = null;
      this._animatingUntil = 0;
      this.viewport.scrollTo({ left: targetLeft, behavior: "instant" });
    }
    this.#syncEdgeButtons();
    this.#syncRunningHeader();
    this.updateMetricsUI();
    this.onChapterChange?.(S.chapterIndex);
  }

  scrollToAnchor(anchorId, { smooth = true } = {}) {
    if (!anchorId || !this.content) return;
    this.onBeforeScrollJump?.();
    const clean = anchorId.replace(/^#/, "");
    const target =
      this.content.querySelector(`[id="${CSS.escape(clean)}"]`) ||
      this.content.querySelector(`a[name="${CSS.escape(clean)}"]`);
    if (!target) return;
    this.#revealElementIfFolded(target);
    if (this.isPaged() && this.viewport) {
      if (S.ebookRotation) {
        target.scrollIntoView({ behavior: "instant", block: "nearest", inline: "start" });
        const stride = Math.max(1, this.viewport.clientWidth);
        const col = Math.round(this.viewport.scrollLeft / stride);
        this.goToPagedColumn(col, smooth);
      } else {
        const stride = Math.max(1, this.viewport.clientWidth);
        const vpRect = this.viewport.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const absLeft = tRect.left - vpRect.left + this.viewport.scrollLeft;
        const col = Math.floor(Math.max(0, absLeft + 2) / stride);
        this.goToPagedColumn(col, smooth);
      }
    } else {
      target.scrollIntoView({ behavior: smooth ? "smooth" : "instant", block: "start" });
    }
  }

  scrollToAnnotation(annotId) {
    if (!this.content) return;
    const mark = this.content.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(annotId)}"]`);
    if (!mark) return;
    this.#revealElementIfFolded(mark);
    if (this.isPaged() && this.viewport) {
      if (S.ebookRotation) {
        mark.scrollIntoView({ behavior: "instant", block: "nearest", inline: "start" });
        const stride = Math.max(1, this.viewport.clientWidth);
        const col = Math.round(this.viewport.scrollLeft / stride);
        this.goToPagedColumn(col, true);
      } else {
        const stride = Math.max(1, this.viewport.clientWidth);
        const vpRect = this.viewport.getBoundingClientRect();
        const mRect = mark.getBoundingClientRect();
        const absLeft = mRect.left - vpRect.left + this.viewport.scrollLeft;
        const col = Math.floor(Math.max(0, absLeft + 2) / stride);
        this.goToPagedColumn(col, true);
      }
    } else {
      mark.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    mark.classList.add("is-flash");
    setTimeout(() => mark.classList.remove("is-flash"), 1100);
  }

  getProgressState() {
    if (!S.doc?.isReflow || !this.viewport) {
      return { chapterIndex: 0, page: 1, scrollRatio: 0 };
    }
    let scrollRatio = 0;
    if (this.isPaged()) {
      scrollRatio = this.pagedTotal > 1 ? this.pagedIndex / (this.pagedTotal - 1) : 0;
    } else {
      const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
      scrollRatio = maxScroll > 0 ? this.viewport.scrollTop / maxScroll : 0;
    }
    return {
      chapterIndex: S.chapterIndex,
      page: S.chapterIndex + 1,
      scrollRatio: Number(scrollRatio.toFixed(4)),
    };
  }

  getPageStatusLabel() {
    if (!S.doc?.isReflow) return "";
    const chTotal = S.doc.chapters.length;
    if (S.doc.kind === "md" && chTotal <= 1) {
      if (this.isPaged() && this.pagedTotal > 1) {
        return `p. ${this.pagedIndex + 1} / ${this.pagedTotal}`;
      }
      return `${this.getReadingMetrics().bookPct}%`;
    }
    const base = `Cap. ${S.chapterIndex + 1} / ${chTotal}`;
    if (this.isPaged() && this.pagedTotal > 1) {
      return `${base} · ${this.pagedIndex + 1}/${this.pagedTotal}`;
    }
    return base;
  }

  async #renderMarkdownMath() {
    if (!this.content) return;
    const nodes = [...this.content.querySelectorAll("[data-math-tex]")];
    if (!nodes.length) return;
    try {
      const katex = await ensureKaTeX();
      if (!katex?.render) return;
      for (const node of nodes) {
        const tex = node.getAttribute("data-math-tex") || "";
        const displayMode = node.getAttribute("data-math-display") === "1";
        if (!tex) continue;
        try {
          katex.render(tex, node, {
            displayMode,
            throwOnError: false,
            strict: "ignore",
            trust: false,
          });
          node.classList.add("is-katex-ready");
        } catch {
          // keep readable raw fallback
        }
      }
    } catch {
      // KaTeX unavailable offline before first load — keep readable raw fallback
    }
  }

  #isManualIndexDoc() {
    return S.doc?.name === "Manual-do-Releaf.md";
  }

  #attachMarkdownHeadingFolds() {
    if (!this.content) return;
    const isManualIndex = this.#isManualIndexDoc();
    this.reflowView?.classList.toggle("md-accordion-mode", isManualIndex);
    const chevronSvg = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6l3.5 3.5L11.5 6"/></svg>';
    for (const heading of this.content.querySelectorAll(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6")) {
      if (heading.querySelector(":scope > .md-fold-btn")) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "md-fold-btn";
      btn.setAttribute("aria-label", "Recolher ou expandir seção");
      btn.setAttribute("aria-expanded", "true");
      btn.innerHTML = chevronSvg;
      heading.insertBefore(btn, heading.firstChild);
    }
    if (isManualIndex && S.markdownPrefs?.foldHeadings !== false) {
      for (const h2 of this.content.querySelectorAll(":scope > h2")) {
        h2.classList.add("is-folded");
        const btn = h2.querySelector(":scope > .md-fold-btn");
        if (btn) btn.setAttribute("aria-expanded", "false");
      }
      this.#applyMarkdownFoldState();
    }
  }

  #applyMarkdownFoldState() {
    if (!this.content) return;
    const children = [...this.content.children];
    const isManualIndex = this.#isManualIndexDoc();
    const lastHr = isManualIndex ? children.filter((c) => c.tagName === "HR").pop() : null;
    let seenH2 = false;
    const foldStack = []; // stack of folded heading levels
    for (const child of children) {
      if (child.classList.contains("md-footnotes") || (isManualIndex && seenH2 && child === lastHr)) {
        foldStack.length = 0;
        child.classList.remove("md-is-folded-item");
        continue;
      }
      const levelMatch = child.tagName?.match(/^H([1-6])$/i);
      const level = levelMatch ? Number(levelMatch[1]) : 0;
      if (level > 0) {
        if (level === 2) seenH2 = true;
        while (foldStack.length && foldStack[foldStack.length - 1] >= level) {
          foldStack.pop();
        }
        const hiddenByParent = foldStack.length > 0;
        child.classList.toggle("md-is-folded-item", hiddenByParent);
        if (child.classList.contains("is-folded")) {
          foldStack.push(level);
        }
      } else {
        child.classList.toggle("md-is-folded-item", foldStack.length > 0);
      }
    }
  }

  toggleHeadingFold(headingEl, { accordion = false } = {}) {
    if (!headingEl || !this.content) return;
    const nowFolded = !headingEl.classList.contains("is-folded");
    if (accordion && !nowFolded) {
      const levelTag = headingEl.tagName;
      for (const sibling of this.content.querySelectorAll(`:scope > ${levelTag}`)) {
        if (sibling === headingEl) continue;
        sibling.classList.add("is-folded");
        const sBtn = sibling.querySelector(":scope > .md-fold-btn");
        if (sBtn) sBtn.setAttribute("aria-expanded", "false");
      }
    }
    headingEl.classList.toggle("is-folded", nowFolded);
    const btn = headingEl.querySelector(":scope > .md-fold-btn");
    if (btn) btn.setAttribute("aria-expanded", String(!nowFolded));
    this.#applyMarkdownFoldState();
    if (this.isPaged()) {
      this.measurePagedColumns({ keepIndex: true });
    }
    this.updateMetricsUI();
  }

  setAllMarkdownSectionsFolded(folded) {
    if (!this.content) return;
    for (const h of this.content.querySelectorAll(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6")) {
      h.classList.toggle("is-folded", Boolean(folded));
      const btn = h.querySelector(":scope > .md-fold-btn");
      if (btn) btn.setAttribute("aria-expanded", String(!folded));
    }
    this.#applyMarkdownFoldState();
    if (this.isPaged()) {
      this.measurePagedColumns({ keepIndex: true });
    }
    this.updateMetricsUI();
  }

  revealElementIfFolded(targetEl) {
    this.#revealElementIfFolded(targetEl);
  }

  #revealElementIfFolded(targetEl) {
    if (!targetEl || !this.content) return;
    // Open any ancestor <details> (collapsible callouts, properties, HTML details)
    let cur = targetEl.parentElement;
    while (cur && cur !== this.content) {
      if (cur.tagName?.toLowerCase() === "details" && !cur.open) {
        cur.open = true;
      }
      cur = cur.parentElement;
    }
    if (S.doc?.kind !== "md") return;
    // Locate top-level block in #reflowContent and unfold any preceding folded heading covering it
    let topBlock = targetEl;
    while (topBlock && topBlock.parentElement !== this.content) {
      topBlock = topBlock.parentElement;
    }
    if (!topBlock) return;
    let changed = false;
    const isH = topBlock.tagName?.match(/^H([1-6])$/i);
    let maxLvl = isH ? Number(isH[1]) : 7;
    let prev = topBlock.previousElementSibling;
    while (prev) {
      const m = prev.tagName?.match(/^H([1-6])$/i);
      if (m) {
        const lvl = Number(m[1]);
        if (lvl < maxLvl) {
          maxLvl = lvl;
          if (prev.classList.contains("is-folded")) {
            prev.classList.remove("is-folded");
            const btn = prev.querySelector(":scope > .md-fold-btn");
            if (btn) btn.setAttribute("aria-expanded", "true");
            changed = true;
          }
        }
      }
      prev = prev.previousElementSibling;
    }
    if (changed) {
      this.#applyMarkdownFoldState();
    }
  }

  #getMermaidThemeConfig() {
    const paper = S.paper || "original";
    const fontFamily = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    const sharedLayout = {
      flowchart: {
        useMaxWidth: true,
        htmlLabels: true,
        curve: "basis",
        padding: 16,
        nodeSpacing: 46,
        rankSpacing: 52,
        diagramPadding: 12,
      },
      sequence: {
        useMaxWidth: true,
        actorMargin: 44,
        boxMargin: 10,
        noteMargin: 10,
        messageMargin: 36,
        mirrorActors: false,
      },
    };
    if (paper === "dark") {
      return {
        theme: "base",
        ...sharedLayout,
        themeVariables: {
          darkMode: true,
          background: "transparent",
          fontFamily,
          primaryColor: "#1f2633",
          primaryTextColor: "#e6ebf5",
          primaryBorderColor: "#50607a",
          secondaryColor: "#1a2230",
          secondaryTextColor: "#dbe2ef",
          secondaryBorderColor: "#46556e",
          tertiaryColor: "#151a24",
          tertiaryTextColor: "#cdd6e6",
          tertiaryBorderColor: "#3c4960",
          lineColor: "#8a9ab5",
          edgeLabelBackground: "#11141b",
          clusterBkg: "#161b26",
          clusterBorder: "#3a465c",
          actorBkg: "#1f2633",
          actorBorder: "#50607a",
          actorTextColor: "#e6ebf5",
          actorLineColor: "#586882",
          noteBkgColor: "#252c3b",
          noteTextColor: "#e6ebf5",
          noteBorderColor: "#586882",
        },
      };
    }
    if (paper === "night") {
      return {
        theme: "base",
        ...sharedLayout,
        themeVariables: {
          darkMode: true,
          background: "transparent",
          fontFamily,
          primaryColor: "#12151c",
          primaryTextColor: "#e5eaf2",
          primaryBorderColor: "#455269",
          secondaryColor: "#0e1117",
          secondaryTextColor: "#d9e0ec",
          secondaryBorderColor: "#3b475c",
          tertiaryColor: "#080a0e",
          tertiaryTextColor: "#cbd4e3",
          tertiaryBorderColor: "#313b4e",
          lineColor: "#7c8ba6",
          edgeLabelBackground: "#000000",
          clusterBkg: "#0b0d12",
          clusterBorder: "#2f384a",
          actorBkg: "#12151c",
          actorBorder: "#455269",
          actorTextColor: "#e5eaf2",
          actorLineColor: "#4e5c75",
          noteBkgColor: "#171c26",
          noteTextColor: "#e5eaf2",
          noteBorderColor: "#4e5c75",
        },
      };
    }
    if (paper === "sepia") {
      return {
        theme: "base",
        ...sharedLayout,
        themeVariables: {
          darkMode: false,
          background: "transparent",
          fontFamily,
          primaryColor: "#efe6d3",
          primaryTextColor: "#342a1d",
          primaryBorderColor: "#a89270",
          secondaryColor: "#f3ebdb",
          secondaryTextColor: "#3d3122",
          secondaryBorderColor: "#bda889",
          tertiaryColor: "#faf4e8",
          tertiaryTextColor: "#342a1d",
          tertiaryBorderColor: "#c8b599",
          lineColor: "#6e5c45",
          edgeLabelBackground: "#f6efdf",
          clusterBkg: "#f1e8d6",
          clusterBorder: "#c4b092",
          actorBkg: "#efe6d3",
          actorBorder: "#a89270",
          actorTextColor: "#342a1d",
          actorLineColor: "#9c8767",
          noteBkgColor: "#f8f0dc",
          noteTextColor: "#342a1d",
          noteBorderColor: "#bca580",
        },
      };
    }
    return {
      theme: "base",
      ...sharedLayout,
      themeVariables: {
        darkMode: false,
        background: "transparent",
        fontFamily,
        primaryColor: "#e8e7e0",
        primaryTextColor: "#232528",
        primaryBorderColor: "#9aa1ae",
        secondaryColor: "#edebe4",
        secondaryTextColor: "#252830",
        secondaryBorderColor: "#b4bac5",
        tertiaryColor: "#f2f1eb",
        tertiaryTextColor: "#232528",
        tertiaryBorderColor: "#c8cdd6",
        lineColor: "#5c6473",
        edgeLabelBackground: "#f2f1eb",
        clusterBkg: "#eae9e2",
        clusterBorder: "#cfd3db",
        actorBkg: "#e8e7e0",
        actorBorder: "#9aa1ae",
        actorTextColor: "#232528",
        actorLineColor: "#8b93a1",
        noteBkgColor: "#f5efdc",
        noteTextColor: "#2b2a24",
        noteBorderColor: "#d6c89d",
      },
    };
  }

  #ensureMermaidHeadButtons(block) {
    const head = block?.querySelector(".md-code-head");
    if (!head) return;
    let actions = head.querySelector(".md-code-head-actions");
    if (!actions) {
      actions = document.createElement("div");
      actions.className = "md-code-head-actions";
      const copyBtn = head.querySelector("[data-md-copy-code]");
      if (copyBtn) actions.appendChild(copyBtn);
      head.appendChild(actions);
    }
    if (!actions.querySelector("[data-md-mermaid-toggle]")) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "md-code-copy-btn";
      toggleBtn.setAttribute("data-md-mermaid-toggle", "1");
      toggleBtn.setAttribute("aria-label", "Alternar entre diagrama e código Mermaid");
      toggleBtn.textContent = block.classList.contains("is-mermaid-source") ? "Diagrama" : "Código";
      actions.insertBefore(toggleBtn, actions.firstChild);
    }
    if (!actions.querySelector("[data-md-mermaid-zoom]")) {
      const zoomBtn = document.createElement("button");
      zoomBtn.type = "button";
      zoomBtn.className = "md-code-copy-btn";
      zoomBtn.setAttribute("data-md-mermaid-zoom", "1");
      zoomBtn.setAttribute("aria-label", "Ampliar diagrama");
      zoomBtn.textContent = "Ampliar";
      actions.insertBefore(zoomBtn, actions.children[1] || actions.firstChild);
    }
  }

  #removeMermaidHeadButtons(block) {
    block?.querySelector("[data-md-mermaid-toggle]")?.remove();
    block?.querySelector("[data-md-mermaid-zoom]")?.remove();
  }

  async #renderMarkdownMermaid(seq = this._renderSeq) {
    if (!this.content) return;
    const blocks = [...this.content.querySelectorAll('.md-code-block[data-md-mermaid="1"]')];
    if (!blocks.length) return;

    let mermaid;
    try {
      mermaid = await ensureMermaid();
    } catch {
      return;
    }
    if (seq !== this._renderSeq || !this.content) return;

    const themeCfg = this.#getMermaidThemeConfig();
    try {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        ...themeCfg,
      });
    } catch {
      return;
    }

    for (const block of blocks) {
      if (seq !== this._renderSeq) return;
      const codeEl = block.querySelector("pre code");
      if (!block._mermaidSrc) {
        block._mermaidSrc = (codeEl?.textContent || "").trim();
      }
      const src = block._mermaidSrc;
      if (!src) continue;

      const renderId = `releaf-mmd-${++this._mermaidSeq}`;
      const langBadge = block.querySelector(".md-code-lang");
      try {
        const result = await mermaid.render(renderId, src);
        if (seq !== this._renderSeq) return;
        const svg = typeof result === "string" ? result : result?.svg || "";
        if (!svg) throw new Error("Empty SVG");

        let canvas = block.querySelector(":scope > .md-mermaid-canvas");
        if (!canvas) {
          canvas = document.createElement("div");
          canvas.className = "md-mermaid-canvas rf-scroll-wrap";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", "Diagrama");
          const head = block.querySelector(".md-code-head");
          if (head && head.nextSibling) {
            block.insertBefore(canvas, head.nextSibling);
          } else {
            block.appendChild(canvas);
          }
        }
        canvas.innerHTML = svg;
        block.querySelector(":scope > .md-mermaid-error-note")?.remove();
        block.classList.add("is-mermaid-rendered");
        block.classList.remove("is-mermaid-error");
        if (langBadge) langBadge.textContent = "Diagrama";
        this.#ensureMermaidHeadButtons(block);
      } catch {
        // Mermaid sometimes leaves orphan error elements on document.body
        document.getElementById(`d${renderId}`)?.remove();
        document.getElementById(renderId)?.remove();
        block.classList.add("is-mermaid-error");
        block.classList.remove("is-mermaid-rendered");
        block.classList.remove("is-mermaid-source");
        this.#removeMermaidHeadButtons(block);
        if (langBadge) langBadge.textContent = "mermaid · erro de sintaxe";
        let note = block.querySelector(":scope > .md-mermaid-error-note");
        if (!note) {
          note = document.createElement("div");
          note.className = "md-mermaid-error-note";
          note.setAttribute("role", "note");
          const head = block.querySelector(".md-code-head");
          if (head && head.nextSibling) block.insertBefore(note, head.nextSibling);
          else block.appendChild(note);
        }
        note.textContent = "Não conseguimos desenhar este diagrama. Verifique a sintaxe do bloco abaixo.";
      }
    }
  }

  async refreshMarkdownMermaidTheme() {
    if (S.doc?.kind !== "md" || !this.content) return;
    if (!this.content.querySelector('.md-code-block[data-md-mermaid="1"]')) return;
    await this.#renderMarkdownMermaid(this._renderSeq);
    if (this.isPaged()) {
      this.measurePagedColumns({ keepIndex: true });
    }
  }

  #markNeedsFolderHint(elNode, labelText, folderStatus) {
    if (!elNode || !folderStatus?.supported) return;
    elNode.setAttribute("data-md-needs-folder", "1");
    elNode.setAttribute("role", "button");
    elNode.setAttribute("tabindex", "0");
    const suffix = folderStatus.linked && !folderStatus.authorized ? " · Autorizar pasta…" : " · Vincular pasta…";
    elNode.textContent = `${labelText}${suffix}`;
  }

  async #resolveImagesWithin(container, docRelPath, folderStatus, seq) {
    if (!container) return;
    const placeholders = [...container.querySelectorAll(".md-rel-image-ph[data-md-rel-src]")];
    for (const ph of placeholders) {
      if (seq !== this._renderSeq) return;
      const relSrc = ph.getAttribute("data-md-rel-src") || "";
      const alt = ph.getAttribute("data-md-img-alt") || relSrc;
      const width = ph.getAttribute("data-md-img-width") || "";
      const height = ph.getAttribute("data-md-img-height") || "";
      if (folderStatus.authorized) {
        const url = await resolveVaultImageUrl(relSrc, docRelPath);
        if (seq !== this._renderSeq) return;
        if (url) {
          const img = document.createElement("img");
          img.src = url;
          img.alt = alt;
          img.loading = "lazy";
          if (width) img.width = Number(width);
          if (height) img.height = Number(height);
          ph.replaceWith(img);
          continue;
        }
      } else if (!folderStatus.authorized && folderStatus.supported) {
        this.#markNeedsFolderHint(ph, `Imagem local: ${alt}`, folderStatus);
      }
    }
  }

  async #resolveMarkdownVaultAndEmbeds(seq) {
    if (!this.content || S.doc?.kind !== "md") return;
    const folderStatus = getNotesFolderStatus();
    const currentDocRelPath = resolveCurrentDocVaultPath(S.doc);

    // 1. Resolve relative images in the main note
    await this.#resolveImagesWithin(this.content, currentDocRelPath, folderStatus, seq);
    if (seq !== this._renderSeq) return;

    // 2. Resolve external embeds ![[...]] (images or cross-file note transclusions)
    const embeds = [...this.content.querySelectorAll(".md-embed-external[data-md-embed-target]")];
    for (const card of embeds) {
      if (seq !== this._renderSeq) return;
      const rawTarget = card.getAttribute("data-md-embed-target") || "";
      const sizeSpec = card.getAttribute("data-md-embed-size") || "";
      if (!rawTarget) continue;

      if (isImageFilePath(rawTarget)) {
        if (folderStatus.authorized) {
          const url = await resolveVaultImageUrl(rawTarget, currentDocRelPath);
          if (seq !== this._renderSeq) return;
          if (url) {
            const { width, height } = parseEmbedSizeSpec(sizeSpec);
            const fig = document.createElement("figure");
            fig.className = "md-embed-figure";
            const img = document.createElement("img");
            img.src = url;
            img.alt = rawTarget.split("/").pop() || rawTarget;
            img.loading = "lazy";
            if (width) img.width = Number(width);
            if (height) img.height = Number(height);
            fig.appendChild(img);
            card.replaceWith(fig);
            continue;
          }
        } else if (supportsDirectoryPicker()) {
          card.setAttribute("data-md-needs-folder", "1");
          card.setAttribute("role", "button");
          card.setAttribute("tabindex", "0");
          const badge = card.querySelector(".md-embed-badge");
          if (badge) {
            badge.textContent = folderStatus.linked && !folderStatus.authorized ? "Autorizar pasta" : "Vincular pasta";
          }
        }
        continue;
      }

      // Skip PDF embeds (handled as clickable card if needed)
      if (/\.pdf$/i.test(rawTarget)) continue;

      const parsedRef = parseTargetRef(rawTarget);
      let loadedNote = null;
      if (folderStatus.authorized) {
        loadedNote = await readVaultNoteText(rawTarget, currentDocRelPath);
        if (seq !== this._renderSeq) return;
      }
      if (!loadedNote && this.readShelfNoteText) {
        const shelfRes = await this.readShelfNoteText(parsedRef.pathPart);
        if (seq !== this._renderSeq) return;
        if (shelfRes?.text != null) {
          loadedNote = { text: shelfRes.text, entry: { path: shelfRes.path || "" }, ref: parsedRef };
        }
      }

      if (!loadedNote?.text) continue;

      const embedId = `md-emb-${++this._embedSeq}-`;
      const embed = renderMarkdownEmbed(loadedNote.text, parsedRef.headingPart, {
        idPrefix: embedId,
      });
      if (!embed.found) continue;

      const aside = document.createElement("aside");
      aside.className = "md-embed md-embed-internal md-embed-transcluded";

      const head = document.createElement("div");
      head.className = "md-embed-head";

      const titleSpan = document.createElement("span");
      titleSpan.className = "md-embed-head-title";
      const displayLabel = embed.label || parsedRef.pathPart;
      titleSpan.textContent = parsedRef.headingPart
        ? `${parsedRef.pathPart} › ${displayLabel}`
        : displayLabel;

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "md-embed-open-btn";
      openBtn.setAttribute("data-md-open-note", parsedRef.pathPart);
      if (parsedRef.headingPart) {
        openBtn.setAttribute("data-md-open-heading", parsedRef.headingPart);
      }
      openBtn.textContent = "Abrir nota ↗";

      head.append(titleSpan, openBtn);

      const body = document.createElement("div");
      body.className = "md-embed-body";
      body.innerHTML = embed.html;

      aside.append(head, body);
      card.replaceWith(aside);

      // Resolve relative images inside the transcluded note (1 level deep, no recursion)
      await this.#resolveImagesWithin(body, loadedNote.entry?.path || "", folderStatus, seq);
      if (seq !== this._renderSeq) return;
    }
  }

  #findActiveMarkdownAnchor() {
    if (!this.content || !this.viewport) return "";
    const headings = this.content.querySelectorAll(":scope > h1[id], :scope > h2[id], :scope > h3[id], :scope > h4[id], :scope > h5[id], :scope > h6[id]");
    if (!headings.length) return "";
    const vpTop = this.viewport.getBoundingClientRect().top + 80;
    let active = "";
    for (const h of headings) {
      if (h.classList.contains("md-is-folded-item")) continue;
      if (h.getBoundingClientRect().top <= vpTop) {
        active = h.id;
      } else {
        break;
      }
    }
    return active || headings[0].id || "";
  }

  renderChapterAnnotations({ remeasure = true } = {}) {
    if (!this.content || !S.doc?.isReflow) return;
    const hadSearchHits = Boolean(this.content.querySelector("mark.search-hit"));
    for (const mark of [...this.content.querySelectorAll("mark.rf-highlight, mark.search-hit")]) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
    }
    this.content.normalize();

    const list = S.annotations.filter(
      (a) =>
        a.chapterIndex === S.chapterIndex &&
        !a.staleAnchor &&
        typeof a.startOffset === "number" &&
        a.startOffset >= 0 &&
        typeof a.endOffset === "number" &&
        a.endOffset > a.startOffset,
    );

    if (list.length) {
      const boundarySet = new Set();
      for (const a of list) {
        boundarySet.add(a.startOffset);
        boundarySet.add(a.endOffset);
      }
      const boundaries = [...boundarySet].sort((a, b) => a - b);

      const spans = [];
      for (let i = 0; i < boundaries.length - 1; i++) {
        const a = boundaries[i];
        const b = boundaries[i + 1];
        if (b <= a) continue;
        const covering = list.filter((x) => x.startOffset <= a && x.endOffset >= b);
        if (!covering.length) continue;
        covering.sort((x, y) => {
          const xHas = (x.comment || x.note)?.trim() ? 1 : 0;
          const yHas = (y.comment || y.note)?.trim() ? 1 : 0;
          if (yHas !== xHas) return yHas - xHas;
          return (y.createdAt || 0) - (x.createdAt || 0);
        });
        const winner = covering[0];
        const prev = spans.at(-1);
        if (prev && prev.end === a && prev.annot.id === winner.id) {
          prev.end = b;
        } else {
          spans.push({ start: a, end: b, annot: winner });
        }
      }

      const walker = document.createTreeWalker(this.content, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      let cursor = 0;
      let node;
      while ((node = walker.nextNode())) {
        const len = node.nodeValue?.length || 0;
        if (len > 0) {
          textNodes.push({ node, start: cursor, end: cursor + len });
        }
        cursor += len;
      }

      let spanIdx = 0;
      for (const tn of textNodes) {
        while (spanIdx < spans.length && spans[spanIdx].end <= tn.start) {
          spanIdx++;
        }
        if (spanIdx >= spans.length || spans[spanIdx].start >= tn.end) {
          continue;
        }
        const orig = tn.node.nodeValue || "";
        const frag = document.createDocumentFragment();
        let pos = tn.start;
        let k = spanIdx;
        while (k < spans.length && spans[k].start < tn.end) {
          const sp = spans[k];
          const s = Math.max(tn.start, sp.start);
          const e = Math.min(tn.end, sp.end);
          if (s > pos) {
            frag.appendChild(document.createTextNode(orig.slice(pos - tn.start, s - tn.start)));
          }
          if (e > s) {
            const style = resolveAnnotStyle(sp.annot);
            const mark = document.createElement("mark");
            mark.className = "rf-highlight";
            mark.dataset.annotId = sp.annot.id;
            mark.dataset.color = sp.annot.color || "yellow";
            mark.style.setProperty("--rf-hl-bg", style.fill);
            mark.style.setProperty("--rf-hl-border", style.stroke);
            if (sp.annot.comment || sp.annot.note) {
              mark.classList.add("has-note");
              mark.title = sp.annot.comment || sp.annot.note;
            }
            mark.textContent = orig.slice(s - tn.start, e - tn.start);
            frag.appendChild(mark);
            pos = e;
          }
          if (sp.end <= tn.end) k++;
          else break;
        }
        if (pos < tn.end) {
          frag.appendChild(document.createTextNode(orig.slice(pos - tn.start)));
        }
        tn.node.parentNode?.replaceChild(frag, tn.node);
      }
    }

    this.renderMarginComments();
    if (hadSearchHits) {
      this.onAfterRender?.();
    }
    if (remeasure && this.isPaged()) {
      this.measurePagedColumns({ keepIndex: true });
    }
  }

  renderMarginComments() {
    if (!this.marginComments || !this.reflowView || !this.content || !S.doc?.isReflow) return;
    const isWide = window.innerWidth >= 1280 && !this.isPaged() && !S.ebookRotation;
    const commented = S.annotations
      .filter((a) => a.chapterIndex === S.chapterIndex && (a.comment || a.note)?.trim())
      .sort((a, b) => (a.startOffset ?? 0) - (b.startOffset ?? 0));

    if (!isWide || !commented.length) {
      this.marginComments.innerHTML = "";
      this.marginComments.hidden = true;
      this.reflowView.classList.remove("has-margin-comments");
      return;
    }

    this.marginComments.hidden = false;
    this.reflowView.classList.add("has-margin-comments");
    this.marginComments.innerHTML = "";

    const articleRect = this.article.getBoundingClientRect();
    let minNextTop = 0;

    for (const annot of commented) {
      const firstMark = this.content.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(annot.id)}"]`);
      let desiredTop = minNextTop;
      if (firstMark) {
        desiredTop = Math.max(minNextTop, firstMark.getBoundingClientRect().top - articleRect.top);
      }
      const style = resolveAnnotStyle(annot);
      const card = el("div", "reflow-margin-card");
      card.dataset.annotId = annot.id;
      card.dataset.color = annot.color || "yellow";
      card.style.setProperty("--annot-color", style.stroke);
      card.style.top = `${Math.round(desiredTop)}px`;
      const qText = annot.quote
        ? `“${annot.quote.slice(0, 72)}${annot.quote.length > 72 ? "…" : ""}”`
        : "Nota";
      card.append(
        el("div", "margin-card-quote", qText),
        el("div", "margin-card-note", annot.comment || annot.note),
      );
      card.addEventListener("click", () => {
        const rect = firstMark?.getBoundingClientRect() || card.getBoundingClientRect();
        window.dispatchEvent(new CustomEvent("releaf:open-annot", { detail: { id: annot.id, rect } }));
      });
      this.marginComments.appendChild(card);
      const cardH = card.offsetHeight || 68;
      minNextTop = desiredTop + cardH + 8;
    }
  }
}
