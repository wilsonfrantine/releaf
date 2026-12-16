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
const cloudSyncMod = await import(modUrl("cloud-sync.js"));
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

  let uploadedFiles = new Map();
  let nextCreatedId = 1;
  const folderIds = new Map();
  const drivePdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    assert.equal(new Headers(opts.headers).get("Authorization"), "Bearer mock-drive-token");
    if (u.includes("drive/v3/files/drive-file-1?alt=media")) {
      return new Response(drivePdfBytes, { status: 200, headers: { "Content-Type": "application/pdf" } });
    }
    if (u.includes("drive/v3/files?q=")) {
      const q = decodeURIComponent(u.split("q=")[1].split("&")[0]);
      if (q.includes("mimeType='application/vnd.google-apps.folder'")) {
        const nameMatch = /name='([^']+)'/.exec(q);
        const fName = nameMatch?.[1] || "";
        const id = folderIds.get(fName);
        return new Response(
          JSON.stringify({ files: id ? [{ id, name: fName, mimeType: "application/vnd.google-apps.folder" }] : [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (q.includes("name='releaf-index.json'")) {
        const idxRec = uploadedFiles.get("releaf-index.json");
        return new Response(
          JSON.stringify({ files: idxRec ? [{ id: "gd-index-1", name: "releaf-index.json", modifiedTime: "2026-12-16T00:00:00Z" }] : [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (q.includes("name='releaf-sync.json'")) {
        return new Response(JSON.stringify({ files: [{ id: "sync-file-1", name: "releaf-sync.json" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ files: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("drive/v3/files?fields=id") && opts.method === "POST") {
      const meta = JSON.parse(String(opts.body || "{}"));
      const id = `gd-folder-${nextCreatedId++}`;
      folderIds.set(meta.name, id);
      return new Response(JSON.stringify({ id }), { status: 200, headers: { "Content-Type": "application/json" } });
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
    if (u.includes("upload/drive/v3/files") && u.includes("uploadType=multipart")) {
      const bodyStr = String(opts.body || "");
      const metaLine = bodyStr.split("\r\n\r\n")[1]?.split("\r\n--")[0] || "{}";
      const fileContent = bodyStr.split("\r\n\r\n")[2]?.split("\r\n--")[0] || "";
      const meta = JSON.parse(metaLine);
      const id = meta.name === "releaf-index.json" ? "gd-index-1" : `gd-file-${nextCreatedId++}`;
      uploadedFiles.set(meta.name, { id, body: fileContent });
      return new Response(JSON.stringify({ id, modifiedTime: "2026-12-16T00:01:00Z" }), {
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

    // 2-way backup sync migrates v1 releaf-sync.json -> Releaf/releaf-index.json + docs/fp_drive-doc.json
    const driveSync = await gdrive.syncBackupWithDrive({ appVersion: "0.10.2" });
    assert.equal(driveSync.ok, true);
    assert.equal(driveSync.mergedFromDrive.annotsMerged, 1);
    assert.ok(uploadedFiles.has("releaf-index.json"));
    assert.ok(uploadedFiles.get("fp_drive-doc.json")?.body.includes("gd-a1"));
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
  let uploadedDocs = new Map();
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
    if (u.includes("/me/drive/special/approot:/releaf-index.json")) {
      if (opts.method === "PUT") {
        putSyncBody = opts.body instanceof Blob ? await opts.body.text() : String(opts.body || "");
        return new Response(JSON.stringify({ id: "od-idx-1", eTag: "etag-1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not found", { status: 404 });
    }
    if (u.includes("/me/drive/special/approot:/docs/") && opts.method === "PUT") {
      const txt = opts.body instanceof Blob ? await opts.body.text() : String(opts.body || "");
      uploadedDocs.set(u, txt);
      return new Response(JSON.stringify({ id: "od-doc-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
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

    const syncRes = await onedrive.syncBackupWithOneDrive({ appVersion: "0.10.2" });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.mergedFromOneDrive.annotsMerged, 1);
    assert.ok(putSyncBody.includes("fp:od-remote-restored"));
    assert.ok([...uploadedDocs.values()].some((v) => v.includes("od-a1")));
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

// ── 8. Tombstones, strict tie-breaking, real diff & annotCount ────────────────
{
  await storage.idbClearLibrary();
  await storage.idbClearTombstonesStore();
  const docT = { name: "tomb.pdf", size: 512, pageCount: 4, contentId: "fp:tomb-1" };
  const T0 = Date.now() - 10_000;

  // Local edit without updatedAt must NOT be overwritten by remote with same createdAt
  await storage.idbSaveAnnotations(docT, [
    { id: "a1", page: 1, color: "green", quote: "local edit", createdAt: T0, comments: [{ id: "c1", text: "local c", createdAt: T0 }] },
    { id: "a-del", page: 2, quote: "to delete", createdAt: T0 },
  ]);
  await storage.idbSaveBookmarks(docT, [{ id: "bm1", page: 1, title: "Local BM", createdAt: T0 }]);
  await storage.idbRecordTombstone("annot", ["fp:tomb-1", "a-del"], T0 + 100);
  await storage.idbRecordTombstone("comment", ["fp:tomb-1", "a1", "c-del"], T0 + 100);
  await storage.idbSaveLibraryMeta({
    key: "fp:tomb-1",
    name: "tomb.pdf",
    title: "Tomb",
    annotCount: 1,
    lastOpenedAt: T0 + 100,
  });

  const remotePayload = {
    schema: "releaf-backup",
    schemaVersion: 2,
    libraryMeta: [{ key: "fp:tomb-1", name: "tomb.pdf", title: "Tomb", annotCount: 2, lastOpenedAt: T0 + 50 }],
    annotations: {
      "fp:tomb-1": [
        {
          id: "a1",
          page: 1,
          color: "yellow",
          quote: "stale remote",
          createdAt: T0,
          comments: [
            { id: "c1", text: "remote stale c", createdAt: T0 },
            { id: "c-del", text: "deleted comment", createdAt: T0 + 50 },
          ],
        },
        { id: "a-del", page: 2, quote: "to delete", createdAt: T0 },
        { id: "a-remote-new", page: 3, quote: "brand new", createdAt: T0 + 200 },
      ],
    },
    bookmarks: { "fp:tomb-1": [{ id: "bm1", page: 1, title: "Remote Stale BM", createdAt: T0 }] },
    readingState: {},
    tombstones: {},
  };

  const r1 = await storage.importReleafBackupPayload(remotePayload, { mode: "merge" });
  assert.equal(r1.changed, true);
  assert.deepEqual(r1.changedAnnotsDocs, ["fp:tomb-1"]);
  const afterAnnots = await storage.idbLoadAnnotations(docT);
  assert.equal(afterAnnots.length, 2); // a1 + a-remote-new (a-del stayed deleted!)
  assert.equal(afterAnnots[0].color, "green"); // local tie preserved!
  assert.equal(afterAnnots[0].comments.length, 1); // c-del stayed deleted!
  assert.equal(afterAnnots[0].comments[0].text, "local c");
  const afterBm = await storage.idbLoadBookmarks(docT);
  assert.equal(afterBm[0].title, "Local BM");
  const afterMeta = await storage.idbGetLibraryMeta("fp:tomb-1");
  assert.equal(afterMeta.annotCount, 2); // true merged count, not Math.max

  // Re-importing equivalent state reports changed === false (never resets UI/undo)
  const r2 = await storage.importReleafBackupPayload(
    {
      schema: "releaf-backup",
      schemaVersion: 2,
      libraryMeta: [{ key: "fp:tomb-1", name: "tomb.pdf", title: "Tomb", annotCount: 2, lastOpenedAt: T0 + 100 }],
      annotations: { "fp:tomb-1": afterAnnots },
      bookmarks: { "fp:tomb-1": afterBm },
      readingState: {},
      tombstones: await storage.idbGetAllTombstones(),
    },
    { mode: "merge" },
  );
  assert.equal(r2.changed, false);
  assert.deepEqual(r2.changedAnnotsDocs, []);

  // Book deletion tombstone removes book and prevents resurrection
  const libT = new LibraryController();
  await libT.init();
  await libT.deleteLibraryEntry("fp:tomb-1");
  assert.equal(await storage.idbGetLibraryMeta("fp:tomb-1"), null);
  await storage.importReleafBackupPayload(remotePayload, { mode: "merge" });
  assert.equal(await storage.idbGetLibraryMeta("fp:tomb-1"), null);
}

// ── 9. Multi-pointer preservation, fallback & relative origin device ──────────
{
  await storage.idbClearLibrary();
  await storage.idbClearTombstonesStore();
  const openedNames = [];
  const libP = new LibraryController({
    onOpenFile: async (f) => openedNames.push(f.name),
  });
  await libP.init();

  // Seed doc with OneDrive + Drive pointers
  await storage.idbSaveLibraryMeta({
    key: "fp:multi-1",
    name: "multi.pdf",
    title: "Multi",
    size: 16,
    pageCount: 2,
    onedriveItemId: "od-multi-id",
    driveFileId: "gd-multi-id",
    hasFile: false,
    hasHandle: false,
    sourceKind: "onedrive",
    lastOpenedAt: 100,
  });

  // Re-opening from a local fs-file handle must preserve BOTH cloud pointers
  const localF = makeFakeFile("multi.pdf", 16, 5);
  sources.attachFileSource(localF, { kind: "fs-file", handle: { name: "multi.pdf", getFile: async () => localF, queryPermission: async () => "granted" } });
  await libP.recordOpenedDocument({
    file: localF,
    contentId: "fp:multi-1",
    name: "multi.pdf",
    size: 16,
    pageCount: 2,
    isReflow: false,
  });
  const mAfter = await storage.idbGetLibraryMeta("fp:multi-1");
  assert.equal(mAfter.hasHandle, true);
  assert.equal(mAfter.onedriveItemId, "od-multi-id");
  assert.equal(mAfter.driveFileId, "gd-multi-id");

  // Simulate missing local handle -> falls back to cloud pointer (OneDrive -> Drive)
  await storage.idbSaveFileHandle("fp:multi-1", {
    handle: {
      name: "multi.pdf",
      queryPermission: async () => "granted",
      getFile: async () => {
        const err = new Error("missing");
        err.name = "NotFoundError";
        throw err;
      },
    },
    kind: "fs-file",
  });
  onedrive._setMockOneDriveTokenForTest("mock-od-token", 3600);
  gdrive.saveGdriveConfig({ clientId: "test.apps.googleusercontent.com", apiKey: "k" });
  globalThis.google = {
    accounts: {
      oauth2: {
        initTokenClient: ({ callback }) => ({
          requestAccessToken: () => callback({ access_token: "mock-gd-token", expires_in: 3600 }),
        }),
      },
    },
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    // OneDrive returns 404 -> must fall back to Google Drive pointer!
    if (u.includes("graph.microsoft.com")) return new Response("Not found", { status: 404 });
    if (u.includes("drive/v3/files/gd-multi-id?alt=media")) {
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };
  try {
    await libP.openLibraryEntry("fp:multi-1");
    assert.deepEqual(openedNames, ["multi.pdf"]);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Relative origin device: PC-only book imported on another device preserves originDeviceId
  await storage.importReleafBackupPayload(
    {
      schema: "releaf-backup",
      schemaVersion: 2,
      libraryMeta: [
        {
          key: "fp:pc-only",
          name: "pc.pdf",
          title: "PC Only",
          originDeviceId: "dev-other-pc",
          originDeviceLabel: "Desktop",
          lastOpenedAt: 999,
        },
      ],
      annotations: {},
      readingState: {},
      bookmarks: {},
    },
    { mode: "merge" },
  );
  const pcMeta = await storage.idbGetLibraryMeta("fp:pc-only");
  assert.equal(pcMeta.originDeviceId, "dev-other-pc");
  assert.equal(pcMeta.originDeviceLabel, "Desktop");
  assert.equal(pcMeta.hasFile, false);
  assert.equal(pcMeta.hasHandle, false);
}

// ── 10. OneDrive CORS fallback, 401 refresh, malformed abort, chunked upload & LRU ──
{
  await storage.idbClearLibrary();
  await storage.idbClearTombstonesStore();
  onedrive.saveOneDriveConfig({ clientId: "00000000-1111-2222-3333-444444444444" });
  onedrive._setMockOneDriveTokenForTest("expired-tok", 3600, "rt-1");

  const origFetch = globalThis.fetch;
  let tokenCalls = 0;
  let putCalled = false;
  let etagRetries = 0;
  const chunkPutHeaders = [];

  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("oauth2/v2.0/token")) {
      tokenCalls++;
      return new Response(
        JSON.stringify({ access_token: "refreshed-tok", refresh_token: "rt-2", expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    // 1) Simulate CORS TypeError on /content redirect -> must fallback to metadata downloadUrl!
    if (u.includes("/me/drive/items/od-cors/content")) {
      throw new TypeError("Failed to fetch");
    }
    if (u.includes("/me/drive/items/od-cors")) {
      return new Response(
        JSON.stringify({
          id: "od-cors",
          name: "cors.pdf",
          "@microsoft.graph.downloadUrl": "https://dl.1drv.mock/cors",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u === "https://dl.1drv.mock/cors") {
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    }
    // 2) Simulate 401 on first request -> graphFetch must refresh via refresh_token!
    if (u.includes("/me/drive/special/approot:/releaf-index.json:/content") && (!opts.method || opts.method === "GET")) {
      const auth = new Headers(opts.headers).get("Authorization");
      if (auth === "Bearer expired-tok") {
        return new Response("Unauthorized", { status: 401 });
      }
      if (etagRetries === 0) {
        return new Response("{malformed json", { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }
    if (u.includes("/me/drive/special/approot:/releaf-sync.json")) {
      return new Response("Not found", { status: 404 });
    }
    if (u.includes("/me/drive/special/approot:/releaf-index.json:/content") && opts.method === "PUT") {
      putCalled = true;
      return new Response(JSON.stringify({ id: "idx-1" }), { status: 200 });
    }
    if (u.includes(":/createUploadSession")) {
      return new Response(JSON.stringify({ uploadUrl: "https://up.1drv.mock/session-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u === "https://up.1drv.mock/session-1") {
      const hdrs = new Headers(opts.headers);
      chunkPutHeaders.push({
        auth: hdrs.get("Authorization"),
        range: hdrs.get("Content-Range"),
      });
      const isLast = hdrs.get("Content-Range")?.startsWith("bytes 3276800-");
      return new Response(
        JSON.stringify(isLast ? { id: "od-big-book-1" } : { nextExpectedRanges: ["3276800-"] }),
        { status: isLast ? 201 : 202, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("/me/drive/items/") && opts.method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    return new Response("Not found", { status: 404 });
  };

  try {
    // CORS fallback works
    const corsDl = await onedrive.downloadOneDriveFile("od-cors", { name: "cors.pdf" });
    assert.equal(corsDl.ok, true);

    // Malformed remote JSON aborts WITHOUT overwriting!
    const aborted = await onedrive.syncBackupWithOneDrive({ appVersion: "0.10.2", silent: true });
    assert.equal(aborted.ok, false);
    assert.equal(aborted.reason, "remote-read-error");
    assert.equal(putCalled, false);
    assert.equal(tokenCalls, 1);

    // Chunked upload (> 3.5 MB) uses 320 KiB chunks and NO Authorization header
    etagRetries = 1;
    const bigBytes = new Uint8Array(3_800_000);
    const bigFile = new File([bigBytes], "grande.pdf", { type: "application/pdf" });
    const upRes = await onedrive.uploadOneDriveAppFile("books/grande.pdf", bigFile);
    assert.equal(upRes.ok, true);
    assert.equal(chunkPutHeaders.length, 2);
    assert.equal(chunkPutHeaders[0].auth, null);
    assert.equal(chunkPutHeaders[0].range, "bytes 0-3276799/3800000");
    assert.equal(chunkPutHeaders[1].auth, null);
    assert.equal(chunkPutHeaders[1].range, "bytes 3276800-3799999/3800000");

    // Cloud library LRU eviction when budget exceeded
    cloudSyncMod.saveCloudPrefs({ activeProvider: "onedrive", cloudBudgetMb: 512, cloudAutoEvict: true });
    await storage.idbSaveLibraryMeta({
      key: "fp:old-cloud-book",
      name: "old.pdf",
      size: 400 * 1024 * 1024,
      lastOpenedAt: 100,
      cloudAppFile: { provider: "onedrive", itemId: "old-od-id", path: "books/old.pdf", size: 400 * 1024 * 1024, pinnedInCloud: false },
    });
    const cs = new cloudSyncMod.CloudSyncController({ appVersion: "0.10.2" });
    const newFake = { size: 200 * 1024 * 1024, type: "application/pdf", slice: () => new Blob([new Uint8Array(100)]) };
    // Test _evictCloudBooksIfNeeded directly with 200 MB + 400 MB > 512 MB
    const ev = await cs._evictCloudBooksIfNeeded("onedrive", newFake.size, "fp:new-book");
    assert.equal(ev.ok, true);
    assert.equal(ev.evicted, 1);
    const oldAfter = await storage.idbGetLibraryMeta("fp:old-cloud-book");
    assert.equal(oldAfter.cloudAppFile, undefined);
  } finally {
    globalThis.fetch = origFetch;
  }
}

// ── 11. Google Drive silent expiration & Local Folder read-error guard ────────
{
  gdrive.clearDriveToken();
  await gdrive.connectDrive();
  assert.equal(gdrive.isGdriveLinked(), true);
  gdrive.clearDriveToken();

  // Silent sync when Drive token expired must NOT invoke interactive OAuth, and marks sessionExpired
  let oauthCalls = 0;
  globalThis.google = {
    accounts: {
      oauth2: {
        initTokenClient: () => ({
          requestAccessToken: () => { oauthCalls++; },
        }),
      },
    },
  };
  const silentDrive = await gdrive.syncBackupWithDrive({ appVersion: "0.10.2", silent: true });
  assert.equal(silentDrive.ok, false);
  assert.equal(silentDrive.reason, "session-expired");
  assert.equal(oauthCalls, 0);
  assert.equal(gdrive.getGdriveLinkState().sessionExpired, true);

  // saveGdriveConfig resets linked state
  gdrive.saveGdriveConfig({ clientId: "", apiKey: "" });
  assert.equal(gdrive.isGdriveLinked(), false);

  // Local folder non-NotFoundError read error must abort WITHOUT overwriting file
  let folderWritten = false;
  await storage.idbSaveFileHandle(sources.SYNC_FOLDER_KEY, {
    kind: "fs-dir",
    name: "BadFolder",
    handle: {
      name: "BadFolder",
      queryPermission: async () => "granted",
      getFileHandle: async () => ({
        getFile: async () => ({ text: async () => "{broken json" }),
        createWritable: async () => ({
          write: async () => { folderWritten = true; },
          close: async () => {},
        }),
      }),
    },
  });
  const folderRes = await sources.syncBackupWithLinkedFolder({ appVersion: "0.10.2", prompt: false });
  assert.equal(folderRes.ok, false);
  assert.equal(folderRes.reason, "remote-read-error");
  assert.equal(folderWritten, false);
}

console.log("JS_UNIT_TESTS_OK");
