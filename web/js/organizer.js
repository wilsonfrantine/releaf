/** Organizer controller for Extract and Split (Grid & Strip views). */

import { S, applyOrgView, segments, selRange, selectedPages } from "./state.js";
import { $, clamp, el, fileStem, toast } from "./utils.js";

const CUTTING = (m) => m === "ranges" || m === "chapters";

export class OrganizerController {
  constructor({ onJumpToRead, onStateChanged }) {
    this.onJumpToRead = onJumpToRead;
    this.onStateChanged = onStateChanged;
    this.rangeAnchor = null;
    this.awaitingEnd = false;
    this.dragging = false;
    this.moved = false;
    this.observer = null;
    this.builtForDoc = null;
    this._cardByPage = new Map();
    this._gutterByPage = new Map();
    this._domOrderMode = "cuts";
    this._dragSrcPage = null;
    this._dragOverCard = null;
    this._lastSelSet = new Set();
    this._lastSelFirst = null;
    this._lastSelLast = null;
    this._lastPaintedMode = null;
    this._renderedThumbCards = new Map();
  }

  init() {
    const grid = $("pageGrid");
    if (!grid) return;

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const card = entry.target;
          card.dataset.thumbVisible = entry.isIntersecting ? "1" : "0";
          if (!entry.isIntersecting) continue;
          if (card.querySelector(".page-thumb-frame img") || card.dataset.loadingThumb === "1") continue;
          this.renderCardThumb(Number(card.dataset.page), card);
        }
      },
      { root: $("organizerScroll"), rootMargin: "420px 600px" }
    );

    grid.addEventListener("click", (e) => {
      const readBtn = e.target.closest(".page-read-btn");
      if (readBtn) {
        e.stopPropagation();
        const page = this.cardPage(readBtn);
        if (page) this.onJumpToRead?.(page);
        return;
      }

      const rotBtn = e.target.closest(".page-rotate-btn");
      if (rotBtn && S.mode === "extract") {
        e.stopPropagation();
        const page = this.cardPage(rotBtn);
        if (page) this.rotatePage(page, 90);
        return;
      }

      const prevBtn = e.target.closest(".page-move-prev");
      if (prevBtn && S.mode === "extract") {
        e.stopPropagation();
        const page = this.cardPage(prevBtn);
        if (page) this.nudgePage(page, -1);
        return;
      }

      const nextBtn = e.target.closest(".page-move-next");
      if (nextBtn && S.mode === "extract") {
        e.stopPropagation();
        const page = this.cardPage(nextBtn);
        if (page) this.nudgePage(page, 1);
        return;
      }

      const cutBtn = e.target.closest(".page-cut-btn");
      if (cutBtn && CUTTING(S.mode)) {
        e.stopPropagation();
        const page = this.cardPage(cutBtn);
        if (page) this.toggleCut(page);
        return;
      }

      const check = e.target.closest(".page-check");
      if (check && S.mode === "extract") {
        e.stopPropagation();
        const page = this.cardPage(check);
        if (!page) return;
        if (S.pages.has(page)) S.pages.delete(page);
        else S.pages.add(page);
        this.rangeAnchor = null;
        this.awaitingEnd = false;
        this.paint();
      }
    });

    grid.addEventListener("pointerdown", (e) => {
      if (S.mode !== "extract") return;
      const handle = e.target.closest(".page-drag-handle");
      if (handle) {
        const card = handle.closest(".page-card");
        if (card) card.draggable = true;
        return;
      }
      if (
        e.target.closest(
          ".page-check, .page-read-btn, .page-cut-btn, .page-rotate-btn, .page-move-prev, .page-move-next, .page-meta"
        )
      ) {
        return;
      }
      const page = this.cardPage(e.target);
      if (!page) return;

      if (this.awaitingEnd || e.shiftKey) {
        const start = this.rangeAnchor ?? page;
        this.#selectVisualSlice(start, page);
        this.awaitingEnd = false;
      } else {
        this.rangeAnchor = page;
        S.pages.clear();
        S.pages.add(page);
      }
      this.dragging = true;
      this.moved = false;
      this.paintSelection();
      this.syncExtractControls();
    });

    grid.addEventListener("pointerover", (e) => {
      if (!this.dragging || S.mode !== "extract") return;
      const page = this.cardPage(e.target);
      if (!page || page === this.rangeAnchor) return;
      this.#selectVisualSlice(this.rangeAnchor, page);
      this.moved = true;
      requestAnimationFrame(() => {
        this.paintSelection();
        this.syncExtractControls();
      });
    });

    grid.addEventListener("dragstart", (e) => {
      if (S.mode !== "extract") return;
      const card = e.target.closest?.(".page-card");
      if (!card || !card.draggable) {
        e.preventDefault();
        return;
      }
      this._dragSrcPage = Number(card.dataset.page);
      card.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(this._dragSrcPage));
      }
    });

    grid.addEventListener("dragover", (e) => {
      if (S.mode !== "extract" || !this._dragSrcPage) return;
      const targetCard = e.target.closest?.(".page-card");
      if (!targetCard) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      if (this._dragOverCard && this._dragOverCard !== targetCard) {
        this._dragOverCard.classList.remove("is-drag-over");
      }
      this._dragOverCard = targetCard;
      targetCard.classList.toggle("is-drag-over", Number(targetCard.dataset.page) !== this._dragSrcPage);
    });

    grid.addEventListener("drop", (e) => {
      if (S.mode !== "extract" || !this._dragSrcPage) return;
      e.preventDefault();
      const targetCard = e.target.closest?.(".page-card");
      const targetPage = targetCard ? Number(targetCard.dataset.page) : null;
      const srcPage = this._dragSrcPage;
      this.#clearDragVisuals();
      if (targetPage && srcPage && targetPage !== srcPage) {
        this.movePageBefore(srcPage, targetPage);
      }
    });

    grid.addEventListener("dragend", () => {
      this.#clearDragVisuals();
    });

    window.addEventListener("pointerup", () => {
      if (!this.dragging) return;
      this.dragging = false;
      if (!this.moved && S.pages.size === 1) {
        this.awaitingEnd = true;
      }
      this.paint();
    });

    $("selFrom").onchange = () => this.readRangeInputs();
    $("selTo").onchange = () => this.readRangeInputs();
    $("selectAllPages")?.addEventListener("click", () => {
      if (!S.doc) return;
      const order = S.pageOrder.length
        ? S.pageOrder
        : Array.from({ length: S.doc.pageCount }, (_, i) => i + 1);
      S.pages = new Set(order);
      this.rangeAnchor = null;
      this.awaitingEnd = false;
      this.paint();
    });
    $("resetOrgEdits")?.addEventListener("click", () => this.resetEdits());
    $("clearSel").onclick = () => {
      S.pages.clear();
      this.rangeAnchor = null;
      this.awaitingEnd = false;
      this.paint();
    };

    $("applyEvery").onclick = () => {
      if (!S.doc) return;
      const n = clamp(parseInt($("everyN").value, 10) || 1, 1, S.doc.pageCount);
      S.cuts.clear();
      S.names.clear();
      for (let p = 1 + n; p <= S.doc.pageCount; p += n) {
        S.cuts.add(p);
      }
      this.paint();
    };

    $("clearCuts").onclick = () => {
      S.cuts.clear();
      S.names.clear();
      this.paint();
    };

    $("tocLevel").onchange = () => this.applyChapters();
    $("applyChapters").onclick = () => this.applyChapters();

    $("thumbZoom").oninput = () => {
      S.thumbWidth = Number($("thumbZoom").value);
      this.syncThumbSize();
    };
  }

  #selectVisualSlice(a, b) {
    if (!S.pageOrder.length) {
      S.pages.clear();
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) S.pages.add(n);
      return;
    }
    const idxA = S.pageOrder.indexOf(a);
    const idxB = S.pageOrder.indexOf(b);
    if (idxA < 0 || idxB < 0) return;
    const lo = Math.min(idxA, idxB);
    const hi = Math.max(idxA, idxB);
    S.pages.clear();
    for (let i = lo; i <= hi; i++) S.pages.add(S.pageOrder[i]);
  }

  #clearDragVisuals() {
    this._dragSrcPage = null;
    if (this._dragOverCard) {
      this._dragOverCard.classList.remove("is-drag-over");
      this._dragOverCard = null;
    }
    $("pageGrid")?.querySelectorAll(".page-card.is-dragging, .page-card[draggable='true']").forEach((c) => {
      c.classList.remove("is-dragging");
      c.draggable = false;
    });
  }

  hasOrderOrRotationEdits() {
    if (S.pageRotations.size > 0) return true;
    for (let i = 0; i < S.pageOrder.length; i++) {
      if (S.pageOrder[i] !== i + 1) return true;
    }
    return false;
  }

  #syncCardRotation(card, pageNo) {
    if (!card) return;
    const deg = Number(S.pageRotations.get(pageNo) || 0);
    if (deg) {
      card.dataset.rot = String(deg);
    } else {
      delete card.dataset.rot;
    }
    const badge = card.querySelector(".page-rot-badge");
    if (badge) {
      badge.textContent = deg ? `${deg}°` : "";
      badge.hidden = !deg;
    }
  }

  rotatePage(pageNo, delta = 90) {
    const cur = Number(S.pageRotations.get(pageNo) || 0);
    const next = (((cur + delta) % 360) + 360) % 360;
    if (next === 0) S.pageRotations.delete(pageNo);
    else S.pageRotations.set(pageNo, next);
    this.#syncCardRotation(this._cardByPage.get(pageNo), pageNo);
    this.syncExtractControls();
    this.onStateChanged?.();
  }

  nudgePage(pageNo, dir) {
    const idx = S.pageOrder.indexOf(pageNo);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= S.pageOrder.length) return;
    const grid = $("pageGrid");
    const movedCard = this._cardByPage.get(pageNo);
    const siblingPage = S.pageOrder[nextIdx];
    const siblingCard = this._cardByPage.get(siblingPage);
    S.pageOrder[idx] = siblingPage;
    S.pageOrder[nextIdx] = pageNo;
    if (grid && movedCard && siblingCard) {
      if (dir < 0) grid.insertBefore(movedCard, siblingCard);
      else grid.insertBefore(siblingCard, movedCard);
    }
    this.paint();
  }

  movePageBefore(srcPage, targetPage) {
    const srcIdx = S.pageOrder.indexOf(srcPage);
    const targetIdx = S.pageOrder.indexOf(targetPage);
    if (srcIdx < 0 || targetIdx < 0 || srcIdx === targetIdx) return;
    S.pageOrder.splice(srcIdx, 1);
    const finalTargetIdx = S.pageOrder.indexOf(targetPage);
    const placeAfter = srcIdx < targetIdx;
    S.pageOrder.splice(placeAfter ? finalTargetIdx + 1 : finalTargetIdx, 0, srcPage);
    const grid = $("pageGrid");
    const srcCard = this._cardByPage.get(srcPage);
    const targetCard = this._cardByPage.get(targetPage);
    if (grid && srcCard && targetCard) {
      grid.insertBefore(srcCard, placeAfter ? targetCard.nextSibling : targetCard);
    }
    this.paint();
  }

  resetEdits() {
    if (!S.doc) return;
    S.pageOrder = Array.from({ length: S.doc.pageCount }, (_, i) => i + 1);
    S.pageRotations.clear();
    for (const [p, card] of this._cardByPage.entries()) {
      this.#syncCardRotation(card, p);
    }
    this._domOrderMode = "dirty";
    this.paint();
  }

  syncGridOrderForMode() {
    const grid = $("pageGrid");
    if (!grid || !S.doc || !this._cardByPage.size) return;
    const targetMode = CUTTING(S.mode) ? "cuts" : "extract";
    if (this._domOrderMode === targetMode) return;
    const frag = document.createDocumentFragment();
    if (targetMode === "cuts") {
      for (let p = 1; p <= S.doc.pageCount; p++) {
        if (p > 1) {
          const gutter = this._gutterByPage.get(p);
          if (gutter) frag.appendChild(gutter);
        }
        const card = this._cardByPage.get(p);
        if (card) frag.appendChild(card);
      }
    } else {
      const order = S.pageOrder.length
        ? S.pageOrder
        : Array.from({ length: S.doc.pageCount }, (_, i) => i + 1);
      for (const p of order) {
        if (p > 1) {
          const gutter = this._gutterByPage.get(p);
          if (gutter) frag.appendChild(gutter);
        }
        const card = this._cardByPage.get(p);
        if (card) frag.appendChild(card);
      }
    }
    grid.appendChild(frag);
    this._domOrderMode = targetMode;
  }

  cardPage(target) {
    const card = target.closest?.(".page-card");
    return card ? Number(card.dataset.page) : null;
  }

  async renderCardThumb(pageNo, card) {
    if (!S.doc) return;
    card.dataset.loadingThumb = "1";
    try {
      const url = await S.doc.renderThumbnail(pageNo, 240);
      const ph = card.querySelector(".page-ph");
      if (!ph || !card.isConnected) return;
      const img = new Image();
      img.alt = `Página ${pageNo}`;
      img.draggable = false;
      img.src = url;
      img.onload = () => {
        if (ph.isConnected) {
          ph.replaceWith(img);
          this._renderedThumbCards.delete(pageNo);
          this._renderedThumbCards.set(pageNo, card);
          for (const [oldPage, oldCard] of [...this._renderedThumbCards.entries()]) {
            if (this._renderedThumbCards.size <= 60) break;
            if (oldPage === pageNo || oldCard.dataset.thumbVisible === "1") continue;
            const oldImg = oldCard.querySelector(".page-thumb-frame img");
            if (oldImg) oldImg.replaceWith(el("div", "page-ph"));
            this._renderedThumbCards.delete(oldPage);
          }
        }
      };
    } catch {
      // Keep placeholder if rendering fails.
    } finally {
      delete card.dataset.loadingThumb;
    }
  }

  teardown() {
    this.observer?.disconnect();
    $("pageGrid")?.replaceChildren();
    this.builtForDoc = null;
    this._cardByPage.clear();
    this._gutterByPage.clear();
    this._domOrderMode = "cuts";
    this.#clearDragVisuals();
    this._renderedThumbCards.clear();
    this._lastSelSet.clear();
    this._lastSelFirst = null;
    this._lastSelLast = null;
    this._lastPaintedMode = null;
    S.pageOrder = [];
    S.pageRotations.clear();
  }

  ensureBuilt() {
    if (S.doc && !S.doc.isReflow && this.builtForDoc !== S.doc) {
      this.buildGrid();
    }
  }

  buildGrid() {
    const grid = $("pageGrid");
    if (!grid || !S.doc) return;

    this.observer?.disconnect();
    grid.replaceChildren();
    this._cardByPage.clear();
    this._gutterByPage.clear();
    this._domOrderMode = "cuts";
    this.#clearDragVisuals();
    this._renderedThumbCards.clear();
    this._lastSelSet.clear();
    this._lastSelFirst = null;
    this._lastSelLast = null;
    this._lastPaintedMode = null;
    this.builtForDoc = S.doc;
    S.pageOrder = Array.from({ length: S.doc.pageCount }, (_, i) => i + 1);
    S.pageRotations.clear();
    this.syncThumbSize();

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= S.doc.pageCount; p++) {
      if (p > 1) {
        const gutter = el("button", "strip-gutter");
        gutter.type = "button";
        gutter.dataset.cut = String(p);
        gutter.title = `Cortar antes da página ${p}`;
        gutter.setAttribute("aria-label", gutter.title);
        gutter.onclick = () => this.toggleCut(p);
        this._gutterByPage.set(p, gutter);
        frag.appendChild(gutter);
      }

      const card = el("div", "page-card");
      card.dataset.page = String(p);

      const frame = el("div", "page-thumb-frame");
      const ph = el("div", "page-ph");
      frame.appendChild(ph);

      const check = el("button", "page-check", "✓");
      check.type = "button";
      check.setAttribute("role", "checkbox");
      check.setAttribute("aria-checked", "false");
      check.setAttribute("aria-label", `Selecionar página ${p}`);
      frame.appendChild(check);

      const rotBtn = el("button", "page-rotate-btn", "↻");
      rotBtn.type = "button";
      rotBtn.title = `Girar página ${p} em 90°`;
      rotBtn.setAttribute("aria-label", rotBtn.title);
      frame.appendChild(rotBtn);

      const readBtn = el("button", "page-read-btn");
      readBtn.type = "button";
      readBtn.title = `Ler a partir da página ${p}`;
      readBtn.setAttribute("aria-label", readBtn.title);
      readBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6s3-2 7-2 5 2 5 2v14s-1.5-1-5-1-7 2-7 2z"/><path d="M22 6s-3-2-7-2-5 2-5 2v14s1.5-1 5-1 7 2 7 2z"/></svg>`;
      frame.appendChild(readBtn);

      if (p > 1) {
        const cutBtn = el("button", "page-cut-btn", "✂");
        cutBtn.type = "button";
        cutBtn.title = `Cortar antes da página ${p}`;
        cutBtn.setAttribute("aria-label", cutBtn.title);
        frame.appendChild(cutBtn);
      }

      const meta = el("div", "page-meta");
      const movePrev = el("button", "page-move-btn page-move-prev", "‹");
      movePrev.type = "button";
      movePrev.title = `Mover página ${p} para trás`;
      movePrev.setAttribute("aria-label", movePrev.title);

      const dragHandle = el("span", "page-drag-handle", "⋮⋮");
      dragHandle.title = "Arrastar para reordenar";
      dragHandle.setAttribute("aria-hidden", "true");

      const rotBadge = el("span", "page-rot-badge");
      rotBadge.hidden = true;

      const moveNext = el("button", "page-move-btn page-move-next", "›");
      moveNext.type = "button";
      moveNext.title = `Mover página ${p} para frente`;
      moveNext.setAttribute("aria-label", moveNext.title);

      meta.append(movePrev, el("span", "page-num", String(p)), rotBadge, dragHandle, moveNext);

      card.append(frame, meta);
      frag.appendChild(card);
      this._cardByPage.set(p, card);
      this.observer?.observe(card);
    }

    grid.appendChild(frag);
    this.syncViewClass();
    this.paint();
  }

  syncViewClass() {
    const grid = $("pageGrid");
    if (!grid) return;
    grid.classList.toggle("is-strip", S.orgView === "strip");
    $("viewGridBtn")?.classList.toggle("is-active", S.orgView === "grid");
    $("viewStripBtn")?.classList.toggle("is-active", S.orgView === "strip");
  }

  setView(view) {
    applyOrgView(view);
    this.syncViewClass();
  }

  syncThumbSize() {
    const grid = $("pageGrid");
    if (!grid) return;
    grid.style.setProperty("--thumb-w", `${S.thumbWidth}px`);
    const zoomInput = $("thumbZoom");
    if (zoomInput) zoomInput.value = String(S.thumbWidth);
  }

  scrollToPage(pageNo) {
    const card = $("pageGrid")?.querySelector(`.page-card[data-page="${pageNo}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
  }

  setSelection(a, b) {
    S.pages.clear();
    for (let p = Math.min(a, b); p <= Math.max(a, b); p++) {
      S.pages.add(p);
    }
    this.rangeAnchor = null;
    this.awaitingEnd = false;
    this.paint();
    this.scrollToPage(a);
  }

  readRangeInputs() {
    if (!S.doc) return;
    let a = parseInt($("selFrom").value, 10);
    let b = parseInt($("selTo").value, 10);
    if (Number.isNaN(a) && Number.isNaN(b)) {
      S.pages.clear();
      this.rangeAnchor = null;
      this.awaitingEnd = false;
      this.paint();
      return;
    }
    if (Number.isNaN(a)) a = b;
    if (Number.isNaN(b)) b = a;
    this.setSelection(clamp(a, 1, S.doc.pageCount), clamp(b, 1, S.doc.pageCount));
  }

  toggleCut(pageNo) {
    if (!CUTTING(S.mode) || pageNo <= 1) return;
    if (S.cuts.has(pageNo)) S.cuts.delete(pageNo);
    else S.cuts.add(pageNo);
    this.paint();
  }

  moveCut(oldP, newP) {
    if (!S.doc) return;
    const clamped = clamp(newP, 2, S.doc.pageCount);
    if (oldP === clamped) {
      this.paint();
      return;
    }
    const name = S.names.get(oldP);
    S.cuts.delete(oldP);
    S.names.delete(oldP);
    S.cuts.add(clamped);
    if (name) S.names.set(clamped, name);
    this.paint();
  }

  fillBookmarkLevels() {
    const sel = $("tocLevel");
    if (!sel || !S.doc) return;
    sel.replaceChildren();
    const levels = [...new Set(S.doc.outline.map((e) => e.level))].sort((a, b) => a - b);
    levels.forEach((lvl) => sel.appendChild(new Option(`Nível ${lvl}`, String(lvl))));
  }

  applyChapters() {
    if (!S.doc) return;
    const level = Number($("tocLevel").value) || 1;
    const entries = S.doc.outline.filter((e) => e.level === level);
    if (!entries.length) {
      toast("Não há marcadores neste nível.");
      return;
    }
    S.cuts.clear();
    S.names.clear();
    if (entries[0].page > 1) {
      S.names.set(1, "Elementos iniciais");
    }
    for (const entry of entries) {
      if (entry.page > 1) S.cuts.add(entry.page);
      S.names.set(entry.page, entry.title);
    }
    this.paint();
  }

  paint() {
    if (!S.doc) return;
    const grid = $("pageGrid");
    if (!grid) return;

    grid.classList.toggle("is-picking", S.mode === "extract");
    grid.classList.toggle("is-cutting", CUTTING(S.mode));
    this.syncGridOrderForMode();

    if (S.mode === "extract") {
      this.paintSelection();
      this.syncExtractControls();
    } else if (CUTTING(S.mode)) {
      this.paintCuts();
      this.paintSegmentsList();
    }
    this.onStateChanged?.();
  }

  paintSelection() {
    const grid = $("pageGrid");
    if (!grid) return;
    const ordered = selectedPages();
    const first = ordered[0] ?? null;
    const last = ordered.at(-1) ?? null;

    const applyCardSelection = (node, p, inside) => {
      node.classList.toggle("in-sel", inside);
      node.classList.toggle("sel-start", inside && p === first);
      node.classList.toggle("sel-end", inside && p === last);
      node.classList.remove("is-cut-start", "tape-b");
      node.querySelector(".page-tag")?.remove();
      const check = node.querySelector(".page-check");
      if (check) check.setAttribute("aria-checked", String(inside));
    };

    if (this._lastPaintedMode === "extract" && this._cardByPage.size > 0) {
      const dirty = new Set();
      for (const p of this._lastSelSet) {
        if (!S.pages.has(p)) dirty.add(p);
      }
      for (const p of S.pages) {
        if (!this._lastSelSet.has(p)) dirty.add(p);
      }
      if (this._lastSelFirst !== first) {
        if (this._lastSelFirst != null) dirty.add(this._lastSelFirst);
        if (first != null) dirty.add(first);
      }
      if (this._lastSelLast !== last) {
        if (this._lastSelLast != null) dirty.add(this._lastSelLast);
        if (last != null) dirty.add(last);
      }
      for (const p of dirty) {
        const node = this._cardByPage.get(p);
        if (node) applyCardSelection(node, p, S.pages.has(p));
      }
    } else {
      for (const [p, node] of this._cardByPage.entries()) {
        applyCardSelection(node, p, S.pages.has(p));
      }
      this._lastPaintedMode = "extract";
    }

    this._lastSelSet = new Set(S.pages);
    this._lastSelFirst = first;
    this._lastSelLast = last;
  }

  syncExtractControls() {
    const hasEdits = this.hasOrderOrRotationEdits();
    const range = hasEdits ? null : selRange();
    const pages = selectedPages();
    $("selFrom").value = range ? String(range.start) : "";
    $("selTo").value = range ? String(range.end) : "";
    $("selCount").textContent = pages.length.toLocaleString();
    $("selLabel").textContent = pages.length === 1 ? "página selecionada" : "páginas selecionadas";
    $("clearSel").disabled = !pages.length;
    if ($("selectAllPages") && S.doc) {
      $("selectAllPages").disabled = pages.length >= S.doc.pageCount;
    }
    if ($("resetOrgEdits")) {
      $("resetOrgEdits").hidden = !hasEdits;
      $("resetOrgEdits").disabled = !hasEdits;
    }

    $("extractHint").textContent = this.awaitingEnd
      ? "Toque na página final ou digite o intervalo."
      : hasEdits && !pages.length
      ? "Use «Selecionar todas» para aplicar rotação/ordem ao documento inteiro ou escolha as páginas."
      : pages.length
      ? "Use ↻ para girar, arraste ⋮⋮ para reordenar ou desmarque ✓ para excluir."
      : "Selecione páginas na grade, use «Selecionar todas» ou um capítulo na barra lateral.";

    if (!S.outputNameTouched && S.doc) {
      $("extractFileName").value = `${fileStem(S.doc.name)}_extraido.pdf`;
    }
  }

  paintCuts() {
    const grid = $("pageGrid");
    if (!grid) return;
    this._lastPaintedMode = "cuts";
    this._lastSelSet.clear();
    this._lastSelFirst = null;
    this._lastSelLast = null;
    const segs = segments();
    const starts = new Map(segs.map((s, idx) => [s.start, idx]));
    let idx = 0;

    for (const node of grid.children) {
      if (node.classList.contains("strip-gutter")) {
        const cutPage = Number(node.dataset.cut);
        node.classList.toggle("is-cut", S.cuts.has(cutPage));
        node.classList.toggle("tape-b", idx % 2 === 1);
        continue;
      }

      const p = Number(node.dataset.page);
      node.classList.remove("in-sel", "sel-start", "sel-end");
      const frame = node.querySelector(".page-thumb-frame");
      let tag = node.querySelector(".page-tag");

      if (starts.has(p)) {
        idx = starts.get(p);
        node.classList.add("is-cut-start");
        const label = `PARTE ${idx + 1}`;
        if (tag) {
          tag.textContent = label;
        } else if (frame) {
          tag = el("span", "page-tag", label);
          frame.appendChild(tag);
        }
      } else {
        node.classList.remove("is-cut-start");
        tag?.remove();
      }

      const cutBtn = node.querySelector(".page-cut-btn");
      if (cutBtn) {
        const isCut = S.cuts.has(p);
        cutBtn.classList.toggle("is-active", isCut);
        cutBtn.setAttribute("aria-pressed", String(isCut));
      }
      node.classList.toggle("tape-b", idx % 2 === 1);
    }
  }

  paintSegmentsList() {
    const list = $("segments");
    if (!list || !S.doc) return;
    const segs = segments();
    list.replaceChildren();
    $("segCount").textContent = String(segs.length);
    $("segHint").textContent = S.cuts.size
      ? "Os nomes definem os arquivos gerados. Edite o intervalo para mover cortes."
      : "Sem cortes ainda: todo o PDF será salvo como uma parte única.";

    segs.forEach((seg, i) => {
      const li = el("li", "seg-item");
      li.appendChild(el("span", "seg-no", String(i + 1).padStart(2, "0")));

      const nameInput = el("input", "seg-name");
      nameInput.value = seg.name;
      nameInput.placeholder = `Parte ${i + 1}`;
      nameInput.oninput = () => S.names.set(seg.start, nameInput.value);
      li.appendChild(nameInput);

      const rangeBox = el("div", "seg-range");
      const from = el("input");
      const to = el("input");
      for (const [input, val] of [
        [from, seg.start],
        [to, seg.end],
      ]) {
        input.type = "number";
        input.value = String(val);
        input.min = "1";
        input.max = String(S.doc.pageCount);
      }
      from.disabled = i === 0;
      to.disabled = i === segs.length - 1;
      from.onchange = () => this.moveCut(seg.start, Number(from.value));
      to.onchange = () => this.moveCut(segs[i + 1].start, Number(to.value) + 1);
      rangeBox.append(from, el("span", null, "–"), to);

      li.append(rangeBox, el("span", "seg-pages", `${seg.end - seg.start + 1} p.`));

      if (i > 0) {
        const dropBtn = el("button", "icon-mini-btn seg-drop", "✕");
        dropBtn.type = "button";
        dropBtn.title = "Remover corte";
        dropBtn.onclick = () => {
          S.cuts.delete(seg.start);
          S.names.delete(seg.start);
          this.paint();
        };
        li.appendChild(dropBtn);
      }
      list.appendChild(li);
    });
  }
}
