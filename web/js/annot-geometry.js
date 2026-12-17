/** Pure SVG, geometry, comment and clipboard helpers for study annotations. */

import { S } from "./state.js";
import { clamp, uid } from "./utils.js";

export const SVG_NS = "http://www.w3.org/2000/svg";

export const SHAPE_TOOL_SVGS = {
  rect: `<rect x="4" y="6" width="16" height="12" rx="1.5"/>`,
  ellipse: `<ellipse cx="12" cy="12" rx="8" ry="6.5"/>`,
  line: `<line x1="5" y1="19" x2="19" y2="5"/>`,
  arrow: `<line x1="5" y1="19" x2="19" y2="5"/><polyline points="9 5 19 5 19 15"/>`,
};

export function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

export function createIconSvg(innerPaths, cls = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
  svg.innerHTML = innerPaths;
  return svg;
}

export function cloneAnnot(item) {
  return JSON.parse(JSON.stringify(item));
}

export function buildDynamicCursor(kind, hex) {
  const encoded = encodeURIComponent(hex || "#eab308");
  if (kind === "highlight") {
    return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M4 20l4-1 10-10-3-3L5 16l-1 4z' fill='${encoded}' stroke='%23111318' stroke-width='1.5' stroke-linejoin='round'/%3E%3C/svg%3E") 3 21, crosshair`;
  }
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M3 21l3-1 12-12-2-2L4 18l-1 3z' fill='${encoded}' stroke='%23111318' stroke-width='1.4' stroke-linejoin='round'/%3E%3C/svg%3E") 3 21, crosshair`;
}

export function constrainShapePoint(kind, sx, sy, ex, ey, ratio, shiftKey) {
  if (!shiftKey) return { ex, ey };
  const r = Math.max(0.1, ratio || 1);
  if (kind === "rect" || kind === "ellipse") {
    const dx = ex - sx;
    const dy = ey - sy;
    const size = Math.max(Math.abs(dx), Math.abs(dy) * r);
    return {
      ex: clamp(sx + (dx < 0 ? -size : size), 0, 1),
      ey: clamp(sy + (dy < 0 ? -size / r : size / r), 0, 1),
    };
  }
  if (kind === "line" || kind === "arrow") {
    const vx = ex - sx;
    const vy = (ey - sy) * r;
    const len = Math.hypot(vx, vy);
    if (len < 1e-6) return { ex, ey };
    const angle = Math.atan2(vy, vx);
    const snapped = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
    return {
      ex: clamp(sx + Math.cos(snapped) * len, 0, 1),
      ey: clamp(sy + (Math.sin(snapped) * len) / r, 0, 1),
    };
  }
  return { ex, ey };
}

