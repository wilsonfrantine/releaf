import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  MERMAID_TEMPLATES,
  applyMarkdownFormat,
  buildMarkdownTable,
  buildMermaidBlock,
  extractEditorStats,
  insertMarkdownBlock,
  isEditableDoc,
  isEditableKind,
  rankWikilinkCandidates,
  reanchorAnnotationsAfterEdit,
} from "../../web/js/editor-reanchor.js";
import {
  detectLivePreviewBlocks,
  getActiveLines,
  isRangeTouchedBySelection,
} from "../../web/js/markdown-live-preview.js";
import { filterAndSortLibraryItems } from "../../web/js/library.js";
import { DEFAULT_EDITOR_PREFS, loadEditorPrefs } from "../../web/js/state.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, "../..");

test("isEditableKind and isEditableDoc distinguish editable docs and built-in guides", () => {
  assert.equal(isEditableKind("md"), true);
  assert.equal(isEditableKind("txt"), true);
  assert.equal(isEditableKind("pdf"), false);
  assert.equal(isEditableKind("epub"), false);

  assert.equal(isEditableDoc({ kind: "md" }), true);
  assert.equal(isEditableDoc({ kind: "txt" }), true);
  assert.equal(isEditableDoc({ kind: "md", isBuiltInGuide: true }), false);
  assert.equal(isEditableDoc({ kind: "pdf" }), false);
  assert.equal(isEditableDoc(null), false);
});

test("extractEditorStats counts words, chars, and lines", () => {
  assert.deepEqual(extractEditorStats(""), { words: 0, chars: 0, lines: 1 });
  assert.deepEqual(extractEditorStats("Olá mundo\nSegunda linha"), {
    words: 4,
    chars: 23,
    lines: 2,
  });
});

test("reanchorAnnotationsAfterEdit keeps unchanged, shifts moved, handles duplicates, normalizes space, fuzzy matches, and marks stale", () => {
  const oldText = "Introdução.\nTrecho repetido aqui.\nMais texto.\nUm parágrafo bem longo que começa com uma ideia clara e termina com conclusão sólida.\nTrecho repetido aqui.\nTrecho que vai sumir.";
  const newText =
    "Novo parágrafo bem maior adicionado antes.\n\nIntrodução.\nTrecho repetido aqui.\nMais texto.\n" +
    "Um parágrafo bem longo que começa com uma ideia clara e foi levemente revisado e termina com conclusão sólida.\n" +
    "Trecho   repetido\naqui.";

  const idxIntro = oldText.indexOf("Introdução.");
  const idxFirstDup = oldText.indexOf("Trecho repetido aqui.");
  const idxSecondDup = oldText.lastIndexOf("Trecho repetido aqui.");
  const idxLong = oldText.indexOf("Um parágrafo bem longo");
  const longQuote = "Um parágrafo bem longo que começa com uma ideia clara e termina com conclusão sólida.";
  const idxGone = oldText.indexOf("Trecho que vai sumir.");

  const input = [
    { id: "a1", quote: "Introdução.", startOffset: idxIntro, endOffset: idxIntro + 11, comment: "início" },
    { id: "a2", quote: "Trecho repetido aqui.", startOffset: idxFirstDup, endOffset: idxFirstDup + 21 },
    { id: "a3", quote: "Trecho repetido aqui.", startOffset: idxSecondDup, endOffset: idxSecondDup + 21 },
    { id: "a4", quote: longQuote, startOffset: idxLong, endOffset: idxLong + longQuote.length },
    { id: "a5", quote: "Trecho que vai sumir.", startOffset: idxGone, endOffset: idxGone + 21, comment: "preservar!" },
    { id: "a6", type: "note", comment: "nota solta sem quote" },
  ];

  const { annotations, stats } = reanchorAnnotationsAfterEdit(input, newText, oldText);
  assert.equal(annotations.length, 6);
  assert.equal(stats.stale, 1);
  assert.equal(stats.reanchored, 4);

  const a1 = annotations.find((a) => a.id === "a1");
  assert.equal(newText.slice(a1.startOffset, a1.endOffset), "Introdução.");
  assert.equal(a1.staleAnchor, false);

  const a2 = annotations.find((a) => a.id === "a2");
  const a3 = annotations.find((a) => a.id === "a3");
  assert.equal(newText.slice(a2.startOffset, a2.endOffset), "Trecho repetido aqui.");
  // Second occurrence had whitespace changed (normalized match) and sits after the long paragraph.
  assert.ok(a3.startOffset > a2.startOffset);
  assert.equal(a3.staleAnchor, false);

  const a4 = annotations.find((a) => a.id === "a4");
  assert.equal(a4.staleAnchor, false);
  assert.ok(newText.slice(a4.startOffset, a4.endOffset).startsWith("Um parágrafo bem lon"));
  assert.ok(newText.slice(a4.startOffset, a4.endOffset).endsWith("om conclusão sólida."));

  const a5 = annotations.find((a) => a.id === "a5");
  assert.equal(a5.staleAnchor, true);
  assert.equal(a5.startOffset, -1);
  assert.equal(a5.endOffset, -1);
  assert.equal(a5.comment, "preservar!");

  const a6 = annotations.find((a) => a.id === "a6");
  assert.equal(a6.comment, "nota solta sem quote");
  assert.equal(a6.staleAnchor, undefined);
});

