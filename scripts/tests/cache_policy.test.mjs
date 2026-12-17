/** Zero-dependency Node unit tests for local & cloud cache eviction simulators and LibraryController confirmation policy. */

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_JS = path.resolve(__dirname, "../../web/js");

const stores = new Map();
const lsMap = new Map();
const mockQuota = 2 * 1024 * 1024 * 1024;

function makeReq(executor) {
  const req = { result: undefined, onsuccess: null, onerror: null };
  queueMicrotask(() => {
    try {
      req.result = executor();
      req.onsuccess?.({ target: req });
    } catch (err) {
      req.error = err;
      req.onerror?.({ target: req });
    }
  });
  return req;
}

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
globalThis.requestAnimationFrame = (fn) => queueMicrotask(fn);
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    storage: {
      persisted: async () => true,
      persist: async () => true,
      estimate: async () => ({ usage: 0, quota: mockQuota }),
    },
  },
});
globalThis.indexedDB = {
  open() {
    const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
    const db = {
      objectStoreNames: { contains: (name) => stores.has(name) },
      createObjectStore: (name) => stores.set(name, new Map()),
      transaction(storeName) {
        const tx = { oncomplete: null, onerror: null };
        const map = stores.get(storeName);
        queueMicrotask(() => tx.oncomplete?.());
        return {
          get oncomplete() { return tx.oncomplete; },
          set oncomplete(fn) { tx.oncomplete = fn; },
          get onerror() { return tx.onerror; },
          set onerror(fn) { tx.onerror = fn; },
          objectStore() {
            return {
              get: (k) => makeReq(() => map.get(k)),
              put: (v, k) => makeReq(() => { map.set(k, v); return k; }),
              delete: (k) => makeReq(() => { map.delete(k); }),
              clear: () => makeReq(() => { map.clear(); }),
              count: (k) => makeReq(() => (map.has(k) ? 1 : 0)),
              getAll: () => makeReq(() => [...map.values()]),
            };
          },
        };
      },
    };
    queueMicrotask(() => {
      req.result = db;
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const { LibraryController, simulateLocalCacheImpact } = await import(
  pathToFileURL(path.join(WEB_JS, "library.js")).href
);
const { simulateCloudCacheImpact } = await import(
  pathToFileURL(path.join(WEB_JS, "cloud-sync.js")).href
);
const { S } = await import(pathToFileURL(path.join(WEB_JS, "state.js")).href);
const storage = await import(pathToFileURL(path.join(WEB_JS, "storage.js")).href);

const MB = 1024 * 1024;

// 1. simulateLocalCacheImpact tests
{
  const items = [
    { key: "k1", hasFile: true, pinned: true, size: 150 * MB, lastOpenedAt: 100 },
    { key: "k2", hasFile: true, pinned: false, size: 120 * MB, lastOpenedAt: 200 },
    { key: "k3", hasFile: true, pinned: false, size: 100 * MB, lastOpenedAt: 300 },
  ];

  // Fits cleanly without eviction
  const clean = simulateLocalCacheImpact({
    items,
    neededBytes: 80 * MB,
    configuredCapBytes: 500 * MB,
    quotaBytes: 2048 * MB,
    singleFileAutoCapBytes: 100 * MB,
  });
  assert.equal(clean.fitsInCap, true);
  assert.equal(clean.exceedsSingleAutoCap, false);
  assert.equal(clean.wouldEvict, false);
  assert.equal(clean.evictedItems.length, 0);

  // Exceeds singleFileAutoCapBytes even though it fits cleanly
  const bigSingle = simulateLocalCacheImpact({
    items,
    neededBytes: 120 * MB,
    configuredCapBytes: 500 * MB,
    quotaBytes: 2048 * MB,
    singleFileAutoCapBytes: 100 * MB,
  });
  assert.equal(bigSingle.fitsInCap, true);
  assert.equal(bigSingle.exceedsSingleAutoCap, true);
  assert.equal(bigSingle.wouldEvict, false);

  // Requires LRU eviction of k2 (oldest unpinned), skipping pinned k1
  const evict = simulateLocalCacheImpact({
    items,
    neededBytes: 200 * MB,
    configuredCapBytes: 500 * MB,
    quotaBytes: 2048 * MB,
    singleFileAutoCapBytes: 100 * MB,
  });
  assert.equal(evict.fitsInCap, true);
  assert.equal(evict.wouldEvict, true);
  assert.deepEqual(evict.evictedItems.map((x) => x.key), ["k2"]);
  assert.equal(evict.evictedBytes, 120 * MB);

  // File exceeds cap -> fitsInCap false and does NOT suggest evicting small books
  const tooBig = simulateLocalCacheImpact({
    items,
    neededBytes: 1200 * MB,
    configuredCapBytes: 500 * MB,
    quotaBytes: 2048 * MB,
  });
  assert.equal(tooBig.fitsInCap, false);
  assert.equal(tooBig.fitsWithinBudget, false);
  assert.equal(tooBig.evictedItems.length, 0);

  // Pinned items consume too much space -> fitsInCap false
  const blockedByPinned = simulateLocalCacheImpact({
    items: [{ key: "p1", hasFile: true, pinned: true, size: 420 * MB, lastOpenedAt: 10 }],
    neededBytes: 120 * MB,
    configuredCapBytes: 500 * MB,
    quotaBytes: 2048 * MB,
  });
  assert.equal(blockedByPinned.fitsInCap, false);
  assert.equal(blockedByPinned.fitsWithinBudget, true);
}

// 2. simulateCloudCacheImpact tests
{
  const items = [
    { key: "c1", cloudAppFile: { provider: "onedrive", size: 300 * MB, pinnedInCloud: true }, lastOpenedAt: 50 },
    { key: "c2", cloudAppFile: { provider: "onedrive", size: 400 * MB, pinnedInCloud: false }, lastOpenedAt: 100 },
    { key: "c3", cloudAppFile: { provider: "onedrive", size: 400 * MB, pinnedInCloud: false }, lastOpenedAt: 200 },
    { key: "g1", cloudAppFile: { provider: "gdrive", size: 900 * MB, pinnedInCloud: false }, lastOpenedAt: 10 },
  ];

  // Unlimited budget
  const unlim = simulateCloudCacheImpact({ items, provider: "onedrive", neededBytes: 1500 * MB, budgetMb: 0 });
  assert.equal(unlim.ok, true);
  assert.equal(unlim.wouldEvict, false);

  // Exceeds budget
  const over = simulateCloudCacheImpact({ items, provider: "onedrive", neededBytes: 2500 * MB, budgetMb: 2048 });
  assert.equal(over.ok, false);
  assert.equal(over.reason, "file-exceeds-budget");

  // Evicts c2 + c3 (ignores g1 on another provider and pinned c1)
  const evictCloud = simulateCloudCacheImpact({
    items,
    provider: "onedrive",
    neededBytes: 1400 * MB,
    budgetMb: 2048,
    autoEvict: true,
  });
  assert.equal(evictCloud.ok, true);
  assert.equal(evictCloud.wouldEvict, true);
  assert.deepEqual(evictCloud.evictedItems.map((x) => x.key), ["c2", "c3"]);
  assert.equal(evictCloud.evictedBytes, 800 * MB);

  // autoEvict=false rejects cleanly
  const noEvict = simulateCloudCacheImpact({
    items,
    provider: "onedrive",
    neededBytes: 1200 * MB,
    budgetMb: 2048,
    autoEvict: false,
  });
  assert.equal(noEvict.ok, false);
  assert.equal(noEvict.reason, "budget-exceeded");
}

// 3. Interactive LibraryController defers eviction/oversized auto-cache to confirmation
{
  S.libraryPrefs.autoSave = true;
  S.libraryPrefs.cacheMaxMb = 250;
  const confirmCalls = [];
  const lib = new LibraryController({
    onConfirmCacheSave: async (info) => {
      confirmCalls.push(info);
      return true;
    },
  });
  await lib.init();

  const small1 = new File([new Uint8Array(16)], "small1.pdf", { type: "application/pdf" });
  Object.defineProperty(small1, "size", { value: 40 * MB });
  const r1 = await lib.recordOpenedDocument({
    file: small1,
    contentId: "fp:c-small1",
    name: "small1.pdf",
    size: small1.size,
    pageCount: 10,
    isReflow: false,
  });
  assert.equal(r1.hasFile, true);
  assert.equal(r1.needsCacheConfirm, false);

  // A 120 MB file (> singleFileAutoCapBytes) must NOT auto-cache silently when interactive
  const big = new File([new Uint8Array(16)], "big.pdf", { type: "application/pdf" });
  Object.defineProperty(big, "size", { value: 120 * MB });
  const rBig = await lib.recordOpenedDocument({
    file: big,
    contentId: "fp:c-big",
    name: "big.pdf",
    size: big.size,
    pageCount: 100,
    isReflow: false,
  });
  assert.equal(rBig.hasFile, false);
  assert.equal(rBig.needsCacheConfirm, true);
  assert.equal(await storage.idbHasLibraryFile("fp:c-big"), false);

  // Explicit saveEntryFileCache persists it
  const saved = await lib.saveEntryFileCache("fp:c-big", big, { pinned: false });
  assert.equal(saved.ok, true);
  assert.equal(await storage.idbHasLibraryFile("fp:c-big"), true);
}

console.log("cache_policy.test.mjs: all assertions passed");
