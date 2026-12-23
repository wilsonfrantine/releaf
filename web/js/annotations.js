/** Study Annotations & Comments controller (Copy, Pan, Highlight, Smooth Ink, Shapes, Recognition, Pins, Eraser). */

import { pointsToSmoothSvgPath, recognizeShapeOnly, recognizeStroke, smoothPoints } from "./ink-recognizer.js";
import { PdfTouchSelector } from "./pdf-touch-select.js";
import {
  ANNOT_MAX_COLORS,
  ANNOT_MIN_COLORS,
  ANNOT_SLOT_KEYS,
  DEFAULT_ANNOT_PREFS,
  S,
  getSlotColor,
  getSlotColorLabel,
  hexToRgba,
  isEbookPaged,
  isMobileViewport,
  loadAnnotPrefs,
  normalizeAnnotColorName,
  resetAnnotPrefs,
  resolveAnnotStyle,
  saveAnnotPrefs,
} from "./state.js";
import {
  SHAPE_NAMES,
  exportAnnotatedPdf,
  exportAnnotationsAnkiCsv,
  exportAnnotationsMarkdown,
} from "./exporters.js";
import {
  docKey,
  idbClearTombstone,
  idbLoadAnnotations,
  idbLoadDocNote,
  idbRecordTombstone,
  idbSaveAnnotations,
  idbSaveDocNote,
} from "./storage.js";
import {
  SHAPE_TOOL_SVGS,
  buildDynamicCursor,
  buildManualShape,
  cloneAnnot,
  constrainShapePoint,
  copyToClipboard,
  createIconSvg,
  createRecognizedShapeNode,
  createShapePreviewNode,
  formatCommentTime,
  getCommentEntries,
  mergeLineRects,
  normAnnotText,
  svgEl,
  syncPrimaryComment,
  updateShapePreviewNode,
} from "./annot-geometry.js";
import { renderSlotOverlays as renderAnnotationSlotOverlays } from "./annot-renderer.js";
import { $, clamp, cleanPdfText, debounce, el, hideAppLoader, showAppLoader, toast, uid } from "./utils.js";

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

  #computeReflowOffsets(container, range) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let cursor = 0;
    let startOffset = -1;
    let endOffset = -1;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.nodeValue?.length || 0;
      if (node === range.startContainer) {
        startOffset = cursor + range.startOffset;
      }
      if (node === range.endContainer) {
        endOffset = cursor + range.endOffset;
        break;
      }
      cursor += len;
    }
    if (startOffset < 0 || endOffset < 0) {
      const pre = document.createRange();
      pre.selectNodeContents(container);
      pre.setEnd(range.startContainer, range.startOffset);
      startOffset = pre.toString().length;
      endOffset = startOffset + range.toString().length;
    }
    return { startOffset, endOffset };
  }

  #buildSelectionFromRange(range, selText) {
    if (S.doc?.isReflow) {
      const content = $("reflowContent");
      const article = $("reflowArticle");
      if (!content || !article) return null;
      const startNode =
        range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
      const endNode =
        range.endContainer.nodeType === 3 ? range.endContainer.parentElement : range.endContainer;
      if (!content.contains(startNode) || !content.contains(endNode)) return null;

      const articleRect = article.getBoundingClientRect();
      if (!articleRect.width || !articleRect.height) return null;

      const rawRects = [];
      for (const cr of range.getClientRects()) {
        if (cr.width < 2 || cr.height < 2) continue;
        const x = clamp((cr.left - articleRect.left) / articleRect.width, 0, 1);
        const y = clamp((cr.top - articleRect.top) / articleRect.height, 0, 1);
        const w = clamp(cr.width / articleRect.width, 0.005, 1 - x);
        const h = clamp(cr.height / articleRect.height, 0.006, 1 - y);
        rawRects.push({ x, y, w, h });
      }
      const rects = mergeLineRects(rawRects);
      if (!rects.length) return null;

      const { startOffset, endOffset } = this.#computeReflowOffsets(content, range);
      if (endOffset <= startOffset) return null;

      const rangeRect = range.getBoundingClientRect();
      const ch = S.doc.chapters[S.chapterIndex];
      return {
        isReflow: true,
        page: S.chapterIndex + 1,
        chapterIndex: S.chapterIndex,
        chapterTitle: ch?.title || `Capítulo ${S.chapterIndex + 1}`,
        startOffset,
        endOffset,
        rects,
        containerEl: content,
        quote: selText.replace(/\s+/g, " ").trim().slice(0, 600),
        fullText: selText.trim(),
        clientX: rangeRect.left + rangeRect.width / 2,
        clientY: rangeRect.top,
        topY: rangeRect.top,
        bottomY: rangeRect.bottom,
      };
    }

    const startNode =
      range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
    const endNode =
      range.endContainer.nodeType === 3 ? range.endContainer.parentElement : range.endContainer;
    const startWrap = startNode?.closest?.(".reader-page-wrap");
    const endWrap = endNode?.closest?.(".reader-page-wrap");
    const pagesContainer = $("readerPages");
    if (!pagesContainer) return null;

    const clientRects = [...range.getClientRects()].filter((cr) => cr.width >= 2 && cr.height >= 2);
    if (!clientRects.length) return null;

    const pageGroups = [];
    if (startWrap && startWrap === endWrap) {
      const pageNo = Number(startWrap.dataset.page);
      const inner = startWrap.querySelector(".reader-page-inner") || startWrap;
      const slotRect = inner.getBoundingClientRect();
      if (!slotRect.width || !slotRect.height) return null;
      const rawRects = [];
      for (const cr of clientRects) {
        const x = clamp((cr.left - slotRect.left) / slotRect.width, 0, 1);
        const y = clamp((cr.top - slotRect.top) / slotRect.height, 0, 1);
        const w = clamp(cr.width / slotRect.width, 0.005, 1 - x);
        const h = clamp(cr.height / slotRect.height, 0.006, 1 - y);
        rawRects.push({ x, y, w, h });
      }
      const rects = mergeLineRects(rawRects);
      if (rects.length) {
        pageGroups.push({ page: pageNo, rects, wrap: startWrap });
      }
    } else {
      const wraps = [...pagesContainer.querySelectorAll(".reader-page-wrap")];
      for (const wrap of wraps) {
        const inner = wrap.querySelector(".reader-page-inner") || wrap;
        const slotRect = inner.getBoundingClientRect();
        if (!slotRect.width || !slotRect.height) continue;
        const rawRects = [];
        for (const cr of clientRects) {
          const cx = cr.left + cr.width / 2;
          const cy = cr.top + cr.height / 2;
          if (cx < slotRect.left - 4 || cx > slotRect.right + 4 || cy < slotRect.top - 4 || cy > slotRect.bottom + 4) {
            continue;
          }
          const x = clamp((cr.left - slotRect.left) / slotRect.width, 0, 1);
          const y = clamp((cr.top - slotRect.top) / slotRect.height, 0, 1);
          const w = clamp(cr.width / slotRect.width, 0.005, 1 - x);
          const h = clamp(cr.height / slotRect.height, 0.006, 1 - y);
          rawRects.push({ x, y, w, h });
        }
        const rects = mergeLineRects(rawRects);
        if (rects.length) {
          pageGroups.push({ page: Number(wrap.dataset.page), rects, wrap });
        }
      }
      pageGroups.sort((a, b) => a.page - b.page);
    }

    if (!pageGroups.length) return null;
    const rangeRect = range.getBoundingClientRect();
    const first = pageGroups[0];
    const effectiveText = S.annotPrefs.cleanPdfCopy ? cleanPdfText(selText) : selText.trim();
    return {
      isReflow: false,
      page: first.page,
      rects: first.rects,
      wrap: first.wrap,
      pageGroups,
      containerEl: first.wrap.querySelector(".textLayer"),
      quote: effectiveText.replace(/\s+/g, " ").trim().slice(0, 600),
      fullText: effectiveText,
      clientX: rangeRect.left + rangeRect.width / 2,
      clientY: rangeRect.top,
      topY: rangeRect.top,
      bottomY: rangeRect.bottom,
    };
  }

  bindSelectionPopover() {
    const pages = $("readerPages");
    const reflowArticle = $("reflowArticle");
    if (!pages) return;

    this.touchSelector = new PdfTouchSelector({
      onSelectionChange: (selData) => {
        if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || !S.annotPrefs.selectionPopover) {
          this.touchSelector?.clear({ notify: false });
          this.hideSelectionPopover();
          return;
        }
        this.pendingSelection = selData;
        this.showSelectionPopover(selData);
      },
      onSelectionClear: () => {
        this.hideSelectionPopover();
      },
    });
    this.touchSelector.init();

    const handleSelectionCheck = () => {
      if (this.touchSelector?.isActive()) return;
      if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || !S.annotPrefs.selectionPopover) {
        this.hideSelectionPopover();
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        this.hideSelectionPopover();
        return;
      }
      const rawText = sel.toString();
      if (!rawText.replace(/\s+/g, " ").trim()) {
        this.hideSelectionPopover();
        return;
      }

      const range = sel.getRangeAt(0);
      const selData = this.#buildSelectionFromRange(range, rawText);
      if (!selData) {
        this.hideSelectionPopover();
        return;
      }

      this.pendingSelection = selData;
      this.showSelectionPopover(selData);
    };

    const repositionActiveSelection = () => {
      const pop = $("selectionPopover");
      if (!pop || pop.hidden) return;
      if (this.touchSelector?.isActive()) {
        const rect = this.touchSelector.getScreenBounds();
        const stageRect = $("stage")?.getBoundingClientRect();
        if (!rect || !rect.width || !rect.height) {
          this.hideSelectionPopover();
          return;
        }
        if (stageRect && (rect.bottom < stageRect.top - 20 || rect.top > stageRect.bottom + 20)) {
          this.hideSelectionPopover();
          return;
        }
        if (this.pendingSelection) {
          this.pendingSelection.clientX = rect.left + rect.width / 2;
          this.pendingSelection.clientY = rect.top;
          this.pendingSelection.topY = rect.top;
          this.pendingSelection.bottomY = rect.bottom;
          this.showSelectionPopover(this.pendingSelection);
        }
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) {
        this.hideSelectionPopover();
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      const stage = $("stage");
      const stageRect = stage?.getBoundingClientRect();
      if (!rect.width && !rect.height) {
        this.hideSelectionPopover();
        return;
      }
      if (stageRect && (rect.bottom < stageRect.top - 20 || rect.top > stageRect.bottom + 20)) {
        this.hideSelectionPopover();
        return;
      }
      if (this.pendingSelection) {
        this.pendingSelection.clientX = rect.left + rect.width / 2;
        this.pendingSelection.clientY = rect.top;
        this.pendingSelection.topY = rect.top;
        this.pendingSelection.bottomY = rect.bottom;
        this.showSelectionPopover(this.pendingSelection);
      }
    };

    const scheduleReposition = () => {
      if (this._selRepositionRaf) return;
      this._selRepositionRaf = requestAnimationFrame(() => {
        this._selRepositionRaf = null;
        repositionActiveSelection();
      });
    };

    const syncSelectingTextLayers = (activeTextLayer, range = null) => {
      document
        .querySelectorAll("#readerPages .textLayer .startOfContent.active, #readerPages .textLayer .endOfContent.active")
        .forEach((node) => {
          if (!activeTextLayer || node.parentElement !== activeTextLayer) {
            node.classList.remove("active");
            node.style.top = "";
            node.style.bottom = "";
          }
        });
      if (!activeTextLayer) return;
      const startEl = activeTextLayer.querySelector(".startOfContent");
      const endEl = activeTextLayer.querySelector(".endOfContent");
      if (range) {
        const tlRect = activeTextLayer.getBoundingClientRect();
        const rRect = range.getBoundingClientRect();
        if (tlRect.height > 0 && (rRect.width > 0 || rRect.height > 0)) {
          const topPct = clamp(((rRect.top - tlRect.top) / tlRect.height) * 100, 0, 100);
          const bottomPct = clamp(((rRect.bottom - tlRect.top) / tlRect.height) * 100, 0, 100);
          if (startEl) {
            startEl.style.bottom = `${(100 - topPct).toFixed(2)}%`;
            startEl.classList.add("active");
          }
          if (endEl) {
            endEl.style.top = `${bottomPct.toFixed(2)}%`;
            endEl.classList.add("active");
          }
          return;
        }
      }
      if (startEl) {
        startEl.classList.remove("active");
        startEl.style.bottom = "";
      }
      if (endEl) {
        endEl.classList.remove("active");
        endEl.style.top = "";
      }
    };

    const bindHost = (host) => {
      if (!host) return;
      host.addEventListener("mouseup", () => setTimeout(handleSelectionCheck, 20));
      host.addEventListener("touchend", () => setTimeout(handleSelectionCheck, 120));
    };

    bindHost(pages);
    bindHost(reflowArticle);
    document.addEventListener(
      "touchstart",
      () => {
        this._isTouchingReader = true;
      },
      { passive: true }
    );
    const onTouchRelease = () => {
      this._isTouchingReader = false;
      requestAnimationFrame(() => {
        if (window.getSelection()?.isCollapsed) {
          syncSelectingTextLayers(null);
        }
      });
    };
    document.addEventListener("touchend", onTouchRelease, { passive: true });
    document.addEventListener("touchcancel", onTouchRelease, { passive: true });
    document.addEventListener(
      "pointerup",
      () => {
        requestAnimationFrame(() => {
          if (window.getSelection()?.isCollapsed) {
            syncSelectingTextLayers(null);
          }
        });
      },
      { passive: true }
    );
    $("readerScroll")?.addEventListener("scroll", scheduleReposition, { passive: true });
    $("reflowViewport")?.addEventListener("scroll", scheduleReposition, { passive: true });
    window.addEventListener("resize", scheduleReposition);

    document.addEventListener("selectionchange", () => {
      if (this.touchSelector?.isActive()) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.rangeCount) {
        const range = sel.getRangeAt(0);
        const anchor = sel.anchorNode;
        const anchorEl = anchor?.nodeType === 3 ? anchor.parentElement : anchor;
        const tl = anchorEl?.closest?.(".textLayer") || null;
        syncSelectingTextLayers(tl, range);
      } else {
        syncSelectingTextLayers(null);
        this.hideSelectionPopover();
      }
    });

    document.addEventListener(
      "selectionchange",
      debounce(() => {
        if (this.touchSelector?.isActive()) return;
        if (this._isTouchingReader) return;
        if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || !S.annotPrefs.selectionPopover) {
          this.hideSelectionPopover();
          return;
        }
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.toString().trim()) {
          this.hideSelectionPopover();
          return;
        }
        handleSelectionCheck();
      }, 220)
    );

    const selPop = $("selectionPopover");
    if (selPop) {
      selPop.addEventListener("pointerdown", (e) => e.preventDefault());
      selPop.addEventListener("mousedown", (e) => e.preventDefault());
    }

    pages.addEventListener("copy", (e) => {
      if (S.mode !== "read" || !S.doc || S.doc.isReflow || !S.annotPrefs.cleanPdfCopy) return;
      const raw = window.getSelection()?.toString() || "";
      if (!raw.trim()) return;
      const cleaned = cleanPdfText(raw);
      if (cleaned && e.clipboardData) {
        e.clipboardData.setData("text/plain", cleaned);
        e.preventDefault();
      }
    });

    $("selCopyBtn").onclick = async (e) => {
      e.stopPropagation();
      const rawText = this.pendingSelection?.fullText || window.getSelection()?.toString() || "";
      const text =
        !this.pendingSelection?.isReflow && S.annotPrefs.cleanPdfCopy
          ? cleanPdfText(rawText)
          : rawText.trim();
      if (!text) return;
      await copyToClipboard(text);
      window.getSelection()?.removeAllRanges();
      this.hideSelectionPopover();
      toast("Texto copiado.");
    };

    document.querySelectorAll("[data-sel-color]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (!this.pendingSelection) return;
        this.createHighlightFromSelection(btn.dataset.selColor, false);
      };
    });

    $("selCommentBtn").onclick = (e) => {
      e.stopPropagation();
      if (!this.pendingSelection) return;
      this.createHighlightFromSelection(S.annotColor, true);
    };

    const extractCleanSelection = () => {
      const rawText = this.pendingSelection?.fullText || window.getSelection()?.toString() || "";
      return !this.pendingSelection?.isReflow && S.annotPrefs.cleanPdfCopy
        ? cleanPdfText(rawText)
        : rawText.trim();
    };

    $("selTranslateBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.pendingSelection) return;
      const text = extractCleanSelection();
      if (!text) return;
      this.onLookupSelection?.("translate", { ...this.pendingSelection }, text);
    });

    $("selSearchBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.pendingSelection) return;
      const text = extractCleanSelection();
      if (!text) return;
      this.onLookupSelection?.("doc", { ...this.pendingSelection }, text);
    });

    $("selHighlightBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.pendingSelection) return;
      this.createHighlightFromSelection(S.annotColor, false);
    });

    $("selMoreBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setSelectionPopoverExpanded(!$("selectionPopover")?.classList.contains("is-expanded"));
    });

    $("selLookupBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.pendingSelection) return;
      const text = extractCleanSelection();
      if (!text) return;
      this.onLookupSelection?.("define", { ...this.pendingSelection }, text);
    });
  }

  createHighlightFromSelection(colorKey, openComment, { initialComment = "", selData: overrideSelData = null } = {}) {
    const selData = overrideSelData || this.pendingSelection;
    if (!selData) return;

    const slot = ANNOT_SLOT_KEYS.includes(colorKey) ? colorKey : "yellow";
    const hex = getSlotColor(slot);
    const createdItems = [];
    const cleanInitialComment = String(initialComment || "").trim();
    const now = Date.now();

    if (!selData.isReflow && selData.pageGroups?.length > 1) {
      selData.pageGroups.forEach((grp, idx) => {
        const item = {
          id: uid(),
          page: grp.page,
          type: "highlight",
          color: slot,
          hex,
          alpha: S.annotPrefs.alpha,
          quote: idx === 0 ? selData.quote : "",
          comment: "",
          rects: grp.rects,
          createdAt: now,
        };
        if (idx === 0 && cleanInitialComment) {
          item.comments = [{ id: uid(), text: cleanInitialComment, createdAt: now, updatedAt: now }];
          syncPrimaryComment(item);
        }
        S.annotations.push(item);
        createdItems.push(item);
      });
      this.pushUndo({ type: "add-batch", items: createdItems.map(cloneAnnot) });
    } else {
      const item = {
        id: uid(),
        page: selData.page,
        type: "highlight",
        color: slot,
        hex,
        alpha: S.annotPrefs.alpha,
        quote: selData.quote,
        comment: "",
        createdAt: now,
      };
      if (cleanInitialComment) {
        item.comments = [{ id: uid(), text: cleanInitialComment, createdAt: now, updatedAt: now }];
        syncPrimaryComment(item);
      }
      if (selData.isReflow) {
        item.chapterIndex = selData.chapterIndex;
        item.chapterTitle = selData.chapterTitle;
        item.startOffset = selData.startOffset;
        item.endOffset = selData.endOffset;
      } else {
        item.rects = selData.rects;
      }
      S.annotations.push(item);
      createdItems.push(item);
      this.pushUndo({ type: "add", item: cloneAnnot(item) });
    }

    const primary = createdItems[0];
    const clientX = selData.clientX;
    const clientY = selData.clientY;
    window.getSelection()?.removeAllRanges();
    this.hideSelectionPopover();
    this.persist();
    for (const item of createdItems) {
      this.renderPage(item.page);
    }

    if (openComment && primary) {
      if (selData.isReflow) {
        const mark = $("reflowContent")?.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(primary.id)}"]`);
        const mr = mark?.getBoundingClientRect();
        this.openNotePopover(primary.id, mr ? mr.right : clientX, mr ? mr.top : clientY, { startEditing: true });
      } else {
        const first = primary.rects?.[0];
        const wrapEl = this.reader.getSlot(primary.page);
        const innerEl = wrapEl?.querySelector(".reader-page-inner") || wrapEl;
        if (innerEl && first) {
          const sr = innerEl.getBoundingClientRect();
          this.openNotePopover(
            primary.id,
            sr.left + (first.x + first.w) * sr.width,
            sr.top + first.y * sr.height,
            { startEditing: true }
          );
        } else {
          this.openNotePopover(primary.id, null, null, { startEditing: true });
        }
      }
    }
  }

  bindNotePopover() {
    $("annotPopoverClose").onclick = () => this.closeNotePopover({ autoSaveDraft: true });
    $("annotSaveBtn").onclick = () => this.saveActivePopover();
    $("annotCopyQuoteBtn")?.addEventListener("click", async () => {
      const item = this.findById(this.activePopoverId);
      if (!item?.quote) return;
      await copyToClipboard(item.quote);
      toast("Trecho copiado.", 1600);
    });
    $("annotReplyBtn")?.addEventListener("click", () => {
      const item = this.findById(this.activePopoverId);
      if (!item) return;
      this.editingCommentId = null;
      this.composerOpen = true;
      $("annotNoteInput").value = "";
      this.renderPopoverThread(item);
      this.positionNotePopover(item);
      requestAnimationFrame(() => $("annotNoteInput")?.focus());
    });
    $("annotCancelEditBtn")?.addEventListener("click", () => {
      const item = this.findById(this.activePopoverId);
      if (!item) {
        this.closeNotePopover({ autoSaveDraft: false });
        return;
      }
      const entries = getCommentEntries(item);
      if (item._isDraft || entries.length === 0) {
        $("annotNoteInput").value = "";
        this.closeNotePopover({ autoSaveDraft: false });
        return;
      }
      this.editingCommentId = null;
      this.composerOpen = false;
      $("annotNoteInput").value = "";
      this.renderPopoverThread(item);
      this.positionNotePopover(item);
    });
    $("annotDeleteBtn").onclick = () => {
      if (!this.activePopoverId) return;
      const targetId = this.activePopoverId;
      if ($("annotNoteInput")) $("annotNoteInput").value = "";
      this.closeNotePopover({ autoSaveDraft: false });
      this.deleteAnnotation(targetId);
    };

    document.addEventListener("pointerdown", (e) => {
      const pop = $("annotPopover");
      if (!pop || pop.hidden) return;
      if (
        e.target.closest(
          "#annotPopover, .annot-pin, .annot-handle-btn, mark.rf-highlight, .margin-comment-card, .reflow-margin-card, .annot-card, .annot-svg, #toast"
        )
      ) {
        return;
      }
      const hits = document.elementsFromPoint?.(e.clientX, e.clientY) || [];
      if (hits.some((node) => node.closest?.(".annot-handle, .annot-handle-btn, .annot-svg [data-annot-id]"))) {
        return;
      }
      this.closeNotePopover({ autoSaveDraft: true });
    });

    const schedulePopReposition = () => {
      if (this._popRepositionRaf) return;
      this._popRepositionRaf = requestAnimationFrame(() => {
        this._popRepositionRaf = null;
        const pop = $("annotPopover");
        if (!pop || pop.hidden || isMobileViewport()) return;
        const item = this.findById(this.activePopoverId);
        if (!item) return;
        const anchor = this.getAnnotationScreenAnchor(item);
        const stageRect = $("stage")?.getBoundingClientRect();
        const hasDraftText = Boolean($("annotNoteInput")?.value.trim());
        if (
          anchor &&
          stageRect &&
          !this.composerOpen &&
          !hasDraftText &&
          (anchor.bottom < stageRect.top - 10 || anchor.top > stageRect.bottom + 10)
        ) {
          this.closeNotePopover({ autoSaveDraft: false });
          return;
        }
        this.positionNotePopover(item);
      });
    };
    $("readerScroll")?.addEventListener("scroll", schedulePopReposition, { passive: true });
    $("reflowViewport")?.addEventListener("scroll", schedulePopReposition, { passive: true });

    if (!this._vpListenersBound && window.visualViewport) {
      this._vpListenersBound = true;
      const syncViewport = () => {
        if ($("annotPopover") && !$("annotPopover").hidden) {
          const item = this.findById(this.activePopoverId);
          if (item) this.positionNotePopover(item);
        }
      };
      window.visualViewport.addEventListener("resize", syncViewport);
      window.visualViewport.addEventListener("scroll", syncViewport);
    }

    $("annotRevertRawBtn").onclick = () => {
      const item = this.findById(this.activePopoverId);
      if (!item?.rawPoints) return;
      const prev = cloneAnnot(item);
      item.type = "ink";
      item.points = item.rawPoints;
      item.smoothed = S.annotPrefs.inkSmooth;
      item.strokeWidth = item.strokeWidth || S.annotPrefs.inkWidth;
      item.autoRecognized = false;
      delete item.rawPoints;
      delete item.shape;
      delete item.text;
      item.updatedAt = Date.now();
      this.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
      this.closeNotePopover({ autoSaveDraft: false });
      this.persist();
      this.renderPage(item.page);
      toast("Traço original restaurado.");
    };

    $("annotNoteInput").addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        this.saveActivePopover();
      }
    });

    document.querySelectorAll("[data-pop-color]").forEach((btn) => {
      btn.onclick = () => {
        if (!this.activePopoverId) return;
        this.setAnnotationColor(this.activePopoverId, btn.dataset.popColor);
      };
    });
  }

  syncAnnotFilterLabel() {
    const toggleBtn = $("annotFilterToggleBtn");
    const labelEl = $("annotFilterBtnLabel");
    if (!toggleBtn || !labelEl) return;
    const hasType = Boolean(S.annotFilter && S.annotFilter !== "all");
    const hasColor = Boolean(S.annotColorFilter && S.annotColorFilter !== "all");
    const activeChip = hasType ? document.querySelector(`[data-annot-filter="${S.annotFilter}"]`) : null;
    const colorLabel = hasColor ? getSlotColorLabel(S.annotColorFilter) || "Cor" : "";
    if (hasType && hasColor) {
      labelEl.textContent = `${activeChip?.textContent || "Filtro"} · ${colorLabel}`;
    } else if (hasType) {
      labelEl.textContent = activeChip?.textContent || "Filtro";
    } else if (hasColor) {
      labelEl.textContent = `Filtro · ${colorLabel}`;
    } else {
      labelEl.textContent = "Filtros";
    }
    toggleBtn.classList.toggle("has-active-filter", hasType || hasColor);
  }

  syncDocNoteUI(statusText = "") {
    const input = $("docNoteInput");
    const indicator = $("docNoteIndicator");
    const status = $("docNoteStatus");
    const hasNote = Boolean(String(S.docNote || "").trim());
    if (input && document.activeElement !== input && input.value !== (S.docNote || "")) {
      input.value = S.docNote || "";
    }
    if (indicator) indicator.hidden = !hasNote;
    if (status && statusText !== null) {
      status.textContent = statusText;
    }
  }

  async saveDocNoteNow(rawText) {
    if (!S.doc) return;
    const next = String(rawText ?? "");
    if (next === (S.docNote || "") && S.docNoteUpdatedAt > 0) return;
    S.docNote = next;
    this.syncDocNoteUI("Salvando…");
    this.syncCounters();
    const saved = await idbSaveDocNote(S.doc, next);
    S.docNote = saved.text;
    S.docNoteUpdatedAt = saved.updatedAt;
    this.syncDocNoteUI(saved.text.trim() ? "Salvo" : "");
    this.syncCounters();
    this.onDocNoteSaved?.(S.doc, saved.text, saved.updatedAt);
  }

  setAnnotFilterPanelOpen(open) {
    const panel = $("annotFilterPanel");
    const btn = $("annotFilterToggleBtn");
    const next = Boolean(open);
    if (next) this.setAnnotActionsMenuOpen(false);
    if (panel) panel.hidden = !next;
    if (btn) {
      btn.classList.toggle("is-active", next);
      btn.setAttribute("aria-expanded", String(next));
    }
  }

  setAnnotActionsMenuOpen(open) {
    const menu = $("annotActionsMenu");
    const btn = $("annotActionsToggleBtn");
    const next = Boolean(open);
    if (next) this.setAnnotFilterPanelOpen(false);
    if (menu) menu.hidden = !next;
    if (btn) {
      btn.classList.toggle("is-active", next);
      btn.setAttribute("aria-expanded", String(next));
    }
  }

  bindInspector() {
    $("annotFilterToggleBtn")?.addEventListener("click", () => {
      this.setAnnotFilterPanelOpen($("annotFilterPanel")?.hidden);
    });
    $("annotActionsToggleBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setAnnotActionsMenuOpen($("annotActionsMenu")?.hidden);
    });
    document.addEventListener("pointerdown", (e) => {
      const menu = $("annotActionsMenu");
      if (!menu || menu.hidden) return;
      if (e.target.closest("#annotActionsWrap")) return;
      this.setAnnotActionsMenuOpen(false);
    });

    document.querySelectorAll("[data-annot-filter]").forEach((btn) => {
      btn.onclick = () => {
        S.annotFilter = btn.dataset.annotFilter;
        document.querySelectorAll("[data-annot-filter]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.annotFilter === S.annotFilter);
        });
        this.syncAnnotFilterLabel();
        this.renderInspectorList();
      };
    });
    document.querySelectorAll("[data-annot-color-filter]").forEach((btn) => {
      btn.onclick = () => {
        const picked = btn.dataset.annotColorFilter || "all";
        S.annotColorFilter =
          picked !== "all" && S.annotColorFilter === picked ? "all" : picked;
        document.querySelectorAll("[data-annot-color-filter]").forEach((b) => {
          const active = (b.dataset.annotColorFilter || "all") === S.annotColorFilter;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        this.syncAnnotFilterLabel();
        this.renderInspectorList();
      };
    });
    $("annotSearchInput")?.addEventListener("input", (e) => {
      S.annotQuery = e.target.value || "";
      this.renderInspectorList();
    });

    const docNoteInput = $("docNoteInput");
    if (docNoteInput) {
      const debouncedNoteSave = debounce(() => {
        this.saveDocNoteNow(docNoteInput.value);
      }, 450);
      docNoteInput.addEventListener("input", () => {
        S.docNote = docNoteInput.value;
        this.syncDocNoteUI("Editando…");
        this.syncCounters();
        debouncedNoteSave();
      });
      docNoteInput.addEventListener("blur", () => {
        this.saveDocNoteNow(docNoteInput.value);
      });
    }
    this.syncAnnotFilterLabel();

    $("exportAnnotatedPdfBtn").onclick = () => {
      this.setAnnotActionsMenuOpen(false);
      this.exportAnnotatedPdf();
    };
    $("exportMarkdownBtn").onclick = () => {
      this.setAnnotActionsMenuOpen(false);
      this.exportMarkdown();
    };
    if ($("exportAnkiBtn")) {
      $("exportAnkiBtn").onclick = () => {
        this.setAnnotActionsMenuOpen(false);
        this.exportAnkiCsv();
      };
    }
    const clearBtn = $("clearAllAnnotsBtn");
    if (clearBtn) {
      const setClearLabel = (text) => {
        const span = clearBtn.querySelector("span");
        if (span) span.textContent = text;
        else clearBtn.textContent = text;
      };
      clearBtn.onclick = () => {
        if (!S.annotations.length) return;
        if (!clearBtn.classList.contains("is-armed")) {
          clearBtn.classList.add("is-armed");
          setClearLabel("Confirmar?");
          clearTimeout(this._clearArmTimer);
          this._clearArmTimer = setTimeout(() => {
            clearBtn.classList.remove("is-armed");
            setClearLabel("Limpar tudo");
          }, 4000);
          return;
        }
        clearTimeout(this._clearArmTimer);
        clearBtn.classList.remove("is-armed");
        setClearLabel("Limpar tudo");
        this.setAnnotActionsMenuOpen(false);
        const snapshot = S.annotations.map(cloneAnnot);
        const key = docKey(S.doc);
        if (key) {
          const now = Date.now();
          for (const a of snapshot) {
            if (!a._isDraft && a.id) idbRecordTombstone("annot", [key, a.id], now);
          }
        }
        this.pushUndo({ type: "clear", items: snapshot });
        S.annotations = [];
        this.closeNotePopover({ autoSaveDraft: false });
        this.persist();
        this.renderAllMounted();
        toast("Anotações deste documento removidas.", 5000, {
          actionLabel: "Desfazer",
          onAction: () => this.undoLast(),
        });
      };
    }
  }

  #cancelActiveDrawing() {
    const st = this.drawingState;
    if (!st) return;
    clearTimeout(st.holdTimer);
    this.drawingState = null;
    try {
      st.drawLayer.releasePointerCapture(st.pointerId);
    } catch {
      // Ignore.
    }
    st.previewNode?.remove();
  }

  findAnnotHitAtPoint(clientX, clientY) {
    const hits = document.elementsFromPoint?.(clientX, clientY) || [];
    for (const node of hits) {
      const pin = node.closest?.(".annot-pin[data-annot-id]");
      if (pin?.dataset.annotId) return pin.dataset.annotId;
    }
    for (const node of hits) {
      const svgHit = node.closest?.(".annot-svg [data-annot-id]");
      if (
        !svgHit ||
        svgHit.classList.contains("annot-rect") ||
        svgHit.classList.contains("annot-handle")
      ) {
        continue;
      }
      if (svgHit.dataset.annotId) return svgHit.dataset.annotId;
    }
    for (const node of hits) {
      const rectHit = node.closest?.(".annot-svg .annot-rect[data-annot-id]");
      if (rectHit?.dataset.annotId) return rectHit.dataset.annotId;
    }
    return null;
  }

  findAnnotAtEvent(e) {
    const direct = e?.target?.closest?.(
      ".annot-pin[data-annot-id], mark.rf-highlight[data-annot-id], .margin-comment-card[data-annot-id]"
    );
    if (direct?.dataset?.annotId) return direct.dataset.annotId;
    if (typeof e?.clientX === "number" && typeof e?.clientY === "number") {
      return this.findAnnotHitAtPoint(e.clientX, e.clientY);
    }
    return null;
  }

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

  clearHoveredAnnot() {
    if (this.hoveredAnnotId) {
      document.querySelectorAll("#readerPages .annot-svg .is-hovered").forEach((n) => {
        n.classList.remove("is-hovered");
      });
      this.hoveredAnnotId = null;
    }
    document.querySelectorAll("#readerPages [data-hover-cursor]").forEach((n) => {
      delete n.dataset.hoverCursor;
    });
  }

  updateHoverFeedback(clientX, clientY, activeDrawLayer) {
    const hits = document.elementsFromPoint?.(clientX, clientY) || [];
    const pinHit = hits
      .find((n) => n.closest?.(".annot-pin[data-annot-id]"))
      ?.closest(".annot-pin[data-annot-id]");
    if (pinHit) {
      this.clearHoveredAnnot();
      return;
    }

    const handleEl =
      S.annotTool === "eraser"
        ? null
        : hits.find((n) => n.closest?.(".annot-handle-btn[data-annot-id]"))?.closest(".annot-handle-btn[data-annot-id]") ||
          hits.find((n) => n.classList?.contains("annot-handle") && n.dataset?.annotId);

    let nextHoverId = null;
    let cursor = "";

    if (handleEl) {
      nextHoverId = handleEl.dataset.annotId;
      if (!handleEl.classList?.contains("annot-handle-btn")) {
        cursor = handleEl.classList.contains("is-move") ? "grab" : "nwse-resize";
      }
    } else if (activeDrawLayer && ["highlight", "ink", "shape", "note", "pan"].includes(S.annotTool)) {
      const hitId = this.findAnnotHitAtPoint(clientX, clientY);
      if (hitId) {
        nextHoverId = hitId;
        cursor = "pointer";
      }
    }

    const handleInner = handleEl ? handleEl.closest(".reader-page-inner") : null;
    document.querySelectorAll("#readerPages [data-hover-cursor]").forEach((n) => {
      if (n !== activeDrawLayer && n !== handleInner) {
        delete n.dataset.hoverCursor;
      }
    });
    const cursorHost = activeDrawLayer || handleInner;
    if (cursorHost) {
      if (cursor) {
        cursorHost.dataset.hoverCursor = cursor;
      } else {
        delete cursorHost.dataset.hoverCursor;
      }
    }

    if (nextHoverId !== this.hoveredAnnotId) {
      document.querySelectorAll("#readerPages .annot-svg .is-hovered").forEach((n) => {
        n.classList.remove("is-hovered");
      });
      this.hoveredAnnotId = nextHoverId;
      if (nextHoverId) {
        document
          .querySelectorAll(
            `#readerPages .annot-svg [data-annot-id="${CSS.escape(nextHoverId)}"]:not(.annot-handle):not(.annot-sel-box)`
          )
          .forEach((n) => n.classList.add("is-hovered"));
      }
    }
  }

  #eraseAtPoint(clientX, clientY) {
    const st = this.eraserState;
    if (!st) return;
    const id = this.findAnnotHitAtPoint(clientX, clientY);
    if (!id) return;
    const idx = S.annotations.findIndex((a) => a.id === id);
    if (idx === -1) return;
    const [removed] = S.annotations.splice(idx, 1);
    if (!removed._isDraft) {
      st.deletedEntries.push({ item: cloneAnnot(removed), index: idx });
    }
    if (this.activePopoverId === id) {
      this.closeNotePopover({ autoSaveDraft: false });
    }
    if (this.selectedAnnotId === id) {
      this.selectedAnnotId = null;
    }
    st.touchedPages.add(removed.page);
    this.renderPage(removed.page);
  }

  #applyHandleDrag(st, nx, ny, shiftKey) {
    const item = this.findById(st.itemId);
    if (!item) return;
    const dx = nx - st.startX;
    const dy = ny - st.startY;
    const prev = st.prev;
    const ratio = this.getPageVh(st.pageNo, st.slot) / 1000;

    if (st.kind === "move") {
      if (item.type === "shape") {
        if (item.shape === "line" || item.shape === "arrow") {
          item.x1 = clamp(prev.x1 + dx, 0, 1);
          item.y1 = clamp(prev.y1 + dy, 0, 1);
          item.x2 = clamp(prev.x2 + dx, 0, 1);
          item.y2 = clamp(prev.y2 + dy, 0, 1);
          item.x = Math.min(item.x1, item.x2);
          item.y = Math.min(item.y1, item.y2);
        } else if (item.shape === "triangle" && Array.isArray(prev.points)) {
          item.points = prev.points.map((pt) => ({
            x: clamp(pt.x + dx, 0, 1),
            y: clamp(pt.y + dy, 0, 1),
          }));
          item.x = Math.min(...item.points.map((p) => p.x));
          item.y = Math.min(...item.points.map((p) => p.y));
        } else {
          item.x = clamp(prev.x + dx, 0, Math.max(0, 1 - prev.w));
          item.y = clamp(prev.y + dy, 0, Math.max(0, 1 - prev.h));
        }
      } else if (item.type === "glyph") {
        item.x = clamp(prev.x + dx, 0, Math.max(0, 1 - (prev.w || 0.04)));
        item.y = clamp(prev.y + dy, 0, Math.max(0, 1 - (prev.h || 0.04)));
      } else if (item.type === "ink" && Array.isArray(prev.points) && prev.points.length) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const pt of prev.points) {
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.y > maxY) maxY = pt.y;
        }
        const cdx = clamp(dx, -minX, 1 - maxX);
        const cdy = clamp(dy, -minY, 1 - maxY);
        item.points = prev.points.map((pt) => ({ x: pt.x + cdx, y: pt.y + cdy }));
      } else if (item.type === "highlight" && prev.rects?.length === 1) {
        const r = prev.rects[0];
        item.rects = [
          {
            x: clamp(r.x + dx, 0, Math.max(0, 1 - r.w)),
            y: clamp(r.y + dy, 0, Math.max(0, 1 - r.h)),
            w: r.w,
            h: r.h,
          },
        ];
      }
    } else if (st.kind === "p1" && (item.shape === "line" || item.shape === "arrow")) {
      const constrained = constrainShapePoint(item.shape, prev.x2, prev.y2, nx, ny, ratio, shiftKey);
      item.x1 = constrained.ex;
      item.y1 = constrained.ey;
      item.x = Math.min(item.x1, item.x2);
      item.y = Math.min(item.y1, item.y2);
      item.w = Math.abs(item.x2 - item.x1);
      item.h = Math.abs(item.y2 - item.y1);
    } else if (st.kind === "p2" && (item.shape === "line" || item.shape === "arrow")) {
      const constrained = constrainShapePoint(item.shape, prev.x1, prev.y1, nx, ny, ratio, shiftKey);
      item.x2 = constrained.ex;
      item.y2 = constrained.ey;
      item.x = Math.min(item.x1, item.x2);
      item.y = Math.min(item.y1, item.y2);
      item.w = Math.abs(item.x2 - item.x1);
      item.h = Math.abs(item.y2 - item.y1);
    } else if (st.kind === "resize-tl") {
      if (item.type === "shape" && (item.shape === "rect" || item.shape === "ellipse")) {
        const ax = prev.x + prev.w;
        const ay = prev.y + prev.h;
        const constrained = constrainShapePoint(item.shape, ax, ay, nx, ny, ratio, shiftKey);
        const nextX = clamp(constrained.ex, 0, ax - 0.015);
        const nextY = clamp(constrained.ey, 0, ay - 0.012);
        item.x = nextX;
        item.y = nextY;
        item.w = ax - nextX;
        item.h = ay - nextY;
      } else if (item.type === "glyph") {
        const ax = prev.x + (prev.w || 0.04);
        const ay = prev.y + (prev.h || 0.04);
        const nextX = clamp(nx, 0, ax - 0.02);
        const nextY = clamp(ny, 0, ay - 0.02);
        item.x = nextX;
        item.y = nextY;
        item.w = ax - nextX;
        item.h = ay - nextY;
      } else if (item.type === "highlight" && prev.rects?.length === 1) {
        const r = prev.rects[0];
        const ax = r.x + r.w;
        const ay = r.y + r.h;
        const nextX = clamp(nx, 0, ax - 0.015);
        const nextY = clamp(ny, 0, ay - 0.01);
        item.rects = [{ x: nextX, y: nextY, w: ax - nextX, h: ay - nextY }];
      } else if (item.type === "highlight" && prev.rects?.length > 1) {
        const nextRects = prev.rects.map((r) => ({ ...r }));
        const r0 = nextRects[0];
        const right0 = r0.x + r0.w;
        const nextX = clamp(nx, 0, right0 - 0.015);
        nextRects[0] = { x: nextX, y: r0.y, w: right0 - nextX, h: r0.h };
        item.rects = nextRects;
      }
    } else if (st.kind === "resize" || st.kind === "resize-br") {
      if (item.type === "shape" && (item.shape === "rect" || item.shape === "ellipse")) {
        const constrained = constrainShapePoint(item.shape, prev.x, prev.y, nx, ny, ratio, shiftKey);
        item.w = Math.max(0.015, constrained.ex - prev.x);
        item.h = Math.max(0.012, constrained.ey - prev.y);
      } else if (item.type === "glyph") {
        item.w = Math.max(0.02, nx - prev.x);
        item.h = Math.max(0.02, ny - prev.y);
      } else if (item.type === "highlight" && prev.rects?.length === 1) {
        const r = prev.rects[0];
        item.rects = [
          {
            x: r.x,
            y: r.y,
            w: Math.max(0.015, nx - r.x),
            h: Math.max(0.01, ny - r.y),
          },
        ];
      } else if (item.type === "highlight" && prev.rects?.length > 1) {
        const nextRects = prev.rects.map((r) => ({ ...r }));
        const lastIdx = nextRects.length - 1;
        const last = nextRects[lastIdx];
        nextRects[lastIdx] = {
          x: last.x,
          y: last.y,
          w: Math.max(0.015, nx - last.x),
          h: last.h,
        };
        item.rects = nextRects;
      }
    }
    this.renderPage(st.pageNo);
  }

  bindStageDrawing() {
    const pages = $("readerPages");
    const scroll = $("readerScroll");
    if (!pages || !scroll) return;

    // Cancel active touch drawing/erasing immediately when a 2nd finger lands for pan/pinch.
    pages.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length >= 2) {
          this.pendingNoteTap = null;
          this.#cancelActiveDrawing();
          if (this.eraserState) {
            try {
              this.eraserState.drawLayer.releasePointerCapture(this.eraserState.pointerId);
            } catch {
              // Ignore.
            }
            this.eraserState = null;
          }
        }
      },
      { passive: true, capture: true }
    );

    // Click-through in Select mode: lets textLayer sit above annot-svg while clicks still open annotations.
    pages.addEventListener("click", (e) => {
      if (this._suppressNextClick) {
        this._suppressNextClick = false;
        return;
      }
      if (this.touchSelector?.shouldSuppressClick()) return;
      if (S.mode !== "read" || S.annotTool !== "select") return;
      if (window.getSelection()?.toString().trim()) return;
      if (e.target.closest(".annot-pin, .annot-handle-btn, .annot-popover, .selection-popover, .margin-comment-card")) return;
      const id = this.findAnnotHitAtPoint(e.clientX, e.clientY);
      if (id) {
        e.stopPropagation();
        this.openNotePopover(id, e.clientX, e.clientY);
      }
    });

    pages.addEventListener("pointerdown", (e) => {
      if (S.mode !== "read") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest(".annot-pin, .annot-popover, .selection-popover, .margin-comment-card")) return;

      // Direct manipulation handles take priority across tools (except eraser) when an item is selected.
      const hits = document.elementsFromPoint?.(e.clientX, e.clientY) || [];
      const handleEl =
        S.annotTool === "eraser"
          ? null
          : e.target.closest?.(".annot-handle-btn[data-annot-id]") ||
            hits.find((node) => node.classList?.contains("annot-handle-btn") && node.dataset?.annotId);
      if (handleEl) {
        const wrap = e.target.closest(".reader-page-wrap") || handleEl.closest(".reader-page-wrap");
        const inner = wrap?.querySelector(".reader-page-inner") || wrap;
        const item = this.findById(handleEl.dataset.annotId);
        if (wrap && inner && item) {
          e.preventDefault();
          e.stopPropagation();
          window.getSelection()?.removeAllRanges();
          pages.classList.add("is-dragging-handle");
          const rect = inner.getBoundingClientRect();
          const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
          const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
          pages.setPointerCapture?.(e.pointerId);
          this.handleDragState = {
            pointerId: e.pointerId,
            itemId: item.id,
            kind: handleEl.dataset.handleKind || "move",
            pageNo: Number(wrap.dataset.page),
            slot: inner,
            prev: cloneAnnot(item),
            startX: nx,
            startY: ny,
            moved: false,
          };
          return;
        }
      }

      if (S.annotTool === "select") return;

      const drawLayer = e.target.closest(".annot-draw-layer");
      const wrap = e.target.closest(".reader-page-wrap");
      const inner = wrap?.querySelector(".reader-page-inner") || wrap;
      if (!drawLayer || !wrap || !inner) return;

      if (S.annotTool === "pan") {
        e.preventDefault();
        drawLayer.setPointerCapture(e.pointerId);
        pages.classList.add("is-panning");
        this.panState = {
          pointerId: e.pointerId,
          drawLayer,
          startClientX: e.clientX,
          startClientY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
        };
        return;
      }

      if (S.annotTool === "eraser") {
        e.preventDefault();
        drawLayer.setPointerCapture(e.pointerId);
        this.eraserState = {
          pointerId: e.pointerId,
          drawLayer,
          deletedEntries: [],
          touchedPages: new Set(),
        };
        this.#eraseAtPoint(e.clientX, e.clientY);
        return;
      }

      const pageNo = Number(wrap.dataset.page);
      const rect = inner.getBoundingClientRect();
      const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      const hex = getSlotColor(S.annotColor);

      if (S.annotTool === "note") {
        this.pendingNoteTap = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          pageNo,
          x,
          y,
          hex,
        };
        return;
      }

      e.preventDefault();
      drawLayer.setPointerCapture(e.pointerId);
      const svg = inner.querySelector(".annot-svg");
      const vh = this.getPageVh(pageNo, wrap);
      let previewNode = null;
      const fill = hexToRgba(hex, S.annotPrefs.alpha);
      const strokeW = S.annotPrefs.inkWidth * 1000;

      if (S.annotTool === "highlight" && svg) {
        previewNode = svgEl("rect", {
          x: x * 1000,
          y: y * vh,
          width: 1,
          height: 1,
          fill,
          rx: 6,
        });
        svg.appendChild(previewNode);
      } else if (S.annotTool === "ink" && svg) {
        previewNode = svgEl("path", {
          d: `M ${(x * 1000).toFixed(1)} ${(y * vh).toFixed(1)}`,
          fill: "none",
          stroke: hex,
          "stroke-width": strokeW.toFixed(1),
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-opacity": "0.88",
        });
        svg.appendChild(previewNode);
      } else if (S.annotTool === "shape" && svg) {
        previewNode = createShapePreviewNode(S.shapeKind, x, y, hex, strokeW, vh);
        if (previewNode) svg.appendChild(previewNode);
      }

      this.drawingState = {
        pointerId: e.pointerId,
        pointerType: e.pointerType || "mouse",
        tool: S.annotTool,
        shapeKind: S.shapeKind,
        pageNo,
        vh,
        slot: inner,
        drawLayer,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: x,
        startY: y,
        lastMovePt: { x, y },
        points: [{ x, y }],
        previewNode,
        svg,
        hex,
        holdTimer: null,
        snappedShape: null,
      };
    });

    pages.addEventListener("pointermove", (e) => {
      if (this.handleDragState && e.pointerId === this.handleDragState.pointerId) {
        const st = this.handleDragState;
        const rect = st.slot.getBoundingClientRect();
        const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
        if (Math.hypot(nx - st.startX, ny - st.startY) > 0.002) {
          st.moved = true;
          $("annotPopover")?.classList.add("is-dragging-target");
        }
        this.#applyHandleDrag(st, nx, ny, e.shiftKey);
        return;
      }

      if (this.eraserState && e.pointerId === this.eraserState.pointerId) {
        this.#eraseAtPoint(e.clientX, e.clientY);
        return;
      }

      if (this.pendingNoteTap && e.pointerId === this.pendingNoteTap.pointerId) {
        const dist = Math.hypot(e.clientX - this.pendingNoteTap.startX, e.clientY - this.pendingNoteTap.startY);
        if (dist > 10) {
          this.pendingNoteTap = null;
        }
      }

      if (this.panState && e.pointerId === this.panState.pointerId) {
        const dx = e.clientX - this.panState.lastX;
        const dy = e.clientY - this.panState.lastY;
        scroll.scrollLeft -= dx;
        scroll.scrollTop -= dy;
        this.panState.lastX = e.clientX;
        this.panState.lastY = e.clientY;
        return;
      }

      const st = this.drawingState;
      if (!st || e.pointerId !== st.pointerId) {
        if (!this.drawingState && !this.pinDragState && e.pointerType !== "touch") {
          this.updateHoverFeedback(e.clientX, e.clientY, e.target.closest(".annot-draw-layer.is-active"));
        }
        return;
      }

      const rect = st.slot.getBoundingClientRect();
      const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      const vh = st.vh;

      if (st.tool === "highlight" && st.previewNode) {
        const rx = Math.min(st.startX, x) * 1000;
        const ry = Math.min(st.startY, y) * vh;
        const rw = Math.max(4, Math.abs(x - st.startX) * 1000);
        const rh = Math.max(4, Math.abs(y - st.startY) * vh);
        st.previewNode.setAttribute("x", rx.toFixed(1));
        st.previewNode.setAttribute("y", ry.toFixed(1));
        st.previewNode.setAttribute("width", rw.toFixed(1));
        st.previewNode.setAttribute("height", rh.toFixed(1));
      } else if (st.tool === "ink" && st.previewNode) {
        const movedFromLast = Math.hypot(x - st.lastMovePt.x, y - st.lastMovePt.y);
        const last = st.points.at(-1);

        if (st.snappedShape && movedFromLast > 0.018) {
          st.snappedShape = null;
          const strokeW = (S.annotPrefs.inkWidth * 1000).toFixed(1);
          const inkPreview = svgEl("path", {
            d: pointsToSmoothSvgPath(st.points, S.annotPrefs.inkSmooth, vh),
            fill: "none",
            stroke: st.hex,
            "stroke-width": strokeW,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-opacity": "0.88",
          });
          st.previewNode.replaceWith(inkPreview);
          st.previewNode = inkPreview;
        }

        const isMouse = st.pointerType === "mouse";
        const minCaptureStep = isMouse && S.annotPrefs.inkSmooth ? 0.0038 : 0.0025;
        const stepDist = Math.hypot(x - last.x, y - last.y);
        if (stepDist >= minCaptureStep) {
          let px = x;
          let py = y;
          if (isMouse && S.annotPrefs.inkSmooth) {
            const baseAlpha =
              S.annotPrefs.smoothLevel === 3 ? 0.36 : S.annotPrefs.smoothLevel === 1 ? 0.58 : 0.45;
            const alpha =
              stepDist >= 0.025 ? 0.82 : baseAlpha + (stepDist / 0.025) * (0.82 - baseAlpha);
            px = last.x + (x - last.x) * alpha;
            py = last.y + (y - last.y) * alpha;
          }
          st.points.push({ x: px, y: py });
          if (!st.snappedShape && st.previewNode.tagName.toLowerCase() === "path") {
            const d = pointsToSmoothSvgPath(st.points, S.annotPrefs.inkSmooth, vh);
            st.previewNode.setAttribute("d", d);
          }
        }

        if (movedFromLast > 0.006) {
          st.lastMovePt = { x, y };
          clearTimeout(st.holdTimer);
          if (S.annotPrefs.holdToSnap && st.points.length >= 6) {
            st.holdTimer = setTimeout(() => {
              if (this.drawingState !== st) return;
              const shape = recognizeShapeOnly(st.points, vh / 1000);
              if (!shape) return;
              const strokeW = (S.annotPrefs.inkWidth * 1000).toFixed(1);
              const snappedNode = createRecognizedShapeNode(shape, st.hex, strokeW, vh);
              if (snappedNode) {
                snappedNode.classList.add("is-snapped");
                st.previewNode?.replaceWith(snappedNode);
                st.previewNode = snappedNode;
                st.snappedShape = shape;
              }
            }, 420);
          }
        }
      } else if (st.tool === "shape" && st.previewNode) {
        const pt = constrainShapePoint(st.shapeKind, st.startX, st.startY, x, y, vh / 1000, e.shiftKey);
        updateShapePreviewNode(st.previewNode, st.shapeKind, st.startX, st.startY, pt.ex, pt.ey, vh);
      }
    });

    const finishPointer = (e) => {
      if (this.handleDragState && e.pointerId === this.handleDragState.pointerId) {
        const st = this.handleDragState;
        this.handleDragState = null;
        pages.classList.remove("is-dragging-handle");
        $("annotPopover")?.classList.remove("is-dragging-target");
        try {
          pages.releasePointerCapture?.(e.pointerId);
        } catch {
          // Ignore.
        }
        if (st.moved) {
          this._suppressNextClick = true;
          setTimeout(() => {
            this._suppressNextClick = false;
          }, 50);
          const updated = this.findById(st.itemId);
          if (updated) {
            updated.updatedAt = Date.now();
            this.pushUndo({ type: "replace", id: st.itemId, prev: st.prev, next: cloneAnnot(updated) });
            this.persist();
            this.renderPage(st.pageNo);
            if (this.activePopoverId === st.itemId) {
              this.positionNotePopover(updated);
            }
          }
        }
        return;
      }

      if (this.eraserState && e.pointerId === this.eraserState.pointerId) {
        const st = this.eraserState;
        this.eraserState = null;
        try {
          st.drawLayer.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore.
        }
        if (st.deletedEntries.length) {
          const key = docKey(S.doc);
          if (key) {
            const now = Date.now();
            for (const entry of st.deletedEntries) {
              if (entry?.item?.id) idbRecordTombstone("annot", [key, entry.item.id], now);
            }
          }
          if (st.deletedEntries.length === 1) {
            this.pushUndo({
              type: "delete",
              item: st.deletedEntries[0].item,
              index: st.deletedEntries[0].index,
            });
          } else {
            this.pushUndo({ type: "delete-batch", entries: st.deletedEntries });
          }
          this.persist();
          toast(
            st.deletedEntries.length === 1
              ? "Anotação apagada."
              : `${st.deletedEntries.length} anotações apagadas.`,
            5000,
            { actionLabel: "Desfazer", onAction: () => this.undoLast() }
          );
        }
        return;
      }

      if (this.pendingNoteTap && e.pointerId === this.pendingNoteTap.pointerId) {
        const tap = this.pendingNoteTap;
        this.pendingNoteTap = null;
        if (e.type === "pointerup" && Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY) <= 10) {
          const hitId = this.findAnnotHitAtPoint(e.clientX, e.clientY);
          if (hitId) {
            this.openNotePopover(hitId, e.clientX, e.clientY);
            return;
          }
          const item = {
            id: uid(),
            page: tap.pageNo,
            type: "note",
            color: S.annotColor,
            hex: tap.hex,
            x: tap.x,
            y: tap.y,
            comment: "",
            createdAt: Date.now(),
            _isDraft: true,
          };
          S.annotations.push(item);
          this.renderPage(tap.pageNo);
          this.openNotePopover(item.id, e.clientX, e.clientY, { startEditing: true });
        }
        return;
      }

      if (this.panState && e.pointerId === this.panState.pointerId) {
        const pan = this.panState;
        try {
          pan.drawLayer.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore.
        }
        pages.classList.remove("is-panning");
        this.panState = null;
        if (
          e.type === "pointerup" &&
          Math.hypot(e.clientX - pan.startClientX, e.clientY - pan.startClientY) <= 6
        ) {
          const hitId = this.findAnnotHitAtPoint(e.clientX, e.clientY);
          if (hitId) {
            this.openNotePopover(hitId, e.clientX, e.clientY);
          }
        }
        return;
      }

      const st = this.drawingState;
      if (!st || e.pointerId !== st.pointerId) return;
      clearTimeout(st.holdTimer);
      this.drawingState = null;

      try {
        st.drawLayer.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore.
      }
      st.previewNode?.remove();
      if (e.type === "pointercancel") return;

      const tapDist = Math.hypot(e.clientX - st.startClientX, e.clientY - st.startClientY);
      if (tapDist <= 7) {
        const hitId = this.findAnnotHitAtPoint(e.clientX, e.clientY);
        if (hitId) {
          this.openNotePopover(hitId, e.clientX, e.clientY);
        } else if (this.selectedAnnotId || this.activePopoverId) {
          this.closeNotePopover({ autoSaveDraft: true });
        }
        return;
      }

      const rect = st.slot.getBoundingClientRect();
      const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      const ratio = st.vh / 1000;

      if (st.tool === "highlight") {
        const rx = Math.min(st.startX, x);
        let ry = Math.min(st.startY, y);
        const rw = Math.abs(x - st.startX);
        let rh = Math.abs(y - st.startY);
        if (rw >= 0.012 && rh >= 0.004) {
          if (rw >= 0.015 && rh < 0.01) {
            const center = ry + rh / 2;
            rh = 0.012;
            ry = clamp(center - rh / 2, 0, 1 - rh);
          }
          const item = {
            id: uid(),
            page: st.pageNo,
            type: "highlight",
            color: S.annotColor,
            hex: st.hex,
            alpha: S.annotPrefs.alpha,
            rects: [{ x: rx, y: ry, w: rw, h: rh }],
            quote: "",
            comment: "",
            createdAt: Date.now(),
          };
          S.annotations.push(item);
          this.pushUndo({ type: "add", item: cloneAnnot(item) });
          this.persist();
          this.renderPage(st.pageNo);
        }
      } else if (st.tool === "shape") {
        const pt = constrainShapePoint(st.shapeKind, st.startX, st.startY, x, y, ratio, e.shiftKey);
        const shapeItem = buildManualShape(st.shapeKind, st.startX, st.startY, pt.ex, pt.ey, st.pageNo, st.hex);
        if (shapeItem) {
          S.annotations.push(shapeItem);
          this.pushUndo({ type: "add", item: cloneAnnot(shapeItem) });
          this.persist();
          this.renderPage(st.pageNo);
        }
      } else if (st.tool === "ink") {
        if (st.points.length < 2) return;
        const smoothedPts = S.annotPrefs.inkSmooth
          ? smoothPoints(st.points, S.annotPrefs.smoothLevel, { pointerType: st.pointerType })
          : st.points;
        const recognized = st.snappedShape || recognizeStroke(st.points, S.annotPrefs, ratio);

        const rawInk = {
          id: uid(),
          page: st.pageNo,
          type: "ink",
          color: S.annotColor,
          hex: st.hex,
          points: smoothedPts,
          smoothed: S.annotPrefs.inkSmooth,
          strokeWidth: S.annotPrefs.inkWidth,
          comment: "",
          createdAt: Date.now(),
        };

        let created = rawInk;
        if (recognized?.kind === "shape") {
          created = {
            ...rawInk,
            type: "shape",
            shape: recognized.shape,
            x: recognized.x,
            y: recognized.y,
            w: recognized.w,
            h: recognized.h,
            x1: recognized.x1,
            y1: recognized.y1,
            x2: recognized.x2,
            y2: recognized.y2,
            points: recognized.points,
            rawPoints: smoothedPts,
            autoRecognized: true,
          };
        }
        S.annotations.push(created);
        if (created !== rawInk) {
          this.pushUndo({ type: "add", item: cloneAnnot(rawInk) });
          this.pushUndo({ type: "replace", id: created.id, prev: cloneAnnot(rawInk), next: cloneAnnot(created) });
        } else {
          this.pushUndo({ type: "add", item: cloneAnnot(created) });
        }
        this.persist();
        this.renderPage(st.pageNo);
      }
    };

    pages.addEventListener("pointerup", finishPointer);
    pages.addEventListener("pointercancel", finishPointer);
    pages.addEventListener("pointerleave", () => this.clearHoveredAnnot());
  }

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

  showSelectionPopover(selData) {
    const pop = $("selectionPopover");
    const stage = $("stage");
    if (!pop || !stage || !selData) return;
    this.setStylePopoverOpen(false);
    if ($("pillViewPopover")) $("pillViewPopover").hidden = true;
    if ($("pillMorePopover")) $("pillMorePopover").hidden = true;
    if ($("pillJumpPopover")) $("pillJumpPopover").hidden = true;
    for (const id of ["desktopViewBtn", "desktopMoreBtn"]) {
      $(id)?.classList.remove("is-active");
      $(id)?.setAttribute("aria-expanded", "false");
    }
    pop.hidden = false;
    $("viewWorkspace")?.classList.add("has-selection-popover");
    const contScrollBtn = $("selContinueScrollBtn");
    if (contScrollBtn) {
      contScrollBtn.hidden = !(S.doc?.isReflow && isEbookPaged());
    }
    if (!this._pulsedSelPopoverOnce && S.doc?.isReflow) {
      this._pulsedSelPopoverOnce = true;
      pop.classList.remove("is-guide-pulse");
      void pop.offsetWidth;
      pop.classList.add("is-guide-pulse");
      clearTimeout(this._selPulseTimer);
      this._selPulseTimer = setTimeout(() => pop.classList.remove("is-guide-pulse"), 1800);
    }

    if (isMobileViewport()) {
      pop.classList.add("is-mobile-pos");
      pop.style.left = "";
      pop.style.top = "";
      const bottomY = selData.bottomY ?? selData.clientY ?? 0;
      if (!this._mobileTopDock && bottomY > window.innerHeight - 105) {
        this._mobileTopDock = true;
      } else if (this._mobileTopDock && bottomY < window.innerHeight - 175) {
        this._mobileTopDock = false;
      }
      pop.classList.toggle("is-top-dock", this._mobileTopDock);
      return;
    }

    this._mobileTopDock = false;
    pop.classList.remove("is-mobile-pos", "is-top-dock");
    const stageRect = stage.getBoundingClientRect();
    const popW = pop.offsetWidth || 270;
    const popH = pop.offsetHeight || 40;
    const safeTop = this.getSafeTopInStage(stageRect);
    const left = clamp(
      (selData.clientX ?? stageRect.left + stageRect.width / 2) - stageRect.left - popW / 2,
      10,
      Math.max(10, stageRect.width - popW - 10)
    );
    const topY = selData.topY ?? selData.clientY ?? stageRect.top + 80;
    const bottomY = selData.bottomY ?? topY + 20;
    const aboveTop = topY - stageRect.top - popH - 10;
    const belowTop = bottomY - stageRect.top + 10;
    const top =
      aboveTop >= safeTop
        ? aboveTop
        : clamp(belowTop, safeTop, Math.max(safeTop, stageRect.height - popH - 10));

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  /** Mobile only: swap the compact quick-actions row for the colors/comment row. */
  setSelectionPopoverExpanded(expanded) {
    const pop = $("selectionPopover");
    if (!pop) return;
    pop.classList.toggle("is-expanded", Boolean(expanded));
    $("selMoreBtn")?.setAttribute("aria-expanded", expanded ? "true" : "false");
  }

  hideSelectionPopover() {
    const pop = $("selectionPopover");
    if (pop) {
      pop.hidden = true;
      pop.classList.remove("is-top-dock");
      this.setSelectionPopoverExpanded(false);
    }
    $("viewWorkspace")?.classList.remove("has-selection-popover");
    this._mobileTopDock = false;
    this.pendingSelection = null;
    this.touchSelector?.clear({ notify: false });
  }

  renderPopoverThread(item) {
    const threadList = $("annotThreadList");
    const composer = $("annotComposer");
    const replyBtn = $("annotReplyBtn");
    const cancelBtn = $("annotCancelEditBtn");
    const saveBtn = $("annotSaveBtn");
    const deleteBtn = $("annotDeleteBtn");
    const copyQuoteBtn = $("annotCopyQuoteBtn");
    if (!threadList || !composer) return;

    const entries = getCommentEntries(item);
    threadList.replaceChildren();
    threadList.hidden = entries.length === 0;

    for (const entry of entries) {
      const li = el("li", "annot-thread-item");
      const meta = el("div", "annot-thread-meta");
      const stamp = formatCommentTime(entry.updatedAt || entry.createdAt);
      const dateText = entry.updatedAt ? `${stamp} · editado` : stamp;
      meta.appendChild(el("span", "annot-thread-date", dateText || "Agora"));

      const actions = el("div", "annot-thread-actions");
      const editBtn = el("button", "link-reset-btn", "Editar");
      editBtn.type = "button";
      editBtn.onclick = () => {
        this.editingCommentId = entry.id;
        this.composerOpen = true;
        $("annotNoteInput").value = entry.text;
        this.renderPopoverThread(item);
        this.positionNotePopover(item);
        requestAnimationFrame(() => $("annotNoteInput")?.focus());
      };

      const delBtn = el("button", "link-reset-btn", "Remover");
      delBtn.type = "button";
      delBtn.onclick = () => {
        const prev = cloneAnnot(item);
        const key = docKey(S.doc);
        if (key && item.id && entry.id) {
          idbRecordTombstone("comment", [key, item.id, entry.id]);
        }
        item.comments = getCommentEntries(item).filter((c) => c.id !== entry.id);
        item.updatedAt = Date.now();
        syncPrimaryComment(item);
        this.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
        if (this.editingCommentId === entry.id) this.editingCommentId = null;
        this.composerOpen = item.comments.length === 0;
        this.persist();
        this.renderPage(item.page);
        this.renderPopoverThread(item);
        this.positionNotePopover(item);
      };

      actions.append(editBtn, delBtn);
      meta.appendChild(actions);
      li.append(meta, el("p", "annot-thread-text", entry.text));
      threadList.appendChild(li);
    }

    const showComposer = entries.length === 0 || this.composerOpen;
    composer.hidden = !showComposer;
    if (replyBtn) replyBtn.hidden = showComposer || entries.length === 0;
    if (cancelBtn) cancelBtn.hidden = !(this.composerOpen || item._isDraft);
    if (deleteBtn) deleteBtn.hidden = Boolean(item._isDraft);
    if (copyQuoteBtn) copyQuoteBtn.hidden = !item.quote;
    if (saveBtn) {
      const isTouch = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
      const baseLabel = this.editingCommentId ? "Salvar" : "Salvar nota";
      saveBtn.textContent = isTouch ? baseLabel : `${baseLabel} (⌘↵)`;
    }
  }

  getAnnotationScreenAnchor(item) {
    if (!item) return null;
    if (S.doc?.isReflow) {
      const mark = $("reflowContent")?.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(item.id)}"]`);
      if (mark) {
        const r = mark.getBoundingClientRect();
        return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom };
      }
      return null;
    }
    const slot = this.reader.getSlot(item.page);
    if (!slot) return null;
    const node = slot.querySelector(`[data-annot-id="${CSS.escape(item.id)}"]`);
    if (node) {
      const r = node.getBoundingClientRect();
      if (r.width || r.height) {
        return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom };
      }
    }
    const inner = slot.querySelector(".reader-page-inner") || slot;
    const sr = inner.getBoundingClientRect();
    const normX = item.x ?? item.rects?.[0]?.x ?? item.points?.[0]?.x ?? 0.5;
    const normY = item.y ?? item.rects?.[0]?.y ?? item.points?.[0]?.y ?? 0.25;
    const y = sr.top + normY * sr.height;
    return {
      x: sr.left + normX * sr.width,
      top: y - 10,
      bottom: y + 10,
    };
  }

  positionNotePopover(item, clientX = null, clientY = null) {
    const pop = $("annotPopover");
    const stage = $("stage");
    if (!pop || pop.hidden || !stage) return;

    if (isMobileViewport()) {
      const vv = window.visualViewport;
      const vvTop = vv?.offsetTop || 0;
      const vvH = vv?.height || window.innerHeight;
      const topbar = $("workspaceTopbar");
      const topbarVisible =
        !$("viewWorkspace")?.classList.contains("is-topbar-hidden") &&
        topbar &&
        topbar.getBoundingClientRect().height > 0;
      const topbarBottom = topbarVisible ? Math.max(0, topbar.getBoundingClientRect().bottom) : 0;
      const safeTop = Math.max(vvTop + 10, topbarBottom + 8);
      const maxH = Math.max(160, vvTop + vvH - safeTop - 12);

      pop.style.left = "50%";
      pop.style.top = `${Math.round(safeTop)}px`;
      pop.style.maxHeight = `${Math.round(maxH)}px`;
      return;
    }

    pop.style.maxHeight = "";
    const stageRect = stage.getBoundingClientRect();
    const popW = pop.offsetWidth || 320;
    const popH = pop.offsetHeight || 240;
    const safeTop = this.getSafeTopInStage(stageRect);

    const anchor = this.getAnnotationScreenAnchor(item);
    const ax = clientX ?? anchor?.x ?? null;
    const anchorTop = anchor?.top ?? (clientY != null ? clientY - 12 : null);
    const anchorBottom = anchor?.bottom ?? (clientY != null ? clientY + 12 : null);

    const targetX = ax != null ? ax - stageRect.left : stageRect.width / 2;
    const left = clamp(targetX - popW / 2, 10, Math.max(10, stageRect.width - popW - 10));

    let top = Math.max(safeTop, stageRect.height * 0.22);
    if (anchorBottom != null && anchorTop != null) {
      const belowTop = anchorBottom - stageRect.top + 10;
      const aboveTop = anchorTop - stageRect.top - popH - 10;
      if (belowTop + popH <= stageRect.height - 12) {
        top = Math.max(safeTop, belowTop);
      } else if (aboveTop >= safeTop) {
        top = aboveTop;
      } else {
        top = clamp(belowTop, safeTop, Math.max(safeTop, stageRect.height - popH - 12));
      }
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  openNotePopover(id, clientX = null, clientY = null, { startEditing = false } = {}) {
    const item = this.findById(id);
    const pop = $("annotPopover");
    const stage = $("stage");
    if (!item || !pop || !stage) return;

    const prevSelected = this.selectedAnnotId;
    const isEditableGeom =
      item.type === "shape" ||
      item.type === "glyph" ||
      item.type === "ink" ||
      (item.type === "highlight" && item.rects?.length >= 1);
    this.selectedAnnotId = !S.doc?.isReflow && isEditableGeom ? id : null;
    if (prevSelected && prevSelected !== this.selectedAnnotId) {
      const prevItem = this.findById(prevSelected);
      if (prevItem) this.renderPage(prevItem.page);
    }
    if (this.selectedAnnotId && this.selectedAnnotId !== prevSelected) {
      this.renderPage(item.page);
    }

    this.activePopoverId = id;
    this.editingCommentId = null;
    const entries = getCommentEntries(item);
    this.composerOpen = entries.length === 0 || startEditing;

    $("annotPopoverPage").textContent =
      S.doc?.isReflow || typeof item.chapterIndex === "number"
        ? `Capítulo ${(item.chapterIndex ?? item.page - 1) + 1}`
        : `Página ${item.page}`;
    $("annotNoteInput").value = "";
    this.syncPopoverColors(item.color);

    const glyphWrap = $("annotGlyphInputWrap");
    if (glyphWrap) {
      glyphWrap.hidden = item.type !== "glyph";
      if (item.type === "glyph") {
        $("annotGlyphInput").value = item.text || "";
      }
    }
    if ($("annotRevertRawBtn")) {
      $("annotRevertRawBtn").hidden = !item.rawPoints;
    }

    const quoteEl = $("annotPopoverQuote");
    if (item.quote) {
      quoteEl.textContent = `"${item.quote}"`;
      quoteEl.hidden = false;
    } else {
      quoteEl.hidden = true;
    }

    this.renderPopoverThread(item);
    pop.hidden = false;
    this.positionNotePopover(item, clientX, clientY);

    const isTouchUi = isMobileViewport() || window.matchMedia("(pointer: coarse)").matches;
    if (this.composerOpen && (!isTouchUi || startEditing)) {
      requestAnimationFrame(() => $("annotNoteInput")?.focus());
    }
  }

  syncPopoverColors(activeColor) {
    document.querySelectorAll("[data-pop-color]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.popColor === activeColor);
    });
  }

  saveActivePopover({ fromAutoClose = false } = {}) {
    const item = this.findById(this.activePopoverId);
    if (!item) {
      this.closeNotePopover({ autoSaveDraft: false });
      return;
    }
    const prev = item._isDraft ? null : cloneAnnot(item);
    const text = $("annotNoteInput").value.trim();
    const list = getCommentEntries(item).map((c) => ({ ...c }));

    if (this.editingCommentId) {
      if (text) {
        const target = list.find((c) => c.id === this.editingCommentId);
        if (target) {
          target.text = text;
          target.updatedAt = Date.now();
        }
      }
    } else if (text) {
      list.push({
        id: uid(),
        text,
        createdAt: Date.now(),
      });
    }

    item.comments = list;
    syncPrimaryComment(item);
    if (item.type === "glyph" && $("annotGlyphInput")) {
      const nextText = $("annotGlyphInput").value.trim();
      if (nextText) item.text = nextText;
    }

    if (item._isDraft && list.length > 0) {
      delete item._isDraft;
      item.updatedAt = Date.now();
      this.pushUndo({ type: "add", item: cloneAnnot(item) });
    } else if (prev && (text || (item.type === "glyph" && item.text !== prev.text))) {
      item.updatedAt = Date.now();
      this.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
    }

    this.editingCommentId = null;
    this.composerOpen = list.length === 0;
    $("annotNoteInput").value = "";
    this.persist();
    this.renderPage(item.page);
    if (!fromAutoClose) {
      this.renderPopoverThread(item);
      this.positionNotePopover(item);
    }
  }

  closeNotePopover({ autoSaveDraft = true } = {}) {
    const pop = $("annotPopover");
    const activeId = this.activePopoverId;
    const prevSelected = this.selectedAnnotId;

    if (autoSaveDraft && activeId) {
      const composer = $("annotComposer");
      const input = $("annotNoteInput");
      if (composer && !composer.hidden && input?.value.trim()) {
        this.saveActivePopover({ fromAutoClose: true });
        toast("Comentário salvo.", 1600);
      }
    }

    if (activeId) {
      const item = this.findById(activeId);
      if (item?._isDraft && getCommentEntries(item).length === 0) {
        S.annotations = S.annotations.filter((a) => a.id !== activeId);
        this.renderPage(item.page);
        this.syncCounters();
      }
    }

    this.selectedAnnotId = null;
    if (prevSelected) {
      const prevItem = this.findById(prevSelected);
      if (prevItem) this.renderPage(prevItem.page);
    }

    if (pop) {
      pop.hidden = true;
      pop.style.maxHeight = "";
    }
    this.activePopoverId = null;
    this.editingCommentId = null;
    this.composerOpen = false;
    if (this._pendingReloadAfterSync && S.doc) {
      this._pendingReloadAfterSync = false;
      this.reloadFromStoragePreservingUI(S.doc);
    }
  }

  syncCounters() {
    const count = S.annotations.filter((a) => !a._isDraft).length;
    if ($("annotCountBadge")) $("annotCountBadge").textContent = String(count);
    for (const id of ["readAnnotCount", "pillMoreAnnotCount"]) {
      const elCount = $(id);
      if (!elCount) continue;
      elCount.textContent = String(count);
      elCount.hidden = count === 0;
    }
    if ($("annotDockCount")) $("annotDockCount").textContent = String(count);
    if ($("annotUndoBtn")) $("annotUndoBtn").disabled = this.undoStack.length === 0;
    const hasDocNote = Boolean(String(S.docNote || "").trim());
    const hasExportable = Boolean(S.doc) && (count > 0 || hasDocNote);
    if ($("annotActionsToggleBtn")) {
      $("annotActionsToggleBtn").disabled = !hasExportable;
      if (!hasExportable) this.setAnnotActionsMenuOpen(false);
    }
    if ($("exportAnnotatedPdfBtn")) $("exportAnnotatedPdfBtn").disabled = !S.doc || S.doc.isReflow || count === 0;
    if ($("exportMarkdownBtn")) $("exportMarkdownBtn").disabled = !hasExportable;
    if ($("exportAnkiBtn")) $("exportAnkiBtn").disabled = !S.doc || count === 0;
    if ($("clearAllAnnotsBtn")) $("clearAllAnnotsBtn").disabled = count === 0;
    this.syncCommentBalloonsUI();
  }

  renderInspectorList() {
    const list = $("annotList");
    if (!list) return;
    list.replaceChildren();

    const persistedAnnots = S.annotations.filter((a) => !a._isDraft);
    const queryNorm = normAnnotText(S.annotQuery).trim();
    const searchWrap = $("annotSearchWrap");
    if (searchWrap) {
      searchWrap.hidden = persistedAnnots.length === 0 && !queryNorm;
    }

    const filtered = persistedAnnots
      .filter((item) => {
        if (S.annotFilter === "page" && item.page !== S.readPage) return false;
        if (S.annotFilter !== "all" && S.annotFilter !== "page" && item.type !== S.annotFilter) {
          return false;
        }
        if (S.annotColorFilter && S.annotColorFilter !== "all" && item.color !== S.annotColorFilter) {
          return false;
        }
        if (queryNorm) {
          const commentText = getCommentEntries(item).map((c) => c.text).join(" ");
          const pageHint =
            S.doc?.isReflow || typeof item.chapterIndex === "number"
              ? `cap ${item.page} ${item.chapterTitle || ""}`
              : `pag ${item.page}`;
          const hay = normAnnotText(
            `${item.quote || ""} ${commentText} ${item.text || ""} ${pageHint}`
          );
          if (!hay.includes(queryNorm)) return false;
        }
        return true;
      })
      .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);

    if (!filtered.length) {
      if (persistedAnnots.length) {
        const li = el("li", "empty-row");
        const wrap = el("div", "outline-empty-wrap");
        wrap.appendChild(el("span", "", "Não encontramos anotações com esses filtros."));
        const clearBtn = el("button", "btn btn-ghost sm", "Limpar filtros");
        clearBtn.type = "button";
        clearBtn.addEventListener("click", () => {
          S.annotFilter = "all";
          S.annotColorFilter = "all";
          S.annotSearchQuery = "";
          const searchEl = $("annotSearchInput");
          if (searchEl) searchEl.value = "";
          document.querySelectorAll("[data-annot-filter]").forEach((b) => {
            b.classList.toggle("is-active", b.dataset.annotFilter === "all");
          });
          document.querySelectorAll("[data-annot-color-filter]").forEach((b) => {
            b.classList.toggle("is-active", b.dataset.annotColorFilter === "all");
          });
          this.renderAnnotationList();
        });
        wrap.appendChild(clearBtn);
        li.appendChild(wrap);
        list.appendChild(li);
      } else {
        list.appendChild(
          el(
            "li",
            "empty-row",
            "Suas ideias ficam aqui. Selecione qualquer trecho durante a leitura para destacar, comentar ou guardar uma dúvida."
          )
        );
      }
      return;
    }

    const typeLabels = {
      highlight: "Destaque",
      note: "Comentário",
      ink: "Caneta",
      shape: "Forma",
      glyph: "Texto",
    };

    for (const item of filtered) {
      const style = resolveAnnotStyle(item);
      const li = el("li", "annot-card");
      li.style.setProperty("--annot-color", style.stroke);

      const head = el("div", "annot-card-head");
      const meta = el("div", "annot-card-meta");
      const dot = el("span", "annot-color-dot");
      dot.style.background = style.hex;
      const kindLabel =
        item.type === "shape"
          ? SHAPE_NAMES[item.shape] || "Forma"
          : item.type === "glyph"
          ? `Texto "${item.text}"`
          : typeLabels[item.type] || item.type;
      const pageLabel =
        S.doc?.isReflow || typeof item.chapterIndex === "number"
          ? `Cap. ${(item.chapterIndex ?? item.page - 1) + 1}`
          : `Pág. ${item.page}`;
      meta.append(dot, el("span", "annot-card-page", pageLabel), el("span", "annot-card-kind", kindLabel));
      if (item.staleAnchor) {
        meta.appendChild(el("span", "annot-stale-badge", "Trecho alterado na edição"));
      }

      const actions = el("div", "annot-card-actions");
      const editBtn = el("button", "icon-mini-btn");
      editBtn.type = "button";
      editBtn.title = "Editar";
      editBtn.setAttribute("aria-label", "Editar anotação");
      editBtn.appendChild(
        createIconSvg(
          `<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>`
        )
      );
      editBtn.onclick = (e) => {
        e.stopPropagation();
        this.onJumpToAnnotation?.(item, { smooth: false });
        requestAnimationFrame(() => {
          requestAnimationFrame(() => this.openNotePopover(item.id));
        });
      };

      const delBtn = el("button", "icon-mini-btn");
      delBtn.type = "button";
      delBtn.title = "Remover anotação";
      delBtn.setAttribute("aria-label", "Remover anotação");
      delBtn.appendChild(
        createIconSvg(`<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>`)
      );
      delBtn.onclick = (e) => {
        e.stopPropagation();
        this.deleteAnnotation(item.id);
      };

      actions.append(editBtn, delBtn);
      head.append(meta, actions);
      li.appendChild(head);

      if (item.quote) {
        li.appendChild(el("blockquote", "annot-card-quote", item.quote));
      }
      const entries = getCommentEntries(item);
      if (entries.length) {
        for (const c of entries) {
          li.appendChild(el("p", "annot-card-comment", c.text));
        }
        const latest = entries[entries.length - 1];
        const stamp = formatCommentTime(latest.updatedAt || latest.createdAt);
        if (stamp) {
          li.appendChild(el("span", "annot-card-time", stamp));
        }
      } else if (!item.quote && item.type === "note") {
        li.appendChild(el("p", "annot-card-comment muted", "(Sem texto — clique para comentar)"));
      }

      li.onclick = () => {
        if (item.staleAnchor) {
          this.openNotePopover(item.id);
          return;
        }
        this.onJumpToAnnotation?.(item);
      };
      list.appendChild(li);
    }
  }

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