test("reanchorAnnotationsAfterEdit reports unchanged when offsets match exactly", () => {
  const txt = "Linha um\nLinha dois";
  const { annotations, stats } = reanchorAnnotationsAfterEdit(
    [{ id: "u1", quote: "Linha um", startOffset: 0, endOffset: 8 }],
    txt,
    txt
  );
  assert.equal(stats.unchanged, 1);
  assert.equal(stats.reanchored, 0);
  assert.equal(stats.stale, 0);
  assert.equal(annotations[0].startOffset, 0);
  assert.equal(annotations[0].endOffset, 8);
});

test("applyMarkdownFormat handles all 9 actions with and without selection", () => {
  assert.equal(applyMarkdownFormat("ola", 0, 3, "bold").text, "**ola**");
  assert.equal(applyMarkdownFormat("", 0, 0, "bold").text, "**negrito**");

  assert.equal(applyMarkdownFormat("ola", 0, 3, "italic").text, "*ola*");
  assert.equal(applyMarkdownFormat("", 0, 0, "italic").text, "*itálico*");

  assert.equal(applyMarkdownFormat("ola", 0, 3, "strike").text, "~~ola~~");
  assert.equal(applyMarkdownFormat("", 0, 0, "strike").text, "~~tachado~~");

  assert.equal(applyMarkdownFormat("ola", 0, 3, "highlight").text, "==ola==");
  assert.equal(applyMarkdownFormat("", 0, 0, "highlight").text, "==destaque==");

  assert.equal(applyMarkdownFormat("a\nb", 0, 3, "ol").text, "1. a\n2. b");
  assert.equal(applyMarkdownFormat("texto", 5, 5, "hr").text, "texto\n\n---\n");
  assert.equal(applyMarkdownFormat("dica", 0, 4, "callout").text, "> [!note] Nota\n> dica");
  assert.equal(
    applyMarkdownFormat("detalhe", 0, 7, "details").text,
    "<details>\n<summary>Título</summary>\n\ndetalhe\n</details>"
  );
  assert.equal(applyMarkdownFormat("x^2", 0, 3, "math").text, "$$\nx^2\n$$");

  assert.equal(applyMarkdownFormat("Conceito", 0, 8, "wikilink").text, "[[Conceito]]");
  assert.equal(applyMarkdownFormat("", 0, 0, "wikilink").text, "[[Nota]]");

  assert.equal(applyMarkdownFormat("Texto", 5, 5, "footnote").text, "Texto[^1]\n\n[^1]: Nota de rodapé");
  assert.equal(
    applyMarkdownFormat("Texto[^1]\n\n[^1]: Uma", 5, 5, "footnote").text,
    "Texto[^2][^1]\n\n[^1]: Uma\n\n[^2]: Nota de rodapé"
  );

  assert.equal(applyMarkdownFormat("code", 0, 4, "inlinecode").text, "`code`");
  assert.equal(applyMarkdownFormat("", 0, 0, "inlinecode").text, "`código`");

  assert.equal(applyMarkdownFormat("Releaf", 0, 6, "link").text, "[Releaf](https://)");
  assert.equal(applyMarkdownFormat("", 0, 0, "link").text, "[texto](https://)");

  assert.equal(applyMarkdownFormat("Titulo", 0, 6, "heading").text, "## Titulo");
  assert.equal(applyMarkdownFormat("## Titulo", 0, 2, "heading").text, "### Titulo");
  assert.equal(applyMarkdownFormat("#### Titulo", 0, 4, "heading").text, "Titulo");

  assert.equal(applyMarkdownFormat("a\nb", 0, 3, "list").text, "- a\n- b");
  assert.equal(applyMarkdownFormat("a\nb", 0, 3, "task").text, "- [ ] a\n- [ ] b");
  assert.equal(applyMarkdownFormat("citação", 0, 7, "quote").text, "> citação");

  assert.equal(applyMarkdownFormat("const x = 1;", 0, 12, "codeblock").text, "```\nconst x = 1;\n```");
  assert.equal(applyMarkdownFormat("", 0, 0, "codeblock").text, "```\ncódigo\n```");
});

