import assert from "node:assert/strict";
import test from "node:test";

import {
  parseFrontmatter,
  renderFrontmatterHtml,
  renderMarkdownDocument,
  renderMarkdownEmbed,
  sanitizeMarkdownHtmlFragment,
} from "../../web/js/markdown-engine.js";
import { highlightCode, normalizeCodeLang } from "../../web/js/markdown-highlight.js";
import { MarkdownDocumentAdapter } from "../../web/js/adapters/markdown-adapter.js";
import { DEFAULT_MARKDOWN_PREFS, loadMarkdownPrefs } from "../../web/js/state.js";

test("parseFrontmatter extracts YAML properties, lists, tags, booleans, and dates", () => {
  const md = [
    "---",
    'title: "Notas de Biologia"',
    "author: Wilson",
    "date: 2026-12-21",
    "published: true",
    "draft: false",
    "lang: pt-BR",
    "tags: [genetica, dna, #pcr]",
    "aliases:",
    "  - Bio Notes",
    "  - [[Outra Nota]]",
    "---",
    "",
    "# Introdução",
    "Texto do documento.",
  ].join("\n");

  const res = parseFrontmatter(md);
  assert.equal(res.meta.title, "Notas de Biologia");
  assert.equal(res.meta.author, "Wilson");
  assert.equal(res.meta.pubDate, "2026-12-21");
  assert.equal(res.meta.language, "pt-BR");
  assert.deepEqual(res.meta.tags, ["genetica", "dna", "pcr"]);
  assert.deepEqual(res.meta.aliases, ["Bio Notes", "[[Outra Nota]]"]);
  assert.ok(res.body.startsWith("\n# Introdução"));

  const propsHtml = renderFrontmatterHtml(res.properties);
  assert.ok(propsHtml.includes('class="md-properties"'));
  assert.ok(propsHtml.includes('data-md-tag="genetica"'));
  assert.ok(propsHtml.includes("✓ Sim"));
  assert.ok(propsHtml.includes("— Não"));
  assert.ok(propsHtml.includes('data-md-wikilink="Outra Nota"'));
});

test("parseFrontmatter ignores thematic breaks that are not YAML", () => {
  const md = "---\nApenas um texto sem chave.\n---\n\nCorpo.";
  const res = parseFrontmatter(md);
  assert.equal(res.properties.length, 0);
  assert.equal(res.body, md);
});

test("renderMarkdownDocument renders all 13 callout types, aliases, foldable +/- and nesting", () => {
  const md = [
    "> [!NOTE]",
    "> Nota padrão.",
    "",
    "> [!summary]+ Resumo executivo",
    "> Ponto principal.",
    "",
    "> [!warning]- Detalhes ocultos",
    "> Corpo recolhido.",
    "> > [!tip] Dica aninhada",
    "> > Conteúdo interno.",
    "",
    "> [!caution] Cuidado!",
    "",
    "> [!faq] Pergunta?",
    "",
    "> [!danger] Perigo",
    "",
    "> [!bug] Bug",
    "",
    "> [!example] Exemplo",
    "",
    "> [!quote] Citação",
    "",
    "> [!todo] Tarefa",
    "",
    "> [!success] OK",
    "",
    "> [!failure] Falha",
    "",
    "> [!info] Info",
  ].join("\n");

  const { html } = renderMarkdownDocument(md);
  for (const type of [
    "note", "abstract", "info", "todo", "tip", "success",
    "question", "warning", "failure", "danger", "bug", "example", "quote",
  ]) {
    assert.ok(html.includes(`data-callout="${type}"`), `Expected callout type ${type}`);
  }
  assert.ok(html.includes('<details class="md-callout is-foldable" data-callout="abstract" open>'));
  assert.ok(html.includes('<details class="md-callout is-foldable" data-callout="warning">'));
  assert.ok(html.includes("Resumo executivo"));
  assert.ok(html.includes("Dica aninhada"));
});

