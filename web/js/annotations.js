/** Study Annotations & Comments controller (orchestrates drawing, selection, popovers, inspector, and persistence). */

import {
  bindStageDrawing as anBindStageDrawing,
  clearHoveredAnnot as anClearHoveredAnnot,
  findAnnotAtEvent as anFindAnnotAtEvent,
  findAnnotHitAtPoint as anFindAnnotHitAtPoint,
  updateHoverFeedback as anUpdateHoverFeedback,
} from "./annot-drawing.js";
import {
  SHAPE_TOOL_SVGS,
  buildDynamicCursor,
  cloneAnnot,
  getCommentEntries,
} from "./annot-geometry.js";
import {
  bindInspector as anBindInspector,
  renderInspectorList as anRenderInspectorList,
  saveDocNoteNow as anSaveDocNoteNow,
  setAnnotActionsMenuOpen as anSetAnnotActionsMenuOpen,
  setAnnotFilterPanelOpen as anSetAnnotFilterPanelOpen,
  syncAnnotFilterLabel as anSyncAnnotFilterLabel,
  syncCounters as anSyncCounters,
  syncDocNoteUI as anSyncDocNoteUI,
} from "./annot-inspector.js";
import {
  bindNotePopover as anBindNotePopover,
  closeNotePopover as anCloseNotePopover,
  getAnnotationScreenAnchor as anGetAnnotationScreenAnchor,
  openNotePopover as anOpenNotePopover,
  positionNotePopover as anPositionNotePopover,
  renderPopoverThread as anRenderPopoverThread,
  saveActivePopover as anSaveActivePopover,
  syncPopoverColors as anSyncPopoverColors,
} from "./annot-popovers.js";
import { renderSlotOverlays as renderAnnotationSlotOverlays } from "./annot-renderer.js";
import {
  bindSelectionPopover as anBindSelectionPopover,
  createHighlightFromSelection as anCreateHighlightFromSelection,
  hideSelectionPopover as anHideSelectionPopover,
  setSelectionPopoverExpanded as anSetSelectionPopoverExpanded,
  showSelectionPopover as anShowSelectionPopover,
} from "./annot-selection.js";
import {
  exportAnnotatedPdf,
  exportAnnotationsAnkiCsv,
  exportAnnotationsMarkdown,
} from "./exporters.js";
import {
  ANNOT_MAX_COLORS,
  ANNOT_MIN_COLORS,
  ANNOT_SLOT_KEYS,
  DEFAULT_ANNOT_PREFS,
  S,
  getSlotColor,
  getSlotColorLabel,
  isMobileViewport,
  loadAnnotPrefs,
  normalizeAnnotColorName,
  resetAnnotPrefs,
  saveAnnotPrefs,
} from "./state.js";
import {
  docKey,
  idbClearTombstone,
  idbLoadAnnotations,
  idbLoadDocNote,
  idbRecordTombstone,
  idbSaveAnnotations,
} from "./storage.js";
import { $, clamp, hideAppLoader, showAppLoader, toast, uid } from "./utils.js";

const MAX_UNDO_HISTORY = 50;

export class AnnotationsController {
  constructor({
    reader,
    reflowReader,
    onJumpToPage,
    onJumpToAnnotation,
    onOpenInspectorAnnots,
    onOpenAnnotPrefs,
    onPrefsChanged,
    onAnnotationsChanged,
    onDocNoteSaved,
    onConfirmAnnotatedPagesOnly,
    onLookupSelection,
  }) {
    this.reader = reader;
    this.reflowReader = reflowReader;
    this.onJumpToPage = onJumpToPage;
    this.onJumpToAnnotation = onJumpToAnnotation || ((item) => onJumpToPage?.(item.page));
    this.onOpenInspectorAnnots = onOpenInspectorAnnots;
    this.onOpenAnnotPrefs = onOpenAnnotPrefs;
    this.onPrefsChanged = onPrefsChanged;
    this.onAnnotationsChanged = onAnnotationsChanged;
    this.onDocNoteSaved = onDocNoteSaved;
    this.onConfirmAnnotatedPagesOnly = onConfirmAnnotatedPagesOnly;
    this.onLookupSelection = onLookupSelection;

    this.activePopoverId = null;
    this.selectedAnnotId = null;
    this.hoveredAnnotId = null;
    this.editingCommentId = null;
    this.composerOpen = false;
    this.pendingSelection = null;
    this.touchSelector = null;
    this.drawingState = null;
    this.panState = null;
    this.eraserState = null;
    this.handleDragState = null;
    this.pinDragState = null;
    this.pendingNoteTap = null;
    this.undoStack = [];
    this.redoStack = [];
    this._mobileTopDock = false;
    this._suppressNextClick = false;
    this._isTouchingReader = false;
    this._notesPanelOpen = false;
    this._balloonsAutoHiddenForNotes = false;
    this._clearArmTimer = null;
    this._selRepositionRaf = null;
    this._popRepositionRaf = null;
    this._vpListenersBound = false;
  }

  init() {
    this.bindDock();
    this.bindSelectionPopover();
    this.bindNotePopover();
    this.bindInspector();
    this.bindPreferences();
    this.bindStageDrawing();
    this.syncSwatchColors();
    this.syncPrefsUI();
    window.addEventListener("releaf:open-annot", (e) => {
      const { id, rect } = e.detail || {};
      if (!id) return;
      if (rect) {
        this.openNotePopover(id, rect.right, rect.top);
      } else {
        this.openNotePopover(id);
      }
    });
    window.addEventListener("resize", () => {
      if ($("annotStylePopover") && !$("annotStylePopover").hidden) {
        this.positionStylePopover();
      }
      if ($("annotPopover") && !$("annotPopover").hidden) {
        const item = this.findById(this.activePopoverId);
        if (item) this.positionNotePopover(item);
      }
    });
  }

