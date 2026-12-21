import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { APP_VERSION, EBOOK_PRESETS, matchEbookPreset } from "../../web/js/state.js";
import {
  computeReflowReadingMetrics,
  computeReflowScrollTarget,
  createWheelPageGate,
  detectDialogueKind,
  estimateChapterMinutes,
  extractReflowScrubberSnippet,
  isSceneBreakText,
  mapRotatedAxis,
  mapRotatedSwipe,
  pushJumpHistoryItem,
  resolvePagedTapAction,
} from "../../web/js/reflow-reader.js";

test("APP_VERSION stays in sync with Service Worker SHELL_CACHE", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const swText = fs.readFileSync(path.resolve(here, "../../web/sw.js"), "utf8");
  const m = swText.match(/const\s+SHELL_CACHE\s*=\s*"releaf-shell-v([^"]+)"/);
  assert.ok(m, "SHELL_CACHE constant should exist in web/sw.js");
  assert.equal(APP_VERSION, m[1], "APP_VERSION in state.js must match SHELL_CACHE in sw.js");
});

test("mapRotatedAxis unifies tap-zone coordinates across 0/90/180/270 deg", () => {
  assert.equal(mapRotatedAxis(0.1, 0.8, 0), 0.1);
  assert.equal(mapRotatedAxis(0.1, 0.8, 90), 0.8);
  assert.ok(Math.abs(mapRotatedAxis(0.1, 0.8, 180) - 0.9) < 1e-9);
  assert.ok(Math.abs(mapRotatedAxis(0.1, 0.8, 270) - 0.2) < 1e-9);
  assert.equal(mapRotatedAxis(0.3, 0.7, 360), 0.3);
  assert.ok(Math.abs(mapRotatedAxis(0.3, 0.7, -90) - 0.3) < 1e-9);
});

test("mapRotatedSwipe maps horizontal/vertical swipe vectors for all rotations", () => {
  assert.deepEqual(mapRotatedSwipe(-60, 10, 0), { dx: -60, dy: 10 });
  assert.deepEqual(mapRotatedSwipe(10, -60, 90), { dx: -60, dy: -10 });
  assert.deepEqual(mapRotatedSwipe(60, -10, 180), { dx: -60, dy: 10 });
  assert.deepEqual(mapRotatedSwipe(-10, 60, 270), { dx: -60, dy: -10 });
});

test("computeReflowScrollTarget computes exact chapter and intra-chapter scrollRatio by word count", () => {
  const chapters = [
    { wordStart: 0, wordCount: 200 },
    { wordStart: 200, wordCount: 600 },
    { wordStart: 800, wordCount: 200 },
  ];
  assert.deepEqual(computeReflowScrollTarget(0, chapters, 1000), {
    chapterIndex: 0,
    scrollRatio: 0,
  });
  assert.deepEqual(computeReflowScrollTarget(50, chapters, 1000), {
    chapterIndex: 1,
    scrollRatio: 0.5,
  });
  assert.deepEqual(computeReflowScrollTarget(90, chapters, 1000), {
    chapterIndex: 2,
    scrollRatio: 0.5,
  });
  assert.deepEqual(computeReflowScrollTarget(100, chapters, 1000), {
    chapterIndex: 2,
    scrollRatio: 1,
  });
});

test("computeReflowScrollTarget falls back cleanly when totalWords is 0", () => {
  const chapters = [{}, {}, {}, {}];
  assert.deepEqual(computeReflowScrollTarget(0, chapters, 0), {
    chapterIndex: 0,
    scrollRatio: 0,
  });
  assert.deepEqual(computeReflowScrollTarget(37.5, chapters, 0), {
    chapterIndex: 1,
    scrollRatio: 0.5,
  });
  assert.deepEqual(computeReflowScrollTarget(100, chapters, 0), {
    chapterIndex: 3,
    scrollRatio: 1,
  });
  assert.deepEqual(computeReflowScrollTarget(50, [], 0), {
    chapterIndex: 0,
    scrollRatio: 0,
  });
});

