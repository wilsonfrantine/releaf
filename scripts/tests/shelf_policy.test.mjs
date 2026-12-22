/** Unit tests for Shelf x Recents policy (pure functions). */

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mod = await import(pathToFileURL(path.resolve(__dirname, "../../web/js/shelf-policy.js")).href);
const {
  isInShelf,
  hasUserContent,
  shouldAutoPromote,
  applyAutoPromotion,
  initialShelfState,
  sortEvictionCandidates,
  allowsAutoCloudUpload,
  selectRecentsMaintenance,
  mergeShelfState,
  mergeUserCategory,
  selectRecentsStripItems,
  partitionShelfAndRecents,
  scoreShelfCandidate,
  pickShelfSuggestionCandidate,
} = mod;

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

// Legacy records belong to the shelf
assert.equal(isInShelf({ key: "a" }), true);
assert.equal(isInShelf({ key: "a", inShelf: false }), false);
assert.equal(allowsAutoCloudUpload({ key: "a" }), true);
assert.equal(allowsAutoCloudUpload({ key: "a", inShelf: false }), false);

// New record state follows the showRecents preference
assert.equal(initialShelfState({ showRecents: false, now: 5 }).inShelf, true);
assert.deepEqual(initialShelfState({ showRecents: true, now: 5 }), { inShelf: false, inShelfUpdatedAt: 5 });

// Engagement and auto promotion
assert.equal(hasUserContent({ annotCount: 2 }), true);
assert.equal(hasUserContent({ docNote: "  " }), false);
assert.equal(shouldAutoPromote({ inShelf: false, annotCount: 1 }), true);
assert.equal(shouldAutoPromote({ inShelf: false, hasFile: true, pinned: true }), true);
assert.equal(shouldAutoPromote({ inShelf: false }), false);
assert.equal(shouldAutoPromote({ inShelf: true, annotCount: 3 }), false);
assert.equal(shouldAutoPromote({ inShelf: false, annotCount: 1, shelfPromoteDeclined: true }), false);
const promoted = applyAutoPromotion({ key: "k", inShelf: false, annotCount: 1 }, 99);
assert.equal(promoted.inShelf, true);
assert.equal(promoted.inShelfUpdatedAt, 99);
assert.equal(applyAutoPromotion({ key: "k" }), null);

// Eviction order: outside shelf first (oldest first), then shelf
const order = sortEvictionCandidates([
  { key: "shelfOld", lastOpenedAt: 1 },
  { key: "outNew", inShelf: false, lastOpenedAt: 50 },
  { key: "outOld", inShelf: false, lastOpenedAt: 10 },
  { key: "shelfNew", lastOpenedAt: 40 },
]).map((x) => x.key);
assert.deepEqual(order, ["outOld", "outNew", "shelfOld", "shelfNew"]);

// Recents maintenance: 30 items / 60 days; engaged items promoted; shelf never touched
const items = [];
for (let i = 0; i < 35; i++) items.push({ key: `r${i}`, inShelf: false, lastOpenedAt: NOW - i * 1000 });
items.push({ key: "old", inShelf: false, lastOpenedAt: NOW - 61 * DAY });
items.push({ key: "oldNotes", inShelf: false, lastOpenedAt: NOW - 90 * DAY, annotCount: 2 });
items.push({ key: "oldDeclined", inShelf: false, lastOpenedAt: NOW - 90 * DAY, annotCount: 2, shelfPromoteDeclined: true });
items.push({ key: "shelfAncient", lastOpenedAt: NOW - 400 * DAY });
const res = selectRecentsMaintenance(items, { now: NOW });
const expired = res.expire.map((x) => x.key);
assert.ok(expired.includes("old"));
assert.ok(expired.includes("r34") && expired.includes("r30") && !expired.includes("r5"));
assert.ok(!expired.includes("oldNotes") && !expired.includes("oldDeclined") && !expired.includes("shelfAncient"));
assert.deepEqual(res.promote.map((x) => x.key), ["oldNotes"]);
assert.equal(selectRecentsMaintenance(items, { now: NOW, protectKey: "old" }).expire.some((x) => x.key === "old"), false);

// Shelf-state merge: latest change wins; tie keeps in shelf; missing field ignored
assert.deepEqual(mergeShelfState({ key: "a" }, { key: "a" }), {});
assert.equal(mergeShelfState({ inShelf: false, inShelfUpdatedAt: 5 }, { inShelf: true, inShelfUpdatedAt: 9 }).inShelf, true);
assert.equal(mergeShelfState({ inShelf: true, inShelfUpdatedAt: 9 }, { inShelf: false, inShelfUpdatedAt: 5 }).inShelf, true);
assert.equal(mergeShelfState({ inShelf: true, inShelfUpdatedAt: 3 }, { inShelf: false, inShelfUpdatedAt: 7 }).inShelf, false);
assert.equal(mergeShelfState({ inShelf: false, inShelfUpdatedAt: 4 }, { inShelf: true, inShelfUpdatedAt: 4 }).inShelf, true);
assert.equal(mergeShelfState({ inShelf: false, inShelfUpdatedAt: 4 }, { key: "a" }).inShelf, false);
assert.equal(mergeShelfState({ key: "a" }, { inShelf: false, inShelfUpdatedAt: 4 }).inShelf, false);