  getPageVh(pageNo, slot = null) {
    const svg = slot?.querySelector?.(".annot-svg") || this.reader.getSlot(pageNo)?.querySelector?.(".annot-svg");
    const fromDom = Number(svg?.dataset?.vh);
    if (fromDom > 0) return fromDom;
    const ratio =
      S.doc?.ratioCache?.get(pageNo) ||
      this.reader.basePageHeight / Math.max(1, this.reader.basePageWidth) ||
      1.414;
    return Math.max(100, Math.round(1000 * ratio));
  }

  getSafeTopInStage(stageRect = $("stage")?.getBoundingClientRect()) {
    if (!stageRect) return 12;
    let safeScreenTop = stageRect.top + 10;
    const ws = $("viewWorkspace");
    const topbarVisible = !ws?.classList.contains("is-topbar-hidden");
    const topbar = $("workspaceTopbar");
    if (topbarVisible && topbar) {
      const tbRect = topbar.getBoundingClientRect();
      if (tbRect.height > 0) {
        safeScreenTop = Math.max(safeScreenTop, tbRect.bottom + 8);
      }
    }
    const dock = $("annotDock");
    if (S.annotBarOpen && !isMobileViewport() && dock && !dock.hidden) {
      const dRect = dock.getBoundingClientRect();
      if (dRect.height > 0) {
        safeScreenTop = Math.max(safeScreenTop, dRect.bottom + 8);
      }
    }
    return Math.max(10, safeScreenTop - stageRect.top);
  }

  positionStylePopover() {
    const pop = $("annotStylePopover");
    const btn = $("annotStyleBtn");
    if (!pop || pop.hidden || !btn) return;

    const btnRect = btn.getBoundingClientRect();
    if (!btnRect.width && !btnRect.height) return;

    pop.classList.add("is-anchored");
    const popW = pop.offsetWidth || 260;
    const popH = pop.offsetHeight || 130;
    const left = clamp(btnRect.left + btnRect.width / 2 - popW / 2, 10, Math.max(10, window.innerWidth - popW - 10));
    pop.style.left = `${Math.round(left)}px`;

    const dockAtBottom = isMobileViewport();
    if (dockAtBottom) {
      const bottom = Math.max(10, window.innerHeight - btnRect.top + 8);
      if (window.innerHeight - bottom - popH >= 10) {
        pop.style.top = "auto";
        pop.style.bottom = `${Math.round(bottom)}px`;
        return;
      }
    }
    const top = clamp(btnRect.bottom + 8, 10, Math.max(10, window.innerHeight - popH - 10));
    pop.style.bottom = "auto";
    pop.style.top = `${Math.round(top)}px`;
  }

  bindDock() {
    document.querySelectorAll("[data-annot-tool]").forEach((btn) => {
      btn.onclick = () => {
        const tool = btn.dataset.annotTool;
        if (tool === "shape") {
          if (S.annotTool === "shape") {
            this.setStylePopoverOpen(Boolean($("annotStylePopover")?.hidden));
          } else {
            this.setTool("shape");
            this.setStylePopoverOpen(true);
          }
          return;
        }
        if (tool !== "select" && S.annotTool === tool) {
          this.setTool("select");
          return;
        }
        this.setTool(tool);
      };
    });

    document.querySelectorAll("[data-shape-kind]").forEach((btn) => {
      btn.onclick = () => {
        this.setShapeKind(btn.dataset.shapeKind);
        this.setStylePopoverOpen(false);
      };
    });

    document.querySelectorAll("[data-annot-color]").forEach((btn) => {
      btn.onclick = () => {
        this.setColor(btn.dataset.annotColor);
        this.setStylePopoverOpen(false);
      };
    });

    document.querySelectorAll("[data-quick-ink-width]").forEach((btn) => {
      btn.onclick = () => {
        const val = clamp(Number(btn.dataset.quickInkWidth) || 0.004, 0.002, 0.008);
        S.annotPrefs.inkWidth = val;
        saveAnnotPrefs(S.annotPrefs);
        this.syncPrefsUI();
        this.syncDockUI();
      };
    });

    document.querySelectorAll("[data-quick-alpha]").forEach((btn) => {
      btn.onclick = () => {
        const val = clamp(Number(btn.dataset.quickAlpha) || 0.36, 0.15, 0.65);
        S.annotPrefs.alpha = val;
        saveAnnotPrefs(S.annotPrefs);
        this.syncPrefsUI();
        this.syncDockUI();
        this.renderAllMounted();
      };
    });

    const toggleSelMenu = () => {
      this.setSelectionPopoverEnabled(!S.annotPrefs.selectionPopover);
      toast(
        S.annotPrefs.selectionPopover
          ? "Menu rápido ao selecionar texto: ativado."
          : "Menu rápido ao selecionar texto: desativado."
      );
    };
    if ($("mobileSelPopoverBtn")) $("mobileSelPopoverBtn").onclick = toggleSelMenu;

    $("annotStyleBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = $("annotStylePopover");
      this.setStylePopoverOpen(Boolean(pop?.hidden));
    });
    if ($("mobileAnnotPrefsBtn")) {
      $("mobileAnnotPrefsBtn").onclick = () => {
        this.setStylePopoverOpen(false);
        this.onOpenAnnotPrefs?.();
      };
    }
    document.addEventListener("pointerdown", (e) => {
      const pop = $("annotStylePopover");
      if (!pop || pop.hidden) return;
      if (e.target.closest("#annotStylePopover, #annotStyleBtn, [data-annot-tool='shape']")) return;
      this.setStylePopoverOpen(false);
    });

