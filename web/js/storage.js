/** IndexedDB persistence for Releaf annotations & reading state (with localStorage migration & fallback). */

const DB_NAME = "releaf-db";
const DB_VERSION = 1;
const STORE_ANNOTS = "annotations";
const STORE_READING = "readingState";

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
