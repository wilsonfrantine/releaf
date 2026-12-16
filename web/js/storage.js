/** IndexedDB persistence for Releaf annotations & reading state (with localStorage migration & fallback). */

const DB_NAME = "releaf-db";
const DB_VERSION = 4;
const STORE_ANNOTS = "annotations";
const STORE_READING = "readingState";
const STORE_LIB_META = "libraryMeta";
const STORE_LIB_FILES = "libraryFiles";
const STORE_BOOKMARKS = "bookmarks";
const STORE_FILE_HANDLES = "fileHandles";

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
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(storeName, key) {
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

async function idbSet(storeName, key, value) {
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

function lsReadJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function lsWriteJson(key, value) {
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

async function idbDelete(storeName, key) {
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

async function idbGetAllValues(storeName) {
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

async function idbClearStore(storeName) {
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

export async function idbClearLibrary() {
  await Promise.all([
    idbClearStore(STORE_LIB_META),
    idbClearStore(STORE_LIB_FILES),
    idbClearStore(STORE_FILE_HANDLES),
  ]);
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

async function idbGetAllEntries(storeName) {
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

function entryStamp(item) {
  return Number(item?.updatedAt || item?.createdAt || 0);
}

function mergeComments(baseComments, incomingComments) {
  const a = Array.isArray(baseComments) ? baseComments : [];
  const b = Array.isArray(incomingComments) ? incomingComments : [];
  if (!a.length) return b;
  if (!b.length) return a;
  const byId = new Map();
  for (const c of [...a, ...b]) {
    if (!c || typeof c !== "object") continue;
    const cid = c.id || `${c.createdAt || 0}:${c.text || ""}`;
    const prev = byId.get(cid);
    if (!prev || entryStamp(c) >= entryStamp(prev)) {
      byId.set(cid, c);
    }
  }
  return [...byId.values()].sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
}

function mergeById(existingList, incomingList, { mergeItem } = {}) {
  const map = new Map();
  const order = [];
  const pushAll = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const id = item.id || `${item.page || 0}:${item.createdAt || 0}:${item.quote || item.title || ""}`;
      if (!map.has(id)) {
        order.push(id);
        map.set(id, item);
      } else {
        const prev = map.get(id);
        map.set(id, mergeItem ? mergeItem(prev, item) : entryStamp(item) >= entryStamp(prev) ? item : prev);
      }
    }
  };
  pushAll(existingList);
  pushAll(incomingList);
  return order.map((id) => map.get(id));
}

function mergeAnnotItem(prev, next) {
  const winner = entryStamp(next) >= entryStamp(prev) ? next : prev;
  const loser = winner === next ? prev : next;
  const mergedComments = mergeComments(loser.comments, winner.comments);
  return mergedComments.length ? { ...winner, comments: mergedComments } : winner;
}

function sanitizeLibraryMetaForBackup(entry) {
  if (!entry || typeof entry !== "object" || !entry.key) return null;
  const { hasFile, pinned, hasHandle, sourceKind, ...rest } = entry;
  return rest;
}

export async function exportReleafBackupPayload(appVersion = "0.8.0") {
  const [annotEntries, readingEntries, bookmarkEntries, metaRows] = await Promise.all([
    idbGetAllEntries(STORE_ANNOTS),
    idbGetAllEntries(STORE_READING),
    idbGetAllEntries(STORE_BOOKMARKS),
    idbListLibraryMeta(),
  ]);

  const annotations = {};
  for (const { key, value } of annotEntries) {
    if (Array.isArray(value) && value.length) annotations[key] = value;
  }
  const readingState = {};
  for (const { key, value } of readingEntries) {
    if (value && typeof value === "object") readingState[key] = value;
  }
  const bookmarks = {};
  for (const { key, value } of bookmarkEntries) {
    if (Array.isArray(value) && value.length) bookmarks[key] = value;
  }
  const libraryMeta = metaRows.map(sanitizeLibraryMetaForBackup).filter(Boolean);

  return {
    schema: "releaf-backup",
    schemaVersion: 1,
    appVersion,
    exportedAt: Date.now(),
    libraryMeta,
    annotations,
    readingState,
    bookmarks,
  };
}

export function isValidReleafBackup(payload) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.schema === "releaf-backup") return true;
  return Boolean(
    payload.annotations && typeof payload.annotations === "object" &&
    (payload.readingState || payload.bookmarks || payload.libraryMeta)
  );
}

export async function importReleafBackupPayload(payload, { mode = "merge" } = {}) {
  if (!isValidReleafBackup(payload)) {
    throw new Error("Arquivo de backup inválido ou incompatível.");
  }

  const replace = mode === "replace";
  const inAnnots = payload.annotations && typeof payload.annotations === "object" ? payload.annotations : {};
  const inReading = payload.readingState && typeof payload.readingState === "object" ? payload.readingState : {};
  const inBookmarks = payload.bookmarks && typeof payload.bookmarks === "object" ? payload.bookmarks : {};
  const inMeta = Array.isArray(payload.libraryMeta) ? payload.libraryMeta : [];

  if (replace) {
    await Promise.all([
      idbClearStore(STORE_ANNOTS),
      idbClearStore(STORE_READING),
      idbClearStore(STORE_BOOKMARKS),
    ]);
  }

  let annotsMerged = 0;
  let bookmarksMerged = 0;
  let readingMerged = 0;
  const touchedDocs = new Set();

  for (const [key, list] of Object.entries(inAnnots)) {
    if (!key || !Array.isArray(list)) continue;
    const existing = replace ? [] : await idbGet(STORE_ANNOTS, key);
    const merged = mergeById(existing, list, { mergeItem: mergeAnnotItem });
    await idbSet(STORE_ANNOTS, key, merged);
    annotsMerged += list.length;
    touchedDocs.add(key);
  }

  for (const [key, list] of Object.entries(inBookmarks)) {
    if (!key || !Array.isArray(list)) continue;
    const existing = replace ? [] : await idbGet(STORE_BOOKMARKS, key);
    const merged = mergeById(existing, list);
    await idbSet(STORE_BOOKMARKS, key, merged);
    bookmarksMerged += list.length;
    touchedDocs.add(key);
  }

  for (const [key, state] of Object.entries(inReading)) {
    if (!key || !state || typeof state !== "object") continue;
    const existing = replace ? null : await idbGet(STORE_READING, key);
    const takeIncoming =
      !existing ||
      Number(state.updatedAt || 0) > Number(existing.updatedAt || 0) ||
      (!existing.updatedAt && !state.updatedAt && Number(state.page || 0) >= Number(existing.page || 0));
    if (takeIncoming) {
      await idbSet(STORE_READING, key, state);
      readingMerged++;
    }
    touchedDocs.add(key);
  }

  const localMetaRows = await idbListLibraryMeta();
  const localMetaMap = new Map(localMetaRows.map((m) => [m.key, m]));
  if (replace) {
    const incomingKeys = new Set(inMeta.map((m) => m?.key).filter(Boolean));
    for (const old of localMetaRows) {
      if (!incomingKeys.has(old.key) && !old.hasFile && !old.hasHandle) {
        await idbDeleteLibraryMeta(old.key);
      }
    }
  }

  for (const inc of inMeta) {
    if (!inc?.key) continue;
    const cur = localMetaMap.get(inc.key);
    const incomingNewer = !cur || Number(inc.lastOpenedAt || 0) >= Number(cur.lastOpenedAt || 0);
    const mergedDriveId = cur?.driveFileId || inc.driveFileId || null;
    const mergedOneDriveId = cur?.onedriveItemId || inc.onedriveItemId || null;
    const inferredCloudKind = mergedDriveId ? "gdrive" : mergedOneDriveId ? "onedrive" : "cache-only";
    const mergedMeta = cur
      ? {
          ...cur,
          title: inc.title || cur.title,
          author: inc.author || cur.author,
          coverDataUrl: cur.coverDataUrl || inc.coverDataUrl || null,
          driveFileId: mergedDriveId,
          onedriveItemId: mergedOneDriveId,
          sourceKind:
            cur.hasHandle || cur.sourceKind === "fs-file"
              ? "fs-file"
              : (cur.sourceKind && cur.sourceKind !== "cache-only")
                ? cur.sourceKind
                : inferredCloudKind,
          progressPct: incomingNewer ? (inc.progressPct ?? cur.progressPct) : cur.progressPct,
          progressLabel: incomingNewer ? (inc.progressLabel ?? cur.progressLabel) : cur.progressLabel,
          annotCount: Math.max(Number(cur.annotCount || 0), Number(inc.annotCount || 0)),
          lastOpenedAt: Math.max(Number(cur.lastOpenedAt || 0), Number(inc.lastOpenedAt || 0)),
        }
      : {
          ...inc,
          hasFile: false,
          pinned: false,
          hasHandle: false,
          driveFileId: mergedDriveId,
          onedriveItemId: mergedOneDriveId,
          sourceKind: inferredCloudKind,
        };
    await idbSaveLibraryMeta(mergedMeta);
    touchedDocs.add(inc.key);
  }

  return {
    docsTouched: touchedDocs.size,
    annotsMerged,
    bookmarksMerged,
    readingMerged,
  };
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

function safeZipFileName(name, idx) {
  const cleaned = String(name || `documento-${idx}`)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96) || `documento-${idx}`;
  return `${String(idx + 1).padStart(3, "0")}_${cleaned}`;
}

export async function exportReleafZipBlob(JSZip, appVersion = "0.10.0") {
  const [payload, files] = await Promise.all([
    exportReleafBackupPayload(appVersion),
    idbListAllLibraryFiles(),
  ]);

  const zip = new JSZip();
  const filesIndex = {};
  let totalFileBytes = 0;

  for (let i = 0; i < files.length; i++) {
    const rec = files[i];
    const relPath = `files/${safeZipFileName(rec.name, i)}`;
    filesIndex[rec.key] = {
      path: relPath,
      name: rec.name,
      type: rec.type,
      size: rec.size,
    };
    zip.file(relPath, rec.blob, { compression: "STORE" });
    totalFileBytes += rec.size;
  }

  payload.filesIndex = filesIndex;
  zip.file("releaf-backup.json", JSON.stringify(payload, null, 2));

  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  return {
    blob,
    docCount: payload.libraryMeta.length,
    fileCount: files.length,
    totalFileBytes,
  };
}

export async function inspectReleafZip(JSZip, zipFile) {
  const zip = await JSZip.loadAsync(zipFile);
  const manifestEntry = zip.file("releaf-backup.json");
  if (!manifestEntry) {
    throw new Error("Arquivo .zip não contém releaf-backup.json.");
  }
  const parsed = JSON.parse(await manifestEntry.async("string"));
  if (!isValidReleafBackup(parsed)) {
    throw new Error("Backup dentro do .zip é inválido ou incompatível.");
  }
  const fileCount =
    parsed.filesIndex && typeof parsed.filesIndex === "object"
      ? Object.keys(parsed.filesIndex).length
      : 0;
  return { zip, payload: parsed, fileCount };
}

export async function importReleafZip(zip, payload, { mode = "merge" } = {}) {
  const stats = await importReleafBackupPayload(payload, { mode });
  let filesRestored = 0;

  const filesIndex = payload?.filesIndex && typeof payload.filesIndex === "object" ? payload.filesIndex : {};
  for (const [key, info] of Object.entries(filesIndex)) {
    if (!key || !info?.path) continue;
    const entry = zip.file(info.path);
    if (!entry) continue;
    try {
      const bytes = await entry.async("uint8array");
      const file = new File([bytes], info.name || "documento", {
        type: info.type || "application/octet-stream",
        lastModified: Date.now(),
      });
      const saved = await idbSaveLibraryFile(key, file);
      if (saved) {
        const meta = await idbGetLibraryMeta(key);
        if (meta) {
          await idbSaveLibraryMeta({ ...meta, hasFile: true, pinned: true });
        }
        filesRestored++;
      }
    } catch {
      // Skip unreadable file entry inside zip
    }
  }

  return { ...stats, filesRestored };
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