    $("annotUndoBtn").onclick = () => this.undoLast();
    $("annotOpenListBtn").onclick = () => this.onOpenInspectorAnnots?.();
    $("annotDockClose").onclick = () => this.setDockOpen(false);
    this.syncDockUI();
  }

  bindPreferences() {
    ANNOT_SLOT_KEYS.forEach((slotKey, idx) => {
      const picker = $(`annotColorPick${idx}`);
      if (picker) {
        picker.oninput = (e) => {
          S.annotPrefs.colors[idx] = e.target.value;
          saveAnnotPrefs(S.annotPrefs);
          this.syncSwatchColors();
          this.renderAllMounted();
          this.renderInspectorList();
        };
      }
      const nameInput = $(`annotColorName${idx}`);
      if (nameInput) {
        nameInput.oninput = (e) => {
          if (!Array.isArray(S.annotPrefs.colorNames)) {
            S.annotPrefs.colorNames = [...DEFAULT_ANNOT_PREFS.colorNames];
          }
          S.annotPrefs.colorNames[idx] = normalizeAnnotColorName(e.target.value);
          saveAnnotPrefs(S.annotPrefs);
          this.syncSwatchColors();
          this.syncAnnotFilterLabel();
        };
      }
    });

    const addColorBtn = $("addAnnotColorBtn");
    if (addColorBtn) {
      addColorBtn.onclick = () => {
        const curCount = Math.max(
          ANNOT_MIN_COLORS,
          Math.min(ANNOT_MAX_COLORS, Number(S.annotPrefs.colorCount) || ANNOT_MIN_COLORS)
        );
        if (curCount >= ANNOT_MAX_COLORS) return;
        S.annotPrefs.colorCount = curCount + 1;
        saveAnnotPrefs(S.annotPrefs);
        this.syncSwatchColors();
        $(`annotColorName${curCount}`)?.focus();
      };
    }

    document.querySelectorAll("[data-remove-color-slot]").forEach((btn) => {
      btn.onclick = () => {
        const removeIdx = Number(btn.dataset.removeColorSlot);
        const curCount = Math.max(
          ANNOT_MIN_COLORS,
          Math.min(ANNOT_MAX_COLORS, Number(S.annotPrefs.colorCount) || ANNOT_MIN_COLORS)
        );
        if (!Number.isInteger(removeIdx) || removeIdx < ANNOT_MIN_COLORS || removeIdx >= curCount) {
          return;
        }
        // Shift trailing extra slots left so edits on subsequent extra slots are preserved
        for (let i = removeIdx; i < curCount - 1; i++) {
          S.annotPrefs.colors[i] = S.annotPrefs.colors[i + 1];
          S.annotPrefs.colorNames[i] = S.annotPrefs.colorNames[i + 1] || "";
        }
        const clearedIdx = curCount - 1;
        S.annotPrefs.colors[clearedIdx] = DEFAULT_ANNOT_PREFS.colors[clearedIdx];
        S.annotPrefs.colorNames[clearedIdx] = "";
        S.annotPrefs.colorCount = clearedIdx;
        const activeKeys = ANNOT_SLOT_KEYS.slice(0, S.annotPrefs.colorCount);
        if (!activeKeys.includes(S.annotColor)) {
          this.setColor("yellow");
        }
        if (S.annotColorFilter && S.annotColorFilter !== "all" && !activeKeys.includes(S.annotColorFilter)) {
          S.annotColorFilter = "all";
          document.querySelectorAll("[data-annot-color-filter]").forEach((b) => {
            const active = (b.dataset.annotColorFilter || "all") === "all";
            b.classList.toggle("is-active", active);
            b.setAttribute("aria-pressed", String(active));
          });
        }
        saveAnnotPrefs(S.annotPrefs);
        this.syncSwatchColors();
        this.syncAnnotFilterLabel();
        this.renderInspectorList();
      };
    });

    window.addEventListener("releaf:annot-prefs-updated", () => {
      S.annotPrefs = loadAnnotPrefs();
      this.syncSwatchColors();
      this.syncPrefsUI();
      this.syncAnnotFilterLabel();
      this.renderAllMounted();
      this.renderInspectorList();
    });

    $("resetAnnotPrefsBtn").onclick = () => {
      resetAnnotPrefs();
      this.syncSwatchColors();
      this.syncPrefsUI();
      this.syncAnnotFilterLabel();
      this.syncDockUI();
      this.renderAllMounted();
      this.renderInspectorList();
      toast("Preferências de anotação restauradas.");
    };

    $("annotAlphaInput").oninput = (e) => {
      S.annotPrefs.alpha = clamp(Number(e.target.value) / 100, 0.15, 0.65);
      saveAnnotPrefs(S.annotPrefs);
      this.syncPrefsUI();
      this.syncDockUI();
      this.renderAllMounted();
    };

    $("inkWidthInput").oninput = (e) => {
      S.annotPrefs.inkWidth = clamp(Number(e.target.value) / 10000, 0.002, 0.008);
      saveAnnotPrefs(S.annotPrefs);
      this.syncPrefsUI();
      this.syncDockUI();
    };

    $("prefSelPopover").onchange = (e) => {
      this.setSelectionPopoverEnabled(e.target.checked);
    };

    $("prefInkSmooth").onchange = (e) => {
      S.annotPrefs.inkSmooth = e.target.checked;
      saveAnnotPrefs(S.annotPrefs);
      this.syncPrefsUI();
    };

    $("prefHoldToSnap").onchange = (e) => {
      S.annotPrefs.holdToSnap = e.target.checked;
      saveAnnotPrefs(S.annotPrefs);
    };

    $("prefSmoothLevel").onchange = (e) => {
      S.annotPrefs.smoothLevel = Number(e.target.value) || 2;
      saveAnnotPrefs(S.annotPrefs);
    };

    $("prefRecShapes").onchange = (e) => {
      S.annotPrefs.recognizeShapes = e.target.checked;
      saveAnnotPrefs(S.annotPrefs);
    };

    $("prefNavOverlay").onchange = (e) => {
      S.annotPrefs.readNavOverlay = e.target.value;
      saveAnnotPrefs(S.annotPrefs);
      this.onPrefsChanged?.();
    };

    $("prefSeamlessPages").onchange = (e) => {
      S.annotPrefs.seamlessPages = e.target.checked;
      saveAnnotPrefs(S.annotPrefs);
      this.syncPrefsUI();
      this.onPrefsChanged?.();
    };

    $("prefTrimVertical").oninput = (e) => {
      S.annotPrefs.trimVerticalPct = clamp(Number(e.target.value), 0, 20);
      saveAnnotPrefs(S.annotPrefs);
      this.syncPrefsUI();
      this.onPrefsChanged?.();
    };

    if ($("prefCleanPdfCopy")) {
      $("prefCleanPdfCopy").onchange = (e) => {
        S.annotPrefs.cleanPdfCopy = e.target.checked;
        saveAnnotPrefs(S.annotPrefs);
      };
    }
  }

  setSelectionPopoverEnabled(enabled) {
    S.annotPrefs.selectionPopover = !!enabled;
    saveAnnotPrefs(S.annotPrefs);
    if (!S.annotPrefs.selectionPopover) {
      this.hideSelectionPopover();
    }
    this.syncPrefsUI();
    this.syncDockUI();
  }

  syncSwatchColors() {
    const activeCount = Math.max(
      ANNOT_MIN_COLORS,
      Math.min(ANNOT_MAX_COLORS, Number(S.annotPrefs?.colorCount) || ANNOT_MIN_COLORS)
    );
    ANNOT_SLOT_KEYS.forEach((slotKey, idx) => {
      const visible = idx < activeCount;
      const hex = getSlotColor(slotKey);
      const label = getSlotColorLabel(slotKey);
      const customName = normalizeAnnotColorName(S.annotPrefs?.colorNames?.[idx]);
      document
        .querySelectorAll(
          `[data-annot-color="${slotKey}"], [data-sel-color="${slotKey}"], [data-pop-color="${slotKey}"], [data-read-ctx-color="${slotKey}"]`
        )
        .forEach((btn) => {
          btn.hidden = !visible;
          btn.style.setProperty("--swatch", hex);
          btn.setAttribute("aria-label", label);
          if (btn.hasAttribute("data-tip")) btn.dataset.tip = label;
          else btn.title = label;
        });
      document
        .querySelectorAll(`[data-annot-color-filter="${slotKey}"]`)
        .forEach((btn) => {
          btn.hidden = !visible;
          btn.style.setProperty("--swatch", hex);
          btn.title = `Filtrar: ${label}`;
          btn.setAttribute("aria-label", `Filtrar pela cor ${label}`);
          btn.classList.toggle("has-custom-label", Boolean(customName));
          btn.textContent = customName || "";
        });
      const itemEl = $(`annotColorItem${idx}`);
      if (itemEl && idx >= ANNOT_MIN_COLORS) itemEl.hidden = !visible;
      const picker = $(`annotColorPick${idx}`);
      if (picker) picker.value = hex;
      const nameInput = $(`annotColorName${idx}`);
      if (nameInput && document.activeElement !== nameInput) {
        nameInput.value = customName;
      }
    });
    const addBtn = $("addAnnotColorBtn");
    if (addBtn) addBtn.hidden = activeCount >= ANNOT_MAX_COLORS;
    const activeHex = getSlotColor(S.annotColor);
    const swatch = $("annotActiveSwatch");
    if (swatch) swatch.style.setProperty("--active-swatch", activeHex);
    const commentDot = $("selCommentDot");
    if (commentDot) commentDot.style.setProperty("--active-swatch", activeHex);
    const pages = $("readerPages");
    if (pages) {
      pages.style.setProperty("--cursor-highlight", buildDynamicCursor("highlight", activeHex));
      pages.style.setProperty("--cursor-ink", buildDynamicCursor("ink", activeHex));
    }
  }

  syncPrefsUI() {
    const p = S.annotPrefs;
    if ($("annotAlphaInput")) $("annotAlphaInput").value = String(Math.round(p.alpha * 100));
    if ($("annotAlphaValue")) $("annotAlphaValue").textContent = `${Math.round(p.alpha * 100)}%`;
    if ($("inkWidthInput")) $("inkWidthInput").value = String(Math.round(p.inkWidth * 10000));
    if ($("inkWidthValue")) $("inkWidthValue").textContent = `${Math.round(p.inkWidth * 1000)}px`;
    if ($("prefSelPopover")) $("prefSelPopover").checked = p.selectionPopover;
    if ($("prefInkSmooth")) $("prefInkSmooth").checked = p.inkSmooth;
    if ($("prefHoldToSnap")) $("prefHoldToSnap").checked = p.holdToSnap;
    if ($("prefSmoothLevel")) {
      $("prefSmoothLevel").value = String(p.smoothLevel);
      $("prefSmoothLevel").disabled = !p.inkSmooth;
    }
    if ($("prefRecShapes")) $("prefRecShapes").checked = p.recognizeShapes;
    if ($("prefNavOverlay")) $("prefNavOverlay").value = p.readNavOverlay;
    if ($("prefSeamlessPages")) $("prefSeamlessPages").checked = p.seamlessPages;
    if ($("prefTrimVertical")) {
      $("prefTrimVertical").value = String(p.trimVerticalPct);
      $("prefTrimVertical").disabled = !p.seamlessPages;
    }
    if ($("prefCleanPdfCopy")) $("prefCleanPdfCopy").checked = p.cleanPdfCopy !== false;
    if ($("prefTrimVerticalVal")) {
      $("prefTrimVerticalVal").textContent = `${p.trimVerticalPct}%`;
    }
    this.syncCommentBalloonsUI();
  }

  getCommentCount() {
    return S.annotations.filter(
      (a) => !a._isDraft && (a.type === "note" || getCommentEntries(a).length > 0),
    ).length;
  }

  areCommentBalloonsVisible() {
    return !this._balloonsAutoHiddenForNotes && S.annotPrefs.showCommentBalloons !== false;
  }

  syncNotesPanelVisibility(isNotesPanelOpen) {
    const nextOpen = Boolean(isNotesPanelOpen);
    if (nextOpen === this._notesPanelOpen) return;
    this._notesPanelOpen = nextOpen;
    if (nextOpen) {
      if (S.annotPrefs.showCommentBalloons !== false) {
        this._balloonsAutoHiddenForNotes = true;
        this.syncCommentBalloonsUI();
      }
    } else if (this._balloonsAutoHiddenForNotes) {
      this._balloonsAutoHiddenForNotes = false;
      this.syncCommentBalloonsUI();
    }
  }

  syncCommentBalloonsUI(commentCount = this.getCommentCount()) {
    const hasComments = commentCount > 0;
    const visible = this.areCommentBalloonsVisible();
    $("viewWorkspace")?.classList.toggle("hide-comment-balloons", !visible);

    const menuBtn = $("pillToggleBalloonsBtn");
    if (menuBtn) {
      menuBtn.hidden = !hasComments;
      menuBtn.classList.toggle("is-active", visible);
      menuBtn.setAttribute("aria-pressed", String(visible));
    }
    if ($("pillToggleBalloonsLabel")) {
      $("pillToggleBalloonsLabel").textContent = visible
        ? "Ocultar balões de comentários"
        : "Mostrar balões de comentários";
    }
  }

  setShowCommentBalloons(visible, { silent = false } = {}) {
    this._balloonsAutoHiddenForNotes = false;
    S.annotPrefs.showCommentBalloons = !!visible;
    saveAnnotPrefs(S.annotPrefs);
    this.syncCommentBalloonsUI();
    if (!silent) {
      toast(
        visible
          ? "Balões de comentários visíveis."
          : "Balões de comentários ocultos (toque no destaque para ler).",
        2200,
      );
    }
  }

  bindSelectionPopover() { return anBindSelectionPopover(this); }
  createHighlightFromSelection(colorKey, openComment, opts) {
    return anCreateHighlightFromSelection(this, colorKey, openComment, opts);
  }
  bindNotePopover() { return anBindNotePopover(this); }
  syncAnnotFilterLabel() { return anSyncAnnotFilterLabel(this); }
  syncDocNoteUI(statusText = "") { return anSyncDocNoteUI(this, statusText); }
  saveDocNoteNow(rawText) { return anSaveDocNoteNow(this, rawText); }
  setAnnotFilterPanelOpen(open) { return anSetAnnotFilterPanelOpen(this, open); }
  setAnnotActionsMenuOpen(open) { return anSetAnnotActionsMenuOpen(this, open); }
  bindInspector() { return anBindInspector(this); }
  findAnnotHitAtPoint(clientX, clientY) { return anFindAnnotHitAtPoint(clientX, clientY); }
  findAnnotAtEvent(e) { return anFindAnnotAtEvent(e); }

  setAnnotationColor(id, colorKey) {
    const item = this.findById(id);
    if (!item || !ANNOT_SLOT_KEYS.includes(colorKey) || item.color === colorKey) return false;
    const prev = item._isDraft ? null : cloneAnnot(item);
    item.color = colorKey;
    item.hex = getSlotColor(colorKey);
    if (!item._isDraft) {
      item.updatedAt = Date.now();
    }
    if (prev) {
      this.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
    }
    if (this.activePopoverId === item.id) {
      this.syncPopoverColors(item.color);
    }
    this.persist();
    this.renderPage(item.page);
    return true;
  }

  createNoteAtClientPoint(clientX, clientY) {
    if (S.mode !== "read" || !S.doc || S.doc.isReflow) return null;
    const hits = document.elementsFromPoint?.(clientX, clientY) || [];
    const slot = hits.find((n) => n.closest?.(".reader-page-slot[data-page]"))?.closest(".reader-page-slot[data-page]");
    if (!slot) return null;
    const pageNo = Number(slot.dataset.page);
    const inner = slot.querySelector(".reader-page-inner") || slot;
    const rect = inner.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const x = clamp((clientX - rect.left) / rect.width, 0, 1);
    const y = clamp((clientY - rect.top) / rect.height, 0, 1);
    const item = {
      id: uid(),
      page: pageNo,
      type: "note",
      color: S.annotColor,
      hex: getSlotColor(S.annotColor),
      x,
      y,
      comment: "",
      createdAt: Date.now(),
      _isDraft: true,
    };
    S.annotations.push(item);
    this.renderPage(pageNo);
    this.openNotePopover(item.id, clientX, clientY, { startEditing: true });
    return item;
  }

  clearHoveredAnnot() { return anClearHoveredAnnot(this); }
  updateHoverFeedback(clientX, clientY, activeDrawLayer) {
    return anUpdateHoverFeedback(this, clientX, clientY, activeDrawLayer);
  }
  bindStageDrawing() { return anBindStageDrawing(this); }

  async loadForDoc(doc) {
    this.closeNotePopover({ autoSaveDraft: false });
    this.hideSelectionPopover();
    this.selectedAnnotId = null;
    this.undoStack = [];
    this.redoStack = [];
    this._pendingReloadAfterSync = false;
    S.annotQuery = "";
    S.annotColorFilter = "all";
    if ($("annotSearchInput")) $("annotSearchInput").value = "";
    document.querySelectorAll("[data-annot-color-filter]").forEach((b) => {
      const active = (b.dataset.annotColorFilter || "all") === "all";
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    this.syncAnnotFilterLabel();

    const [loaded, noteRec] = doc
      ? await Promise.all([idbLoadAnnotations(doc), idbLoadDocNote(doc)])
      : [[], { text: "", updatedAt: 0 }];
    S.annotations = loaded.filter((a) => !a._isDraft);
    S.docNote = noteRec?.text || "";
    S.docNoteUpdatedAt = Number(noteRec?.updatedAt || 0);
    if ($("docNoteInput")) $("docNoteInput").value = S.docNote;
    if ($("docNoteBox")) $("docNoteBox").open = false;
    this.syncDocNoteUI("");
    this.renderAllMounted();
    this.renderInspectorList();
    this.syncCounters();
  }

  async reloadFromStoragePreservingUI(doc) {
    if (!doc) return false;
    const pop = $("annotPopover");
    if (pop && !pop.hidden) {
      this._pendingReloadAfterSync = true;
      return false;
    }
    this._pendingReloadAfterSync = false;
    const [loadedRaw, noteRec] = await Promise.all([idbLoadAnnotations(doc), idbLoadDocNote(doc)]);
    let noteChanged = false;
    const noteInput = $("docNoteInput");
    if (
      document.activeElement !== noteInput &&
      Number(noteRec?.updatedAt || 0) >= Number(S.docNoteUpdatedAt || 0) &&
      (noteRec?.text || "") !== (S.docNote || "")
    ) {
      S.docNote = noteRec?.text || "";
      S.docNoteUpdatedAt = Number(noteRec?.updatedAt || 0);
      this.syncDocNoteUI("");
      noteChanged = true;
    }
    const loaded = loadedRaw.filter((a) => !a._isDraft);
    const prevClean = S.annotations.filter((a) => !a._isDraft);
    if (JSON.stringify(prevClean) === JSON.stringify(loaded)) {
      if (noteChanged) this.syncCounters();
      return noteChanged;
    }
    const drafts = S.annotations.filter((a) => a._isDraft);
    S.annotations = [...loaded, ...drafts];
    if (this.selectedAnnotId && !this.findById(this.selectedAnnotId)) {
      this.selectedAnnotId = null;
    }
    this.renderAllMounted();
    this.renderInspectorList();
    this.syncCounters();
    return true;
  }

  persist() {
    if (S.doc) {
      const clean = S.annotations.filter((a) => !a._isDraft);
      idbSaveAnnotations(S.doc, clean);
    }
    this.renderInspectorList();
    this.syncCounters();
    this.onAnnotationsChanged?.();
  }

  findById(id) {
    return S.annotations.find((a) => a.id === id) || null;
  }

  pushUndo(entry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > MAX_UNDO_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.syncCounters();
  }

  setDockOpen(open) {
    if (S.doc?.isReflow) {
      S.annotBarOpen = false;
      this.syncDockUI();
      return;
    }
    S.annotBarOpen = open;
    if (open) {
      this.hideSelectionPopover();
    } else if (S.annotTool !== "select") {
      this.setTool("select");
    }
    this.syncDockUI();
  }

  setTool(tool) {
    if (tool === "pan" && window.matchMedia("(max-width: 768px), (pointer: coarse)").matches) {
      tool = "select";
    }
    S.annotTool = tool;
    this.clearHoveredAnnot();
    if (tool !== "select") {
      this.hideSelectionPopover();
      window.getSelection()?.removeAllRanges();
      if (this.selectedAnnotId) {
        const prevItem = this.findById(this.selectedAnnotId);
        this.selectedAnnotId = null;
        if (prevItem) this.renderPage(prevItem.page);
      }
    }
    this.syncDockUI();
  }

  setShapeKind(kind) {
    S.shapeKind = kind;
    this.syncDockUI();
  }

  setStylePopoverOpen(open) {
    const pop = $("annotStylePopover");
    const btn = $("annotStyleBtn");
    const next = Boolean(open) && S.annotBarOpen;
    if (next) {
      this.hideSelectionPopover();
    }
    if (pop) {
      pop.hidden = !next;
      if (next) {
        requestAnimationFrame(() => this.positionStylePopover());
      } else {
        pop.classList.remove("is-anchored");
        pop.style.left = "";
        pop.style.top = "";
        pop.style.bottom = "";
      }
    }
    if (btn) {
      btn.classList.toggle("is-active", next);
      btn.setAttribute("aria-expanded", String(next));
    }
  }

  setColor(color) {
    if (!ANNOT_SLOT_KEYS.includes(color)) return;
    S.annotColor = color;
    this.syncDockUI();
  }

  syncDockUI() {
    const isReflow = Boolean(S.doc?.isReflow);
    if (isReflow) {
      S.annotBarOpen = false;
      if (S.annotTool !== "select") S.annotTool = "select";
    }
    const dock = $("annotDock");
    const dockVisible = !isReflow && S.annotBarOpen && S.mode === "read" && Boolean(S.doc);
    if (dock) dock.hidden = !dockVisible;
    $("viewWorkspace")?.classList.toggle("has-annot-dock", dockVisible);
    if (!dockVisible) {
      this.setStylePopoverOpen(false);
    }
    const activeHex = getSlotColor(S.annotColor);
    const swatch = $("annotActiveSwatch");
    if (swatch) swatch.style.setProperty("--active-swatch", activeHex);
    const commentDot = $("selCommentDot");
    if (commentDot) commentDot.style.setProperty("--active-swatch", activeHex);

    const shapeIcon = $("annotShapeToolIcon");
    if (shapeIcon) {
      shapeIcon.innerHTML = SHAPE_TOOL_SVGS[S.shapeKind] || SHAPE_TOOL_SVGS.rect;
    }

    const ebookHint = $("annotDockEbookHint");
    if (ebookHint) ebookHint.hidden = !isReflow;

    document.querySelectorAll("[data-annot-tool]").forEach((btn) => {
      const tool = btn.dataset.annotTool;
      btn.hidden = isReflow;
      const active = tool === S.annotTool;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    const mobileShapeRow = $("mobileShapeKindRow");
    if (mobileShapeRow) mobileShapeRow.hidden = isReflow || S.annotTool !== "shape";

    const widthRow = $("styleInkWidthRow");
    if (widthRow) widthRow.hidden = isReflow || !["ink", "shape"].includes(S.annotTool);

    const alphaRow = $("styleAlphaRow");
    if (alphaRow) alphaRow.hidden = !["highlight", "select"].includes(S.annotTool);

    const curW = S.annotPrefs.inkWidth;
    document.querySelectorAll("[data-quick-ink-width]").forEach((btn) => {
      const v = Number(btn.dataset.quickInkWidth);
      const isMatch = Math.abs(v - curW) <= 0.0011;
      btn.classList.toggle("is-active", isMatch);
      btn.setAttribute("aria-pressed", String(isMatch));
    });

    const curA = S.annotPrefs.alpha;
    document.querySelectorAll("[data-quick-alpha]").forEach((btn) => {
      const v = Number(btn.dataset.quickAlpha);
      const isMatch = Math.abs(v - curA) <= 0.06;
      btn.classList.toggle("is-active", isMatch);
      btn.setAttribute("aria-pressed", String(isMatch));
    });

    document.querySelectorAll("[data-shape-kind]").forEach((btn) => {
      const active = btn.dataset.shapeKind === S.shapeKind;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    document.querySelectorAll("[data-annot-color]").forEach((btn) => {
      const active = btn.dataset.annotColor === S.annotColor;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    const mobileSelBtn = $("mobileSelPopoverBtn");
    if (mobileSelBtn) {
      const on = S.annotPrefs.selectionPopover;
      mobileSelBtn.textContent = on ? "Ações ao selecionar: Ativadas" : "Ações ao selecionar: Desativadas";
      mobileSelBtn.classList.toggle("is-active", on);
      mobileSelBtn.setAttribute("aria-pressed", String(on));
    }

    const pages = $("readerPages");
    if (pages) {
      pages.dataset.annotTool = S.annotTool;
      pages.style.setProperty("--cursor-highlight", buildDynamicCursor("highlight", activeHex));
      pages.style.setProperty("--cursor-ink", buildDynamicCursor("ink", activeHex));
    }
    document.querySelectorAll(".annot-draw-layer").forEach((layer) => {
      layer.classList.toggle("is-active", S.annotTool !== "select");
    });

    const readAnnotBtn = $("readAnnotBtn");
    if (readAnnotBtn) {
      if (isReflow) {
        const selOn = Boolean(S.annotPrefs.selectionPopover);
        readAnnotBtn.classList.toggle("is-active", selOn);
        readAnnotBtn.setAttribute("aria-pressed", String(selOn));
        readAnnotBtn.title = selOn
          ? "Anotação ao selecionar: ativada (clique para desativar · A)"
          : "Anotação ao selecionar: desativada (clique para ativar · A)";
        readAnnotBtn.setAttribute(
          "aria-label",
          selOn ? "Desativar anotação ao selecionar" : "Ativar anotação ao selecionar"
        );
      } else {
        readAnnotBtn.classList.toggle("is-active", S.annotBarOpen);
        readAnnotBtn.setAttribute("aria-pressed", String(S.annotBarOpen));
        readAnnotBtn.title = "Anotar documento (A)";
        readAnnotBtn.setAttribute("aria-label", "Anotar documento");
      }
    }

    if ($("annotStylePopover") && !$("annotStylePopover").hidden) {
      requestAnimationFrame(() => this.positionStylePopover());
    }
  }

  #applyHistoryStep(step, targetStack) {
    const pages = new Set();
    const key = docKey(S.doc);

    if (step.type === "add") {
      const idx = S.annotations.findIndex((a) => a.id === step.item.id);
      if (idx !== -1) {
        const [removed] = S.annotations.splice(idx, 1);
        if (this.activePopoverId === removed.id) this.closeNotePopover({ autoSaveDraft: false });
        if (this.selectedAnnotId === removed.id) this.selectedAnnotId = null;
        if (key && removed.id) idbRecordTombstone("annot", [key, removed.id]);
        targetStack.push({ type: "delete", item: cloneAnnot(removed), index: idx });
        pages.add(removed.page);
      }
      return { pages, msg: "Última anotação desfeita." };
    }

    if (step.type === "add-batch") {
      const removedList = [];
      for (const it of step.items) {
        const idx = S.annotations.findIndex((a) => a.id === it.id);
        if (idx !== -1) {
          const [removed] = S.annotations.splice(idx, 1);
          if (this.activePopoverId === removed.id) this.closeNotePopover({ autoSaveDraft: false });
          if (this.selectedAnnotId === removed.id) this.selectedAnnotId = null;
          if (key && removed.id) idbRecordTombstone("annot", [key, removed.id]);
          removedList.push({ item: cloneAnnot(removed), index: idx });
          pages.add(removed.page);
        }
      }
      if (removedList.length) {
        targetStack.push({ type: "delete-batch", entries: removedList });
      }
      return { pages, msg: "Destaque desfeito." };
    }

    if (step.type === "delete") {
      const restored = cloneAnnot(step.item);
      restored.updatedAt = Date.now();
      if (key && restored.id) idbClearTombstone("annot", [key, restored.id]);
      const pos = clamp(step.index ?? S.annotations.length, 0, S.annotations.length);
      S.annotations.splice(pos, 0, restored);
      targetStack.push({ type: "add", item: cloneAnnot(restored) });
      pages.add(restored.page);
      return { pages, msg: "Anotação restaurada." };
    }

    if (step.type === "delete-batch") {
      const sorted = [...step.entries].sort((a, b) => a.index - b.index);
      const restoredItems = [];
      const now = Date.now();
      for (const entry of sorted) {
        const restored = cloneAnnot(entry.item);
        restored.updatedAt = now;
        if (key && restored.id) idbClearTombstone("annot", [key, restored.id]);
        const pos = clamp(entry.index, 0, S.annotations.length);
        S.annotations.splice(pos, 0, restored);
        restoredItems.push(cloneAnnot(restored));
        pages.add(restored.page);
      }
      targetStack.push({ type: "add-batch", items: restoredItems });
      return { pages, msg: "Anotações restauradas." };
    }

    if (step.type === "replace") {
      const idx = S.annotations.findIndex((a) => a.id === step.id);
      if (idx !== -1) {
        const restored = cloneAnnot(step.prev);
        restored.updatedAt = Date.now();
        if (key && restored.id && Array.isArray(restored.comments)) {
          for (const c of restored.comments) {
            if (c?.id) idbClearTombstone("comment", [key, restored.id, c.id]);
          }
        }
        S.annotations[idx] = restored;
        targetStack.push({ type: "replace", id: step.id, prev: cloneAnnot(step.next), next: cloneAnnot(restored) });
        pages.add(S.annotations[idx].page);
      }
      return { pages, msg: "Alteração desfeita." };
    }

    if (step.type === "clear") {
      const prevAll = S.annotations.map(cloneAnnot);
      const now = Date.now();
      if (key) {
        for (const it of prevAll) {
          if (it?.id) idbRecordTombstone("annot", [key, it.id], now);
        }
      }
      S.annotations = step.items.map((it) => {
        const copy = cloneAnnot(it);
        copy.updatedAt = now;
        if (key && copy.id) idbClearTombstone("annot", [key, copy.id]);
        return copy;
      });
      targetStack.push({ type: "clear", items: prevAll });
      return { pages: null, msg: step.items.length ? "Anotações restauradas." : "Anotações removidas." };
    }

    return { pages, msg: "" };
  }

  undoLast() {
    if (!this.undoStack.length) return;
    const step = this.undoStack.pop();
    const { pages, msg } = this.#applyHistoryStep(step, this.redoStack);
    this.persist();
    if (pages === null) {
      this.renderAllMounted();
    } else {
      for (const p of pages) this.renderPage(p);
    }
    if (this.activePopoverId) {
      const cur = this.findById(this.activePopoverId);
      if (cur) {
        this.renderPopoverThread(cur);
        this.syncPopoverColors(cur.color);
      }
    }
    if (msg) toast(msg, 2000);
  }

  redoLast() {
    if (!this.redoStack.length) return;
    const step = this.redoStack.pop();
    const { pages, msg } = this.#applyHistoryStep(step, this.undoStack);
    this.persist();
    if (pages === null) {
      this.renderAllMounted();
    } else {
      for (const p of pages) this.renderPage(p);
    }
    if (this.activePopoverId) {
      const cur = this.findById(this.activePopoverId);
      if (cur) {
        this.renderPopoverThread(cur);
        this.syncPopoverColors(cur.color);
      }
    }
    if (msg) toast(msg.replace("desfeita", "refeita").replace("desfeito", "refeito"), 2000);
  }

  deleteAnnotation(id, { withUndoToast = true } = {}) {
    const idx = S.annotations.findIndex((a) => a.id === id);
    if (idx === -1) return;
    const [removed] = S.annotations.splice(idx, 1);
    const wasDraft = Boolean(removed._isDraft);
    if (!wasDraft) {
      const key = docKey(S.doc);
      if (key && removed.id) idbRecordTombstone("annot", [key, removed.id]);
      this.pushUndo({ type: "delete", item: cloneAnnot(removed), index: idx });
    }
    if (this.selectedAnnotId === id) {
      this.selectedAnnotId = null;
    }
    this.persist();
    this.renderPage(removed.page);
    if (withUndoToast && !wasDraft) {
      toast("Anotação excluída.", 5000, {
        actionLabel: "Desfazer",
        onAction: () => this.undoLast(),
      });
    }
  }

  renderPage(pageNo) {
    if (S.doc?.isReflow) {
      this.reflowReader?.renderChapterAnnotations();
      return;
    }
    const slot = this.reader.getSlot(pageNo);
    if (slot) this.renderSlotOverlays(pageNo, slot);
  }

  renderAllMounted() {
    if (S.doc?.isReflow) {
      this.reflowReader?.renderChapterAnnotations();
      return;
    }
    document.querySelectorAll(".reader-page-wrap").forEach((wrap) => {
      this.renderSlotOverlays(Number(wrap.dataset.page), wrap);
    });
  }

  renderSlotOverlays(pageNo, slot) {
    renderAnnotationSlotOverlays(pageNo, slot, {
      vh: this.getPageVh(pageNo, slot),
      selectedAnnotId: this.selectedAnnotId,
      getPinDragState: () => this.pinDragState,
      setPinDragState: (st) => {
        this.pinDragState = st;
      },
      onOpenPopover: (id, cx, cy) => this.openNotePopover(id, cx, cy),
      onDeleteAnnotation: (id) => this.deleteAnnotation(id),
      onCommitPinMove: (item, prev, pNo) => {
        if (!item._isDraft) {
          item.updatedAt = Date.now();
          this.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
          this.persist();
        }
        this.renderPage(pNo);
        if (this.activePopoverId === item.id) {
          this.positionNotePopover(item);
        }
      },
    });
  }

  showSelectionPopover(selData) { return anShowSelectionPopover(this, selData); }
  setSelectionPopoverExpanded(expanded) { return anSetSelectionPopoverExpanded(this, expanded); }
  hideSelectionPopover() { return anHideSelectionPopover(this); }
  renderPopoverThread(item) { return anRenderPopoverThread(this, item); }
  getAnnotationScreenAnchor(item) { return anGetAnnotationScreenAnchor(this, item); }
  positionNotePopover(item, clientX = null, clientY = null) {
    return anPositionNotePopover(this, item, clientX, clientY);
  }
  openNotePopover(id, clientX = null, clientY = null, opts) {
    return anOpenNotePopover(this, id, clientX, clientY, opts);
  }
  syncPopoverColors(activeColor) { return anSyncPopoverColors(this, activeColor); }
  saveActivePopover(opts) { return anSaveActivePopover(this, opts); }
  closeNotePopover(opts) { return anCloseNotePopover(this, opts); }
  syncCounters() { return anSyncCounters(this); }
  renderInspectorList() { return anRenderInspectorList(this); }

  exportMarkdown() {
    exportAnnotationsMarkdown(S.doc, S.annotations.filter((a) => !a._isDraft), {
      docNote: S.docNote || "",
    });
  }

  exportAnkiCsv() {
    return exportAnnotationsAnkiCsv(S.doc, S.annotations.filter((a) => !a._isDraft));
  }

  async exportAnnotatedPdf() {
    showAppLoader("Exportando PDF anotado…", 100);
    try {
      return await exportAnnotatedPdf(
        S.doc,
        S.annotations.filter((a) => !a._isDraft),
        { confirmAnnotatedPagesOnly: this.onConfirmAnnotatedPagesOnly }
      );
    } finally {
      hideAppLoader();
    }
  }
}
