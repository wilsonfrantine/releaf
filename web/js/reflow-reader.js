import { S, isEbookPaged, isMobileViewport, resolveAnnotStyle } from "./state.js";
import { $, clamp, debounce, el } from "./utils.js";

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

const WIDTH_MAP = {
  narrow: "560px",
  comfort: "680px",
  wide: "840px",
};

export class ReflowReaderController {
  constructor({ onChapterChange, onProgressSave, onAfterRender, onBeforeScrollJump, onFontSizeDelta } = {}) {
    this.onChapterChange = onChapterChange;
    this.onProgressSave = onProgressSave;
    this.onAfterRender = onAfterRender;
    this.onBeforeScrollJump = onBeforeScrollJump;
    this.onFontSizeDelta = onFontSizeDelta;

    this.reflowView = $("reflowView");
    this.viewport = $("reflowViewport");
    this.article = $("reflowArticle");
    this.chapterMeta = $("reflowChapterMeta");
    this.content = $("reflowContent");
    this.pageBreaksLayer = $("reflowPageBreaks");
    this.marginComments = $("reflowMarginComments");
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
    this._scrollTimer = null;
    this._wheelLockUntil = 0;
    this._touchStart = null;
    this._pendingFootnoteTarget = null;
    this._renderSeq = 0;
    this._pendingScrollRatio = null;
    this._userScrolled = false;
    this._pinchZoom = null;
    this._wheelZoomAccum = 0;
    this._metricsCompactMode = "book";

    this.#bindEvents();
  }

