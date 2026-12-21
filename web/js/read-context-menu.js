/** Contextual right-click menu for Read Mode (selection, annotation, and page actions). */

import { copyToClipboard } from "./annot-geometry.js";
import { isEditableContextTarget } from "./selection-lookup.js";
import { S, getSlotColor } from "./state.js";
import { $, clamp, cleanPdfText, toast } from "./utils.js";

const PAPER_NEXT_LABELS = {
  original: "Página: Sépia",
  sepia: "Página: Escuro",
  dark: "Página: Noturno",
  night: "Página: Original",
};

/** Clamp context menu coordinates inside the viewport, flipping left/up near edges. */
export function clampContextMenuPosition(
  clientX,
  clientY,
  menuW,
  menuH,
  viewportW,
  viewportH,
  margin = 10
) {
  const safeW = Math.max(margin * 2 + 1, Number(viewportW) || 320);
  const safeH = Math.max(margin * 2 + 1, Number(viewportH) || 320);
  const w = Math.max(0, Number(menuW) || 0);
  const h = Math.max(0, Number(menuH) || 0);

  let left = Number(clientX) || margin;
  if (left + w + margin > safeW) {
    left = left - w;
  }
  left = clamp(left, margin, Math.max(margin, safeW - w - margin));

  let top = Number(clientY) || margin;
  if (top + h + margin > safeH) {
    top = top - h;
  }
  top = clamp(top, margin, Math.max(margin, safeH - h - margin));

  return { left: Math.round(left), top: Math.round(top) };
}

/** Resolve which context-menu group should be active (selection > annotation > page). */
export function resolveReadContextKind({ hasSelection, annotId, hasPageSlot, isReflow }) {
  if (hasSelection) {
    return { kind: "selection", canPlaceNote: false };
  }
  if (annotId) {
    return { kind: "annotation", canPlaceNote: false };
  }
  return { kind: "page", canPlaceNote: !isReflow && Boolean(hasPageSlot) };
}

export class ReadContextMenuController {
  constructor({
    annotations,
    bookmarks,
    reader,
    reflowReader,
    search,
    selectionLookup,
    onToggleAnnotDock,
    onCycleFit,
    onRotateRight,
    onCyclePaper,
  } = {}) {
    this.annotations = annotations;
    this.bookmarks = bookmarks;
    this.reader = reader;
    this.reflowReader = reflowReader;
    this.search = search;
    this.selectionLookup = selectionLookup;
    this.onToggleAnnotDock = onToggleAnnotDock;
    this.onCycleFit = onCycleFit;
    this.onRotateRight = onRotateRight;
    this.onCyclePaper = onCyclePaper;
    this.ctx = null;
  }

