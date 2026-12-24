/** Theme, accent, paper, PDF/ebook layout, rotation, typography presets, and lookup-pref UI. */

import {
  EBOOK_PRESETS,
  LOOKUP_LANGUAGES,
  S,
  applyAccent,
  applyPaper,
  applyPaperInk,
  applyTheme,
  getActiveReflowPrefs,
  getEffectiveReflowWidthPx,
  isEbookPaged,
  isTextReflowKind,
  matchEbookPreset,
  resolvePaperForDoc,
  saveAnnotPrefs,
  saveEbookPrefs,
  saveMarkdownPrefs,
  toggleEnabledLookupLang,
} from "./state.js";
import { $, el, toast } from "./utils.js";

export const THEME_ORDER = ["auto", "dark", "light", "sepia"];
export const THEME_LABELS = {
  auto: "Tema: Automático",
  dark: "Tema: Escuro",
  light: "Tema: Claro",
  sepia: "Tema: Sépia",
};
export const THEME_ICONS = {
  auto: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none"/></svg>`,
  dark: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  light: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
  sepia: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v3M5.6 10.6l2.1 2.1M18.4 10.6l-2.1 2.1M3 18h18M7 18a5 5 0 0 1 10 0"/></svg>`,
};
export const PAPER_ORDER = ["original", "sepia", "dark", "night"];
export const PAPER_LABELS = {
  original: "Aparência da página: Original",
  sepia: "Aparência da página: Sépia",
  dark: "Aparência da página: Escuro",
  night: "Aparência da página: Noturno (AMOLED)",
};
export const PAPER_PREVIEW_CAPTIONS = {
  original: "Aparência padrão da página",
  sepia: "Sépia suave para leitura prolongada",
  dark: "Escuro grafite com contraste suave",
  night: "Noturno AMOLED · pixels pretos desligados",
};
export const PAPER_ICONS = {
  original: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`,
  sepia: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="12" cy="14" r="2.6" fill="currentColor" stroke="none"/></svg>`,
  dark: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="12" cy="14" r="3" opacity="0.65" fill="currentColor" stroke="none"/></svg>`,
  night: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M14.5 15.2a3.3 3.3 0 1 1-3.7-3.7 2.7 2.7 0 0 0 3.7 3.7z" fill="currentColor" stroke="none"/></svg>`,
};
export const FIT_ICONS = {
  width: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/></svg>`,
  page: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14M5 21h14M12 7v10M9 10l3-3 3 3M9 14l3 3 3-3"/></svg>`,
};

