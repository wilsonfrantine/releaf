import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { filterAndSortLibraryItems } from "../../web/js/library.js";
import {
  CUSTOM_WIDTH_MAX,
  CUSTOM_WIDTH_MIN,
  S,
  applyPaper,
  getActiveReflowPrefs,
  getEffectiveReflowWidthPx,
  getPaperEngineKey,
  isTextReflowKind,
  resolvePaperForDoc,
  resolveReflowMaxWidth,
} from "../../web/js/state.js";

test("filterAndSortLibraryItems filters by document category (reading/article/document/all)", () => {
  const items = [
    { key: "k1", kind: "epub", name: "romance.epub", pageCount: 1, lastOpenedAt: 300 },
    { key: "k2", kind: "md", name: "notas.md", pageCount: 1, lastOpenedAt: 200 },
    { key: "k3", kind: "pdf", name: "boleto.pdf", pageCount: 1, lastOpenedAt: 100 },
    {
      key: "k4",
      kind: "pdf",
      name: "manual.pdf",
      pageCount: 2,
      docCategory: "article",
      docCategorySource: "user",
      lastOpenedAt: 50,
    },
  ];

  assert.deepEqual(
    filterAndSortLibraryItems(items, { category: "all" }).map((x) => x.key),
    ["k1", "k2", "k3", "k4"],
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { category: "reading" }).map((x) => x.key),
    ["k1"],
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { category: "article" }).map((x) => x.key),
    ["k2", "k4"],
  );
  assert.deepEqual(
    filterAndSortLibraryItems(items, { category: "document" }).map((x) => x.key),
    ["k3"],
  );
});

test("resolveReflowMaxWidth supports presets, full, custom clamping, and paged gutter", () => {
  assert.equal(resolveReflowMaxWidth("narrow"), "560px");
  assert.equal(resolveReflowMaxWidth("comfort"), "700px");
  assert.equal(resolveReflowMaxWidth("wide"), "min(960px, calc(100% - 32px))");
  assert.equal(resolveReflowMaxWidth("full"), "min(1280px, calc(100% - 32px))");
  assert.equal(resolveReflowMaxWidth("full", null, { isPaged: true }), "min(1280px, calc(100cqi - 48px))");
  assert.equal(resolveReflowMaxWidth("custom", 1120), "min(1120px, calc(100% - 32px))");
  assert.equal(
    resolveReflowMaxWidth("custom", 200),
    `min(${CUSTOM_WIDTH_MIN}px, calc(100% - 32px))`,
  );
  assert.equal(
    resolveReflowMaxWidth("custom", 2500),
    `min(${CUSTOM_WIDTH_MAX}px, calc(100% - 32px))`,
  );
  assert.equal(resolveReflowMaxWidth("custom", null), "700px");
  assert.equal(getEffectiveReflowWidthPx("full"), 1280);
  assert.equal(getEffectiveReflowWidthPx("custom", 980), 980);
});

test("getActiveReflowPrefs isolates EPUB from Markdown and TXT", () => {
  assert.equal(isTextReflowKind("md"), true);
  assert.equal(isTextReflowKind("txt"), true);
  assert.equal(isTextReflowKind("epub"), false);
  assert.equal(isTextReflowKind("pdf"), false);

  assert.equal(getActiveReflowPrefs({ kind: "epub", isReflow: true }), S.ebookPrefs);
  assert.equal(getActiveReflowPrefs({ kind: "md", isReflow: true }), S.markdownPrefs);
  assert.equal(getActiveReflowPrefs({ kind: "txt", isReflow: true }), S.markdownPrefs);
  assert.notEqual(S.ebookPrefs, S.markdownPrefs);
});

test("applyPaper and resolvePaperForDoc isolate paper per engine without overwriting global default", () => {
  const prevDefault = S.defaultPaper;
  const prevEngine = { ...S.enginePapers };
  const prevPaper = S.paper;

  try {
    const pdfDoc = { kind: "pdf", isReflow: false };
    const epubDoc = { kind: "epub", isReflow: true };
    const mdDoc = { kind: "md", isReflow: true };
    const txtDoc = { kind: "txt", isReflow: true };

    assert.equal(getPaperEngineKey(pdfDoc), "pdf");
    assert.equal(getPaperEngineKey(epubDoc), "epub");
    assert.equal(getPaperEngineKey(mdDoc), "text");
    assert.equal(getPaperEngineKey(txtDoc), "text");
    assert.equal(getPaperEngineKey(null), null);

    S.enginePapers = {};
    applyPaper("original", { persistGlobal: false });
    assert.equal(resolvePaperForDoc(epubDoc), "original");
    assert.equal(resolvePaperForDoc(mdDoc), "original");

    applyPaper("sepia", { doc: epubDoc });
    applyPaper("dark", { doc: mdDoc });
    applyPaper("night", { doc: pdfDoc });

    assert.equal(S.defaultPaper, "original");
    assert.equal(resolvePaperForDoc(epubDoc), "sepia");
    assert.equal(resolvePaperForDoc(mdDoc), "dark");
    assert.equal(resolvePaperForDoc(txtDoc), "dark");
    assert.equal(resolvePaperForDoc(pdfDoc), "night");
    assert.equal(resolvePaperForDoc(null), "original");

    // Global paper update from Home clears per-engine overrides so all formats honor the new choice
    applyPaper("sepia", { persistGlobal: false, clearEngineOverrides: true });
    assert.equal(S.defaultPaper, "sepia");
    assert.deepEqual(S.enginePapers, {});
    assert.equal(resolvePaperForDoc(epubDoc), "sepia");
    assert.equal(resolvePaperForDoc(mdDoc), "sepia");
    assert.equal(resolvePaperForDoc(pdfDoc), "sepia");
  } finally {
    S.defaultPaper = prevDefault;
    S.enginePapers = prevEngine;
    S.paper = prevPaper;
  }
});

