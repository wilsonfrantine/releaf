/** Study Annotations & Comments controller (Copy, Pan, Highlight, Smooth Ink, Shapes, Recognition, Pins). */

import { pointsToSmoothSvgPath, recognizeShapeOnly, recognizeStroke, smoothPoints } from "./ink-recognizer.js";
import {
  ANNOT_SLOT_KEYS,
  S,
  getSlotColor,
  hexToRgba,
  resetAnnotPrefs,
  resolveAnnotStyle,
  saveAnnotPrefs,
} from "./state.js";
import { idbLoadAnnotations, idbSaveAnnotations } from "./storage.js";
import { $, clamp, debounce, downloadBytes, downloadText, el, fileStem, toast, uid } from "./utils.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const SHAPE_NAMES = {
  rect: "Retângulo",
  ellipse: "Círculo/Elipse",
  line: "Linha reta",
  arrow: "Seta",
  triangle: "Triângulo",
};

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function mergeLineRects(rects) {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged = [];
  for (const r of sorted) {
    const prev = merged.at(-1);
    if (
      prev &&
      Math.abs(prev.y - r.y) < 0.008 &&
      Math.abs(prev.h - r.h) < 0.01 &&
      r.x <= prev.x + prev.w + 0.008
    ) {
      const right = Math.max(prev.x + prev.w, r.x + r.w);
      prev.x = Math.min(prev.x, r.x);
      prev.w = right - prev.x;
      prev.h = Math.max(prev.h, r.h);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  fallbackCopy(text);
  return Promise.resolve();
}

function fallbackCopy(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand("copy");
  } catch {
    // Ignore clipboard fallback error.
  }
  area.remove();
}

function buildArrowHeadPoints(x1, y1, x2, y2, size = 24) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const p1x = x2 + Math.cos(angle + 2.62) * size;
  const p1y = y2 + Math.sin(angle + 2.62) * size;
  const p2x = x2 + Math.cos(angle - 2.62) * size;
  const p2y = y2 + Math.sin(angle - 2.62) * size;
  return `${p1x.toFixed(1)},${p1y.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
}

export class AnnotationsController {
  constructor({
    reader,
    reflowReader,
    onJumpToPage,
    onOpenInspectorAnnots,
    onOpenAnnotPrefs,
    onPrefsChanged,
    onAnnotationsChanged,
  }) {
    this.reader = reader;
    this.reflowReader = reflowReader;
    this.onJumpToPage = onJumpToPage;
    this.onOpenInspectorAnnots = onOpenInspectorAnnots;
    this.onOpenAnnotPrefs = onOpenAnnotPrefs;
    this.onPrefsChanged = onPrefsChanged;
    this.onAnnotationsChanged = onAnnotationsChanged;

    this.activePopoverId = null;
    this.pendingSelection = null;
    this.activeSelectionRange = null;
    this.handleDragState = null;
    this.drawingState = null;
    this.panState = null;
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
  }

  bindDock() {
    document.querySelectorAll("[data-annot-tool]").forEach((btn) => {
      btn.onclick = () => this.setTool(btn.dataset.annotTool);
    });

    document.querySelectorAll("[data-shape-kind]").forEach((btn) => {
      btn.onclick = () => this.setShapeKind(btn.dataset.shapeKind);
    });

    document.querySelectorAll("[data-annot-color]").forEach((btn) => {
      btn.onclick = () => this.setColor(btn.dataset.annotColor);
    });

    $("toggleSelPopoverBtn").onclick = () => {
      this.setSelectionPopoverEnabled(!S.annotPrefs.selectionPopover);
      toast(
        S.annotPrefs.selectionPopover
          ? "Menu rápido ao selecionar texto: ativado."
          : "Menu rápido ao selecionar texto: desativado."
      );
    };

    $("annotPrefsBtn").onclick = () => this.onOpenAnnotPrefs?.();
    $("annotUndoBtn").onclick = () => this.undoLast();
    $("annotOpenListBtn").onclick = () => this.onOpenInspectorAnnots?.();
    $("annotDockClose").onclick = () => this.setDockOpen(false);
    this.syncDockUI();
  }

  bindPreferences() {
    ANNOT_SLOT_KEYS.forEach((slotKey, idx) => {
      const picker = $(`annotColorPick${idx}`);
      if (!picker) return;
      picker.oninput = (e) => {
        S.annotPrefs.colors[idx] = e.target.value;
        saveAnnotPrefs(S.annotPrefs);
        this.syncSwatchColors();
        this.renderAllMounted();
        this.renderInspectorList();
      };
    });

    $("resetAnnotPrefsBtn").onclick = () => {
      resetAnnotPrefs();
      this.syncSwatchColors();
      this.syncPrefsUI();
      this.syncDockUI();
      this.renderAllMounted();
      this.renderInspectorList();
      toast("Preferências de anotação restauradas.");
    };

    $("annotAlphaInput").oninput = (e) => {
      S.annotPrefs.alpha = clamp(Number(e.target.value) / 100, 0.15, 0.65);
      saveAnnotPrefs(S.annotPrefs);
      this.syncPrefsUI();
      this.renderAllMounted();
    };

    $("inkWidthInput").oninput = (e) => {
      S.annotPrefs.inkWidth = clamp(Number(e.target.value) / 10000, 0.002, 0.008);
      saveAnnotPrefs(S.annotPrefs);
      this.syncPrefsUI();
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

    $("prefRecDigits").onchange = (e) => {
      S.annotPrefs.recognizeDigits = e.target.checked;
      saveAnnotPrefs(S.annotPrefs);
    };

    $("prefRecLetters").onchange = (e) => {
      S.annotPrefs.recognizeLetters = e.target.checked;
      saveAnnotPrefs(S.annotPrefs);
    };

    $("prefNavOverlay").onchange = (e) => {
      S.annotPrefs.readNavOverlay = e.target.value;
      saveAnnotPrefs(S.annotPrefs);
      this.onPrefsChanged?.();
    };

    $("prefMobileAutoFocus").onchange = (e) => {
      S.annotPrefs.mobileAutoFocus = e.target.checked;
      saveAnnotPrefs(S.annotPrefs);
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
    ANNOT_SLOT_KEYS.forEach((slotKey, idx) => {
      const hex = getSlotColor(slotKey);
      document
        .querySelectorAll(
          `[data-annot-color="${slotKey}"], [data-sel-color="${slotKey}"], [data-pop-color="${slotKey}"]`
        )
        .forEach((btn) => {
          btn.style.setProperty("--swatch", hex);
        });
      const picker = $(`annotColorPick${idx}`);
      if (picker) picker.value = hex;
    });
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
    if ($("prefRecDigits")) $("prefRecDigits").checked = p.recognizeDigits;
    if ($("prefRecLetters")) $("prefRecLetters").checked = p.recognizeLetters;
    if ($("prefNavOverlay")) $("prefNavOverlay").value = p.readNavOverlay;
    if ($("prefMobileAutoFocus")) $("prefMobileAutoFocus").checked = p.mobileAutoFocus;
    if ($("prefSeamlessPages")) $("prefSeamlessPages").checked = p.seamlessPages;
    if ($("prefTrimVertical")) {
      $("prefTrimVertical").value = String(p.trimVerticalPct);
      $("prefTrimVertical").disabled = !p.seamlessPages;
    }
    if ($("prefTrimVerticalVal")) {
      $("prefTrimVerticalVal").textContent = `${p.trimVerticalPct}%`;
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
    // Handle element-boundary start/end containers gracefully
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
      };
    }

    const startNode =
      range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
    const endNode =
      range.endContainer.nodeType === 3 ? range.endContainer.parentElement : range.endContainer;
    const startWrap = startNode?.closest?.(".reader-page-wrap");
    const endWrap = endNode?.closest?.(".reader-page-wrap");
    if (!startWrap || startWrap !== endWrap) return null;

    const pageNo = Number(startWrap.dataset.page);
    const inner = startWrap.querySelector(".reader-page-inner") || startWrap;
    const slotRect = inner.getBoundingClientRect();
    if (!slotRect.width || !slotRect.height) return null;

    const rawRects = [];
    for (const cr of range.getClientRects()) {
      if (cr.width < 2 || cr.height < 2) continue;
      const x = clamp((cr.left - slotRect.left) / slotRect.width, 0, 1);
      const y = clamp((cr.top - slotRect.top) / slotRect.height, 0, 1);
      const w = clamp(cr.width / slotRect.width, 0.005, 1 - x);
      const h = clamp(cr.height / slotRect.height, 0.006, 1 - y);
      rawRects.push({ x, y, w, h });
    }
    const rects = mergeLineRects(rawRects);
    if (!rects.length) return null;

    const rangeRect = range.getBoundingClientRect();
    return {
      isReflow: false,
      page: pageNo,
      rects,
      wrap: startWrap,
      containerEl: startWrap.querySelector(".textLayer"),
      quote: selText.replace(/\s+/g, " ").trim().slice(0, 600),
      fullText: selText.trim(),
      clientX: rangeRect.left + rangeRect.width / 2,
      clientY: rangeRect.top,
    };
  }

  bindSelectionPopover() {
    const pages = $("readerPages");
    const reflowArticle = $("reflowArticle");
    if (!pages) return;

    const handleSelectionCheck = () => {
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

      this.activeSelectionRange = range.cloneRange();
      this.pendingSelection = selData;
      this.renderSelectionHandles(selData.page, selData.rects, selData.isReflow);
      this.showSelectionPopover(selData.clientX, selData.clientY);
    };

    const bindHost = (host) => {
      if (!host) return;
      host.addEventListener("mouseup", () => setTimeout(handleSelectionCheck, 20));
      host.addEventListener("touchend", () => {
        if (!this.handleDragState) setTimeout(handleSelectionCheck, 120);
      });
      host.addEventListener("pointerdown", (e) => {
        const handle = e.target.closest(".sel-handle");
        if (!handle || !this.activeSelectionRange || !this.pendingSelection) return;
        e.preventDefault();
        e.stopPropagation();

        const container = this.pendingSelection.isReflow
          ? $("reflowContent")
          : this.reader.getSlot(this.pendingSelection.page)?.querySelector(".textLayer");
        if (!container) return;

        handle.setPointerCapture(e.pointerId);
        const isStart = handle.dataset.handle === "start";
        const r = this.activeSelectionRange;
        const anchor = {
          node: isStart ? r.endContainer : r.startContainer,
          offset: isStart ? r.endOffset : r.startOffset,
        };
        this.handleDragState = {
          pointerId: e.pointerId,
          handle,
          pageNo: this.pendingSelection.page,
          isReflow: Boolean(this.pendingSelection.isReflow),
          wrap: this.pendingSelection.wrap || $("reflowArticle"),
          textLayer: container,
          anchor,
        };
      });

      host.addEventListener("pointermove", (e) => {
        const st = this.handleDragState;
        if (!st || e.pointerId !== st.pointerId) return;
        e.preventDefault();
        const pt = this.resolveCaretInTextLayer(st.textLayer, e.clientX, e.clientY - 14);
        if (!pt) return;

        const nextRange = document.createRange();
        const cmp = this.compareDomPoints(pt.node, pt.offset, st.anchor.node, st.anchor.offset);
        if (cmp <= 0) {
          nextRange.setStart(pt.node, pt.offset);
          nextRange.setEnd(st.anchor.node, st.anchor.offset);
        } else {
          nextRange.setStart(st.anchor.node, st.anchor.offset);
          nextRange.setEnd(pt.node, pt.offset);
        }
        if (nextRange.toString().trim()) {
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(nextRange);
          }
          const updated = this.#buildSelectionFromRange(nextRange, nextRange.toString());
          if (updated) {
            this.activeSelectionRange = nextRange.cloneRange();
            this.pendingSelection = updated;
            this.renderSelectionHandles(updated.page, updated.rects, updated.isReflow);
            this.showSelectionPopover(updated.clientX, updated.clientY);
          }
        }
      });

      const endHandleDrag = (e) => {
        const st = this.handleDragState;
        if (!st || e.pointerId !== st.pointerId) return;
        try {
          st.handle.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore.
        }
        this.handleDragState = null;
      };
      host.addEventListener("pointerup", endHandleDrag);
      host.addEventListener("pointercancel", endHandleDrag);
    };

    bindHost(pages);
    bindHost(reflowArticle);

    document.addEventListener(
      "selectionchange",
      debounce(() => {
        if (this.handleDragState) return;
        if (S.mode !== "read" || S.annotTool !== "select" || !S.doc) return;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim()) {
          handleSelectionCheck();
        }
      }, 200)
    );

    const selPop = $("selectionPopover");
    if (selPop) {
      selPop.addEventListener("pointerdown", (e) => e.preventDefault());
      selPop.addEventListener("mousedown", (e) => e.preventDefault());
    }

    $("selCopyBtn").onclick = async (e) => {
      e.stopPropagation();
      const text = this.pendingSelection?.fullText || window.getSelection()?.toString() || "";
      if (!text.trim()) return;
      await copyToClipboard(text.trim());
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
  }

  createHighlightFromSelection(colorKey, openComment) {
    const selData = this.pendingSelection;
    if (!selData) return;

    const slot = ANNOT_SLOT_KEYS.includes(colorKey) ? colorKey : "yellow";
    const item = {
      id: uid(),
      page: selData.page,
      type: "highlight",
      color: slot,
      hex: getSlotColor(slot),
      alpha: S.annotPrefs.alpha,
      quote: selData.quote,
      comment: "",
      createdAt: Date.now(),
    };

    if (selData.isReflow) {
      item.chapterIndex = selData.chapterIndex;
      item.chapterTitle = selData.chapterTitle;
      item.startOffset = selData.startOffset;
      item.endOffset = selData.endOffset;
    } else {
      item.rects = selData.rects;
    }

    const clientX = selData.clientX;
    const clientY = selData.clientY;
    S.annotations.push(item);
    window.getSelection()?.removeAllRanges();
    this.hideSelectionPopover();
    this.persist();
    this.renderPage(item.page);

    if (openComment) {
      if (selData.isReflow) {
        const mark = $("reflowContent")?.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(item.id)}"]`);
        const mr = mark?.getBoundingClientRect();
        this.openNotePopover(item.id, mr ? mr.right : clientX, mr ? mr.top : clientY);
      } else {
        const first = item.rects[0];
        const wrapEl = this.reader.getSlot(item.page);
        const innerEl = wrapEl?.querySelector(".reader-page-inner") || wrapEl;
        if (innerEl && first) {
          const sr = innerEl.getBoundingClientRect();
          this.openNotePopover(item.id, sr.left + (first.x + first.w) * sr.width, sr.top + first.y * sr.height);
        } else {
          this.openNotePopover(item.id);
        }
      }
    }
  }

  bindNotePopover() {
    $("annotPopoverClose").onclick = () => this.closeNotePopover();
    $("annotSaveBtn").onclick = () => this.saveActivePopover();
    $("annotDeleteBtn").onclick = () => {
      if (!this.activePopoverId) return;
      this.deleteAnnotation(this.activePopoverId);
      this.closeNotePopover();
    };

    $("annotRevertRawBtn").onclick = () => {
      const item = this.findById(this.activePopoverId);
      if (!item?.rawPoints) return;
      item.type = "ink";
      item.points = item.rawPoints;
      item.smoothed = S.annotPrefs.inkSmooth;
      item.strokeWidth = item.strokeWidth || S.annotPrefs.inkWidth;
      item.autoRecognized = false;
      delete item.rawPoints;
      delete item.shape;
      delete item.text;
      this.closeNotePopover();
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
        const item = this.findById(this.activePopoverId);
        if (!item) return;
        item.color = btn.dataset.popColor;
        item.hex = getSlotColor(item.color);
        this.syncPopoverColors(item.color);
        this.persist();
        this.renderPage(item.page);
      };
    });
  }

  bindInspector() {
    document.querySelectorAll("[data-annot-filter]").forEach((btn) => {
      btn.onclick = () => {
        S.annotFilter = btn.dataset.annotFilter;
        document.querySelectorAll("[data-annot-filter]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.annotFilter === S.annotFilter);
        });
        this.renderInspectorList();
      };
    });

    $("exportAnnotatedPdfBtn").onclick = () => this.exportAnnotatedPdf();
    $("exportMarkdownBtn").onclick = () => this.exportMarkdown();
    $("clearAllAnnotsBtn").onclick = () => {
      if (!S.annotations.length) return;
      S.annotations = [];
      this.closeNotePopover();
      this.persist();
      this.renderAllMounted();
      toast("Anotações deste documento removidas.");
    };
  }

  bindStageDrawing() {
    const pages = $("readerPages");
    const scroll = $("readerScroll");
    if (!pages || !scroll) return;

    pages.addEventListener("pointerdown", (e) => {
      if (S.mode !== "read" || S.annotTool === "select") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest(".annot-pin, .annot-popover, .selection-popover")) return;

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
          lastX: e.clientX,
          lastY: e.clientY,
        };
        return;
      }

      e.preventDefault();
      const pageNo = Number(wrap.dataset.page);
      const rect = inner.getBoundingClientRect();
      const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      const hex = getSlotColor(S.annotColor);

      if (S.annotTool === "note") {
        const item = {
          id: uid(),
          page: pageNo,
          type: "note",
          color: S.annotColor,
          hex,
          x,
          y,
          comment: "",
          createdAt: Date.now(),
        };
        S.annotations.push(item);
        this.persist();
        this.renderPage(pageNo);
        this.openNotePopover(item.id, e.clientX, e.clientY);
        return;
      }

      drawLayer.setPointerCapture(e.pointerId);
      const svg = inner.querySelector(".annot-svg");
      let previewNode = null;
      const fill = hexToRgba(hex, S.annotPrefs.alpha);
      const strokeW = S.annotPrefs.inkWidth * 1000;

      if (S.annotTool === "highlight" && svg) {
        previewNode = svgEl("rect", {
          x: x * 1000,
          y: y * 1000,
          width: 1,
          height: 1,
          fill,
          rx: 6,
        });
        svg.appendChild(previewNode);
      } else if (S.annotTool === "ink" && svg) {
        previewNode = svgEl("path", {
          d: `M ${(x * 1000).toFixed(1)} ${(y * 1000).toFixed(1)}`,
          fill: "none",
          stroke: hex,
          "stroke-width": strokeW.toFixed(1),
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-opacity": "0.88",
        });
        svg.appendChild(previewNode);
      } else if (S.annotTool === "shape" && svg) {
        previewNode = this.createShapePreviewNode(S.shapeKind, x, y, hex, strokeW);
        if (previewNode) svg.appendChild(previewNode);
      }

      this.drawingState = {
        pointerId: e.pointerId,
        tool: S.annotTool,
        shapeKind: S.shapeKind,
        pageNo,
        slot: inner,
        drawLayer,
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
      if (!st || e.pointerId !== st.pointerId) return;

      const rect = st.slot.getBoundingClientRect();
      const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((e.clientY - rect.top) / rect.height, 0, 1);

      if (st.tool === "highlight" && st.previewNode) {
        const rx = Math.min(st.startX, x) * 1000;
        const ry = Math.min(st.startY, y) * 1000;
        const rw = Math.max(4, Math.abs(x - st.startX) * 1000);
        const rh = Math.max(4, Math.abs(y - st.startY) * 1000);
        st.previewNode.setAttribute("x", rx.toFixed(1));
        st.previewNode.setAttribute("y", ry.toFixed(1));
        st.previewNode.setAttribute("width", rw.toFixed(1));
        st.previewNode.setAttribute("height", rh.toFixed(1));
      } else if (st.tool === "ink" && st.previewNode) {
        const movedFromLast = Math.hypot(x - st.lastMovePt.x, y - st.lastMovePt.y);
        const last = st.points.at(-1);

        if (st.snappedShape && movedFromLast > 0.018) {
          // User kept dragging after snap -> revert preview back to freehand ink
          st.snappedShape = null;
          const strokeW = (S.annotPrefs.inkWidth * 1000).toFixed(1);
          const inkPreview = svgEl("path", {
            d: pointsToSmoothSvgPath(st.points, S.annotPrefs.inkSmooth),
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

        if (Math.hypot(x - last.x, y - last.y) >= 0.0025) {
          st.points.push({ x, y });
          if (!st.snappedShape && st.previewNode.tagName.toLowerCase() === "path") {
            const d = pointsToSmoothSvgPath(st.points, S.annotPrefs.inkSmooth);
            st.previewNode.setAttribute("d", d);
          }
        }

        if (movedFromLast > 0.006) {
          st.lastMovePt = { x, y };
          clearTimeout(st.holdTimer);
          if (S.annotPrefs.holdToSnap && st.points.length >= 6) {
            st.holdTimer = setTimeout(() => {
              if (this.drawingState !== st) return;
              const shape = recognizeShapeOnly(st.points);
              if (!shape) return;
              const strokeW = (S.annotPrefs.inkWidth * 1000).toFixed(1);
              const snappedNode = this.createRecognizedShapeNode(shape, st.hex, strokeW);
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
        this.updateShapePreviewNode(st.previewNode, st.shapeKind, st.startX, st.startY, x, y);
      }
    });

    const finishPointer = (e) => {
      if (this.panState && e.pointerId === this.panState.pointerId) {
        try {
          this.panState.drawLayer.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore.
        }
        pages.classList.remove("is-panning");
        this.panState = null;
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

      const rect = st.slot.getBoundingClientRect();
      const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((e.clientY - rect.top) / rect.height, 0, 1);

      if (st.tool === "highlight") {
        const rx = Math.min(st.startX, x);
        const ry = Math.min(st.startY, y);
        const rw = Math.abs(x - st.startX);
        const rh = Math.abs(y - st.startY);
        if (rw >= 0.012 && rh >= 0.008) {
          S.annotations.push({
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
          });
          this.persist();
          this.renderPage(st.pageNo);
        }
      } else if (st.tool === "shape") {
        const shapeItem = this.buildManualShape(st.shapeKind, st.startX, st.startY, x, y, st.pageNo, st.hex);
        if (shapeItem) {
          S.annotations.push(shapeItem);
          this.persist();
          this.renderPage(st.pageNo);
        }
      } else if (st.tool === "ink") {
        if (st.points.length < 2) return;
        const smoothedPts = S.annotPrefs.inkSmooth
          ? smoothPoints(st.points, S.annotPrefs.smoothLevel)
          : st.points;
        const recognized = st.snappedShape || recognizeStroke(st.points, S.annotPrefs);

        if (recognized?.kind === "shape") {
          S.annotations.push({
            id: uid(),
            page: st.pageNo,
            type: "shape",
            shape: recognized.shape,
            color: S.annotColor,
            hex: st.hex,
            strokeWidth: S.annotPrefs.inkWidth,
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
            comment: "",
            createdAt: Date.now(),
          });
          this.persist();
          this.renderPage(st.pageNo);
        } else if (recognized?.kind === "glyph") {
          S.annotations.push({
            id: uid(),
            page: st.pageNo,
            type: "glyph",
            text: recognized.text,
            color: S.annotColor,
            hex: st.hex,
            x: recognized.x,
            y: recognized.y,
            w: recognized.w,
            h: recognized.h,
            rawPoints: smoothedPts,
            autoRecognized: true,
            comment: "",
            createdAt: Date.now(),
          });
          this.persist();
          this.renderPage(st.pageNo);
        } else {
          S.annotations.push({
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
          });
          this.persist();
          this.renderPage(st.pageNo);
        }
      }
    };

    pages.addEventListener("pointerup", finishPointer);
    pages.addEventListener("pointercancel", finishPointer);
  }

  createRecognizedShapeNode(shape, hex, strokeW) {
    const common = {
      fill: "none",
      stroke: hex,
      "stroke-width": strokeW,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    if (shape.shape === "rect") {
      return svgEl("rect", {
        ...common,
        x: (shape.x * 1000).toFixed(1),
        y: (shape.y * 1000).toFixed(1),
        width: Math.max(4, shape.w * 1000).toFixed(1),
        height: Math.max(4, shape.h * 1000).toFixed(1),
        rx: 6,
      });
    }
    if (shape.shape === "ellipse") {
      return svgEl("ellipse", {
        ...common,
        cx: ((shape.x + shape.w / 2) * 1000).toFixed(1),
        cy: ((shape.y + shape.h / 2) * 1000).toFixed(1),
        rx: Math.max(3, (shape.w / 2) * 1000).toFixed(1),
        ry: Math.max(3, (shape.h / 2) * 1000).toFixed(1),
      });
    }
    if (shape.shape === "triangle" && shape.points?.length === 3) {
      return svgEl("polygon", {
        ...common,
        points: shape.points.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(" "),
      });
    }
    if (shape.shape === "line") {
      return svgEl("line", {
        ...common,
        x1: (shape.x1 * 1000).toFixed(1),
        y1: (shape.y1 * 1000).toFixed(1),
        x2: (shape.x2 * 1000).toFixed(1),
        y2: (shape.y2 * 1000).toFixed(1),
      });
    }
    if (shape.shape === "arrow") {
      const g = svgEl("g", common);
      g.append(
        svgEl("line", {
          x1: (shape.x1 * 1000).toFixed(1),
          y1: (shape.y1 * 1000).toFixed(1),
          x2: (shape.x2 * 1000).toFixed(1),
          y2: (shape.y2 * 1000).toFixed(1),
        }),
        svgEl("polyline", {
          points: buildArrowHeadPoints(shape.x1 * 1000, shape.y1 * 1000, shape.x2 * 1000, shape.y2 * 1000),
        })
      );
      return g;
    }
    return null;
  }

  createShapePreviewNode(kind, x, y, hex, strokeW) {
    const common = {
      fill: "none",
      stroke: hex,
      "stroke-width": strokeW.toFixed(1),
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    if (kind === "ellipse") {
      return svgEl("ellipse", { ...common, cx: x * 1000, cy: y * 1000, rx: 1, ry: 1 });
    }
    if (kind === "line") {
      return svgEl("line", { ...common, x1: x * 1000, y1: y * 1000, x2: x * 1000, y2: y * 1000 });
    }
    if (kind === "arrow") {
      const g = svgEl("g", common);
      g.append(
        svgEl("line", { x1: x * 1000, y1: y * 1000, x2: x * 1000, y2: y * 1000 }),
        svgEl("polyline", { points: "" })
      );
      return g;
    }
    return svgEl("rect", { ...common, x: x * 1000, y: y * 1000, width: 1, height: 1, rx: 6 });
  }

  updateShapePreviewNode(node, kind, sx, sy, ex, ey) {
    if (kind === "ellipse") {
      node.setAttribute("cx", (((sx + ex) / 2) * 1000).toFixed(1));
      node.setAttribute("cy", (((sy + ey) / 2) * 1000).toFixed(1));
      node.setAttribute("rx", Math.max(2, (Math.abs(ex - sx) / 2) * 1000).toFixed(1));
      node.setAttribute("ry", Math.max(2, (Math.abs(ey - sy) / 2) * 1000).toFixed(1));
    } else if (kind === "line") {
      node.setAttribute("x2", (ex * 1000).toFixed(1));
      node.setAttribute("y2", (ey * 1000).toFixed(1));
    } else if (kind === "arrow") {
      const line = node.firstElementChild;
      const head = node.lastElementChild;
      line?.setAttribute("x2", (ex * 1000).toFixed(1));
      line?.setAttribute("y2", (ey * 1000).toFixed(1));
      head?.setAttribute("points", buildArrowHeadPoints(sx * 1000, sy * 1000, ex * 1000, ey * 1000));
    } else {
      node.setAttribute("x", (Math.min(sx, ex) * 1000).toFixed(1));
      node.setAttribute("y", (Math.min(sy, ey) * 1000).toFixed(1));
      node.setAttribute("width", Math.max(4, Math.abs(ex - sx) * 1000).toFixed(1));
      node.setAttribute("height", Math.max(4, Math.abs(ey - sy) * 1000).toFixed(1));
    }
  }

  buildManualShape(kind, sx, sy, ex, ey, pageNo, hex) {
    const dx = Math.abs(ex - sx);
    const dy = Math.abs(ey - sy);
    if (Math.hypot(dx, dy) < 0.015) return null;

    const base = {
      id: uid(),
      page: pageNo,
      type: "shape",
      shape: kind,
      color: S.annotColor,
      hex,
      strokeWidth: S.annotPrefs.inkWidth,
      x: Math.min(sx, ex),
      y: Math.min(sy, ey),
      w: dx,
      h: dy,
      comment: "",
      createdAt: Date.now(),
    };
    if (kind === "line" || kind === "arrow") {
      base.x1 = sx;
      base.y1 = sy;
      base.x2 = ex;
      base.y2 = ey;
    }
    return base;
  }

  async loadForDoc(doc) {
    this.closeNotePopover();
    this.hideSelectionPopover();
    S.annotations = doc ? await idbLoadAnnotations(doc) : [];
    this.renderAllMounted();
    this.renderInspectorList();
    this.syncCounters();
  }

  persist() {
    if (S.doc) {
      idbSaveAnnotations(S.doc, S.annotations);
    }
    this.renderInspectorList();
    this.syncCounters();
    this.onAnnotationsChanged?.();
  }

  findById(id) {
    return S.annotations.find((a) => a.id === id) || null;
  }

  setDockOpen(open) {
    S.annotBarOpen = open;
    if (!open && S.annotTool !== "select") {
      this.setTool("select");
    }
    this.syncDockUI();
  }

  setTool(tool) {
    if (tool === "pan" && window.matchMedia("(max-width: 768px), (pointer: coarse)").matches) {
      tool = "select";
    }
    S.annotTool = tool;
    if (tool !== "select") {
      this.hideSelectionPopover();
      window.getSelection()?.removeAllRanges();
    }
    this.syncDockUI();
  }

  setShapeKind(kind) {
    S.shapeKind = kind;
    this.syncDockUI();
  }

  setColor(color) {
    if (!ANNOT_SLOT_KEYS.includes(color)) return;
    S.annotColor = color;
    this.syncDockUI();
  }

  syncDockUI() {
    const dock = $("annotDock");
    if (dock) dock.hidden = !S.annotBarOpen || S.mode !== "read" || !S.doc;

    const isReflow = Boolean(S.doc?.isReflow);
    if (isReflow && S.annotTool !== "select") {
      S.annotTool = "select";
    }

    document.querySelectorAll("[data-annot-tool]").forEach((btn) => {
      const tool = btn.dataset.annotTool;
      if (isReflow && tool !== "select") {
        btn.hidden = true;
      } else {
        btn.hidden = false;
      }
      const active = tool === S.annotTool;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    const shapeBar = $("shapeKindBar");
    if (shapeBar) shapeBar.hidden = isReflow || S.annotTool !== "shape";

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

    const selToggle = $("toggleSelPopoverBtn");
    if (selToggle) {
      const on = S.annotPrefs.selectionPopover;
      selToggle.classList.toggle("is-active", on);
      selToggle.classList.toggle("is-off", !on);
      selToggle.setAttribute("aria-pressed", String(on));
      selToggle.title = on
        ? "Menu ao selecionar texto: Ligado (clique para ocultar)"
        : "Menu ao selecionar texto: Desligado (clique para ativar)";
    }

    const pages = $("readerPages");
    if (pages) {
      pages.dataset.annotTool = S.annotTool;
    }
    document.querySelectorAll(".annot-draw-layer").forEach((layer) => {
      layer.classList.toggle("is-active", S.annotTool !== "select");
    });

    $("readAnnotBtn")?.classList.toggle("is-active", S.annotBarOpen);
    $("focusAnnotBtn")?.classList.toggle("is-active", S.annotBarOpen);
    $("mobileAnnotBtn")?.classList.toggle("is-active", S.annotBarOpen);
  }

  undoLast() {
    if (!S.annotations.length) return;
    const last = S.annotations[S.annotations.length - 1];
    if (last.autoRecognized && last.rawPoints) {
      last.type = "ink";
      last.points = last.rawPoints;
      last.smoothed = S.annotPrefs.inkSmooth;
      last.strokeWidth = last.strokeWidth || S.annotPrefs.inkWidth;
      last.autoRecognized = false;
      delete last.rawPoints;
      delete last.shape;
      delete last.text;
      this.persist();
      this.renderPage(last.page);
      toast("Traço original restaurado.");
      return;
    }

    const removed = S.annotations.pop();
    if (this.activePopoverId === removed.id) {
      this.closeNotePopover();
    }
    this.persist();
    this.renderPage(removed.page);
    toast("Última anotação desfeita.");
  }

  deleteAnnotation(id) {
    const idx = S.annotations.findIndex((a) => a.id === id);
    if (idx === -1) return;
    const [removed] = S.annotations.splice(idx, 1);
    this.persist();
    this.renderPage(removed.page);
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
    const svg = slot.querySelector(".annot-svg");
    const pinsLayer = slot.querySelector(".annot-pins-layer");
    const drawLayer = slot.querySelector(".annot-draw-layer");
    const marginLayer = slot.querySelector(".margin-comments");
    if (drawLayer) {
      drawLayer.classList.toggle("is-active", S.annotTool !== "select");
    }
    if (!svg || !pinsLayer) return;

    svg.replaceChildren();
    pinsLayer.replaceChildren();
    if (marginLayer) marginLayer.replaceChildren();

    const items = S.annotations.filter((a) => a.page === pageNo);
    const hasAnyComments = S.annotations.some((a) => a.type === "note" || !!a.comment);
    $("readerPages")?.classList.toggle("has-margin-comments", hasAnyComments);
    let pinIndex = 0;
    const marginItems = [];

    for (const item of items) {
      const style = resolveAnnotStyle(item);

      if (item.type === "highlight") {
        for (const r of item.rects || []) {
          const rect = svgEl("rect", {
            x: (r.x * 1000).toFixed(1),
            y: (r.y * 1000).toFixed(1),
            width: Math.max(4, r.w * 1000).toFixed(1),
            height: Math.max(4, r.h * 1000).toFixed(1),
            fill: style.fill,
            rx: 5,
            class: "annot-rect",
          });
          rect.onclick = (e) => {
            e.stopPropagation();
            this.openNotePopover(item.id, e.clientX, e.clientY);
          };
          svg.appendChild(rect);
        }
        if (item.comment && item.rects?.[0]) {
          const first = item.rects[0];
          pinIndex++;
          const badge = el("button", "annot-pin is-comment-tag", "💬");
          badge.type = "button";
          badge.style.left = `${clamp((first.x + first.w) * 100, 3, 96)}%`;
          badge.style.top = `${clamp(first.y * 100, 3, 96)}%`;
          badge.style.setProperty("--annot-color", style.stroke);
          badge.title = item.comment;
          badge.onclick = (e) => {
            e.stopPropagation();
            this.openNotePopover(item.id, e.clientX, e.clientY);
          };
          pinsLayer.appendChild(badge);
        }
      } else if (item.type === "ink") {
        const pts = item.points || [];
        if (pts.length >= 2) {
          const path = svgEl("path", {
            d: pointsToSmoothSvgPath(pts, item.smoothed !== false),
            fill: "none",
            stroke: style.stroke,
            "stroke-width": ((item.strokeWidth || 0.004) * 1000).toFixed(1),
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-opacity": "0.88",
            class: "annot-ink",
          });
          path.onclick = (e) => {
            e.stopPropagation();
            this.openNotePopover(item.id, e.clientX, e.clientY);
          };
          svg.appendChild(path);
        }
      } else if (item.type === "shape") {
        const sw = ((item.strokeWidth || 0.004) * 1000).toFixed(1);
        const shapeAttrs = {
          fill: "transparent",
          stroke: style.stroke,
          "stroke-width": sw,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          class: "annot-shape",
        };
        let node = null;
        if (item.shape === "rect") {
          node = svgEl("rect", {
            ...shapeAttrs,
            x: (item.x * 1000).toFixed(1),
            y: (item.y * 1000).toFixed(1),
            width: Math.max(4, item.w * 1000).toFixed(1),
            height: Math.max(4, item.h * 1000).toFixed(1),
            rx: 6,
          });
        } else if (item.shape === "ellipse") {
          node = svgEl("ellipse", {
            ...shapeAttrs,
            cx: ((item.x + item.w / 2) * 1000).toFixed(1),
            cy: ((item.y + item.h / 2) * 1000).toFixed(1),
            rx: Math.max(3, (item.w / 2) * 1000).toFixed(1),
            ry: Math.max(3, (item.h / 2) * 1000).toFixed(1),
          });
        } else if (item.shape === "triangle" && item.points?.length === 3) {
          node = svgEl("polygon", {
            ...shapeAttrs,
            points: item.points.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(" "),
          });
        } else if (item.shape === "line") {
          node = svgEl("line", {
            ...shapeAttrs,
            x1: (item.x1 * 1000).toFixed(1),
            y1: (item.y1 * 1000).toFixed(1),
            x2: (item.x2 * 1000).toFixed(1),
            y2: (item.y2 * 1000).toFixed(1),
          });
        } else if (item.shape === "arrow") {
          node = svgEl("g", shapeAttrs);
          node.append(
            svgEl("line", {
              x1: (item.x1 * 1000).toFixed(1),
              y1: (item.y1 * 1000).toFixed(1),
              x2: (item.x2 * 1000).toFixed(1),
              y2: (item.y2 * 1000).toFixed(1),
            }),
            svgEl("polyline", {
              points: buildArrowHeadPoints(item.x1 * 1000, item.y1 * 1000, item.x2 * 1000, item.y2 * 1000),
            })
          );
        }
        if (node) {
          node.onclick = (e) => {
            e.stopPropagation();
            this.openNotePopover(item.id, e.clientX, e.clientY);
          };
          svg.appendChild(node);
        }
      } else if (item.type === "glyph") {
        const fontSize = clamp((item.h || 0.04) * 1000 * 0.95, 22, 96);
        const textNode = svgEl("text", {
          x: (item.x * 1000).toFixed(1),
          y: ((item.y + (item.h || 0.03) * 0.85) * 1000).toFixed(1),
          fill: style.stroke,
          "font-size": fontSize.toFixed(1),
          "font-family": "Inter, sans-serif",
          "font-weight": "700",
          class: "annot-glyph",
        });
        textNode.textContent = item.text || "";
        textNode.onclick = (e) => {
          e.stopPropagation();
          this.openNotePopover(item.id, e.clientX, e.clientY);
        };
        svg.appendChild(textNode);
      } else if (item.type === "note") {
        pinIndex++;
        const pin = el("button", "annot-pin", String(pinIndex));
        pin.type = "button";
        pin.style.left = `${clamp(item.x * 100, 3, 97)}%`;
        pin.style.top = `${clamp(item.y * 100, 3, 97)}%`;
        pin.style.setProperty("--annot-color", style.stroke);
        pin.title = item.comment || "Nota na página";
        pin.onclick = (e) => {
          e.stopPropagation();
          this.openNotePopover(item.id, e.clientX, e.clientY);
        };
        pinsLayer.appendChild(pin);
      }

      if (item.type === "note" || item.comment) {
        const anchorY = item.y ?? item.rects?.[0]?.y ?? item.points?.[0]?.y ?? 0.1;
        marginItems.push({ item, style, anchorY, pinLabel: item.type === "note" ? String(pinIndex) : "💬" });
      }
    }

    if (marginLayer && marginItems.length) {
      marginItems.sort((a, b) => a.anchorY - b.anchorY);
      let prevTop = -12;
      for (const entry of marginItems) {
        const topPct = Math.max(prevTop + 13, clamp(entry.anchorY * 100, 1, 86));
        prevTop = topPct;

        const card = el("button", "margin-comment-card");
        card.type = "button";
        card.style.top = `${topPct.toFixed(1)}%`;
        card.style.setProperty("--annot-color", entry.style.stroke);

        const head = el("div", "margin-comment-head");
        head.append(
          el("span", "margin-comment-badge", entry.pinLabel),
          el("span", "margin-comment-page", `Pág. ${pageNo}`)
        );
        card.appendChild(head);

        if (entry.item.quote) {
          card.appendChild(el("div", "margin-comment-quote", entry.item.quote));
        }
        card.appendChild(
          el(
            "div",
            entry.item.comment ? "margin-comment-body" : "margin-comment-body muted",
            entry.item.comment || "Clique para escrever…"
          )
        );
        card.onclick = (e) => {
          e.stopPropagation();
          this.openNotePopover(entry.item.id, e.clientX, e.clientY);
        };
        marginLayer.appendChild(card);
      }
    }
  }

  compareDomPoints(nodeA, offsetA, nodeB, offsetB) {
    if (nodeA === nodeB) return offsetA - offsetB;
    const rA = document.createRange();
    rA.setStart(nodeA, offsetA);
    rA.collapse(true);
    const rB = document.createRange();
    rB.setStart(nodeB, offsetB);
    rB.collapse(true);
    return rA.compareBoundaryPoints(Range.START_TO_START, rB);
  }

  resolveCaretInTextLayer(textLayer, clientX, clientY) {
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(clientX, clientY);
      if (pos && textLayer.contains(pos.offsetNode)) {
        return { node: pos.offsetNode, offset: pos.offset };
      }
    } else if (document.caretRangeFromPoint) {
      const cr = document.caretRangeFromPoint(clientX, clientY);
      if (cr && textLayer.contains(cr.startContainer)) {
        return { node: cr.startContainer, offset: cr.startOffset };
      }
    }

    // Fallback: closest text span/node in container by bounding box
    if (!textLayer.classList.contains("textLayer")) {
      const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
      let bestNode = null;
      let bestDist = Infinity;
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
        const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
        const d = Math.hypot(dx, dy * 1.8);
        if (d < bestDist) {
          bestDist = d;
          bestNode = node;
        }
      }
      if (!bestNode) return null;
      const r = (() => {
        const range = document.createRange();
        range.selectNodeContents(bestNode);
        return range.getBoundingClientRect();
      })();
      const frac = clamp((clientX - r.left) / Math.max(1, r.width), 0, 1);
      return { node: bestNode, offset: Math.round(frac * bestNode.nodeValue.length) };
    }

    // Fallback: closest span in textLayer by bounding box
    let bestSpan = null;
    let bestDist = Infinity;
    for (const span of textLayer.querySelectorAll("span")) {
      if (!span.firstChild || span.firstChild.nodeType !== 3) continue;
      const r = span.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
      const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
      const d = Math.hypot(dx, dy * 1.8);
      if (d < bestDist) {
        bestDist = d;
        bestSpan = span;
      }
    }
    if (!bestSpan?.firstChild) return null;
    const textNode = bestSpan.firstChild;
    const len = textNode.textContent.length;
    const sr = bestSpan.getBoundingClientRect();
    const frac = clamp((clientX - sr.left) / Math.max(1, sr.width), 0, 1);
    return { node: textNode, offset: Math.round(frac * len) };
  }

  applyUpdatedSelectionRange(range, pageNo, wrap) {
    const inner = wrap.querySelector(".reader-page-inner") || wrap;
    const slotRect = inner.getBoundingClientRect();
    if (!slotRect.width || !slotRect.height) return;

    const rawRects = [];
    for (const cr of range.getClientRects()) {
      if (cr.width < 2 || cr.height < 2) continue;
      const x = clamp((cr.left - slotRect.left) / slotRect.width, 0, 1);
      const y = clamp((cr.top - slotRect.top) / slotRect.height, 0, 1);
      const w = clamp(cr.width / slotRect.width, 0.005, 1 - x);
      const h = clamp(cr.height / slotRect.height, 0.006, 1 - y);
      rawRects.push({ x, y, w, h });
    }
    const rects = mergeLineRects(rawRects);
    if (!rects.length) return;

    const text = range.toString().replace(/\s+/g, " ").trim();
    const rangeRect = range.getBoundingClientRect();
    this.activeSelectionRange = range.cloneRange();
    this.pendingSelection = {
      page: pageNo,
      rects,
      quote: text.slice(0, 600),
      fullText: range.toString().trim(),
      clientX: rangeRect.left + rangeRect.width / 2,
      clientY: rangeRect.top,
    };
    this.renderSelectionHandles(pageNo, rects);
    this.showSelectionPopover(this.pendingSelection.clientX, this.pendingSelection.clientY);
  }

  renderSelectionHandles(pageNo, rects, isReflow = false) {
    this.clearSelectionHandles();
    if (!window.matchMedia("(max-width: 768px), (pointer: coarse)").matches) return;
    if (!rects?.length) return;

    let pinsLayer = null;
    let svg = null;
    if (isReflow) {
      pinsLayer = $("reflowPinsLayer");
    } else {
      const wrap = this.reader.getSlot(pageNo);
      pinsLayer = wrap?.querySelector(".annot-pins-layer");
      svg = wrap?.querySelector(".annot-svg");
    }
    if (!pinsLayer) return;

    if (svg) {
      for (const r of rects) {
        svg.appendChild(
          svgEl("rect", {
            x: (r.x * 1000).toFixed(1),
            y: (r.y * 1000).toFixed(1),
            width: Math.max(4, r.w * 1000).toFixed(1),
            height: Math.max(4, r.h * 1000).toFixed(1),
            class: "sel-live-rect",
            rx: 4,
          })
        );
      }
    }

    const first = rects[0];
    const last = rects[rects.length - 1];

    const startHandle = el("div", "sel-handle is-start");
    startHandle.dataset.handle = "start";
    startHandle.style.left = `${clamp(first.x * 100, 1, 99)}%`;
    startHandle.style.top = `${clamp(first.y * 100, 1, 96)}%`;
    startHandle.style.setProperty("--line-h", `${clamp(first.h * 100, 1.5, 12)}%`);
    startHandle.append(el("span", "sel-needle"), el("span", "sel-drop"));

    const endHandle = el("div", "sel-handle is-end");
    endHandle.dataset.handle = "end";
    endHandle.style.left = `${clamp((last.x + last.w) * 100, 1, 99)}%`;
    endHandle.style.top = `${clamp(last.y * 100, 1, 96)}%`;
    endHandle.style.setProperty("--line-h", `${clamp(last.h * 100, 1.5, 12)}%`);
    endHandle.append(el("span", "sel-needle"), el("span", "sel-drop"));

    pinsLayer.append(startHandle, endHandle);
  }

  clearSelectionHandles() {
    document.querySelectorAll(".sel-handle, .sel-live-rect").forEach((n) => n.remove());
  }

  showSelectionPopover(clientX, clientY) {
    const pop = $("selectionPopover");
    const stage = $("stage");
    if (!pop || !stage) return;
    pop.hidden = false;

    const isMobile = window.matchMedia("(max-width: 768px)").matches;
    pop.classList.toggle("is-mobile-pos", isMobile);
    if (isMobile) {
      pop.style.left = "";
      pop.style.top = "";
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const popW = pop.offsetWidth || 270;
    const popH = pop.offsetHeight || 40;
    const left = clamp(clientX - stageRect.left - popW / 2, 10, stageRect.width - popW - 10);
    const top = clamp(clientY - stageRect.top - popH - 12, 10, stageRect.height - popH - 10);

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  hideSelectionPopover() {
    const pop = $("selectionPopover");
    if (pop) pop.hidden = true;
    this.pendingSelection = null;
    this.activeSelectionRange = null;
    this.clearSelectionHandles();
  }

  openNotePopover(id, clientX = null, clientY = null) {
    const item = this.findById(id);
    const pop = $("annotPopover");
    const stage = $("stage");
    if (!item || !pop || !stage) return;

    this.activePopoverId = id;
    $("annotPopoverPage").textContent =
      S.doc?.isReflow || typeof item.chapterIndex === "number"
        ? `Capítulo ${(item.chapterIndex ?? item.page - 1) + 1}`
        : `Página ${item.page}`;
    $("annotNoteInput").value = item.comment || "";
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

    pop.hidden = false;
    const stageRect = stage.getBoundingClientRect();
    const popW = pop.offsetWidth || 300;
    const popH = pop.offsetHeight || 240;

    const targetX = clientX != null ? clientX - stageRect.left : stageRect.width / 2;
    const targetY = clientY != null ? clientY - stageRect.top + 14 : stageRect.height * 0.25;

    const left = clamp(targetX - popW / 2, 10, Math.max(10, stageRect.width - popW - 10));
    const top = clamp(targetY, 12, Math.max(12, stageRect.height - popH - 18));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;

    requestAnimationFrame(() => $("annotNoteInput").focus());
  }

  syncPopoverColors(activeColor) {
    document.querySelectorAll("[data-pop-color]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.popColor === activeColor);
    });
  }

  saveActivePopover() {
    const item = this.findById(this.activePopoverId);
    if (!item) {
      this.closeNotePopover();
      return;
    }
    item.comment = $("annotNoteInput").value.trim();
    if (item.type === "glyph" && $("annotGlyphInput")) {
      const nextText = $("annotGlyphInput").value.trim();
      if (nextText) item.text = nextText;
    }
    this.closeNotePopover();
    this.persist();
    this.renderPage(item.page);
  }

  closeNotePopover() {
    const pop = $("annotPopover");
    if (pop) pop.hidden = true;
    this.activePopoverId = null;
  }

  syncCounters() {
    const count = S.annotations.length;
    if ($("annotCountBadge")) $("annotCountBadge").textContent = String(count);
    if ($("focusAnnotCount")) {
      $("focusAnnotCount").textContent = String(count);
      $("focusAnnotCount").hidden = count === 0;
    }
    if ($("annotDockCount")) $("annotDockCount").textContent = String(count);
    if ($("annotUndoBtn")) $("annotUndoBtn").disabled = count === 0;
    if ($("exportAnnotatedPdfBtn")) $("exportAnnotatedPdfBtn").disabled = !S.doc || S.doc.isReflow || count === 0;
    if ($("exportMarkdownBtn")) $("exportMarkdownBtn").disabled = !S.doc || count === 0;
    if ($("clearAllAnnotsBtn")) $("clearAllAnnotsBtn").disabled = count === 0;
  }

  renderInspectorList() {
    const list = $("annotList");
    if (!list) return;
    list.replaceChildren();

    const filtered = S.annotations
      .filter((item) => {
        if (S.annotFilter === "all") return true;
        if (S.annotFilter === "page") return item.page === S.readPage;
        return item.type === S.annotFilter;
      })
      .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);

    if (!filtered.length) {
      list.appendChild(
        el(
          "li",
          "empty-row",
          S.annotations.length
            ? "Nenhuma anotação corresponde a este filtro."
            : "Selecione texto no leitor ou clique em Anotar para destacar, comentar ou desenhar."
        )
      );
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

      const actions = el("div", "annot-card-actions");
      const editBtn = el("button", "icon-mini-btn", "✎");
      editBtn.type = "button";
      editBtn.title = "Editar";
      editBtn.onclick = (e) => {
        e.stopPropagation();
        this.onJumpToPage?.(item.page);
        setTimeout(() => this.openNotePopover(item.id), 180);
      };

      const delBtn = el("button", "icon-mini-btn", "✕");
      delBtn.type = "button";
      delBtn.title = "Remover anotação";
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
      if (item.comment) {
        li.appendChild(el("p", "annot-card-comment", item.comment));
      } else if (!item.quote && item.type === "note") {
        li.appendChild(el("p", "annot-card-comment muted", "(Sem texto — clique para comentar)"));
      }

      li.onclick = () => {
        this.onJumpToPage?.(item.page);
        if (S.doc?.isReflow) {
          requestAnimationFrame(() => this.reflowReader?.scrollToAnnotation(item.id));
        } else {
          this.reader.pulsePage(item.page);
        }
      };
      list.appendChild(li);
    }
  }

  exportMarkdown() {
    if (!S.doc || !S.annotations.length) return;
    const sorted = [...S.annotations].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
    const lines = [`# Anotações — ${S.doc.title}`, ""];

    let currentPage = null;
    for (const item of sorted) {
      if (item.page !== currentPage) {
        currentPage = item.page;
        if (S.doc.isReflow || typeof item.chapterIndex === "number") {
          const chTitle = item.chapterTitle || S.doc.chapters?.[currentPage - 1]?.title || `Capítulo ${currentPage}`;
          lines.push(`## ${chTitle}`, "");
        } else {
          lines.push(`## Página ${currentPage}`, "");
        }
      }
      if (item.quote) {
        lines.push(`> ${item.quote}`, "");
      }
      if (item.comment) {
        lines.push(`- **Comentário:** ${item.comment}`, "");
      } else if (item.type === "glyph") {
        lines.push(`- **Texto desenhado:** \`${item.text}\``, "");
      } else if (item.type === "shape") {
        lines.push(`- **Forma:** ${SHAPE_NAMES[item.shape] || item.shape}`, "");
      } else if (!item.quote) {
        const label = item.type === "ink" ? "Traço livre" : "Destaque de área";
        lines.push(`- **${label}**`, "");
      }
    }

    downloadText(lines.join("\n"), `${fileStem(S.doc.name)}_anotacoes.md`);
    toast("Notas exportadas em Markdown (.md).");
  }

  async exportAnnotatedPdf() {
    if (!S.doc || !S.annotations.length) return;
    try {
      toast("Gerando PDF com anotações…", 0);
      const result = await S.doc.exportWithAnnotations(
        S.annotations,
        `${fileStem(S.doc.name)}_anotado.pdf`
      );
      downloadBytes(result.bytes, result.name);
      toast(`PDF anotado salvo (${result.pages} págs.).`);
    } catch (err) {
      toast(`Erro ao exportar PDF anotado: ${err.message}`);
    }
  }
}
