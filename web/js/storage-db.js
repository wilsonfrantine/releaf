/** IndexedDB core layer for Releaf (schema, hashing, CRUD, tombstones, handles, drafts, migration). */

export const DB_NAME = "releaf-db";
export const DB_VERSION = 6;
export const STORE_ANNOTS = "annotations";
export const STORE_READING = "readingState";
export const STORE_LIB_META = "libraryMeta";
export const STORE_LIB_FILES = "libraryFiles";
export const STORE_BOOKMARKS = "bookmarks";
export const STORE_FILE_HANDLES = "fileHandles";
export const STORE_TOMBSTONES = "tombstones";
export const STORE_DRAFTS = "editorDrafts";
export const TOMBSTONE_MAX_AGE_MS = 90 * 86400_000;

let dbPromise = null;

const FINGERPRINT_SLICE = 65536;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(bytes) {
  const len = bytes.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, "0"))
    .join("");
}

async function sha256(uint8) {
  if (globalThis.crypto?.subtle?.digest) {
    try {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", uint8);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      // Fall back to pure-JS SHA-256 if subtle fails
    }
  }
  return sha256Hex(uint8);
}

export async function computeFileFingerprint(file) {
  if (!file || typeof file.slice !== "function") return null;
  try {
    const size = file.size || 0;
    const headPromise = file.slice(0, Math.min(size, FINGERPRINT_SLICE)).arrayBuffer();
    const tailPromise =
      size > FINGERPRINT_SLICE
        ? file.slice(Math.max(FINGERPRINT_SLICE, size - FINGERPRINT_SLICE), size).arrayBuffer()
        : Promise.resolve(new ArrayBuffer(0));
    const [headBuf, tailBuf] = await Promise.all([headPromise, tailPromise]);
    const sizeBytes = new TextEncoder().encode(`:${size}`);
    const payload = new Uint8Array(headBuf.byteLength + tailBuf.byteLength + sizeBytes.byteLength);
    payload.set(new Uint8Array(headBuf), 0);
    payload.set(new Uint8Array(tailBuf), headBuf.byteLength);
    payload.set(sizeBytes, headBuf.byteLength + tailBuf.byteLength);
    const hex = await sha256(payload);
    return `fp:${hex.slice(0, 32)}`;
  } catch {
    return null;
  }
}

export function legacyDocKey(doc) {
  if (!doc) return null;
  return `${doc.name}::${doc.size}::${doc.pageCount}`;
}

export function docKey(doc) {
  if (!doc) return null;
  return doc.contentId || legacyDocKey(doc);
}