  init() {
    const menu = $("readContextMenu");
    if (!menu) return;

    menu.addEventListener("pointerdown", (e) => e.stopPropagation());
    menu.addEventListener("mousedown", (e) => e.stopPropagation());
    menu.addEventListener("contextmenu", (e) => e.preventDefault());

    document.addEventListener("pointerdown", (e) => {
      if (menu.hidden) return;
      if (e.target?.closest?.("#readContextMenu")) return;
      this.close();
    });
    window.addEventListener("scroll", () => this.close(), { capture: true, passive: true });
    window.addEventListener("resize", () => this.close(), { passive: true });

    // Selection actions
    $("readCtxCopyBtn")?.addEventListener("click", async () => {
      const text = this.ctx?.cleanText;
      this.close();
      if (!text) return;
      await copyToClipboard(text);
      window.getSelection()?.removeAllRanges();
      this.annotations?.hideSelectionPopover?.();
      toast("Texto copiado.", 1600);
    });

    $("readCtxHighlightBtn")?.addEventListener("click", () => {
      const selData = this.ctx?.selData;
      this.close();
      if (!selData || !this.ctx?.hasGeomSelection) return;
      this.annotations?.createHighlightFromSelection?.(S.annotColor, false, { selData });
    });

    $("readCtxCommentBtn")?.addEventListener("click", () => {
      const selData = this.ctx?.selData;
      this.close();
      if (!selData || !this.ctx?.hasGeomSelection) return;
      this.annotations?.createHighlightFromSelection?.(S.annotColor, true, { selData });
    });

    const openLookupMode = (mode) => {
      const ctx = this.ctx;
      this.close();
      if (!ctx?.cleanText || !ctx?.selData) return;
      this.selectionLookup?.open?.(mode, ctx.selData, ctx.cleanText);
    };
    $("readCtxTranslateBtn")?.addEventListener("click", () => openLookupMode("translate"));
    $("readCtxDefineBtn")?.addEventListener("click", () => openLookupMode("define"));
    $("readCtxSearchSelBtn")?.addEventListener("click", () => openLookupMode("doc"));

    // Annotation actions
    $("readCtxEditAnnotBtn")?.addEventListener("click", () => {
      const ctx = this.ctx;
      this.close();
      if (!ctx?.annotId) return;
      this.annotations?.openNotePopover?.(ctx.annotId, ctx.clientX, ctx.clientY, { startEditing: true });
    });

    document.querySelectorAll("[data-read-ctx-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const annotId = this.ctx?.annotId;
        const colorKey = btn.dataset.readCtxColor;
        this.close();
        if (!annotId || !colorKey) return;
        this.annotations?.setAnnotationColor?.(annotId, colorKey);
      });
    });

    $("readCtxCopyQuoteBtn")?.addEventListener("click", async () => {
      const quote = this.ctx?.annotQuote;
      this.close();
      if (!quote) return;
      await copyToClipboard(quote);
      toast("Trecho copiado.", 1600);
    });

    $("readCtxDeleteAnnotBtn")?.addEventListener("click", () => {
      const annotId = this.ctx?.annotId;
      this.close();
      if (!annotId) return;
      this.annotations?.deleteAnnotation?.(annotId);
    });

    // Page actions
    $("readCtxAddNoteBtn")?.addEventListener("click", () => {
      const ctx = this.ctx;
      this.close();
      if (!ctx || !ctx.canPlaceNote) return;
      this.annotations?.createNoteAtClientPoint?.(ctx.clientX, ctx.clientY);
    });

    $("readCtxBookmarkBtn")?.addEventListener("click", () => {
      this.close();
      this.bookmarks?.toggleCurrent?.({ openEditorIfActive: false });
    });

    $("readCtxJumpBackBtn")?.addEventListener("click", () => {
      this.close();
      this.reader?.jumpBack?.();
    });

    $("readCtxRotateBtn")?.addEventListener("click", () => {
      this.close();
      this.onRotateRight?.();
    });

    $("readCtxFitBtn")?.addEventListener("click", () => {
      this.close();
      this.onCycleFit?.();
    });

    $("readCtxPaperBtn")?.addEventListener("click", () => {
      this.close();
      this.onCyclePaper?.();
    });

    $("readCtxSearchDocBtn")?.addEventListener("click", () => {
      this.close();
      this.search?.toggle?.();
    });

    $("readCtxAnnotDockBtn")?.addEventListener("click", () => {
      this.close();
      this.onToggleAnnotDock?.();
    });
  }

  isOpen() {
    const menu = $("readContextMenu");
    return Boolean(menu && !menu.hidden);
  }

  close() {
    const menu = $("readContextMenu");
    if (menu) menu.hidden = true;
    this.ctx = null;
  }

  #closeCompetingPopovers() {
    for (const id of ["pillViewPopover", "pillMorePopover", "pillJumpPopover"]) {
      const el = $(id);
      if (el) el.hidden = true;
    }
    for (const id of ["desktopViewBtn", "desktopMoreBtn", "readStatusBtn"]) {
      $(id)?.classList.remove("is-active");
      $(id)?.setAttribute("aria-expanded", "false");
    }
    this.selectionLookup?.close?.();
  }

  openFromEvent(e) {
    const menu = $("readContextMenu");
    if (!menu || S.mode !== "read" || S.showingHome || !S.doc) return false;
    const target = e.target;
    if (!target || typeof target.closest !== "function") return false;
    if (!target.closest("#readerView, #reflowView")) return false;
    if (isEditableContextTarget(target)) return false;
    if (
      target.closest(
        ".selection-popover, .annot-popover, .lookup-popover, .bookmark-popover, .footnote-popover, .pill-popover, .book-context-menu, .annot-dock, .read-search-bar, .read-nav-overlay, button, a, input, textarea, select"
      )
    ) {
      return false;
    }
    if (window.matchMedia("(pointer: coarse)").matches && target.closest("#reflowArticle")) {
      return false;
    }

    e.preventDefault();
    this.#closeCompetingPopovers();

    const isReflow = Boolean(S.doc.isReflow);
    const pending = this.annotations?.pendingSelection || null;
    const rawDomSel = window.getSelection()?.toString() || "";
    const rawText = pending?.fullText || rawDomSel;
    const cleanText = !isReflow && S.annotPrefs?.cleanPdfCopy ? cleanPdfText(rawText) : rawText.trim();
    const hasSelection = Boolean(cleanText);

    const annotId = !hasSelection ? this.annotations?.findAnnotAtEvent?.(e) || null : null;
    const pageSlot = target.closest(".reader-page-slot[data-page]");
    const resolved = resolveReadContextKind({
      hasSelection,
      annotId,
      hasPageSlot: Boolean(pageSlot),
      isReflow,
    });

    const fallbackSelData = {
      clientX: e.clientX,
      clientY: e.clientY,
      topY: e.clientY,
      bottomY: e.clientY,
    };

    const annotItem = annotId ? this.annotations?.findById?.(annotId) : null;
    this.ctx = {
      kind: resolved.kind,
      canPlaceNote: resolved.canPlaceNote,
      clientX: e.clientX,
      clientY: e.clientY,
      cleanText,
      hasGeomSelection: Boolean(pending),
      selData: pending ? { ...pending } : fallbackSelData,
      annotId,
      annotQuote: annotItem?.quote || "",
    };

    $("readCtxGroupSelection").hidden = resolved.kind !== "selection";
    $("readCtxGroupAnnot").hidden = resolved.kind !== "annotation";
    $("readCtxGroupPage").hidden = resolved.kind !== "page";

    if (resolved.kind === "selection") {
      const dot = $("readCtxHighlightDot");
      if (dot) dot.style.background = getSlotColor(S.annotColor);
      if ($("readCtxHighlightBtn")) $("readCtxHighlightBtn").hidden = !pending;
      if ($("readCtxCommentBtn")) $("readCtxCommentBtn").hidden = !pending;
    } else if (resolved.kind === "annotation" && annotItem) {
      document.querySelectorAll("[data-read-ctx-color]").forEach((btn) => {
        const active = btn.dataset.readCtxColor === annotItem.color;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      if ($("readCtxCopyQuoteBtn")) $("readCtxCopyQuoteBtn").hidden = !annotItem.quote;
    } else {
      if ($("readCtxAddNoteBtn")) $("readCtxAddNoteBtn").hidden = !resolved.canPlaceNote;
      const isBookmarked = Boolean(this.bookmarks && this.bookmarks.findCurrentIndex() !== -1);
      if ($("readCtxBookmarkLabel")) {
        $("readCtxBookmarkLabel").textContent = isBookmarked ? "Remover marca-página" : "Marcar página";
      }
      const hasJumpBack = Boolean($("jumpBackBtn") && !$("jumpBackBtn").hidden);
      if ($("readCtxJumpBackBtn")) $("readCtxJumpBackBtn").hidden = !hasJumpBack;

      const fitBtn = $("readCtxFitBtn");
      if (fitBtn) {
        fitBtn.hidden = isReflow;
        if ($("readCtxFitLabel")) {
          $("readCtxFitLabel").textContent =
            S.readFit === "page" ? "Ajustar à largura" : "Ajustar à página";
        }
      }
      if ($("readCtxPaperLabel")) {
        $("readCtxPaperLabel").textContent = PAPER_NEXT_LABELS[S.paper] || "Aparência da página";
      }
      const ctxAnnotSpan = $("readCtxAnnotDockBtn")?.querySelector("span");
      if (ctxAnnotSpan) {
        ctxAnnotSpan.textContent = isReflow
          ? S.annotPrefs?.selectionPopover
            ? "Desativar anotação ao selecionar"
            : "Ativar anotação ao selecionar"
          : "Barra de anotação";
      }
    }

    menu.hidden = false;
    menu.scrollTop = 0;
    menu.style.left = "0px";
    menu.style.top = "0px";
    const pos = clampContextMenuPosition(
      e.clientX,
      e.clientY,
      menu.offsetWidth || 240,
      menu.offsetHeight || 260,
      window.innerWidth,
      window.innerHeight
    );
    menu.style.left = `${pos.left}px`;
    menu.style.top = `${pos.top}px`;
    return true;
  }
}
