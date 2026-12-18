/** Smooth ink curves (adaptive denoise + Chaikin + quadratic Bezier) and offline geometric shape recognition. */

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function pathLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += dist(pts[i - 1], pts[i]);
  }
  return len;
}

function getBBox(pts) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: maxX - minX,
    h: maxY - minY,
  };
}

function perpDistance(pt, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return dist(pt, a);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
}

function douglasPeucker(pts, epsilon) {
  if (pts.length < 3) return pts;
  let maxD = 0;
  let index = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDistance(pts[i], first, last);
    if (d > maxD) {
      maxD = d;
      index = i;
    }
  }
  if (maxD > epsilon) {
    const left = douglasPeucker(pts.slice(0, index + 1), epsilon);
    const right = douglasPeucker(pts.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function weightedAveragePass(pts) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    out.push({
      x: 0.25 * prev.x + 0.5 * curr.x + 0.25 * next.x,
      y: 0.25 * prev.y + 0.5 * curr.y + 0.25 * next.y,
    });
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Smooth raw pointer stroke via pointer-aware jitter filtering, Laplacian denoising,
 * light Douglas-Peucker simplification, and Chaikin corner-cutting.
 */
export function smoothPoints(rawPoints, level = 2, options = {}) {
  if (!rawPoints || rawPoints.length < 3) return rawPoints || [];

  const lv = Math.max(1, Math.min(3, Number(level) || 2));
  const isMouse = options?.pointerType === "mouse";
  const minStep = isMouse ? 0.0032 + lv * 0.0009 : 0.0022 + lv * 0.0003;

  const filtered = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length - 1; i++) {
    if (dist(filtered[filtered.length - 1], rawPoints[i]) >= minStep) {
      filtered.push(rawPoints[i]);
    }
  }
  filtered.push(rawPoints[rawPoints.length - 1]);
  if (filtered.length < 3) return filtered;

  // Denoise high-frequency hand/mouse tremor before simplification
  let current = filtered;
  const avgPasses = isMouse ? lv + 1 : Math.max(1, lv - 1);
  for (let p = 0; p < avgPasses; p++) {
    current = weightedAveragePass(current);
  }

  // Light simplification removes redundant collinear jitter points so Bezier arcs stay fluid
  const simplifyEps = isMouse ? 0.0011 * lv : 0.0006 * lv;
  const simplified = douglasPeucker(current, simplifyEps);
  if (simplified.length >= 3) {
    current = simplified;
  }

  // Chaikin corner-cutting passes
  const chaikinPasses = lv === 1 ? 1 : 2;
  for (let pass = 0; pass < chaikinPasses; pass++) {
    const next = [current[0]];
    for (let i = 0; i < current.length - 1; i++) {
      const p0 = current[i];
      const p1 = current[i + 1];
      if (i > 0) {
        next.push({ x: 0.75 * p0.x + 0.25 * p1.x, y: 0.75 * p0.y + 0.25 * p1.y });
      }
      if (i < current.length - 2) {
        next.push({ x: 0.25 * p0.x + 0.75 * p1.x, y: 0.25 * p0.y + 0.75 * p1.y });
      }
    }
    next.push(current[current.length - 1]);
    current = next;
  }
  return current;
}

/** Build a silky quadratic Bezier SVG path string in 0..1000 x 0..vh space. */
export function pointsToSmoothSvgPath(points, smoothed = true, vh = 1000) {
  if (!points || !points.length) return "";
  if (!smoothed || points.length < 3) {
    return points
      .map((pt, i) => `${i === 0 ? "M" : "L"} ${(pt.x * 1000).toFixed(1)} ${(pt.y * vh).toFixed(1)}`)
      .join(" ");
  }

  let d = `M ${(points[0].x * 1000).toFixed(1)} ${(points[0].y * vh).toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const midX = ((p1.x + p2.x) * 500).toFixed(1);
    const midY = (((p1.y + p2.y) / 2) * vh).toFixed(1);
    d += ` Q ${(p1.x * 1000).toFixed(1)} ${(p1.y * vh).toFixed(1)} ${midX} ${midY}`;
  }
  const last = points[points.length - 1];
  d += ` L ${(last.x * 1000).toFixed(1)} ${(last.y * vh).toFixed(1)}`;
  return d;
}

/** Sample smooth quadratic Bezier segments into dense points for crisp pdf-lib line export. */
export function sampleSmoothCurve(points, smoothed = true) {
  if (!points || points.length < 3 || !smoothed) return points || [];
  const out = [points[0]];
  let prevAnchor = points[0];

  for (let i = 1; i < points.length - 1; i++) {
    const ctrl = points[i];
    const next = points[i + 1];
    const endAnchor = { x: (ctrl.x + next.x) / 2, y: (ctrl.y + next.y) / 2 };

    const steps = 4;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const omt = 1 - t;
      out.push({
        x: omt * omt * prevAnchor.x + 2 * omt * t * ctrl.x + t * t * endAnchor.x,
        y: omt * omt * prevAnchor.y + 2 * omt * t * ctrl.y + t * t * endAnchor.y,
      });
    }
    prevAnchor = endAnchor;
  }
  out.push(points[points.length - 1]);
  return out;
}

/* ── Geometric Shape Recognition ───────────────────────────────────────── */

function polygonArea(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function extractClosedCorners(pts, maxDim) {
  const closedPts = [...pts, pts[0]];
  const simp = douglasPeucker(closedPts, maxDim * 0.1);
  let corners = simp.slice(0, -1);

  // Merge duplicate/very close adjacent corners (common around stroke closure)
  const minCornerDist = maxDim * 0.12;
  let changed = true;
  while (changed && corners.length > 3) {
    changed = false;
    for (let i = 0; i < corners.length; i++) {
      const nextIdx = (i + 1) % corners.length;
      if (dist(corners[i], corners[nextIdx]) < minCornerDist) {
        corners.splice(nextIdx, 1);
        changed = true;
        break;
      }
    }
  }

  // Remove nearly collinear vertices (e.g. when a square/triangle starts mid-edge)
  changed = true;
  while (changed && corners.length > 3) {
    changed = false;
    for (let i = 0; i < corners.length; i++) {
      const prev = corners[(i - 1 + corners.length) % corners.length];
      const curr = corners[i];
      const next = corners[(i + 1) % corners.length];
      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const n1 = Math.hypot(v1x, v1y);
      const n2 = Math.hypot(v2x, v2y);
      if (n1 < 1e-6 || n2 < 1e-6) continue;
      const cosAngle = (v1x * v2x + v1y * v2y) / (n1 * n2);
      // Interior angle > ~156 degrees => effectively a straight side, not a corner
      if (cosAngle < -0.91) {
        corners.splice(i, 1);
        changed = true;
        break;
      }
    }
  }

  return corners;
}

function tryRecognizeArrow(pts, box, totalLen) {
  if (pts.length < 6) return null;
  // Find furthest point from start: candidate arrow tip
  let tipIdx = 0;
  let maxDist = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[0], pts[i]);
    if (d > maxDist) {
      maxDist = d;
      tipIdx = i;
    }
  }
  if (tipIdx < 3 || tipIdx >= pts.length - 2) return null;

  const shaft = pts.slice(0, tipIdx + 1);
  const tail = pts.slice(tipIdx);
  const shaftLen = pathLength(shaft);
  const tailLen = pathLength(tail);

  if (shaftLen < 0.04 || maxDist / Math.max(shaftLen, 1e-6) < 0.9) return null;
  if (tailLen < 0.012 || tailLen > shaftLen * 0.65) return null;

  const vShaft = { x: pts[0].x - pts[tipIdx].x, y: pts[0].y - pts[tipIdx].y };
  const vHead = { x: pts[pts.length - 1].x - pts[tipIdx].x, y: pts[pts.length - 1].y - pts[tipIdx].y };
  const normA = Math.hypot(vShaft.x, vShaft.y);
  const normB = Math.hypot(vHead.x, vHead.y);
  if (normA < 1e-6 || normB < 1e-6) return null;

  const cosAngle = (vShaft.x * vHead.x + vShaft.y * vHead.y) / (normA * normB);
  // Head wing bends back towards shaft (< 70 degrees from reverse shaft vector => cosAngle > 0.34)
  if (cosAngle > 0.34 && totalLen > 0.05) {
    return {
      kind: "shape",
      shape: "arrow",
      x1: pts[0].x,
      y1: pts[0].y,
      x2: pts[tipIdx].x,
      y2: pts[tipIdx].y,
      x: box.minX,
      y: box.minY,
      w: box.w,
      h: box.h,
    };
  }
  return null;
}

function recognizeShape(pts, box) {
  const len = pathLength(pts);
  const maxDim = Math.max(box.w, box.h);
  if (maxDim < 0.03 || len < 0.04) return null;

  const first = pts[0];
  const last = pts[pts.length - 1];
  const direct = dist(first, last);

  // 1. Straight line (including horizontal underlines)
  if (direct / len >= 0.93 && len >= 0.045) {
    return {
      kind: "shape",
      shape: "line",
      x1: first.x,
      y1: first.y,
      x2: last.x,
      y2: last.y,
      x: box.minX,
      y: box.minY,
      w: box.w,
      h: box.h,
    };
  }

  // 2. Single-stroke arrow
  const arrow = tryRecognizeArrow(pts, box, len);
  if (arrow) return arrow;

  // 3. Closed shapes (triangle / rectangle / ellipse)
  const closure = direct / Math.max(maxDim, 1e-6);
  if (closure > 0.36 || Math.min(box.w, box.h) < 0.025) return null;

  const boxArea = Math.max(box.w * box.h, 1e-6);
  const fillRatio = polygonArea(pts) / boxArea;
  const corners = extractClosedCorners(pts, maxDim);

  // 3a. Triangle (3 true corners + triangular fill ratio ~0.50)
  if (corners.length === 3 && fillRatio >= 0.28 && fillRatio <= 0.68) {
    return {
      kind: "shape",
      shape: "triangle",
      points: corners,
      x: box.minX,
      y: box.minY,
      w: box.w,
      h: box.h,
    };
  }

  // 3b. Competing fit errors: Rectangle (box-edge distance) vs Ellipse (radial distance)
  const cx = box.minX + box.w / 2;
  const cy = box.minY + box.h / 2;
  const rx = box.w / 2;
  const ry = box.h / 2;

  let sumR = 0;
  let sumEllipseErr = 0;
  let sumRectErr = 0;
  const radii = new Array(pts.length);

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const nx = (p.x - cx) / rx;
    const ny = (p.y - cy) / ry;
    const r = Math.hypot(nx, ny);
    radii[i] = r;
    sumR += r;
    sumEllipseErr += Math.abs(r - 1);

    const dxEdge = Math.min(Math.abs(p.x - box.minX), Math.abs(box.maxX - p.x)) / rx;
    const dyEdge = Math.min(Math.abs(p.y - box.minY), Math.abs(box.maxY - p.y)) / ry;
    sumRectErr += Math.min(dxEdge, dyEdge);
  }

  const n = pts.length;
  const meanR = sumR / n;
  let varianceR = 0;
  for (let i = 0; i < n; i++) {
    const d = radii[i] - meanR;
    varianceR += d * d;
  }
  const stdDevR = Math.sqrt(varianceR / n);
  const ellipseErr = sumEllipseErr / n;
  const rectErr = sumRectErr / n;

  const rectPerim = 2 * (box.w + box.h);
  const perimRatio = len / Math.max(rectPerim, 1e-6);

  const isRectCandidate =
    perimRatio > 0.74 &&
    perimRatio < 1.35 &&
    ((rectErr < 0.16 && fillRatio > 0.78) || (corners.length === 4 && rectErr < 0.2 && fillRatio > 0.74));

  const isEllipseCandidate =
    ellipseErr < 0.18 &&
    stdDevR < 0.2 &&
    meanR > 0.8 &&
    meanR < 1.2 &&
    fillRatio > 0.58 &&
    fillRatio < 0.91;

  if (isRectCandidate && isEllipseCandidate) {
    // Disambiguate rounded rectangles vs slightly boxy ellipses via direct fit error
    const preferRect =
      rectErr < ellipseErr || (corners.length === 4 && fillRatio > 0.86 && rectErr <= ellipseErr + 0.025);
    return {
      kind: "shape",
      shape: preferRect ? "rect" : "ellipse",
      x: box.minX,
      y: box.minY,
      w: box.w,
      h: box.h,
    };
  }

  if (isRectCandidate) {
    return {
      kind: "shape",
      shape: "rect",
      x: box.minX,
      y: box.minY,
      w: box.w,
      h: box.h,
    };
  }

  if (isEllipseCandidate) {
    return {
      kind: "shape",
      shape: "ellipse",
      x: box.minX,
      y: box.minY,
      w: box.w,
      h: box.h,
    };
  }

  return null;
}

function toIsotropicPoints(pts, aspectRatio = 1) {
  if (!aspectRatio || aspectRatio === 1) return pts;
  return pts.map((p) => ({ x: p.x, y: p.y * aspectRatio }));
}

function unscaleResult(res, aspectRatio = 1) {
  if (!res || !aspectRatio || aspectRatio === 1) return res;
  const out = { ...res };
  if (typeof out.y === "number") out.y /= aspectRatio;
  if (typeof out.h === "number") out.h /= aspectRatio;
  if (typeof out.y1 === "number") out.y1 /= aspectRatio;
  if (typeof out.y2 === "number") out.y2 /= aspectRatio;
  if (Array.isArray(out.points)) {
    out.points = out.points.map((p) => ({ x: p.x, y: p.y / aspectRatio }));
  }
  return out;
}

export function recognizeShapeOnly(rawPoints, aspectRatio = 1) {
  if (!rawPoints || rawPoints.length < 4) return null;
  const pts = toIsotropicPoints(rawPoints, aspectRatio);
  return unscaleResult(recognizeShape(pts, getBBox(pts)), aspectRatio);
}

/**
 * Inspect a finished ink stroke and return either:
 * - { kind: "shape", shape: "line"|"arrow"|"rect"|"ellipse"|"triangle", ... }
 * - null (keep as freehand smooth ink)
 */
export function recognizeStroke(rawPoints, prefs, aspectRatio = 1) {
  if (!rawPoints || rawPoints.length < 4 || !prefs?.recognizeShapes) return null;
  return recognizeShapeOnly(rawPoints, aspectRatio);
}
