/** Shared application state and preference persistence. */

const VALID_THEMES = ["auto", "dark", "light", "sepia"];
const VALID_PAPERS = ["original", "sepia", "night"];
const VALID_VIEWS = ["grid", "strip"];

function readPref(key, allowed, fallback, legacyKey = null) {
  try {
    const val = localStorage.getItem(key) ?? (legacyKey ? localStorage.getItem(legacyKey) : null);
    return allowed.includes(val) ? val : fallback;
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

export const ANNOT_SLOT_KEYS = ["yellow", "green", "blue", "rose", "sepia"];

export const ANNOT_COLORS = {
  yellow: {
    label: "Amarelo",
    hex: "#eab308",
    fill: "rgba(250, 204, 21, 0.38)",
    stroke: "#ca8a04",
    pdfRgb: [0.95, 0.78, 0.12],
  },
  green: {
    label: "Verde",
    hex: "#22c55e",
    fill: "rgba(74, 222, 128, 0.34)",
    stroke: "#16a34a",
    pdfRgb: [0.18, 0.76, 0.38],
  },
  blue: {
    label: "Azul",
    hex: "#3b82f6",
    fill: "rgba(96, 165, 250, 0.34)",
    stroke: "#2563eb",
    pdfRgb: [0.24, 0.52, 0.94],
  },
  rose: {
    label: "Rosa",
    hex: "#f43f5e",
    fill: "rgba(251, 113, 133, 0.34)",
    stroke: "#e11d48",
    pdfRgb: [0.92, 0.28, 0.4],
  },
  sepia: {
    label: "Sépia",
    hex: "#b47b44",
    fill: "rgba(180, 123, 68, 0.34)",
    stroke: "#8c5a32",
    pdfRgb: [0.7, 0.48, 0.26],
  },
};

export const DEFAULT_ANNOT_PREFS = {
  prefsVersion: 2,
  colors: ["#eab308", "#22c55e", "#3b82f6", "#f43f5e", "#b47b44"],
  alpha: 0.36,
  inkWidth: 0.004,
  selectionPopover: true,
  inkSmooth: true,
  smoothLevel: 2, // 1 | 2 | 3
  recognizeShapes: false,
  recognizeDigits: false,
  recognizeLetters: false,
  readNavOverlay: "auto", // "auto" | "always" | "hidden"
  mobileAutoFocus: true,
  seamlessPages: false,
  trimVerticalPct: 8,
  holdToSnap: true,
};

export const DEFAULT_EBOOK_PREFS = {
  layout: "scroll", // "scroll" | "paged"
  font: "serif", // "serif" | "sans" | "dyslexic" | "mono"
  fontSize: 18, // 14..28
  lineHeight: 1.7, // 1.3..2.2
  width: "comfort", // "narrow" | "comfort" | "wide"
  align: "left", // "left" | "justify"
  virtualBreaks: true,
  virtualBreakHeight: 900, // 550..1400
};

const EBOOK_FONTS = ["serif", "sans", "dyslexic", "mono"];
const EBOOK_WIDTHS = ["narrow", "comfort", "wide"];
const EBOOK_LAYOUTS = ["scroll", "paged"];
const EBOOK_ALIGNS = ["left", "justify"];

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
      align: EBOOK_ALIGNS.includes(parsed?.align) ? parsed.align : DEFAULT_EBOOK_PREFS.align,
      virtualBreaks: typeof parsed?.virtualBreaks === "boolean"
        ? parsed.virtualBreaks
        : DEFAULT_EBOOK_PREFS.virtualBreaks,
      virtualBreakHeight: typeof parsed?.virtualBreakHeight === "number"
        ? Math.min(1400, Math.max(550, Math.round(parsed.virtualBreakHeight / 50) * 50))
        : DEFAULT_EBOOK_PREFS.virtualBreakHeight,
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
  pdfMaxMb: 10, // 0 | 5 | 10 | 25 | 50 | 100
  recentCollapsed: false,
};

const LIB_PDF_LIMITS = [0, 5, 10, 25, 50, 100];

export function loadLibraryPrefs() {
  try {
    const raw = localStorage.getItem("releaf-library-prefs");
    if (!raw) return { ...DEFAULT_LIBRARY_PREFS };
    const parsed = JSON.parse(raw);
    return {
      autoSave:
        typeof parsed?.autoSave === "boolean"
          ? parsed.autoSave
          : DEFAULT_LIBRARY_PREFS.autoSave,
      pdfMaxMb: LIB_PDF_LIMITS.includes(Number(parsed?.pdfMaxMb))
        ? Number(parsed.pdfMaxMb)
        : DEFAULT_LIBRARY_PREFS.pdfMaxMb,
      recentCollapsed:
        typeof parsed?.recentCollapsed === "boolean"
          ? parsed.recentCollapsed
          : DEFAULT_LIBRARY_PREFS.recentCollapsed,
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

export function loadAnnotPrefs() {
  try {
    const raw =
      localStorage.getItem("releaf-annot-prefs") ?? localStorage.getItem("folio-annot-prefs");
    if (!raw) return { ...DEFAULT_ANNOT_PREFS, colors: [...DEFAULT_ANNOT_PREFS.colors] };
    const parsed = JSON.parse(raw);
    const colors = DEFAULT_ANNOT_PREFS.colors.map((def, idx) =>
      normalizeHex(parsed?.colors?.[idx], def)
    );
    const isV2 = parsed?.prefsVersion === 2;
    const prefs = {
      prefsVersion: 2,
      colors,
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
      recognizeShapes: isV2 && typeof parsed?.recognizeShapes === "boolean" ? parsed.recognizeShapes : false,
      recognizeDigits: isV2 && typeof parsed?.recognizeDigits === "boolean" ? parsed.recognizeDigits : false,
      recognizeLetters: isV2 && typeof parsed?.recognizeLetters === "boolean" ? parsed.recognizeLetters : false,
      readNavOverlay: ["auto", "always", "hidden"].includes(parsed?.readNavOverlay)
        ? parsed.readNavOverlay
        : DEFAULT_ANNOT_PREFS.readNavOverlay,
      mobileAutoFocus:
        typeof parsed?.mobileAutoFocus === "boolean"
          ? parsed.mobileAutoFocus
          : DEFAULT_ANNOT_PREFS.mobileAutoFocus,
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
    };
    if (!isV2 || !localStorage.getItem("releaf-annot-prefs")) {
      saveAnnotPrefs(prefs);
    }
    return prefs;
  } catch {
    return { ...DEFAULT_ANNOT_PREFS, colors: [...DEFAULT_ANNOT_PREFS.colors] };
  }
}

export function saveAnnotPrefs(prefs) {
  try {
    localStorage.setItem("releaf-annot-prefs", JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export function resetAnnotPrefs() {
  const fresh = { ...DEFAULT_ANNOT_PREFS, colors: [...DEFAULT_ANNOT_PREFS.colors] };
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
  theme: readPref("releaf-theme", VALID_THEMES, "auto", "folio-theme"),
  paper: readPref("releaf-paper", VALID_PAPERS, "original", "folio-paper"),
  readLayout: "continuous", // "continuous" | "single" | "spread"
  readFit: "width", // "width" | "page" | "custom"
  readZoom: 1.0,
  readPage: 1,
  chapterIndex: 0,
  ebookPrefs: loadEbookPrefs(),
  libraryPrefs: loadLibraryPrefs(),
  libraryItems: [],

  sidebarTab: "outline", // "outline" | "pages"
  readInspectorTab: "settings", // "settings" | "annotations"

  annotBarOpen: false,
  annotTool: "select", // "select" | "pan" | "highlight" | "ink" | "shape" | "note"
  shapeKind: "rect", // "rect" | "ellipse" | "line" | "arrow"
  annotColor: "yellow", // "yellow" | "green" | "blue" | "rose" | "sepia"
  annotFilter: "all", // "all" | "highlight" | "note" | "ink" | "shape" | "glyph" | "page"
  annotPrefs: loadAnnotPrefs(),
  annotations: [],
  bookmarks: [],

  orgView: readPref("releaf-org-view", VALID_VIEWS, "grid", "folio-org-view"),
  thumbWidth: 156,
  cuts: new Set(),
  names: new Map(),
  pages: new Set(),
  join: [],

  showingHome: true,
  showingResults: false,
  sidebarOpen: isDesktopWide(),
  inspectorOpen: false,
  focusMode: false,
  outputNameTouched: false,
  isRunning: false,
};

export function docStorageKey(doc) {
  if (!doc) return null;
  return `releaf-annots::${doc.name}::${doc.size}::${doc.pageCount}`;
}

export function loadAnnotations(doc) {
  const key = docStorageKey(doc);
  if (!key) return [];
  const legacyKey = `folio-annots::${doc.name}::${doc.size}::${doc.pageCount}`;
  try {
    const raw = localStorage.getItem(key) ?? localStorage.getItem(legacyKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAnnotations(doc, list) {
  const key = docStorageKey(doc);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export function selectedPages() {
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

export function applyPaper(paper) {
  const valid = VALID_PAPERS.includes(paper) ? paper : "original";
  S.paper = valid;
  savePref("releaf-paper", valid);
}

export function applyOrgView(view) {
  const valid = VALID_VIEWS.includes(view) ? view : "grid";
  S.orgView = valid;
  savePref("releaf-org-view", valid);
}