// User category merge
const u = (cat, ts) => ({ docCategory: cat, docCategorySource: "user", docCategoryUpdatedAt: ts });
assert.deepEqual(mergeUserCategory({ docCategory: "reading", docCategorySource: "auto" }, {}), {});
assert.equal(mergeUserCategory({ docCategorySource: "auto" }, u("document", 5)).docCategory, "document");
assert.equal(mergeUserCategory(u("reading", 9), u("document", 5)).docCategory, undefined);
assert.equal(mergeUserCategory(u("reading", 3), u("document", 5)).docCategory, "document");
assert.equal(mergeUserCategory(u("reading", 3), u("article", 8)).docCategory, "article");

// Recents strip ordering and limit (includes both shelf and non-shelf items)
const stripSource = Array.from({ length: 14 }, (_, i) => ({
  key: `s${i}`,
  inShelf: i % 2 === 0,
  lastOpenedAt: i * 100,
}));
const strip = selectRecentsStripItems(stripSource, { limit: 10 });
assert.equal(strip.length, 10);
assert.equal(strip[0].key, "s13");
assert.equal(strip[9].key, "s4");

// Partitioning shelf vs recents-only respects showRecents toggle
const mixed = [
  { key: "legacy" },
  { key: "saved", inShelf: true },
  { key: "recent", inShelf: false },
];
const partOn = partitionShelfAndRecents(mixed, { showRecents: true });
assert.deepEqual(partOn.shelfItems.map((x) => x.key), ["legacy", "saved"]);
assert.deepEqual(partOn.recentsOnly.map((x) => x.key), ["recent"]);
const partOff = partitionShelfAndRecents(mixed, { showRecents: false });
assert.deepEqual(partOff.shelfItems.map((x) => x.key), ["legacy", "saved", "recent"]);
assert.deepEqual(partOff.recentsOnly, []);

// Layer-1 suggestion scoring (pure local heuristic)
const epubScore = scoreShelfCandidate({ kind: "epub", name: "ensaio.epub", pageCount: 1 });
assert.equal(epubScore.suggest, true);
assert.ok(epubScore.confidence >= 0.55);

const longPdfScore = scoreShelfCandidate({
  kind: "pdf",
  name: "manual_arquitetura.pdf",
  pageCount: 42,
  hasOutline: true,
  size: 3 * 1024 * 1024,
});
assert.equal(longPdfScore.suggest, true);
assert.ok(longPdfScore.reasons.length >= 2);

const boletoScore = scoreShelfCandidate({
  kind: "pdf",
  name: "boleto_energia_dezembro.pdf",
  pageCount: 2,
  size: 60 * 1024,
});
assert.equal(boletoScore.suggest, false);
assert.equal(boletoScore.confidence, 0);

const shortMdScore = scoreShelfCandidate({ kind: "md", name: "rascunho.md", pageCount: 1 });
assert.equal(shortMdScore.suggest, false);

// Single-item suggestion picker respects shelf state, dismissal, and preferredKey
const sugItems = [
  { key: "inShelfBook", kind: "epub", inShelf: true, lastOpenedAt: 900 },
  { key: "dismissedBook", kind: "epub", inShelf: false, shelfSuggestionDismissed: true, lastOpenedAt: 850 },
  { key: "boleto", kind: "pdf", name: "recibo_aluguel.pdf", pageCount: 1, inShelf: false, lastOpenedAt: 800 },
  { key: "olderBook", kind: "pdf", pageCount: 50, hasOutline: true, inShelf: false, lastOpenedAt: 200 },
  { key: "newerBook", kind: "epub", inShelf: false, lastOpenedAt: 500 },
];
assert.equal(pickShelfSuggestionCandidate(sugItems)?.item.key, "newerBook");
assert.equal(pickShelfSuggestionCandidate(sugItems, { preferredKey: "olderBook" })?.item.key, "olderBook");
assert.equal(pickShelfSuggestionCandidate(sugItems.slice(0, 3)), null);

// Library tab preferences and migration from legacy recentsOpen flag
const stateMod = await import(pathToFileURL(path.resolve(__dirname, "../../web/js/state.js")).href);
const { DEFAULT_LIBRARY_PREFS, LIB_TABS, loadLibraryPrefs } = stateMod;
assert.deepEqual(LIB_TABS, ["shelf", "recents"]);
assert.equal(DEFAULT_LIBRARY_PREFS.activeTab, "shelf");

const prevLocalStorage = globalThis.localStorage;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
try {
  assert.equal(loadLibraryPrefs().activeTab, "shelf");
  store.set("releaf-library-prefs", JSON.stringify({ recentsOpen: true }));
  assert.equal(loadLibraryPrefs().activeTab, "recents");
  store.set("releaf-library-prefs", JSON.stringify({ activeTab: "recents" }));
  assert.equal(loadLibraryPrefs().activeTab, "recents");
  store.set("releaf-library-prefs", JSON.stringify({ activeTab: "invalido" }));
  assert.equal(loadLibraryPrefs().activeTab, "shelf");
} finally {
  if (prevLocalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = prevLocalStorage;
}

console.log("shelf_policy.test.mjs: ok");
