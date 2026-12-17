/** SVG & DOM overlay renderer for PDF page annotations (highlights, ink, shapes, glyphs, pins, selection handles & margin cards). */

import { buildArrowHeadPoints, cloneAnnot, createIconSvg, svgEl } from "./annot-geometry.js";
import { pointsToSmoothSvgPath } from "./ink-recognizer.js";
import { S, resolveAnnotStyle } from "./state.js";
import { $, clamp, el } from "./utils.js";

export function appendSelectionHandles(svg, pinsLayer, item, vh) {
  const makeHandle = (nx, ny, kind, extraClass = "") => {
    const suffix = `${kind === "move" ? " is-move" : ""}${extraClass ? ` ${extraClass.trim()}` : ""}`;
    const btn = el("button", `annot-handle-btn${suffix}`);
    btn.type = "button";
    btn.dataset.annotId = item.id;
    btn.dataset.handleKind = kind;
    btn.style.left = `${(clamp(nx, 0, 1) * 100).toFixed(3)}%`;
    btn.style.top = `${(clamp(ny, 0, 1) * 100).toFixed(3)}%`;
    btn.setAttribute("aria-label", kind === "move" ? "Mover anotação" : "Ajustar tamanho");
    const dot = el("span", "annot-handle-dot");
    if (kind === "move") {
      dot.appendChild(
        createIconSvg(
          `<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>`
        )
      );
    }
    btn.appendChild(dot);
    btn.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      { passive: false }
    );
    pinsLayer.appendChild(btn);
  };

  const appendBox = (x, y, w, h, minPx = 4) => {
    svg.appendChild(
      svgEl("rect", {
        x: (x * 1000).toFixed(1),
        y: (y * vh).toFixed(1),
        width: Math.max(minPx, w * 1000).toFixed(1),
        height: Math.max(minPx, h * vh).toFixed(1),
        fill: "none",
        stroke: "var(--accent)",
        "stroke-width": "1.5",
        "stroke-dasharray": "5 4",
        class: "annot-sel-box",
      })
    );
  };

  if (item.type === "shape") {
    if (item.shape === "line" || item.shape === "arrow") {
      makeHandle((item.x1 + item.x2) / 2, (item.y1 + item.y2) / 2, "move");
      makeHandle(item.x1, item.y1, "p1");
      makeHandle(item.x2, item.y2, "p2");
    } else if (item.shape === "triangle" && Array.isArray(item.points) && item.points.length === 3) {
      const cx = (item.points[0].x + item.points[1].x + item.points[2].x) / 3;
      const cy = (item.points[0].y + item.points[1].y + item.points[2].y) / 3;
      makeHandle(cx, cy, "move");
    } else {
      appendBox(item.x, item.y, item.w, item.h);
      makeHandle(item.x + item.w / 2, item.y, "move", item.y > 0.07 ? "is-lifted" : "is-lifted-below");
      makeHandle(item.x, item.y, "resize-tl");
      makeHandle(item.x + item.w, item.y + item.h, "resize-br");
    }
  } else if (item.type === "glyph") {
    const w = item.w || 0.04;
    const h = item.h || 0.04;
    appendBox(item.x, item.y, w, h, 8);
    makeHandle(item.x + w / 2, item.y, "move", item.y > 0.07 ? "is-lifted" : "is-lifted-below");
    makeHandle(item.x, item.y, "resize-tl");
    makeHandle(item.x + w, item.y + h, "resize-br");
  } else if (item.type === "ink" && Array.isArray(item.points) && item.points.length) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of item.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    appendBox(minX, minY, maxX - minX, maxY - minY, 8);
    makeHandle((minX + maxX) / 2, minY, "move");
  } else if (item.type === "highlight" && item.rects?.length === 1) {
    const r = item.rects[0];
    appendBox(r.x, r.y, r.w, r.h);
    makeHandle(r.x + r.w / 2, r.y, "move", r.y > 0.07 ? "is-lifted" : "is-lifted-below");
    makeHandle(r.x, r.y, "resize-tl");
    makeHandle(r.x + r.w, r.y + r.h, "resize-br");
  } else if (item.type === "highlight" && item.rects?.length > 1) {
    const first = item.rects[0];
    const last = item.rects[item.rects.length - 1];
    makeHandle(first.x, first.y + first.h / 2, "resize-tl");
    makeHandle(last.x + last.w, last.y + last.h / 2, "resize-br");
  }
}

