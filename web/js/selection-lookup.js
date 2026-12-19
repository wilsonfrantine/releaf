/** Inline translation, dictionary/Wikipedia lookup, in-doc search, and context-menu guard. */

import { copyToClipboard } from "./annot-geometry.js";
import {
  DEFAULT_ENABLED_LANGS,
  LOOKUP_LANGUAGES,
  S,
  getDocSourceLang,
  isMobileViewport,
  saveLookupPrefs,
  setDocSourceLang,
} from "./state.js";
import { docKey } from "./storage.js";
import { $, clamp, el, reportFriendlyError, toast } from "./utils.js";

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "radio",
  "range",
  "color",
  "file",
  "submit",
  "reset",
  "image",
]);

const STOPWORDS_BY_LANG = {
  pt: new Set(["de", "da", "do", "das", "dos", "que", "não", "para", "com", "uma", "por", "mais", "como", "em", "na", "no", "os", "as", "um", "são", "está", "isso"]),
  en: new Set(["the", "and", "that", "have", "for", "not", "with", "you", "this", "but", "his", "from", "they", "say", "her", "she", "will", "one", "all", "would", "there", "their", "what", "are", "was"]),
  es: new Set(["el", "la", "los", "las", "del", "que", "por", "con", "para", "una", "como", "pero", "más", "este", "esta", "eso", "muy", "también", "entre", "sobre"]),
  fr: new Set(["le", "la", "les", "des", "du", "que", "pour", "avec", "une", "dans", "pas", "sur", "est", "sont", "mais", "plus", "comme", "cette", "nous", "vous"]),
  de: new Set(["der", "die", "das", "und", "ist", "nicht", "mit", "ein", "eine", "auf", "für", "von", "zu", "den", "des", "dem", "sich", "als", "auch", "noch"]),
};

const LANG_LABELS = Object.fromEntries(LOOKUP_LANGUAGES.map((l) => [l.code, l.label]));