test("theme and paper remain decoupled in CSS and reader.setPaper never clobbers global default", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const readerJs = fs.readFileSync(path.resolve(here, "../../web/js/reader.js"), "utf8");
  const focusCss = fs.readFileSync(path.resolve(here, "../../web/css/focus-responsive.css"), "utf8");
  const tokensCss = fs.readFileSync(path.resolve(here, "../../web/css/tokens.css"), "utf8");
  const reflowCss = fs.readFileSync(path.resolve(here, "../../web/css/reader-reflow.css"), "utf8");

  assert.doesNotMatch(readerJs, /setPaper\([^)]*\)\s*\{\s*applyPaper\(/, "reader.setPaper must not clobber global paper via applyPaper()");
  assert.doesNotMatch(focusCss, /\.workspace\[data-mode="read"\]\[data-paper="dark"\]\s*\{/, "dark paper must not override workspace UI theme tokens");
  assert.doesNotMatch(focusCss, /\.workspace\[data-mode="read"\]\[data-paper="sepia"\]\s+\.reader-scroll/, "sepia paper must not override PDF canvas background");
  assert.doesNotMatch(focusCss, /\.workspace\[data-mode="read"\]\[data-paper="dark"\]\s+\.reader-scroll/, "dark paper must not override PDF canvas background");
  assert.match(focusCss, /\.workspace\[data-mode="read"\]\[data-paper="night"\]\s*\{/, "night (AMOLED) paper must fuse workspace chrome to pure black");
  assert.doesNotMatch(tokensCss, /:root\[data-read-paper="dark"\]/, "tokens.css must not override :root --bg-app for dark paper");
  assert.match(tokensCss, /:root\[data-read-paper="night"\]/, "tokens.css must override :root --bg-app for night (AMOLED) paper");

  const sepiaBlock = reflowCss.match(/\.reflow-view\[data-paper="sepia"\][\s\S]*?\}/)?.[0] || "";
  const darkBlock = reflowCss.match(/\.reflow-view\[data-paper="dark"\][\s\S]*?\}/)?.[0] || "";
  const nightBlock = reflowCss.match(/\.reflow-view\[data-paper="night"\][\s\S]*?\}/)?.[0] || "";
  assert.doesNotMatch(sepiaBlock, /--rf-canvas:/, "sepia paper must inherit --rf-canvas from active UI theme");
  assert.doesNotMatch(darkBlock, /--rf-canvas:/, "dark paper must inherit --rf-canvas from active UI theme");
  assert.match(nightBlock, /--rf-canvas:\s*#000000;/, "night (AMOLED) paper must set --rf-canvas to #000000");
});

test("documentation guides exist, cross-link with backlinks, and are cached in SW", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const docsDir = path.resolve(here, "../../web/docs");
  const swPath = path.resolve(here, "../../web/sw.js");
  const swText = fs.readFileSync(swPath, "utf8");

  const folderGuide = fs.readFileSync(path.join(docsDir, "pasta-de-notas.md"), "utf8");
  const exampleNote = fs.readFileSync(path.join(docsDir, "exemplo-nota-conectada.md"), "utf8");
  const cloudGuide = fs.readFileSync(path.join(docsDir, "nuvem-e-drive.md"), "utf8");

  assert.ok(folderGuide.includes("Obsidian"), "folder guide should mention Obsidian kindly");
  assert.ok(folderGuide.includes("```mermaid"), "folder guide should include a Mermaid diagram");
  assert.ok(folderGuide.includes("[[exemplo-nota-conectada"), "folder guide should link to the real example note");
  assert.ok(folderGuide.includes("![[exemplo-nota-conectada#^trecho-citado]]"), "folder guide should transclude the real example block");
  assert.ok(folderGuide.includes("[[nuvem-e-drive"), "folder guide should link to the cloud/drive guide");
  assert.ok(folderGuide.includes("#releaf-action-notes-folder"), "folder guide should link to folder picker");
  assert.ok(folderGuide.includes("#releaf-action-home"), "folder guide should link back to shelf");

  assert.ok(exampleNote.includes("^trecho-citado"), "example note must define ^trecho-citado block");
  assert.ok(exampleNote.includes("[[pasta-de-notas"), "example note must provide a backlink to pasta-de-notas");
  assert.ok(exampleNote.includes("#releaf-action-home"), "example note should link back to shelf");

  assert.ok(cloudGuide.includes("OneDrive") && cloudGuide.includes("Google Drive"), "cloud guide should cover both providers");
  assert.ok(cloudGuide.includes("```mermaid"), "cloud guide should include a Mermaid diagram");
  assert.ok(cloudGuide.includes("#releaf-action-cloud"), "cloud guide should link to cloud options");
  assert.ok(cloudGuide.includes("[[pasta-de-notas"), "cloud guide should cross-link to pasta-de-notas");

  for (const rel of [
    '"./docs/pasta-de-notas.md"',
    '"./docs/exemplo-nota-conectada.md"',
    '"./docs/nuvem-e-drive.md"',
  ]) {
    assert.ok(swText.includes(rel), `web/sw.js must cache ${rel}`);
  }
});
