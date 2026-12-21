import assert from "node:assert/strict";
import test from "node:test";

import {
  isImageFilePath,
  isMarkdownFilePath,
  matchVaultEntry,
  normalizeNoteLookupKey,
  normalizeVaultPath,
  parseEmbedSizeSpec,
  parseTargetRef,
  resolveRelativeVaultPath,
} from "../../web/js/markdown-vault.js";

test("normalizeVaultPath decodes URIs, normalizes slashes, and prevents root traversal", () => {
  assert.equal(normalizeVaultPath("Notas/Estudos/DNA%202026.md"), "Notas/Estudos/DNA 2026.md");
  assert.equal(normalizeVaultPath("\\pasta\\sub\\./nota.md#sec?a=1"), "pasta/sub/nota.md");
  assert.equal(normalizeVaultPath("a/b/../c/./d.png"), "a/c/d.png");
  assert.equal(normalizeVaultPath("../../../etc/passwd"), "etc/passwd");
  assert.equal(normalizeVaultPath("/raiz/nota.md"), "raiz/nota.md");
});

test("resolveRelativeVaultPath resolves relative to current document directory", () => {
  assert.equal(resolveRelativeVaultPath("Biologia/Genetica/PCR.md", "anexos/gel.png"), "Biologia/Genetica/anexos/gel.png");
  assert.equal(resolveRelativeVaultPath("Biologia/Genetica/PCR.md", "../Imagens/dna.png"), "Biologia/Imagens/dna.png");
  assert.equal(resolveRelativeVaultPath("PCR.md", "./foto%201.jpg"), "foto 1.jpg");
  assert.equal(resolveRelativeVaultPath("A/B/C.md", "/Compartilhado/logo.svg"), "Compartilhado/logo.svg");
});

test("parseTargetRef and parseEmbedSizeSpec split headings, block IDs, and image dimensions", () => {
  assert.deepEqual(parseTargetRef("Nota A#Introdução"), {
    pathPart: "Nota A",
    headingPart: "Introdução",
    isBlockRef: false,
    blockId: "",
  });
  assert.deepEqual(parseTargetRef("sub/Nota.md#^blk-42"), {
    pathPart: "sub/Nota.md",
    headingPart: "^blk-42",
    isBlockRef: true,
    blockId: "blk-42",
  });
  assert.deepEqual(parseEmbedSizeSpec("400"), { width: "400", height: "" });
  assert.deepEqual(parseEmbedSizeSpec("400x300"), { width: "400", height: "300" });
  assert.deepEqual(parseEmbedSizeSpec("Legenda"), { width: "", height: "" });
});

test("isImageFilePath, isMarkdownFilePath, and normalizeNoteLookupKey classify paths cleanly", () => {
  assert.equal(isImageFilePath("anexos/foto.PNG?v=1"), true);
  assert.equal(isImageFilePath("anexos/diagrama.svg"), true);
  assert.equal(isImageFilePath("notas/guia.md"), false);
  assert.equal(isMarkdownFilePath("notas/guia.MD"), true);
  assert.equal(isMarkdownFilePath("notas/guia.markdown"), true);
  assert.equal(isMarkdownFilePath("notas/guia.pdf"), false);
  assert.equal(normalizeNoteLookupKey("Notas/Revisão_PCR.md"), "revisao_pcr");
});

test("matchVaultEntry handles exact relative, root, shortest-path, proximity tie-breaking, and accents", () => {
  const makeEntry = (path, kind) => {
    const name = path.split("/").pop();
    const stem = kind === "md" ? name.replace(/\.(?:md|markdown)$/i, "") : name;
    return {
      path,
      lowerPath: path.toLowerCase(),
      name,
      lowerName: name.toLowerCase(),
      stem,
      lowerStem: stem.toLowerCase(),
      normStem: normalizeNoteLookupKey(stem),
      kind,
      handle: { name },
    };
  };

  const entries = [
    makeEntry("Biologia/Resumo.md", "md"),
    makeEntry("Quimica/Resumo.md", "md"),
    makeEntry("Notas/Introdução.md", "md"),
    makeEntry("Biologia/anexos/gel.png", "image"),
    makeEntry("anexos/capa.webp", "image"),
    makeEntry("Projeto/capa.png", "image"),
  ];

  // Relative to current document wins
  assert.equal(
    matchVaultEntry(entries, "anexos/gel.png", "Biologia/PCR.md", { preferKind: "image" })?.path,
    "Biologia/anexos/gel.png"
  );
  // Root path fallback
  assert.equal(
    matchVaultEntry(entries, "anexos/capa.webp", "Biologia/PCR.md", { preferKind: "image" })?.path,
    "anexos/capa.webp"
  );
  // Shortest-path tie-breaking prefers closest directory to current note
  assert.equal(
    matchVaultEntry(entries, "Resumo", "Biologia/Genetica/PCR.md", { preferKind: "md" })?.path,
    "Biologia/Resumo.md"
  );
  assert.equal(
    matchVaultEntry(entries, "Resumo", "Quimica/Organica/Alcanos.md", { preferKind: "md" })?.path,
    "Quimica/Resumo.md"
  );
  // Accent-insensitive note lookup
  assert.equal(
    matchVaultEntry(entries, "introducao", "Biologia/PCR.md", { preferKind: "md" })?.path,
    "Notas/Introdução.md"
  );
  // Explicit extension + case-insensitive path
  assert.equal(
    matchVaultEntry(entries, "quimica/resumo.md", "Biologia/PCR.md", { preferKind: "md" })?.path,
    "Quimica/Resumo.md"
  );
  // Image vs Markdown kind isolation
  assert.equal(
    matchVaultEntry(entries, "Resumo", "Biologia/PCR.md", { preferKind: "image" }),
    null
  );
});