export function renderSlotOverlays(
  pageNo,
  slot,
  {
    vh,
    selectedAnnotId,
    getPinDragState,
    setPinDragState,
    onOpenPopover,
    onDeleteAnnotation,
    onCommitPinMove,
  }
) {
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
  let selectedItem = null;

  for (const item of items) {
    const style = resolveAnnotStyle(item);
    if (item.id === selectedAnnotId) {
      selectedItem = item;
    }
    const openHandler = (e) => {
      e.stopPropagation();
      onOpenPopover?.(item.id, e.clientX, e.clientY);
    };

    if (item.type === "highlight") {
      for (const r of item.rects || []) {
        const rect = svgEl("rect", {
          x: (r.x * 1000).toFixed(1),
          y: (r.y * vh).toFixed(1),
          width: Math.max(4, r.w * 1000).toFixed(1),
          height: Math.max(4, r.h * vh).toFixed(1),
          fill: style.fill,
          rx: 5,
          class: "annot-rect",
          "data-annot-id": item.id,
        });
        rect.onclick = openHandler;
        svg.appendChild(rect);
      }
      if (item.comment && item.rects?.[0]) {
        const first = item.rects[0];
        pinIndex++;
        const badge = el("button", "annot-pin is-comment-tag");
        badge.type = "button";
        badge.dataset.annotId = item.id;
        badge.appendChild(
          createIconSvg(
            `<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`
          )
        );
        badge.style.left = `${clamp((first.x + first.w) * 100, 4, 97.5)}%`;
        badge.style.top = `${clamp(first.y * 100, 3, 96)}%`;
        badge.style.setProperty("--annot-color", style.stroke);
        badge.title = item.comment;
        badge.setAttribute("aria-label", "Ver comentário");
        badge.onclick = openHandler;
        pinsLayer.appendChild(badge);
      }
    } else if (item.type === "ink") {
      const pts = item.points || [];
      if (pts.length >= 2) {
        const d = pointsToSmoothSvgPath(pts, item.smoothed !== false, vh);
        const swNum = (item.strokeWidth || 0.004) * 1000;
        const hit = svgEl("path", {
          d,
          fill: "none",
          stroke: "transparent",
          "stroke-width": Math.max(26, swNum + 18).toFixed(1),
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          class: "annot-hit",
          "data-annot-id": item.id,
        });
        hit.onclick = openHandler;
        const path = svgEl("path", {
          d,
          fill: "none",
          stroke: style.stroke,
          "stroke-width": swNum.toFixed(1),
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-opacity": "0.88",
          class: "annot-ink",
          "data-annot-id": item.id,
        });
        path.onclick = openHandler;
        svg.append(hit, path);
      }
    } else if (item.type === "shape") {
      const swNum = (item.strokeWidth || 0.004) * 1000;
      const sw = swNum.toFixed(1);
      const hitSw = Math.max(26, swNum + 18).toFixed(1);
      const shapeAttrs = {
        fill: "transparent",
        stroke: style.stroke,
        "stroke-width": sw,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        class: "annot-shape",
        "data-annot-id": item.id,
      };
      const hitAttrs = {
        fill: "none",
        stroke: "transparent",
        "stroke-width": hitSw,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        class: "annot-hit",
        "data-annot-id": item.id,
      };
      let node = null;
      let hitNode = null;
      if (item.shape === "rect") {
        const geom = {
          x: (item.x * 1000).toFixed(1),
          y: (item.y * vh).toFixed(1),
          width: Math.max(4, item.w * 1000).toFixed(1),
          height: Math.max(4, item.h * vh).toFixed(1),
          rx: 6,
        };
        node = svgEl("rect", { ...shapeAttrs, ...geom });
        hitNode = svgEl("rect", { ...hitAttrs, ...geom });
      } else if (item.shape === "ellipse") {
        const geom = {
          cx: ((item.x + item.w / 2) * 1000).toFixed(1),
          cy: ((item.y + item.h / 2) * vh).toFixed(1),
          rx: Math.max(3, (item.w / 2) * 1000).toFixed(1),
          ry: Math.max(3, (item.h / 2) * vh).toFixed(1),
        };
        node = svgEl("ellipse", { ...shapeAttrs, ...geom });
        hitNode = svgEl("ellipse", { ...hitAttrs, ...geom });
      } else if (item.shape === "triangle" && item.points?.length === 3) {
        const ptsAttr = item.points.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * vh).toFixed(1)}`).join(" ");
        node = svgEl("polygon", { ...shapeAttrs, points: ptsAttr });
        hitNode = svgEl("polygon", { ...hitAttrs, points: ptsAttr });
      } else if (item.shape === "line") {
        const geom = {
          x1: (item.x1 * 1000).toFixed(1),
          y1: (item.y1 * vh).toFixed(1),
          x2: (item.x2 * 1000).toFixed(1),
          y2: (item.y2 * vh).toFixed(1),
        };
        node = svgEl("line", { ...shapeAttrs, ...geom });
        hitNode = svgEl("line", { ...hitAttrs, ...geom });
      } else if (item.shape === "arrow") {
        const lineGeom = {
          x1: (item.x1 * 1000).toFixed(1),
          y1: (item.y1 * vh).toFixed(1),
          x2: (item.x2 * 1000).toFixed(1),
          y2: (item.y2 * vh).toFixed(1),
        };
        const headPts = buildArrowHeadPoints(item.x1 * 1000, item.y1 * vh, item.x2 * 1000, item.y2 * vh);
        node = svgEl("g", shapeAttrs);
        node.append(svgEl("line", lineGeom), svgEl("polyline", { points: headPts }));
        hitNode = svgEl("g", hitAttrs);
        hitNode.append(svgEl("line", lineGeom), svgEl("polyline", { points: headPts }));
      }
      if (hitNode) {
        hitNode.onclick = openHandler;
        svg.appendChild(hitNode);
      }
      if (node) {
        node.onclick = openHandler;
        svg.appendChild(node);
      }
    } else if (item.type === "glyph") {
      const fontSize = clamp((item.h || 0.04) * vh * 0.95, 22, 96);
      const textNode = svgEl("text", {
        x: (item.x * 1000).toFixed(1),
        y: ((item.y + (item.h || 0.03) * 0.85) * vh).toFixed(1),
        fill: style.stroke,
        "font-size": fontSize.toFixed(1),
        "font-family": "Inter, sans-serif",
        "font-weight": "700",
        class: "annot-glyph",
        "data-annot-id": item.id,
      });
      textNode.textContent = item.text || "";
      textNode.onclick = openHandler;
      svg.appendChild(textNode);
    } else if (item.type === "note") {
      pinIndex++;
      const pin = el("button", "annot-pin", String(pinIndex));
      pin.type = "button";
      pin.dataset.annotId = item.id;
      pin.style.left = `${clamp(item.x * 100, 3, 97)}%`;
      pin.style.top = `${clamp(item.y * 100, 3, 97)}%`;
      pin.style.setProperty("--annot-color", style.stroke);
      pin.title = item.comment || "Nota na página (arraste para mover)";
      pin.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.stopPropagation();
        if (S.annotTool === "eraser") {
          onDeleteAnnotation?.(item.id);
          return;
        }
        const inner = slot.querySelector(".reader-page-inner") || slot;
        pin.setPointerCapture?.(e.pointerId);
        setPinDragState?.({
          pointerId: e.pointerId,
          pin,
          item,
          pageNo,
          inner,
          prev: cloneAnnot(item),
          startClientX: e.clientX,
          startClientY: e.clientY,
          moved: false,
        });
      });
      pin.addEventListener("pointermove", (e) => {
        const st = getPinDragState?.();
        if (!st || st.pin !== pin || e.pointerId !== st.pointerId) return;
        const d = Math.hypot(e.clientX - st.startClientX, e.clientY - st.startClientY);
        if (!st.moved && d <= 6) return;
        st.moved = true;
        pin.classList.add("is-dragging");
        $("annotPopover")?.classList.add("is-dragging-target");
        const r = st.inner.getBoundingClientRect();
        const nx = clamp((e.clientX - r.left) / Math.max(1, r.width), 0.02, 0.98);
        const ny = clamp((e.clientY - r.top) / Math.max(1, r.height), 0.02, 0.98);
        st.item.x = nx;
        st.item.y = ny;
        pin.style.left = `${nx * 100}%`;
        pin.style.top = `${ny * 100}%`;
      });
      const finishPin = (e) => {
        const st = getPinDragState?.();
        if (!st || st.pin !== pin || e.pointerId !== st.pointerId) return;
        setPinDragState?.(null);
        pin.classList.remove("is-dragging");
        $("annotPopover")?.classList.remove("is-dragging-target");
        try {
          pin.releasePointerCapture?.(e.pointerId);
        } catch {
          // Ignore.
        }
        if (st.moved) {
          onCommitPinMove?.(st.item, st.prev, st.pageNo);
        } else if (e.type === "pointerup") {
          onOpenPopover?.(st.item.id, e.clientX, e.clientY);
        }
      };
      pin.addEventListener("pointerup", finishPin);
      pin.addEventListener("pointercancel", finishPin);
      pinsLayer.appendChild(pin);
    }

    if (item.type === "note" || item.comment) {
      const anchorY = item.y ?? item.rects?.[0]?.y ?? item.points?.[0]?.y ?? 0.1;
      marginItems.push({
        item,
        style,
        anchorY,
        pinLabel: item.type === "note" ? String(pinIndex) : null,
      });
    }
  }

  if (selectedItem) {
    appendSelectionHandles(svg, pinsLayer, selectedItem, vh);
  }

  if (marginLayer && marginItems.length) {
    marginItems.sort((a, b) => a.anchorY - b.anchorY);
    const slotEl = slot.querySelector(".reader-page-slot") || slot;
    const slotH = slotEl.offsetHeight || 800;
    let minTopPx = 0;

    for (const entry of marginItems) {
      const desiredPx = Math.max(minTopPx, clamp(entry.anchorY, 0, 0.94) * slotH);

      const card = el("button", "margin-comment-card");
      card.type = "button";
      card.style.top = `${Math.round(desiredPx)}px`;
      card.style.setProperty("--annot-color", entry.style.stroke);

      const head = el("div", "margin-comment-head");
      const badge = el("span", "margin-comment-badge");
      if (entry.pinLabel) {
        badge.textContent = entry.pinLabel;
      } else {
        badge.appendChild(
          createIconSvg(`<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`)
        );
      }
      head.append(badge, el("span", "margin-comment-page", `Pág. ${pageNo}`));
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
        onOpenPopover?.(entry.item.id, e.clientX, e.clientY);
      };
      marginLayer.appendChild(card);
      const cardH = card.offsetHeight || 72;
      minTopPx = desiredPx + cardH + 8;
    }
  }
}
