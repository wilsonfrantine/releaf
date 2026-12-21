import assert from "node:assert/strict";
import test from "node:test";

import {
  TTS_RATES,
  normalizeLangCode,
  pickNextTtsRate,
  selectPreferredVoice,
} from "../../web/js/tts-reader.js";

test("normalizeLangCode normalizes casing and underscores", () => {
  assert.equal(normalizeLangCode("pt_BR"), "pt-br");
  assert.equal(normalizeLangCode("  EN_us "), "en-us");
  assert.equal(normalizeLangCode(""), "");
});

test("selectPreferredVoice prioritizes book language, then pt-BR, then default", () => {
  const voices = [
    { name: "English US", lang: "en-US", default: true },
    { name: "Portuguese BR", lang: "pt-BR", default: false },
    { name: "French FR", lang: "fr-FR", default: false },
  ];
  assert.equal(selectPreferredVoice(voices, "fr")?.name, "French FR");
  assert.equal(selectPreferredVoice(voices, "en_US")?.name, "English US");
  assert.equal(selectPreferredVoice(voices, "de")?.name, "Portuguese BR");
  assert.equal(selectPreferredVoice(voices, "")?.name, "Portuguese BR");
  assert.equal(selectPreferredVoice([], "pt-BR"), null);
});

test("pickNextTtsRate cycles cleanly through supported playback rates", () => {
  assert.equal(pickNextTtsRate(0.8), 1.0);
  assert.equal(pickNextTtsRate(1.0), 1.25);
  assert.equal(pickNextTtsRate(1.25), 1.5);
  assert.equal(pickNextTtsRate(1.5), 2.0);
  assert.equal(pickNextTtsRate(2.0), TTS_RATES[0]);
});
