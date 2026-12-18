/** Zero-dependency Node unit tests for v0.13.0 features (PDF text cleanup, Obsidian/Anki exporters, shelf sort/filter, and docNote LWW merge). */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_JS = path.resolve(__dirname, "../../web/js");

const stores = new Map();
const lsMap = new Map();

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
      estimate: async () => ({ usage: 0, quota: 1024 * 1024 * 1024 }),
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

const { cleanPdfText } = await import(pathToFileURL(path.join(WEB_JS, "utils.js")).href);
const { buildAnnotationsMarkdown, buildAnkiCsv } = await import(
  pathToFileURL(path.join(WEB_JS, "exporters.js")).href
);
const { filterAndSortLibraryItems } = await import(
  pathToFileURL(path.join(WEB_JS, "library.js")).href
);
const storage = await import(pathToFileURL(path.join(WEB_JS, "storage.js")).href);

// 1. cleanPdfText
{
  const raw =
    "O desenvolvi-\nmento   de software\u00AD\nprecisa de rigor.\n\n- Primeiro item\n- Segundo   item\n\n1. Passo   um";
  const cleaned = cleanPdfText(raw);
  assert.equal(
    cleaned,
    "O desenvolvimento de software precisa de rigor.\n\n- Primeiro item\n- Segundo item\n\n1. Passo um"
  );
  assert.equal(cleanPdfText(""), "");
}

// 2. buildAnnotationsMarkdown (Obsidian/Logseq YAML frontmatter + optional docNote)
{
  const doc = { title: 'Livro: "Teste"', author: "Maria Silva", name: "livro.pdf", isReflow: false };
  const annots = [
    {
      id: "a1",
      page: 4,
      type: "highlight",
      color: "yellow",
      quote: "Trecho importante.",
      comments: [{ id: "c1", text: "Minha reflexão", createdAt: 1700000000000 }],
      createdAt: 1700000000000,
    },
  ];
  const mdWithNote = buildAnnotationsMarkdown(doc, annots, { docNote: "Tese central do livro." });
  assert.ok(mdWithNote.startsWith("---\n"));
  assert.ok(mdWithNote.includes('title: "Livro: \\"Teste\\""'));
  assert.ok(mdWithNote.includes('author: "Maria Silva"'));
  assert.ok(mdWithNote.includes("format: pdf"));
  assert.ok(mdWithNote.includes("tags:\n  - releaf"));
  assert.ok(mdWithNote.includes("## Nota geral / Fichamento\n\nTese central do livro."));
  assert.ok(mdWithNote.includes("## Página 4"));
  assert.ok(mdWithNote.includes("> [Essencial] Trecho importante."));

  const mdNoAuthorNoNote = buildAnnotationsMarkdown(
    { title: "Notas", name: "notas.md", isReflow: true, kind: "md" },
    annots,
    { docNote: "   " }
  );
  assert.ok(!mdNoAuthorNoNote.includes("author:"));
  assert.ok(!mdNoAuthorNoNote.includes("## Nota geral / Fichamento"));
}

// 3. buildAnkiCsv (only highlight + comment pairs, RFC 4180 escaping, BOM)
{
  const doc = { title: "Dom Casmurro", name: "Dom Casmurro (Ed. 1).epub", isReflow: true, kind: "epub" };
  const annots = [
    { id: "h_no_comment", page: 2, type: "highlight", quote: "Sem comentário", createdAt: 1 },
    {
      id: "note_no_quote",
      page: 3,
      type: "note",
      comments: [{ id: "c0", text: "Nota solta", createdAt: 2 }],
      createdAt: 2,
    },
    {
      id: "pair_1",
      page: 5,
      chapterTitle: "Cap. V",
      type: "highlight",
      quote: 'Capitu, "olhos de ressaca", sorriu.',
      comments: [
        { id: "c1", text: "Metáfora central,\nrecorrente no livro", createdAt: 3 },
      ],
      createdAt: 3,
    },
  ];

  const { csv, count } = buildAnkiCsv(doc, annots);
  assert.equal(count, 1, "Only highlight+comment pairs must produce flashcards");
  assert.ok(csv.startsWith("\uFEFFFrente,Verso,Tags\n"));
  assert.ok(csv.includes('""olhos de ressaca""'));
  assert.ok(csv.includes("— Dom Casmurro (Cap. V)"));
  assert.ok(csv.includes('"Metáfora central,\nrecorrente no livro"'));
  assert.ok(csv.includes("releaf dom-casmurro-ed-1"));

  const empty = buildAnkiCsv(doc, [{ id: "h1", page: 1, quote: "Só destaque" }]);
  assert.equal(empty.count, 0);
  assert.equal(empty.csv, "");
}