  #bindEvents() {
    this.content?.addEventListener("click", async (e) => {
      const link = e.target.closest("a[data-rf-chapter], a[data-rf-anchor]");
      if (link) {
        e.preventDefault();
        const chAttr = link.getAttribute("data-rf-chapter");
        const anchorId = link.getAttribute("data-rf-anchor") || "";
        const targetCh = chAttr != null && chAttr !== "" ? Number(chAttr) : S.chapterIndex;
        if (Number.isFinite(targetCh)) {
          if (anchorId && (await this.#tryOpenFootnote(link, targetCh, anchorId))) {
            return;
          }
          this.closeFootnotePopover();
          this.goToChapter(targetCh, anchorId);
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

      const mark = e.target.closest("mark.rf-highlight");
      if (mark?.dataset.annotId && !window.getSelection()?.toString().trim()) {
        window.dispatchEvent(
          new CustomEvent("releaf:open-annot", { detail: { id: mark.dataset.annotId, rect: mark.getBoundingClientRect() } }),
        );
      }
    });

    this.footnoteCloseBtn?.addEventListener("click", () => this.closeFootnotePopover());
    this.metricsBar?.addEventListener("click", () => {
      if (!isMobileViewport()) return;
      this._metricsCompactMode = this._metricsCompactMode === "book" ? "chapter" : "book";
      this.updateMetricsUI();
    });
    this.footnoteJumpBtn?.addEventListener("click", () => {
      const tgt = this._pendingFootnoteTarget;
      this.closeFootnotePopover();
      if (tgt) this.goToChapter(tgt.chapterIndex, tgt.anchorId);
    });
    document.addEventListener("pointerdown", (e) => {
      if (
        this.footnotePopover &&
        !this.footnotePopover.hidden &&
        !this.footnotePopover.contains(e.target) &&
        !e.target.closest("a[data-rf-anchor]")
      ) {
        this.closeFootnotePopover();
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
            this.measurePagedColumns({ keepIndex: !this._pendingScrollRatio || this._userScrolled });
            if (this._pendingScrollRatio && !this._userScrolled) {
              const targetCol = Math.round(this._pendingScrollRatio * Math.max(0, this.pagedTotal - 1));
              this.goToPagedColumn(targetCol, false);
            }
            this.#syncEdgeButtons();
          } else {
            this.renderVirtualPageBreaks();
            this.renderMarginComments();
          }
          this.updateMetricsUI();
        }
      },
      true,
    );

    // Mouse wheel turns pages in Paged mode
    this.viewport?.addEventListener(
      "wheel",
      (e) => {
        this._userScrolled = true;
        this._pendingScrollRatio = null;
        if (!S.doc?.isReflow || !this.isPaged() || e.ctrlKey || e.metaKey) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(delta) < 16) return;
        e.preventDefault();
        const now = performance.now();
        if (now < this._wheelLockUntil) return;
        this._wheelLockUntil = now + 220;
        if (delta > 0) this.next();
        else this.prev();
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

    // Mobile 2-finger pinch adjusts ebook font size instead of browser page zoom
    this.reflowView?.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2 && S.mode === "read" && S.doc?.isReflow) {
          e.preventDefault();
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
          this._pinchZoom = {
            startDist: Math.max(10, startDist),
            startSize: S.ebookPrefs.fontSize,
            lastApplied: S.ebookPrefs.fontSize,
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
        if (targetSize !== this._pinchZoom.lastApplied) {
          const delta = targetSize - S.ebookPrefs.fontSize;
          this._pinchZoom.lastApplied = targetSize;
          if (delta !== 0) this.onFontSizeDelta?.(delta);
        }
      },
      { passive: false },
    );
    const endPinchZoom = (e) => {
      if (!this._pinchZoom) return;
      if (e.touches && e.touches.length >= 2) return;
      this._pinchZoom = null;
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

    // Horizontal touch swipe turns pages in Paged mode
    this.viewport?.addEventListener(
      "touchstart",
      (e) => {
        this._userScrolled = true;
        this._pendingScrollRatio = null;
        if (!S.doc?.isReflow || !this.isPaged() || e.touches.length !== 1) {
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
        if (window.getSelection()?.toString().trim()) return;
        const t = e.changedTouches?.[0];
        if (!t) return;
        const rawDx = t.clientX - st.x;
        const rawDy = t.clientY - st.y;
        const rot = S.ebookRotation || 0;
        const dx = rot === 90 ? rawDy : rot === 180 ? -rawDx : rot === 270 ? -rawDy : rawDx;
        const dy = rot === 90 ? -rawDx : rot === 180 ? -rawDy : rot === 270 ? rawDx : rawDy;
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
          this.pagedIndex = Math.max(0, Math.round(this.viewport.scrollLeft / stride));
          this.#syncEdgeButtons();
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
      if (window.getSelection()?.toString().trim()) return;
      if (e.target.closest("a, button, mark.rf-highlight, .reflow-margin-card, .footnote-popover, input, select")) return;

      const rect = this.viewport.getBoundingClientRect();
      const rot = S.ebookRotation || 0;
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
      const axisPos = rot === 90 ? relY : rot === 180 ? 1 - relX : rot === 270 ? 1 - relY : relX;
      if (axisPos < 0.22) {
        this.prev();
      } else if (axisPos > 0.78) {
        this.next();
      }
    });

    window.addEventListener(
      "resize",
      debounce(() => {
        if (!S.doc?.isReflow) return;
        this.closeFootnotePopover();
        this.#syncSpreadClass();
        if (this.isPaged()) {
          this.measurePagedColumns();
          this.#syncEdgeButtons();
        } else {
          this.renderVirtualPageBreaks();
        }
        this.updateMetricsUI();
        this.renderMarginComments();
      }, 160),
    );
  }

  isPaged() {
    return isEbookPaged(S.ebookPrefs);
  }

  isSpreadActive() {
    if (S.ebookPrefs.layout !== "spread") return false;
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
    this.applyPreferences();
    this.renderChapter(chIdx, {
      scrollRatio: typeof savedState?.scrollRatio === "number" ? savedState.scrollRatio : 0,
    });
  }

  clear() {
    this._renderSeq++;
    if (this.content) this.content.innerHTML = "";
    if (this.chapterMeta) {
      this.chapterMeta.replaceChildren();
      this.chapterMeta.hidden = false;
    }
    if (this.pageBreaksLayer) this.pageBreaksLayer.replaceChildren();
    if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
    if (this.marginComments) {
      this.marginComments.innerHTML = "";
      this.marginComments.hidden = true;
    }
    if (this.pinsLayer) this.pinsLayer.innerHTML = "";
    this.reflowView?.classList.remove("has-margin-comments", "is-paged-mode", "is-spread-mode");
    this.viewport?.classList.remove("is-paged", "is-spread");
    if (this.reflowView) this.reflowView.dataset.rotation = "0";
    if (this.edgePrevBtn) this.edgePrevBtn.hidden = true;
    if (this.edgeNextBtn) this.edgeNextBtn.hidden = true;
    if (this.metricsBar) this.metricsBar.textContent = "";
    this.closeFootnotePopover();
    this.pagedIndex = 0;
    this.pagedTotal = 1;
    this._pendingScrollRatio = null;
    this._userScrolled = false;
  }

  applyPreferences() {
    if (!this.reflowView) return;
    const p = S.ebookPrefs;
    this.reflowView.style.setProperty("--rf-font-family", FONT_STACKS[p.font] || FONT_STACKS.serif);
    this.reflowView.style.setProperty("--rf-font-size", `${clamp(Number(p.fontSize) || 18, 14, 28)}px`);
    this.reflowView.style.setProperty("--rf-line-height", String(clamp(Number(p.lineHeight) || 1.7, 1.3, 2.2)));
    this.reflowView.style.setProperty("--rf-max-width", WIDTH_MAP[p.width] || WIDTH_MAP.comfort);
    this.reflowView.style.setProperty("--rf-text-align", p.align === "justify" ? "justify" : "left");

    const isPaged = this.isPaged();
    this.reflowView.dataset.rotation = String(S.ebookRotation || 0);
    this.reflowView.classList.toggle("is-paged-mode", isPaged);
    this.viewport?.classList.toggle("is-paged", isPaged);
    this.#syncSpreadClass();
    if (this.footerNav) {
      this.footerNav.hidden = isPaged;
    }
    if (this.edgePrevBtn) this.edgePrevBtn.hidden = !isPaged;
    if (this.edgeNextBtn) this.edgeNextBtn.hidden = !isPaged;

    if (S.doc?.isReflow) {
      requestAnimationFrame(() => {
        this.#syncSpreadClass();
        if (isPaged) {
          if (this.pageBreaksLayer) this.pageBreaksLayer.replaceChildren();
          this.measurePagedColumns();
        } else {
          this.pagedIndex = 0;
          this.pagedTotal = 1;
          if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
          if (this.viewport) this.viewport.scrollLeft = 0;
          this.renderVirtualPageBreaks();
        }
        this.#syncEdgeButtons();
        this.renderMarginComments();
        this.onChapterChange?.(S.chapterIndex);
      });
    }
  }

  async renderChapter(index, opts = {}) {
    if (!S.doc?.isReflow || !this.content) return;
    const chapters = S.doc.chapters;
    const chIdx = clamp(Number(index) || 0, 0, Math.max(0, chapters.length - 1));
    S.chapterIndex = chIdx;
    S.readPage = chIdx + 1;

    const seq = ++this._renderSeq;
    this._userScrolled = false;
    this._pendingScrollRatio =
      typeof opts.scrollRatio === "number" && opts.scrollRatio > 0
        ? clamp(opts.scrollRatio, 0, 1)
        : null;
    const loaded = await S.doc.loadChapter?.(chIdx);
    if (seq !== this._renderSeq || !S.doc?.isReflow) return;

    this.closeFootnotePopover();
    const chapter = loaded || chapters[chIdx];
    this.#renderChapterMeta(chapter, chIdx, chapters.length);
    this.content.innerHTML = chapter?.html || "";
    if (this.pinsLayer) this.pinsLayer.innerHTML = "";
    if (this.pageBreaksLayer) this.pageBreaksLayer.replaceChildren();

    this.#syncFooterButtons(chIdx, chapters.length);
    this.renderChapterAnnotations();
    this.onAfterRender?.();

    const isPaged = this.isPaged();
    this.onBeforeScrollJump?.();
    requestAnimationFrame(() => {
      if (!this.viewport) return;
      this.#syncSpreadClass();
      if (isPaged) {
        this.measurePagedColumns({ keepIndex: false });
        if (opts.anchorId) {
          this.scrollToAnchor(opts.anchorId);
        } else if (opts.atEnd) {
          this.goToPagedColumn(this.pagedTotal - 1, false);
        } else if (typeof opts.scrollRatio === "number" && opts.scrollRatio > 0) {
          const targetCol = Math.round(opts.scrollRatio * Math.max(0, this.pagedTotal - 1));
          this.goToPagedColumn(targetCol, false);
        } else {
          this.goToPagedColumn(0, false);
        }
      } else {
        if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
        if (opts.anchorId) {
          this.scrollToAnchor(opts.anchorId);
        } else if (typeof opts.scrollRatio === "number" && opts.scrollRatio > 0) {
          const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
          this.viewport.scrollTop = Math.round(maxScroll * clamp(opts.scrollRatio, 0, 1));
        } else {
          this.viewport.scrollTop = 0;
        }
        this.renderVirtualPageBreaks();
        this.renderMarginComments();
      }
      this.#syncEdgeButtons();
      this.updateMetricsUI();
      this.onChapterChange?.(chIdx);
      this.onProgressSave?.(this.getProgressState());

      if (this._pendingScrollRatio && document.fonts?.ready) {
        document.fonts.ready.then(() => {
          if (seq !== this._renderSeq || this._userScrolled || !this._pendingScrollRatio || !this.viewport) return;
          if (isPaged) {
            this.measurePagedColumns({ keepIndex: false });
            const targetCol = Math.round(this._pendingScrollRatio * Math.max(0, this.pagedTotal - 1));
            this.goToPagedColumn(targetCol, false);
          } else {
            const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
            this.viewport.scrollTop = Math.round(maxScroll * this._pendingScrollRatio);
          }
          this.updateMetricsUI();
        });
      }
    });
  }

  closeFootnotePopover() {
    if (this.footnotePopover) this.footnotePopover.hidden = true;
    this._pendingFootnoteTarget = null;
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

    const left = clamp(
      linkRect.left + linkRect.width / 2 - viewRect.left - popW / 2,
      12,
      Math.max(12, viewRect.width - popW - 12),
    );
    const spaceBelow = viewRect.bottom - linkRect.bottom;
    const top =
      spaceBelow >= popH + 18
        ? linkRect.bottom - viewRect.top + 8
        : clamp(linkRect.top - viewRect.top - popH - 8, 12, Math.max(12, viewRect.height - popH - 12));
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
      readFrac = clamp((this.pagedIndex + 1) / tot, 0, 1);
      remFrac = clamp(1 - this.pagedIndex / tot, 0, 1);
    } else {
      const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
      const ratio = maxScroll > 0 ? clamp(this.viewport.scrollTop / maxScroll, 0, 1) : 1;
      readFrac = maxScroll > 0 ? ratio : 1;
      remFrac = 1 - ratio;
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
    if (interactive) {
      this.metricsBar.title =
        this._metricsCompactMode === "book"
          ? "Toque para ver tempo do capítulo"
          : "Toque para ver tempo do livro";
    } else {
      this.metricsBar.removeAttribute("title");
    }
  }

  #renderChapterMeta(chapter, chIdx, total) {
    if (!this.chapterMeta) return;
    this.chapterMeta.replaceChildren();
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

  renderVirtualPageBreaks() {
    if (!this.pageBreaksLayer) return;
    this.pageBreaksLayer.replaceChildren();
    if (
      !S.doc?.isReflow ||
      this.isPaged() ||
      !S.ebookPrefs.virtualBreaks ||
      !this.content ||
      !this.article
    ) {
      return;
    }

    const step = clamp(Number(S.ebookPrefs.virtualBreakHeight) || 900, 550, 1400);
    const contentTop = this.content.offsetTop;
    const contentBottom = contentTop + this.content.offsetHeight;
    if (contentBottom - contentTop < step * 1.15) return;

    const artRect = this.article.getBoundingClientRect();
    const blockBottoms = [];
    for (const blk of this.content.querySelectorAll("p, h1, h2, h3, h4, blockquote, pre, ul, ol, table, hr, figure")) {
      const bRect = blk.getBoundingClientRect();
      if (!bRect.height) continue;
      blockBottoms.push(bRect.bottom - artRect.top);
    }

    let cursorY = contentTop;
    let pageNum = 2;
    const tolerance = 140;
    const tailMargin = 120;

    while (cursorY + step < contentBottom - tailMargin) {
      const target = cursorY + step;
      let bestY = null;
      let bestDist = Infinity;
      for (const b of blockBottoms) {
        if (b <= cursorY + step * 0.55 || b >= contentBottom - tailMargin) continue;
        const d = Math.abs(b - target);
        if (d <= tolerance && d < bestDist) {
          bestDist = d;
          bestY = b;
        }
      }
      const breakY = bestY ?? target;
      const line = el("div", "rf-vpage-break");
      line.style.top = `${Math.round(breakY)}px`;
      line.appendChild(el("span", "rf-vpage-label", `Pág. ${pageNum++}`));
      this.pageBreaksLayer.appendChild(line);
      cursorY = breakY;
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
    if (!S.doc?.isReflow) return;
    const chIdx = clamp(Number(index) || 0, 0, S.doc.chapters.length - 1);
    if (chIdx === S.chapterIndex && anchorId && !opts.forceRender) {
      this.scrollToAnchor(anchorId);
      return;
    }
    this.renderChapter(chIdx, { ...opts, anchorId });
  }

  goToPage(pageNo) {
    this.goToChapter((Number(pageNo) || 1) - 1);
  }

  next() {
    if (!S.doc?.isReflow) return;
    if (this.isPaged()) {
      if (this.pagedIndex < this.pagedTotal - 1) {
        this.goToPagedColumn(this.pagedIndex + 1, true);
        return;
      }
    }
    if (S.chapterIndex < S.doc.chapters.length - 1) {
      this.renderChapter(S.chapterIndex + 1);
    }
  }

  prev() {
    if (!S.doc?.isReflow) return;
    if (this.isPaged()) {
      if (this.pagedIndex > 0) {
        this.goToPagedColumn(this.pagedIndex - 1, true);
        return;
      }
    }
    if (S.chapterIndex > 0) {
      this.renderChapter(S.chapterIndex - 1, { atEnd: this.isPaged() });
    }
  }

  measurePagedColumns({ keepIndex = true } = {}) {
    if (!this.viewport || !this.isPaged()) return;
    if (this.pagedSentinel) this.pagedSentinel.style.left = "0px";
    const stride = Math.max(1, this.viewport.clientWidth);
    const total = Math.max(1, Math.ceil((this.viewport.scrollWidth - 4) / stride));
    if (this.pagedSentinel) {
      this.pagedSentinel.style.left = `${total * stride - 1}px`;
    }
    this.pagedTotal = total;
    if (keepIndex) {
      this.pagedIndex = clamp(this.pagedIndex, 0, total - 1);
      this.viewport.scrollLeft = this.pagedIndex * stride;
    } else {
      this.pagedIndex = clamp(this.pagedIndex, 0, total - 1);
    }
    this.#syncEdgeButtons();
  }

  goToPagedColumn(colIndex, smooth = true) {
    if (!this.viewport) return;
    const stride = Math.max(1, this.viewport.clientWidth);
    this.pagedIndex = clamp(colIndex, 0, Math.max(0, this.pagedTotal - 1));
    this.viewport.scrollTo({
      left: this.pagedIndex * stride,
      behavior: smooth ? "smooth" : "auto",
    });
    this.#syncEdgeButtons();
    this.updateMetricsUI();
    this.onChapterChange?.(S.chapterIndex);
  }

  scrollToAnchor(anchorId) {
    if (!anchorId || !this.content) return;
    this.onBeforeScrollJump?.();
    const clean = anchorId.replace(/^#/, "");
    const target =
      this.content.querySelector(`[id="${CSS.escape(clean)}"]`) ||
      this.content.querySelector(`a[name="${CSS.escape(clean)}"]`);
    if (!target) return;
    if (this.isPaged() && this.viewport) {
      if (S.ebookRotation) {
        target.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
      } else {
        const stride = Math.max(1, this.viewport.clientWidth);
        const vpRect = this.viewport.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const absLeft = tRect.left - vpRect.left + this.viewport.scrollLeft;
        const col = Math.floor(Math.max(0, absLeft) / stride);
        this.goToPagedColumn(col, true);
      }
    } else {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  scrollToAnnotation(annotId) {
    if (!this.content) return;
    const mark = this.content.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(annotId)}"]`);
    if (!mark) return;
    if (this.isPaged() && this.viewport) {
      if (S.ebookRotation) {
        mark.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
      } else {
        const stride = Math.max(1, this.viewport.clientWidth);
        const vpRect = this.viewport.getBoundingClientRect();
        const mRect = mark.getBoundingClientRect();
        const absLeft = mRect.left - vpRect.left + this.viewport.scrollLeft;
        const col = Math.floor(Math.max(0, absLeft) / stride);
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
    const base = `Cap. ${S.chapterIndex + 1} / ${chTotal}`;
    if (this.isPaged() && this.pagedTotal > 1) {
      return `${base} · ${this.pagedIndex + 1}/${this.pagedTotal}`;
    }
    return base;
  }

  renderChapterAnnotations() {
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
        typeof a.startOffset === "number" &&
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
    if (this.isPaged()) {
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
