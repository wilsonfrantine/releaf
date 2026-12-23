/** Reflowable document reader controller (EPUB, Markdown, TXT). */

import {
  closeFootnotePopover as rfCloseFootnotePopover,
  closePageNotesPopover as rfClosePageNotesPopover,
  renderChapterAnnotations as rfRenderChapterAnnotations,
  renderMarginComments as rfRenderMarginComments,
  syncPageNotesPill as rfSyncPageNotesPill,
  togglePageNotesPopover as rfTogglePageNotesPopover,
} from "./reflow-annotations.js";
import { bindReflowEvents } from "./reflow-events.js";
import {
  attachMarkdownHeadingFolds,
  renderMarkdownMath,
  renderMarkdownMermaid,
  refreshMarkdownMermaidTheme as rfRefreshMarkdownMermaidTheme,
  resolveMarkdownVaultAndEmbeds,
  revealElementIfFolded as rfRevealElementIfFolded,
  setAllMarkdownSectionsFolded as rfSetAllMarkdownSectionsFolded,
  toggleHeadingFold as rfToggleHeadingFold,
} from "./reflow-markdown.js";
import {
  computeReflowReadingMetrics,
  computeReflowScrollTarget,
  createWheelPageGate,
  detectDialogueKind,
  estimateChapterMinutes,
  extractReflowScrubberSnippet,
  formatReadingDuration,
  isSceneBreakText,
  mapRotatedAxis,
  mapRotatedSwipe,
  pushJumpHistoryItem,
  resolvePagedTapAction,
} from "./reflow-metrics.js";
import { revokeVaultBlobUrls } from "./markdown-vault.js";
import {
  S,
  getActiveReflowPrefs,
  isEbookPaged,
  isMobileViewport,
  isTextReflowKind,
  resolveReflowMaxWidth,
} from "./state.js";
import { $, clamp, el } from "./utils.js";

export {
  computeReflowReadingMetrics,
  computeReflowScrollTarget,
  createWheelPageGate,
  detectDialogueKind,
  estimateChapterMinutes,
  extractReflowScrubberSnippet,
  formatReadingDuration,
  isSceneBreakText,
  mapRotatedAxis,
  mapRotatedSwipe,
  pushJumpHistoryItem,
  resolvePagedTapAction,
};

const EBOOK_SPREAD_MIN_WIDTH = 720;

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

    bindReflowEvents(this);
  }

  isPaged() {
    return isEbookPaged(getActiveReflowPrefs());
  }

  isSpreadActive() {
    if (getActiveReflowPrefs().layout !== "spread") return false;
    const w = this.viewport?.clientWidth || window.innerWidth;
    return w >= EBOOK_SPREAD_MIN_WIDTH;
  }

  _syncSpreadClass() {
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
    this._syncSpreadClass();
    if (this.footerNav) {
      this.footerNav.hidden = isPaged || (isMd && (S.doc?.chapters?.length || 1) <= 1);
    }
    if (this.edgePrevBtn) this.edgePrevBtn.hidden = !isPaged;
    if (this.edgeNextBtn) this.edgeNextBtn.hidden = !isPaged;
    this._wheelGate.reset();
    this._lastLayout = p.layout;
    this._lastRotation = effectiveRotation;

    if (hasDoc) {
      this._syncRunningHeader();
      requestAnimationFrame(() => {
        this._syncSpreadClass();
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
        this._syncEdgeButtons();
        this._syncRunningHeader();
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

  _maybePreloadNextChapter() {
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
        attachMarkdownHeadingFolds(this);
        await resolveMarkdownVaultAndEmbeds(this, seq);
        if (seq !== this._renderSeq || !S.doc?.isReflow) return false;
        if (S.doc?.hasMath || this.content.querySelector("[data-math-tex]")) {
          await renderMarkdownMath(this);
          if (seq !== this._renderSeq || !S.doc?.isReflow) return false;
        }
        if (S.doc?.hasMermaid || this.content.querySelector('[data-md-mermaid="1"]')) {
          await renderMarkdownMermaid(this, seq);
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

      this._syncSpreadClass();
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

      this._syncEdgeButtons();
      this._syncRunningHeader();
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
          this._syncEdgeButtons();
          this._syncRunningHeader();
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
          this._syncRunningHeader();
        });
      }

      return true;
    };

    this._renderPromise = run();
    return this._renderPromise;
  }

  closeFootnotePopover() { return rfCloseFootnotePopover(this); }
  closePageNotesPopover() { return rfClosePageNotesPopover(this); }
  togglePageNotesPopover() { return rfTogglePageNotesPopover(this); }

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
    rfSyncPageNotesPill(this);
    if (interactive) {
      this.metricsBar.title =
        this._metricsCompactMode === "book"
          ? "Toque para ver tempo do capítulo"
          : "Toque para ver tempo do livro";
    } else {
      this.metricsBar.removeAttribute("title");
    }
  }

  _syncRunningHeader() {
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

  _syncEdgeButtons() {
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
    this._syncEdgeButtons();
    this._syncRunningHeader();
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
    this._syncEdgeButtons();
    this._syncRunningHeader();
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
    rfRevealElementIfFolded(this, target);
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
    rfRevealElementIfFolded(this, mark);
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

  toggleHeadingFold(headingEl, opts) { return rfToggleHeadingFold(this, headingEl, opts); }
  setAllMarkdownSectionsFolded(folded) { return rfSetAllMarkdownSectionsFolded(this, folded); }
  revealElementIfFolded(targetEl) { return rfRevealElementIfFolded(this, targetEl); }
  refreshMarkdownMermaidTheme() { return rfRefreshMarkdownMermaidTheme(this); }
  renderChapterAnnotations(opts) { return rfRenderChapterAnnotations(this, opts); }
  renderMarginComments() { return rfRenderMarginComments(this); }
}
