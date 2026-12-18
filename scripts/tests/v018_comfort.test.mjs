import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_ANNOT_COLOR_NAMES,
  getSlotColorLabel,
  normalizeAnnotColorName,
} from "../../web/js/state.js";
import { buildAnkiCsv, buildAnnotationsMarkdown } from "../../web/js/exporters.js";
import {
  computeReflowReadingMetrics,
  formatReadingDuration,
} from "../../web/js/reflow-reader.js";

test("normalizeAnnotColorName trims, collapses whitespace, and caps length at 24", () => {
  assert.equal(normalizeAnnotColorName("  Conceito   chave  "), "Conceito chave");
  assert.equal(normalizeAnnotColorName("   "), "");
  assert.equal(normalizeAnnotColorName("A".repeat(40)).length, 24);
});

test("getSlotColorLabel uses semantic defaults and custom overrides across 5+3 slots", () => {
  const custom = ["Tese", "", "", "Revisão", "", "Ação", "", ""];
  assert.equal(getSlotColorLabel("yellow", custom), "Tese");
  assert.equal(getSlotColorLabel("green", custom), DEFAULT_ANNOT_COLOR_NAMES[1]); // Conceito
  assert.equal(getSlotColorLabel("blue", custom), DEFAULT_ANNOT_COLOR_NAMES[2]); // Citação
  assert.equal(getSlotColorLabel("rose", custom), "Revisão");
  assert.equal(getSlotColorLabel("sepia", custom), DEFAULT_ANNOT_COLOR_NAMES[4]); // Conexão
  assert.equal(getSlotColorLabel("orange", custom), "Ação");
  assert.equal(getSlotColorLabel("cyan", custom), DEFAULT_ANNOT_COLOR_NAMES[6]); // Exemplo
  assert.equal(getSlotColorLabel("slate", custom), DEFAULT_ANNOT_COLOR_NAMES[7]); // Revisar
  assert.equal(getSlotColorLabel("unknown", custom), "");
});

test("Markdown and Anki exporters reflect semantic default and custom color names", () => {
  const doc = { name: "etica.pdf", title: "Ética", isReflow: false };
  const annots = [
    {
      id: "a1",
      page: 3,
      type: "highlight",
      color: "yellow",
      quote: "A virtude é um hábito.",
      comments: [{ id: "c1", text: "Aristóteles, Livro II", createdAt: 1000 }],
      createdAt: 1000,
    },
    {
      id: "a2",
      page: 4,
      type: "highlight",
      color: "green",
      quote: "Meio-termo entre extremos.",
      comments: [{ id: "c2", text: "Prudência", createdAt: 2000 }],
      createdAt: 2000,
    },
    {
      id: "a3",
      page: 5,
      type: "highlight",
      color: "orange",
      quote: "Praticar todos os dias.",
      comments: [{ id: "c3", text: "Hábito diário", createdAt: 3000 }],
      createdAt: 3000,
    },
  ];
  const colorNames = ["Tese central", "", "", "", "", "", "", ""];

  const md = buildAnnotationsMarkdown(doc, annots, { colorNames });
  assert.match(md, /> \[Tese central\] A virtude é um hábito\./);
  assert.match(md, /> \[Conceito\] Meio-termo entre extremos\./);
  assert.match(md, /> \[Na prática\] Praticar todos os dias\./);

  const { csv, count } = buildAnkiCsv(doc, annots, { colorNames });
  assert.equal(count, 3);
  assert.match(csv, /,releaf etica tese-central\n/);
  assert.match(csv, /,releaf etica conceito\n/);
  assert.match(csv, /,releaf etica na-pratica\n/);
});

test("formatReadingDuration formats minutes and hours cleanly", () => {
  assert.equal(formatReadingDuration(0), "");
  assert.equal(formatReadingDuration(1), "< 1 min");
  assert.equal(formatReadingDuration(14), "~14 min");
  assert.equal(formatReadingDuration(60), "~1h");
  assert.equal(formatReadingDuration(135), "~2h 15min");
});

test("computeReflowReadingMetrics calculates chapter and whole-book remaining time", () => {
  // Multi-chapter desktop view
  const desktop = computeReflowReadingMetrics({
    chapterWords: 2200,
    chapterWordStart: 11000,
    totalWords: 44000,
    chapterIndex: 5,
    chapterCount: 20,
    readFrac: 0.5,
    remFrac: 0.5,
    compact: false,
  });
  assert.equal(desktop.bookPct, 28);
  assert.equal(desktop.minsLeft, 5);
  assert.equal(desktop.bookMinsLeft, 145);
  assert.equal(desktop.isMultiChapter, true);
  assert.equal(desktop.label, "28% · ~5 min cap. · ~2h 25min livro");

  // Multi-chapter mobile compact (book vs chapter toggle)
  const mobileBook = computeReflowReadingMetrics({
    chapterWords: 2200,
    chapterWordStart: 11000,
    totalWords: 44000,
    chapterIndex: 5,
    chapterCount: 20,
    readFrac: 0.5,
    remFrac: 0.5,
    compact: true,
    compactMode: "book",
  });
  assert.equal(mobileBook.label, "28% · ~2h 25min livro");

  const mobileChapter = computeReflowReadingMetrics({
    chapterWords: 2200,
    chapterWordStart: 11000,
    totalWords: 44000,
    chapterIndex: 5,
    chapterCount: 20,
    readFrac: 0.5,
    remFrac: 0.5,
    compact: true,
    compactMode: "chapter",
  });
  assert.equal(mobileChapter.label, "28% · ~5 min cap.");

  // Single-chapter document (MD / TXT)
  const single = computeReflowReadingMetrics({
    chapterWords: 1100,
    chapterWordStart: 0,
    totalWords: 1100,
    chapterIndex: 0,
    chapterCount: 1,
    readFrac: 0.2,
    remFrac: 0.8,
    compact: false,
  });
  assert.equal(single.isMultiChapter, false);
  assert.equal(single.label, "20% · ~4 min restantes");
});
