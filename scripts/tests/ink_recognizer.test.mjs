/** Zero-dependency Node unit tests for ink smoothing and geometric shape recognition. */

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_JS = path.resolve(__dirname, "../../web/js");

const { smoothPoints, recognizeShapeOnly, recognizeStroke } = await import(
  pathToFileURL(path.join(WEB_JS, "ink-recognizer.js")).href
);

function samplePolyline(vertices, stepsPerEdge = 10, jitter = 0) {
  const pts = [];
  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[i];
    const b = vertices[i + 1];
    for (let s = 0; s < stepsPerEdge; s++) {
      const t = s / stepsPerEdge;
      const noise = jitter ? Math.sin((i * stepsPerEdge + s) * 2.3) * jitter : 0;
      pts.push({
        x: a.x + (b.x - a.x) * t + noise,
        y: a.y + (b.y - a.y) * t - noise * 0.7,
      });
    }
  }
  pts.push(vertices[vertices.length - 1]);
  return pts;
}

function sampleEllipse(cx, cy, rx, ry, n = 48, jitter = 0) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const j = jitter ? Math.sin(i * 3.1) * jitter : 0;
    pts.push({
      x: cx + (rx + j) * Math.cos(a),
      y: cy + (ry - j * 0.6) * Math.sin(a),
    });
  }
  return pts;
}

// 1. Square starting from corner -> rect (NOT ellipse)
const squareCorner = samplePolyline(
  [
    { x: 0.2, y: 0.2 },
    { x: 0.5, y: 0.2 },
    { x: 0.5, y: 0.5 },
    { x: 0.2, y: 0.5 },
    { x: 0.2, y: 0.2 },
  ],
  12,
  0.004
);
const resSqCorner = recognizeShapeOnly(squareCorner, 1);
assert.equal(resSqCorner?.shape, "rect", `expected corner square to be rect, got ${resSqCorner?.shape}`);

// 2. Square starting mid-edge on A4 aspect ratio -> rect (NOT ellipse)
const squareMidEdge = samplePolyline(
  [
    { x: 0.35, y: 0.2 },
    { x: 0.55, y: 0.2 },
    { x: 0.55, y: 0.35 },
    { x: 0.15, y: 0.35 },
    { x: 0.15, y: 0.2 },
    { x: 0.35, y: 0.2 },
  ],
  10,
  0.003
);
const resSqMid = recognizeShapeOnly(squareMidEdge, 1.414);
assert.equal(resSqMid?.shape, "rect", `expected mid-edge rectangle to be rect, got ${resSqMid?.shape}`);

// 3. Circle & Ellipse -> ellipse
const circlePts = sampleEllipse(0.5, 0.5, 0.15, 0.15, 48, 0.004);
const resCircle = recognizeShapeOnly(circlePts, 1);
assert.equal(resCircle?.shape, "ellipse", `expected circle to be ellipse, got ${resCircle?.shape}`);

const ellipseA4 = sampleEllipse(0.5, 0.4, 0.18, 0.08, 48, 0.003);
const resEllipse = recognizeShapeOnly(ellipseA4, 1.414);
assert.equal(resEllipse?.shape, "ellipse", `expected ellipse to be ellipse, got ${resEllipse?.shape}`);

// 4. Triangle (corner-start and mid-edge start) -> triangle
const triPts = samplePolyline(
  [
    { x: 0.3, y: 0.5 },
    { x: 0.5, y: 0.2 },
    { x: 0.7, y: 0.5 },
    { x: 0.3, y: 0.5 },
  ],
  10,
  0.003
);
const resTri = recognizeShapeOnly(triPts, 1);
assert.equal(resTri?.shape, "triangle", `expected triangle, got ${resTri?.shape}`);

// 5. Straight line & single-stroke arrow
const linePts = samplePolyline(
  [
    { x: 0.1, y: 0.4 },
    { x: 0.6, y: 0.41 },
  ],
  16,
  0.002
);
assert.equal(recognizeShapeOnly(linePts, 1)?.shape, "line");

const arrowPts = [
  ...samplePolyline(
    [
      { x: 0.1, y: 0.5 },
      { x: 0.5, y: 0.5 },
    ],
    14
  ),
  ...samplePolyline(
    [
      { x: 0.5, y: 0.5 },
      { x: 0.43, y: 0.44 },
    ],
    5
  ).slice(1),
];
assert.equal(recognizeShapeOnly(arrowPts, 1)?.shape, "arrow");

// 6. Mouse smoothing reduces high-frequency jitter while keeping endpoints
const noisyLine = [];
for (let i = 0; i <= 40; i++) {
  const x = 0.1 + (i / 40) * 0.5;
  const jitterY = i === 0 || i === 40 ? 0 : (i % 2 === 0 ? 1 : -1) * 0.006;
  noisyLine.push({ x, y: 0.5 + jitterY });
}
const smoothedMouse = smoothPoints(noisyLine, 2, { pointerType: "mouse" });
assert.deepEqual(smoothedMouse[0], noisyLine[0]);
assert.deepEqual(smoothedMouse[smoothedMouse.length - 1], noisyLine[noisyLine.length - 1]);
const maxDev = Math.max(...smoothedMouse.map((p) => Math.abs(p.y - 0.5)));
assert.ok(maxDev < 0.0025, `expected mouse smoothing to dampen jitter (< 0.0025), got ${maxDev}`);

// 7. Digits/letters recognition is discontinued (legacy prefs ignored)
const resNoShapes = recognizeStroke(squareCorner, {
  recognizeShapes: false,
  recognizeDigits: true,
  recognizeLetters: true,
});
assert.equal(resNoShapes, null);
assert.equal(recognizeStroke(squareCorner, { recognizeShapes: true })?.shape, "rect");

console.log("ink_recognizer.test.mjs OK");