export function mergeLineRects(rects) {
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

export function fallbackCopy(text) {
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

export function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  fallbackCopy(text);
  return Promise.resolve();
}

export function formatCommentTime(ts) {
  if (!ts) return "";
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

export function getCommentEntries(item) {
  if (!item) return [];
  if (Array.isArray(item.comments) && item.comments.length) {
    return item.comments;
  }
  if (item.comment && item.comment.trim()) {
    return [
      {
        id: `${item.id}_c0`,
        text: item.comment.trim(),
        createdAt: item.createdAt || Date.now(),
      },
    ];
  }
  return [];
}

export function syncPrimaryComment(item) {
  const list = Array.isArray(item.comments) ? item.comments : [];
  item.comment = list.map((c) => c.text).filter(Boolean).join("\n\n");
}

export function normAnnotText(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function buildArrowHeadPoints(x1, y1, x2, y2, size = 24) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const p1x = x2 + Math.cos(angle + 2.62) * size;
  const p1y = y2 + Math.sin(angle + 2.62) * size;
  const p2x = x2 + Math.cos(angle - 2.62) * size;
  const p2y = y2 + Math.sin(angle - 2.62) * size;
  return `${p1x.toFixed(1)},${p1y.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
}

export function createRecognizedShapeNode(shape, hex, strokeW, vh = 1000) {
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
      y: (shape.y * vh).toFixed(1),
      width: Math.max(4, shape.w * 1000).toFixed(1),
      height: Math.max(4, shape.h * vh).toFixed(1),
      rx: 6,
    });
  }
  if (shape.shape === "ellipse") {
    return svgEl("ellipse", {
      ...common,
      cx: ((shape.x + shape.w / 2) * 1000).toFixed(1),
      cy: ((shape.y + shape.h / 2) * vh).toFixed(1),
      rx: Math.max(3, (shape.w / 2) * 1000).toFixed(1),
      ry: Math.max(3, (shape.h / 2) * vh).toFixed(1),
    });
  }
  if (shape.shape === "triangle" && shape.points?.length === 3) {
    return svgEl("polygon", {
      ...common,
      points: shape.points.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * vh).toFixed(1)}`).join(" "),
    });
  }
  if (shape.shape === "line") {
    return svgEl("line", {
      ...common,
      x1: (shape.x1 * 1000).toFixed(1),
      y1: (shape.y1 * vh).toFixed(1),
      x2: (shape.x2 * 1000).toFixed(1),
      y2: (shape.y2 * vh).toFixed(1),
    });
  }
  if (shape.shape === "arrow") {
    const g = svgEl("g", common);
    g.append(
      svgEl("line", {
        x1: (shape.x1 * 1000).toFixed(1),
        y1: (shape.y1 * vh).toFixed(1),
        x2: (shape.x2 * 1000).toFixed(1),
        y2: (shape.y2 * vh).toFixed(1),
      }),
      svgEl("polyline", {
        points: buildArrowHeadPoints(shape.x1 * 1000, shape.y1 * vh, shape.x2 * 1000, shape.y2 * vh),
      })
    );
    return g;
  }
  return null;
}

export function createShapePreviewNode(kind, x, y, hex, strokeW, vh = 1000) {
  const common = {
    fill: "none",
    stroke: hex,
    "stroke-width": strokeW.toFixed(1),
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };
  if (kind === "ellipse") {
    return svgEl("ellipse", { ...common, cx: x * 1000, cy: y * vh, rx: 1, ry: 1 });
  }
  if (kind === "line") {
    return svgEl("line", { ...common, x1: x * 1000, y1: y * vh, x2: x * 1000, y2: y * vh });
  }
  if (kind === "arrow") {
    const g = svgEl("g", common);
    g.append(
      svgEl("line", { x1: x * 1000, y1: y * vh, x2: x * 1000, y2: y * vh }),
      svgEl("polyline", { points: "" })
    );
    return g;
  }
  return svgEl("rect", { ...common, x: x * 1000, y: y * vh, width: 1, height: 1, rx: 6 });
}

export function updateShapePreviewNode(node, kind, sx, sy, ex, ey, vh = 1000) {
  if (kind === "ellipse") {
    node.setAttribute("cx", (((sx + ex) / 2) * 1000).toFixed(1));
    node.setAttribute("cy", (((sy + ey) / 2) * vh).toFixed(1));
    node.setAttribute("rx", Math.max(2, (Math.abs(ex - sx) / 2) * 1000).toFixed(1));
    node.setAttribute("ry", Math.max(2, (Math.abs(ey - sy) / 2) * vh).toFixed(1));
  } else if (kind === "line") {
    node.setAttribute("x2", (ex * 1000).toFixed(1));
    node.setAttribute("y2", (ey * vh).toFixed(1));
  } else if (kind === "arrow") {
    const line = node.firstElementChild;
    const head = node.lastElementChild;
    line?.setAttribute("x2", (ex * 1000).toFixed(1));
    line?.setAttribute("y2", (ey * vh).toFixed(1));
    head?.setAttribute("points", buildArrowHeadPoints(sx * 1000, sy * vh, ex * 1000, ey * vh));
  } else {
    node.setAttribute("x", (Math.min(sx, ex) * 1000).toFixed(1));
    node.setAttribute("y", (Math.min(sy, ey) * vh).toFixed(1));
    node.setAttribute("width", Math.max(4, Math.abs(ex - sx) * 1000).toFixed(1));
    node.setAttribute("height", Math.max(4, Math.abs(ey - sy) * vh).toFixed(1));
  }
}

export function buildManualShape(kind, sx, sy, ex, ey, pageNo, hex) {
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
