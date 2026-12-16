/** Zero-dependency Node unit tests for storage, sources, and library pointer/cache rules. */

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_JS = path.resolve(__dirname, "../../web/js");

// ── Minimal browser globals for pure ES module execution in Node ─────────────
const stores = new Map();
const lsMap = new Map();
let mockQuota = 2 * 1024 * 1024 * 1024; // 2 GB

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

const mockDomElements = new Map();

globalThis.document = {
  getElementById: (id) => mockDomElements.get(id) || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  documentElement: { dataset: {}, style: { setProperty() {} } },
  createElement: () => ({
    className: "",
    style: {},
    dataset: {},
    append() {},
    appendChild() {},
    replaceChildren() {},
    addEventListener() {},
    setAttribute() {},
  }),
  createElementNS: () => ({
    innerHTML: "",
    setAttribute() {},
  }),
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
              openCursor: () => {
                const entries = [...map.entries()];
                let idx = 0;
                const creq = { result: null, onsuccess: null, onerror: null };
                const step = () => {
                  queueMicrotask(() => {
                    if (idx >= entries.length) {
                      creq.result = null;
                      creq.onsuccess?.({ target: creq });
                      return;
                    }
                    const [key, value] = entries[idx++];
                    creq.result = { key, value, continue: step };
                    creq.onsuccess?.({ target: creq });
                  });
                };
                step();
                return creq;
              },
            };
          },
        };
      },
    };
    queueMicrotask(() => {
      req.result = db;
      req.onupgradeneeded?.({ target: req });
      req.onsuccess?.({ target: req });
    });
    return req;
  },
};

const modUrl = (rel) => pathToFileURL(path.join(WEB_JS, rel)).href;
const storage = await import(modUrl("storage.js"));
const sources = await import(modUrl("sources.js"));
const gdrive = await import(modUrl("gdrive-source.js"));
const onedrive = await import(modUrl("onedrive-source.js"));
const { S } = await import(modUrl("state.js"));
const { LibraryController } = await import(modUrl("library.js"));

function makeFakeFile(name, size, seed = 1) {
  const buf = new Uint8Array(Math.min(size, 256));
  buf.fill(seed);
  return {
    name,
    type: name.endsWith(".pdf") ? "application/pdf" : "application/epub+zip",
    size,
    slice(start, end) {
      const len = Math.max(0, Math.min(buf.length, (end ?? size) - start));
      const sliceBytes = new Uint8Array(len);
      sliceBytes.set(buf.subarray(0, len));
      sliceBytes[0] = (seed + (start % 251)) & 0xff;
      return { arrayBuffer: async () => sliceBytes.buffer };
    },
    arrayBuffer: async () => buf.buffer,
  };
}

// ── 1. Fingerprint stability across rename ───────────────────────────────────
{
  const f1 = makeFakeFile("original.pdf", 1024, 7);
  const f2 = makeFakeFile("renomeado.pdf", 1024, 7);
  const f3 = makeFakeFile("editado.pdf", 2048, 7);
  const fp1 = await storage.computeFileFingerprint(f1);
  const fp2 = await storage.computeFileFingerprint(f2);
  const fp3 = await storage.computeFileFingerprint(f3);
  assert.ok(fp1.startsWith("fp:"));
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
}