/** Collapse whitespace/newlines and cap length cleanly. */
export function normalizeSelectionQuery(rawText, { maxChars = 600 } = {}) {
  const collapsed = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/** True when selection is a single lexical word suitable for Wiktionary lookup. */
export function isSingleWordTerm(text) {
  const clean = normalizeSelectionQuery(text, { maxChars: 80 });
  if (!clean || /\s/.test(clean)) return false;
  return /^[\p{L}\p{M}][\p{L}\p{M}'’-]{0,39}$/u.test(clean);
}

/** Lightweight heuristic to guess source language without network calls. */
export function detectLikelySourceLang(text, targetLang = "pt") {
  const sample = String(text || "").toLowerCase();
  const scores = { pt: 0, en: 0, es: 0, fr: 0, de: 0 };

  if (/[ãõç]/.test(sample)) scores.pt += 4;
  if (/[áéíóúâêôà]/.test(sample)) scores.pt += 1;
  if (/[ñ¿¡]/.test(sample)) scores.es += 4;
  if (/[àâæçèéêëîïôœùûüÿ]/u.test(sample)) scores.fr += 1;
  if (/[äöüß]/.test(sample)) scores.de += 4;

  const words = sample.match(/\p{L}+/gu) || [];
  for (const w of words) {
    for (const [lang, set] of Object.entries(STOPWORDS_BY_LANG)) {
      if (set.has(w)) scores[lang] += 2;
    }
  }

  let bestLang = "";
  let bestScore = 0;
  for (const [lang, score] of Object.entries(scores)) {
    if (score > bestScore) {
      bestScore = score;
      bestLang = lang;
    }
  }

  if (bestScore >= 2 && bestLang && bestLang !== targetLang) {
    return bestLang;
  }
  return targetLang === "en" ? "pt" : "en";
}

/** Strip HTML tags and basic entities into plain text for safe DOM insertion. */
export function stripHtmlTags(str) {
  return String(str || "")
    .replace(/<\/?(?:p|div|li|br|hr|h[1-6]|tr|td|th|blockquote)[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parse Wiktionary REST /page/definition JSON into concise plain-text entries. */
export function parseWiktionaryEntry(payload, term, preferredLang = "pt") {
  if (!payload || typeof payload !== "object") return null;
  const candidateKeys = [preferredLang, "en", ...Object.keys(payload)];
  let chosenLang = "";
  let rawList = null;
  for (const key of candidateKeys) {
    if (Array.isArray(payload[key]) && payload[key].length > 0) {
      chosenLang = key;
      rawList = payload[key];
      break;
    }
  }
  if (!rawList) return null;

  const items = [];
  for (const entry of rawList) {
    const pos = stripHtmlTags(entry?.partOfSpeech || "");
    const defs = [];
    for (const d of entry?.definitions || []) {
      const clean = stripHtmlTags(d?.definition || "");
      if (clean) defs.push(clean);
      if (defs.length >= 2) break;
    }
    if (defs.length > 0) {
      items.push({ partOfSpeech: pos, definitions: defs });
    }
    if (items.length >= 2) break;
  }
  if (!items.length) return null;
  return { term: String(term || "").trim(), lang: chosenLang, items };
}

export function buildGoogleTranslateUrl(text, targetLang = "pt", sourceLang = "auto") {
  return `https://translate.google.com/?sl=${encodeURIComponent(sourceLang || "auto")}&tl=${encodeURIComponent(targetLang)}&text=${encodeURIComponent(text)}&op=translate`;
}

export function buildGoogleSearchUrl(text) {
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

/** True when a contextmenu target is an editable text field where native paste/spellcheck belongs. */
export function isEditableContextTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  if (target.closest("textarea, select, [contenteditable='true'], [contenteditable='']")) {
    return true;
  }
  const input = target.closest("input");
  if (!input) return false;
  const type = String(input.getAttribute?.("type") || input.type || "text").toLowerCase();
  return !NON_TEXT_INPUT_TYPES.has(type);
}

export class SelectionLookupController {
  constructor({ annotations, search, onSyncPrefs } = {}) {
    this.annotations = annotations;
    this.search = search;
    this.onSyncPrefs = onSyncPrefs;
    this.activeTab = "translate";
    this.selSnapshot = null;
    this.queryText = "";
    this.resultText = "";
    this.abortCtrl = null;
    this.requestSeq = 0;
  }

  init() {
    const pop = $("lookupPopover");
    if (!pop) return;

    pop.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (!e.target?.closest?.(".lang-chip-wrap")) {
        this.#closeLangMenus();
      }
    });
    pop.addEventListener("mousedown", (e) => e.stopPropagation());

    $("lookupPopoverClose")?.addEventListener("click", () => this.close());
    $("lookupTabTranslate")?.addEventListener("click", () => this.switchTab("translate"));
    $("lookupTabDefine")?.addEventListener("click", () => this.switchTab("define"));
    $("lookupTabDoc")?.addEventListener("click", () => this.switchTab("doc"));

    $("lookupSourceBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.#toggleLangMenu("source");
    });
    $("lookupTargetBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.#toggleLangMenu("target");
    });

    this.renderLangMenus();

    $("lookupSwapLangBtn")?.addEventListener("click", () => {
      this.#closeLangMenus();
      const currentSrc = this.#currentSourceLang();
      const currentTgt = S.lookupPrefs.targetLang || "pt";
      if (currentSrc === "auto" || currentSrc === currentTgt) return;
      setDocSourceLang(docKey(S.doc), currentTgt);
      S.lookupPrefs.targetLang = currentSrc;
      saveLookupPrefs(S.lookupPrefs);
      this.#syncLangChips();
      if (this.activeTab === "translate" && !pop.hidden) {
        this.#runActiveTab();
      }
    });

    $("lookupCopyBtn")?.addEventListener("click", async () => {
      if (!this.resultText) return;
      await copyToClipboard(this.resultText);
      toast("Copiado.", 1600);
    });

    $("lookupSaveNoteBtn")?.addEventListener("click", () => {
      if (!this.resultText || !this.selSnapshot || !this.annotations) return;
      const prefix = this.activeTab === "translate" ? "[Tradução]" : "[Definição]";
      const noteText = `${prefix}\n${this.resultText}`;
      this.annotations.createHighlightFromSelection(S.annotColor, false, {
        initialComment: noteText,
        selData: this.selSnapshot,
      });
      this.close();
      toast("Salvo como comentário.", 1800);
    });

    document.addEventListener("pointerdown", (e) => {
      if (pop.hidden) return;
      if (e.target?.closest?.("#lookupPopover, #selectionPopover")) return;
      this.close();
    });
  }

  isOpen() {
    const pop = $("lookupPopover");
    return Boolean(pop && !pop.hidden);
  }

  open(mode, selData, cleanText) {
    const pop = $("lookupPopover");
    const stage = $("stage");
    const normalized = normalizeSelectionQuery(cleanText, { maxChars: 600 });
    if (!pop || !stage || !selData || !normalized) return;

    this.selSnapshot = {
      ...selData,
      rects: Array.isArray(selData.rects) ? selData.rects.map((r) => ({ ...r })) : undefined,
      pageGroups: Array.isArray(selData.pageGroups)
        ? selData.pageGroups.map((g) => ({ ...g, rects: g.rects?.map((r) => ({ ...r })) }))
        : undefined,
    };
    this.queryText = normalized;
    this.activeTab = mode === "define" || mode === "doc" ? mode : "translate";
    this.resultText = "";

    this.annotations?.hideSelectionPopover?.();
    const quoteEl = $("lookupQuote");
    if (quoteEl) {
      const preview = normalized.length > 140 ? `${normalized.slice(0, 139).trimEnd()}…` : normalized;
      quoteEl.textContent = `“${preview}”`;
    }

    this.#syncLangChips();

    pop.hidden = false;
    this.#positionPopover(selData, stage, pop);
    this.#syncTabUI();
    this.#runActiveTab();
  }

  switchTab(tab) {
    if (!["translate", "define", "doc"].includes(tab)) return;
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    this.#syncTabUI();
    this.#runActiveTab();
  }

  close() {
    this.requestSeq++;
    this.abortCtrl?.abort();
    this.abortCtrl = null;
    this.#closeLangMenus();
    const pop = $("lookupPopover");
    if (pop) pop.hidden = true;
    this.resultText = "";
    this.selSnapshot = null;
  }

  #positionPopover(selData, stage, pop) {
    if (isMobileViewport()) {
      pop.classList.add("is-mobile-sheet");
      pop.style.left = "";
      pop.style.top = "";
      return;
    }
    pop.classList.remove("is-mobile-sheet");
    const stageRect = stage.getBoundingClientRect();
    const popW = pop.offsetWidth || 340;
    const popH = pop.offsetHeight || 240;
    const safeTop = this.annotations?.getSafeTopInStage?.(stageRect) ?? 12;
    const left = clamp(
      (selData.clientX ?? stageRect.left + stageRect.width / 2) - stageRect.left - popW / 2,
      10,
      Math.max(10, stageRect.width - popW - 10)
    );
    const topY = selData.topY ?? selData.clientY ?? stageRect.top + 80;
    const bottomY = selData.bottomY ?? topY + 20;
    const belowTop = bottomY - stageRect.top + 10;
    const aboveTop = topY - stageRect.top - popH - 10;
    const top =
      belowTop + popH <= stageRect.height - 10
        ? Math.max(safeTop, belowTop)
        : clamp(aboveTop, safeTop, Math.max(safeTop, stageRect.height - popH - 10));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  renderLangMenus() {
    const srcMenu = $("lookupSourceMenu");
    const tgtMenu = $("lookupTargetMenu");
    const pop = $("lookupPopover");
    const enabled = Array.isArray(S.lookupPrefs?.enabledLangs) && S.lookupPrefs.enabledLangs.length >= 2
      ? S.lookupPrefs.enabledLangs
      : DEFAULT_ENABLED_LANGS;

    const makeOpt = (code, label, kind) => {
      const btn = el("button", "lang-chip-opt");
      btn.type = "button";
      btn.setAttribute("role", "option");
      if (kind === "src") btn.dataset.langSrc = code;
      else btn.dataset.langTgt = code;
      btn.append(el("span", "", label), el("small", "", code));
      btn.addEventListener("click", () => {
        if (kind === "src") {
          setDocSourceLang(docKey(S.doc), code);
        } else {
          S.lookupPrefs.targetLang = code;
          saveLookupPrefs(S.lookupPrefs);
        }
        this.#closeLangMenus();
        this.#syncLangChips();
        if (this.activeTab === "translate" && pop && !pop.hidden) {
          this.#runActiveTab();
        }
      });
      return btn;
    };

    if (srcMenu) {
      const items = enabled.map((c) => makeOpt(c, LANG_LABELS[c] || c, "src"));
      items.push(makeOpt("auto", "Automático", "src"));
      srcMenu.replaceChildren(...items);
    }
    if (tgtMenu) {
      const items = enabled.map((c) => makeOpt(c, LANG_LABELS[c] || c, "tgt"));
      tgtMenu.replaceChildren(...items);
    }
    this.#syncLangChips();
  }

  #currentSourceLang() {
    return getDocSourceLang(docKey(S.doc));
  }

  #closeLangMenus() {
    const srcMenu = $("lookupSourceMenu");
    const tgtMenu = $("lookupTargetMenu");
    if (srcMenu) srcMenu.hidden = true;
    if (tgtMenu) tgtMenu.hidden = true;
    $("lookupSourceBtn")?.setAttribute("aria-expanded", "false");
    $("lookupTargetBtn")?.setAttribute("aria-expanded", "false");
  }

  #toggleLangMenu(which) {
    const isSrc = which === "source";
    const menu = $(isSrc ? "lookupSourceMenu" : "lookupTargetMenu");
    const otherMenu = $(isSrc ? "lookupTargetMenu" : "lookupSourceMenu");
    const btn = $(isSrc ? "lookupSourceBtn" : "lookupTargetBtn");
    const otherBtn = $(isSrc ? "lookupTargetBtn" : "lookupSourceBtn");
    if (!menu) return;
    const openNext = menu.hidden;
    menu.hidden = !openNext;
    if (otherMenu) otherMenu.hidden = true;
    btn?.setAttribute("aria-expanded", String(openNext));
    otherBtn?.setAttribute("aria-expanded", "false");
  }

  #syncLangChips() {
    const src = this.#currentSourceLang();
    const tgt = S.lookupPrefs.targetLang || "pt";
    const srcCode = $("lookupSourceCode");
    if (srcCode) srcCode.textContent = src === "auto" ? "auto" : src.toLowerCase();
    const tgtCode = $("lookupTargetCode");
    if (tgtCode) tgtCode.textContent = tgt.toLowerCase();
    document.querySelectorAll("[data-lang-src]").forEach((btn) => {
      const active = btn.dataset.langSrc === src;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("[data-lang-tgt]").forEach((btn) => {
      const active = btn.dataset.langTgt === tgt;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  }

  #syncTabUI() {
    const map = [
      ["translate", "lookupTabTranslate"],
      ["define", "lookupTabDefine"],
      ["doc", "lookupTabDoc"],
    ];
    for (const [tab, id] of map) {
      const btn = $(id);
      if (!btn) continue;
      const active = this.activeTab === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    }
    const langRow = $("lookupLangRow");
    if (langRow) langRow.hidden = this.activeTab !== "translate";
    this.#updateFooterActions();
  }

  #updateFooterActions({ extUrl = "", extLabel = "" } = {}) {
    const copyBtn = $("lookupCopyBtn");
    const saveBtn = $("lookupSaveNoteBtn");
    const extLink = $("lookupExtLink");
    const hasResult = Boolean(this.resultText);
    if (copyBtn) {
      copyBtn.hidden = !hasResult;
      copyBtn.textContent = this.activeTab === "translate" ? "Copiar tradução" : "Copiar";
    }
    if (saveBtn) saveBtn.hidden = !hasResult || !this.selSnapshot;

    if (extLink) {
      if (extUrl) {
        extLink.href = extUrl;
        extLink.textContent = extLabel || "Abrir na web ↗";
        extLink.hidden = false;
      } else if (this.activeTab === "translate") {
        extLink.href = buildGoogleTranslateUrl(
          this.queryText,
          S.lookupPrefs.targetLang || "pt",
          this.#currentSourceLang()
        );
        extLink.textContent = "Google Tradutor ↗";
        extLink.hidden = false;
      } else if (this.activeTab === "define") {
        extLink.href = buildGoogleSearchUrl(this.queryText);
        extLink.textContent = "Pesquisar no Google ↗";
        extLink.hidden = false;
      } else {
        extLink.hidden = true;
      }
    }
  }

  #setLoading(message) {
    this.resultText = "";
    this.#updateFooterActions();
    const body = $("lookupBody");
    if (!body) return;
    body.replaceChildren(el("p", "lookup-status", message));
  }

  #renderOnlineConsent(seq) {
    const body = $("lookupBody");
    if (!body) return;
    this.resultText = "";
    this.#updateFooterActions();

    const box = el("div", "lookup-consent");
    box.appendChild(
      el(
        "p",
        "lookup-consent-text",
        "Para traduzir ou consultar definições online, o trecho selecionado será enviado ao serviço público correspondente."
      )
    );
    const actions = el("div", "lookup-consent-actions");
    const onceBtn = el("button", "btn btn-ghost sm", "Permitir uma vez");
    onceBtn.type = "button";
    onceBtn.onclick = () => {
      if (seq !== this.requestSeq) return;
      this.#runActiveTab({ allowOnce: true });
    };
    const alwaysBtn = el("button", "btn btn-primary sm", "Sempre permitir");
    alwaysBtn.type = "button";
    alwaysBtn.onclick = () => {
      if (seq !== this.requestSeq) return;
      S.lookupPrefs.onlineAllowed = true;
      saveLookupPrefs(S.lookupPrefs);
      this.onSyncPrefs?.();
      this.#runActiveTab({ allowOnce: true });
    };
    actions.append(onceBtn, alwaysBtn);
    box.appendChild(actions);
    body.replaceChildren(box);
  }

  #runActiveTab({ allowOnce = false } = {}) {
    this.abortCtrl?.abort();
    const seq = ++this.requestSeq;
    const ctrl = new AbortController();
    this.abortCtrl = ctrl;

    if (this.activeTab === "translate") {
      this.#runTranslate(seq, ctrl.signal, { allowOnce });
    } else if (this.activeTab === "define") {
      this.#runDefine(seq, ctrl.signal, { allowOnce });
    } else {
      this.#runDocSearch(seq, ctrl.signal);
    }
  }

  async #tryNativeTranslate(text, targetLang, configuredSource, seq, signal) {
    if (typeof globalThis.Translator?.create !== "function") return null;
    try {
      let sourceLang =
        configuredSource && configuredSource !== "auto"
          ? configuredSource
          : detectLikelySourceLang(text, targetLang);
      if (configuredSource === "auto" && typeof globalThis.LanguageDetector?.create === "function") {
        try {
          const detector = await globalThis.LanguageDetector.create();
          const detected = await detector.detect(text);
          const topLang = String(detected?.[0]?.detectedLanguage || "").split("-")[0].toLowerCase();
          if (topLang && topLang !== "und") sourceLang = topLang;
        } catch {
          // Keep heuristic source language on detector error.
        }
      }
      if (signal.aborted || seq !== this.requestSeq) return null;

      if (sourceLang === targetLang) {
        return { translated: text, sourceLang, sameLang: true };
      }

      if (typeof globalThis.Translator.availability === "function") {
        const status = await globalThis.Translator.availability({
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
        });
        if (status === "unavailable") return null;
      }

      const translator = await globalThis.Translator.create({
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        monitor(m) {
          m?.addEventListener?.("downloadprogress", (e) => {
            if (seq !== this.requestSeq) return;
            const pct = Math.round((Number(e.loaded) || 0) * 100);
            const statusNode = $("lookupBody")?.querySelector(".lookup-status");
            if (statusNode) statusNode.textContent = `Baixando idioma no navegador… ${pct}%`;
          });
        },
      });
      if (signal.aborted || seq !== this.requestSeq) return null;
      const translated = await translator.translate(text);
      if (!translated) return null;
      return { translated, sourceLang, sameLang: false };
    } catch {
      return null;
    }
  }

  async #runTranslate(seq, signal, { allowOnce = false } = {}) {
    const targetLang = S.lookupPrefs.targetLang || "pt";
    const configuredSource = this.#currentSourceLang();
    const text = this.queryText;
    this.#setLoading("Traduzindo…");

    const nativeRes = await this.#tryNativeTranslate(text, targetLang, configuredSource, seq, signal);
    if (signal.aborted || seq !== this.requestSeq) return;
    if (nativeRes) {
      const body = $("lookupBody");
      if (!body) return;
      this.resultText = nativeRes.translated;
      const wrap = el("div", "lookup-result");
      const meta = el("div", "lookup-meta");
      meta.appendChild(
        el(
          "span",
          "lookup-badge",
          nativeRes.sameLang
            ? `Mesmo idioma (${LANG_LABELS[targetLang] || targetLang})`
            : `Local (navegador) · ${(nativeRes.sourceLang || "").toUpperCase()} → ${targetLang.toUpperCase()}`
        )
      );
      wrap.append(meta, el("p", "lookup-main-text", nativeRes.translated));
      body.replaceChildren(wrap);
      this.#updateFooterActions();
      return;
    }

    if (navigator.onLine === false) {
      this.#renderFallbackMessage(
        "Você está offline e este navegador não tem tradução local disponível.",
        buildGoogleTranslateUrl(text, targetLang, configuredSource),
        "Google Tradutor ↗"
      );
      return;
    }

    if (!S.lookupPrefs.onlineAllowed && !allowOnce) {
      this.#renderOnlineConsent(seq);
      return;
    }

    try {
      const capped = text.length > 480 ? text.slice(0, 480).trimEnd() : text;
      const srcLang =
        configuredSource && configuredSource !== "auto"
          ? configuredSource
          : detectLikelySourceLang(capped, targetLang);
      if (srcLang === targetLang) {
        this.resultText = text;
        const body = $("lookupBody");
        if (!body) return;
        const wrap = el("div", "lookup-result");
        const meta = el("div", "lookup-meta");
        meta.appendChild(el("span", "lookup-badge", `Mesmo idioma (${LANG_LABELS[targetLang] || targetLang})`));
        wrap.append(meta, el("p", "lookup-main-text", text));
        body.replaceChildren(wrap);
        this.#updateFooterActions();
        return;
      }
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(capped)}&langpair=${encodeURIComponent(`${srcLang}|${targetLang}`)}`;
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (signal.aborted || seq !== this.requestSeq) return;

      const translated = stripHtmlTags(data?.responseData?.translatedText || "");
      if (!translated || /MYMEMORY WARNING/i.test(translated)) {
        throw new Error("Limite da API pública atingido");
      }

      this.resultText = translated;
      const body = $("lookupBody");
      if (!body) return;
      const wrap = el("div", "lookup-result");
      const meta = el("div", "lookup-meta");
      meta.appendChild(el("span", "lookup-badge", `Tradução online · ${srcLang.toUpperCase()} → ${targetLang.toUpperCase()}`));
      wrap.append(meta, el("p", "lookup-main-text", translated));
      if (text.length > 480) {
        wrap.appendChild(el("p", "lookup-sub-note", "Trecho limitado a 480 caracteres na tradução rápida."));
      }
      body.replaceChildren(wrap);
      this.#updateFooterActions();
    } catch (err) {
      if (signal.aborted || seq !== this.requestSeq) return;
      this.#renderFallbackMessage(
        reportFriendlyError("translate", err),
        buildGoogleTranslateUrl(text, targetLang, configuredSource),
        "Abrir no Google Tradutor ↗"
      );
    }
  }

  async #fetchWiktionary(term, signal) {
    const tries = [term.toLowerCase()];
    if (term !== term.toLowerCase()) tries.push(term);
    for (const candidate of tries) {
      const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(candidate)}`;
      const res = await fetch(url, { signal });
      if (res.status === 404) continue;
      if (!res.ok) return null;
      const json = await res.json();
      const parsed = parseWiktionaryEntry(json, candidate, S.lookupPrefs.targetLang || "pt");
      if (parsed) return parsed;
    }
    return null;
  }

  async #fetchWikipediaSummary(query, signal) {
    const langs = S.lookupPrefs.targetLang === "en" ? ["en", "pt"] : ["pt", "en"];
    for (const lang of langs) {
      const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=1&namespace=0&format=json&origin=*`;
      const sRes = await fetch(searchUrl, { signal });
      if (!sRes.ok) continue;
      const sJson = await sRes.json();
      const title = sJson?.[1]?.[0];
      if (!title) continue;

      const sumUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
      const rRes = await fetch(sumUrl, { signal });
      if (!rRes.ok) continue;
      const sum = await rRes.json();
      const extract = stripHtmlTags(sum?.extract || "");
      if (!extract) continue;
      return {
        lang,
        title: stripHtmlTags(sum?.title || title),
        description: stripHtmlTags(sum?.description || ""),
        extract: extract.length > 360 ? `${extract.slice(0, 359).trimEnd()}…` : extract,
        url: sum?.content_urls?.desktop?.page || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`,
      };
    }
    return null;
  }

  async #runDefine(seq, signal, { allowOnce = false } = {}) {
    const query = normalizeSelectionQuery(this.queryText, { maxChars: 120 });
    if (navigator.onLine === false) {
      this.#renderFallbackMessage(
        "Você está offline. Use a aba “No doc” para localizar este termo no documento.",
        buildGoogleSearchUrl(query),
        "Pesquisar no Google ↗"
      );
      return;
    }
    if (!S.lookupPrefs.onlineAllowed && !allowOnce) {
      this.#renderOnlineConsent(seq);
      return;
    }

    this.#setLoading("Buscando definição…");
    try {
      const single = isSingleWordTerm(query);
      const [dictRes, wikiRes] = await Promise.all([
        single ? this.#fetchWiktionary(query, signal).catch(() => null) : Promise.resolve(null),
        this.#fetchWikipediaSummary(query, signal).catch(() => null),
      ]);
      if (signal.aborted || seq !== this.requestSeq) return;

      const body = $("lookupBody");
      if (!body) return;

      if (!dictRes && !wikiRes) {
        this.#renderFallbackMessage(
          "Nenhuma definição rápida encontrada no Wiktionary ou Wikipedia.",
          buildGoogleSearchUrl(query),
          "Pesquisar no Google ↗"
        );
        return;
      }

      const wrap = el("div", "lookup-result");
      const textParts = [];

      if (dictRes) {
        const block = el("div", "lookup-block");
        const meta = el("div", "lookup-meta");
        meta.appendChild(el("span", "lookup-badge", `Dicionário · ${dictRes.lang.toUpperCase()}`));
        block.appendChild(meta);
        for (const item of dictRes.items) {
          if (item.partOfSpeech) {
            block.appendChild(el("span", "lookup-def-pos", item.partOfSpeech));
          }
          const ul = el("ul", "lookup-def-list");
          for (const def of item.definitions) {
            ul.appendChild(el("li", "", def));
            textParts.push(`${item.partOfSpeech ? `(${item.partOfSpeech}) ` : ""}${def}`);
          }
          block.appendChild(ul);
        }
        wrap.appendChild(block);
      }

      if (wikiRes) {
        const block = el("div", "lookup-block");
        const meta = el("div", "lookup-meta");
        meta.appendChild(el("span", "lookup-badge", `Wikipedia · ${wikiRes.lang.toUpperCase()}`));
        block.appendChild(meta);
        block.appendChild(el("strong", "lookup-wiki-title", wikiRes.title));
        if (wikiRes.description) {
          block.appendChild(el("p", "lookup-sub-note", wikiRes.description));
        }
        block.appendChild(el("p", "lookup-main-text", wikiRes.extract));
        textParts.push(`${wikiRes.title}: ${wikiRes.extract}`);
        wrap.appendChild(block);
      }

      this.resultText = textParts.join("\n");
      body.replaceChildren(wrap);
      this.#updateFooterActions(
        wikiRes?.url
          ? { extUrl: wikiRes.url, extLabel: "Ler na Wikipedia ↗" }
          : { extUrl: buildGoogleSearchUrl(query), extLabel: "Pesquisar no Google ↗" }
      );
    } catch (err) {
      if (signal.aborted || seq !== this.requestSeq) return;
      this.#renderFallbackMessage(
        reportFriendlyError("define", err),
        buildGoogleSearchUrl(query),
        "Pesquisar no Google ↗"
      );
    }
  }

  async #runDocSearch(seq, signal) {
    const query = normalizeSelectionQuery(this.queryText, { maxChars: 120 });
    this.resultText = "";
    this.#updateFooterActions();
    if (!this.search || !S.doc) {
      this.#setLoading("Nenhum documento aberto.");
      return;
    }

    this.#setLoading("Procurando no documento…");
    const res = await this.search.findQuickMatches(query, { maxResults: 6, signal });
    if (signal.aborted || seq !== this.requestSeq) return;

    const body = $("lookupBody");
    if (!body) return;

    const wrap = el("div", "lookup-result");
    if (!res.hits.length) {
      wrap.appendChild(el("p", "lookup-status", "Nenhuma outra ocorrência encontrada neste documento."));
    } else {
      const unitLabel = S.doc.isReflow ? "capítulo" : "pág.";
      for (const hit of res.hits) {
        const btn = el("button", "pill-menu-item lookup-doc-hit");
        btn.type = "button";
        const head = el("span", "lookup-doc-page", `${unitLabel} ${hit.page} (${hit.count}×)`);
        const snip = el("span", "lookup-doc-snippet", hit.snippet || "");
        const col = el("span", "lookup-doc-col");
        col.append(head, snip);
        btn.appendChild(col);
        btn.onclick = () => {
          if (S.doc?.isReflow) this.search.reflowReader?.goToPage?.(hit.page);
          else this.search.reader?.goToPage?.(hit.page);
          this.close();
        };
        wrap.appendChild(btn);
      }
    }

    const openAllBtn = el("button", "btn btn-ghost sm lookup-full-search-btn", "Abrir busca completa (⌘F)");
    openAllBtn.type = "button";
    openAllBtn.onclick = () => {
      this.close();
      this.search.openWithQuery(query);
    };
    wrap.appendChild(openAllBtn);
    body.replaceChildren(wrap);
  }

  #renderFallbackMessage(message, extUrl, extLabel) {
    this.resultText = "";
    this.#updateFooterActions({ extUrl, extLabel });
    const body = $("lookupBody");
    if (!body) return;
    const wrap = el("div", "lookup-result");
    wrap.appendChild(el("p", "lookup-status", message));
    body.replaceChildren(wrap);
  }
}