test("renderMarkdownDocument handles footnotes, inline footnotes, and backrefs", () => {
  const md = [
    "Texto com nota[^a] e nota inline^[Detalhes rápidos] e repetida[^a].",
    "",
    "[^a]: Primeira referência",
    "  com linha de continuação.",
    "[^unused]: Não deve aparecer.",
  ].join("\n");

  const res = renderMarkdownDocument(md);
  assert.equal(res.footnotesCount, 2);
  assert.ok(res.html.includes('data-rf-noteref="1"'));
  assert.ok(res.html.includes('id="md-fn-a"'));
  assert.ok(res.html.includes('id="md-fn-inline-1"'));
  assert.ok(res.html.includes("com linha de continuação."));
  assert.ok(res.html.includes('class="md-fn-back"'));
  assert.ok(!res.html.includes("Não deve aparecer."));
});

test("renderMarkdownDocument supports Obsidian inline syntax, comments, tags, wikilinks, embeds, and block IDs", () => {
  const md = [
    "# Resumo",
    "Um ==trecho importante== com %%comentário oculto%% e #estudo/obsidian mas não #123 nem #fff.",
    "",
    "%%",
    "bloco de comentário",
    "multi-linha",
    "%%",
    "",
    "Parágrafo de referência ^meu-bloco",
    "",
    "Veja [[#Resumo]], [[Outra Nota#Seção|Alias]] e [[#^meu-bloco]].",
    "",
    "![[#^meu-bloco]]",
    "",
    "![[#Resumo]]",
    "",
    "![[diagrama.png|400]]",
    "",
    "![Foto|300x200](https://example.com/foto.png)",
    "",
    "- [/] Em progresso",
    "- [-] Cancelada",
    "- [>] Adiada",
    "- [!] Importante",
    "- [?] Dúvida",
  ].join("\n");

  const res = renderMarkdownDocument(md);
  assert.ok(res.html.includes('<mark class="md-hl">trecho importante</mark>'));
  assert.ok(!res.html.includes("comentário oculto"));
  assert.ok(!res.html.includes("bloco de comentário"));
  assert.ok(res.tags.includes("estudo/obsidian"));
  assert.ok(!res.tags.includes("123"));
  assert.ok(!res.tags.includes("fff"));
  assert.ok(res.html.includes('id="md-blk-meu-bloco" data-md-block-id="meu-bloco"'));
  assert.ok(res.html.includes('class="md-wikilink is-internal" href="#resumo"'));
  assert.ok(res.html.includes('data-md-wikilink="Outra Nota" data-md-wikilink-heading="Seção">Alias</a>'));
  assert.ok(res.html.includes('class="md-embed md-embed-internal"'));
  assert.ok(res.html.includes('data-md-embed-target="diagrama.png" data-md-embed-size="400"'));
  assert.ok(res.html.includes('width="300" height="200"'));
  assert.ok(res.html.includes("is-progress"));
  assert.ok(res.html.includes("is-cancelled"));
  assert.ok(res.html.includes("is-deferred"));
  assert.ok(res.html.includes("is-important"));
  assert.ok(res.html.includes("is-question"));
});

test("renderMarkdownDocument prevents infinite recursion on circular internal embeds", () => {
  const md = "# A\n\n![[#A]]\n";
  const res = renderMarkdownDocument(md);
  assert.ok(res.html.includes("Referência circular") || res.html.includes("md-embed-internal"));
});

test("renderMarkdownDocument detects LaTeX math while ignoring currency values", () => {
  const currency = renderMarkdownDocument("Custou $5 e depois $10 no mercado.");
  assert.equal(currency.hasMath, false);
  assert.ok(!currency.html.includes("md-math-inline"));

  const escaped = renderMarkdownDocument("Preço \\$5 e \\$10.");
  assert.equal(escaped.hasMath, false);

  const math = renderMarkdownDocument("Fórmula $E = mc^2$ e bloco:\n\n$$\n\\int_0^1 x^2 dx = \\frac{1}{3}\n$$");
  assert.equal(math.hasMath, true);
  assert.ok(math.html.includes('class="md-math-inline"'));
  assert.ok(math.html.includes('class="md-math-block"'));
  assert.ok(math.html.includes('data-math-tex="E = mc^2"'));
});

test("renderMarkdownDocument preserves bare URL query strings without double-escaping '&'", () => {
  const res = renderMarkdownDocument("Acesse https://example.com/a?x=1&y=2 agora.");
  assert.ok(res.html.includes('href="https://example.com/a?x=1&amp;y=2"'));
  assert.ok(!res.html.includes("&amp;amp;"));
});