test("pushJumpHistoryItem deduplicates nearby entries and caps stack length", () => {
  let hist = [];
  hist = pushJumpHistoryItem(hist, { chapterIndex: 2, scrollRatio: 0.4, textOffset: 1200, label: "Cap. 3" }, 3);
  // Same chapter & nearly same scrollRatio is ignored
  hist = pushJumpHistoryItem(hist, { chapterIndex: 2, scrollRatio: 0.42, textOffset: 1220, label: "Cap. 3" }, 3);
  assert.equal(hist.length, 1);

  hist = pushJumpHistoryItem(hist, { chapterIndex: 2, scrollRatio: 0.75, textOffset: 2400, label: "Cap. 3" }, 3);
  hist = pushJumpHistoryItem(hist, { chapterIndex: 5, scrollRatio: 0.1, textOffset: 300, label: "Cap. 6" }, 3);
  hist = pushJumpHistoryItem(hist, { chapterIndex: 8, scrollRatio: 0.0, textOffset: 0, label: "Cap. 9" }, 3);
  assert.equal(hist.length, 3);
  assert.equal(hist[0].chapterIndex, 2);
  assert.equal(hist[0].scrollRatio, 0.75);
  assert.equal(hist[2].chapterIndex, 8);
});

test("createWheelPageGate turns exactly one page per trackpad inertia burst", () => {
  const gate = createWheelPageGate({ threshold: 24, idleResetMs: 150 });
  // Smooth trackpad gesture + decaying inertia over 500ms
  assert.equal(gate.push(15, 0), 0);
  assert.equal(gate.push(28, 16), 1); // fires once
  assert.equal(gate.push(40, 32), 0);
  assert.equal(gate.push(32, 60), 0);
  assert.equal(gate.push(22, 120), 0);
  assert.equal(gate.push(14, 210), 0);
  assert.equal(gate.push(6, 320), 0);

  // After idle pause (> 150ms), a new gesture fires again
  assert.equal(gate.push(-30, 600), -1);
  assert.equal(gate.push(-25, 620), 0);

  // Immediate reversal of significant magnitude breaks lock cleanly
  assert.equal(gate.push(30, 640), 1);
});

test("createWheelPageGate handles discrete mouse wheel notches after cooldown", () => {
  const gate = createWheelPageGate({ threshold: 24, idleResetMs: 150, notchMinDelta: 80, notchCooldownMs: 180 });
  assert.equal(gate.push(100, 0), 1);
  assert.equal(gate.push(100, 80), 0); // too soon
  // Decaying inertia shouldn't re-trigger even after cooldown
  assert.equal(gate.push(80, 220), 0);
  // Distinct new notch after idle pause triggers next page
  assert.equal(gate.push(100, 500), 1);
});

test("estimateChapterMinutes returns calm reading duration estimates", () => {
  assert.equal(estimateChapterMinutes(0), 0);
  assert.equal(estimateChapterMinutes(50), 1);
  assert.equal(estimateChapterMinutes(2200), 10);
});

test("computeReflowReadingMetrics is strictly consistent when readFrac + remFrac = 1", () => {
  const start = computeReflowReadingMetrics({
    chapterWords: 1100,
    chapterWordStart: 0,
    totalWords: 1100,
    chapterIndex: 0,
    chapterCount: 1,
    readFrac: 0,
    remFrac: 1,
  });
  assert.equal(start.bookPct, 0);
  assert.equal(start.bookMinsLeft, 5);

  const end = computeReflowReadingMetrics({
    chapterWords: 1100,
    chapterWordStart: 0,
    totalWords: 1100,
    chapterIndex: 0,
    chapterCount: 1,
    readFrac: 1,
    remFrac: 0,
  });
  assert.equal(end.bookPct, 100);
  assert.equal(end.bookMinsLeft, 0);
  assert.match(end.label, /Fim do documento/);
});