function openDb() {
  if (dbPromise) return dbPromise;
  if (!globalThis.indexedDB) {
    return Promise.resolve(null);
  }
  dbPromise = new Promise((resolve) => {
    try {
      const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_ANNOTS)) {
          db.createObjectStore(STORE_ANNOTS);
        }
        if (!db.objectStoreNames.contains(STORE_READING)) {
          db.createObjectStore(STORE_READING);
        }
        if (!db.objectStoreNames.contains(STORE_LIB_META)) {
          db.createObjectStore(STORE_LIB_META);
        }
        if (!db.objectStoreNames.contains(STORE_LIB_FILES)) {
          db.createObjectStore(STORE_LIB_FILES);
        }
        if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
          db.createObjectStore(STORE_BOOKMARKS);
        }
        if (!db.objectStoreNames.contains(STORE_FILE_HANDLES)) {
          db.createObjectStore(STORE_FILE_HANDLES);
        }
        if (!db.objectStoreNames.contains(STORE_TOMBSTONES)) {
          db.createObjectStore(STORE_TOMBSTONES);
        }
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
          db.createObjectStore(STORE_DRAFTS);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet(storeName, key) {
  const db = await openDb();
  if (!db || !key) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export async function idbSet(storeName, key, value) {
  const db = await openDb();
  if (!db || !key) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function lsReadJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function lsWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export async function idbLoadAnnotations(doc) {
  const key = docKey(doc);
  if (!key) return [];
  const fromIdb = await idbGet(STORE_ANNOTS, key);
  if (Array.isArray(fromIdb)) {
    return fromIdb;
  }

  const legacy = legacyDocKey(doc);
  if (legacy && legacy !== key) {
    const fromLegacyIdb = await idbGet(STORE_ANNOTS, legacy);
    if (Array.isArray(fromLegacyIdb)) {
      await idbSet(STORE_ANNOTS, key, fromLegacyIdb);
      return fromLegacyIdb;
    }
  }

  // Migrate from localStorage keys if present.
  const candidates = [
    lsReadJson(`releaf-annots::${key}`),
    lsReadJson(`folio-annots::${key}`),
    ...(legacy && legacy !== key
      ? [lsReadJson(`releaf-annots::${legacy}`), lsReadJson(`folio-annots::${legacy}`)]
      : []),
  ];
  const found = candidates.find((c) => Array.isArray(c)) || [];
  if (found.length) {
    await idbSet(STORE_ANNOTS, key, found);
  }
  return found;
}

export async function idbSaveAnnotations(doc, list) {
  const key = docKey(doc);
  if (!key) return;
  const ok = await idbSet(STORE_ANNOTS, key, list);
  if (!ok) {
    lsWriteJson(`releaf-annots::${key}`, list);
  }
}

export async function idbLoadAllAnnotations() {
  return idbGetAllEntries(STORE_ANNOTS);
}

export async function idbLoadReadingState(doc) {
  const key = docKey(doc);
  if (!key) return null;
  const fromIdb = await idbGet(STORE_READING, key);
  if (fromIdb && typeof fromIdb.page === "number") {
    return fromIdb;
  }

  const legacy = legacyDocKey(doc);
  if (legacy && legacy !== key) {
    const fromLegacyIdb = await idbGet(STORE_READING, legacy);
    if (fromLegacyIdb && typeof fromLegacyIdb.page === "number") {
      await idbSet(STORE_READING, key, fromLegacyIdb);
      return fromLegacyIdb;
    }
  }

  const fromLs =
    lsReadJson(`releaf-reading::${key}`) ||
    (legacy && legacy !== key ? lsReadJson(`releaf-reading::${legacy}`) : null);
  if (fromLs && typeof fromLs.page === "number") {
    await idbSet(STORE_READING, key, fromLs);
    return fromLs;
  }
  return fromLs;
}

export async function idbSaveReadingState(doc, state) {
  const key = docKey(doc);
  if (!key) return;
  const ok = await idbSet(STORE_READING, key, state);
  if (!ok) {
    lsWriteJson(`releaf-reading::${key}`, state);
  }
}

export async function idbLoadBookmarks(doc) {
  const key = docKey(doc);
  if (!key) return [];
  const fromIdb = await idbGet(STORE_BOOKMARKS, key);
  if (Array.isArray(fromIdb)) {
    return fromIdb;
  }

  const legacy = legacyDocKey(doc);
  if (legacy && legacy !== key) {
    const fromLegacyIdb = await idbGet(STORE_BOOKMARKS, legacy);
    if (Array.isArray(fromLegacyIdb)) {
      await idbSet(STORE_BOOKMARKS, key, fromLegacyIdb);
      return fromLegacyIdb;
    }
  }

  const ls =
    lsReadJson(`releaf-bookmarks::${key}`) ||
    (legacy && legacy !== key ? lsReadJson(`releaf-bookmarks::${legacy}`) : null);
  if (Array.isArray(ls) && ls.length) {
    await idbSet(STORE_BOOKMARKS, key, ls);
    return ls;
  }
  return Array.isArray(ls) ? ls : [];
}

export async function idbSaveBookmarks(doc, list) {
  const key = docKey(doc);
  if (!key) return;
  const ok = await idbSet(STORE_BOOKMARKS, key, list);
  if (!ok) {
    lsWriteJson(`releaf-bookmarks::${key}`, list);
  }
}

export async function idbDelete(storeName, key) {
  const db = await openDb();
  if (!db || !key) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbGetAllValues(storeName) {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbClearStore(storeName) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbGetLibraryMeta(key) {
  if (!key) return null;
  return (await idbGet(STORE_LIB_META, key)) || null;
}

export async function idbSaveLibraryMeta(entry) {
  if (!entry?.key) return false;
  return idbSet(STORE_LIB_META, entry.key, entry);
}

export async function idbLoadDocNote(doc) {
  const key = docKey(doc);
  if (!key) return { text: "", updatedAt: 0 };
  let meta = await idbGetLibraryMeta(key);
  if (!meta) {
    const legacy = legacyDocKey(doc);
    if (legacy && legacy !== key) {
      meta = await idbGetLibraryMeta(legacy);
    }
  }
  return {
    text: typeof meta?.docNote === "string" ? meta.docNote : "",
    updatedAt: Number(meta?.docNoteUpdatedAt || 0),
  };
}

export async function idbSaveDocNote(doc, text) {
  const key = docKey(doc);
  if (!key) return { text: "", updatedAt: 0 };
  const cleanText = String(text || "");
  const updatedAt = Date.now();
  const existing = await idbGetLibraryMeta(key);
  const next = existing
    ? { ...existing, docNote: cleanText, docNoteUpdatedAt: updatedAt }
    : {
        key,
        name: doc?.name || "documento",
        title: doc?.title || doc?.name || "Documento",
        kind: doc?.isReflow ? doc.kind || "ebook" : "pdf",
        pageCount: doc?.pageCount || 1,
        annotCount: 0,
        lastOpenedAt: updatedAt,
        docNote: cleanText,
        docNoteUpdatedAt: updatedAt,
      };
  await idbSaveLibraryMeta(next);
  return { text: cleanText, updatedAt };
}

export async function idbListLibraryMeta() {
  const rows = await idbGetAllValues(STORE_LIB_META);
  return rows.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
}

export async function idbDeleteLibraryMeta(key) {
  return idbDelete(STORE_LIB_META, key);
}

export async function idbSaveLibraryFile(key, file) {
  if (!key || !file) return false;
  return idbSet(STORE_LIB_FILES, key, {
    blob: file,
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size || 0,
    savedAt: Date.now(),
  });
}

export async function idbLoadLibraryFile(key) {
  const rec = await idbGet(STORE_LIB_FILES, key);
  if (!rec?.blob) return null;
  try {
    return new File([rec.blob], rec.name || "documento", {
      type: rec.type || "application/octet-stream",
    });
  } catch {
    return rec.blob;
  }
}

export async function idbHasLibraryFile(key) {
  const db = await openDb();
  if (!db || !key) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_LIB_FILES, "readonly");
      const req = tx.objectStore(STORE_LIB_FILES).count(key);
      req.onsuccess = () => resolve((req.result || 0) > 0);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDeleteLibraryFile(key) {
  return idbDelete(STORE_LIB_FILES, key);
}

export async function wipeAllReleafData() {
  try {
    if (dbPromise) {
      const db = await dbPromise.catch(() => null);
      db?.close?.();
      dbPromise = null;
    }
  } catch {
    dbPromise = null;
  }

  if (typeof indexedDB !== "undefined") {
    await new Promise((resolve) => {
      try {
        const req = indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
        req.onblocked = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  const clearPrefixedStorage = (store) => {
    if (!store) return;
    try {
      const toRemove = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && (k.startsWith("releaf-") || k.startsWith("folio-"))) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) store.removeItem(k);
    } catch {
      // ignore restricted storage contexts
    }
  };
  if (typeof localStorage !== "undefined") clearPrefixedStorage(localStorage);
  if (typeof sessionStorage !== "undefined") clearPrefixedStorage(sessionStorage);

  if (typeof caches !== "undefined" && typeof caches.keys === "function") {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith("releaf-")).map((k) => caches.delete(k))
      );
    } catch {
      // ignore cache API errors
    }
  }
  return true;
}

export async function idbClearLibrary() {
  await Promise.all([
    idbClearStore(STORE_LIB_META),
    idbClearStore(STORE_LIB_FILES),
    idbClearStore(STORE_FILE_HANDLES),
  ]);
}

export function sanitizeDocKeyForFilename(key) {
  const clean = String(key || "doc")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 96);
  return clean || "doc";
}

export function tombstoneKey(kind, ...parts) {
  const flat = parts
    .flat()
    .filter((p) => p !== undefined && p !== null && p !== "")
    .map((p) => String(p));
  return `${kind}:${flat.join(":")}`;
}

export async function idbRecordTombstone(kind, keyOrParts, deletedAt = Date.now()) {
  const tKey = Array.isArray(keyOrParts)
    ? tombstoneKey(kind, ...keyOrParts)
    : tombstoneKey(kind, keyOrParts);
  const ts = Number(deletedAt) || Date.now();
  const prev = Number((await idbGet(STORE_TOMBSTONES, tKey)) || 0);
  if (ts > prev) {
    await idbSet(STORE_TOMBSTONES, tKey, ts);
  }
  return tKey;
}

export async function idbClearTombstone(kind, keyOrParts) {
  const tKey = Array.isArray(keyOrParts)
    ? tombstoneKey(kind, ...keyOrParts)
    : tombstoneKey(kind, keyOrParts);
  return idbDelete(STORE_TOMBSTONES, tKey);
}

export async function idbGetAllTombstones({ maxAgeMs = TOMBSTONE_MAX_AGE_MS } = {}) {
  const entries = await idbGetAllEntries(STORE_TOMBSTONES);
  const cutoff = maxAgeMs > 0 ? Date.now() - maxAgeMs : 0;
  const out = {};
  for (const { key, value } of entries) {
    const ts = Number(value || 0);
    if (!key || !Number.isFinite(ts) || ts <= 0) continue;
    if (cutoff > 0 && ts < cutoff) {
      idbDelete(STORE_TOMBSTONES, key);
      continue;
    }
    out[key] = ts;
  }
  return out;
}

export async function idbPutTombstones(map, { maxAgeMs = TOMBSTONE_MAX_AGE_MS } = {}) {
  if (!map || typeof map !== "object") return {};
  const existing = await idbGetAllTombstones({ maxAgeMs });
  const cutoff = maxAgeMs > 0 ? Date.now() - maxAgeMs : 0;
  for (const [key, rawTs] of Object.entries(map)) {
    const ts = Number(rawTs || 0);
    if (!key || !Number.isFinite(ts) || ts <= 0) continue;
    if (cutoff > 0 && ts < cutoff) continue;
    if (ts > Number(existing[key] || 0)) {
      existing[key] = ts;
      await idbSet(STORE_TOMBSTONES, key, ts);
    }
  }
  return existing;
}

export async function idbClearTombstonesStore() {
  return idbClearStore(STORE_TOMBSTONES);
}

export function inferSourceKind(meta) {
  if (!meta) return "cache-only";
  if (meta.hasHandle) return "fs-file";
  if (meta.cloudAppFile?.provider) return meta.cloudAppFile.provider;
  if (meta.onedriveItemId) return "onedrive";
  if (meta.driveFileId) return "gdrive";
  return "cache-only";
}

export async function idbSaveFileHandle(key, record) {
  if (!key || !record?.handle) return false;
  return idbSet(STORE_FILE_HANDLES, key, {
    handle: record.handle,
    kind: record.kind || "fs-file",
    name: record.name || record.handle?.name || "documento",
    savedAt: record.savedAt || Date.now(),
  });
}

export async function idbLoadFileHandle(key) {
  if (!key) return null;
  return (await idbGet(STORE_FILE_HANDLES, key)) || null;
}

export async function idbHasFileHandle(key) {
  const db = await openDb();
  if (!db || !key) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FILE_HANDLES, "readonly");
      const req = tx.objectStore(STORE_FILE_HANDLES).count(key);
      req.onsuccess = () => resolve((req.result || 0) > 0);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDeleteFileHandle(key) {
  return idbDelete(STORE_FILE_HANDLES, key);
}

const memoryDrafts = new Map();

export async function idbLoadDraft(key) {
  if (!key) return null;
  const fromIdb = await idbGet(STORE_DRAFTS, key);
  if (fromIdb && typeof fromIdb === "object") return fromIdb;
  return memoryDrafts.get(key) || null;
}

export async function idbSaveDraft(key, draft) {
  if (!key || !draft || typeof draft !== "object") return false;
  const record = {
    text: String(draft.text ?? ""),
    savedAt: Number(draft.savedAt) || Date.now(),
    name: String(draft.name || ""),
    kind: String(draft.kind || ""),
    baseDocKey: String(draft.baseDocKey || key),
  };
  memoryDrafts.set(key, record);
  const ok = await idbSet(STORE_DRAFTS, key, record);
  if (ok) memoryDrafts.delete(key);
  return ok;
}

export async function idbDeleteDraft(key) {
  if (!key) return false;
  memoryDrafts.delete(key);
  return idbDelete(STORE_DRAFTS, key);
}

export async function idbMigrateDocumentKey(
  oldKey,
  newKey,
  {
    annotations,
    readingState,
    bookmarks,
    docNote,
    file,
    metaUpdates = {},
    preserveHandle = true,
  } = {}
) {
  if (!newKey) return false;
  const sameKey = !oldKey || oldKey === newKey;

  const [oldMeta, oldAnnots, oldReading, oldBookmarks, oldHandle] = await Promise.all([
    oldKey ? idbGet(STORE_LIB_META, oldKey) : Promise.resolve(null),
    oldKey ? idbGet(STORE_ANNOTS, oldKey) : Promise.resolve(null),
    oldKey ? idbGet(STORE_READING, oldKey) : Promise.resolve(null),
    oldKey ? idbGet(STORE_BOOKMARKS, oldKey) : Promise.resolve(null),
    oldKey && preserveHandle ? idbGet(STORE_FILE_HANDLES, oldKey) : Promise.resolve(null),
  ]);

  const now = Date.now();
  const baseMeta = oldMeta && typeof oldMeta === "object" ? { ...oldMeta } : {};
  const nextMeta = {
    ...baseMeta,
    ...metaUpdates,
    key: newKey,
    contentId: newKey,
    hasFile: file ? true : Boolean(metaUpdates.hasFile ?? baseMeta.hasFile),
    hasHandle:
      typeof metaUpdates.hasHandle === "boolean"
        ? metaUpdates.hasHandle
        : Boolean((preserveHandle && oldHandle?.handle) || baseMeta.hasHandle),
    lastOpenedAt: metaUpdates.lastOpenedAt || now,
    updatedAt: now,
  };
  if (file) {
    nextMeta.size = file.size || nextMeta.size || 0;
    nextMeta.name = file.name || nextMeta.name || "";
  }

  const nextAnnots = Array.isArray(annotations)
    ? annotations
    : Array.isArray(oldAnnots)
      ? oldAnnots
      : [];

  const nextReading = {
    ...(oldReading && typeof oldReading === "object" ? oldReading : {}),
    ...(readingState && typeof readingState === "object" ? readingState : {}),
    updatedAt: now,
  };
  if (typeof docNote === "string") {
    nextReading.docNote = docNote;
    nextReading.docNoteUpdatedAt = now;
  }

  const nextBookmarks = Array.isArray(bookmarks)
    ? bookmarks
    : Array.isArray(oldBookmarks)
      ? oldBookmarks
      : [];

  await Promise.all([
    idbSet(STORE_LIB_META, newKey, nextMeta),
    file ? idbSaveLibraryFile(newKey, file) : Promise.resolve(false),
    idbSet(STORE_ANNOTS, newKey, nextAnnots),
    idbSet(STORE_READING, newKey, nextReading),
    idbSet(STORE_BOOKMARKS, newKey, nextBookmarks),
    preserveHandle && oldHandle?.handle ? idbSet(STORE_FILE_HANDLES, newKey, oldHandle) : Promise.resolve(false),
    idbDeleteDraft(newKey),
  ]);

  if (!sameKey && oldKey) {
    await Promise.all([
      idbDelete(STORE_LIB_META, oldKey),
      idbDelete(STORE_LIB_FILES, oldKey),
      idbDelete(STORE_ANNOTS, oldKey),
      idbDelete(STORE_READING, oldKey),
      idbDelete(STORE_BOOKMARKS, oldKey),
      idbDelete(STORE_FILE_HANDLES, oldKey),
      idbDeleteDraft(oldKey),
    ]);
  }
  return nextMeta;
}


export async function idbGetAllEntries(storeName) {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const entries = [];
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(entries);
          return;
        }
        entries.push({ key: String(cursor.key), value: cursor.value });
        cursor.continue();
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbListKeys(storeName) {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      if (typeof store.getAllKeys === "function") {
        const req = store.getAllKeys();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
        return;
      }
      const keys = [];
      const req = typeof store.openKeyCursor === "function" ? store.openKeyCursor() : store.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          keys.push(cursor.key);
          cursor.continue();
        } else {
          resolve(keys);
        }
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbListAllLibraryFiles() {
  const entries = await idbGetAllEntries(STORE_LIB_FILES);
  return entries
    .filter((e) => e?.key && e?.value?.blob)
    .map((e) => ({
      key: e.key,
      name: e.value.name || "documento",
      type: e.value.type || "application/octet-stream",
      size: Number(e.value.size || e.value.blob?.size || 0),
      blob: e.value.blob,
    }));
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) {
      return true;
    }
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported environments
  }
  return false;
}

export async function estimateStorageUsage() {
  try {
    const [est, persisted] = await Promise.all([
      navigator.storage?.estimate ? navigator.storage.estimate() : Promise.resolve(null),
      navigator.storage?.persisted ? navigator.storage.persisted() : Promise.resolve(false),
    ]);
    return {
      usage: est?.usage || 0,
      quota: est?.quota || 0,
      persisted: Boolean(persisted),
    };
  } catch {
    return { usage: 0, quota: 0, persisted: false };
  }
}
