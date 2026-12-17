/** Zero-dependency Node unit tests for selection-lookup helpers and context-menu target detection. */

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_JS = path.resolve(__dirname, "../../web/js");

const lsMap = new Map();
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
globalThis.matchMedia = () => ({ matches: false });

const {
  normalizeSelectionQuery,
  isSingleWordTerm,
  detectLikelySourceLang,
  stripHtmlTags,
  parseWiktionaryEntry,
  buildGoogleTranslateUrl,
  buildGoogleSearchUrl,
  isEditableContextTarget,
} = await import(pathToFileURL(path.join(WEB_JS, "selection-lookup.js")).href);

const {
  DEFAULT_ENABLED_LANGS,
  getDocSourceLang,
  loadLookupPrefs,
  saveLookupPrefs,
  setDocSourceLang,
  toggleEnabledLookupLang,
} = await import(pathToFileURL(path.join(WEB_JS, "state.js")).href);

// 1. normalizeSelectionQuery
assert.equal(normalizeSelectionQuery("  olá\n\tmundo   feliz  "), "olá mundo feliz");
assert.equal(normalizeSelectionQuery("   "), "");
assert.equal(normalizeSelectionQuery("abcdef", { maxChars: 4 }), "abc…");

// 2. isSingleWordTerm
assert.equal(isSingleWordTerm("epistemologia"), true);
assert.equal(isSingleWordTerm("pós-graduação"), true);
assert.equal(isSingleWordTerm("don't"), true);
assert.equal(isSingleWordTerm("duas palavras"), false);
assert.equal(isSingleWordTerm("palavra."), false);

// 3. detectLikelySourceLang
assert.equal(detectLikelySourceLang("The quick brown fox and that was from their house", "pt"), "en");
assert.equal(detectLikelySourceLang("A construção não está disponível para isso", "en"), "pt");
assert.equal(detectLikelySourceLang("El niño está muy feliz con una canción", "pt"), "es");
assert.equal(detectLikelySourceLang("Le chat sur la table est avec nous", "pt"), "fr");
assert.equal(detectLikelySourceLang("ambiguous", "pt"), "en");
assert.equal(detectLikelySourceLang("ambiguous", "en"), "pt");

// 4. stripHtmlTags & parseWiktionaryEntry
assert.equal(stripHtmlTags("<b>Olá</b> &amp; <i>mundo</i>&#39;s &nbsp;ok"), "Olá & mundo's ok");
const wikiSample = {
  en: [{ partOfSpeech: "Noun", definitions: [{ definition: "<a>English</a> meaning." }] }],
  pt: [
    {
      partOfSpeech: "<i>Substantivo</i>",
      definitions: [
        { definition: "<b>Primeiro</b> sentido &amp; uso." },
        { definition: "Segundo sentido." },
        { definition: "Terceiro sentido ignorado." },
      ],
    },
  ],
};
const parsedPt = parseWiktionaryEntry(wikiSample, "teste", "pt");
assert.equal(parsedPt.lang, "pt");
assert.equal(parsedPt.items.length, 1);
assert.equal(parsedPt.items[0].partOfSpeech, "Substantivo");
assert.deepEqual(parsedPt.items[0].definitions, ["Primeiro sentido & uso.", "Segundo sentido."]);

const parsedFallbackEn = parseWiktionaryEntry({ en: wikiSample.en }, "test", "pt");
assert.equal(parsedFallbackEn.lang, "en");
assert.equal(parseWiktionaryEntry({}, "nada", "pt"), null);

// 5. URL builders
assert.equal(
  buildGoogleTranslateUrl("hello world", "pt"),
  "https://translate.google.com/?sl=auto&tl=pt&text=hello%20world&op=translate"
);
assert.equal(
  buildGoogleTranslateUrl("bonjour", "pt", "fr"),
  "https://translate.google.com/?sl=fr&tl=pt&text=bonjour&op=translate"
);
assert.equal(
  buildGoogleSearchUrl("quantum tunneling"),
  "https://www.google.com/search?q=quantum%20tunneling"
);

// 6. isEditableContextTarget
function makeTarget({ closestMatch = null, inputType = "text" } = {}) {
  return {
    type: inputType,
    getAttribute(attr) {
      return attr === "type" ? inputType : null;
    },
    closest(selector) {
      if (!closestMatch) return null;
      return selector.includes(closestMatch) ? this : null;
    },
  };
}
assert.equal(isEditableContextTarget(makeTarget({ closestMatch: "textarea" })), true);
assert.equal(isEditableContextTarget(makeTarget({ closestMatch: "[contenteditable='true']" })), true);
assert.equal(isEditableContextTarget(makeTarget({ closestMatch: "input", inputType: "text" })), true);
assert.equal(isEditableContextTarget(makeTarget({ closestMatch: "input", inputType: "search" })), true);
assert.equal(isEditableContextTarget(makeTarget({ closestMatch: "input", inputType: "checkbox" })), false);
assert.equal(isEditableContextTarget(makeTarget({ closestMatch: "input", inputType: "range" })), false);
assert.equal(isEditableContextTarget(makeTarget({ closestMatch: null })), false);
assert.equal(isEditableContextTarget(null), false);

// 7. lookupPrefs persistence, Latin default & per-document source language
assert.equal(DEFAULT_ENABLED_LANGS.includes("la"), true);
assert.deepEqual(loadLookupPrefs(), {
  onlineAllowed: false,
  sourceLang: "en",
  targetLang: "pt",
  enabledLangs: [...DEFAULT_ENABLED_LANGS],
  docSourceLangs: {},
});
saveLookupPrefs({
  onlineAllowed: true,
  sourceLang: "en",
  targetLang: "es",
  enabledLangs: ["en", "pt", "la"],
  docSourceLangs: {},
});
assert.deepEqual(loadLookupPrefs(), {
  onlineAllowed: true,
  sourceLang: "en",
  targetLang: "es",
  enabledLangs: ["en", "pt", "la"],
  docSourceLangs: {},
});
assert.equal(getDocSourceLang("doc-a"), "en");
setDocSourceLang("doc-a", "la");
assert.equal(getDocSourceLang("doc-a"), "la");
assert.equal(getDocSourceLang("doc-b"), "en");
setDocSourceLang("doc-a", "invalid");
assert.equal(getDocSourceLang("doc-a"), "en");
assert.equal(toggleEnabledLookupLang("el").ok, true);
assert.equal(loadLookupPrefs().enabledLangs.includes("el"), true);
lsMap.set("releaf-lookup-prefs", JSON.stringify({ onlineAllowed: "bad", targetLang: "xx", enabledLangs: ["en"], docSourceLangs: { k1: "de", k2: "bad" } }));
assert.deepEqual(loadLookupPrefs(), {
  onlineAllowed: false,
  sourceLang: "en",
  targetLang: "pt",
  enabledLangs: [...DEFAULT_ENABLED_LANGS],
  docSourceLangs: { k1: "de" },
});

console.log("selection_lookup.test.mjs: all assertions passed");
