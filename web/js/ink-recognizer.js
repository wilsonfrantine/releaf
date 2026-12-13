/** Smooth ink curves (Chaikin + quadratic Bezier) and offline shape / digit / letter recognition. */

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

/** Smooth raw pointer stroke via micro-jitter filter + Chaikin corner-cutting passes. */
export function smoothPoints(rawPoints, level = 2) {
  if (!rawPoints || rawPoints.length < 3) return rawPoints || [];

  const filtered = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length - 1; i++) {
    if (dist(filtered[filtered.length - 1], rawPoints[i]) >= 0.0025) {
      filtered.push(rawPoints[i]);
    }
  }
  filtered.push(rawPoints[rawPoints.length - 1]);
  if (filtered.length < 3) return filtered;

  let current = filtered;
  const passes = Math.max(1, Math.min(3, level));
  for (let pass = 0; pass < passes; pass++) {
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

  // 3. Closed shapes (ellipse / triangle / rectangle)
  const closure = direct / Math.max(maxDim, 1e-6);
  if (closure > 0.32 || Math.min(box.w, box.h) < 0.025) return null;

  // Ellipse / Circle fit
  const cx = box.minX + box.w / 2;
  const cy = box.minY + box.h / 2;
  const rx = box.w / 2;
  const ry = box.h / 2;
  const radii = pts.map((p) => Math.sqrt(((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2));
  const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
  const varianceR = radii.reduce((a, r) => a + (r - meanR) ** 2, 0) / radii.length;
  const stdDevR = Math.sqrt(varianceR);

  if (stdDevR < 0.22 && meanR > 0.78 && meanR < 1.22) {
    return {
      kind: "shape",
      shape: "ellipse",
      x: box.minX,
      y: box.minY,
      w: box.w,
      h: box.h,
    };
  }

  // Polygon corner count via Douglas-Peucker
  const closedPts = [...pts, pts[0]];
  const simp = douglasPeucker(closedPts, maxDim * 0.11);
  const corners = simp.slice(0, -1);

  if (corners.length === 3) {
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

  if (corners.length === 4 || corners.length === 5) {
    const rectPerim = 2 * (box.w + box.h);
    const ratio = len / Math.max(rectPerim, 1e-6);
    if (ratio > 0.76 && ratio < 1.32) {
      return {
        kind: "shape",
        shape: "rect",
        x: box.minX,
        y: box.minY,
        w: box.w,
        h: box.h,
      };
    }
  }

  return null;
}

/* ── $1 Unistroke Character Recognition (0-9, A-Z) ─────────────────────── */

const RESAMPLE_N = 40;

function resample(points, n = RESAMPLE_N) {
  const total = pathLength(points);
  if (total < 1e-6) return points.slice(0, n);
  const step = total / (n - 1);
  let D = 0;
  const src = points.map((p) => ({ ...p }));
  const dst = [src[0]];

  for (let i = 1; i < src.length; i++) {
    let d = dist(src[i - 1], src[i]);
    while (D + d >= step) {
      const t = (step - D) / d;
      const nx = src[i - 1].x + t * (src[i].x - src[i - 1].x);
      const ny = src[i - 1].y + t * (src[i].y - src[i - 1].y);
      const np = { x: nx, y: ny };
      dst.push(np);
      src.splice(i, 0, np);
      D = 0;
      d = dist(src[i], src[i + 1]);
      i++;
    }
    D += d;
  }
  while (dst.length < n) dst.push({ ...src[src.length - 1] });
  return dst.slice(0, n);
}

function normalizeGlyphPoints(points) {
  const resampled = resample(points, RESAMPLE_N);
  const box = getBBox(resampled);
  const scale = Math.max(box.w, box.h, 1e-4);
  const cx = box.minX + box.w / 2;
  const cy = box.minY + box.h / 2;
  return resampled.map((p) => ({
    x: (p.x - cx) / scale + 0.5,
    y: (p.y - cy) / scale + 0.5,
  }));
}

function makeTemplate(kind, text, rawCoords) {
  const pts = rawCoords.map(([x, y]) => ({ x, y }));
  return { kind, text, pts: normalizeGlyphPoints(pts) };
}

const GLYPH_TEMPLATES = [
  // Digits 0-9
  makeTemplate("digit", "0", [[0.5,0],[0.15,0.2],[0.1,0.5],[0.2,0.85],[0.5,1],[0.85,0.8],[0.9,0.5],[0.8,0.15],[0.5,0]]),
  makeTemplate("digit", "0", [[0.5,0],[0.85,0.2],[0.9,0.5],[0.8,0.85],[0.5,1],[0.15,0.8],[0.1,0.5],[0.2,0.15],[0.5,0]]),
  makeTemplate("digit", "1", [[0.3,0.25],[0.5,0],[0.5,1]]),
  makeTemplate("digit", "1", [[0.5,0],[0.5,1]]),
  makeTemplate("digit", "2", [[0.15,0.25],[0.4,0],[0.8,0.1],[0.85,0.35],[0.45,0.65],[0.1,1],[0.9,1]]),
  makeTemplate("digit", "3", [[0.15,0.15],[0.55,0],[0.85,0.2],[0.6,0.48],[0.35,0.5],[0.65,0.52],[0.9,0.75],[0.55,1],[0.15,0.85]]),
  makeTemplate("digit", "4", [[0.25,0],[0.15,0.6],[0.9,0.6],[0.7,0.6],[0.7,0.1],[0.7,1]]),
  makeTemplate("digit", "4", [[0.7,0],[0.15,0.65],[0.9,0.65]]),
  makeTemplate("digit", "5", [[0.85,0],[0.2,0],[0.2,0.45],[0.65,0.45],[0.9,0.7],[0.6,1],[0.15,0.88]]),
  makeTemplate("digit", "6", [[0.75,0.05],[0.3,0.2],[0.1,0.6],[0.25,0.95],[0.7,0.95],[0.9,0.7],[0.65,0.48],[0.2,0.6]]),
  makeTemplate("digit", "7", [[0.1,0],[0.9,0],[0.45,0.5],[0.3,1]]),
  makeTemplate("digit", "8", [[0.5,0.5],[0.2,0.25],[0.5,0],[0.8,0.25],[0.5,0.5],[0.15,0.78],[0.5,1],[0.85,0.78],[0.5,0.5]]),
  makeTemplate("digit", "9", [[0.85,0.25],[0.5,0],[0.15,0.25],[0.3,0.52],[0.8,0.42],[0.8,0.98]]),

  // Uppercase letters A-Z (clean unistroke gestures)
  makeTemplate("letter", "A", [[0.1,1],[0.5,0],[0.9,1]]),
  makeTemplate("letter", "B", [[0.15,0],[0.15,1],[0.2,0.05],[0.75,0.15],[0.75,0.45],[0.2,0.5],[0.85,0.6],[0.85,0.9],[0.15,1]]),
  makeTemplate("letter", "C", [[0.85,0.18],[0.5,0],[0.15,0.25],[0.12,0.55],[0.2,0.85],[0.5,1],[0.88,0.85]]),
  makeTemplate("letter", "D", [[0.15,0],[0.15,1],[0.7,0.85],[0.9,0.5],[0.7,0.15],[0.15,0]]),
  makeTemplate("letter", "E", [[0.85,0.05],[0.2,0.05],[0.15,0.48],[0.7,0.5],[0.15,0.52],[0.2,0.95],[0.88,0.95]]),
  makeTemplate("letter", "F", [[0.85,0.05],[0.2,0.05],[0.2,1]]),
  makeTemplate("letter", "G", [[0.85,0.18],[0.5,0],[0.15,0.25],[0.15,0.8],[0.5,1],[0.88,0.8],[0.88,0.55],[0.55,0.55]]),
  makeTemplate("letter", "H", [[0.15,0],[0.15,1],[0.15,0.5],[0.85,0.5],[0.85,1]]),
  makeTemplate("letter", "I", [[0.5,0],[0.5,1]]),
  makeTemplate("letter", "J", [[0.75,0],[0.75,0.78],[0.45,1],[0.15,0.8]]),
  makeTemplate("letter", "K", [[0.15,0],[0.15,1],[0.2,0.5],[0.85,0.05],[0.25,0.5],[0.88,1]]),
  makeTemplate("letter", "L", [[0.2,0],[0.2,0.95],[0.88,0.95]]),
  makeTemplate("letter", "M", [[0.1,1],[0.2,0],[0.5,0.65],[0.8,0],[0.9,1]]),
  makeTemplate("letter", "N", [[0.15,1],[0.15,0],[0.85,1],[0.85,0]]),
  makeTemplate("letter", "O", [[0.5,0],[0.12,0.3],[0.12,0.7],[0.5,1],[0.88,0.7],[0.88,0.3],[0.5,0]]),
  makeTemplate("letter", "P", [[0.18,1],[0.18,0],[0.78,0.08],[0.82,0.38],[0.2,0.52]]),
  makeTemplate("letter", "Q", [[0.5,0],[0.12,0.3],[0.12,0.7],[0.5,1],[0.88,0.7],[0.88,0.3],[0.5,0],[0.6,0.7],[0.95,1]]),
  makeTemplate("letter", "R", [[0.18,1],[0.18,0],[0.78,0.08],[0.78,0.42],[0.2,0.5],[0.85,1]]),
  makeTemplate("letter", "S", [[0.82,0.15],[0.45,0],[0.15,0.22],[0.5,0.5],[0.85,0.75],[0.5,1],[0.12,0.85]]),
  makeTemplate("letter", "T", [[0.1,0.05],[0.9,0.05],[0.5,0.05],[0.5,1]]),
  makeTemplate("letter", "U", [[0.15,0],[0.18,0.75],[0.5,1],[0.82,0.75],[0.85,0]]),
  makeTemplate("letter", "V", [[0.1,0],[0.5,1],[0.9,0]]),
  makeTemplate("letter", "W", [[0.08,0],[0.3,1],[0.5,0.35],[0.7,1],[0.92,0]]),
  makeTemplate("letter", "X", [[0.12,0],[0.88,1],[0.5,0.5],[0.88,0],[0.12,1]]),
  makeTemplate("letter", "Y", [[0.15,0],[0.5,0.5],[0.85,0],[0.5,0.5],[0.5,1]]),
  makeTemplate("letter", "Z", [[0.12,0.05],[0.88,0.05],[0.12,0.95],[0.88,0.95]]),
];

function pathDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += dist(a[i], b[i]);
  }
  return sum / a.length;
}

function recognizeGlyph(pts, box, allowDigits, allowLetters) {
  if (!allowDigits && !allowLetters) return null;
  const maxDim = Math.max(box.w, box.h);
  // Ignore tiny taps and overly huge strokes, and ignore wide horizontal underlines
  if (maxDim < 0.015 || maxDim > 0.16) return null;
  if (box.w > box.h * 3.2) return null;

  const candidate = normalizeGlyphPoints(pts);
  let best = null;
  let bestDist = Infinity;

  for (const tpl of GLYPH_TEMPLATES) {
    if (tpl.kind === "digit" && !allowDigits) continue;
    if (tpl.kind === "letter" && !allowLetters) continue;
    // Aspect guard for vertical narrow strokes (1 / I) vs wide shapes
    if ((tpl.text === "1" || tpl.text === "I") && box.w > box.h * 0.55) continue;

    const d = pathDistance(candidate, tpl.pts);
    if (d < bestDist) {
      bestDist = d;
      best = tpl;
    }
  }

  if (!best) return null;
  // Max normalized distance is ~sqrt(2) = 1.414; threshold ~0.26 => confidence >= 0.81
  const score = 1 - bestDist / 0.85;
  if (score < 0.68) return null;

  return {
    kind: "glyph",
    text: best.text,
    score,
    x: box.minX,
    y: box.minY,
    w: box.w,
    h: box.h,
  };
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
 * - { kind: "glyph", text: "A"|"7", x, y, w, h }
 * - null (keep as freehand smooth ink)
 */
export function recognizeStroke(rawPoints, prefs, aspectRatio = 1) {
  if (!rawPoints || rawPoints.length < 4 || !prefs) return null;
  const wantShapes = !!prefs.recognizeShapes;
  const wantDigits = !!prefs.recognizeDigits;
  const wantLetters = !!prefs.recognizeLetters;
  if (!wantShapes && !wantDigits && !wantLetters) return null;

  const pts = toIsotropicPoints(rawPoints, aspectRatio);
  const box = getBBox(pts);
  const maxDim = Math.max(box.w, box.h);
  const isHorizontalUnderline = box.w > box.h * 3.2 && box.w > 0.04;

  // Compact handwriting size prioritizes digits/letters unless it's a clear horizontal underline
  if ((wantDigits || wantLetters) && maxDim <= 0.095 && !isHorizontalUnderline) {
    const glyph = recognizeGlyph(pts, box, wantDigits, wantLetters);
    if (glyph) return unscaleResult(glyph, aspectRatio);
  }

  if (wantShapes) {
    const shape = recognizeShape(pts, box);
    if (shape) return unscaleResult(shape, aspectRatio);
  }

  if (wantDigits || wantLetters) {
    return unscaleResult(recognizeGlyph(pts, box, wantDigits, wantLetters), aspectRatio);
  }
  return null;
}
