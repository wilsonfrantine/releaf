/** Adaptive PDF Reader with continuous, single, and two-page spread layouts. */

import { S, getDeviceMemoryProfile, isDesktopWide } from "./state.js";
import { $, clamp, debounce, el } from "./utils.js";

const EVICT_DISTANCE = 10;
const SPREAD_MIN_WIDTH = 900;
const VIRTUALIZE_THRESHOLD_PAGES = 40;
const CONTINUOUS_GAP_PX = 18;

export class ReaderController {
  constructor({
    onPageChange,
    onPaperChange,
    onSlotMounted,
    onTextLayerReady,
    onFitChange,
    onZoomActivity,
    onBeforeScrollJump,
    onDoubleClickZoom,
    onJumpHistoryChange,
    onShowNativeNote,
  }) {
    this.onPageChange = onPageChange;
    this.onPaperChange = onPaperChange;
    this.onSlotMounted = onSlotMounted;
    this.onTextLayerReady = onTextLayerReady;
    this.onFitChange = onFitChange;
    this.onZoomActivity = onZoomActivity;
    this.onBeforeScrollJump = onBeforeScrollJump;
    this.onDoubleClickZoom = onDoubleClickZoom;
    this.onJumpHistoryChange = onJumpHistoryChange;
    this.onShowNativeNote = onShowNativeNote;
    this.jumpHistory = [];
    this.observer = null;
    this.slots = new Map();
    this.activeTasks = new Map();
    this.renderedPages = new Set();
    this.renderedWidths = new Map();
    this.canvasPixels = new Map();
    this.prefixY = [0, 0];
    this.totalVirtualHeight = 0;
    this.mountedWindow = { start: 1, end: 0 };
    this._topSpacer = null;
    this._bottomSpacer = null;
    this.basePageWidth = 595;
    this.basePageHeight = 842;
    this.resizeObserver = null;
    this.isBuilding = false;
    this.overlayHideTimer = null;
    this.pinchState = null;
    this.isZooming = false;
    this._zoomFlagTimer = null;
    this._wheelAnchor = null;
    this._wheelAnchorTimer = null;
    this._preDblZoom = null;
    this._lastTap = null;
    this._lastDblZoomAt = 0;
    this.settleZoomDebounced = null;
    this._pendingInitialFit = false;
  }

