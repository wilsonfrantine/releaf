/** Zero-dependency Node unit tests for ReadContextMenuController pure positioning & context helpers. */

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_JS = path.resolve(__dirname, "../../web/js");

const lsMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
globalThis.document = {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  documentElement: { dataset: {}, style: { setProperty() {} } },
};
globalThis.window = globalThis;
globalThis.matchMedia = () => ({ matches: false });

const { clampContextMenuPosition, resolveReadContextKind } = await import(
  pathToFileURL(path.join(WEB_JS, "read-context-menu.js")).href
);

// 1. clampContextMenuPosition
assert.deepEqual(
  clampContextMenuPosition(120, 140, 240, 260, 1280, 800),
  { left: 120, top: 140 }
);
assert.deepEqual(
  clampContextMenuPosition(1200, 720, 240, 260, 1280, 800),
  { left: 960, top: 460 }
);
assert.deepEqual(
  clampContextMenuPosition(4, 4, 240, 260, 250, 270, 10),
  { left: 10, top: 10 }
);

// 2. resolveReadContextKind
assert.deepEqual(
  resolveReadContextKind({ hasSelection: true, annotId: "a1", hasPageSlot: true, isReflow: false }),
  { kind: "selection", canPlaceNote: false }
);
assert.deepEqual(
  resolveReadContextKind({ hasSelection: false, annotId: "a1", hasPageSlot: true, isReflow: false }),
  { kind: "annotation", canPlaceNote: false }
);
assert.deepEqual(
  resolveReadContextKind({ hasSelection: false, annotId: null, hasPageSlot: true, isReflow: false }),
  { kind: "page", canPlaceNote: true }
);
assert.deepEqual(
  resolveReadContextKind({ hasSelection: false, annotId: null, hasPageSlot: true, isReflow: true }),
  { kind: "page", canPlaceNote: false }
);
assert.deepEqual(
  resolveReadContextKind({ hasSelection: false, annotId: null, hasPageSlot: false, isReflow: false }),
  { kind: "page", canPlaceNote: false }
);

console.log("read_context_menu.test.mjs: all assertions passed");
