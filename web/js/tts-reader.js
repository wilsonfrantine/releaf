/** Native Web Speech API (TTS) mini-player controller for reflowable documents. */

import { S } from "./state.js";
import { $, clamp, el, toast } from "./utils.js";

export const TTS_RATES = [0.8, 1.0, 1.25, 1.5, 2.0];

export function normalizeLangCode(lang) {
  return String(lang || "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
}

export function selectPreferredVoice(voices = [], bookLang = "") {
  if (!Array.isArray(voices) || !voices.length) return null;
  const targets = [];
  const normBook = normalizeLangCode(bookLang);
  if (normBook) {
    targets.push(normBook);
    const base = normBook.split("-")[0];
    if (base && base !== normBook) targets.push(base);
  }
  targets.push("pt-br", "pt");

  for (const target of targets) {
    const exact = voices.find((v) => normalizeLangCode(v.lang) === target);
    if (exact) return exact;
    const prefix = voices.find((v) => normalizeLangCode(v.lang).startsWith(`${target}-`) || normalizeLangCode(v.lang).startsWith(target));
    if (prefix) return prefix;
  }
  return voices.find((v) => v.default) || voices[0];
}

export function pickNextTtsRate(currentRate) {
  const cur = Number(currentRate) || 1.0;
  const idx = TTS_RATES.findIndex((r) => Math.abs(r - cur) < 0.05);
  return TTS_RATES[(idx + 1) % TTS_RATES.length];
}

export class TtsReaderController {
  constructor({ reflowReader } = {}) {
    this.reflowReader = reflowReader;
    this.bar = $("ttsPlayerBar");
    this.playPauseBtn = $("ttsPlayPauseBtn");
    this.prevBtn = $("ttsPrevBtn");
    this.nextBtn = $("ttsNextBtn");
    this.rateBtn = $("ttsRateBtn");
    this.voiceSelect = $("ttsVoiceSelect");
    this.statusEl = $("ttsStatusLabel");
    this.closeBtn = $("ttsCloseBtn");

    this.blocks = [];
    this.blockIdx = 0;
    this.isOpen = false;
    this.isPlaying = false;
    this.isPaused = false;
    this.rate = this.#loadRate();
    this.selectedVoiceURI = this.#loadVoiceURI();
    this._voices = [];
    this._activeEl = null;
    this._utteranceSeq = 0;
  }

  #loadRate() {
    try {
      const n = Number(localStorage.getItem("releaf-tts-rate"));
      return TTS_RATES.includes(n) ? n : 1.0;
    } catch {
      return 1.0;
    }
  }

  #saveRate(rate) {
    try {
      localStorage.setItem("releaf-tts-rate", String(rate));
    } catch {
      // ignore
    }
  }

  #loadVoiceURI() {
    try {
      return localStorage.getItem("releaf-tts-voice") || "";
    } catch {
      return "";
    }
  }

  #saveVoiceURI(uri) {
    try {
      localStorage.setItem("releaf-tts-voice", String(uri || ""));
    } catch {
      // ignore
    }
  }

  isSupported() {
    return typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  }

  init() {
    if (!this.bar) return;
    this.playPauseBtn?.addEventListener("click", () => this.togglePlayPause());
    this.prevBtn?.addEventListener("click", () => this.step(-1));
    this.nextBtn?.addEventListener("click", () => this.step(1));
    this.rateBtn?.addEventListener("click", () => {
      this.rate = pickNextTtsRate(this.rate);
      this.#saveRate(this.rate);
      this.#syncUI();
      if (this.isPlaying && !this.isPaused) {
        this.#speakCurrent();
      }
    });
    this.voiceSelect?.addEventListener("change", () => {
      this.selectedVoiceURI = this.voiceSelect.value || "";
      this.#saveVoiceURI(this.selectedVoiceURI);
      if (this.isPlaying && !this.isPaused) {
        this.#speakCurrent();
      }
    });
    this.closeBtn?.addEventListener("click", () => this.close());

    if (this.isSupported()) {
      this.#refreshVoices();
      window.speechSynthesis.addEventListener?.("voiceschanged", () => this.#refreshVoices());
    }
    this.#syncUI();
  }

  #refreshVoices() {
    if (!this.isSupported()) return;
    try {
      this._voices = window.speechSynthesis.getVoices() || [];
    } catch {
      this._voices = [];
    }
    if (!this.voiceSelect) return;
    this.voiceSelect.replaceChildren();
    if (!this._voices.length) {
      const opt = el("option", "", "Voz padrão");
      opt.value = "";
      this.voiceSelect.appendChild(opt);
      return;
    }
    const sorted = [...this._voices].sort((a, b) => {
      const la = normalizeLangCode(a.lang);
      const lb = normalizeLangCode(b.lang);
      const bookLang = normalizeLangCode(S.doc?.language || "pt-BR");
      const aMatch = la.startsWith(bookLang.split("-")[0]) ? 0 : 1;
      const bMatch = lb.startsWith(bookLang.split("-")[0]) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return a.name.localeCompare(b.name);
    });
    for (const v of sorted) {
      const opt = document.createElement("option");
      opt.value = v.voiceURI;
      opt.textContent = `${v.name.slice(0, 26)} (${v.lang})`;
      this.voiceSelect.appendChild(opt);
    }
    const chosen = this.#resolveVoice();
    if (chosen) {
      this.voiceSelect.value = chosen.voiceURI;
    }
  }

  #resolveVoice() {
    if (!this._voices.length) return null;
    if (this.selectedVoiceURI) {
      const found = this._voices.find((v) => v.voiceURI === this.selectedVoiceURI);
      if (found) return found;
    }
    return selectPreferredVoice(this._voices, S.doc?.language || "pt-BR");
  }

  #collectBlocks() {
    const content = $("reflowContent");
    if (!content) return [];
    const candidates = [...content.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li, blockquote")];
    const out = [];
    for (const node of candidates) {
      if (node.closest("blockquote") && node.tagName !== "BLOCKQUOTE") continue;
      if (node.getAttribute("data-rf-scenebreak") === "1") continue;
      const txt = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (txt.length >= 2) {
        out.push({ el: node, text: txt });
      }
    }
    return out;
  }

  #clearHighlight() {
    if (this._activeEl) {
      this._activeEl.classList.remove("is-tts-active");
      this._activeEl = null;
    }
  }

  #highlightAndReveal(block) {
    this.#clearHighlight();
    if (!block?.el) return;
    this._activeEl = block.el;
    block.el.classList.add("is-tts-active");
    if (this.reflowReader?.isPaged?.() && this.reflowReader?.viewport) {
      const vp = this.reflowReader.viewport;
      const stride = Math.max(1, vp.clientWidth);
      if (S.ebookRotation) {
        block.el.scrollIntoView({ behavior: "instant", block: "nearest", inline: "start" });
        const col = Math.round(vp.scrollLeft / stride);
        this.reflowReader.goToPagedColumn(col, true);
      } else {
        const vpRect = vp.getBoundingClientRect();
        const bRect = block.el.getBoundingClientRect();
        const absLeft = bRect.left - vpRect.left + vp.scrollLeft;
        const col = Math.floor(Math.max(0, absLeft + 2) / stride);
        if (col !== this.reflowReader.pagedIndex) {
          this.reflowReader.goToPagedColumn(col, true);
        }
      }
    } else {
      block.el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  #findStartBlockIndex() {
    const vp = this.reflowReader?.viewport;
    if (!vp || !this.blocks.length) return 0;
    const vpRect = vp.getBoundingClientRect();
    for (let i = 0; i < this.blocks.length; i++) {
      const r = this.blocks[i].el.getBoundingClientRect();
      if (this.reflowReader.isPaged()) {
        if (r.right > vpRect.left + 8 && r.left < vpRect.right - 8 && r.bottom > vpRect.top + 8) {
          return i;
        }
      } else if (r.bottom > vpRect.top + 12) {
        return i;
      }
    }
    return 0;
  }

  open() {
    if (!S.doc?.isReflow) return;
    if (!this.isSupported()) {
      toast("Seu navegador não oferece leitura em voz alta neste aparelho.", 3400);
      return;
    }
    this.isOpen = true;
    if (this.bar) this.bar.hidden = false;
    document.body.classList.add("has-tts-bar");
    this.#refreshVoices();
    this.blocks = this.#collectBlocks();
    this.blockIdx = this.#findStartBlockIndex();
    if (!this.blocks.length) {
      toast("Este capítulo não possui texto para leitura em voz alta.", 2800);
      this.#syncUI();
      return;
    }
    this.play();
  }

  close() {
    this.stop();
    this.isOpen = false;
    if (this.bar) this.bar.hidden = true;
    document.body.classList.remove("has-tts-bar");
    this.#syncUI();
  }

  stop() {
    this._utteranceSeq++;
    this.isPlaying = false;
    this.isPaused = false;
    this.#clearHighlight();
    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.#syncUI();
  }

  play() {
    if (!this.isSupported() || !S.doc?.isReflow) return;
    if (this.isPaused) {
      this.isPaused = false;
      this.isPlaying = true;
      try {
        window.speechSynthesis.resume();
      } catch {
        this.#speakCurrent();
      }
      this.#syncUI();
      return;
    }
    this.blocks = this.#collectBlocks();
    if (!this.blocks.length) return;
    this.blockIdx = clamp(this.blockIdx, 0, this.blocks.length - 1);
    this.isPlaying = true;
    this.isPaused = false;
    this.#speakCurrent();
  }

  pause() {
    if (!this.isPlaying || this.isPaused) return;
    this.isPaused = true;
    if (this.isSupported()) {
      try {
        window.speechSynthesis.pause();
      } catch {
        // ignore
      }
    }
    this.#syncUI();
  }

  togglePlayPause() {
    if (this.isPlaying && !this.isPaused) this.pause();
    else this.play();
  }

  step(delta) {
    if (!this.blocks.length) return;
    const next = clamp(this.blockIdx + delta, 0, this.blocks.length - 1);
    this.blockIdx = next;
    if (this.isPlaying && !this.isPaused) {
      this.#speakCurrent();
    } else {
      this.#highlightAndReveal(this.blocks[this.blockIdx]);
      this.#syncUI();
    }
  }

  #speakCurrent() {
    if (!this.isSupported()) return;
    const seq = ++this._utteranceSeq;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    const block = this.blocks[this.blockIdx];
    if (!block) {
      this.stop();
      return;
    }
    this.#highlightAndReveal(block);
    const utt = new SpeechSynthesisUtterance(block.text);
    const voice = this.#resolveVoice();
    if (voice) {
      utt.voice = voice;
      utt.lang = voice.lang;
    } else if (S.doc?.language) {
      utt.lang = S.doc.language;
    } else {
      utt.lang = "pt-BR";
    }
    utt.rate = clamp(this.rate, 0.5, 2.5);
    utt.onend = async () => {
      if (seq !== this._utteranceSeq || !this.isPlaying || this.isPaused) return;
      if (this.blockIdx < this.blocks.length - 1) {
        this.blockIdx++;
        this.#speakCurrent();
      } else if (S.doc?.isReflow && S.chapterIndex < S.doc.chapters.length - 1) {
        // Auto-advance to the next chapter
        await this.reflowReader?.renderChapter(S.chapterIndex + 1, { transition: true });
        if (seq !== this._utteranceSeq || !this.isOpen || !this.isPlaying || this.isPaused) return;
        this.blocks = this.#collectBlocks();
        this.blockIdx = 0;
        if (this.blocks.length) this.#speakCurrent();
        else this.stop();
      } else {
        this.stop();
        toast("Fim da leitura em voz alta.", 2200);
      }
    };
    utt.onerror = (ev) => {
      if (ev?.error === "canceled" || ev?.error === "interrupted") return;
      if (seq !== this._utteranceSeq) return;
      this.stop();
      toast("Não foi possível continuar a leitura em voz alta.", 2800);
    };
    this.#syncUI();
    try {
      window.speechSynthesis.speak(utt);
    } catch {
      this.stop();
    }
  }

  #syncUI() {
    if (!this.bar) return;
    if (this.playPauseBtn) {
      const playingNow = this.isPlaying && !this.isPaused;
      this.playPauseBtn.textContent = playingNow ? "⏸" : "▶";
      this.playPauseBtn.setAttribute("aria-label", playingNow ? "Pausar leitura" : "Iniciar leitura");
      this.playPauseBtn.title = playingNow ? "Pausar" : "Continuar";
    }
    if (this.rateBtn) {
      const r = Number(this.rate) || 1.0;
      this.rateBtn.textContent = `${r === Math.floor(r) ? r.toFixed(1) : r}×`;
    }
    if (this.prevBtn) this.prevBtn.disabled = this.blockIdx <= 0;
    if (this.nextBtn) this.nextBtn.disabled = this.blockIdx >= Math.max(0, this.blocks.length - 1);
    if (this.statusEl) {
      this.statusEl.textContent = this.blocks.length
        ? `${this.blockIdx + 1}/${this.blocks.length}`
        : "—";
    }
  }
}