test("highlightCode highlights multiple languages and safely escapes HTML/XSS", () => {
  assert.equal(normalizeCodeLang("javascript"), "js");
  assert.equal(normalizeCodeLang("py"), "python");
  assert.equal(normalizeCodeLang("shell"), "bash");

  const js = highlightCode('const x = "<script>alert(1)</script>"; // note', "js");
  assert.ok(js.includes("md-tok-kw"));
  assert.ok(js.includes("md-tok-str"));
  assert.ok(js.includes("md-tok-com"));
  assert.ok(!js.includes("<script>"));
  assert.ok(js.includes("&lt;script&gt;"));

  const py = highlightCode("def soma(a, b):\n    return a + b", "python");
  assert.ok(py.includes("md-tok-kw"));
  assert.ok(py.includes("md-tok-fn"));

  const json = highlightCode('{"ok": true, "n": 42}', "json");
  assert.ok(json.includes("md-tok-prop"));
  assert.ok(json.includes("md-tok-num"));

  const yaml = highlightCode("title: Teste\nativo: true", "yaml");
  assert.ok(yaml.includes("md-tok-prop"));
  assert.ok(yaml.includes("md-tok-kw"));

  const bash = highlightCode("echo --help $HOME # run", "bash");
  assert.ok(bash.includes("md-tok-kw"));
  assert.ok(bash.includes("md-tok-prop"));
  assert.ok(bash.includes("md-tok-com"));

  const sql = highlightCode("SELECT id FROM users WHERE id = 1;", "sql");
  assert.ok(sql.includes("md-tok-kw"));
  assert.ok(sql.includes("md-tok-num"));
});

test("sanitizeMarkdownHtmlFragment removes dangerous tags/attrs and keeps safe reading tags", () => {
  const dirty =
    '<details open><summary>Ver</summary><kbd>Ctrl</kbd><sup>2</sup><sub>i</sub><script>alert(1)</script><img src="javascript:alert(2)" onerror="evil()"><a href="https://example.com" onclick="bad()">Link</a></details>';
  const clean = sanitizeMarkdownHtmlFragment(dirty);
  assert.ok(clean.includes("<details open><summary>Ver</summary>"));
  assert.ok(clean.includes("<kbd>Ctrl</kbd>"));
  assert.ok(clean.includes("<sup>2</sup>"));
  assert.ok(clean.includes("<sub>i</sub>"));
  assert.ok(!clean.includes("<script"));
  assert.ok(!clean.includes("alert(1)"));
  assert.ok(!clean.includes("javascript:"));
  assert.ok(!clean.includes("onerror"));
  assert.ok(!clean.includes("onclick"));
  assert.ok(clean.includes('rel="noopener noreferrer"'));
});

test("MarkdownDocumentAdapter opens a continuous single-chapter document with H1-H6 outline", async () => {
  const content = [
    "---",
    "title: Meu Estudo",
    "tags: [estudo, releaf]",
    "---",
    "# Título 1",
    "## Seção 2",
    "### Subseção 3",
    "#### Detalhe 4",
    "Texto com $a+b=c$.",
  ].join("\n");
  const fakeFile = {
    name: "estudo.md",
    type: "text/markdown",
    size: content.length,
    async text() {
      return content;
    },
    async slice() {
      return new Blob([content]);
    },
  };
  assert.equal(MarkdownDocumentAdapter.canHandle(fakeFile), true);
  const doc = await new MarkdownDocumentAdapter().open(fakeFile);
  assert.equal(doc.isReflow, true);
  assert.equal(doc.isMarkdown, true);
  assert.equal(doc.kind, "md");
  assert.equal(doc.pageCount, 1);
  assert.equal(doc.title, "Meu Estudo");
  assert.equal(doc.hasMath, true);
  assert.deepEqual(doc.tags, ["estudo", "releaf"]);
  assert.equal(doc.outline.length, 4);
  assert.deepEqual(
    doc.outline.map((h) => h.level),
    [1, 2, 3, 4],
  );
});