  init() {
    const scroll = $("readerScroll");
    const view = $("readerView");
    const overlay = $("readNavOverlay");
    if (!scroll) return;

    this.resizeObserver = new ResizeObserver(
      debounce(() => {
        if (S.mode === "read" && S.doc && !S.showingHome && !S.showingResults) {
          this.refreshLayoutSizes();
        }
      }, 220)
    );
    this.resizeObserver.observe(scroll);

    scroll.addEventListener(
      "scroll",
      debounce(() => {
        this.syncVisiblePage();
        this.revealNavOverlay();
      }, 60),
      { passive: true }
    );

    view?.addEventListener("pointermove", () => this.revealNavOverlay(), { passive: true });
    overlay?.addEventListener("pointerenter", () => clearTimeout(this.overlayHideTimer));
    overlay?.addEventListener("pointerleave", () => this.revealNavOverlay());
    this.syncNavOverlayMode();

    this.settleZoomDebounced = debounce(() => {
      if (S.mode === "read" && S.doc) {
        this.refreshLayoutSizes();
      }
    }, 160);

    // Desktop Ctrl/Cmd + Wheel zoom (captured across workspace so page zoom never triggers)
    window.addEventListener(
      "wheel",
      (e) => {
        const ws = $("viewWorkspace");
        if (
          !(e.ctrlKey || e.metaKey) ||
          !ws ||
          ws.hidden ||
          S.mode !== "read" ||
          !S.doc ||
          S.doc.isReflow
        ) {
          return;
        }
        e.preventDefault();
        const currentRatio = this.computeTargetWidth(S.readPage) / this.referenceWidth();
        const factor =
          Math.abs(e.deltaY) >= 40
            ? e.deltaY < 0
              ? 1.09
              : 1 / 1.09
            : Math.exp(-clamp(e.deltaY, -60, 60) * 0.0045);
        this.zoomTo(currentRatio * factor, {
          clientX: e.clientX,
          clientY: e.clientY,
          settleNow: false,
          reuseWheelAnchor: true,
        });
      },
      { passive: false }
    );

    // Mobile 2-finger Pan + Pinch-to-Zoom on reader stage
    const touchTarget = view || scroll;
    touchTarget.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2 && S.mode === "read" && S.doc && !S.doc.isReflow) {
          e.preventDefault();
          scroll.scrollTo({ left: scroll.scrollLeft, top: scroll.scrollTop, behavior: "instant" });
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
          const midX = (t0.clientX + t1.clientX) / 2;
          const midY = (t0.clientY + t1.clientY) / 2;
          const startWidth = this.computeTargetWidth(S.readPage);
          const startZoom = startWidth / this.referenceWidth();
          this.pinchState = {
            startDist: Math.max(10, startDist),
            startZoom,
            startWidth,
            finalZoom: startZoom,
            startMidX: midX,
            startMidY: midY,
            lastMidX: midX,
            lastMidY: midY,
            startScrollLeft: scroll.scrollLeft,
            startScrollTop: scroll.scrollTop,
            isZoomGesture: false,
            originX: 0,
            originY: 0,
            anchor: null,
          };
          this.markZooming(600);
        }
      },
      { passive: false }
    );

    touchTarget.addEventListener(
      "touchmove",
      (e) => {
        if (!this.pinchState || e.touches.length !== 2) return;
        e.preventDefault();
        const st = this.pinchState;
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        const scaleRatio = dist / st.startDist;

        if (!st.isZoomGesture) {
          if (Math.abs(scaleRatio - 1) < 0.07) {
            scroll.scrollLeft = Math.max(0, st.startScrollLeft - (midX - st.startMidX));
            scroll.scrollTop = Math.max(0, st.startScrollTop - (midY - st.startMidY));
            st.lastMidX = midX;
            st.lastMidY = midY;
            this.markZooming(300);
            return;
          }
          st.isZoomGesture = true;
          st.startDist = Math.max(10, dist);
          st.startMidX = midX;
          st.startMidY = midY;
          st.anchor = this.captureZoomAnchor(midX, midY);
          const container = $("readerPages");
          const pagesRect = container?.getBoundingClientRect();
          st.originX = pagesRect ? midX - pagesRect.left : 0;
          st.originY = pagesRect ? midY - pagesRect.top : 0;
          container?.classList.add("is-pinching");
        }

        const nextZoom = clamp(st.startZoom * (dist / st.startDist), 0.45, 4.0);
        const minW = this.effectiveLayout() === "spread" ? 220 : 240;
        const maxW = this.effectiveLayout() === "spread" ? 1800 : 3600;
        const nextWidth = clamp(this.referenceWidth() * nextZoom, minW, maxW);
        const visualScale = nextWidth / Math.max(1, st.startWidth);
        const tx = midX - st.startMidX + st.originX * (1 - visualScale);
        const ty = midY - st.startMidY + st.originY * (1 - visualScale);
        const container = $("readerPages");
        if (container) {
          container.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${visualScale})`;
        }
        st.lastMidX = midX;
        st.lastMidY = midY;
        st.finalZoom = nextZoom;
        this.updateZoomUI(nextWidth);
        this.markZooming(400);
      },
      { passive: false }
    );

    const endPinch = (e) => {
      if (!this.pinchState) return;
      if (e.touches && e.touches.length >= 2) return;
      const st = this.pinchState;
      this.pinchState = null;
      const container = $("readerPages");
      if (container) {
        container.style.transform = "";
        container.classList.remove("is-pinching");
      }
      if (!st.isZoomGesture) {
        this.syncVisiblePage();
        return;
      }
      S.readFit = "custom";
      S.readZoom = st.finalZoom;
      this.applyGeometryOnly();
      this.restoreZoomAnchor(st.anchor, st.lastMidX, st.lastMidY);
      this.onFitChange?.("custom");
      this.markZooming(300);
      this.refreshLayoutSizes();
    };
    touchTarget.addEventListener("touchend", endPinch, { passive: true });
    touchTarget.addEventListener("touchcancel", endPinch, { passive: true });

    for (const evt of ["gesturestart", "gesturechange", "gestureend"]) {
      touchTarget.addEventListener(
        evt,
        (e) => {
          if (S.mode === "read" && S.doc && !S.doc.isReflow) {
            e.preventDefault();
          }
        },
        { passive: false }
      );
    }

    scroll.addEventListener("click", (e) => {
      if (
        e.target.closest(
          ".annot-pin, .annot-popover, .selection-popover, .margin-comment-card, .read-nav-overlay, button, input, select, a"
        )
      ) {
        return;
      }
      if (S.annotTool !== "select") return;
      const sel = window.getSelection()?.toString().trim();
      if (sel) return;

      this.revealNavOverlay();
    });

    const isZoomableTarget = (target) =>
      Boolean(target?.closest?.(".reader-page-slot")) &&
      !target.closest(
        ".annot-pin, .annot-popover, .selection-popover, .margin-comment-card, .read-nav-overlay, .page-bookmark-ribbon, .bookmark-popover, .annot-handle-btn, button, input, select, textarea, a"
      );

    scroll.addEventListener("dblclick", (e) => {
      if (S.mode !== "read" || !S.doc || S.doc.isReflow) return;
      if (S.annotTool !== "select" && S.annotTool !== "pan") return;
      if (performance.now() - this._lastDblZoomAt < 350) return;
      if (!isZoomableTarget(e.target)) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      this.toggleDoubleClickZoom(e.clientX, e.clientY);
    });

    let touchTapStart = null;
    scroll.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "touch" || !e.isPrimary) {
          touchTapStart = null;
          return;
        }
        if (S.mode !== "read" || !S.doc || S.doc.isReflow || this.pinchState) {
          touchTapStart = null;
          return;
        }
        if (S.annotTool !== "select" && S.annotTool !== "pan") {
          touchTapStart = null;
          return;
        }
        if (!isZoomableTarget(e.target)) {
          touchTapStart = null;
          return;
        }
        touchTapStart = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
      },
      { passive: true }
    );

    scroll.addEventListener(
      "pointerup",
      (e) => {
        if (!touchTapStart || e.pointerId !== touchTapStart.pointerId) return;
        const start = touchTapStart;
        touchTapStart = null;
        if (this.pinchState || this.isZooming) return;
        const now = performance.now();
        if (now - start.t > 260 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) return;
        if (
          this._lastTap &&
          now - this._lastTap.t < 320 &&
          Math.hypot(e.clientX - this._lastTap.x, e.clientY - this._lastTap.y) < 32
        ) {
          this._lastTap = null;
          window.getSelection()?.removeAllRanges();
          this.toggleDoubleClickZoom(e.clientX, e.clientY);
          return;
        }
        this._lastTap = { x: e.clientX, y: e.clientY, t: now };
      },
      { passive: true }
    );

    scroll.addEventListener("pointercancel", () => {
      touchTapStart = null;
    });
  }

  syncNavOverlayMode() {
    const overlay = $("readNavOverlay");
    if (!overlay) return;
    const mode = S.annotPrefs?.readNavOverlay || "auto";
    overlay.dataset.overlayMode = mode;
    if (mode === "always") {
      overlay.classList.add("is-visible");
      clearTimeout(this.overlayHideTimer);
    } else if (mode === "hidden") {
      overlay.classList.remove("is-visible");
      clearTimeout(this.overlayHideTimer);
    } else {
      this.revealNavOverlay();
    }
  }

  revealNavOverlay() {
    const overlay = $("readNavOverlay");
    if (!overlay) return;
    const mode = S.annotPrefs?.readNavOverlay || "auto";
    if (mode !== "auto") return;
    overlay.classList.add("is-visible");
    clearTimeout(this.overlayHideTimer);
    this.overlayHideTimer = setTimeout(() => {
      if (document.activeElement?.closest?.("#readNavOverlay")) return;
      overlay.classList.remove("is-visible");
    }, 2200);
  }

  getSlot(pageNo) {
    return this.slots.get(pageNo) || null;
  }

  pulsePage(pageNo) {
    const slot = this.getSlot(pageNo);
    if (!slot) return;
    slot.classList.remove("is-pulsing");
    void slot.offsetWidth;
    slot.classList.add("is-pulsing");
    setTimeout(() => slot.classList.remove("is-pulsing"), 950);
  }

  flashAnnotation(pageNo, annotId) {
    const slot = this.getSlot(pageNo);
    if (!slot || !annotId) return;
    const targets = slot.querySelectorAll(`[data-annot-id="${CSS.escape(annotId)}"]`);
    if (!targets.length) {
      this.pulsePage(pageNo);
      return;
    }
    targets.forEach((node) => {
      node.classList.remove("is-flash");
      void node.getBoundingClientRect();
      node.classList.add("is-flash");
    });
    setTimeout(() => {
      targets.forEach((node) => node.classList.remove("is-flash"));
    }, 1150);
  }

  effectiveLayout() {
    if (S.readLayout === "spread") {
      const w = $("readerScroll")?.clientWidth || window.innerWidth;
      return w >= SPREAD_MIN_WIDTH ? "spread" : "single";
    }
    return S.readLayout;
  }

  async mountDocument(doc) {
    this.teardown();
    this.jumpHistory = [];
    this.onJumpHistoryChange?.(this.jumpHistory);
    if (!doc) return;

    await this.#measureSamplePages(doc);

    S.readPage = clamp(S.readPage || 1, 1, doc.pageCount);
    const scroll = $("readerScroll");
    if (scroll && scroll.clientWidth > 0) {
      this._pendingInitialFit = false;
      this.applyInitialFit();
    } else {
      this._pendingInitialFit = true;
    }
    this.buildSlots();
    this.syncPaper();
    this.goToPage(S.readPage, { smooth: false });
  }

  async #measureSamplePages(doc) {
    try {
      const sampleCount = Math.min(5, doc.pageCount);
      const widths = [];
      const heights = [];
      for (let p = 1; p <= sampleCount; p++) {
        const { viewport } = await doc.getPageViewport(p, 1);
        widths.push(viewport.width);
        heights.push(viewport.height);
      }
      widths.sort((a, b) => a - b);
      heights.sort((a, b) => a - b);
      const mid = Math.floor(widths.length / 2);
      this.basePageWidth = widths[mid] || 595;
      this.basePageHeight = heights[mid] || 842;
    } catch {
      this.basePageWidth = 595;
      this.basePageHeight = 842;
    }
  }

  recordJumpFrom(fromPage = S.readPage, targetPage = null) {
    const p = clamp(Math.round(fromPage || 1), 1, S.doc?.pageCount || 1);
    if (targetPage !== null && Math.round(targetPage) === p) return;
    if (this.jumpHistory.at(-1) === p) return;
    this.jumpHistory.push(p);
    if (this.jumpHistory.length > 20) {
      this.jumpHistory.shift();
    }
    this.onJumpHistoryChange?.(this.jumpHistory);
  }

  navigateFromLink(targetPage, fromPage = S.readPage) {
    if (!S.doc) return;
    const dest = clamp(Math.round(targetPage), 1, S.doc.pageCount);
    this.recordJumpFrom(fromPage, dest);
    this.goToPage(dest);
  }

  jumpBack() {
    if (!S.doc || !this.jumpHistory.length) return false;
    const prevPage = this.jumpHistory.pop();
    this.onJumpHistoryChange?.(this.jumpHistory);
    this.goToPage(prevPage);
    return true;
  }

  async setRotation(deg) {
    if (!S.doc || S.doc.isReflow) return;
    const norm = ((Math.round(Number(deg) || 0) % 360) + 360) % 360;
    const valid = [0, 90, 180, 270].includes(norm) ? norm : 0;
    S.pdfRotation = valid;
    S.doc.setExtraRotation?.(valid);
    await this.#measureSamplePages(S.doc);
    this.buildSlots();
    this.goToPage(S.readPage, { smooth: false });
  }

  applyInitialFit() {
    const scroll = $("readerScroll");
    if (isDesktopWide() && scroll && scroll.clientWidth > 0 && this.effectiveLayout() !== "spread") {
      const padX = 56;
      const availW = Math.max(260, scroll.clientWidth - padX);
      const marginReserve =
        window.innerWidth >= 1280 && S.annotations?.some((a) => a.type === "note" || !!a.comment)
          ? 256
          : 0;
      const maxReadable = Math.max(260, availW - marginReserve);
      const targetW = clamp(Math.min(Math.round(scroll.clientWidth * 0.8), maxReadable), 260, 1600);
      S.readFit = "custom";
      S.readZoom = clamp(targetW / this.referenceWidth(), 0.45, 4.0);
    } else {
      S.readFit = "width";
      S.readZoom = this.computeTargetWidth(S.readPage) / this.referenceWidth();
    }
  }

  teardown() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    for (const ref of this.activeTasks.values()) {
      try {
        ref.task?.cancel();
      } catch {
        // Ignore cancellation errors.
      }
    }
    this.activeTasks.clear();
    this.renderedPages.clear();
    this.renderedWidths.clear();
    this.canvasPixels.clear();
    this.slots.clear();
    this.prefixY = [0, 0];
    this.totalVirtualHeight = 0;
    this.mountedWindow = { start: 1, end: 0 };
    this._topSpacer = null;
    this._bottomSpacer = null;
    this._preDblZoom = null;
    this._lastTap = null;
    const container = $("readerPages");
    if (container) {
      for (const canvas of container.querySelectorAll("canvas")) {
        canvas.width = 0;
        canvas.height = 0;
      }
      container.replaceChildren();
    }
  }

  referenceWidth() {
    return Math.max(this.basePageWidth || 595, 595);
  }

  computeFitWidth(pageNo = S.readPage) {
    const scroll = $("readerScroll");
    if (!scroll) return 720;
    const padX = window.innerWidth <= 768 ? 20 : 56;
    const availW = Math.max(260, scroll.clientWidth - padX);
    if (this.effectiveLayout() === "spread") {
      const gap = 16;
      const singleMaxW = Math.max(220, (availW - gap) / 2);
      return clamp(singleMaxW, 240, 1100);
    }
    const marginReserve =
      window.innerWidth >= 1280 && S.annotations?.some((a) => a.type === "note" || !!a.comment)
        ? 256
        : 0;
    const maxReadable = window.innerWidth <= 768 ? availW : Math.max(260, availW - marginReserve);
    return clamp(maxReadable, 260, 1440);
  }

  computeTargetWidth(pageNo = S.readPage) {
    const scroll = $("readerScroll");
    if (!scroll) return 720;

    const topbarReserve = 48;
    const padX = window.innerWidth <= 768 ? 20 : 56;
    const padY = (window.innerWidth <= 768 ? 28 : 48) + topbarReserve;
    const availW = Math.max(260, scroll.clientWidth - padX);
    const availH = Math.max(320, scroll.clientHeight - padY);
    const layout = this.effectiveLayout();
    const ratio = S.doc?.ratioCache.get(pageNo) || this.basePageHeight / this.basePageWidth;
    const refW = this.referenceWidth();

    if (layout === "spread") {
      const gap = 16;
      const singleMaxW = Math.max(220, (availW - gap) / 2);
      if (S.readFit === "page") {
        return clamp(Math.min(singleMaxW, availH / ratio), 220, 1100);
      }
      if (S.readFit === "width") {
        return this.computeFitWidth(pageNo);
      }
      return clamp(refW * S.readZoom, 220, 1800);
    }

    if (S.readFit === "page") {
      return clamp(Math.min(availW, availH / ratio), 240, availW);
    }
    if (S.readFit === "width") {
      return this.computeFitWidth(pageNo);
    }
    return clamp(refW * S.readZoom, 240, 3600);
  }

  isVirtualized() {
    return Boolean(
      S.doc &&
      !S.doc.isReflow &&
      this.effectiveLayout() === "continuous" &&
      S.doc.pageCount > VIRTUALIZE_THRESHOLD_PAGES
    );
  }

  #continuousGap() {
    return S.annotPrefs?.seamlessPages && this.effectiveLayout() === "continuous" ? 0 : CONTINUOUS_GAP_PX;
  }

  #slotVisibleHeight(pageNo, targetW) {
    const defaultRatio = this.basePageHeight / this.basePageWidth;
    const ratio = S.doc?.ratioCache.get(pageNo) || defaultRatio;
    const innerH = Math.round(targetW * ratio);
    const seamless = Boolean(S.annotPrefs?.seamlessPages && this.effectiveLayout() === "continuous");
    const trimFrac = seamless ? clamp(Number(S.annotPrefs?.trimVerticalPct) || 0, 0, 20) / 100 : 0;
    const trimPx = Math.round(innerH * trimFrac);
    return Math.max(40, innerH - trimPx * 2);
  }

  #rebuildPrefixY() {
    if (!S.doc) return;
    const total = S.doc.pageCount;
    const gap = this.#continuousGap();
    const prefix = new Float64Array(total + 2);
    prefix[1] = 0;
    const targetW = this.computeTargetWidth(S.readPage);
    for (let p = 1; p <= total; p++) {
      prefix[p + 1] = prefix[p] + this.#slotVisibleHeight(p, targetW) + gap;
    }
    this.prefixY = prefix;
    this.totalVirtualHeight = Math.max(0, prefix[total + 1] - gap);
  }

  #updateVirtualSpacers() {
    if (!this.isVirtualized() || !S.doc || !this._topSpacer || !this._bottomSpacer) return;
    const total = S.doc.pageCount;
    const gap = this.#continuousGap();
    const { start, end } = this.mountedWindow;
    if (start > 1) {
      this._topSpacer.hidden = false;
      this._topSpacer.style.height = `${Math.max(0, Math.round(this.prefixY[start] - gap))}px`;
    } else {
      this._topSpacer.hidden = true;
      this._topSpacer.style.height = "0px";
    }
    if (end < total && end >= 1) {
      this._bottomSpacer.hidden = false;
      this._bottomSpacer.style.height = `${Math.max(0, Math.round(this.totalVirtualHeight - this.prefixY[end + 1]))}px`;
    } else {
      this._bottomSpacer.hidden = true;
      this._bottomSpacer.style.height = "0px";
    }
  }

  #pageAtScrollY(scrollY) {
    if (!S.doc) return 1;
    const total = S.doc.pageCount;
    let lo = 1;
    let hi = total;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.prefixY[mid] <= scrollY) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return clamp(lo, 1, total);
  }

  #isPageProtected(pageNo) {
    const wrap = this.slots.get(pageNo);
    if (!wrap) return false;
    if (wrap.querySelector(".pdf-sel-layer")) return true;
    const activeEl = document.activeElement;
    if (activeEl && wrap.contains(activeEl) && activeEl.closest(".annotationLayer")) return true;
    return false;
  }

  #disposeSlotRender(pageNo) {
    const ref = this.activeTasks.get(pageNo);
    if (ref?.task) {
      try {
        ref.task.cancel();
      } catch {
        // Ignore cancellation error.
      }
      this.activeTasks.delete(pageNo);
    }
    const slot = this.slots.get(pageNo);
    if (slot) {
      const canvas = slot.querySelector("canvas");
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.remove();
      }
      slot.querySelector(".textLayer")?.replaceChildren();
      slot.querySelector(".annotationLayer")?.replaceChildren();
      slot.classList.remove("is-ready", "is-rendering");
    }
    S.doc?.cleanupPage?.(pageNo);
    this.renderedPages.delete(pageNo);
    this.renderedWidths.delete(pageNo);
    this.canvasPixels.delete(pageNo);
  }

  #createSlot(pageNo) {
    const wrap = el("div", "reader-page-wrap");
    wrap.dataset.page = String(pageNo);

    const slot = el("div", "reader-page-slot");
    const inner = el("div", "reader-page-inner");

    const textLayer = el("div", "textLayer");
    const annotationLayer = el("div", "annotationLayer");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "annot-svg");
    const initRatio = S.doc?.ratioCache.get(pageNo) || this.basePageHeight / this.basePageWidth;
    const initVh = Math.max(100, Math.round(1000 * initRatio));
    svg.setAttribute("viewBox", `0 0 1000 ${initVh}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.dataset.vh = String(initVh);
    const pinsLayer = el("div", "annot-pins-layer");
    const drawLayer = el("div", "annot-draw-layer");

    inner.append(textLayer, annotationLayer, svg, pinsLayer, drawLayer);
    slot.appendChild(inner);

    const marginLayer = el("div", "margin-comments");
    const badge = el("span", "reader-page-num", String(pageNo));
    wrap.append(slot, marginLayer, badge);

    this.applyPageGeometry(wrap, pageNo, this.computeTargetWidth(pageNo));
    this.slots.set(pageNo, wrap);
    this.onSlotMounted?.(pageNo, wrap);
    return wrap;
  }

  ensureVirtualWindow(anchorPage) {
    if (!this.isVirtualized() || !S.doc || !this._bottomSpacer) return;
    const container = $("readerPages");
    if (!container) return;
    const total = S.doc.pageCount;
    const radius = getDeviceMemoryProfile().domWindowRadius;
    const nextStart = clamp(anchorPage - radius, 1, total);
    const nextEnd = clamp(anchorPage + radius, 1, total);
    if (nextStart === this.mountedWindow.start && nextEnd === this.mountedWindow.end) {
      return;
    }

    // Unmount slots outside [nextStart, nextEnd]
    for (const pageNo of [...this.slots.keys()]) {
      if (pageNo < nextStart || pageNo > nextEnd) {
        const wrap = this.slots.get(pageNo);
        this.#disposeSlotRender(pageNo);
        if (wrap) {
          this.observer?.unobserve(wrap);
          wrap.remove();
        }
        this.slots.delete(pageNo);
      }
    }

    // Mount missing pages in descending order so nextSibling references are already in place
    let nextRef = this._bottomSpacer;
    for (let p = nextEnd; p >= nextStart; p--) {
      let wrap = this.slots.get(p);
      if (!wrap) {
        wrap = this.#createSlot(p);
        this.observer?.observe(wrap);
      }
      if (wrap.nextSibling !== nextRef) {
        container.insertBefore(wrap, nextRef);
      }
      nextRef = wrap;
    }

    this.mountedWindow = { start: nextStart, end: nextEnd };
    this.#updateVirtualSpacers();
  }

  buildSlots() {
    const container = $("readerPages");
    const scroll = $("readerScroll");
    if (!container || !scroll || !S.doc) return;

    this.teardown();
    this.isBuilding = true;

    const layout = this.effectiveLayout();
    const seamless = Boolean(S.annotPrefs?.seamlessPages && layout === "continuous");
    container.dataset.layout = layout;
    container.dataset.paper = S.paper;
    container.classList.toggle("is-seamless", seamless);

    const frag = document.createDocumentFragment();
    const makeSlot = (pageNo) => this.#createSlot(pageNo);

    if (layout === "single") {
      frag.appendChild(makeSlot(S.readPage));
    } else if (layout === "spread") {
      const coverRow = el("div", "reader-spread-row is-cover");
      coverRow.appendChild(makeSlot(1));
      frag.appendChild(coverRow);
      for (let p = 2; p <= S.doc.pageCount; p += 2) {
        const row = el("div", "reader-spread-row");
        row.appendChild(makeSlot(p));
        if (p + 1 <= S.doc.pageCount) {
          row.appendChild(makeSlot(p + 1));
        }
        frag.appendChild(row);
      }
    } else if (this.isVirtualized()) {
      this.#rebuildPrefixY();
      const topSpacer = el("div", "reader-virtual-spacer");
      topSpacer.id = "readerTopSpacer";
      topSpacer.setAttribute("aria-hidden", "true");
      const bottomSpacer = el("div", "reader-virtual-spacer");
      bottomSpacer.id = "readerBottomSpacer";
      bottomSpacer.setAttribute("aria-hidden", "true");
      this._topSpacer = topSpacer;
      this._bottomSpacer = bottomSpacer;

      const radius = getDeviceMemoryProfile().domWindowRadius;
      const start = clamp(S.readPage - radius, 1, S.doc.pageCount);
      const end = clamp(S.readPage + radius, 1, S.doc.pageCount);
      frag.appendChild(topSpacer);
      for (let p = start; p <= end; p++) {
        frag.appendChild(makeSlot(p));
      }
      frag.appendChild(bottomSpacer);
      this.mountedWindow = { start, end };
    } else {
      for (let p = 1; p <= S.doc.pageCount; p++) {
        frag.appendChild(makeSlot(p));
      }
    }

    container.appendChild(frag);
    this.#updateVirtualSpacers();

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const pageNo = Number(entry.target.dataset.page);
          this.renderSlot(pageNo);
        }
      },
      { root: scroll, rootMargin: "700px 0px" }
    );

    for (const slot of this.slots.values()) {
      this.observer.observe(slot);
    }

    this.isBuilding = false;
    if (layout === "single") {
      this.renderSlot(S.readPage);
    }
    this.updateZoomUI(this.computeTargetWidth(S.readPage));
  }

  applyPageGeometry(wrap, pageNo, targetW = this.computeTargetWidth(pageNo)) {
    if (!wrap || !S.doc) return;
    const defaultRatio = this.basePageHeight / this.basePageWidth;
    const ratio = S.doc.ratioCache.get(pageNo) || defaultRatio;
    const innerH = Math.round(targetW * ratio);
    const seamless = Boolean(S.annotPrefs?.seamlessPages && this.effectiveLayout() === "continuous");
    const trimFrac = seamless ? clamp(Number(S.annotPrefs?.trimVerticalPct) || 0, 0, 20) / 100 : 0;
    const trimPx = Math.round(innerH * trimFrac);
    const visibleH = Math.max(40, innerH - trimPx * 2);

    const slot = wrap.querySelector(".reader-page-slot");
    const inner = wrap.querySelector(".reader-page-inner");
    wrap.style.width = `${Math.round(targetW)}px`;
    if (slot) {
      slot.style.width = `${Math.round(targetW)}px`;
      slot.style.height = `${visibleH}px`;
    }
    if (inner) {
      inner.style.width = `${Math.round(targetW)}px`;
      inner.style.height = `${innerH}px`;
      inner.style.setProperty("--page-w", `${Math.round(targetW)}px`);
      inner.style.marginTop = trimPx > 0 ? `${-trimPx}px` : "0px";
      const textLayer = inner.querySelector(".textLayer");
      if (textLayer?.dataset.baseWidth) {
        const bw = Number(textLayer.dataset.baseWidth);
        if (bw > 0) {
          textLayer.style.setProperty("--scale-factor", String(targetW / bw));
        }
      }
      const svg = inner.querySelector(".annot-svg");
      if (svg) {
        const vh = Math.max(100, Math.round(1000 * ratio));
        const prevVh = svg.dataset.vh;
        if (prevVh !== String(vh)) {
          svg.setAttribute("viewBox", `0 0 1000 ${vh}`);
          svg.dataset.vh = String(vh);
          if (prevVh) {
            this.onSlotMounted?.(pageNo, wrap);
          }
        }
      }
    }
  }

  syncSeamlessMode() {
    const container = $("readerPages");
    if (!container || !S.doc) return;
    const seamless = Boolean(S.annotPrefs?.seamlessPages && this.effectiveLayout() === "continuous");
    container.classList.toggle("is-seamless", seamless);
    if (this.isVirtualized()) this.#rebuildPrefixY();
    for (const [pageNo, wrap] of this.slots.entries()) {
      this.applyPageGeometry(wrap, pageNo, this.computeTargetWidth(pageNo));
    }
    this.#updateVirtualSpacers();
  }

  applyGeometryOnly() {
    if (!S.doc) return;
    if (this.isVirtualized()) this.#rebuildPrefixY();
    for (const [pageNo, wrap] of this.slots.entries()) {
      this.applyPageGeometry(wrap, pageNo, this.computeTargetWidth(pageNo));
    }
    this.#updateVirtualSpacers();
    this.updateZoomUI(this.computeTargetWidth(S.readPage));
  }

  refreshLayoutSizes() {
    const scroll = $("readerScroll");
    if (!S.doc || !scroll || scroll.clientWidth === 0 || scroll.clientHeight === 0 || !this.slots.size) {
      return;
    }
    if (this._pendingInitialFit) {
      this._pendingInitialFit = false;
      this.applyInitialFit();
    }
    const layout = this.effectiveLayout();
    const container = $("readerPages");
    if (container && container.dataset.layout !== layout) {
      this.buildSlots();
      this.goToPage(S.readPage, { smooth: false });
      return;
    }

    const seamless = Boolean(S.annotPrefs?.seamlessPages && layout === "continuous");
    container?.classList.toggle("is-seamless", seamless);
    if (this.isVirtualized()) this.#rebuildPrefixY();

    for (const [pageNo, wrap] of this.slots.entries()) {
      const targetW = this.computeTargetWidth(pageNo);
      this.applyPageGeometry(wrap, pageNo, targetW);
      if (this.isNearViewport(wrap)) {
        const prevW = this.renderedWidths.get(pageNo) || 0;
        if (!this.renderedPages.has(pageNo) || Math.abs(prevW - targetW) > 2) {
          this.renderSlot(pageNo);
        }
      }
    }
    this.#updateVirtualSpacers();
    this.updateZoomUI(this.computeTargetWidth(S.readPage));
  }

  isNearViewport(slot) {
    const scroll = $("readerScroll");
    if (!scroll) return false;
    const sRect = scroll.getBoundingClientRect();
    if (sRect.width === 0 || sRect.height === 0) return false;
    const rect = slot.getBoundingClientRect();
    return rect.bottom >= sRect.top - 700 && rect.top <= sRect.bottom + 700;
  }

  async renderSlot(pageNo) {
    const scroll = $("readerScroll");
    if (!S.doc || this.isBuilding || !scroll || scroll.clientWidth === 0) return;
    const wrap = this.slots.get(pageNo);
    const inner = wrap?.querySelector(".reader-page-inner");
    if (!wrap || !inner) return;

    const initialW = this.computeTargetWidth(pageNo);
    const existingCanvas = inner.querySelector("canvas");
    const prevW = this.renderedWidths.get(pageNo) || 0;
    if (existingCanvas && this.renderedPages.has(pageNo) && Math.abs(prevW - initialW) <= 2) {
      wrap.classList.remove("is-rendering");
      return;
    }

    const prevRef = this.activeTasks.get(pageNo);
    if (prevRef && Math.abs((prevRef.targetW || 0) - initialW) <= 2) {
      return;
    }
    if (prevRef?.task) {
      try {
        prevRef.task.cancel();
      } catch {
        // Ignore cancellation error.
      }
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const taskRef = { task: null, targetW: initialW };
    this.activeTasks.set(pageNo, taskRef);
    wrap.classList.add("is-rendering");

    try {
      await S.doc.getPageViewport(pageNo, 1);
      if (this.activeTasks.get(pageNo) !== taskRef) return;

      const targetW = this.computeTargetWidth(pageNo);
      taskRef.targetW = targetW;
      const latestCanvas = inner.querySelector("canvas");
      const latestW = this.renderedWidths.get(pageNo) || 0;
      if (latestCanvas && this.renderedPages.has(pageNo) && Math.abs(latestW - targetW) <= 2) {
        wrap.classList.remove("is-rendering");
        return;
      }

      // Render into an offscreen buffer canvas so visible page never flashes blank.
      const buffer = document.createElement("canvas");
      const completed = await S.doc.renderPageToCanvas(pageNo, buffer, targetW, dpr, taskRef);
      if (!completed || this.activeTasks.get(pageNo) !== taskRef) {
        buffer.width = 0;
        buffer.height = 0;
        return;
      }

      if (latestCanvas) {
        latestCanvas.width = 0;
        latestCanvas.height = 0;
        latestCanvas.replaceWith(buffer);
      } else {
        inner.prepend(buffer);
      }

      this.renderedWidths.set(pageNo, targetW);
      this.renderedPages.add(pageNo);
      this.canvasPixels.set(pageNo, buffer.width * buffer.height);
      const prevVisH = wrap.querySelector(".reader-page-slot")?.offsetHeight || 0;
      this.applyPageGeometry(wrap, pageNo, targetW);
      if (this.isVirtualized()) {
        const newVisH = wrap.querySelector(".reader-page-slot")?.offsetHeight || 0;
        if (Math.abs(newVisH - prevVisH) > 1) {
          this.#rebuildPrefixY();
          this.#updateVirtualSpacers();
        }
      }
      wrap.classList.remove("is-rendering");
      wrap.classList.add("is-ready");

      const textLayer = inner.querySelector(".textLayer");
      if (textLayer) {
        await S.doc.renderTextLayer(pageNo, textLayer, targetW);
        this.onTextLayerReady?.(pageNo, textLayer);
      }
      const annotLayer = inner.querySelector(".annotationLayer");
      if (annotLayer && typeof S.doc.renderAnnotationLayer === "function") {
        await S.doc.renderAnnotationLayer(pageNo, annotLayer, targetW, {
          onNavigatePage: (target, from) => this.navigateFromLink(target, from),
          onShowNativeNote: (info) => this.onShowNativeNote?.(info),
        });
      }
      this.evictDistantPages(S.readPage, pageNo);
    } catch {
      if (this.activeTasks.get(pageNo) === taskRef) {
        wrap.classList.remove("is-rendering");
      }
    } finally {
      if (this.activeTasks.get(pageNo) === taskRef) {
        this.activeTasks.delete(pageNo);
      }
    }
  }

  evictDistantPages(anchorPage, keepPage = anchorPage) {
    if (this.effectiveLayout() === "single") return;
    for (const pageNo of [...this.renderedPages]) {
      if (pageNo === keepPage || this.activeTasks.has(pageNo) || this.#isPageProtected(pageNo)) continue;
      if (Math.abs(pageNo - anchorPage) > EVICT_DISTANCE) {
        this.#disposeSlotRender(pageNo);
      }
    }

    const budget = getDeviceMemoryProfile().canvasPixelBudget;
    let totalPixels = 0;
    for (const px of this.canvasPixels.values()) totalPixels += px;

    while (totalPixels > budget && this.renderedPages.size > 2) {
      let victim = null;
      let victimDist = -1;
      for (const pageNo of this.renderedPages) {
        if (pageNo === keepPage || this.activeTasks.has(pageNo) || this.#isPageProtected(pageNo)) continue;
        const dist = Math.abs(pageNo - anchorPage);
        if (dist > victimDist) {
          victimDist = dist;
          victim = pageNo;
        }
      }
      if (victim === null) break;
      totalPixels -= this.canvasPixels.get(victim) || 0;
      this.#disposeSlotRender(victim);
    }
  }

  syncVisiblePage() {
    if (!S.doc || this.effectiveLayout() === "single") return;
    const scroll = $("readerScroll");
    if (!scroll) return;
    const total = S.doc.pageCount;
    if (total <= 0) return;

    if (this.isVirtualized()) {
      const approxY = Math.max(0, scroll.scrollTop + scroll.clientHeight * 0.28 - 24);
      const anchor = this.#pageAtScrollY(approxY);
      this.ensureVirtualWindow(anchor);
      const viewTop = scroll.getBoundingClientRect().top + scroll.clientHeight * 0.28;
      let closestPage = anchor;
      let bestDist = Infinity;
      for (const [pageNo, slot] of this.slots.entries()) {
        const rect = slot.getBoundingClientRect();
        const midY = (rect.top + rect.bottom) / 2;
        const dist = Math.abs(midY - viewTop);
        if (dist < bestDist) {
          bestDist = dist;
          closestPage = pageNo;
        }
      }
      if (closestPage !== S.readPage) {
        S.readPage = closestPage;
        this.onPageChange?.(S.readPage, S.doc.pageCount);
      }
      return;
    }

    const viewTop = scroll.getBoundingClientRect().top + scroll.clientHeight * 0.28;

    let lo = 1;
    let hi = total;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const slot = this.slots.get(mid);
      if (!slot) break;
      const rect = slot.getBoundingClientRect();
      if (rect.bottom < viewTop) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    let closestPage = S.readPage;
    let bestDist = Infinity;
    const start = Math.max(1, lo - 2);
    const end = Math.min(total, lo + 2);
    for (let p = start; p <= end; p++) {
      const slot = this.slots.get(p);
      if (!slot) continue;
      const rect = slot.getBoundingClientRect();
      const midY = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(midY - viewTop);
      if (dist < bestDist) {
        bestDist = dist;
        closestPage = p;
      }
    }

    if (closestPage !== S.readPage) {
      S.readPage = closestPage;
      this.onPageChange?.(S.readPage, S.doc.pageCount);
    }
  }

  goToPage(pageNo, { smooth = true } = {}) {
    if (!S.doc) return;
    this.onBeforeScrollJump?.();
    const target = clamp(Math.round(pageNo), 1, S.doc.pageCount);
    S.readPage = target;

    if (this.effectiveLayout() === "single") {
      this.buildSlots();
      $("readerScroll")?.scrollTo({ top: 0, behavior: "auto" });
    } else if (this.isVirtualized()) {
      const scroll = $("readerScroll");
      this.ensureVirtualWindow(target);
      const slot = this.slots.get(target);
      if (slot && scroll) {
        const topOffset = 62;
        const top = target === 1 ? 0 : Math.max(0, slot.offsetTop - topOffset);
        scroll.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
      }
      this.renderSlot(target);
    } else {
      const slot = this.slots.get(target);
      const scroll = $("readerScroll");
      if (slot && scroll) {
        const topOffset = 62;
        const top = target === 1 ? 0 : Math.max(0, slot.offsetTop - topOffset);
        scroll.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
      }
      this.renderSlot(target);
    }
    this.onPageChange?.(S.readPage, S.doc.pageCount);
  }

  scrollToNormalizedPoint(pageNo, normY = 0, { smooth = true } = {}) {
    if (!S.doc) return;
    this.onBeforeScrollJump?.();
    const target = clamp(Math.round(pageNo), 1, S.doc.pageCount);
    const yFrac = clamp(Number(normY) || 0, 0, 1);
    S.readPage = target;

    const scroll = $("readerScroll");
    if (this.effectiveLayout() === "single") {
      this.buildSlots();
      const slot = this.slots.get(target);
      const inner = slot?.querySelector(".reader-page-inner");
      const innerH = inner?.offsetHeight || slot?.querySelector(".reader-page-slot")?.offsetHeight || 0;
      const marginTop = parseFloat(inner?.style.marginTop) || 0;
      const yOffset = Math.max(0, marginTop + yFrac * innerH);
      if (scroll) {
        const top = Math.max(0, yOffset - scroll.clientHeight * 0.32);
        scroll.scrollTo({ top, behavior: "auto" });
      }
    } else {
      if (this.isVirtualized()) this.ensureVirtualWindow(target);
      const slot = this.slots.get(target);
      if (slot && scroll) {
        const inner = slot.querySelector(".reader-page-inner");
        const innerH = inner?.offsetHeight || slot.querySelector(".reader-page-slot")?.offsetHeight || 0;
        const marginTop = parseFloat(inner?.style.marginTop) || 0;
        const yOffset = Math.max(0, marginTop + yFrac * innerH);
        const top = Math.max(0, slot.offsetTop + yOffset - scroll.clientHeight * 0.32);
        scroll.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
      }
      this.renderSlot(target);
    }
    this.onPageChange?.(S.readPage, S.doc.pageCount);
  }

  stepPage(delta) {
    if (!S.doc) return;
    const layout = this.effectiveLayout();
    const step = layout === "spread" ? delta * 2 : delta;
    this.goToPage(S.readPage + step);
  }

  setLayout(layout) {
    S.readLayout = layout;
    this.buildSlots();
    this.goToPage(S.readPage, { smooth: false });
  }

  markZooming(ms = 280) {
    this.isZooming = true;
    this.onZoomActivity?.();
    clearTimeout(this._zoomFlagTimer);
    this._zoomFlagTimer = setTimeout(() => {
      this.isZooming = false;
    }, ms);
  }

  captureZoomAnchor(clientX = null, clientY = null) {
    const scroll = $("readerScroll");
    if (!scroll) return null;
    const sRect = scroll.getBoundingClientRect();
    const focalScreenX = clientX ?? sRect.left + scroll.clientWidth / 2;
    const focalScreenY = clientY ?? sRect.top + scroll.clientHeight / 2;

    let bestPage = S.readPage;
    let bestSlotEl = null;
    let bestDist = Infinity;
    for (const [pageNo, wrap] of this.slots.entries()) {
      const slot = wrap.querySelector(".reader-page-slot") || wrap;
      const rect = slot.getBoundingClientRect();
      if (focalScreenY >= rect.top && focalScreenY <= rect.bottom) {
        bestPage = pageNo;
        bestSlotEl = slot;
        break;
      }
      const midY = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(midY - focalScreenY);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = pageNo;
        bestSlotEl = slot;
      }
    }
    if (!bestSlotEl) return null;
    const rect = bestSlotEl.getBoundingClientRect();
    return {
      pageNo: bestPage,
      relX: clamp((focalScreenX - rect.left) / Math.max(1, rect.width), 0, 1),
      relY: clamp((focalScreenY - rect.top) / Math.max(1, rect.height), 0, 1),
      focalScreenX,
      focalScreenY,
    };
  }

  restoreZoomAnchor(anchor, targetScreenX = anchor?.focalScreenX, targetScreenY = anchor?.focalScreenY) {
    const scroll = $("readerScroll");
    if (!anchor || !scroll) return;
    const wrap = this.slots.get(anchor.pageNo);
    const slot = wrap?.querySelector(".reader-page-slot") || wrap;
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    const dx = rect.left + anchor.relX * rect.width - targetScreenX;
    const dy = rect.top + anchor.relY * rect.height - targetScreenY;
    const nextLeft = Math.max(0, scroll.scrollLeft + (Math.abs(dx) > 0.25 ? dx : 0));
    const nextTop = Math.max(0, scroll.scrollTop + (Math.abs(dy) > 0.25 ? dy : 0));
    scroll.scrollTo({ left: nextLeft, top: nextTop, behavior: "instant" });
  }

  zoomTo(nextZoom, { clientX = null, clientY = null, settleNow = false, reuseWheelAnchor = false } = {}) {
    if (!S.doc) return;
    this.markZooming(settleNow ? 220 : 320);
    const scroll = $("readerScroll");
    const sRect = scroll?.getBoundingClientRect();
    const focalX = clientX ?? (sRect ? sRect.left + scroll.clientWidth / 2 : 0);
    const focalY = clientY ?? (sRect ? sRect.top + scroll.clientHeight / 2 : 0);

    let anchor = null;
    if (
      reuseWheelAnchor &&
      this._wheelAnchor &&
      Math.hypot(focalX - this._wheelAnchor.focalScreenX, focalY - this._wheelAnchor.focalScreenY) <= 6
    ) {
      anchor = { ...this._wheelAnchor, focalScreenX: focalX, focalScreenY: focalY };
      this._wheelAnchor = anchor;
    } else {
      anchor = this.captureZoomAnchor(clientX, clientY);
      this._wheelAnchor = reuseWheelAnchor ? anchor : null;
    }

    clearTimeout(this._wheelAnchorTimer);
    if (reuseWheelAnchor) {
      this._wheelAnchorTimer = setTimeout(() => {
        this._wheelAnchor = null;
      }, 220);
    }

    S.readFit = "custom";
    S.readZoom = clamp(nextZoom, 0.45, 4.0);
    this.applyGeometryOnly();
    this.restoreZoomAnchor(anchor);
    this.onFitChange?.("custom");
    if (settleNow) {
      this.refreshLayoutSizes();
    } else {
      this.settleZoomDebounced?.();
    }
  }

  setFit(fit) {
    this._preDblZoom = null;
    this.markZooming(220);
    const scroll = $("readerScroll");
    const anchor = this.captureZoomAnchor();
    S.readFit = fit;
    if (fit !== "custom") {
      S.readZoom = this.computeTargetWidth(S.readPage) / this.referenceWidth();
    }
    this.refreshLayoutSizes();
    if (anchor && scroll) {
      const wrap = this.slots.get(anchor.pageNo);
      const slot = wrap?.querySelector(".reader-page-slot") || wrap;
      let nextTop = scroll.scrollTop;
      if (slot) {
        const rect = slot.getBoundingClientRect();
        const dy = rect.top + anchor.relY * rect.height - anchor.focalScreenY;
        if (Math.abs(dy) > 0.5) nextTop = Math.max(0, scroll.scrollTop + dy);
      }
      scroll.scrollTo({ left: 0, top: nextTop, behavior: "instant" });
    }
  }

  cycleFit() {
    const next = S.readFit === "width" ? "page" : "width";
    this.setFit(next);
    return next;
  }

  adjustZoom(delta) {
    const currentRatio = this.computeTargetWidth(S.readPage) / this.referenceWidth();
    this.zoomTo(currentRatio + delta, { settleNow: true });
  }

  toggleDoubleClickZoom(clientX = null, clientY = null) {
    if (S.mode !== "read" || !S.doc || S.doc.isReflow) return;
    const currentW = this.computeTargetWidth(S.readPage);
    const fitW = this.computeFitWidth(S.readPage);

    if ((this._preDblZoom && currentW > fitW * 1.12) || currentW > fitW * 1.18) {
      const prev = this._preDblZoom;
      this._preDblZoom = null;
      if (prev?.fit === "custom" && prev.zoom > 0) {
        this.zoomTo(prev.zoom, { clientX, clientY, settleNow: true });
      } else if (prev?.fit === "page") {
        this.setFit("page");
        this.onFitChange?.("page");
      } else {
        this.setFit("width");
        this.onFitChange?.("width");
      }
    } else {
      this._preDblZoom = { fit: S.readFit, zoom: S.readZoom };
      const currentRatio = currentW / this.referenceWidth();
      const targetZoom = clamp(Math.max(currentRatio * 1.75, currentRatio + 0.45), 0.45, 3.0);
      this.zoomTo(targetZoom, { clientX, clientY, settleNow: true });
    }
    this._lastDblZoomAt = performance.now();
    this.onDoubleClickZoom?.();
  }

  setPaper(paper) {
    S.paper = paper || S.paper || "original";
    this.syncPaper();
    this.onPaperChange?.(S.paper);
  }

  syncPaper() {
    const container = $("readerPages");
    if (container) container.dataset.paper = S.paper;
  }

  updateZoomUI(targetW) {
    const pct = `${Math.round((targetW / this.referenceWidth()) * 100)}%`;
    const pillLabel = $("pillZoomLabel");
    if (pillLabel) pillLabel.textContent = pct;
  }
}
