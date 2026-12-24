/** Shared application state and preference persistence. */

export const APP_VERSION = "0.38.5";

const VALID_THEMES = ["auto", "dark", "light", "sepia"];
const VALID_ACCENTS = ["green", "indigo"];
const VALID_PAPERS = ["original", "sepia", "dark", "night"];
const VALID_VIEWS = ["grid", "strip"];
export const PAPER_INK_MIN = 45;
export const PAPER_INK_MAX = 100;
export const PAPER_INK_DEFAULT = 78;

function readPref(key, allowed, fallback, legacyKey = null) {
  try {
    const val = localStorage.getItem(key) ?? (legacyKey ? localStorage.getItem(legacyKey) : null);
    return allowed.includes(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

function readIntPref(key, min, max, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = Math.round(Number(raw));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  } catch {
    return fallback;
  }
}

export function savePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export const isDesktopWide = () => window.matchMedia("(min-width: 1025px)").matches;
export const isMobileViewport = () => window.matchMedia("(max-width: 768px)").matches;

export function getDeviceMemoryProfile() {
  const isTouchOrNarrow = Boolean(
    globalThis.window?.matchMedia?.("(max-width: 768px), (pointer: coarse)")?.matches
  );
  const deviceMemory = Number(globalThis.navigator?.deviceMemory || 0);
  const isLowMem = isTouchOrNarrow || (deviceMemory > 0 && deviceMemory <= 4);
  if (isLowMem) {
    return {
      tier: "mobile",
      sparseChunkSize: 131072, // 128 KB
      sparseMaxBytes: 24 * 1024 * 1024, // 24 MB
      canvasPixelBudget: 14_000_000, // ~56 MB RGBA
      domWindowRadius: 6,
      searchCachePages: 80,
      autoCacheSingleMaxBytes: 60 * 1024 * 1024, // 60 MB
      pdfLibEditMaxBytes: 180 * 1024 * 1024, // 180 MB
    };
  }
  return {
    tier: "desktop",
    sparseChunkSize: 262144, // 256 KB
    sparseMaxBytes: 64 * 1024 * 1024, // 64 MB
    canvasPixelBudget: 40_000_000, // ~160 MB RGBA
    domWindowRadius: 12,
    searchCachePages: 250,
    autoCacheSingleMaxBytes: 100 * 1024 * 1024, // 100 MB
    pdfLibEditMaxBytes: 250 * 1024 * 1024, // 250 MB
  };
}

export const ANNOT_SLOT_KEYS = [
  "yellow",
  "green",
  "blue",
  "rose",
  "sepia",
  "orange",
  "cyan",
  "slate",
];
export const ANNOT_MIN_COLORS = 5;
export const ANNOT_MAX_COLORS = ANNOT_SLOT_KEYS.length;
export const DEFAULT_ANNOT_COLOR_NAMES = [
  "Essencial",
  "Conceito",
  "Citação",
  "Dúvida",
  "Conexão",
  "Na prática",
  "Exemplo",
  "Revisar",
];

export const DEFAULT_ANNOT_PREFS = {
  prefsVersion: 3,
  colors: [
    "#eab308",
    "#22c55e",
    "#3b82f6",
    "#f43f5e",
    "#9b6df0",
    "#f97316",
    "#06b6d4",
    "#64748b",
  ],
  colorNames: ["", "", "", "", "", "", "", ""],
  colorCount: ANNOT_MIN_COLORS,
  alpha: 0.36,
  inkWidth: 0.004,
  selectionPopover: true,
  inkSmooth: true,
  smoothLevel: 2, // 1 | 2 | 3
  recognizeShapes: false,
  readNavOverlay: "auto", // "auto" | "always" | "hidden"
  seamlessPages: false,
  trimVerticalPct: 8,
  holdToSnap: true,
  showCommentBalloons: true,
  cleanPdfCopy: true,
};

export const DEFAULT_TOPBAR_TOOLS = {
  search: true,
  view: true,
  annotate: true,
  pin: false,
};

const TOPBAR_TOOL_KEYS = Object.keys(DEFAULT_TOPBAR_TOOLS);

export function loadTopbarTools() {
  try {
    const raw = localStorage.getItem("releaf-topbar-tools");
    if (!raw) return { ...DEFAULT_TOPBAR_TOOLS };
    const parsed = JSON.parse(raw);
    const result = { ...DEFAULT_TOPBAR_TOOLS };
    for (const key of TOPBAR_TOOL_KEYS) {
      if (typeof parsed?.[key] === "boolean") result[key] = parsed[key];
    }
    return result;
  } catch {
    return { ...DEFAULT_TOPBAR_TOOLS };
  }
}

export function saveTopbarTools(tools) {
  try {
    localStorage.setItem("releaf-topbar-tools", JSON.stringify(tools));
  } catch {
    // ignore storage errors
  }
}

export function resetTopbarTools() {
  const fresh = { ...DEFAULT_TOPBAR_TOOLS };
  S.topbarTools = fresh;
  saveTopbarTools(fresh);
  return fresh;
}

export const LOOKUP_LANGUAGES = [
  { code: "en", label: "Inglês" },
  { code: "pt", label: "Português" },
  { code: "es", label: "Espanhol" },
  { code: "fr", label: "Francês" },
  { code: "de", label: "Alemão" },
  { code: "it", label: "Italiano" },
  { code: "la", label: "Latim" },
  { code: "el", label: "Grego" },
  { code: "ru", label: "Russo" },
  { code: "ja", label: "Japonês" },
  { code: "zh", label: "Chinês" },
  { code: "ar", label: "Árabe" },
  { code: "nl", label: "Holandês" },
  { code: "he", label: "Hebraico" },
];

export const DEFAULT_ENABLED_LANGS = ["en", "pt", "es", "fr", "de", "it", "la"];

export const DEFAULT_LOOKUP_PREFS = {
  onlineAllowed: false,
  sourceLang: "en",
  targetLang: "pt",
  enabledLangs: [...DEFAULT_ENABLED_LANGS],
  docSourceLangs: {},
};

const VALID_LOOKUP_LANGS = LOOKUP_LANGUAGES.map((l) => l.code);
const VALID_SOURCE_LANGS = ["auto", ...VALID_LOOKUP_LANGS];
const MAX_DOC_SOURCE_LANGS = 60;

export function loadLookupPrefs() {
  try {
    const raw = localStorage.getItem("releaf-lookup-prefs");
    if (!raw) {
      return {
        ...DEFAULT_LOOKUP_PREFS,
        enabledLangs: [...DEFAULT_ENABLED_LANGS],
        docSourceLangs: {},
      };
    }
    const parsed = JSON.parse(raw);
    const docSourceLangs = {};
    if (parsed?.docSourceLangs && typeof parsed.docSourceLangs === "object") {
      for (const [k, v] of Object.entries(parsed.docSourceLangs)) {
        if (k && VALID_SOURCE_LANGS.includes(v)) {
          docSourceLangs[k] = v;
        }
      }
    }
    const rawEnabled = Array.isArray(parsed?.enabledLangs)
      ? [...new Set(parsed.enabledLangs.filter((c) => VALID_LOOKUP_LANGS.includes(c)))]
      : [];
    const enabledLangs = rawEnabled.length >= 2 ? rawEnabled : [...DEFAULT_ENABLED_LANGS];
    const targetLang = VALID_LOOKUP_LANGS.includes(parsed?.targetLang)
      ? parsed.targetLang
      : DEFAULT_LOOKUP_PREFS.targetLang;
    const sourceLang = VALID_SOURCE_LANGS.includes(parsed?.sourceLang)
      ? parsed.sourceLang
      : DEFAULT_LOOKUP_PREFS.sourceLang;
    return {
      onlineAllowed:
        typeof parsed?.onlineAllowed === "boolean"
          ? parsed.onlineAllowed
          : DEFAULT_LOOKUP_PREFS.onlineAllowed,
      sourceLang,
      targetLang,
      enabledLangs,
      docSourceLangs,
    };
  } catch {
    return {
      ...DEFAULT_LOOKUP_PREFS,
      enabledLangs: [...DEFAULT_ENABLED_LANGS],
      docSourceLangs: {},
    };
  }
}

export function saveLookupPrefs(prefs) {
  try {
    localStorage.setItem("releaf-lookup-prefs", JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function toggleEnabledLookupLang(code) {
  if (!VALID_LOOKUP_LANGS.includes(code)) return { ok: false, reason: "invalid" };
  const list = Array.isArray(S.lookupPrefs.enabledLangs)
    ? [...S.lookupPrefs.enabledLangs]
    : [...DEFAULT_ENABLED_LANGS];
  const idx = list.indexOf(code);
  if (idx !== -1) {
    if (list.length <= 2) return { ok: false, reason: "min" };
    list.splice(idx, 1);
  } else {
    list.push(code);
  }
  // Keep catalog ordering for predictable UI
  S.lookupPrefs.enabledLangs = VALID_LOOKUP_LANGS.filter((c) => list.includes(c));
  if (!S.lookupPrefs.enabledLangs.includes(S.lookupPrefs.targetLang)) {
    S.lookupPrefs.targetLang = S.lookupPrefs.enabledLangs[0];
  }
  saveLookupPrefs(S.lookupPrefs);
  return { ok: true, enabled: idx === -1 };
}

export function getDocSourceLang(key) {
  if (key && S.lookupPrefs?.docSourceLangs?.[key]) {
    return S.lookupPrefs.docSourceLangs[key];
  }
  return S.lookupPrefs?.sourceLang || DEFAULT_LOOKUP_PREFS.sourceLang;
}

export function setDocSourceLang(key, lang) {
  const valid = VALID_SOURCE_LANGS.includes(lang) ? lang : DEFAULT_LOOKUP_PREFS.sourceLang;
  if (!S.lookupPrefs.docSourceLangs || typeof S.lookupPrefs.docSourceLangs !== "object") {
    S.lookupPrefs.docSourceLangs = {};
  }
  if (key) {
    delete S.lookupPrefs.docSourceLangs[key];
    S.lookupPrefs.docSourceLangs[key] = valid;
    const keys = Object.keys(S.lookupPrefs.docSourceLangs);
    while (keys.length > MAX_DOC_SOURCE_LANGS) {
      delete S.lookupPrefs.docSourceLangs[keys.shift()];
    }
  } else {
    S.lookupPrefs.sourceLang = valid;
  }
  saveLookupPrefs(S.lookupPrefs);
  return valid;
}

export const CUSTOM_WIDTH_MIN = 480;
export const CUSTOM_WIDTH_MAX = 1400;
export const CUSTOM_WIDTH_STEP = 20;

export const DEFAULT_EBOOK_PREFS = {
  layout: "scroll", // "scroll" | "paged" | "spread"
  font: "serif", // "serif" | "sans" | "dyslexic" | "mono"
  fontSize: 18, // 14..28
  lineHeight: 1.7, // 1.3..2.2
  width: "comfort", // "narrow" | "comfort" | "wide" | "full" | "custom"
  customWidthPx: null, // null | 480..1400
  align: "left", // "left" | "justify"
  paragraphSpacing: "normal", // "compact" | "normal" | "airy"
  firstLineIndent: false,
  dialogueStyle: false,
  hyphenate: true,
  preserveStyles: true,
  dimImagesDark: true,
  invertImagesDark: false,
  readingRuler: false,
  tapMode: "standard", // "standard" | "lefthanded" | "off"
};

export const EBOOK_PRESETS = {
  romance: {
    id: "romance",
    label: "Romance",
    prefs: {
      font: "serif",
      align: "justify",
      paragraphSpacing: "compact",
      firstLineIndent: true,
      dialogueStyle: true,
      hyphenate: true,
      width: "comfort",
      lineHeight: 1.65,
    },
  },
  study: {
    id: "study",
    label: "Estudo",
    prefs: {
      font: "sans",
      align: "left",
      paragraphSpacing: "airy",
      firstLineIndent: false,
      dialogueStyle: false,
      hyphenate: false,
      width: "wide",
      lineHeight: 1.6,
    },
  },
  night: {
    id: "night",
    label: "Noite",
    paper: "night",
    prefs: {
      font: "serif",
      align: "left",
      paragraphSpacing: "normal",
      firstLineIndent: true,
      dialogueStyle: false,
      hyphenate: true,
      width: "comfort",
      lineHeight: 1.75,
      dimImagesDark: true,
    },
  },
};

export function matchEbookPreset(prefs, paper = "") {
  if (!prefs) return "";
  for (const [key, preset] of Object.entries(EBOOK_PRESETS)) {
    if (preset.paper && paper !== preset.paper) continue;
    const match = Object.entries(preset.prefs).every(([k, v]) => prefs[k] === v);
    if (match) return key;
  }
  return "";
}

const EBOOK_FONTS = ["serif", "sans", "dyslexic", "mono"];
const EBOOK_WIDTHS = ["narrow", "comfort", "wide", "full", "custom"];
const EBOOK_LAYOUTS = ["scroll", "paged", "spread"];
const EBOOK_ALIGNS = ["left", "justify"];
const EBOOK_PARAGRAPH_SPACING = ["compact", "normal", "airy"];
const EBOOK_TAP_MODES = ["standard", "lefthanded", "off"];

const PRESET_WIDTH_PX = {
  narrow: 560,
  comfort: 700,
  wide: 960,
  full: 1280,
};

export function normalizeCustomWidthPx(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return null;
  return Math.min(CUSTOM_WIDTH_MAX, Math.max(CUSTOM_WIDTH_MIN, n));
}

export function resolveReflowMaxWidth(width = "comfort", customWidthPx = null, { isPaged = false } = {}) {
  const gutterExpr = isPaged ? "calc(100cqi - 48px)" : "calc(100% - 32px)";
  if (width === "custom") {
    const px = normalizeCustomWidthPx(customWidthPx);
    if (px !== null) return `min(${px}px, ${gutterExpr})`;
    return `${PRESET_WIDTH_PX.comfort}px`;
  }
  if (width === "full") {
    return `min(${PRESET_WIDTH_PX.full}px, ${gutterExpr})`;
  }
  if (width === "wide") {
    return `min(${PRESET_WIDTH_PX.wide}px, ${gutterExpr})`;
  }
  const px = PRESET_WIDTH_PX[width] || PRESET_WIDTH_PX.comfort;
  return `${px}px`;
}

export function getEffectiveReflowWidthPx(width = "comfort", customWidthPx = null) {
  if (width === "custom") {
    return normalizeCustomWidthPx(customWidthPx) ?? PRESET_WIDTH_PX.comfort;
  }
  return PRESET_WIDTH_PX[width] || PRESET_WIDTH_PX.comfort;
}

export const DEFAULT_MARKDOWN_PREFS = {
  layout: "scroll", // "scroll" | "paged" | "spread"
  font: "sans", // "serif" | "sans" | "dyslexic" | "mono"
  fontSize: 16, // 14..28
  lineHeight: 1.65, // 1.3..2.2
  width: "comfort", // "narrow" | "comfort" | "wide" | "full" | "custom"
  customWidthPx: null, // null | 480..1400
  align: "left", // "left" | "justify"
  paragraphSpacing: "normal", // "compact" | "normal" | "airy"
  firstLineIndent: false,
  dialogueStyle: false,
  hyphenate: false,
  preserveStyles: true,
  dimImagesDark: true,
  invertImagesDark: false,
  readingRuler: false,
  tapMode: "standard", // "standard" | "lefthanded" | "off"
  showProperties: true,
  foldHeadings: true,
};

export function isTextReflowKind(kind) {
  return kind === "md" || kind === "txt";
}

export function getActiveReflowPrefs(doc = S.doc) {
  return isTextReflowKind(doc?.kind) ? S.markdownPrefs : S.ebookPrefs;
}

export function getPaperEngineKey(doc = S.doc) {
  if (!doc) return null;
  if (!doc.isReflow) return "pdf";
  return isTextReflowKind(doc.kind) ? "text" : "epub";
}

const VALID_ENGINE_KEYS = ["pdf", "epub", "text"];

export function loadEnginePapers() {
  try {
    const raw = localStorage.getItem("releaf-engine-papers");
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const out = {};
    for (const k of VALID_ENGINE_KEYS) {
      if (VALID_PAPERS.includes(parsed?.[k])) out[k] = parsed[k];
    }
    return out;
  } catch {
    return {};
  }
}

export function saveEnginePapers(map) {
  try {
    localStorage.setItem("releaf-engine-papers", JSON.stringify(map || {}));
  } catch {
    // ignore storage errors
  }
}

export function resolvePaperForDoc(doc = S.doc) {
  const engineKey = getPaperEngineKey(doc);
  if (engineKey && VALID_PAPERS.includes(S.enginePapers?.[engineKey])) {
    return S.enginePapers[engineKey];
  }
  return VALID_PAPERS.includes(S.defaultPaper) ? S.defaultPaper : "original";
}

export function isEbookPaged(prefs = getActiveReflowPrefs()) {
  return prefs?.layout === "paged" || prefs?.layout === "spread";
}

export function loadMarkdownPrefs() {
  try {
    const raw = localStorage.getItem("releaf-markdown-prefs");
    if (!raw) return { ...DEFAULT_MARKDOWN_PREFS };
    const parsed = JSON.parse(raw);
    return {
      layout: EBOOK_LAYOUTS.includes(parsed?.layout) ? parsed.layout : DEFAULT_MARKDOWN_PREFS.layout,
      font: EBOOK_FONTS.includes(parsed?.font) ? parsed.font : DEFAULT_MARKDOWN_PREFS.font,
      fontSize: typeof parsed?.fontSize === "number"
        ? Math.min(28, Math.max(14, Math.round(parsed.fontSize)))
        : DEFAULT_MARKDOWN_PREFS.fontSize,
      lineHeight: typeof parsed?.lineHeight === "number"
        ? Math.min(2.2, Math.max(1.3, Number(parsed.lineHeight.toFixed(2))))
        : DEFAULT_MARKDOWN_PREFS.lineHeight,
      width: EBOOK_WIDTHS.includes(parsed?.width) ? parsed.width : DEFAULT_MARKDOWN_PREFS.width,
      customWidthPx: normalizeCustomWidthPx(parsed?.customWidthPx),
      align: EBOOK_ALIGNS.includes(parsed?.align) ? parsed.align : DEFAULT_MARKDOWN_PREFS.align,
      paragraphSpacing: EBOOK_PARAGRAPH_SPACING.includes(parsed?.paragraphSpacing)
        ? parsed.paragraphSpacing
        : DEFAULT_MARKDOWN_PREFS.paragraphSpacing,
      firstLineIndent: false,
      dialogueStyle: false,
      hyphenate: typeof parsed?.hyphenate === "boolean"
        ? parsed.hyphenate
        : DEFAULT_MARKDOWN_PREFS.hyphenate,
      preserveStyles: true,
      dimImagesDark: typeof parsed?.dimImagesDark === "boolean"
        ? parsed.dimImagesDark
        : DEFAULT_MARKDOWN_PREFS.dimImagesDark,
      invertImagesDark: typeof parsed?.invertImagesDark === "boolean"
        ? parsed.invertImagesDark
        : DEFAULT_MARKDOWN_PREFS.invertImagesDark,
      readingRuler: typeof parsed?.readingRuler === "boolean"
        ? parsed.readingRuler
        : DEFAULT_MARKDOWN_PREFS.readingRuler,
      tapMode: EBOOK_TAP_MODES.includes(parsed?.tapMode)
        ? parsed.tapMode
        : DEFAULT_MARKDOWN_PREFS.tapMode,
      showProperties: typeof parsed?.showProperties === "boolean"
        ? parsed.showProperties
        : DEFAULT_MARKDOWN_PREFS.showProperties,
      foldHeadings: typeof parsed?.foldHeadings === "boolean"
        ? parsed.foldHeadings
        : DEFAULT_MARKDOWN_PREFS.foldHeadings,
    };
  } catch {
    return { ...DEFAULT_MARKDOWN_PREFS };
  }
}

export function saveMarkdownPrefs(prefs) {
  try {
    localStorage.setItem("releaf-markdown-prefs", JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export const DEFAULT_EDITOR_PREFS = {
  lineNumbers: true,
  wordWrap: true,
  syntaxHighlight: true,
  showToolbar: false,
  syncScroll: true,
  preferredMdMode: "live", // "live" | "code" | "split"
};

const VALID_EDITOR_MD_MODES = ["live", "code", "split"];

export function loadEditorPrefs() {
  try {
    const raw = localStorage.getItem("releaf-editor-prefs");
    if (!raw) return { ...DEFAULT_EDITOR_PREFS };
    const parsed = JSON.parse(raw);
    return {
      lineNumbers:
        typeof parsed?.lineNumbers === "boolean"
          ? parsed.lineNumbers
          : DEFAULT_EDITOR_PREFS.lineNumbers,
      wordWrap:
        typeof parsed?.wordWrap === "boolean"
          ? parsed.wordWrap
          : DEFAULT_EDITOR_PREFS.wordWrap,
      syntaxHighlight:
        typeof parsed?.syntaxHighlight === "boolean"
          ? parsed.syntaxHighlight
          : DEFAULT_EDITOR_PREFS.syntaxHighlight,
      showToolbar:
        typeof parsed?.showToolbar === "boolean"
          ? parsed.showToolbar
          : DEFAULT_EDITOR_PREFS.showToolbar,
      syncScroll:
        typeof parsed?.syncScroll === "boolean"
          ? parsed.syncScroll
          : DEFAULT_EDITOR_PREFS.syncScroll,
      preferredMdMode: VALID_EDITOR_MD_MODES.includes(parsed?.preferredMdMode)
        ? parsed.preferredMdMode
        : DEFAULT_EDITOR_PREFS.preferredMdMode,
    };
  } catch {
    return { ...DEFAULT_EDITOR_PREFS };
  }
}

export function saveEditorPrefs(prefs) {
  try {
    localStorage.setItem("releaf-editor-prefs", JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function loadEbookPrefs() {
  try {
    const raw = localStorage.getItem("releaf-ebook-prefs");
    if (!raw) return { ...DEFAULT_EBOOK_PREFS };
    const parsed = JSON.parse(raw);
    return {
      layout: EBOOK_LAYOUTS.includes(parsed?.layout) ? parsed.layout : DEFAULT_EBOOK_PREFS.layout,
      font: EBOOK_FONTS.includes(parsed?.font) ? parsed.font : DEFAULT_EBOOK_PREFS.font,
      fontSize: typeof parsed?.fontSize === "number"
        ? Math.min(28, Math.max(14, Math.round(parsed.fontSize)))
        : DEFAULT_EBOOK_PREFS.fontSize,
      lineHeight: typeof parsed?.lineHeight === "number"
        ? Math.min(2.2, Math.max(1.3, Number(parsed.lineHeight.toFixed(2))))
        : DEFAULT_EBOOK_PREFS.lineHeight,
      width: EBOOK_WIDTHS.includes(parsed?.width) ? parsed.width : DEFAULT_EBOOK_PREFS.width,
      customWidthPx: normalizeCustomWidthPx(parsed?.customWidthPx),
      align: EBOOK_ALIGNS.includes(parsed?.align) ? parsed.align : DEFAULT_EBOOK_PREFS.align,
      paragraphSpacing: EBOOK_PARAGRAPH_SPACING.includes(parsed?.paragraphSpacing)
        ? parsed.paragraphSpacing
        : DEFAULT_EBOOK_PREFS.paragraphSpacing,
      firstLineIndent: typeof parsed?.firstLineIndent === "boolean"
        ? parsed.firstLineIndent
        : DEFAULT_EBOOK_PREFS.firstLineIndent,
      dialogueStyle: typeof parsed?.dialogueStyle === "boolean"
        ? parsed.dialogueStyle
        : DEFAULT_EBOOK_PREFS.dialogueStyle,
      hyphenate: typeof parsed?.hyphenate === "boolean"
        ? parsed.hyphenate
        : DEFAULT_EBOOK_PREFS.hyphenate,
      preserveStyles: typeof parsed?.preserveStyles === "boolean"
        ? parsed.preserveStyles
        : DEFAULT_EBOOK_PREFS.preserveStyles,
      dimImagesDark: typeof parsed?.dimImagesDark === "boolean"
        ? parsed.dimImagesDark
        : DEFAULT_EBOOK_PREFS.dimImagesDark,
      invertImagesDark: typeof parsed?.invertImagesDark === "boolean"
        ? parsed.invertImagesDark
        : DEFAULT_EBOOK_PREFS.invertImagesDark,
      readingRuler: typeof parsed?.readingRuler === "boolean"
        ? parsed.readingRuler
        : DEFAULT_EBOOK_PREFS.readingRuler,
      tapMode: EBOOK_TAP_MODES.includes(parsed?.tapMode)
        ? parsed.tapMode
        : DEFAULT_EBOOK_PREFS.tapMode,
    };
  } catch {
    return { ...DEFAULT_EBOOK_PREFS };
  }
}

export function saveEbookPrefs(prefs) {
  try {
    localStorage.setItem("releaf-ebook-prefs", JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export const DEFAULT_LIBRARY_PREFS = {
  autoSave: true,
  cacheMaxMb: 500, // 250 | 500 | 1024 | 2048
  recentCollapsed: false,
  // Aba ativa na Home ("shelf" | "recents"; extensível para futura aba "discover").
  activeTab: "shelf",
  // Recentes separados da Estante: novos arquivos abertos entram primeiro em Recentes.
  // Desligar oculta a aba de Recentes e volta ao comportamento clássico.
  showRecents: true,
  sortBy: "recent", // "recent" | "title" | "progress"
  viewMode: "covers", // "covers" | "compact" | "list"
};

const LIB_CACHE_LIMITS = [250, 500, 1024, 2048];
const LIB_SORT_MODES = ["recent", "title", "progress"];
export const LIB_TABS = ["shelf", "recents"];
export const LIB_VIEW_MODES = ["covers", "compact", "list"];

export function loadLibraryPrefs() {
  try {
    const raw = localStorage.getItem("releaf-library-prefs");
    if (!raw) return { ...DEFAULT_LIBRARY_PREFS };
    const parsed = JSON.parse(raw);
    const activeTab = LIB_TABS.includes(parsed?.activeTab)
      ? parsed.activeTab
      : parsed?.recentsOpen === true
        ? "recents"
        : DEFAULT_LIBRARY_PREFS.activeTab;
    return {
      autoSave:
        typeof parsed?.autoSave === "boolean"
          ? parsed.autoSave
          : DEFAULT_LIBRARY_PREFS.autoSave,
      cacheMaxMb: LIB_CACHE_LIMITS.includes(Number(parsed?.cacheMaxMb))
        ? Number(parsed.cacheMaxMb)
        : DEFAULT_LIBRARY_PREFS.cacheMaxMb,
      recentCollapsed:
        typeof parsed?.recentCollapsed === "boolean"
          ? parsed.recentCollapsed
          : DEFAULT_LIBRARY_PREFS.recentCollapsed,
      activeTab,
      showRecents:
        typeof parsed?.showRecents === "boolean"
          ? parsed.showRecents
          : DEFAULT_LIBRARY_PREFS.showRecents,
      sortBy: LIB_SORT_MODES.includes(parsed?.sortBy)
        ? parsed.sortBy
        : DEFAULT_LIBRARY_PREFS.sortBy,
      viewMode: LIB_VIEW_MODES.includes(parsed?.viewMode)
        ? parsed.viewMode
        : DEFAULT_LIBRARY_PREFS.viewMode,
    };
  } catch {
    return { ...DEFAULT_LIBRARY_PREFS };
  }
}

export function saveLibraryPrefs(prefs) {
  try {
    localStorage.setItem("releaf-library-prefs", JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function normalizeHex(hex, fallback = "#eab308") {
  return /^#[0-9a-f]{6}$/i.test(hex || "") ? hex.toLowerCase() : fallback;
}

export function normalizeAnnotColorName(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 24);
}

export function loadAnnotPrefs() {
  try {
    const raw =
      localStorage.getItem("releaf-annot-prefs") ?? localStorage.getItem("folio-annot-prefs");
    if (!raw) {
      return {
        ...DEFAULT_ANNOT_PREFS,
        colors: [...DEFAULT_ANNOT_PREFS.colors],
        colorNames: [...DEFAULT_ANNOT_PREFS.colorNames],
      };
    }
    const parsed = JSON.parse(raw);
    const prevVersion = Number(parsed?.prefsVersion || 0);
    const isV2OrNewer = prevVersion >= 2;
    const isV3 = prevVersion >= 3;
    const colors = DEFAULT_ANNOT_PREFS.colors.map((def, idx) => {
      const hex = normalizeHex(parsed?.colors?.[idx], def);
      // Migrate untouched legacy sepia default (#b47b44) to new violet default (#9b6df0) on v2 -> v3
      if (!isV3 && idx === 4 && hex === "#b47b44") return def;
      return hex;
    });
    const colorNames = DEFAULT_ANNOT_PREFS.colorNames.map((_, idx) =>
      normalizeAnnotColorName(parsed?.colorNames?.[idx])
    );
    const parsedCount = Math.round(Number(parsed?.colorCount));
    const colorCount = Number.isFinite(parsedCount)
      ? Math.max(ANNOT_MIN_COLORS, Math.min(ANNOT_MAX_COLORS, parsedCount))
      : DEFAULT_ANNOT_PREFS.colorCount;
    const prefs = {
      prefsVersion: 3,
      colors,
      colorNames,
      colorCount,
      alpha: Math.max(0.15, Math.min(0.65, Number(parsed?.alpha) || DEFAULT_ANNOT_PREFS.alpha)),
      inkWidth: Math.max(
        0.002,
        Math.min(0.008, Number(parsed?.inkWidth) || DEFAULT_ANNOT_PREFS.inkWidth)
      ),
      selectionPopover:
        typeof parsed?.selectionPopover === "boolean"
          ? parsed.selectionPopover
          : DEFAULT_ANNOT_PREFS.selectionPopover,
      inkSmooth:
        typeof parsed?.inkSmooth === "boolean" ? parsed.inkSmooth : DEFAULT_ANNOT_PREFS.inkSmooth,
      smoothLevel: [1, 2, 3].includes(Number(parsed?.smoothLevel))
        ? Number(parsed.smoothLevel)
        : DEFAULT_ANNOT_PREFS.smoothLevel,
      recognizeShapes: isV2OrNewer && typeof parsed?.recognizeShapes === "boolean" ? parsed.recognizeShapes : false,
      readNavOverlay: ["auto", "always", "hidden"].includes(parsed?.readNavOverlay)
        ? parsed.readNavOverlay
        : DEFAULT_ANNOT_PREFS.readNavOverlay,
      seamlessPages:
        typeof parsed?.seamlessPages === "boolean"
          ? parsed.seamlessPages
          : DEFAULT_ANNOT_PREFS.seamlessPages,
      trimVerticalPct:
        typeof parsed?.trimVerticalPct === "number" && !Number.isNaN(parsed.trimVerticalPct)
          ? Math.max(0, Math.min(20, Math.round(parsed.trimVerticalPct)))
          : DEFAULT_ANNOT_PREFS.trimVerticalPct,
      holdToSnap:
        typeof parsed?.holdToSnap === "boolean"
          ? parsed.holdToSnap
          : DEFAULT_ANNOT_PREFS.holdToSnap,
      showCommentBalloons:
        typeof parsed?.showCommentBalloons === "boolean"
          ? parsed.showCommentBalloons
          : DEFAULT_ANNOT_PREFS.showCommentBalloons,
      cleanPdfCopy:
        typeof parsed?.cleanPdfCopy === "boolean"
          ? parsed.cleanPdfCopy
          : DEFAULT_ANNOT_PREFS.cleanPdfCopy,
    };
    if (!isV3 || !localStorage.getItem("releaf-annot-prefs")) {
      saveAnnotPrefs(prefs);
    }
    return prefs;
  } catch {
    return {
      ...DEFAULT_ANNOT_PREFS,
      colors: [...DEFAULT_ANNOT_PREFS.colors],
      colorNames: [...DEFAULT_ANNOT_PREFS.colorNames],
    };
  }
}

export function saveAnnotPrefs(prefs) {
  try {
    if (prefs && typeof prefs === "object") {
      prefs.updatedAt = Date.now();
    }
    localStorage.setItem("releaf-annot-prefs", JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export function resetAnnotPrefs() {
  const fresh = {
    ...DEFAULT_ANNOT_PREFS,
    colors: [...DEFAULT_ANNOT_PREFS.colors],
    colorNames: [...DEFAULT_ANNOT_PREFS.colorNames],
  };
  S.annotPrefs = fresh;
  saveAnnotPrefs(fresh);
  return fresh;
}

export function hexToRgbTuple(hex) {
  const clean = normalizeHex(hex).slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function hexToRgb01(hex) {
  const [r, g, b] = hexToRgbTuple(hex);
  return [r / 255, g / 255, b / 255];
}

export function hexToRgba(hex, alpha = 0.36) {
  const [r, g, b] = hexToRgbTuple(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getSlotColor(slotKey) {
  const idx = ANNOT_SLOT_KEYS.indexOf(slotKey);
  if (idx >= 0) {
    return S.annotPrefs.colors[idx] || DEFAULT_ANNOT_PREFS.colors[idx];
  }
  return S.annotPrefs.colors[0] || DEFAULT_ANNOT_PREFS.colors[0];
}

export function getActiveAnnotSlotKeys() {
  const count = Math.max(
    ANNOT_MIN_COLORS,
    Math.min(ANNOT_MAX_COLORS, Number(S.annotPrefs?.colorCount) || ANNOT_MIN_COLORS)
  );
  return ANNOT_SLOT_KEYS.slice(0, count);
}

export function getSlotColorLabel(slotKey, colorNames = S.annotPrefs?.colorNames) {
  const idx = ANNOT_SLOT_KEYS.indexOf(slotKey);
  if (idx < 0) return "";
  const custom = normalizeAnnotColorName(Array.isArray(colorNames) ? colorNames[idx] : "");
  return custom || DEFAULT_ANNOT_COLOR_NAMES[idx];
}

export function resolveAnnotStyle(item) {
  const hex = normalizeHex(item?.hex, getSlotColor(item?.color));
  const alpha =
    typeof item?.alpha === "number" && !Number.isNaN(item.alpha)
      ? Math.max(0.15, Math.min(0.65, item.alpha))
      : S.annotPrefs.alpha;
  return {
    hex,
    alpha,
    fill: hexToRgba(hex, alpha),
    stroke: hex,
    pdfRgb: hexToRgb01(hex),
  };
}

export const S = {
  doc: null,
  mode: "read", // "read" | "extract" | "ranges" | "chapters" | "join"
  homeTask: "read", // "read" | "extract" | "ranges" | "join"
  theme: readPref("releaf-theme", VALID_THEMES, "auto", "folio-theme"),
  accent: readPref("releaf-accent", VALID_ACCENTS, "green"),
  defaultPaper: readPref("releaf-paper", VALID_PAPERS, "original", "folio-paper"),
  enginePapers: loadEnginePapers(),
  paper: readPref("releaf-paper", VALID_PAPERS, "original", "folio-paper"),
  paperInk: readIntPref("releaf-paper-ink", PAPER_INK_MIN, PAPER_INK_MAX, PAPER_INK_DEFAULT),
  readLayout: "continuous", // "continuous" | "single" | "spread"
  readFit: "width", // "width" | "page" | "custom"
  readZoom: 1.0,
  readPage: 1,
  pdfRotation: 0, // 0 | 90 | 180 | 270
  chapterIndex: 0,
  ebookRotation: 0, // 0 | 90 | 180 | 270
  ebookPrefs: loadEbookPrefs(),
  markdownPrefs: loadMarkdownPrefs(),
  editorPrefs: loadEditorPrefs(),
  editorMode: "read", // "read" | "live" | "code" | "split"
  libraryPrefs: loadLibraryPrefs(),
  libraryItems: [],

  sidebarTab: "outline", // "outline" | "pages"
  readInspectorTab: "settings", // "settings" | "annotations"

  annotBarOpen: false,
  annotTool: "select", // "select" | "pan" | "highlight" | "ink" | "shape" | "note"
  shapeKind: "rect", // "rect" | "ellipse" | "line" | "arrow"
  annotColor: "yellow", // "yellow" | "green" | "blue" | "rose" | "sepia"
  annotFilter: "all", // "all" | "highlight" | "note" | "ink" | "shape" | "glyph" | "page"
  annotColorFilter: "all", // "all" | "yellow" | "green" | "blue" | "rose" | "sepia"
  annotQuery: "",
  docNote: "",
  docNoteUpdatedAt: 0,
  annotPrefs: loadAnnotPrefs(),
  annotations: [],
  bookmarks: [],

  orgView: readPref("releaf-org-view", VALID_VIEWS, "grid", "folio-org-view"),
  thumbWidth: 156,
  cuts: new Set(),
  names: new Map(),
  pages: new Set(),
  pageOrder: [],
  pageRotations: new Map(),
  join: [],

  showingHome: true,
  showingResults: false,
  sidebarOpen: false,
  inspectorOpen: false,
  topbarPinned: readPref("releaf-topbar-pinned", ["true", "false"], "false") === "true",
  topbarTools: loadTopbarTools(),
  lookupPrefs: loadLookupPrefs(),
  outputNameTouched: false,
  isRunning: false,
};

export function selectedPages() {
  if (Array.isArray(S.pageOrder) && S.pageOrder.length > 0) {
    return S.pageOrder.filter((p) => S.pages.has(p));
  }
  return [...S.pages].sort((a, b) => a - b);
}

export function selRange() {
  const pages = selectedPages();
  if (!pages.length) return null;
  for (let i = 1; i < pages.length; i++) {
    if (pages[i] !== pages[i - 1] + 1) return null;
  }
  return { start: pages[0], end: pages.at(-1) };
}

export function segments() {
  if (!S.doc) return [];
  const total = S.doc.pageCount;
  const starts = [1, ...[...S.cuts].filter((p) => p > 1 && p <= total)].sort((a, b) => a - b);
  return starts.map((start, i) => ({
    start,
    end: i + 1 < starts.length ? starts[i + 1] - 1 : total,
    name: S.names.get(start) || "",
  }));
}

export function applyTheme(theme) {
  const valid = VALID_THEMES.includes(theme) ? theme : "auto";
  S.theme = valid;
  document.documentElement.dataset.theme = valid;
  savePref("releaf-theme", valid);
}

export function applyAccent(accent) {
  const valid = VALID_ACCENTS.includes(accent) ? accent : "green";
  S.accent = valid;
  document.documentElement.dataset.accent = valid;
  savePref("releaf-accent", valid);
}

export function applyPaper(paper, { doc = null, persistGlobal = true, clearEngineOverrides = false } = {}) {
  const valid = VALID_PAPERS.includes(paper) ? paper : "original";
  const engineKey = doc ? getPaperEngineKey(doc) : null;
  if (engineKey) {
    if (!S.enginePapers || typeof S.enginePapers !== "object") S.enginePapers = {};
    S.enginePapers[engineKey] = valid;
    saveEnginePapers(S.enginePapers);
    S.paper = valid;
    return valid;
  }
  if (clearEngineOverrides) {
    S.enginePapers = {};
    saveEnginePapers(S.enginePapers);
  }
  S.defaultPaper = valid;
  S.paper = valid;
  if (persistGlobal) savePref("releaf-paper", valid);
  return valid;
}

export function applyPaperInk(value) {
  const n = Math.round(Number(value));
  const clamped = Number.isFinite(n)
    ? Math.min(PAPER_INK_MAX, Math.max(PAPER_INK_MIN, n))
    : PAPER_INK_DEFAULT;
  S.paperInk = clamped;
  document.documentElement.style.setProperty("--paper-ink-pct", `${clamped}%`);
  document.documentElement.style.setProperty("--paper-ink-level", (clamped / 100).toFixed(2));
  savePref("releaf-paper-ink", String(clamped));
  return clamped;
}

export function applyOrgView(view) {
  const valid = VALID_VIEWS.includes(view) ? view : "grid";
  S.orgView = valid;
  savePref("releaf-org-view", valid);
}