export function createAppearanceController(deps) {
  function closeHomePopovers(except = null) {
    const pairs = [
      ["appearance", "homeAppearancePopover", "homeThemeBtn"],
      ["open", "homeOpenPopover", "homeOpenBtn"],
      ["cloud", "homeCloudPopover", "homeCloudBtn"],
    ];
    for (const [key, popId, btnId] of pairs) {
      if (key === except) continue;
      const pop = $(popId);
      const btn = $(btnId);
      if (pop) pop.hidden = true;
      if (btn) {
        btn.classList.remove("is-active");
        btn.setAttribute("aria-expanded", "false");
      }
    }
  }

  function setHomeAppearanceOpen(open) {
    const pop = $("homeAppearancePopover");
    const btn = $("homeThemeBtn");
    const next = Boolean(open);
    if (next) closeHomePopovers("appearance");
    if (pop) pop.hidden = !next;
    if (btn) {
      btn.classList.toggle("is-active", next);
      btn.setAttribute("aria-expanded", String(next));
    }
  }

  function setHomeOpenMenuOpen(open) {
    const pop = $("homeOpenPopover");
    const btn = $("homeOpenBtn");
    const next = Boolean(open);
    if (next) closeHomePopovers("open");
    if (pop) pop.hidden = !next;
    if (btn) {
      btn.classList.toggle("is-active", next);
      btn.setAttribute("aria-expanded", String(next));
    }
  }

  function setHomeCloudOpen(open) {
    const pop = $("homeCloudPopover");
    const btn = $("homeCloudBtn");
    const next = Boolean(open);
    if (next) {
      closeHomePopovers("cloud");
      deps.onCloudPopoverOpened?.();
    }
    if (pop) pop.hidden = !next;
    if (btn) {
      btn.classList.toggle("is-active", next);
      btn.setAttribute("aria-expanded", String(next));
    }
  }

  function cycleTheme() {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(S.theme) + 1) % THEME_ORDER.length];
    syncTheme(next);
    const isNightRead = !S.showingHome && !S.showingResults && S.mode === "read" && S.paper === "night";
    const msg = THEME_LABELS[next] || next;
    toast(isNightRead ? `${msg} (ativo fora do papel Noturno)` : msg, isNightRead ? 2600 : 2200);
  }

  function syncTheme(theme, { notifyIfNightActive = false } = {}) {
    applyTheme(theme);
    const icon = THEME_ICONS[S.theme] || THEME_ICONS.auto;
    const label = THEME_LABELS[S.theme] || "Tema";
    const homeBtn = $("homeThemeBtn");
    if (homeBtn) {
      homeBtn.innerHTML = icon;
      homeBtn.dataset.tip = "Aparência (interface e página)";
      homeBtn.removeAttribute("title");
      homeBtn.setAttribute("aria-label", "Aparência da interface e da página");
    }
    const topBtn = $("themeCycleBtn");
    if (topBtn) {
      topBtn.innerHTML = icon;
      topBtn.dataset.tip = `${label} (clique para alternar)`;
      topBtn.removeAttribute("title");
      topBtn.setAttribute("aria-label", label);
    }
    document.querySelectorAll("[data-theme-pick]").forEach((btn) => {
      const active = btn.dataset.themePick === S.theme;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    syncBrowserChromeColor();
    const isNightRead = !S.showingHome && !S.showingResults && S.mode === "read" && S.paper === "night";
    if (notifyIfNightActive && isNightRead) {
      toast(`${label} (ativo fora do papel Noturno)`, 2600);
    }
  }

  function syncAccent(accent) {
    applyAccent(accent);
    document.querySelectorAll("[data-accent-pick]").forEach((btn) => {
      const active = btn.dataset.accentPick === S.accent;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function syncBrowserChromeColor() {
    const isNightRead = !S.showingHome && !S.showingResults && S.mode === "read" && S.paper === "night";
    if (isNightRead) {
      document.documentElement.dataset.readPaper = "night";
    } else {
      delete document.documentElement.dataset.readPaper;
    }
    const meta = $("themeColorMeta");
    if (!meta) return;
    if (isNightRead) {
      meta.setAttribute("content", "#000000");
      return;
    }
    const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    const color =
      S.theme === "sepia"
        ? "#efe8d8"
        : S.theme === "dark" || (S.theme === "auto" && prefersDark)
          ? "#141517"
          : "#ecebe5";
    meta.setAttribute("content", color);
  }

  function cyclePaper() {
    const next = PAPER_ORDER[(PAPER_ORDER.indexOf(S.paper) + 1) % PAPER_ORDER.length];
    setPaper(next);
    toast(PAPER_LABELS[next] || next, 1800);
  }

  function applyEffectivePaperForCurrentContext() {
    const effective = resolvePaperForDoc(S.showingHome ? null : S.doc);
    S.paper = effective;
    deps.reader.setPaper(effective);
    if ($("reflowView")) $("reflowView").dataset.paper = effective;
    if ($("editorView")) $("editorView").dataset.paper = effective;
    if ($("viewWorkspace")) $("viewWorkspace").dataset.paper = effective;
    syncPaperSelectors(effective);
    syncBrowserChromeColor();
    deps.textEditor?.syncAppearance?.();
    syncEbookPrefsUI();
    deps.reflowReader.refreshMarkdownMermaidTheme?.();
  }

  function setPaper(paper) {
    const targetDoc = !S.showingHome && S.doc ? S.doc : null;
    applyPaper(paper, { doc: targetDoc, clearEngineOverrides: !targetDoc });
    deps.reader.setPaper(S.paper);
    if ($("reflowView")) $("reflowView").dataset.paper = S.paper;
    if ($("editorView")) $("editorView").dataset.paper = S.paper;
    if ($("viewWorkspace")) $("viewWorkspace").dataset.paper = S.paper;
    syncPaperSelectors(S.paper);
    syncBrowserChromeColor();
    deps.textEditor?.syncAppearance?.();
    syncEbookPrefsUI();
    deps.reflowReader.refreshMarkdownMermaidTheme?.();
  }

  function setPaperInk(value) {
    const pct = applyPaperInk(value);
    const str = String(pct);
    const label = `${pct}%`;
    const homeRange = $("homePaperInkRange");
    if (homeRange && homeRange.value !== str) homeRange.value = str;
    const homeVal = $("homePaperInkVal");
    if (homeVal) homeVal.textContent = label;
    const pillRange = $("pillPaperInkRange");
    if (pillRange && pillRange.value !== str) pillRange.value = str;
    const pillVal = $("pillPaperInkVal");
    if (pillVal) pillVal.textContent = label;
    const settingsRange = $("settingsPaperInkRange");
    if (settingsRange && settingsRange.value !== str) settingsRange.value = str;
    const settingsVal = $("settingsPaperInkVal");
    if (settingsVal) settingsVal.textContent = label;
  }

  function syncPaperSelectors(paper) {
    $("homePaperPreview")?.setAttribute("data-paper-preview", paper);
    const cap = $("homePaperPreviewCaption");
    if (cap) cap.textContent = PAPER_PREVIEW_CAPTIONS[paper] || "Aplicado às páginas na leitura";
    const showInkSlider = paper === "dark" || paper === "night";
    if ($("homePaperInkWrap")) $("homePaperInkWrap").hidden = !showInkSlider;
    if ($("pillPaperInkWrap")) $("pillPaperInkWrap").hidden = !showInkSlider;
    if ($("settingsPaperInkWrap")) $("settingsPaperInkWrap").hidden = !showInkSlider;
    document.querySelectorAll("[data-paper-choice]").forEach((btn) => {
      const active = btn.dataset.paperChoice === paper;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }


  function syncReadLayoutButtons() {
    const activeKey =
      S.readLayout === "continuous" && S.annotPrefs?.seamlessPages ? "seamless" : S.readLayout;
    document.querySelectorAll("[data-read-layout]").forEach((btn) => {
      const active = btn.dataset.readLayout === activeKey;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function setReadLayout(layout) {
    if (layout === "seamless") {
      S.readLayout = "continuous";
      S.annotPrefs.seamlessPages = true;
      saveAnnotPrefs(S.annotPrefs);
      deps.annotations.syncPrefsUI();
      deps.reader.setLayout("continuous");
      deps.reader.syncSeamlessMode();
    } else if (layout === "continuous") {
      S.readLayout = "continuous";
      S.annotPrefs.seamlessPages = false;
      saveAnnotPrefs(S.annotPrefs);
      deps.annotations.syncPrefsUI();
      deps.reader.setLayout("continuous");
      deps.reader.syncSeamlessMode();
    } else {
      S.readLayout = layout;
      deps.reader.setLayout(layout);
    }
    syncReadLayoutButtons();
    deps.syncBottomPill();
  }

  function setReadFitUI(fit) {
    document.querySelectorAll("[data-read-fit]").forEach((btn) => {
      const active = btn.dataset.readFit === fit;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    for (const id of ["pillFitToggleBtn"]) {
      const fitBtn = $(id);
      if (!fitBtn) continue;
      fitBtn.innerHTML = fit === "page" ? FIT_ICONS.page : FIT_ICONS.width;
      fitBtn.classList.toggle("is-active", fit === "page");
      fitBtn.dataset.tip =
        fit === "page"
          ? "Ajustado à altura da página (clique para largura)"
          : fit === "width"
            ? "Ajustado à largura (clique para página inteira)"
            : "Zoom personalizado (clique para largura)";
      fitBtn.removeAttribute("title");
    }
  }

  function setReadFit(fit) {
    deps.reader.setFit(fit);
    setReadFitUI(fit);
  }

  function updateEbookPref(key, val) {
    const isTextDoc = isTextReflowKind(S.doc?.kind);
    const prefs = getActiveReflowPrefs();
    prefs[key] = val;
    if (key === "width" && val !== "custom") {
      prefs.customWidthPx = null;
    }
    if (isTextDoc) saveMarkdownPrefs(prefs);
    else saveEbookPrefs(prefs);
    syncEbookPrefsUI();
    deps.reflowReader.applyPreferences();
    deps.textEditor.syncAppearance();
    deps.syncBottomPill();
  }

  function setEbookRotation(deg) {
    const norm = (((Math.round(Number(deg) || 0) % 360) + 360) % 360);
    const valid = [0, 90, 180, 270].includes(norm) ? norm : 0;
    S.ebookRotation = valid;
    syncEbookPrefsUI();
    deps.reflowReader.applyPreferences();
  }

  function syncPdfRotationUI() {
    const btn = $("pdfRotateResetBtn");
    if (btn) {
      btn.textContent = `${S.pdfRotation || 0}°`;
      btn.classList.toggle("is-active", Boolean(S.pdfRotation));
    }
  }

  async function setPdfRotation(deg) {
    if (!S.doc || S.doc.isReflow) return;
    const norm = (((Math.round(Number(deg) || 0) % 360) + 360) % 360);
    const valid = [0, 90, 180, 270].includes(norm) ? norm : 0;
    S.pdfRotation = valid;
    syncPdfRotationUI();
    await deps.reader.setRotation(valid);
  }

  function applyEbookPreset(presetKey) {
    const preset = EBOOK_PRESETS[presetKey];
    if (!preset) return;
    const isTextDoc = isTextReflowKind(S.doc?.kind);
    const prefs = getActiveReflowPrefs();
    if (isTextDoc) {
      const allowed = ["font", "align", "paragraphSpacing", "hyphenate", "width", "lineHeight", "dimImagesDark"];
      for (const k of allowed) {
        if (k in preset.prefs) prefs[k] = preset.prefs[k];
      }
      if ("width" in preset.prefs) prefs.customWidthPx = null;
      saveMarkdownPrefs(prefs);
    } else {
      Object.assign(prefs, preset.prefs);
      if ("width" in preset.prefs) prefs.customWidthPx = null;
      saveEbookPrefs(prefs);
    }
    if (preset.paper) {
      setPaper(preset.paper);
    } else {
      syncEbookPrefsUI();
    }
    deps.reflowReader.applyPreferences();
    deps.syncBottomPill();
    toast(`Perfil “${preset.label}” aplicado.`, 1600);
  }


  function syncEbookPrefsUI() {
    const p = getActiveReflowPrefs();
    const isTextDoc = isTextReflowKind(S.doc?.kind);
    const badgeEl = $("pillEngineBadge");
    if (badgeEl) {
      badgeEl.textContent = S.doc?.kind === "md"
        ? "Ajustes salvos para Markdown"
        : S.doc?.kind === "txt"
          ? "Ajustes salvos para Texto"
          : "Ajustes salvos para EPUB";
    }
    const activePreset = matchEbookPreset(p, S.paper);
    document.querySelectorAll("[data-ebook-preset]").forEach((btn) => {
      const active = btn.dataset.ebookPreset === activePreset;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-ebook-only]").forEach((node) => {
      node.hidden = isTextDoc;
    });
    document.querySelectorAll("[data-ebook-layout]").forEach((btn) => {
      const active = btn.dataset.ebookLayout === p.layout;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-ebook-font]").forEach((btn) => {
      const active = btn.dataset.ebookFont === p.font;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-ebook-width]").forEach((btn) => {
      const active = p.width !== "custom" && btn.dataset.ebookWidth === p.width;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const widthPx = getEffectiveReflowWidthPx(p.width, p.customWidthPx);
    const widthRange = $("rfWidthRange");
    if (widthRange && widthRange.value !== String(widthPx)) {
      widthRange.value = String(widthPx);
    }
    const widthVal = $("rfWidthVal");
    if (widthVal) {
      widthVal.textContent = `${widthPx}px`;
    }
    if ($("prefEbookTapRow")) {
      $("prefEbookTapRow").hidden = isTextDoc && !isEbookPaged(p);
    }
    document.querySelectorAll("[data-ebook-align]").forEach((btn) => {
      const active = btn.dataset.ebookAlign === p.align;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-ebook-spacing]").forEach((btn) => {
      const active = btn.dataset.ebookSpacing === (p.paragraphSpacing || "normal");
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-ebook-tap]").forEach((btn) => {
      const active = btn.dataset.ebookTap === (p.tapMode || "standard");
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    if ($("prefEbookIndent")) $("prefEbookIndent").checked = Boolean(p.firstLineIndent);
    if ($("prefEbookDialogue")) $("prefEbookDialogue").checked = Boolean(p.dialogueStyle);
    if ($("prefEbookHyphenate")) $("prefEbookHyphenate").checked = p.hyphenate !== false;
    if ($("prefEbookPreserveStyles")) $("prefEbookPreserveStyles").checked = p.preserveStyles !== false;
    if ($("prefEbookDimImages")) $("prefEbookDimImages").checked = p.dimImagesDark !== false;
    if ($("prefEbookInvertImages")) $("prefEbookInvertImages").checked = Boolean(p.invertImagesDark);
    if ($("prefEbookRuler")) $("prefEbookRuler").checked = Boolean(p.readingRuler);
    if ($("prefMdShowProperties")) $("prefMdShowProperties").checked = p.showProperties !== false;
    if ($("prefMdFoldHeadings")) $("prefMdFoldHeadings").checked = p.foldHeadings !== false;
    if ($("pillFontSizeLabel")) $("pillFontSizeLabel").textContent = `${p.fontSize}px`;
    if ($("rfLineHeightLabel")) $("rfLineHeightLabel").textContent = `${p.lineHeight.toFixed(1)}`;
    const rotBtn = $("rfRotateResetBtn");
    if (rotBtn) {
      rotBtn.textContent = `${S.ebookRotation || 0}°`;
      rotBtn.classList.toggle("is-active", Boolean(S.ebookRotation));
    }
  }


  function syncLookupPrefsUI() {
    const onlineInput = $("prefOnlineLookup");
    if (onlineInput) onlineInput.checked = Boolean(S.lookupPrefs?.onlineAllowed);
    const grid = $("lookupLangsGrid");
    if (grid) {
      const enabled = new Set(S.lookupPrefs?.enabledLangs || []);
      const chips = LOOKUP_LANGUAGES.map(({ code, label }) => {
        const active = enabled.has(code);
        const btn = el("button", `lang-pref-chip${active ? " is-active" : ""}`);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(active));
        btn.append(el("span", "", label), el("small", "", code));
        btn.addEventListener("click", () => {
          const res = toggleEnabledLookupLang(code);
          if (!res.ok && res.reason === "min") {
            toast("Mantenha ao menos 2 idiomas ativos.", 1800);
            return;
          }
          syncLookupPrefsUI();
          deps.selectionLookup.renderLangMenus();
        });
        return btn;
      });
      grid.replaceChildren(...chips);
    }
  }


  return {
    closeHomePopovers,
    setHomeAppearanceOpen,
    setHomeOpenMenuOpen,
    setHomeCloudOpen,
    cycleTheme,
    syncTheme,
    syncAccent,
    syncBrowserChromeColor,
    cyclePaper,
    applyEffectivePaperForCurrentContext,
    setPaper,
    setPaperInk,
    syncPaperSelectors,
    syncReadLayoutButtons,
    setReadLayout,
    setReadFitUI,
    setReadFit,
    updateEbookPref,
    setEbookRotation,
    syncPdfRotationUI,
    setPdfRotation,
    applyEbookPreset,
    syncEbookPrefsUI,
    syncLookupPrefsUI,
  };
}