test("rankWikilinkCandidates fuzzy-matches accent-insensitively and prefers vault over shelf", () => {
  const ranked = rankWikilinkCandidates(
    [
      { target: "Notas de Projeto", source: "shelf" },
      { target: "Notas de Projeto", source: "vault", path: "trabalho/Notas de Projeto.md" },
      { target: "Anotações Rápidas", source: "vault", path: "Anotações Rápidas.md" },
      { target: "Arquitetura", source: "shelf" },
    ],
    "ntpr"
  );
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].target, "Notas de Projeto");
  assert.equal(ranked[0].source, "vault");

  const accentMatch = rankWikilinkCandidates(
    [
      { target: "Anotações Rápidas", source: "vault" },
      { target: "Outro", source: "shelf" },
    ],
    "anotacoes"
  );
  assert.equal(accentMatch[0].target, "Anotações Rápidas");

  const withQuote = rankWikilinkCandidates(
    [
      { target: "Dom Casmurro", source: "shelf", badge: "EPUB" },
      { target: "Olhos de ressaca Dom Casmurro", label: "Olhos de ressaca", source: "annot", badge: "Citação", insertText: "> Olhos de ressaca\n> — *Dom Casmurro, pág. 12*" },
    ],
    "ressaca"
  );
  assert.equal(withQuote[0].badge, "Citação");
  assert.ok(withQuote[0].insertText.includes("> — *Dom Casmurro, pág. 12*"));
});

test("filterAndSortLibraryItems supports onlyEditable filter", () => {
  const items = [
    { key: "1", kind: "pdf", title: "Livro PDF", lastOpenedAt: 10 },
    { key: "2", kind: "epub", title: "Romance EPUB", lastOpenedAt: 20 },
    { key: "3", kind: "md", title: "Nota de Estudo", lastOpenedAt: 30, docCategory: "article" },
    { key: "4", kind: "txt", title: "Rascunho TXT", lastOpenedAt: 40, docCategory: "document" },
  ];
  const editable = filterAndSortLibraryItems(items, { onlyEditable: true });
  assert.deepEqual(editable.map((i) => i.key), ["4", "3"]);

  const editableQuery = filterAndSortLibraryItems(items, { onlyEditable: true, query: "estudo" });
  assert.deepEqual(editableQuery.map((i) => i.key), ["3"]);
});

test("loadEditorPrefs returns defaults and sanitizes invalid values", () => {
  const prevLS = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  try {
    assert.equal(DEFAULT_EDITOR_PREFS.showToolbar, false);
    assert.deepEqual(loadEditorPrefs(), DEFAULT_EDITOR_PREFS);
    store.set(
      "releaf-editor-prefs",
      JSON.stringify({ lineNumbers: false, wordWrap: "yes", syntaxHighlight: false, showToolbar: true, syncScroll: false, preferredMdMode: "invalid" })
    );
    assert.deepEqual(loadEditorPrefs(), {
      lineNumbers: false,
      wordWrap: true,
      syntaxHighlight: false,
      showToolbar: true,
      syncScroll: false,
      preferredMdMode: "live",
    });
  } finally {
    globalThis.localStorage = prevLS;
  }
});

