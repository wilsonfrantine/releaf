import assert from "node:assert/strict";
import test from "node:test";

import { formatExtractedPdfText, parsePageRangeSpec } from "../../web/js/exporters.js";
import { parseMarkdownToHtml } from "../../web/js/adapters/ebook-adapter.js";

test("parsePageRangeSpec handles empty, ranges, reversed ranges, duplicates, and validation errors", () => {
  assert.deepEqual(parsePageRangeSpec("", 4), { pages: [1, 2, 3, 4], error: null });
  assert.deepEqual(parsePageRangeSpec("1-3, 5, 3, 7-6", 10), {
    pages: [1, 2, 3, 5, 6, 7],
    error: null,
  });
  const outOfBounds = parsePageRangeSpec("1-12", 10);
  assert.equal(outOfBounds.pages.length, 0);
  assert.match(outOfBounds.error, /fora de 1–10/);

  const badTok = parsePageRangeSpec("abc", 10);
  assert.equal(badTok.pages.length, 0);
  assert.match(badTok.error, /Trecho inválido/);
});

test("formatExtractedPdfText cleans hyphenation and formats txt/md outputs", () => {
  const entries = [
    { page: 1, text: "Intro-\ndução ao tema.\n\nParágrafo dois." },
    { page: 2, text: "   " },
    { page: 3, text: "Conclusão final." },
  ];

  const md = formatExtractedPdfText(entries, { format: "md", title: "Ensaio", source: "ensaio.pdf", clean: true });
  assert.equal(md.nonEmptyPages, 2);
  assert.ok(md.text.startsWith("---\ntitle: \"Ensaio\"\nsource: \"ensaio.pdf\"\npages: 2\nimages: false\n"));
  assert.ok(md.text.includes("# Ensaio\n\n<!-- Página 1 -->\n\nIntrodução ao tema."));
  assert.ok(md.text.includes("<!-- Página 3 -->\n\nConclusão final."));
  assert.ok(!md.text.includes("Página 2"));

  const txt = formatExtractedPdfText(entries, { format: "txt", clean: true });
  assert.equal(txt.nonEmptyPages, 2);
  assert.ok(txt.text.includes("--- Página 1 ---\n\nIntrodução ao tema."));
  assert.ok(txt.text.includes("--- Página 3 ---\n\nConclusão final."));
});

test("parseMarkdownToHtml supports nested lists, GFM task lists, table alignment, and code copy blocks", () => {
  const md = [
    "```js",
    "const x = 1 < 2;",
    "```",
    "",
    "| Item | Qtd | Preço |",
    "| :--- | :---: | ---: |",
    "| Livro | 2 | 50 |",
    "",
    "- [x] Ler capítulo 1",
    "- [ ] Revisar notas",
    "  - Subitem A",
    "    1. Passo 1",
    "    2. Passo 2",
    "- Item final",
  ].join("\n");

  const { html } = parseMarkdownToHtml(md);

  // Code block with language badge, Copy button, and escaped code
  assert.ok(html.includes('<div class="md-code-block">'));
  assert.ok(html.includes('<span class="md-code-lang">js</span>'));
  assert.ok(html.includes('data-md-copy-code="1"'));
  assert.ok(html.includes('<code class="language-js">const x = 1 &lt; 2;</code>'));

  // Table column alignment
  assert.ok(html.includes('<th data-align="left">Item</th>'));
  assert.ok(html.includes('<th data-align="center">Qtd</th>'));
  assert.ok(html.includes('<th data-align="right">Preço</th>'));
  assert.ok(html.includes('<td data-align="right">50</td>'));

  // Task lists & nested ul/ol
  assert.ok(html.includes('class="md-task-item is-done"'));
  assert.ok(html.includes('class="md-task-item"'));
  assert.ok(html.includes("<ul><li>Subitem A<ol><li>Passo 1</li><li>Passo 2</li></ol></li></ul>"));
  assert.ok(html.includes("<li>Item final</li>"));
});