// ── 2. Backup export + merge + replace ───────────────────────────────────────
{
  const docA = { name: "livro.pdf", size: 1024, pageCount: 10, contentId: "fp:doc-a" };
  await storage.idbSaveAnnotations(docA, [
    {
      id: "a1",
      page: 1,
      quote: "local quote",
      createdAt: 100,
      updatedAt: 200,
      comments: [{ id: "c1", text: "local comment", createdAt: 150 }],
    },
  ]);
  await storage.idbSaveBookmarks(docA, [{ id: "b1", page: 2, createdAt: 100 }]);
  await storage.idbSaveReadingState(docA, { page: 4, updatedAt: 300 });
  await storage.idbSaveLibraryMeta({
    key: "fp:doc-a",
    name: "livro.pdf",
    title: "Livro A",
    hasHandle: true,
    hasFile: false,
    pinned: false,
    progressPct: 33,
    lastOpenedAt: 300,
  });
  await storage.idbSaveFileHandle("fp:doc-a", { handle: { name: "livro.pdf" }, kind: "fs-file" });

  const exported = await storage.exportReleafBackupPayload("0.8.0");
  assert.equal(storage.isValidReleafBackup(exported), true);
  assert.equal(exported.libraryMeta.length, 1);
  assert.equal("hasHandle" in exported.libraryMeta[0], false);
  assert.equal("hasFile" in exported.libraryMeta[0], false);

  const incoming = {
    schema: "releaf-backup",
    schemaVersion: 1,
    appVersion: "0.8.0",
    exportedAt: 500,
    libraryMeta: [
      {
        key: "fp:doc-a",
        name: "livro.pdf",
        title: "Livro A",
        progressPct: 60,
        progressLabel: "Pág. 7/10",
        lastOpenedAt: 500,
      },
      {
        key: "fp:doc-b",
        name: "outro.epub",
        title: "Outro Livro",
        progressPct: 10,
        lastOpenedAt: 400,
      },
    ],
    annotations: {
      "fp:doc-a": [
        {
          id: "a1",
          page: 1,
          quote: "updated quote",
          createdAt: 100,
          updatedAt: 450,
          comments: [{ id: "c2", text: "remote comment", createdAt: 450 }],
        },
        { id: "a2", page: 3, quote: "second note", createdAt: 420 },
      ],
    },
    bookmarks: { "fp:doc-a": [{ id: "b2", page: 7, createdAt: 410 }] },
    readingState: { "fp:doc-a": { page: 7, updatedAt: 500 } },
  };

  const stats = await storage.importReleafBackupPayload(incoming, { mode: "merge" });
  assert.equal(stats.docsTouched, 2);

  const mergedAnnots = await storage.idbLoadAnnotations(docA);
  assert.equal(mergedAnnots.length, 2);
  assert.equal(mergedAnnots[0].quote, "updated quote");
  assert.equal(mergedAnnots[0].comments.length, 2);

  const mergedBookmarks = await storage.idbLoadBookmarks(docA);
  assert.equal(mergedBookmarks.length, 2);

  const mergedReading = await storage.idbLoadReadingState(docA);
  assert.equal(mergedReading.page, 7);

  const metaA = await storage.idbGetLibraryMeta("fp:doc-a");
  assert.equal(metaA.hasHandle, true);
  assert.equal(metaA.progressPct, 60);

  const metaB = await storage.idbGetLibraryMeta("fp:doc-b");
  assert.equal(metaB.hasHandle, false);
  assert.equal(metaB.hasFile, false);

  // Replace mode clears old docs without local handles/cache, keeps annotations from incoming only
  await storage.importReleafBackupPayload(
    {
      schema: "releaf-backup",
      schemaVersion: 1,
      libraryMeta: [{ key: "fp:doc-a", name: "livro.pdf", title: "Livro A", lastOpenedAt: 600 }],
      annotations: { "fp:doc-a": [{ id: "a9", page: 1, quote: "replaced", createdAt: 600 }] },
      readingState: {},
      bookmarks: {},
    },
    { mode: "replace" },
  );
  const replacedAnnots = await storage.idbLoadAnnotations(docA);
  assert.equal(replacedAnnots.length, 1);
  assert.equal(replacedAnnots[0].id, "a9");
  assert.equal(await storage.idbGetLibraryMeta("fp:doc-b"), null);
  assert.ok(await storage.idbGetLibraryMeta("fp:doc-a")); // protected by local handle

  // Clear library removes library stores + handles, keeps annotations
  await storage.idbClearLibrary();
  assert.equal(await storage.idbHasFileHandle("fp:doc-a"), false);
  assert.equal((await storage.idbLoadAnnotations(docA)).length, 1);
}