test("resolvePagedTapAction supports standard, lefthanded and off tap modes", () => {
  assert.equal(resolvePagedTapAction(0.1, "standard"), "prev");
  assert.equal(resolvePagedTapAction(0.5, "standard"), null);
  assert.equal(resolvePagedTapAction(0.9, "standard"), "next");

  assert.equal(resolvePagedTapAction(0.15, "lefthanded"), "next");
  assert.equal(resolvePagedTapAction(0.5, "lefthanded"), null);
  assert.equal(resolvePagedTapAction(0.9, "lefthanded"), "prev");

  assert.equal(resolvePagedTapAction(0.1, "off"), null);
  assert.equal(resolvePagedTapAction(0.9, "off"), null);
});

test("EBOOK_PRESETS defines Romance, Estudo and Noite presets cleanly matched by matchEbookPreset", () => {
  assert.ok(EBOOK_PRESETS.romance);
  assert.ok(EBOOK_PRESETS.study);
  assert.ok(EBOOK_PRESETS.night);
  assert.equal(matchEbookPreset({ ...EBOOK_PRESETS.romance.prefs }, "original"), "romance");
  assert.equal(matchEbookPreset({ ...EBOOK_PRESETS.study.prefs }, "original"), "study");
  assert.equal(matchEbookPreset({ ...EBOOK_PRESETS.night.prefs }, "night"), "night");
  assert.equal(matchEbookPreset({ ...EBOOK_PRESETS.night.prefs }, "original"), "");
});

test("detectDialogueKind identifies emdash, hyphen and quote dialogue lines without matching scene breaks or numbers", () => {
  assert.equal(detectDialogueKind("— Bom dia, disse Clara."), "emdash");
  assert.equal(detectDialogueKind("–Bom dia."), "emdash");
  assert.equal(detectDialogueKind("― Você vem?"), "emdash");
  assert.equal(detectDialogueKind("- Não sei ainda."), "hyphen");
  assert.equal(detectDialogueKind("\u2010 Não sei ainda."), "hyphen");
  assert.equal(detectDialogueKind("\u2011 Não sei ainda."), "hyphen");
  assert.equal(detectDialogueKind("«Quem está aí?»"), "quote");
  assert.equal(detectDialogueKind("“Começou cedo hoje,” respondeu ele."), "quote");
  assert.equal(detectDialogueKind("---"), "");
  assert.equal(detectDialogueKind("— — —"), "");
  assert.equal(detectDialogueKind("-15°C na serra."), "");
  assert.equal(detectDialogueKind("Um parágrafo comum de narração."), "");
});

test("isSceneBreakText matches ornamental breaks without matching regular prose", () => {
  assert.equal(isSceneBreakText("* * *"), true);
  assert.equal(isSceneBreakText("***"), true);
  assert.equal(isSceneBreakText("• • •"), true);
  assert.equal(isSceneBreakText("— — —"), true);
  assert.equal(isSceneBreakText("~"), true);
  assert.equal(isSceneBreakText("❦"), true);
  assert.equal(isSceneBreakText("Capítulo 1"), false);
  assert.equal(isSceneBreakText("— Olá!"), false);
  assert.equal(isSceneBreakText(""), false);
});

test("extractReflowScrubberSnippet returns clean text snippets without mid-word starts", () => {
  const txt = "Em uma toca no chão vivia um hobbit. Não era uma toca desagradável, suja e úmida, cheia de pontas de minhoca.";
  const head = extractReflowScrubberSnippet(txt, 0, 32);
  assert.ok(head.startsWith("Em uma toca"));
  const mid = extractReflowScrubberSnippet(txt, 0.45, 36);
  assert.ok(mid.length > 0 && mid.length <= 37);
  assert.equal(extractReflowScrubberSnippet("", 0.5, 40), "");
});