// 4. filterAndSortLibraryItems
{
  const items = [
    { key: "k1", title: "Zebra", kind: "pdf", hasFile: true, annotCount: 0, docNote: "", progressPct: 20, lastOpenedAt: 300 },
    { key: "k2", title: "Abacate", kind: "epub", hasFile: false, hasHandle: true, annotCount: 0, docNote: "Resumo", progressPct: 90, lastOpenedAt: 100 },
    { key: "k3", title: "Meio", kind: "pdf", hasFile: false, hasHandle: false, annotCount: 3, docNote: "", progressPct: 50, lastOpenedAt: 200 },
  ];

  assert.deepEqual(
    filterAndSortLibraryItems(items, { sortBy: "recent" }).map((x) => x.key),
    ["k1", "k3", "k2"]
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { sortBy: "title" }).map((x) => x.key),
    ["k2", "k3", "k1"]
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { sortBy: "progress" }).map((x) => x.key),
    ["k2", "k3", "k1"]
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { onlyOffline: true }).map((x) => x.key),
    ["k1", "k2"]
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { onlyWithNotes: true }).map((x) => x.key),
    ["k3", "k2"]
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { format: "pdf", onlyWithNotes: true }).map((x) => x.key),
    ["k3"]
  );
}

// 5. idbSaveDocNote / idbLoadDocNote & independent LWW docNote merge
{
  stores.clear();
  const doc = { contentId: "fp:docnote-test", name: "artigo.pdf", title: "Artigo", pageCount: 10 };
  const saved = await storage.idbSaveDocNote(doc, "Fichamento local mais recente");
  const loaded = await storage.idbLoadDocNote(doc);
  assert.equal(loaded.text, "Fichamento local mais recente");
  assert.equal(loaded.updatedAt, saved.updatedAt);

  // Incoming backup has newer lastOpenedAt, but older docNoteUpdatedAt -> must NOT overwrite local docNote
  await storage.importReleafBackupPayload({
    schema: "releaf-backup",
    schemaVersion: 2,
    libraryMeta: [
      {
        key: "fp:docnote-test",
        name: "artigo.pdf",
        title: "Artigo",
        kind: "pdf",
        pageCount: 10,
        lastOpenedAt: saved.updatedAt + 60_000,
        docNote: "Nota antiga de outro aparelho",
        docNoteUpdatedAt: saved.updatedAt - 60_000,
      },
    ],
    annotations: {},
    readingState: {},
    bookmarks: {},
    tombstones: {},
  });

  const afterOlderMerge = await storage.idbLoadDocNote(doc);
  assert.equal(afterOlderMerge.text, "Fichamento local mais recente");

  // Incoming backup with newer docNoteUpdatedAt -> MUST update local docNote
  await storage.importReleafBackupPayload({
    schema: "releaf-backup",
    schemaVersion: 2,
    libraryMeta: [
      {
        key: "fp:docnote-test",
        name: "artigo.pdf",
        title: "Artigo",
        kind: "pdf",
        pageCount: 10,
        lastOpenedAt: saved.updatedAt,
        docNote: "Fichamento atualizado",
        docNoteUpdatedAt: saved.updatedAt + 120_000,
      },
    ],
    annotations: {},
    readingState: {},
    bookmarks: {},
    tombstones: {},
  });

  const afterNewerMerge = await storage.idbLoadDocNote(doc);
  assert.equal(afterNewerMerge.text, "Fichamento atualizado");
}

// 6. CSP connect-src covers OneDrive personal/business & Google Drive download hosts
{
  const indexHtml = fs.readFileSync(path.resolve(__dirname, "../../web/index.html"), "utf8");
  const cspMatch = indexHtml.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(cspMatch, "web/index.html must declare a Content-Security-Policy meta tag");
  const connectDirective = cspMatch[1]
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith("connect-src "));
  assert.ok(connectDirective, "CSP must declare connect-src");
  const connectHosts = new Set(connectDirective.split(/\s+/).slice(1));
  const requiredHosts = [
    "https://graph.microsoft.com",
    "https://login.microsoftonline.com",
    "https://api.onedrive.com",
    "https://*.onedrive.com",
    "https://onedrive.live.com",
    "https://*.microsoftpersonalcontent.com",
    "https://*.sharepoint.com",
    "https://*.sharepointonline.com",
    "https://*.1drv.com",
    "https://*.files.1drv.com",
    "https://*.livefilestore.com",
    "https://*.storage.live.com",
    "https://*.svc.ms",
    "https://www.googleapis.com",
  ];
  for (const host of requiredHosts) {
    assert.ok(connectHosts.has(host), `CSP connect-src missing required host: ${host}`);
  }
}

console.log("v013_features.test.mjs: all assertions passed");