// ── 3. Handle resolution & linked-folder 2-way sync ──────────────────────────
{
  const f = makeFakeFile("artigo.pdf", 512, 3);
  sources.attachFileSource(f, { kind: "fs-file", handle: { name: "artigo.pdf" } });
  assert.equal(sources.getFileSource(f).kind, "fs-file");

  const denied = await sources.resolveHandleFile({
    handle: {
      queryPermission: async () => "prompt",
      requestPermission: async () => "denied",
      getFile: async () => f,
    },
  });
  assert.deepEqual(denied, { ok: false, reason: "permission-denied", file: null });

  const notFound = await sources.resolveHandleFile({
    handle: {
      queryPermission: async () => "granted",
      getFile: async () => {
        const err = new Error("missing");
        err.name = "NotFoundError";
        throw err;
      },
    },
  });
  assert.deepEqual(notFound, { ok: false, reason: "not-found", file: null });

  const okRes = await sources.resolveHandleFile({
    handle: {
      queryPermission: async () => "prompt",
      requestPermission: async () => "granted",
      getFile: async () => makeFakeFile("artigo.pdf", 512, 3),
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(sources.getFileSource(okRes.file).kind, "fs-file");

  // Linked folder 2-way sync
  let remoteJson = JSON.stringify({
    schema: "releaf-backup",
    schemaVersion: 1,
    libraryMeta: [],
    annotations: { "fp:sync-doc": [{ id: "sync-1", page: 2, quote: "from cloud folder", createdAt: 999 }] },
    readingState: {},
    bookmarks: {},
  });
  const dirHandle = {
    name: "OneDrive-Leituras",
    queryPermission: async () => "granted",
    async getFileHandle(name) {
      assert.equal(name, "releaf-sync.json");
      return {
        getFile: async () => ({ text: async () => remoteJson }),
        createWritable: async () => ({
          write: async (txt) => { remoteJson = txt; },
          close: async () => {},
        }),
      };
    },
  };
  await storage.idbSaveFileHandle(sources.SYNC_FOLDER_KEY, {
    handle: dirHandle,
    kind: "fs-dir",
    name: "OneDrive-Leituras",
  });
  const syncRes = await sources.syncBackupWithLinkedFolder({ appVersion: "0.8.0" });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.mergedFromFolder.annotsMerged, 1);
  const parsedWritten = JSON.parse(remoteJson);
  assert.equal(parsedWritten.annotations["fp:sync-doc"][0].id, "sync-1");
}

// ── 4. LibraryController: pointer-first (no copy) + Spotify-style LRU cache ──
{
  await storage.idbClearLibrary();
  const reopenedCalls = [];
  const openedFiles = [];
  const lib = new LibraryController({
    onOpenFile: async (file) => openedFiles.push(file.name),
    onRequestReopen: (meta) => reopenedCalls.push(meta.key),
  });
  await lib.init();

  // A) File with fs-file handle must NOT be duplicated in libraryFiles
  const localFile = makeFakeFile("tese.pdf", 40 * 1024 * 1024, 11);
  const localHandle = {
    name: "tese.pdf",
    queryPermission: async () => "granted",
    getFile: async () => localFile,
  };
  sources.attachFileSource(localFile, { kind: "fs-file", handle: localHandle });
  const rLocal = await lib.recordOpenedDocument({
    file: localFile,
    contentId: "fp:local-tese",
    name: "tese.pdf",
    title: "Tese",
    size: localFile.size,
    pageCount: 50,
    isReflow: false,
  });
  assert.equal(rLocal.hasHandle, true);
  assert.equal(rLocal.hasFile, false);
  assert.equal(await storage.idbHasLibraryFile("fp:local-tese"), false);

  await lib.openLibraryEntry("fp:local-tese");
  assert.deepEqual(openedFiles, ["tese.pdf"]);

  // B) Mobile/legacy files without handle use dynamic LRU cap (cacheMaxMb)
  S.libraryPrefs.autoSave = true;
  S.libraryPrefs.cacheMaxMb = 250;
  mockQuota = 2 * 1024 * 1024 * 1024; // 65% > 250 MB, so cap = 250 MB

  const mob1 = makeFakeFile("m1.pdf", 120 * 1024 * 1024, 21);
  await lib.recordOpenedDocument({
    file: mob1,
    contentId: "fp:mob-1",
    name: "m1.pdf",
    size: mob1.size,
    pageCount: 20,
    isReflow: false,
  });
  // Make mob1 older so it is evicted first
  const m1Meta = await storage.idbGetLibraryMeta("fp:mob-1");
  await storage.idbSaveLibraryMeta({ ...m1Meta, lastOpenedAt: 1000 });
  await lib.refresh();

  const mob2 = makeFakeFile("m2.pdf", 120 * 1024 * 1024, 22);
  await lib.recordOpenedDocument({
    file: mob2,
    contentId: "fp:mob-2",
    name: "m2.pdf",
    size: mob2.size,
    pageCount: 20,
    isReflow: false,
  });
  // Both fit in 250 MB (240 MB)
  assert.equal(await storage.idbHasLibraryFile("fp:mob-1"), true);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-2"), true);

  // Adding a 120 MB third file must evict oldest unpinned (mob1), keeping mob2
  const mob3 = makeFakeFile("m3.pdf", 120 * 1024 * 1024, 23);
  await lib.recordOpenedDocument({
    file: mob3,
    contentId: "fp:mob-3",
    name: "m3.pdf",
    size: mob3.size,
    pageCount: 20,
    isReflow: false,
  });
  assert.equal(await storage.idbHasLibraryFile("fp:mob-1"), false);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-2"), true);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-3"), true);

  // Evicted item stays in libraryMeta and triggers onRequestReopen when clicked
  await lib.openLibraryEntry("fp:mob-1");
  assert.deepEqual(reopenedCalls, ["fp:mob-1"]);

  // Clicking "Recente" badge promotes to pinned ("Sempre offline") instead of deleting
  const meta2 = await storage.idbGetLibraryMeta("fp:mob-2");
  assert.equal(meta2.hasFile, true);
  assert.equal(meta2.pinned, false);
  await lib.toggleEntryFileCache(meta2);
  const meta2Pinned = await storage.idbGetLibraryMeta("fp:mob-2");
  assert.equal(meta2Pinned.hasFile, true);
  assert.equal(meta2Pinned.pinned, true);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-2"), true);

  // Clicking "Sempre offline" badge opens confirmation modal and does NOT silently delete
  const modal = { hidden: true };
  const titleEl = { textContent: "" };
  const deleteBtn = { hidden: false };
  const freeBtn = { hidden: true, textContent: "" };
  const cancelBtn = { focus() {} };
  mockDomElements.set("recentRemoveModal", modal);
  mockDomElements.set("recentRemoveTitle", titleEl);
  mockDomElements.set("recentDeleteBtn", deleteBtn);
  mockDomElements.set("recentFreeSpaceBtn", freeBtn);
  mockDomElements.set("recentRemoveCancelBtn", cancelBtn);

  await lib.toggleEntryFileCache(meta2Pinned);
  assert.equal(modal.hidden, false);
  assert.equal(deleteBtn.hidden, true);
  assert.equal(freeBtn.hidden, false);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-2"), true);

  // clearRecentCache clears unpinned mob3 while keeping pinned mob2 intact
  const recentRes = await lib.clearRecentCache();
  assert.equal(recentRes.cleared, 1);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-3"), false);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-2"), true);

  // Confirming via freeEntrySpace releases the copy while keeping library metadata
  await lib.freeEntrySpace(meta2Pinned);
  mockDomElements.clear();
  const meta2Released = await storage.idbGetLibraryMeta("fp:mob-2");
  assert.equal(meta2Released.hasFile, false);
  assert.equal(meta2Released.pinned, false);
  assert.equal(await storage.idbHasLibraryFile("fp:mob-2"), false);
}