test("detectLivePreviewBlocks detects frontmatter, fenced code, math, callouts, and GFM tables", () => {
  const sample = [
    "---",
    "title: Nota",
    "---",
    "",
    "# Título",
    "",
    "```js",
    "const x = 1;",
    "```",
    "",
    "$$",
    "E = mc^2",
    "$$",
    "",
    "> [!tip] Dica",
    "> Conteúdo do callout",
    "",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
  ].join("\n");

  const blocks = detectLivePreviewBlocks(sample);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["frontmatter", "fenced-code", "math-block", "callout", "table"]
  );
  assert.equal(blocks[0].startLine, 1);
  assert.equal(blocks[0].endLine, 3);
  assert.equal(blocks[1].startLine, 7);
  assert.equal(blocks[1].endLine, 9);
  assert.equal(blocks[2].startLine, 11);
  assert.equal(blocks[2].endLine, 13);
  assert.equal(blocks[3].startLine, 15);
  assert.equal(blocks[3].endLine, 16);
  assert.equal(blocks[4].startLine, 18);
  assert.equal(blocks[4].endLine, 20);
});

test("getActiveLines and isRangeTouchedBySelection reveal code only for active line or block", () => {
  const lines = ["L1", "L2", "L3", "L4"];
  const doc = {
    lineAt(pos) {
      let acc = 0;
      for (let i = 0; i < lines.length; i++) {
        const end = acc + lines[i].length;
        if (pos <= end) return { number: i + 1, from: acc, to: end };
        acc = end + 1;
      }
      return { number: lines.length, from: acc, to: acc };
    },
  };

  // Selection on line 2 (offsets 3..5)
  const sel = [{ from: 3, to: 4 }];
  const active = getActiveLines(sel, doc);
  assert.equal(active.has(2), true);
  assert.equal(active.has(1), false);
  assert.equal(active.has(3), false);

  // Block covering lines 2..3 (offsets 3..8) is touched; block on line 4 (offsets 9..11) is not.
  assert.equal(isRangeTouchedBySelection(3, 8, sel, doc), true);
  assert.equal(isRangeTouchedBySelection(9, 11, sel, doc), false);
});

test("structural wiring: CodeMirror is lazy-only in sw.js and editor UI elements are properly placed", () => {
  const html = fs.readFileSync(path.join(rootDir, "web/index.html"), "utf8");
  const sw = fs.readFileSync(path.join(rootDir, "web/sw.js"), "utf8");
  const loader = fs.readFileSync(path.join(rootDir, "web/js/vendor-loader.js"), "utf8");

  assert.ok(loader.includes("export async function ensureCodeMirror()"));
  assert.ok(sw.includes('"./vendor/optional/codemirror/codemirror.min.mjs"'));
  assert.ok(sw.includes('OPTIONAL_VENDOR_CACHE = "releaf-vendor-opt-v3"'));
  assert.ok(sw.includes('"./js/editor-reanchor.js"'));
  assert.ok(sw.includes('"./js/markdown-live-preview.js"'));
  assert.ok(sw.includes('"./js/text-editor.js"'));

  const vendorBlock = sw.match(/VENDOR_ASSETS\s*=\s*\[([^\]]*)\]/s)?.[1] || "";
  assert.ok(!vendorBlock.includes("codemirror"), "CodeMirror must not be in eager VENDOR_ASSETS");

  const mdIdx = html.indexOf('id="optSectionMarkdown"');
  const edIdx = html.indexOf('id="optSectionEditor"');
  const ifaceIdx = html.indexOf('id="optSectionInterface"');
  assert.ok(mdIdx > 0 && edIdx > mdIdx && ifaceIdx > edIdx, "#optSectionEditor must sit between #optSectionMarkdown and #optSectionInterface");

  for (const id of [
    "libFilterEditableBtn",
    "libNewNoteBtn",
    "newNoteModal",
    "editorView",
    "editorToolbar",
    "editorInsertWrap",
    "editorInsertBtn",
    "editorInsertMenu",
    "editorPinBarMenuBtn",
    "editorHistoryGroup",
    "edTopUndoBtn",
    "edTopRedoBtn",
    "edFormatPillCloseBtn",
    "edPillMoreBtn",
    "edModeCycleBtn",
    "pillEdModeRow",
    "pillEdOptsDetails",
    "pillEdViewBtn",
    "editorSaveDiskBtn",
    "editorWikilinkPopover",
    "edWikiTabFilesBtn",
    "edWikiTabAnnotsBtn",
    "editorWikilinkInput",
    "editorWikilinkList",
    "editorTablePopover",
    "edTableGrid",
    "edTableRowsInput",
    "edTableColsInput",
    "edTableCancelBtn",
    "edTableInsertBtn",
    "editorMermaidPopover",
    "edMermaidList",
    "readEditBtn",
    "pillEditDocBtn",
    "editorUnsavedModal",
    "editorConflictModal",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `web/index.html must include #${id}`);
  }
  assert.ok(html.includes('data-ed-mode-pick="live"'), "#pillGroupEditor must include view mode fallback buttons");
  assert.ok(!html.includes('id="editorOptionsPopover"'), "editorOptionsPopover must be consolidated under #pillMorePopover");
  assert.ok(!html.includes('id="editorSaveMenu"'), "editorSaveMenu must be consolidated under #pillMorePopover");

  assert.ok(
    html.includes('class="annot-dock editor-format-pill" id="editorFormatBar"'),
    "#editorFormatBar must reuse .annot-dock as floating pill"
  );
  const wsIdx = html.indexOf('id="editorWorkspace"');
  const fmtIdx = html.indexOf('id="editorFormatBar"');
  const paneIdx = html.indexOf('id="editorPane"');
  assert.ok(
    wsIdx > 0 && fmtIdx > wsIdx && paneIdx > fmtIdx,
    "#editorFormatBar must sit inside #editorWorkspace before #editorPane"
  );
  assert.ok(html.includes('data-ed-fmt="table"'), "#editorInsertMenu must include Tabela action");
  assert.ok(html.includes('data-ed-fmt="mermaid"'), "#editorInsertMenu must include Diagrama action");

  const lpSrc = fs.readFileSync(path.join(rootDir, "web/js/markdown-live-preview.js"), "utf8");
  const edSrc = fs.readFileSync(path.join(rootDir, "web/js/text-editor.js"), "utf8");
  assert.ok(!lpSrc.includes(".md-mermaid-block"), "Live Preview must query .md-code-block[data-md-mermaid=\"1\"]");
  assert.ok(!edSrc.includes(".md-mermaid-block"), "Split Preview must query .md-code-block[data-md-mermaid=\"1\"]");
  assert.ok(lpSrc.includes('data-md-mermaid="1"'));
  assert.ok(edSrc.includes('data-md-mermaid="1"'));
});