test("DEFAULT_MARKDOWN_PREFS is isolated with Markdown-specific defaults", () => {
  assert.equal(DEFAULT_MARKDOWN_PREFS.font, "sans");
  assert.equal(DEFAULT_MARKDOWN_PREFS.fontSize, 16);
  assert.equal(DEFAULT_MARKDOWN_PREFS.firstLineIndent, false);
  assert.equal(DEFAULT_MARKDOWN_PREFS.dialogueStyle, false);
  assert.equal(DEFAULT_MARKDOWN_PREFS.hyphenate, false);
  assert.equal(DEFAULT_MARKDOWN_PREFS.showProperties, true);
  assert.equal(DEFAULT_MARKDOWN_PREFS.foldHeadings, true);
  const loaded = loadMarkdownPrefs();
  assert.equal(loaded.showProperties, true);
  assert.equal(loaded.foldHeadings, true);
});

test("renderMarkdownDocument flags hasMermaid, emits relative image metadata, and converts relative .md links", () => {
  const md = [
    "```mermaid",
    "graph TD",
    "  A[Inicio] --> B[Fim]",
    "```",
    "",
    "![Fluxo|420x240](anexos/fluxo.png)",
    "",
    "Veja [Guia Relativo](../docs/Guia%20Estudo.md#Resumo) e [Ref][r1].",
    "",
    "[r1]: ./outra.markdown#^meu-blk",
  ].join("\n");

  const res = renderMarkdownDocument(md);
  assert.equal(res.hasMermaid, true);
  assert.ok(res.html.includes('data-md-mermaid="1"'));
  assert.ok(res.html.includes('data-md-rel-src="anexos/fluxo.png"'));
  assert.ok(res.html.includes('data-md-img-alt="Fluxo"'));
  assert.ok(res.html.includes('data-md-img-width="420"'));
  assert.ok(res.html.includes('data-md-img-height="240"'));
  assert.ok(res.html.includes('data-md-wikilink="../docs/Guia Estudo.md" data-md-wikilink-heading="Resumo"'));
  assert.ok(res.html.includes('data-md-wikilink="./outra.markdown" data-md-wikilink-heading="^meu-blk"'));
});

test("renderMarkdownEmbed extracts full note, section, and block with ID prefixing", () => {
  const note = [
    "---",
    "title: Nota Alvo",
    "---",
    "# Visão Geral",
    "Primeiro parágrafo ^p1",
    "",
    "## Detalhes",
    "Conteúdo detalhado com $x^2$.",
  ].join("\n");

  const full = renderMarkdownEmbed(note, "", { idPrefix: "emb1-" });
  assert.equal(full.found, true);
  assert.equal(full.label, "Nota Alvo");
  assert.equal(full.hasMath, true);
  assert.ok(!full.html.includes("md-properties"));
  assert.ok(full.html.includes('id="emb1-visao-geral"'));

  const sec = renderMarkdownEmbed(note, "Detalhes", { idPrefix: "emb2-" });
  assert.equal(sec.found, true);
  assert.equal(sec.label, "Detalhes");
  assert.equal(sec.hasMath, true);
  assert.ok(sec.html.includes('id="emb2-detalhes"'));
  assert.ok(!sec.html.includes("Primeiro parágrafo"));

  const blk = renderMarkdownEmbed(note, "^p1", { idPrefix: "emb3-" });
  assert.equal(blk.found, true);
  assert.equal(blk.label, "Bloco ^p1");
  assert.ok(blk.html.includes("Primeiro parágrafo"));
  assert.ok(blk.html.includes('id="emb3-md-blk-p1"'));

  const miss = renderMarkdownEmbed(note, "Inexistente");
  assert.equal(miss.found, false);
});

test("renderMarkdownDocument parses GFM tables with single-hyphen separators like |:-:|", () => {
  const md = [
    "| | App | What it's for | Code |",
    "|:-:|---|---|---|",
    "| ![Fox](https://example.com/fox.png) | **PhotoCraft** | Image editing | [GitHub](https://github.com/example) |",
  ].join("\n");

  const res = renderMarkdownDocument(md);
  assert.ok(res.html.includes("<table>"));
  assert.ok(res.html.includes('<th data-align="center"></th>'));
  assert.ok(res.html.includes('<td data-align="center"><img src="https://example.com/fox.png" alt="Fox" loading="lazy"></td>'));
  assert.ok(res.html.includes("<td><strong>PhotoCraft</strong></td>"));
  assert.ok(!res.html.includes("|:-:|"));
});
