/** Adaptive PDF Reader with continuous, single, and two-page spread layouts. */

import { S, applyPaper, isDesktopWide } from "./state.js";
import { $, clamp, debounce, el } from "./utils.js";

const EVICT_DISTANCE = 10;
const SPREAD_MIN_WIDTH = 900;

export class ReaderController {
  constructor({ onPageChange, onPaperChange, onSlotMounted, onTextLayerReady }) {
    this.onPageChange = onPageChange;
    this.onPaperChange = onPaperChange;
    this.onSlotMounted = onSlotMounted;
    this.onTextLayerReady = onTextLayerReady;
    this.observer = null;
    this.slots = new Map();
    this.activeTasks = new Map();
    this.renderedPages = new Set();
    this.renderedWidths = new Map();
    this.basePageWidth = 595;
    this.basePageHeight = 842;
    this.resizeObserver = null;
    this.isBuilding = false;
    this.overlayHideTimer = null;
    this.pinchState = null;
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

    // Desktop Ctrl/Cmd + Wheel zoom
    scroll.addEventListener(
      "wheel",
      (e) => {
        if (!(e.ctrlKey || e.metaKey) || S.mode !== "read" || !S.doc) return;
        e.preventDefault();
        const currentRatio = this.computeTargetWidth(S.readPage) / this.referenceWidth();
        const factor = e.deltaY < 0 ? 1.07 : 0.93;
        S.readFit = "custom";
        S.readZoom = clamp(currentRatio * factor, 0.45, 4.0);
        this.applyGeometryOnly();
        this.settleZoomDebounced();
      },
      { passive: false }
    );

    // Mobile 2-finger pinch-to-zoom
    scroll.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2 && S.mode === "read" && S.doc) {
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
          const startZoom = this.computeTargetWidth(S.readPage) / this.referenceWidth();
          this.pinchState = { startDist: Math.max(10, startDist), startZoom };
        }
      },
      { passive: true }
    );

    scroll.addEventListener(
      "touchmove",
      (e) => {
        if (!this.pinchState || e.touches.length !== 2) return;
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const ratio = dist / this.pinchState.startDist;
        S.readFit = "custom";
        S.readZoom = clamp(this.pinchState.startZoom * ratio, 0.45, 4.0);
        this.applyGeometryOnly();
      },
      { passive: false }
    );

    const endPinch = () => {
      if (!this.pinchState) return;
      this.pinchState = null;
      this.refreshLayoutSizes();
    };
    scroll.addEventListener("touchend", endPinch, { passive: true });
    scroll.addEventListener("touchcancel", endPinch, { passive: true });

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

  effectiveLayout() {
    if (S.readLayout === "spread") {
      const w = $("readerScroll")?.clientWidth || window.innerWidth;
      return w >= SPREAD_MIN_WIDTH ? "spread" : "single";
    }
    return S.readLayout;
  }

  async mountDocument(doc) {
    this.teardown();
    if (!doc) return;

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
    this.slots.clear();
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

  computeTargetWidth(pageNo = S.readPage) {
    const scroll = $("readerScroll");
    if (!scroll) return 720;

    const padX = window.innerWidth <= 768 ? 20 : 56;
    const padY = window.innerWidth <= 768 ? 28 : 48;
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
        return clamp(singleMaxW, 240, 1100);
      }
      return clamp(refW * S.readZoom, 220, 1800);
    }

    if (S.readFit === "page") {
      return clamp(Math.min(availW, availH / ratio), 240, availW);
    }
    if (S.readFit === "width") {
      const marginReserve =
        window.innerWidth >= 1280 && S.annotations?.some((a) => a.type === "note" || !!a.comment)
          ? 256
          : 0;
      const maxReadable = window.innerWidth <= 768 ? availW : Math.max(260, availW - marginReserve);
      return clamp(maxReadable, 260, 1440);
    }
    return clamp(refW * S.readZoom, 240, 3600);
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

    const makeSlot = (pageNo) => {
      const wrap = el("div", "reader-page-wrap");
      wrap.dataset.page = String(pageNo);

      const slot = el("div", "reader-page-slot");
      const inner = el("div", "reader-page-inner");

      const textLayer = el("div", "textLayer");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "annot-svg");
      svg.setAttribute("viewBox", "0 0 1000 1000");
      svg.setAttribute("preserveAspectRatio", "none");
      const pinsLayer = el("div", "annot-pins-layer");
      const drawLayer = el("div", "annot-draw-layer");

      inner.append(textLayer, svg, pinsLayer, drawLayer);
      slot.appendChild(inner);

      const marginLayer = el("div", "margin-comments");
      const badge = el("span", "reader-page-num", String(pageNo));
      wrap.append(slot, marginLayer, badge);

      this.applyPageGeometry(wrap, pageNo, this.computeTargetWidth(pageNo));
      this.slots.set(pageNo, wrap);
      this.onSlotMounted?.(pageNo, wrap);
      return wrap;
    };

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
    } else {
      for (let p = 1; p <= S.doc.pageCount; p++) {
        frag.appendChild(makeSlot(p));
      }
    }

    container.appendChild(frag);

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
      inner.style.marginTop = trimPx > 0 ? `${-trimPx}px` : "0px";
    }
  }

  syncSeamlessMode() {
    const container = $("readerPages");
    if (!container || !S.doc) return;
    const seamless = Boolean(S.annotPrefs?.seamlessPages && this.effectiveLayout() === "continuous");
    container.classList.toggle("is-seamless", seamless);
    for (const [pageNo, wrap] of this.slots.entries()) {
      this.applyPageGeometry(wrap, pageNo, this.computeTargetWidth(pageNo));
    }
  }

  applyGeometryOnly() {
    if (!S.doc) return;
    for (const [pageNo, wrap] of this.slots.entries()) {
      this.applyPageGeometry(wrap, pageNo, this.computeTargetWidth(pageNo));
    }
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
      this.applyPageGeometry(wrap, pageNo, targetW);
      wrap.classList.remove("is-rendering");
      wrap.classList.add("is-ready");

      const textLayer = inner.querySelector(".textLayer");
      if (textLayer) {
        await S.doc.renderTextLayer(pageNo, textLayer, targetW);
        this.onTextLayerReady?.(pageNo, textLayer);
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
      if (pageNo === keepPage || this.activeTasks.has(pageNo)) continue;
      if (Math.abs(pageNo - anchorPage) > EVICT_DISTANCE) {
        const slot = this.slots.get(pageNo);
        if (slot) {
          const canvas = slot.querySelector("canvas");
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
            canvas.remove();
          }
          slot.querySelector(".textLayer")?.replaceChildren();
          slot.classList.remove("is-ready");
        }
        S.doc?.cleanupPage?.(pageNo);
        this.renderedPages.delete(pageNo);
        this.renderedWidths.delete(pageNo);
      }
    }
  }

  syncVisiblePage() {
    if (!S.doc || this.effectiveLayout() === "single") return;
    const scroll = $("readerScroll");
    if (!scroll) return;
    const total = S.doc.pageCount;
    if (total <= 0) return;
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
    const target = clamp(Math.round(pageNo), 1, S.doc.pageCount);
    S.readPage = target;

    if (this.effectiveLayout() === "single") {
      this.buildSlots();
      $("readerScroll")?.scrollTo({ top: 0, behavior: "auto" });
    } else {
      const slot = this.slots.get(target);
      const scroll = $("readerScroll");
      if (slot && scroll) {
        const top = Math.max(0, slot.offsetTop - 20);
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

  setFit(fit) {
    S.readFit = fit;
    if (fit !== "custom") {
      S.readZoom = this.computeTargetWidth(S.readPage) / this.referenceWidth();
    }
    this.refreshLayoutSizes();
  }

  cycleFit() {
    const next = S.readFit === "width" ? "page" : "width";
    this.setFit(next);
    return next;
  }

  adjustZoom(delta) {
    const currentRatio = this.computeTargetWidth(S.readPage) / this.referenceWidth();
    S.readFit = "custom";
    S.readZoom = clamp(currentRatio + delta, 0.45, 4.0);
    this.refreshLayoutSizes();
  }

  setPaper(paper) {
    applyPaper(paper);
    this.syncPaper();
    this.onPaperChange?.(S.paper);
  }

  syncPaper() {
    const container = $("readerPages");
    if (container) container.dataset.paper = S.paper;
  }

  updateZoomUI(targetW) {
    const pct = `${Math.round((targetW / this.referenceWidth()) * 100)}%`;
    const label = $("readZoomLabel");
    if (label) label.textContent = pct;
    const pillLabel = $("pillZoomLabel");
    if (pillLabel) pillLabel.textContent = pct;
  }
}