test("buildMarkdownTable, buildMermaidBlock, and insertMarkdownBlock generate clean GFM/Mermaid blocks", () => {
  const tbl = buildMarkdownTable(2, 4);
  const lines = tbl.split("\n");
  assert.equal(lines.length, 4); // header + sep + 2 data rows
  assert.equal(lines[0], "| Coluna 1 | Coluna 2 | Coluna 3 | Coluna 4 |");
  assert.equal(lines[1], "| --- | --- | --- | --- |");
  assert.equal(lines[2], "|   |   |   |   |");

  // Clamping bounds
  assert.equal(buildMarkdownTable(0, 99).split("\n").length, 3 + 2); // 0 -> default 3 rows -> 5 lines
  assert.equal(buildMarkdownTable(25, 1).split("\n").length, 22); // clamped to 20 rows + header + sep

  // Mermaid templates
  assert.ok(MERMAID_TEMPLATES.length >= 6);
  for (const tpl of MERMAID_TEMPLATES) {
    const block = buildMermaidBlock(tpl.id);
    assert.ok(block.startsWith("```mermaid\n"), `${tpl.id} must open with \`\`\`mermaid`);
    assert.ok(block.endsWith("\n```"), `${tpl.id} must close with \`\`\``);
  }
  assert.equal(buildMermaidBlock("unknown"), buildMermaidBlock("flowchart"));

  // insertMarkdownBlock surrounding blank lines and selectText
  const res = insertMarkdownBlock("Antes\nDepois", 5, 5, buildMarkdownTable(1, 2), { selectText: "Coluna 1" });
  assert.ok(res.text.startsWith("Antes\n\n| Coluna 1 | Coluna 2 |"));
  assert.ok(res.text.endsWith("\n\nDepois"));
  assert.equal(res.text.slice(res.selectionFrom, res.selectionTo), "Coluna 1");

  // Fallback via applyMarkdownFormat
  const fmtTable = applyMarkdownFormat("", 0, 0, "table");
  assert.equal(fmtTable.text.slice(fmtTable.selectionFrom, fmtTable.selectionTo), "Coluna 1");
  const fmtMermaid = applyMarkdownFormat("", 0, 0, "mermaid");
  assert.ok(fmtMermaid.text.includes("flowchart TD"));
});
