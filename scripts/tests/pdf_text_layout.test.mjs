import assert from "node:assert/strict";
import test from "node:test";

import {
  extractPdfLines,
  extractStructuredPdfBlocks,
  renderStructuredBlocks,
  stitchStructuredPages,
} from "../../web/js/pdf-text-layout.js";

function span(str, x, y, fontSize = 11, width = str.length * fontSize * 0.52, fontName = "g_body") {
  return {
    str,
    transform: [fontSize, 0, 0, fontSize, x, y],
    width,
    height: fontSize,
    fontName,
  };
}

test("extractPdfLines clusters kerning-split spans on the same baseline without phantom spaces", () => {
  const items = [
    span("A", 72, 700, 12, 8),
    span("lgoritmo", 80.4, 700, 12, 48), // tight kerning gap (0.4pt) -> no space
    span("rápido", 134, 700, 12, 36), // real word gap (5.6pt) -> space
  ];
  const lines = extractPdfLines(items);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, "Algoritmo rápido");
});

test("extractStructuredPdfBlocks separates headings, wrapped lines, hyphenation, indented paragraphs, lists, and strips footer page numbers", () => {
  const styles = {
    g_body: { fontFamily: "Times" },
    g_bold: { fontFamily: "Times-Bold" },
  };
  const items = [
    // Large chapter heading (18pt)
    span("Capítulo 1 — Fundamentos", 72, 740, 18, 220, "g_bold"),
    // Paragraph 1 (wrapped with hyphenation, ends short at rightX < rightMargin)
    span("Este é o primeiro parágrafo que continua com desenvol-", 72, 705, 11, 360, "g_body"),
    span("vimento contínuo ao longo da segunda linha inteira do bloco", 72, 691, 11, 365, "g_body"),
    span("e termina cedo.", 72, 677, 11, 90, "g_body"),
    // Paragraph 2 (separated by first-line indentation, NO extra vertical gap!)
    span("Este segundo parágrafo começa recuado na primeira linha", 96, 663, 11, 340, "g_body"),
    span("e volta para a margem esquerda na linha seguinte normal.", 72, 649, 11, 360, "g_body"),
    // Bold isolated subheading (separated by larger vertical gap)
    span("Pontos principais", 72, 618, 11, 100, "g_bold"),
    // Bullet list
    span("• Primeiro item da lista", 80, 598, 11, 150, "g_body"),
    span("• Segundo item da lista", 80, 584, 11, 150, "g_body"),
    // Caption
    span("Figura 1 — Arquitetura em camadas do sistema.", 72, 550, 9.5, 220, "g_body"),
    // Standalone page number at bottom margin
    span("42", 295, 40, 10, 12, "g_body"),
  ];

  const blocks = extractStructuredPdfBlocks(items, {
    styles,
    pageHeight: 800,
    stripPageNumbers: true,
  });

  assert.equal(blocks.length, 7);
  assert.deepEqual(blocks[0], { type: "heading", level: 1, text: "Capítulo 1 — Fundamentos" });
  assert.equal(blocks[1].type, "paragraph");
  assert.equal(
    blocks[1].text,
    "Este é o primeiro parágrafo que continua com desenvolvimento contínuo ao longo da segunda linha inteira do bloco e termina cedo."
  );
  assert.equal(blocks[2].type, "paragraph");
  assert.equal(
    blocks[2].text,
    "Este segundo parágrafo começa recuado na primeira linha e volta para a margem esquerda na linha seguinte normal."
  );
  assert.deepEqual(blocks[3], { type: "heading", level: 3, text: "Pontos principais" });
  assert.deepEqual(blocks[4], { type: "list", text: "• Primeiro item da lista" });
  assert.deepEqual(blocks[5], { type: "list", text: "• Segundo item da lista" });
  assert.deepEqual(blocks[6], { type: "caption", text: "Figura 1 — Arquitetura em camadas do sistema." });

  // Markdown rendering preserves 3-level heading hierarchy, captions, and normalized bullets
  const md = renderStructuredBlocks(blocks, { format: "md" });
  assert.ok(md.includes("## Capítulo 1 — Fundamentos\n\nEste é o primeiro parágrafo"));
  assert.ok(md.includes("#### Pontos principais\n\n- Primeiro item da lista\n- Segundo item da lista"));
  assert.ok(md.includes("> *Figura 1 — Arquitetura em camadas do sistema.*"));
  assert.ok(!md.includes("\n42"));
});

test("stitchStructuredPages merges broken paragraphs across page boundaries", () => {
  const pages = stitchStructuredPages([
    {
      page: 1,
      blocks: [
        { type: "heading", level: 1, text: "Introdução" },
        { type: "paragraph", text: "Esta frase começou na primeira página e conti-" },
      ],
    },
    {
      page: 2,
      blocks: [
        { type: "paragraph", text: "nuou naturalmente na página seguinte." },
        { type: "paragraph", text: "Novo parágrafo completo." },
      ],
    },
  ]);

  assert.equal(pages.length, 2);
  assert.equal(
    pages[0].blocks[1].text,
    "Esta frase começou na primeira página e continuou naturalmente na página seguinte."
  );
  assert.equal(pages[1].blocks.length, 1);
  assert.equal(pages[1].blocks[0].text, "Novo parágrafo completo.");
});