// ── 5. Google Drive source, sync & LibraryController cloud pointer flow ───────
{
  assert.equal(gdrive.isGdriveConfigured(), true);
  assert.ok(gdrive.loadGdriveConfig().clientId.includes(".apps.googleusercontent.com"));

  gdrive.saveGdriveConfig({ clientId: "test-client-id.apps.googleusercontent.com", apiKey: "test-api-key" });
  assert.equal(gdrive.loadGdriveConfig().clientId, "test-client-id.apps.googleusercontent.com");
  assert.equal(gdrive.loadCustomGdriveConfig().apiKey, "test-api-key");

  // Clearing custom config reverts cleanly to app defaults
  gdrive.saveGdriveConfig({ clientId: "", apiKey: "" });
  assert.equal(gdrive.loadCustomGdriveConfig().clientId, "");
  assert.equal(gdrive.isGdriveConfigured(), true);

  gdrive.saveGdriveConfig({ clientId: "test-client-id.apps.googleusercontent.com", apiKey: "test-api-key" });

  let requestedPrompt = null;
  globalThis.google = {
    accounts: {
      oauth2: {
        initTokenClient: ({ callback }) => ({
          requestAccessToken: ({ prompt }) => {
            requestedPrompt = prompt;
            callback({ access_token: "mock-drive-token", expires_in: 3600 });
          },
        }),
      },
    },
  };

  let uploadedMultipart = "";
  const drivePdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    assert.equal(new Headers(opts.headers).get("Authorization"), "Bearer mock-drive-token");
    if (u.includes("drive/v3/files/drive-file-1?alt=media")) {
      return new Response(drivePdfBytes, { status: 200, headers: { "Content-Type": "application/pdf" } });
    }
    if (u.includes("drive/v3/files?q=")) {
      return new Response(JSON.stringify({ files: [{ id: "sync-file-1", name: "releaf-sync.json" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.includes("drive/v3/files/sync-file-1?alt=media")) {
      return new Response(
        JSON.stringify({
          schema: "releaf-backup",
          schemaVersion: 1,
          libraryMeta: [],
          annotations: { "fp:drive-doc": [{ id: "gd-a1", page: 4, quote: "cloud note", createdAt: 888 }] },
          readingState: {},
          bookmarks: {},
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("upload/drive/v3/files/sync-file-1?uploadType=multipart")) {
      uploadedMultipart = String(opts.body || "");
      return new Response(JSON.stringify({ id: "sync-file-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not found", { status: 404 });
  };

  try {
    const dl = await gdrive.downloadDriveFile("drive-file-1", {
      name: "artigo-nuvem.pdf",
      mimeType: "application/pdf",
    });
    assert.equal(dl.ok, true);
    assert.equal(requestedPrompt, "");
    assert.equal(sources.getFileSource(dl.file).kind, "gdrive");
    assert.equal(sources.getFileSource(dl.file).driveFileId, "drive-file-1");

    const openedFromDrive = [];
    const libDrive = new LibraryController({
      onOpenFile: async (file) => openedFromDrive.push(file.name),
    });
    await libDrive.init();

    // Record Drive document (auto-cached in Disponível aqui), then free space -> becomes Na nuvem
    S.libraryPrefs.autoSave = true;
    const rec = await libDrive.recordOpenedDocument({
      file: dl.file,
      contentId: "fp:drive-doc",
      name: "artigo-nuvem.pdf",
      title: "Artigo Nuvem",
      size: dl.file.size,
      pageCount: 12,
      isReflow: false,
    });
    assert.equal(rec.hasFile, true);
    const savedMeta = await storage.idbGetLibraryMeta("fp:drive-doc");
    assert.equal(savedMeta.sourceKind, "gdrive");
    assert.equal(savedMeta.driveFileId, "drive-file-1");

    await libDrive.freeEntrySpace(savedMeta);
    const cloudOnlyMeta = await storage.idbGetLibraryMeta("fp:drive-doc");
    assert.equal(cloudOnlyMeta.hasFile, false);
    assert.equal(cloudOnlyMeta.sourceKind, "gdrive");

    // Reopening a "Na nuvem" entry re-downloads from Drive via driveFileId
    await libDrive.openLibraryEntry("fp:drive-doc");
    assert.deepEqual(openedFromDrive, ["artigo-nuvem.pdf"]);

    // 2-way backup sync with Google Drive marks linked + lastSyncedAt, disconnect clears it
    const driveSync = await gdrive.syncBackupWithDrive({ appVersion: "0.9.0" });
    assert.equal(driveSync.ok, true);
    assert.equal(driveSync.mergedFromDrive.annotsMerged, 1);
    assert.ok(uploadedMultipart.includes("gd-a1"));
    assert.equal(gdrive.isGdriveLinked(), true);
    assert.ok(gdrive.getGdriveLinkState().lastSyncedAt > 0);

    await gdrive.disconnectDrive();
    assert.equal(gdrive.isGdriveLinked(), false);
  } finally {
    globalThis.fetch = origFetch;
  }
}

// ── 6. OneDrive source, approot sync & LibraryController cloud pointer flow ──
{
  assert.equal(onedrive.isOneDriveConfigured(), true);
  assert.ok(onedrive.loadOneDriveConfig().clientId.length > 10);

  onedrive.saveOneDriveConfig({ clientId: "00000000-1111-2222-3333-444444444444" });
  assert.equal(onedrive.loadCustomOneDriveConfig().clientId, "00000000-1111-2222-3333-444444444444");

  onedrive.saveOneDriveConfig({ clientId: "" });
  assert.equal(onedrive.loadCustomOneDriveConfig().clientId, "");
  assert.equal(onedrive.isOneDriveConfigured(), true);

  onedrive.saveOneDriveConfig({ clientId: "00000000-1111-2222-3333-444444444444" });
  onedrive._setMockOneDriveTokenForTest("mock-od-token", 3600);
  assert.equal(onedrive.isOneDriveLinked(), true);

  let putSyncBody = "";
  const odPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x35]);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith("https://graph.microsoft.com/v1.0/me/drive/root/children")) {
      assert.equal(new Headers(opts.headers).get("Authorization"), "Bearer mock-od-token");
      return new Response(
        JSON.stringify({
          value: [
            { id: "folder-1", name: "Livros", folder: { childCount: 3 } },
            { id: "od-item-1", name: "manual.pdf", size: 8, file: { mimeType: "application/pdf" } },
            { id: "ignored-1", name: "foto.png", size: 99, file: { mimeType: "image/png" } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("/me/drive/items/od-item-1/content")) {
      return new Response(odPdfBytes, { status: 200, headers: { "Content-Type": "application/pdf" } });
    }
    if (u.includes("/me/drive/items/od-item-1")) {
      return new Response(
        JSON.stringify({
          id: "od-item-1",
          name: "manual.pdf",
          file: { mimeType: "application/pdf" },
          "@microsoft.graph.downloadUrl": "https://download.1drv.mock/od-item-1",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u === "https://download.1drv.mock/od-item-1") {
      // Download URL must NOT require Authorization header
      assert.equal(new Headers(opts.headers || {}).get("Authorization"), null);
      return new Response(odPdfBytes, { status: 200, headers: { "Content-Type": "application/pdf" } });
    }
    if (u.includes("/me/drive/special/approot:/releaf-sync.json:/content") && (!opts.method || opts.method === "GET")) {
      return new Response(
        JSON.stringify({
          schema: "releaf-backup",
          schemaVersion: 1,
          libraryMeta: [
            {
              key: "fp:od-remote-restored",
              name: "restaurado-od.pdf",
              title: "Restaurado do OneDrive",
              onedriveItemId: "od-restored-id",
              lastOpenedAt: 800,
            },
          ],
          annotations: { "fp:od-doc": [{ id: "od-a1", page: 2, quote: "onedrive note", createdAt: 777 }] },
          readingState: {},
          bookmarks: {},
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("/me/drive/special/approot:/releaf-sync.json:/content") && opts.method === "PUT") {
      putSyncBody = String(opts.body || "");
      return new Response(JSON.stringify({ id: "od-sync-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not found", { status: 404 });
  };

  try {
    const listed = await onedrive.listOneDriveFolder();
    assert.equal(listed.ok, true);
    assert.equal(listed.items.length, 2); // Livros folder + manual.pdf (foto.png filtered out)
    assert.equal(listed.items[0].isFolder, true);
    assert.equal(listed.items[1].name, "manual.pdf");

    const dl = await onedrive.downloadOneDriveFile("od-item-1", { name: "manual.pdf" });
    assert.equal(dl.ok, true);
    assert.equal(sources.getFileSource(dl.file).kind, "onedrive");
    assert.equal(sources.getFileSource(dl.file).onedriveItemId, "od-item-1");

    const openedFromOd = [];
    const libOd = new LibraryController({
      onOpenFile: async (file) => openedFromOd.push(file.name),
    });
    await libOd.init();

    await libOd.recordOpenedDocument({
      file: dl.file,
      contentId: "fp:od-doc",
      name: "manual.pdf",
      title: "Manual OneDrive",
      size: dl.file.size,
      pageCount: 8,
      isReflow: false,
    });
    const odMeta = await storage.idbGetLibraryMeta("fp:od-doc");
    assert.equal(odMeta.sourceKind, "onedrive");
    assert.equal(odMeta.onedriveItemId, "od-item-1");

    await libOd.freeEntrySpace(odMeta);
    await libOd.openLibraryEntry("fp:od-doc");
    assert.deepEqual(openedFromOd, ["manual.pdf"]);

    const syncRes = await onedrive.syncBackupWithOneDrive({ appVersion: "0.10.1" });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.mergedFromOneDrive.annotsMerged, 1);
    assert.ok(putSyncBody.includes("od-a1"));
    const restoredOdEntry = await storage.idbGetLibraryMeta("fp:od-remote-restored");
    assert.equal(restoredOdEntry.sourceKind, "onedrive");
    assert.equal(restoredOdEntry.onedriveItemId, "od-restored-id");
    assert.ok(onedrive.getOneDriveLinkState().lastSyncedAt > 0);

    await onedrive.disconnectOneDrive();
    assert.equal(onedrive.isOneDriveLinked(), false);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Importing backup from another device preserves cloud sourceKind + remote IDs
  await storage.importReleafBackupPayload(
    {
      schema: "releaf-backup",
      schemaVersion: 1,
      libraryMeta: [
        {
          key: "fp:remote-gd",
          name: "gd.pdf",
          title: "GD",
          driveFileId: "gd-remote-99",
          lastOpenedAt: 900,
        },
        {
          key: "fp:remote-od",
          name: "od.epub",
          title: "OD",
          onedriveItemId: "od-remote-88",
          lastOpenedAt: 910,
        },
      ],
      annotations: {},
      readingState: {},
      bookmarks: {},
    },
    { mode: "merge" },
  );
  const importedGd = await storage.idbGetLibraryMeta("fp:remote-gd");
  const importedOd = await storage.idbGetLibraryMeta("fp:remote-od");
  assert.equal(importedGd.sourceKind, "gdrive");
  assert.equal(importedGd.driveFileId, "gd-remote-99");
  assert.equal(importedOd.sourceKind, "onedrive");
  assert.equal(importedOd.onedriveItemId, "od-remote-88");
}

// ── 7. Persisted OAuth token, OneDrive silent refresh_token & ZIP backup ─────
{
  // OneDrive silent refresh_token exchange without popup
  onedrive.saveOneDriveConfig({ clientId: "00000000-1111-2222-3333-444444444444" });
  onedrive._setMockOneDriveTokenForTest(null, 0, "mock-refresh-tok-1");
  assert.equal(onedrive.hasOneDriveToken(), true);

  let refreshCalled = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("login.microsoftonline.com/common/oauth2/v2.0/token")) {
      refreshCalled = true;
      assert.ok(String(opts.body).includes("grant_type=refresh_token"));
      assert.ok(String(opts.body).includes("mock-refresh-tok-1"));
      return new Response(
        JSON.stringify({
          access_token: "fresh-od-access-token",
          refresh_token: "mock-refresh-tok-2",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("Not found", { status: 404 });
  };
  try {
    const tok = await onedrive.ensureOneDriveToken({ silent: true });
    assert.equal(refreshCalled, true);
    assert.equal(tok, "fresh-od-access-token");
  } finally {
    globalThis.fetch = origFetch;
  }

  // Full library ZIP export + inspect + restore
  await storage.idbClearLibrary();
  const samplePdf = new File([new Uint8Array([1, 2, 3, 4])], "guia.pdf", { type: "application/pdf" });
  await storage.idbSaveLibraryMeta({
    key: "fp:zip-doc",
    name: "guia.pdf",
    title: "Guia ZIP",
    size: 4,
    hasFile: true,
    pinned: true,
    lastOpenedAt: 1234,
  });
  await storage.idbSaveLibraryFile("fp:zip-doc", samplePdf);

  class MockJSZip {
    constructor() {
      this._files = new Map();
    }
    file(pathName, data) {
      if (data === undefined) {
        const stored = this._files.get(pathName);
        if (!stored) return null;
        return {
          async: async (kind) => {
            if (kind === "string") return typeof stored === "string" ? stored : await stored.text();
            if (kind === "uint8array") {
              if (stored instanceof Uint8Array) return stored;
              return new Uint8Array(await stored.arrayBuffer());
            }
            return stored;
          },
        };
      }
      this._files.set(pathName, data);
      return this;
    }
    async generateAsync() {
      return { _mockZip: this };
    }
    static async loadAsync(zipFile) {
      return zipFile._mockZip;
    }
  }

  const exportedZip = await storage.exportReleafZipBlob(MockJSZip, "0.10.0");
  assert.equal(exportedZip.docCount, 1);
  assert.equal(exportedZip.fileCount, 1);

  await storage.idbClearLibrary();
  assert.equal(await storage.idbHasLibraryFile("fp:zip-doc"), false);

  const inspected = await storage.inspectReleafZip(MockJSZip, exportedZip.blob);
  assert.equal(inspected.fileCount, 1);

  const restored = await storage.importReleafZip(inspected.zip, inspected.payload, { mode: "merge" });
  assert.equal(restored.filesRestored, 1);
  assert.equal(await storage.idbHasLibraryFile("fp:zip-doc"), true);
  const restoredMeta = await storage.idbGetLibraryMeta("fp:zip-doc");
  assert.equal(restoredMeta.hasFile, true);
  assert.equal(restoredMeta.pinned, true);
}

console.log("JS_UNIT_TESTS_OK");
