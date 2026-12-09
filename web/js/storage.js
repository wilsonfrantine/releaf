/** IndexedDB persistence for Releaf annotations & reading state (with localStorage migration & fallback). */

const DB_NAME = "releaf-db";
const DB_VERSION = 3;
const STORE_ANNOTS = "annotations";
const STORE_READING = "readingState";
const STORE_LIB_META = "libraryMeta";
const STORE_LIB_FILES = "libraryFiles";
const STORE_BOOKMARKS = "bookmarks";

let dbPromise = null;

export function docKey(doc) {
  if (!doc) return null;
  return `${doc.name}::${doc.size}::${doc.pageCount}`;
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

  // Migrate from localStorage keys if present.
  const legacyReleaf = lsReadJson(`releaf-annots::${key}`);
  const legacyFolio = lsReadJson(`folio-annots::${key}`);
  const found = Array.isArray(legacyReleaf)
    ? legacyReleaf
    : Array.isArray(legacyFolio)
    ? legacyFolio
    : [];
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
  return lsReadJson(`releaf-reading::${key}`);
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
  const ls = lsReadJson(`releaf-bookmarks::${key}`);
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
  await Promise.all([idbClearStore(STORE_LIB_META), idbClearStore(STORE_LIB_FILES)]);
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
