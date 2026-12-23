/** Freehand ink, highlight boxes, manual shapes, eraser, pan, and direct-manipulation handle dragging. */

import {
  buildManualShape,
  cloneAnnot,
  constrainShapePoint,
  createRecognizedShapeNode,
  createShapePreviewNode,
  svgEl,
  updateShapePreviewNode,
} from "./annot-geometry.js";
import { pointsToSmoothSvgPath, recognizeShapeOnly, recognizeStroke, smoothPoints } from "./ink-recognizer.js";
import { S, getSlotColor, hexToRgba } from "./state.js";
import { docKey, idbRecordTombstone } from "./storage.js";
import { $, clamp, toast, uid } from "./utils.js";

function cancelActiveDrawing(ctrl) {
  const st = ctrl.drawingState;
  if (!st) return;
  clearTimeout(st.holdTimer);
  ctrl.drawingState = null;
  try {
    st.drawLayer.releasePointerCapture(st.pointerId);
  } catch {
    // Ignore.
  }
  st.previewNode?.remove();
}

export function findAnnotHitAtPoint(clientX, clientY) {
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

export function findAnnotAtEvent(e) {
  const direct = e?.target?.closest?.(
    ".annot-pin[data-annot-id], mark.rf-highlight[data-annot-id], .margin-comment-card[data-annot-id]"
  );
  if (direct?.dataset?.annotId) return direct.dataset.annotId;
  if (typeof e?.clientX === "number" && typeof e?.clientY === "number") {
    return findAnnotHitAtPoint(e.clientX, e.clientY);
  }
  return null;
}


export function clearHoveredAnnot(ctrl) {
  if (ctrl.hoveredAnnotId) {
    document.querySelectorAll("#readerPages .annot-svg .is-hovered").forEach((n) => {
      n.classList.remove("is-hovered");
    });
    ctrl.hoveredAnnotId = null;
  }
  document.querySelectorAll("#readerPages [data-hover-cursor]").forEach((n) => {
    delete n.dataset.hoverCursor;
  });
}

export function updateHoverFeedback(ctrl, clientX, clientY, activeDrawLayer) {
  const hits = document.elementsFromPoint?.(clientX, clientY) || [];
  const pinHit = hits
    .find((n) => n.closest?.(".annot-pin[data-annot-id]"))
    ?.closest(".annot-pin[data-annot-id]");
  if (pinHit) {
    clearHoveredAnnot(ctrl);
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
    const hitId = findAnnotHitAtPoint(clientX, clientY);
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

  if (nextHoverId !== ctrl.hoveredAnnotId) {
    document.querySelectorAll("#readerPages .annot-svg .is-hovered").forEach((n) => {
      n.classList.remove("is-hovered");
    });
    ctrl.hoveredAnnotId = nextHoverId;
    if (nextHoverId) {
      document
        .querySelectorAll(
          `#readerPages .annot-svg [data-annot-id="${CSS.escape(nextHoverId)}"]:not(.annot-handle):not(.annot-sel-box)`
        )
        .forEach((n) => n.classList.add("is-hovered"));
    }
  }
}

function eraseAtPoint(ctrl, clientX, clientY) {
  const st = ctrl.eraserState;
  if (!st) return;
  const id = findAnnotHitAtPoint(clientX, clientY);
  if (!id) return;
  const idx = S.annotations.findIndex((a) => a.id === id);
  if (idx === -1) return;
  const [removed] = S.annotations.splice(idx, 1);
  if (!removed._isDraft) {
    st.deletedEntries.push({ item: cloneAnnot(removed), index: idx });
  }
  if (ctrl.activePopoverId === id) {
    ctrl.closeNotePopover({ autoSaveDraft: false });
  }
  if (ctrl.selectedAnnotId === id) {
    ctrl.selectedAnnotId = null;
  }
  st.touchedPages.add(removed.page);
  ctrl.renderPage(removed.page);
}

function applyHandleDrag(ctrl, st, nx, ny, shiftKey) {
  const item = ctrl.findById(st.itemId);
  if (!item) return;
  const dx = nx - st.startX;
  const dy = ny - st.startY;
  const prev = st.prev;
  const ratio = ctrl.getPageVh(st.pageNo, st.slot) / 1000;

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
  ctrl.renderPage(st.pageNo);
}

export function bindStageDrawing(ctrl) {
  const pages = $("readerPages");
  const scroll = $("readerScroll");
  if (!pages || !scroll) return;

  // Cancel active touch drawing/erasing immediately when a 2nd finger lands for pan/pinch.
  pages.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length >= 2) {
        ctrl.pendingNoteTap = null;
        cancelActiveDrawing(ctrl);
        if (ctrl.eraserState) {
          try {
            ctrl.eraserState.drawLayer.releasePointerCapture(ctrl.eraserState.pointerId);
          } catch {
            // Ignore.
          }
          ctrl.eraserState = null;
        }
      }
    },
    { passive: true, capture: true }
  );

  // Click-through in Select mode: lets textLayer sit above annot-svg while clicks still open annotations.
  pages.addEventListener("click", (e) => {
    if (ctrl._suppressNextClick) {
      ctrl._suppressNextClick = false;
      return;
    }
    if (ctrl.touchSelector?.shouldSuppressClick()) return;
    if (S.mode !== "read" || S.annotTool !== "select") return;
    if (window.getSelection()?.toString().trim()) return;
    if (e.target.closest(".annot-pin, .annot-handle-btn, .annot-popover, .selection-popover, .margin-comment-card")) return;
    const id = findAnnotHitAtPoint(e.clientX, e.clientY);
    if (id) {
      e.stopPropagation();
      ctrl.openNotePopover(id, e.clientX, e.clientY);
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
      const item = ctrl.findById(handleEl.dataset.annotId);
      if (wrap && inner && item) {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        pages.classList.add("is-dragging-handle");
        const rect = inner.getBoundingClientRect();
        const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
        pages.setPointerCapture?.(e.pointerId);
        ctrl.handleDragState = {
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
      ctrl.panState = {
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
      ctrl.eraserState = {
        pointerId: e.pointerId,
        drawLayer,
        deletedEntries: [],
        touchedPages: new Set(),
      };
      eraseAtPoint(ctrl, e.clientX, e.clientY);
      return;
    }

    const pageNo = Number(wrap.dataset.page);
    const rect = inner.getBoundingClientRect();
    const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    const hex = getSlotColor(S.annotColor);

    if (S.annotTool === "note") {
      ctrl.pendingNoteTap = {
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
    const vh = ctrl.getPageVh(pageNo, wrap);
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

    ctrl.drawingState = {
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
    if (ctrl.handleDragState && e.pointerId === ctrl.handleDragState.pointerId) {
      const st = ctrl.handleDragState;
      const rect = st.slot.getBoundingClientRect();
      const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      if (Math.hypot(nx - st.startX, ny - st.startY) > 0.002) {
        st.moved = true;
        $("annotPopover")?.classList.add("is-dragging-target");
      }
      applyHandleDrag(ctrl, st, nx, ny, e.shiftKey);
      return;
    }

    if (ctrl.eraserState && e.pointerId === ctrl.eraserState.pointerId) {
      eraseAtPoint(ctrl, e.clientX, e.clientY);
      return;
    }

    if (ctrl.pendingNoteTap && e.pointerId === ctrl.pendingNoteTap.pointerId) {
      const dist = Math.hypot(e.clientX - ctrl.pendingNoteTap.startX, e.clientY - ctrl.pendingNoteTap.startY);
      if (dist > 10) {
        ctrl.pendingNoteTap = null;
      }
    }

    if (ctrl.panState && e.pointerId === ctrl.panState.pointerId) {
      const dx = e.clientX - ctrl.panState.lastX;
      const dy = e.clientY - ctrl.panState.lastY;
      scroll.scrollLeft -= dx;
      scroll.scrollTop -= dy;
      ctrl.panState.lastX = e.clientX;
      ctrl.panState.lastY = e.clientY;
      return;
    }

    const st = ctrl.drawingState;
    if (!st || e.pointerId !== st.pointerId) {
      if (!ctrl.drawingState && !ctrl.pinDragState && e.pointerType !== "touch") {
        updateHoverFeedback(ctrl, e.clientX, e.clientY, e.target.closest(".annot-draw-layer.is-active"));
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
            if (ctrl.drawingState !== st) return;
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
    if (ctrl.handleDragState && e.pointerId === ctrl.handleDragState.pointerId) {
      const st = ctrl.handleDragState;
      ctrl.handleDragState = null;
      pages.classList.remove("is-dragging-handle");
      $("annotPopover")?.classList.remove("is-dragging-target");
      try {
        pages.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore.
      }
      if (st.moved) {
        ctrl._suppressNextClick = true;
        setTimeout(() => {
          ctrl._suppressNextClick = false;
        }, 50);
        const updated = ctrl.findById(st.itemId);
        if (updated) {
          updated.updatedAt = Date.now();
          ctrl.pushUndo({ type: "replace", id: st.itemId, prev: st.prev, next: cloneAnnot(updated) });
          ctrl.persist();
          ctrl.renderPage(st.pageNo);
          if (ctrl.activePopoverId === st.itemId) {
            ctrl.positionNotePopover(updated);
          }
        }
      }
      return;
    }

    if (ctrl.eraserState && e.pointerId === ctrl.eraserState.pointerId) {
      const st = ctrl.eraserState;
      ctrl.eraserState = null;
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
          ctrl.pushUndo({
            type: "delete",
            item: st.deletedEntries[0].item,
            index: st.deletedEntries[0].index,
          });
        } else {
          ctrl.pushUndo({ type: "delete-batch", entries: st.deletedEntries });
        }
        ctrl.persist();
        toast(
          st.deletedEntries.length === 1
            ? "Anotação apagada."
            : `${st.deletedEntries.length} anotações apagadas.`,
          5000,
          { actionLabel: "Desfazer", onAction: () => ctrl.undoLast() }
        );
      }
      return;
    }

    if (ctrl.pendingNoteTap && e.pointerId === ctrl.pendingNoteTap.pointerId) {
      const tap = ctrl.pendingNoteTap;
      ctrl.pendingNoteTap = null;
      if (e.type === "pointerup" && Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY) <= 10) {
        const hitId = findAnnotHitAtPoint(e.clientX, e.clientY);
        if (hitId) {
          ctrl.openNotePopover(hitId, e.clientX, e.clientY);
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
        ctrl.renderPage(tap.pageNo);
        ctrl.openNotePopover(item.id, e.clientX, e.clientY, { startEditing: true });
      }
      return;
    }

    if (ctrl.panState && e.pointerId === ctrl.panState.pointerId) {
      const pan = ctrl.panState;
      try {
        pan.drawLayer.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore.
      }
      pages.classList.remove("is-panning");
      ctrl.panState = null;
      if (
        e.type === "pointerup" &&
        Math.hypot(e.clientX - pan.startClientX, e.clientY - pan.startClientY) <= 6
      ) {
        const hitId = findAnnotHitAtPoint(e.clientX, e.clientY);
        if (hitId) {
          ctrl.openNotePopover(hitId, e.clientX, e.clientY);
        }
      }
      return;
    }

    const st = ctrl.drawingState;
    if (!st || e.pointerId !== st.pointerId) return;
    clearTimeout(st.holdTimer);
    ctrl.drawingState = null;

    try {
      st.drawLayer.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore.
    }
    st.previewNode?.remove();
    if (e.type === "pointercancel") return;

    const tapDist = Math.hypot(e.clientX - st.startClientX, e.clientY - st.startClientY);
    if (tapDist <= 7) {
      const hitId = findAnnotHitAtPoint(e.clientX, e.clientY);
      if (hitId) {
        ctrl.openNotePopover(hitId, e.clientX, e.clientY);
      } else if (ctrl.selectedAnnotId || ctrl.activePopoverId) {
        ctrl.closeNotePopover({ autoSaveDraft: true });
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
        ctrl.pushUndo({ type: "add", item: cloneAnnot(item) });
        ctrl.persist();
        ctrl.renderPage(st.pageNo);
      }
    } else if (st.tool === "shape") {
      const pt = constrainShapePoint(st.shapeKind, st.startX, st.startY, x, y, ratio, e.shiftKey);
      const shapeItem = buildManualShape(st.shapeKind, st.startX, st.startY, pt.ex, pt.ey, st.pageNo, st.hex);
      if (shapeItem) {
        S.annotations.push(shapeItem);
        ctrl.pushUndo({ type: "add", item: cloneAnnot(shapeItem) });
        ctrl.persist();
        ctrl.renderPage(st.pageNo);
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
        ctrl.pushUndo({ type: "add", item: cloneAnnot(rawInk) });
        ctrl.pushUndo({ type: "replace", id: created.id, prev: cloneAnnot(rawInk), next: cloneAnnot(created) });
      } else {
        ctrl.pushUndo({ type: "add", item: cloneAnnot(created) });
      }
      ctrl.persist();
      ctrl.renderPage(st.pageNo);
    }
  };

  pages.addEventListener("pointerup", finishPointer);
  pages.addEventListener("pointercancel", finishPointer);
  pages.addEventListener("pointerleave", () => clearHoveredAnnot(ctrl));
}

