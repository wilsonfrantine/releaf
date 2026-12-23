/** Main orchestrator for Releaf PDF Suite. */

import { EbookDocumentAdapter } from "./adapters/ebook-adapter.js";
import { MarkdownDocumentAdapter } from "./adapters/markdown-adapter.js";
import { PdfDocumentAdapter, PdfPasswordCancelledError } from "./adapters/pdf-adapter.js";
import { AnnotationsController } from "./annotations.js";
import { BookmarksController } from "./bookmarks.js";
import { createBootSplash, decideSplashMode, startWindowPresence } from "./boot-splash.js";
import { initCloudUI } from "./cloud-ui.js";
import { CommandPalette } from "./command-palette.js";
import {
  exportAnnotatedPdf,
  exportAnnotationsMarkdown,
  formatExtractedPdfText,
  parsePageRangeSpec,
} from "./exporters.js";
import { isEditableDoc } from "./editor-reanchor.js";
import { JoinerController } from "./joiner.js";
import { LibraryController } from "./library.js";
import {
  clearNotesFolder,
  getNotesFolderStatus,
  initNotesFolderFromStorage,
  listVaultNotes,
  normalizeNoteLookupKey,
  pickNotesFolder,
  reauthorizeNotesFolder,
  resolveCurrentDocVaultPath,
  resolveVaultNoteFile,
} from "./markdown-vault.js";
import { OrganizerController } from "./organizer.js";
import { precacheHeavyEditorAssets, saveOutputFile } from "./pdfium-editor.js";
import { createPwaLifecycle, isPdfFile } from "./pwa-lifecycle.js";
import { ReadContextMenuController } from "./read-context-menu.js";
import { createSidebarNav } from "./sidebar-nav.js";
import { ReaderController } from "./reader.js";
import {
  ReflowReaderController,
  computeReflowScrollTarget,
  extractReflowScrubberSnippet,
  formatReadingDuration,
  mapRotatedAxis,
} from "./reflow-reader.js";
import { TtsReaderController } from "./tts-reader.js";
import { TextEditorController } from "./text-editor.js";
import { SearchController } from "./search.js";
import { SelectionLookupController, isEditableContextTarget } from "./selection-lookup.js";
import {
  extractDroppedEntries,
  pickFilesWithSource,
  resolveHandleFile,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
} from "./sources.js";
import {
  APP_VERSION,
  CUSTOM_WIDTH_MAX,
  CUSTOM_WIDTH_MIN,
  DEFAULT_MARKDOWN_PREFS,
  EBOOK_PRESETS,
  LOOKUP_LANGUAGES,
  S,
  applyPaper,
  applyPaperInk,
  applyTheme,
  applyAccent,
  getActiveReflowPrefs,
  getDeviceMemoryProfile,
  getEffectiveReflowWidthPx,
  isDesktopWide,
  isEbookPaged,
  isMobileViewport,
  isTextReflowKind,
  matchEbookPreset,
  resetTopbarTools,
  resolvePaperForDoc,
  saveAnnotPrefs,
  saveEbookPrefs,
  saveLookupPrefs,
  saveMarkdownPrefs,
  savePref,
  saveTopbarTools,
  segments,
  selectedPages,
  toggleEnabledLookupLang,
} from "./state.js";
import {
  docKey,
  idbLoadAnnotations,
  idbLoadFileHandle,
  idbLoadLibraryFile,
  idbLoadReadingState,
  idbSaveReadingState,
} from "./storage.js";
import { initTooltips } from "./tooltip.js";
import {
  $,
  clamp,
  classifyDocumentProfile,
  debounce,
  downloadBytes,
  downloadText,
  el,
  fileStem,
  fmtSize,
  hideAppLoader,
  hideToast,
  reportFriendlyError,
  resolveDocumentProfile,
  showAppLoader,
  toast,
} from "./utils.js";
import { ensureJsZip, ensurePdfJs } from "./vendor-loader.js";

const CUTTING = (m) => m === "ranges" || m === "chapters";
const THEME_ORDER = ["auto", "dark", "light", "sepia"];
const THEME_LABELS = {
  auto: "Tema: Automático",
  dark: "Tema: Escuro",
  light: "Tema: Claro",
  sepia: "Tema: Sépia",
};
const THEME_ICONS = {
  auto: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none"/></svg>`,
  dark: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  light: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
  sepia: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v3M5.6 10.6l2.1 2.1M18.4 10.6l-2.1 2.1M3 18h18M7 18a5 5 0 0 1 10 0"/></svg>`,
};
const PAPER_ORDER = ["original", "sepia", "dark", "night"];
const PAPER_LABELS = {
  original: "Aparência da página: Original",
  sepia: "Aparência da página: Sépia",
  dark: "Aparência da página: Escuro",
  night: "Aparência da página: Noturno (AMOLED)",
};
const PAPER_PREVIEW_CAPTIONS = {
  original: "Aparência padrão da página",
  sepia: "Sépia suave para leitura prolongada",
  dark: "Escuro grafite com contraste suave",
  night: "Noturno AMOLED · pixels pretos desligados",
};
const PAPER_ICONS = {
  original: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`,
  sepia: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="12" cy="14" r="2.6" fill="currentColor" stroke="none"/></svg>`,
  dark: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="12" cy="14" r="3" opacity="0.65" fill="currentColor" stroke="none"/></svg>`,
  night: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M14.5 15.2a3.3 3.3 0 1 1-3.7-3.7 2.7 2.7 0 0 0 3.7 3.7z" fill="currentColor" stroke="none"/></svg>`,
};
const FIT_ICONS = {
  width: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/></svg>`,
  page: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14M5 21h14M12 7v10M9 10l3-3 3 3M9 14l3 3 3-3"/></svg>`,
};
const MODE_META = {
  read: {
    label: "Ler",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6s3-2 7-2 5 2 5 2v14s-1.5-1-5-1-7 2-7 2z"/><path d="M22 6s-3-2-7-2-5 2-5 2v14s1.5-1 5-1 7 2 7 2z"/></svg>`,
  },
  extract: {
    label: "Extrair",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 14l2 2 4-4"/></svg>`,
  },
  ranges: {
    label: "Dividir",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>`,
  },
  chapters: {
    label: "Dividir",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>`,
  },
  join: {
    label: "Juntar",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="8" height="16" rx="2"/><rect x="13" y="4" width="8" height="16" rx="2"/></svg>`,
  },
};

let resolveLargeWarning = null;
let pickerPurpose = "default"; // "default" | "join"
let activeResultUrls = [];
let lastHasMarginComments = false;
let topbarHidden = false;
let suppressTopbarUntil = 0;
let silentHistorySync = false;
let silentHistoryTimer = null;
let backExitHintTimer = null;
let isScrubberDragging = false;
let centerTapTimer = null;
let jumpBackHideTimer = null;
let libraryReadyPromise = Promise.resolve();
const APP_BASE_URL = new URL("../", import.meta.url);

const APP_DOC_GUIDES = [
  {
    slug: "manual",
    fileName: "Manual-do-Releaf.md",
    path: "./docs/manual.md",
    aliases: ["manual", "manual-do-releaf", "ajuda", "indice", "índice"],
  },
  {
    slug: "primeiros-passos",
    fileName: "Guia-Rapido-Releaf.md",
    path: "./docs/primeiros-passos.md",
    aliases: ["primeiros-passos", "primeiros passos", "guia-rapido", "guia rapido", "guia-rapido-releaf", "bem-vindo"],
  },
  {
    slug: "estante-e-organizacao",
    fileName: "Estante-e-Organizacao.md",
    path: "./docs/estante-e-organizacao.md",
    aliases: ["estante-e-organizacao", "estante e organizacao", "estante e organização", "estante", "recentes"],
  },
  {
    slug: "leitura-e-aparencia",
    fileName: "Leitura-e-Aparencia.md",
    path: "./docs/leitura-e-aparencia.md",
    aliases: ["leitura-e-aparencia", "leitura e aparencia", "leitura e aparência", "aparencia", "aparência"],
  },
  {
    slug: "anotacoes-e-estudo",
    fileName: "Anotacoes-e-Estudo.md",
    path: "./docs/anotacoes-e-estudo.md",
    aliases: ["anotacoes-e-estudo", "anotacoes e estudo", "anotações e estudo", "anotacoes", "anotações"],
  },
  {
    slug: "markdown-e-notas",
    fileName: "Markdown-e-Notas.md",
    path: "./docs/markdown-e-notas.md",
    aliases: ["markdown-e-notas", "markdown e notas", "markdown"],
  },
  {
    slug: "pasta-de-notas",
    fileName: "Guia-Pasta-de-Notas.md",
    path: "./docs/pasta-de-notas.md",
    aliases: ["pasta-de-notas", "guia-pasta-de-notas", "pasta de notas"],
  },
  {
    slug: "exemplo-nota-conectada",
    fileName: "Exemplo-Nota-Conectada.md",
    path: "./docs/exemplo-nota-conectada.md",
    aliases: ["exemplo-nota-conectada", "exemplo nota conectada"],
  },
  {
    slug: "ferramentas-pdf",
    fileName: "Ferramentas-PDF.md",
    path: "./docs/ferramentas-pdf.md",
    aliases: ["ferramentas-pdf", "ferramentas pdf", "utilitarios pdf", "utilitários pdf"],
  },
  {
    slug: "nuvem-e-drive",
    fileName: "Guia-Nuvem-e-Drive.md",
    path: "./docs/nuvem-e-drive.md",
    aliases: ["nuvem-e-drive", "guia-nuvem-e-drive", "nuvem e drive"],
  },
  {
    slug: "arquivos-backup-privacidade",
    fileName: "Arquivos-Backup-e-Privacidade.md",
    path: "./docs/arquivos-backup-privacidade.md",
    aliases: ["arquivos-backup-privacidade", "arquivos backup privacidade", "backup", "privacidade"],
  },
  {
    slug: "atalhos-e-duvidas",
    fileName: "Atalhos-e-Duvidas.md",
    path: "./docs/atalhos-e-duvidas.md",
    aliases: ["atalhos-e-duvidas", "atalhos e duvidas", "atalhos e dúvidas", "atalhos", "duvidas", "dúvidas", "faq"],
  },
];

const appDocTextCache = new Map();

function resolveAppDocGuide(target) {
  const key = normalizeNoteLookupKey(target);
  if (!key) return null;
  return (
    APP_DOC_GUIDES.find(
      (g) =>
        normalizeNoteLookupKey(g.slug) === key ||
        normalizeNoteLookupKey(g.fileName) === key ||
        g.aliases.some((a) => normalizeNoteLookupKey(a) === key),
    ) || null
  );
}

async function readAppDocGuideText(guide) {
  if (!guide?.path) return null;
  if (appDocTextCache.has(guide.slug)) return appDocTextCache.get(guide.slug);
  const res = await fetch(new URL(guide.path, APP_BASE_URL));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  appDocTextCache.set(guide.slug, text);
  return text;
}

async function openAppDocGuide(slugOrTarget) {
  const guide = resolveAppDocGuide(slugOrTarget) || APP_DOC_GUIDES.find((g) => g.slug === slugOrTarget);
  if (!guide) return false;
  try {
    const text = await readAppDocGuideText(guide);
    if (text == null) return false;
    library._setSettingsDrawerOpen?.(false);
    setInspectorOpen(false);
    setPillPopover(null);
    const cloudPop = $("homeCloudPopover");
    if (cloudPop && !cloudPop.hidden) {
      cloudPop.hidden = true;
      $("homeCloudBtn")?.setAttribute("aria-expanded", "false");
    }
    const file = new File([text], guide.fileName, { type: "text/markdown" });
    return await openPrimaryFile(file, { forceRead: true, skipLibrary: true });
  } catch (err) {
    toast(reportFriendlyError("open", err), 3600);
    return false;
  }
}

const sidebarNav = createSidebarNav({
  getReader: () => reader,
  getReflowReader: () => reflowReader,
  getOrganizer: () => organizer,
  getAnnotations: () => annotations,
  getLibrary: () => library,
  getBookmarks: () => bookmarks,
  onSetMode: (mode) => setMode(mode),
  onClosePillPopover: () => setPillPopover(null),
  onShowTopbar: () => setTopbarHidden(false),
});

const {
  highlightActiveOutline,
  jumpToOutlineEntry,
  setSidebarTab,
  syncSidebarTriggerStates,
  toggleSidebarTab,
  syncSidebarBookHeader,
  paintSidebarOutline,
  teardownSidebarThumbs,
  paintSidebarThumbBadges,
  highlightActiveSidebarThumb,
  setSidebarOpen,
  setInspectorOpen,
  applyPanelWidths,
  initPanelResizers,
} = sidebarNav;

let bootSplash = null;

const INSTALL_DISMISS_KEY = "releaf-install-dismissed";

function isInstallBannerDismissed() {
  try {
    return localStorage.getItem(INSTALL_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function syncInstallUI(state = pwa?.getInstallState?.()) {
  const canInstall = Boolean(state?.canInstall);
  const topWrap = $("homeInstallWrap");
  if (topWrap) {
    topWrap.hidden = !canInstall || isInstallBannerDismissed();
  }
  const settingsBtn = $("settingsInstallBtn");
  if (settingsBtn) {
    settingsBtn.hidden = !canInstall;
  }
}

const pwa = createPwaLifecycle({
  appBaseUrl: APP_BASE_URL,
  waitForLibraryReady: () => libraryReadyPromise,
  onHandleFiles: (files, source) => handleFiles(files, source),
  onImmediateLaunch: () => bootSplash?.dismissImmediate(),
  onInstallStateChange: (state) => syncInstallUI(state),
});

function cancelCenterTapToggle() {
  clearTimeout(centerTapTimer);
  centerTapTimer = null;
}

function suppressTopbarAutoHide(ms = 380) {
  suppressTopbarUntil = Math.max(suppressTopbarUntil, performance.now() + ms);
}

let isFullscreenMode = false;
let fullscreenPrevState = null;

function getNativeFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function syncFullscreenUI() {
  const btn = $("pillFullscreenBtn");
  const lbl = $("pillFullscreenLabel");
  if (btn) {
    btn.classList.toggle("is-active", isFullscreenMode);
    btn.setAttribute("aria-pressed", String(isFullscreenMode));
  }
  if (lbl) {
    lbl.textContent = isFullscreenMode ? "Sair da tela cheia" : "Tela cheia";
  }
  $("viewWorkspace")?.classList.toggle("is-fullscreen", isFullscreenMode);
}

function applyFullscreenUIState(active) {
  if (active === isFullscreenMode) {
    syncFullscreenUI();
    return;
  }
  isFullscreenMode = active;
  if (active) {
    fullscreenPrevState = {
      sidebarOpen: S.sidebarOpen,
      inspectorOpen: S.inspectorOpen,
      topbarHidden,
    };
    setPillPopover(null);
    if (S.sidebarOpen) setSidebarOpen(false);
    if (S.inspectorOpen) setInspectorOpen(false);
    setTopbarHidden(true);
  } else {
    const prev = fullscreenPrevState;
    fullscreenPrevState = null;
    if (prev) {
      if (prev.sidebarOpen && isDesktopWide()) setSidebarOpen(true);
      if (prev.inspectorOpen && isDesktopWide()) setInspectorOpen(true);
      setTopbarHidden(S.topbarPinned ? false : prev.topbarHidden);
    } else {
      setTopbarHidden(false);
    }
  }
  syncFullscreenUI();
}

async function toggleFullscreenMode(force = null) {
  const target = force === null ? !isFullscreenMode : Boolean(force);
  if (target && (!S.doc || S.showingHome)) return;
  if (target) {
    if (S.mode !== "read") setMode("read");
    applyFullscreenUIState(true);
    const root = document.documentElement;
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    if (typeof req === "function" && !getNativeFullscreenElement()) {
      try {
        await req.call(root);
      } catch {
        // Fallback to internal distraction-free state when native Fullscreen API is unavailable/denied.
      }
    }
  } else {
    if (getNativeFullscreenElement()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (typeof exit === "function") {
        try {
          await exit.call(document);
        } catch {
          // Ignore exit errors and still restore UI below.
        }
      }
    }
    applyFullscreenUIState(false);
  }
}

function setTopbarHidden(hidden) {
  const canHide =
    S.mode === "read" &&
    !textEditor.isEditing() &&
    Boolean(S.doc) &&
    (!S.topbarPinned || isFullscreenMode) &&
    !S.showingHome &&
    !S.showingResults &&
    !S.sidebarOpen &&
    !S.inspectorOpen &&
    !S.annotBarOpen &&
    !search.isOpen &&
    !isScrubberDragging &&
    ($("modeMenuPopover")?.hidden ?? true) &&
    ($("pillViewPopover")?.hidden ?? true) &&
    ($("pillMorePopover")?.hidden ?? true) &&
    ($("pillJumpPopover")?.hidden ?? true) &&
    ($("bookmarkPopover")?.hidden ?? true);
  const next = Boolean(hidden) && canHide;
  if (next === topbarHidden) return;
  topbarHidden = next;
  $("viewWorkspace")?.classList.toggle("is-topbar-hidden", topbarHidden);
}

function setTopbarPinned(pinned, { silent = false } = {}) {
  S.topbarPinned = Boolean(pinned);
  savePref("releaf-topbar-pinned", String(S.topbarPinned));
  const menuBtn = $("pillPinTopbarBtn");
  if (menuBtn) {
    menuBtn.classList.toggle("is-active", S.topbarPinned);
    menuBtn.setAttribute("aria-pressed", String(S.topbarPinned));
  }
  const topBtn = $("topbarPinBtn");
  if (topBtn) {
    topBtn.classList.toggle("is-active", S.topbarPinned);
    topBtn.setAttribute("aria-pressed", String(S.topbarPinned));
    const tip = S.topbarPinned
      ? "Barra superior fixada (clique para auto-ocultar)"
      : "Fixar barra superior (desativar auto-ocultar)";
    topBtn.dataset.tip = tip;
    topBtn.setAttribute("aria-label", tip);
    topBtn.removeAttribute("title");
  }
  const lbl = $("pillPinTopbarLabel");
  if (lbl) {
    lbl.textContent = S.topbarPinned ? "Desafixar barra superior" : "Fixar barra superior";
  }
  if (S.topbarPinned) {
    setTopbarHidden(false);
  }
  if (!silent) {
    toast(S.topbarPinned ? "Barra superior fixada." : "Barra superior com recolhimento automático.", 1800);
  }
}

const TOPBAR_TOOL_ITEMS = [
  { key: "search", btnId: "readSearchBtn", prefId: "prefTopbarSearch" },
  { key: "view", btnId: "desktopViewBtn", prefId: "prefTopbarView" },
  { key: "annotate", btnId: "readAnnotBtn", prefId: "prefTopbarAnnotate" },
  { key: "pin", btnId: "topbarPinBtn", prefId: "prefTopbarPin" },
];

function syncPillMoreRedundancy() {
  const editing = textEditor.isEditing();
  const isReflow = Boolean(S.doc?.isReflow);
  const edGroup = $("pillGroupEditor");
  if (edGroup) edGroup.hidden = !editing;

  const docGroup = $("pillGroupDoc");
  if (docGroup) docGroup.hidden = editing;
  const outputGroup = $("pillGroupOutput");
  if (outputGroup) outputGroup.hidden = editing;
  const pdfGroup = $("pillPdfModesGroup");
  if (pdfGroup) pdfGroup.hidden = editing || isReflow;
  const recentGroup = $("pillRecentDocsGroup");
  if (recentGroup && editing) recentGroup.hidden = true;
  const fsBtn = $("pillFullscreenBtn");
  if (fsBtn) fsBtn.hidden = editing;
  const pinBtn = $("pillPinTopbarBtn");
  if (pinBtn) pinBtn.hidden = editing;

  const searchBtn = $("pillSearchBtn");
  if (searchBtn) {
    searchBtn.hidden = editing || (!isMobileViewport() && S.topbarTools.search !== false);
  }
  const viewBtn = $("pillViewBtn");
  if (viewBtn) {
    viewBtn.hidden = editing || S.topbarTools.view !== false;
  }
}

function syncTopbarTools() {
  for (const { key, btnId, prefId } of TOPBAR_TOOL_ITEMS) {
    const visible = S.topbarTools[key] !== false;
    const btn = $(btnId);
    if (btn) btn.hidden = !visible;
    const input = $(prefId);
    if (input) input.checked = visible;
  }
  syncPillMoreRedundancy();
}

function hideBackExitHint() {
  clearTimeout(backExitHintTimer);
  const node = $("backExitHint");
  if (!node) return;
  node.classList.remove("is-visible");
  node.hidden = true;
}

function showBackExitHint() {
  const node = $("backExitHint");
  if (!node) return;
  clearTimeout(backExitHintTimer);
  const isTouch = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
  node.textContent = isTouch ? "Toque novamente para sair" : "Voltar novamente para sair";
  node.hidden = false;
  requestAnimationFrame(() => node.classList.add("is-visible"));
  backExitHintTimer = setTimeout(() => {
    node.classList.remove("is-visible");
    backExitHintTimer = setTimeout(() => {
      node.hidden = true;
    }, 220);
  }, 2800);
}

function enterAppHistoryEntry() {
  hideBackExitHint();
  try {
    if (history.state?.releafView !== "app") {
      history.pushState({ releafView: "app" }, "");
    }
  } catch {
    // Ignore history API restrictions.
  }
}

function leaveAppHistoryEntry() {
  try {
    if (history.state?.releafView === "app") {
      silentHistorySync = true;
      clearTimeout(silentHistoryTimer);
      silentHistoryTimer = setTimeout(() => {
        silentHistorySync = false;
      }, 350);
      history.back();
    }
  } catch {
    silentHistorySync = false;
  }
}

const saveReadingPage = debounce((doc, page) => {
  if (doc) idbSaveReadingState(doc, { page, updatedAt: Date.now() });
}, 450);

const saveEbookReadingState = debounce((doc, state) => {
  if (doc?.isReflow) {
    idbSaveReadingState(doc, { ...state, updatedAt: Date.now() });
  }
}, 450);

const reader = new ReaderController({
  onPageChange: (page, total) => syncReaderStatus(page, total),
  onPaperChange: (paper) => {
    if ($("reflowView")) $("reflowView").dataset.paper = paper;
    if ($("viewWorkspace")) $("viewWorkspace").dataset.paper = paper;
    syncPaperSelectors(paper);
    syncBrowserChromeColor();
    syncEbookPrefsUI();
  },
  onSlotMounted: (pageNo, slot) => {
    annotations.renderSlotOverlays(pageNo, slot);
    bookmarks.renderPageRibbon(pageNo, slot);
  },
  onTextLayerReady: (pageNo, tl) => search.highlightTextLayer(pageNo, tl),
  onFitChange: (fit) => setReadFitUI(fit),
  onZoomActivity: () => {
    cancelCenterTapToggle();
    suppressTopbarAutoHide(450);
  },
  onBeforeScrollJump: () => suppressTopbarAutoHide(420),
  onDoubleClickZoom: () => {
    cancelCenterTapToggle();
    annotations.hideSelectionPopover();
    requestAnimationFrame(() => annotations.hideSelectionPopover());
  },
  onJumpHistoryChange: (hist) => syncJumpBackUI(hist),
  onShowNativeNote: (info) => showNativePdfNotePopover(info),
});

function syncJumpBackUI(hist = S.doc?.isReflow ? reflowReader.jumpHistory : reader.jumpHistory) {
  const btn = $("jumpBackBtn");
  const prefix = $("jumpBackPrefix");
  const num = $("jumpBackPageNum");
  if (!btn) return;
  clearTimeout(jumpBackHideTimer);
  const target = hist?.at(-1);
  if (!target || S.mode !== "read" || S.showingHome || S.showingResults) {
    btn.hidden = true;
    return;
  }
  if (typeof target === "object" && target !== null) {
    if (prefix) prefix.textContent = "← Voltar para ";
    if (num) num.textContent = target.label || `Cap. ${(target.chapterIndex ?? 0) + 1}`;
  } else {
    if (prefix) prefix.textContent = "← Voltar pág. ";
    if (num) num.textContent = String(target);
  }
  btn.hidden = false;
  jumpBackHideTimer = setTimeout(() => {
    btn.hidden = true;
  }, 8500);
}

function closeNativePdfNotePopover() {
  const pop = $("pdfNativeNotePopover");
  if (pop) pop.hidden = true;
}

function showNativePdfNotePopover({ pageNo, author, text, anchorEl } = {}) {
  const pop = $("pdfNativeNotePopover");
  if (!pop || !text) return;
  if ($("pdfNativeNoteAuthor")) {
    $("pdfNativeNoteAuthor").textContent = author ? `${author} · Pág. ${pageNo}` : `Nota do PDF · Pág. ${pageNo}`;
  }
  if ($("pdfNativeNoteBody")) $("pdfNativeNoteBody").textContent = text;
  pop.hidden = false;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const pw = pop.offsetWidth || 280;
  const ph = pop.offsetHeight || 140;
  let left = Math.round((vw - pw) / 2);
  let top = Math.round((vh - ph) / 2);
  if (anchorEl?.getBoundingClientRect) {
    const r = anchorEl.getBoundingClientRect();
    left = clamp(Math.round(r.left), 12, Math.max(12, vw - pw - 12));
    top = clamp(Math.round(r.bottom + 8), 12, Math.max(12, vh - ph - 12));
  }
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

const textEditor = new TextEditorController({
  onDocumentSaved: async ({ newDoc, annotations: nextAnnots }) => {
    S.doc = newDoc;
    S.annotations = nextAnnots;
    if ($("docTitle")) $("docTitle").textContent = newDoc.title || newDoc.name || "Documento";
    paintSidebarOutline();
    syncSidebarBookHeader();
    annotations.renderInspectorList();
    syncDocumentKindUI();
    reflowReader.open(newDoc, { chapterIndex: S.chapterIndex || 0 });
    await library.refresh();
  },
  onModeChange: (mode) => {
    if (mode !== "read") {
      setTopbarHidden(false);
    }
    if ($("reflowView")) {
      $("reflowView").hidden = S.mode !== "read" || !S.doc?.isReflow || mode !== "read";
    }
    if ($("readEditBtn")) {
      $("readEditBtn").hidden = mode !== "read" || !isEditableDoc(S.doc);
    }
    syncPillMoreRedundancy();
  },
});

const reflowReader = new ReflowReaderController({
  onChapterChange: () => {
    if (S.doc?.isReflow) syncReaderStatus(S.chapterIndex + 1, S.doc.pageCount);
  },
  onProgressSave: (state) => {
    if (S.doc?.isReflow && S.mode === "read") saveEbookReadingState(S.doc, state);
  },
  onAfterRender: () => {
    if (search.isOpen) search.highlightAllMounted();
  },
  onBeforeScrollJump: () => suppressTopbarAutoHide(420),
  onFontSizeDelta: (delta) => updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize + delta, 14, 28)),
  onFontSizeCommit: (nextSize, anchor) => {
    const isTextDoc = isTextReflowKind(S.doc?.kind);
    const prefs = getActiveReflowPrefs();
    const valid = clamp(Math.round(Number(nextSize) || (isTextDoc ? DEFAULT_MARKDOWN_PREFS.fontSize : 18)), 14, 28);
    prefs.fontSize = valid;
    if (isTextDoc) saveMarkdownPrefs(prefs);
    else saveEbookPrefs(prefs);
    syncEbookPrefsUI();
    reflowReader.applyPreferences({ explicitAnchor: anchor });
    syncBottomPill();
  },
  onJumpHistoryChange: (hist) => {
    if (S.doc?.isReflow) syncJumpBackUI(hist);
  },
  onActiveHeadingChange: (anchorId) => {
    if (S.doc?.kind === "md") highlightActiveOutline(S.readPage, anchorId);
  },
  readShelfNoteText: async (noteTarget) => {
    const wanted = normalizeNoteLookupKey(noteTarget);
    if (!wanted) return null;
    const guide = resolveAppDocGuide(noteTarget);
    if (guide) {
      try {
        const text = await readAppDocGuideText(guide);
        if (text != null) return { text, path: guide.path };
      } catch {
        // fallback to shelf
      }
    }
    const items = Array.isArray(S.libraryItems) ? S.libraryItems : [];
    const found = items.find(
      (it) =>
        (it.kind || "") === "md" &&
        (normalizeNoteLookupKey(it.title) === wanted || normalizeNoteLookupKey(fileStem(it.name || "")) === wanted)
    );
    if (!found) return null;
    try {
      let file = await idbLoadLibraryFile(found.key);
      if (!file) {
        const rec = await idbLoadFileHandle(found.key);
        if (rec?.handle) {
          const resolved = await resolveHandleFile(rec, { prompt: false });
          if (resolved?.ok && resolved.file) file = resolved.file;
        }
      }
      if (!file) return null;
      return { text: await file.text(), path: found.name || "", key: found.key };
    } catch {
      return null;
    }
  },
});

const ttsReader = new TtsReaderController({ reflowReader });

function getCurrentDocProgress() {
  if (!S.doc) return { progressPct: 0, progressLabel: "", annotCount: 0 };
  const total = Math.max(1, S.doc.pageCount || 1);
  if (S.doc.isReflow) {
    const ch = S.chapterIndex + 1;
    const metrics = reflowReader.getReadingMetrics();
    return {
      progressPct: metrics.bookPct,
      progressLabel: reflowReader.getPageStatusLabel() || `Cap. ${ch}/${total}`,
      annotCount: S.annotations.length,
    };
  }
  const page = clamp(S.readPage || 1, 1, total);
  const pct = total > 1 ? ((page - 1) / (total - 1)) * 100 : 100;
  return {
    progressPct: Math.round(pct),
    progressLabel: `Pág. ${page}/${total}`,
    annotCount: S.annotations.length,
  };
}

let scheduleCloudAutoSync = null;
let handleDocumentOpenedForCloud = null;
let handleManualCloudUpload = null;
let handleManualCloudRemove = null;
let handleOpenStorageGuide = null;
let onCloudPopoverOpened = null;

async function printFileFromLibrary(file) {
  if (isPdfFile(file)) {
    const url = URL.createObjectURL(file);
    try {
      const frame = document.createElement("iframe");
      frame.style.position = "fixed";
      frame.style.width = "0";
      frame.style.height = "0";
      frame.style.border = "0";
      frame.style.visibility = "hidden";
      frame.src = url;
      frame.onload = () => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
        } catch {
          window.open(url, "_blank", "noopener");
        }
        setTimeout(() => {
          frame.remove();
          URL.revokeObjectURL(url);
        }, 60_000);
      };
      document.body.appendChild(frame);
    } catch {
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    return;
  }
  const ok = await openPrimaryFile(file, { forceRead: true });
  if (ok) {
    setTimeout(() => window.print(), 350);
  }
}

async function confirmAnnotatedPagesOnlyExport({ doc, annotatedPageCount }) {
  return confirmStorageAction({
    title: "Exportar apenas páginas anotadas:",
    fileName: doc?.title || doc?.name || "",
    fileSizeText: fmtSize(doc?.size || 0),
    body: `Este PDF é grande demais para regravar inteiro no navegador. Deseja gerar um PDF leve contendo apenas as ${annotatedPageCount} ${annotatedPageCount === 1 ? "página anotada" : "páginas anotadas"} (recomendado)? Você também pode exportar as notas em Markdown.`,
    confirmLabel: "Exportar páginas anotadas",
    cancelLabel: "Cancelar",
  });
}

function requestPdfPassword({ fileName = "", incorrect = false } = {}) {
  const modal = $("pdfPasswordModal");
  const form = $("pdfPasswordForm");
  const input = $("pdfPasswordInput");
  const errEl = $("pdfPasswordError");
  const toggleBtn = $("pdfPasswordToggleBtn");
  const cancelBtn = $("pdfPasswordCancelBtn");
  if (!modal || !form || !input) return Promise.resolve(null);

  hideAppLoader();
  if ($("pdfPasswordFileName")) $("pdfPasswordFileName").textContent = fileName || "Documento PDF";
  input.value = "";
  input.type = "password";
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-pressed", "false");
    toggleBtn.setAttribute("aria-label", "Mostrar senha");
    toggleBtn.title = "Mostrar senha";
  }
  if (errEl) {
    errEl.hidden = !incorrect;
    errEl.textContent = incorrect ? "Senha incorreta. Tente novamente." : "";
  }
  modal.hidden = false;

  return new Promise((resolve) => {
    const finish = (password) => {
      modal.hidden = true;
      input.value = "";
      input.type = "password";
      form.removeEventListener("submit", onSubmit);
      cancelBtn?.removeEventListener("click", onCancel);
      toggleBtn?.removeEventListener("click", onToggle);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKey, true);
      if (password != null) {
        showAppLoader("Desbloqueando PDF…", 0);
      }
      resolve(password);
    };
    const onSubmit = (e) => {
      e.preventDefault();
      const val = input.value;
      if (!val) {
        if (errEl) {
          errEl.textContent = "Digite a senha para continuar.";
          errEl.hidden = false;
        }
        input.focus();
        return;
      }
      finish(val);
    };
    const onCancel = () => finish(null);
    const onToggle = () => {
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      const label = showing ? "Mostrar senha" : "Ocultar senha";
      toggleBtn?.setAttribute("aria-pressed", String(!showing));
      toggleBtn?.setAttribute("aria-label", label);
      if (toggleBtn) toggleBtn.title = label;
      input.focus();
    };
    const onBackdrop = (e) => {
      if (e.target === modal) finish(null);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    };
    form.addEventListener("submit", onSubmit);
    cancelBtn?.addEventListener("click", onCancel);
    toggleBtn?.addEventListener("click", onToggle);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKey, true);
    requestAnimationFrame(() => input.focus());
  });
}

async function exportAnnotatedPdfFromLibrary(file, expectedMeta) {
  if (!isPdfFile(file)) return;
  showAppLoader("Preparando PDF anotado…", 90);
  let adapter = null;
  try {
    adapter = await PdfDocumentAdapter.open(file, { onPassword: requestPdfPassword });
    const annots = await idbLoadAnnotations(adapter);
    if (!annots.length) {
      toast("Este documento não possui anotações para exportar.");
      return;
    }
    await exportAnnotatedPdf(adapter, annots, {
      confirmAnnotatedPagesOnly: confirmAnnotatedPagesOnlyExport,
    });
  } catch (err) {
    if (err instanceof PdfPasswordCancelledError || err?.name === "PdfPasswordCancelledError") {
      return;
    }
    toast(reportFriendlyError("export", err));
  } finally {
    adapter?.dispose?.();
    hideAppLoader();
  }
}

async function exportMarkdownFromLibrary(item) {
  if (!item?.key) return;
  const annots = await idbLoadAnnotations({
    contentId: item.key,
    name: item.name,
    size: item.size,
    pageCount: item.pageCount,
  });
  const docNote = item.docNote || "";
  if (!annots.length && !docNote.trim()) {
    toast("Este livro não possui anotações para exportar.");
    return;
  }
  exportAnnotationsMarkdown(
    {
      title: item.title || item.name,
      author: item.author || "",
      name: item.name,
      isReflow: item.kind !== "pdf",
      kind: item.kind,
    },
    annots,
    { docNote },
  );
}

const library = new LibraryController({
  onOpenFile: async (file, { expectedMeta = null, action = "read" } = {}) => {
    if (action === "extract" || action === "ranges") {
      await openPrimaryFile(file, { targetMode: action });
      return;
    }
    if (action === "join") {
      await queueJoinPdf(file);
      return;
    }
    if (action === "print") {
      await printFileFromLibrary(file);
      return;
    }
    if (action === "export-annotated-pdf") {
      await exportAnnotatedPdfFromLibrary(file, expectedMeta);
      return;
    }
    await openPrimaryFile(file, { forceRead: true });
  },
  onRequestReopen: () => openFilePicker("read"),
  onRequestShelf: () => {
    showHome();
    requestAnimationFrame(() => $("libSearchInput")?.focus());
  },
  onStateChanged: () => setModeMenuOpen(false),
  onLibraryMutated: () => scheduleCloudAutoSync?.(),
  onDocumentOpened: (meta, file) => handleDocumentOpenedForCloud?.(meta, file),
  onUploadToCloud: (item) => handleManualCloudUpload?.(item),
  onRemoveFromCloud: (item) => handleManualCloudRemove?.(item),
  onOpenStorageGuide: () => handleOpenStorageGuide?.(),
  onExportMarkdown: (item) => exportMarkdownFromLibrary(item),
  onConfirmCacheSave: async ({ meta, file, impact }) => {
    const evictCount = impact?.evictedItems?.length || 0;
    const evictNote =
      evictCount > 0
        ? ` Isso apagará ${evictCount} ${evictCount === 1 ? "arquivo antigo" : "arquivos antigos"} (${fmtSize(impact.evictedBytes)}) do cache local (suas anotações serão mantidas).`
        : " Suas anotações e progresso serão mantidos.";
    return confirmStorageAction({
      title: "Manter cópia offline:",
      fileName: meta?.title || meta?.name || file?.name || "",
      fileSizeText: fmtSize(file?.size || meta?.size || 0),
      body: `Deseja salvar uma cópia deste arquivo no navegador para acesso offline?${evictNote}`,
      confirmLabel: "Manter cópia offline",
      cancelLabel: "Cancelar",
    });
  },
  onRequestHandlePermission: async (meta, handleRec) => {
    const proceed = await confirmStorageAction({
      title: "Permitir acesso ao arquivo:",
      fileName: meta?.title || meta?.name || handleRec?.name || "",
      fileSizeText: meta?.size ? fmtSize(meta.size) : "",
      body: "O navegador precisa da sua autorização para abrir este arquivo direto da pasta local sem copiá-lo.",
      confirmLabel: "Permitir acesso",
      cancelLabel: "Cancelar",
    });
    if (!proceed) return null;
    const resolved = await resolveHandleFile(handleRec, { prompt: true });
    if (resolved.ok && resolved.file) {
      return resolved.file;
    }
    toast("Permissão negada pelo navegador. Tente novamente quando desejar abrir o arquivo.", 3200);
    return null;
  },
});

const search = new SearchController({
  reader,
  reflowReader,
  onOpen: () => {
    annotations.setDockOpen(false);
    setTopbarHidden(false);
  },
});

const annotations = new AnnotationsController({
  reader,
  reflowReader,
  onJumpToPage: (page) => {
    if (S.mode !== "read") setMode("read");
    if (S.doc?.isReflow) reflowReader.goToPage(page);
    else reader.goToPage(page);
    if (isMobileViewport()) setSidebarOpen(false);
  },
  onJumpToAnnotation: async (item, opts = {}) => {
    if (!item) return;
    if (S.mode !== "read") setMode("read");
    if (S.doc?.isReflow) {
      if (isMobileViewport()) setSidebarOpen(false);
      await reflowReader.goToPage(item.page, { recordJump: true });
      reflowReader.scrollToAnnotation(item.id);
    } else {
      const normY = item.y ?? item.rects?.[0]?.y ?? item.points?.[0]?.y ?? 0;
      reader.scrollToNormalizedPoint(item.page, normY, { smooth: opts.smooth !== false });
      requestAnimationFrame(() => reader.flashAnnotation(item.page, item.id));
      if (isMobileViewport()) setSidebarOpen(false);
    }
  },
  onOpenInspectorAnnots: () => {
    if (S.mode !== "read") setMode("read");
    toggleSidebarTab("annotations");
  },
  onOpenAnnotPrefs: () => {
    if (S.inspectorOpen) {
      setInspectorOpen(false);
      return;
    }
    if ($("optSectionPen")) $("optSectionPen").open = true;
    setInspectorOpen(true);
    setTimeout(() => {
      $("annotPrefsSection")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  },
  onPrefsChanged: () => {
    reader.syncNavOverlayMode();
    reader.syncSeamlessMode();
    syncReadLayoutButtons();
  },
  onAnnotationsChanged: () => {
    paintSidebarThumbBadges();
    syncActionStates();
    if (S.doc) library.updateDocumentProgress(S.doc, getCurrentDocProgress());
    scheduleCloudAutoSync?.();
    const hasMargin = S.annotations.some((a) => a.type === "note" || !!a.comment);
    if (hasMargin !== lastHasMarginComments) {
      lastHasMarginComments = hasMargin;
      if (S.mode === "read" && S.doc && window.innerWidth >= 1280) {
        if (S.doc.isReflow) reflowReader.renderMarginComments();
        else reader.refreshLayoutSizes();
      }
    }
  },
  onDocNoteSaved: (doc, text, updatedAt) => {
    library.updateDocumentNote(doc, text, updatedAt);
    scheduleCloudAutoSync?.();
  },
  onConfirmAnnotatedPagesOnly: confirmAnnotatedPagesOnlyExport,
  onLookupSelection: (mode, selData, text) => selectionLookup.open(mode, selData, text),
});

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
        selectionLookup.renderLangMenus();
      });
      return btn;
    });
    grid.replaceChildren(...chips);
  }
}

const selectionLookup = new SelectionLookupController({
  annotations,
  search,
  onSyncPrefs: syncLookupPrefsUI,
});

const organizer = new OrganizerController({
  onJumpToRead: (page) => {
    S.readPage = page;
    setMode("read");
    reader.goToPage(page, { smooth: false });
  },
  onStateChanged: () => syncActionStates(),
});

const joiner = new JoinerController({
  onStateChanged: () => syncActionStates(),
});

const bookmarks = new BookmarksController({
  reader,
  reflowReader,
  onEnsureReadMode: () => {
    if (S.mode !== "read") setMode("read");
  },
  onCloseSidebarIfOverlay: () => {
    if (isMobileViewport()) setSidebarOpen(false);
  },
  onBookmarksChanged: () => scheduleCloudAutoSync?.(),
});

const readContextMenu = new ReadContextMenuController({
  annotations,
  bookmarks,
  reader,
  reflowReader,
  search,
  selectionLookup,
  onToggleAnnotDock: () => toggleAnnotDock(),
  onCycleFit: () => {
    const next = reader.cycleFit();
    setReadFitUI(next);
  },
  onRotateRight: () => {
    if (S.doc?.isReflow) setEbookRotation((S.ebookRotation + 90) % 360);
    else setPdfRotation((S.pdfRotation + 90) % 360);
  },
  onCyclePaper: () => {
    const idx = PAPER_ORDER.indexOf(S.paper);
    setPaper(PAPER_ORDER[(idx + 1) % PAPER_ORDER.length]);
  },
});

const palette = new CommandPalette({
  getCommands: () => buildCommandList(),
});

function buildCommandList() {
  const isReflow = Boolean(S.doc?.isReflow);
  const cmds = [
    { group: "Navegação", label: "Nova nota (.md / .txt)", keywords: "nova nota criar escrever markdown txt", run: () => openNewNoteModal() },
    ...(isEditableDoc(S.doc)
      ? [{
          group: "Editor",
          label: textEditor.isEditing() ? "Voltar à leitura" : "Editar documento",
          shortcut: "E",
          keywords: "editar escrever codigo preview markdown txt",
          requiresDoc: true,
          run: () => textEditor.toggleEditMode(),
        }]
      : []),
    { group: "Navegação", label: "Buscar texto no PDF…", shortcut: "⌘F", requiresDoc: true, run: () => { setMode("read"); search.open(); } },
    ...(S.doc ? [{ group: "Navegação", label: isFullscreenMode ? "Sair da tela cheia" : "Tela cheia", shortcut: "F", requiresDoc: true, run: () => toggleFullscreenMode() }] : []),
    ...(S.doc && isReflow ? [{ group: "Leitor", label: "Ouvir em voz alta (TTS)", keywords: "tts voz audio ler ouvir", requiresDoc: true, run: () => ttsReader.open() }] : []),
    ...(S.doc && ((isReflow && reflowReader.jumpHistory?.length) || (!isReflow && reader.jumpHistory?.length))
      ? [{
          group: "Navegação",
          label: isReflow ? "Voltar à posição anterior do salto" : "Voltar à página anterior do salto",
          shortcut: "Alt+←",
          requiresDoc: true,
          run: () => (isReflow ? reflowReader.jumpBack() : reader.jumpBack()),
        }]
      : []),
    ...(S.doc ? [{ group: "Navegação", label: "Imprimir documento", shortcut: "⌘P", requiresDoc: true, run: () => printCurrentDocument() }] : []),
    ...(S.doc && !isReflow ? [{ group: "Utilitários PDF", label: "Extrair texto limpo do PDF (.txt / .md)…", keywords: "extrair texto txt markdown pdf copiar", requiresDoc: true, run: () => openExtractTextModal() }] : []),
    { group: "Navegação", label: "Abrir arquivo (PDF, EPUB, MD, TXT)...", shortcut: "O", keywords: "open file", run: () => openFilePicker("default") },
    { group: "Navegação", label: "Abrir biblioteca local (Retomar)", keywords: "library biblioteca estante livros retomar", run: () => library.openModal() },
    ...(S.doc ? [{ group: "Navegação", label: "Marcar página / posição atual", shortcut: "B", requiresDoc: true, run: () => bookmarks.toggleCurrent() }] : []),
    ...(S.doc ? [{ group: "Navegação", label: "Alternar salvamento offline deste documento", keywords: "offline biblioteca estante fixar", run: () => library.togglePinCurrentDoc() }] : []),
    ...(pwa.getInstallState().canInstall ? [{ group: "Navegação", label: "Instalar aplicativo neste dispositivo", keywords: "instalar pwa app atalho desktop", run: () => pwa.promptInstall() }] : []),
    { group: "Navegação", label: "Ir para tela inicial", keywords: "home inicio", run: () => showHome() },
    { group: "Navegação", label: "Sidebar: Sumário / Marcadores", requiresDoc: true, run: () => toggleSidebarTab("outline") },
    { group: "Navegação", label: "Sidebar: Páginas marcadas", requiresDoc: true, run: () => toggleSidebarTab("bookmarks") },
    ...(!isReflow ? [{ group: "Navegação", label: "Sidebar: Miniaturas das páginas", requiresDoc: true, run: () => toggleSidebarTab("pages") }] : []),
    { group: "Modo", label: "Ler documento", shortcut: "1", requiresDoc: true, run: () => setMode("read") },
    ...(!isReflow
      ? [
          { group: "Modo", label: "Extrair páginas", shortcut: "2", requiresDoc: true, run: () => setMode("extract") },
          { group: "Modo", label: "Dividir PDF", shortcut: "3", requiresDoc: true, run: () => setMode("ranges") },
        ]
      : []),
    { group: "Modo", label: "Juntar PDFs", shortcut: "4", run: () => setMode("join") },
    {
      group: "Anotar",
      label: isReflow
        ? S.annotPrefs.selectionPopover
          ? "Desativar anotação ao selecionar"
          : "Ativar anotação ao selecionar"
        : S.annotBarOpen
          ? "Ocultar barra de anotações"
          : "Abrir barra de anotações",
      shortcut: "A",
      requiresDoc: true,
      run: () => toggleAnnotDock(),
    },
    ...(!isReflow
      ? [
          { group: "Anotar", label: "Ferramenta: Selecionar texto", shortcut: "V", requiresDoc: true, run: () => ensureReadAnnotTool("select") },
          { group: "Anotar", label: "Ferramenta: Mão (arrastar página)", shortcut: "M", requiresDoc: true, run: () => ensureReadAnnotTool("pan") },
          { group: "Anotar", label: "Ferramenta: Marca-texto (área)", shortcut: "H", requiresDoc: true, run: () => ensureReadAnnotTool("highlight") },
          { group: "Anotar", label: "Ferramenta: Caneta livre", shortcut: "P", requiresDoc: true, run: () => ensureReadAnnotTool("ink") },
          { group: "Anotar", label: "Ferramenta: Formas geométricas", shortcut: "S", requiresDoc: true, run: () => ensureReadAnnotTool("shape") },
          { group: "Anotar", label: "Ferramenta: Comentário na página", shortcut: "N", requiresDoc: true, run: () => ensureReadAnnotTool("note") },
          { group: "Anotar", label: "Ferramenta: Borracha (apagar)", shortcut: "E", requiresDoc: true, run: () => ensureReadAnnotTool("eraser") },
        ]
      : []),
    ...(!isReflow
      ? [
          { group: "Anotar", label: "Alternar menu rápido ao selecionar texto", requiresDoc: true, run: () => annotations.setSelectionPopoverEnabled(!S.annotPrefs.selectionPopover) },
        ]
      : []),
    { group: "Anotar", label: "Alternar balões de comentários", requiresDoc: true, run: () => annotations.setShowCommentBalloons(!annotations.areCommentBalloonsVisible()) },
    { group: "Anotar", label: isReflow ? "Personalizar cores e transparência" : "Personalizar cores, caneta e transparência", requiresDoc: true, run: () => { setMode("read"); setInspectorOpen(true); $("annotPrefsSection")?.scrollIntoView({ behavior: "smooth" }); } },
    { group: "Anotar", label: S.sidebarOpen && S.sidebarTab === "annotations" ? "Fechar anotações do livro" : "Abrir anotações do livro", requiresDoc: true, run: () => { setMode("read"); toggleSidebarTab("annotations"); } },
    ...(!isReflow ? [{ group: "Anotar", label: "Exportar PDF com anotações", requiresDoc: true, run: () => annotations.exportAnnotatedPdf() }] : []),
    { group: "Anotar", label: "Exportar notas em Markdown (.md)", requiresDoc: true, run: () => annotations.exportMarkdown() },
    { group: "Anotar", label: "Exportar flashcards Anki (.csv)", requiresDoc: true, run: () => annotations.exportAnkiCsv() },
    { group: "Visualização", label: S.topbarPinned ? "Desafixar barra superior" : "Fixar barra superior", requiresDoc: true, run: () => setTopbarPinned(!S.topbarPinned) },
    { group: "Visualização", label: S.sidebarOpen ? "Recolher barra lateral" : "Abrir barra lateral", shortcut: "[", run: () => setSidebarOpen(!S.sidebarOpen) },
    { group: "Visualização", label: S.inspectorOpen ? "Fechar opções / inspetor" : "Abrir opções / inspetor", shortcut: "]", run: () => setInspectorOpen(!S.inspectorOpen) },
    ...(isReflow
      ? [
          ...(S.doc?.kind === "md"
            ? [
                { group: "Markdown", label: "Markdown: Recolher todas as seções", requiresDoc: true, run: () => reflowReader.setAllMarkdownSectionsFolded(true) },
                { group: "Markdown", label: "Markdown: Expandir todas as seções", requiresDoc: true, run: () => reflowReader.setAllMarkdownSectionsFolded(false) },
                { group: "Markdown", label: S.markdownPrefs.showProperties === false ? "Markdown: Mostrar propriedades" : "Markdown: Ocultar propriedades", requiresDoc: true, run: () => updateEbookPref("showProperties", S.markdownPrefs.showProperties === false) },
                ...(supportsDirectoryPicker()
                  ? (() => {
                      const fs = getNotesFolderStatus();
                      const folderCmds = [
                        {
                          group: "Pasta de notas",
                          label: fs.linked ? "Pasta de notas: Trocar pasta…" : "Pasta de notas: Escolher pasta…",
                          run: () => handlePickNotesFolder(),
                        },
                      ];
                      if (fs.linked && !fs.authorized) {
                        folderCmds.push({
                          group: "Pasta de notas",
                          label: "Pasta de notas: Autorizar acesso",
                          run: () => handleReauthNotesFolder(),
                        });
                      }
                      if (fs.linked) {
                        folderCmds.push({
                          group: "Pasta de notas",
                          label: "Pasta de notas: Desvincular",
                          run: () => handleClearNotesFolder(),
                        });
                      }
                      return folderCmds;
                    })()
                  : []),
              ]
            : []),
          { group: "Leitor", label: "Ebook: Rolagem contínua", requiresDoc: true, run: () => updateEbookPref("layout", "scroll") },
          { group: "Leitor", label: "Ebook: Página única", requiresDoc: true, run: () => updateEbookPref("layout", "paged") },
          { group: "Leitor", label: "Ebook: Duas páginas (lado a lado)", requiresDoc: true, run: () => updateEbookPref("layout", "spread") },
          { group: "Leitor", label: "Ebook: Girar página 90°", requiresDoc: true, run: () => setEbookRotation((S.ebookRotation + 90) % 360) },
          { group: "Leitor", label: "Ebook: Restaurar rotação (0°)", requiresDoc: true, run: () => setEbookRotation(0) },
          { group: "Leitor", label: "Aumentar tamanho da fonte", requiresDoc: true, run: () => updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize + 2, 14, 28)) },
          { group: "Leitor", label: "Diminuir tamanho da fonte", requiresDoc: true, run: () => updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize - 2, 14, 28)) },
          { group: "Leitor", label: "Fonte: Literata (Serif)", requiresDoc: true, run: () => updateEbookPref("font", "serif") },
          { group: "Leitor", label: "Fonte: Inter (Sans)", requiresDoc: true, run: () => updateEbookPref("font", "sans") },
          { group: "Leitor", label: "Fonte: Atkinson Hyperlegible", requiresDoc: true, run: () => updateEbookPref("font", "dyslexic") },
          { group: "Leitor", label: "Fonte: IBM Plex Mono", requiresDoc: true, run: () => updateEbookPref("font", "mono") },
        ]
      : [
          { group: "Leitor", label: "Layout contínuo", requiresDoc: true, run: () => { setMode("read"); setReadLayout("continuous"); } },
          { group: "Leitor", label: "Layout conectado (sem margens)", requiresDoc: true, run: () => { setMode("read"); setReadLayout("seamless"); } },
          { group: "Leitor", label: "Layout página única", requiresDoc: true, run: () => { setMode("read"); setReadLayout("single"); } },
          { group: "Leitor", label: "Layout 2 páginas (lado a lado)", requiresDoc: true, run: () => { setMode("read"); setReadLayout("spread"); } },
          { group: "Leitor", label: "PDF: Girar página 90°", shortcut: "R", requiresDoc: true, run: () => setPdfRotation((S.pdfRotation + 90) % 360) },
          { group: "Leitor", label: "PDF: Restaurar rotação (0°)", requiresDoc: true, run: () => setPdfRotation(0) },
        ]),
    { group: "Leitor", label: "Papel: Original", requiresDoc: true, run: () => setPaper("original") },
    { group: "Leitor", label: "Papel: Sépia confortável", requiresDoc: true, run: () => setPaper("sepia") },
    { group: "Leitor", label: "Papel: Escuro (grafite suave)", requiresDoc: true, run: () => setPaper("dark") },
    { group: "Leitor", label: "Papel: Noturno (AMOLED preto puro)", requiresDoc: true, run: () => setPaper("night") },
    { group: "Tema", label: "Tema: Automático (sistema)", run: () => syncTheme("auto") },
    { group: "Tema", label: "Tema: Escuro (Linear)", run: () => syncTheme("dark") },
    { group: "Tema", label: "Tema: Claro", run: () => syncTheme("light") },
    { group: "Tema", label: "Tema: Sépia editorial", run: () => syncTheme("sepia") },
    { group: "Ajuda", label: "Abrir Manual de ajuda do Releaf", keywords: "ajuda manual guia documentacao help duvidas", run: () => openAppDocGuide("manual") },
    { group: "Ajuda", label: "Abrir Primeiros passos (Guia rápido)", keywords: "ajuda guia rapido inicio bem-vindo tour", run: () => openAppDocGuide("primeiros-passos") },
  ];

  if (S.doc?.outline?.length) {
    for (const entry of S.doc.outline) {
      cmds.push({
        group: "Marcador",
        label: isReflow ? entry.title : `${entry.title} (p. ${entry.page})`,
        keywords: "capitulo chapter bookmark",
        run: () => jumpToOutlineEntry(entry),
      });
    }
  }

  const vaultNotes = listVaultNotes();
  if (vaultNotes.length) {
    const limit = Math.min(200, vaultNotes.length);
    for (let i = 0; i < limit; i++) {
      const note = vaultNotes[i];
      cmds.push({
        group: "Pasta de notas",
        label: note.stem,
        keywords: `nota markdown vault ${note.path}`,
        run: async () => {
          const res = await resolveVaultNoteFile(note.path, "");
          if (res.ok && res.file) {
            await openPrimaryFile(res.file, { forceRead: true });
          } else {
            toast(`Não conseguimos abrir “${note.stem}” agora.`, 3200);
          }
        },
      });
    }
  }
  return cmds;
}

function toggleAnnotDock() {
  if (!S.doc) return;
  if (S.mode !== "read") setMode("read");
  if (S.doc.isReflow) {
    const next = !S.annotPrefs.selectionPopover;
    annotations.setSelectionPopoverEnabled(next);
    toast(next ? "Anotação ao selecionar ativada." : "Anotação ao selecionar desativada.");
    syncAnnotMobileNav();
    return;
  }
  if (!S.annotBarOpen) {
    setPillPopover(null);
    setTopbarHidden(false);
  }
  annotations.setDockOpen(!S.annotBarOpen);
  syncAnnotMobileNav();
}

function syncAnnotMobileNav() {
  const wrap = $("annotMobileNav");
  if (!wrap) return;
  const show =
    Boolean(S.doc) &&
    S.mode === "read" &&
    S.annotBarOpen &&
    !S.showingHome &&
    !S.showingResults;
  wrap.hidden = !show;
  if (!show) return;
  const status = $("annotNavStatusBtn");
  if (status) {
    status.textContent = S.doc.isReflow ? reflowReader.getPageStatusLabel() : `${S.readPage} / ${S.doc.pageCount}`;
  }
}

function ensureReadAnnotTool(tool) {
  if (!S.doc) return;
  if (S.mode !== "read") setMode("read");
  annotations.setDockOpen(true);
  annotations.setTool(tool);
}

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
    onCloudPopoverOpened?.();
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
  toast(THEME_LABELS[next] || next, 2200);
}

function syncTheme(theme) {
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
  const inReadMode = !S.showingHome && !S.showingResults && S.mode === "read";
  if (inReadMode) {
    document.documentElement.dataset.readPaper = S.paper;
  } else {
    delete document.documentElement.dataset.readPaper;
  }
  const meta = $("themeColorMeta");
  if (!meta) return;
  if (inReadMode && S.paper === "night") {
    meta.setAttribute("content", "#000000");
    return;
  }
  if (inReadMode && S.paper === "dark") {
    meta.setAttribute("content", "#0f1115");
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
  reader.setPaper(effective);
  if ($("reflowView")) $("reflowView").dataset.paper = effective;
  if ($("viewWorkspace")) $("viewWorkspace").dataset.paper = effective;
  syncPaperSelectors(effective);
  syncBrowserChromeColor();
  syncEbookPrefsUI();
  reflowReader.refreshMarkdownMermaidTheme?.();
}

function setPaper(paper) {
  const targetDoc = !S.showingHome && S.doc ? S.doc : null;
  applyPaper(paper, { doc: targetDoc });
  reader.setPaper(S.paper);
  if ($("reflowView")) $("reflowView").dataset.paper = S.paper;
  if ($("editorView")) $("editorView").dataset.paper = S.paper;
  if ($("viewWorkspace")) $("viewWorkspace").dataset.paper = S.paper;
  syncPaperSelectors(S.paper);
  syncBrowserChromeColor();
  textEditor.syncAppearance();
  syncEbookPrefsUI();
  reflowReader.refreshMarkdownMermaidTheme?.();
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

function getCurrentChapterTitle(posVal) {
  if (!S.doc) return "";
  const isReflow = Boolean(S.doc.isReflow);
  if (S.doc.outline?.length) {
    let activeTitle = "";
    for (const entry of S.doc.outline) {
      const entryPos = isReflow ? (entry.chapterIndex ?? entry.page - 1) : entry.page;
      if (entryPos <= posVal) activeTitle = entry.title;
    }
    if (activeTitle) return activeTitle;
  }
  if (isReflow) {
    return S.doc.chapters?.[S.chapterIndex]?.title || `Capítulo ${S.chapterIndex + 1}`;
  }
  return S.doc.title || "Início";
}

function buildScrubberTicks() {
  const ticks = $("scrubberTicks");
  if (!ticks) return;
  ticks.replaceChildren();
  if (!S.doc || !S.doc.outline?.length) return;

  const isReflow = Boolean(S.doc.isReflow);
  const totalPages = Math.max(1, S.doc.pageCount || 1);
  const totalWords = Math.max(0, S.doc.totalWords || 0);
  const chCount = Math.max(1, S.doc.chapters?.length || 1);

  let lastPct = -5;
  for (const entry of S.doc.outline) {
    if ((entry.level || 1) > 1) continue;
    let pct = 0;
    if (isReflow) {
      const chIdx = clamp(entry.chapterIndex ?? entry.page - 1, 0, chCount - 1);
      const ch = S.doc.chapters?.[chIdx];
      pct =
        totalWords > 0 && ch
          ? ((ch.wordStart || 0) / totalWords) * 100
          : chCount > 1
            ? (chIdx / (chCount - 1)) * 100
            : 0;
    } else {
      pct = totalPages > 1 ? ((clamp(entry.page || 1, 1, totalPages) - 1) / (totalPages - 1)) * 100 : 0;
    }
    pct = clamp(pct, 0, 100);
    if (pct - lastPct < 1.2) continue;
    lastPct = pct;
    const mark = el("span", "scrubber-tick");
    mark.style.left = `${pct.toFixed(2)}%`;
    ticks.appendChild(mark);
  }
}

function getReflowChapterAtPct(pct) {
  const chapters = S.doc?.chapters || [];
  if (!chapters.length) return 0;
  const totalWords = Math.max(0, S.doc.totalWords || 0);
  if (totalWords <= 0) {
    return clamp(Math.round((pct / 100) * (chapters.length - 1)), 0, chapters.length - 1);
  }
  const targetWord = (clamp(pct, 0, 100) / 100) * totalWords;
  let found = 0;
  for (let i = 0; i < chapters.length; i++) {
    if ((chapters[i].wordStart || 0) <= targetWord) found = i;
    else break;
  }
  return found;
}

function syncReadingScrubber() {
  const wrap = $("readProgressWrap");
  if (!wrap) return;
  const show = !S.showingHome && !S.showingResults && S.mode === "read" && Boolean(S.doc);
  wrap.hidden = !show;
  if (!show) return;

  const isReflow = Boolean(S.doc.isReflow);
  const range = $("readScrubberRange");
  const statusBtn = $("readStatusBtn");
  const statusEl = $("readStatusText");
  const progressBar = $("readProgressBar");

  if (isReflow) {
    const metrics = reflowReader.getReadingMetrics();
    const pct = clamp(metrics.bookPct, 0, 100);
    if (range && !isScrubberDragging) {
      range.min = "0";
      range.max = "100";
      range.step = "0.5";
      range.value = String(pct);
      range.style.setProperty("--scrubber-pct", `${pct.toFixed(2)}%`);
      if (progressBar) progressBar.style.width = `${pct.toFixed(2)}%`;
    }
    if (statusBtn) {
      const chap = getCurrentChapterTitle(S.chapterIndex);
      const posLabel = reflowReader.getPageStatusLabel() || `Cap. ${S.chapterIndex + 1}`;
      statusBtn.title = chap ? `${chap} · ${posLabel}` : "Abrir sumário";
    }
    if (statusEl) {
      const timePart = metrics.minsLeft > 0 ? ` · ~${metrics.minsLeft}m` : "";
      statusEl.textContent = `${Math.round(pct)}%${timePart}`;
    }
    return;
  }

  const total = Math.max(1, S.doc.pageCount || 1);
  const page = clamp(S.readPage || 1, 1, total);
  const pct = total > 1 ? ((page - 1) / (total - 1)) * 100 : 100;
  if (range && !isScrubberDragging) {
    range.min = "1";
    range.max = String(total);
    range.step = "1";
    range.value = String(page);
    range.style.setProperty("--scrubber-pct", `${clamp(pct, 0, 100).toFixed(2)}%`);
    if (progressBar) progressBar.style.width = `${clamp(pct, 0, 100).toFixed(2)}%`;
  }
  if (statusBtn) {
    const chap = getCurrentChapterTitle(page);
    statusBtn.title = chap && chap !== S.doc.title ? `${chap} · Ir para página` : "Ir para página";
  }
  if (statusEl) {
    statusEl.textContent = `${page} / ${total}`;
  }
}

function syncReaderStatus(page, total) {
  if (S.doc?.isReflow) {
    const metrics = reflowReader.getReadingMetrics();
    const bar = $("readProgressBar");
    if (bar) bar.style.width = `${clamp(metrics.bookPct, 0, 100)}%`;

    syncReadingScrubber();
    syncAnnotMobileNav();

    highlightActiveOutline(page);
    bookmarks.syncButtons();
    if (S.doc && S.mode === "read") {
      library.updateDocumentProgress(S.doc, getCurrentDocProgress());
    }
    if (S.annotFilter === "page") {
      annotations.renderInspectorList();
    }
    syncFinishFeedback(page, total);
    return;
  }

  const pct = total > 1 ? ((page - 1) / (total - 1)) * 100 : 100;
  const bar = $("readProgressBar");
  if (bar) bar.style.width = `${clamp(pct, 0, 100)}%`;

  const pageInput = $("readPageInput");
  if (pageInput) {
    pageInput.max = String(total);
    if (document.activeElement !== pageInput) {
      pageInput.value = String(page);
    }
  }
  const pageTotal = $("readPageTotal");
  if (pageTotal) {
    pageTotal.textContent = `/ ${total}`;
  }

  syncReadingScrubber();
  syncAnnotMobileNav();

  highlightActiveOutline(page);
  highlightActiveSidebarThumb(page);
  bookmarks.syncButtons();
  if (S.doc && S.mode === "read") {
    saveReadingPage(S.doc, page);
    library.updateDocumentProgress(S.doc, getCurrentDocProgress());
  }
  if (S.annotFilter === "page") {
    annotations.renderInspectorList();
  }
  syncFinishFeedback(page, total);
}

let dismissedPdfFinishKey = null;

function getCurrentDocProfile() {
  if (!S.doc) return "document";
  const key = docKey(S.doc);
  const meta = key ? S.libraryItems.find((it) => it.key === key) : null;
  if (meta) return resolveDocumentProfile(meta);
  return classifyDocumentProfile({
    kind: S.doc.isReflow ? S.doc.kind : "pdf",
    name: S.doc.name,
    title: S.doc.title || S.doc.name,
    pageCount: S.doc.pageCount || 1,
    hasOutline: Boolean(S.doc.outline?.length),
  });
}

function hideFinishFeedback() {
  const rf = $("reflowFinishCard");
  if (rf) rf.hidden = true;
  const pdf = $("pdfFinishBanner");
  if (pdf) pdf.hidden = true;
}

function syncFinishFeedback(page, total) {
  const rfCard = $("reflowFinishCard");
  const pdfBanner = $("pdfFinishBanner");
  if (!S.doc || S.mode !== "read" || S.showingHome) {
    hideFinishFeedback();
    return;
  }
  const isReading = getCurrentDocProfile() === "reading";
  const atEnd = Number(total) > 0 && Number(page) >= Number(total);
  const annotCount = S.annotations.filter((a) => !a._isDraft).length;
  const hasNotes = annotCount > 0 || Boolean(String(S.docNote || "").trim());
  const title = S.doc.title || fileStem(S.doc.name) || "esta leitura";
  const metaCopy = annotCount > 0
    ? `${annotCount} ${annotCount === 1 ? "anotação guardada" : "anotações guardadas"} durante a leitura.`
    : "Que bom acompanhar essa leitura com você.";

  if (S.doc.isReflow) {
    if (pdfBanner) pdfBanner.hidden = true;
    if (!rfCard) return;
    const isTrulyAtEnd = reflowReader.isAtDocumentEnd();
    const curKey = docKey(S.doc);
    const show = isReading && isTrulyAtEnd && dismissedPdfFinishKey !== curKey;
    rfCard.hidden = !show;
    if (show) {
      if ($("reflowFinishTitle")) $("reflowFinishTitle").textContent = `Você concluiu ${title}!`;
      if ($("reflowFinishMeta")) $("reflowFinishMeta").textContent = metaCopy;
      if ($("reflowFinishExportBtn")) $("reflowFinishExportBtn").hidden = !hasNotes;
    }
    return;
  }

  if (rfCard) rfCard.hidden = true;
  if (!pdfBanner) return;
  const curKey = docKey(S.doc);
  const show = isReading && atEnd && dismissedPdfFinishKey !== curKey;
  pdfBanner.hidden = !show;
  if (show) {
    if ($("pdfFinishTitle")) $("pdfFinishTitle").textContent = `Você concluiu ${title}!`;
    if ($("pdfFinishMeta")) $("pdfFinishMeta").textContent = metaCopy;
    if ($("pdfFinishExportBtn")) $("pdfFinishExportBtn").hidden = !hasNotes;
  }
}

function closeExportHubModal() {
  const modal = $("exportHubModal");
  if (modal) modal.hidden = true;
}

function openExportHubModal() {
  const modal = $("exportHubModal");
  if (!modal || !S.doc) return;
  const isReflow = Boolean(S.doc.isReflow);
  const annotCount = S.annotations.filter((a) => !a._isDraft).length;
  const hasDocNote = Boolean(String(S.docNote || "").trim());
  const hasAnyNotes = annotCount > 0 || hasDocNote;

  const expPdf = $("pillExportPdfBtn");
  if (expPdf) {
    expPdf.hidden = isReflow;
    expPdf.disabled = annotCount === 0;
  }
  const expText = $("pillExtractTextBtn");
  if (expText) {
    expText.hidden = isReflow;
  }
  const expMd = $("pillExportMdBtn");
  if (expMd) {
    expMd.disabled = !hasAnyNotes;
  }
  const expAnki = $("pillExportAnkiBtn");
  if (expAnki) {
    expAnki.disabled = annotCount === 0;
  }

  if ($("exportHubMdHint")) {
    $("exportHubMdHint").textContent = hasAnyNotes
      ? `${annotCount > 0 ? `${annotCount} ${annotCount === 1 ? "anotação pronta" : "anotações prontas"}` : "Fichamento pronto"} para Obsidian, Notion ou Logseq.`
      : "Nenhuma anotação neste documento ainda.";
  }
  if ($("exportHubAnkiHint")) {
    $("exportHubAnkiHint").textContent = annotCount > 0
      ? "Transforma trechos destacados + comentários em flashcards."
      : "Destaque e comente um trecho para gerar flashcards.";
  }
  if ($("exportHubPdfHint")) {
    $("exportHubPdfHint").textContent = annotCount > 0
      ? "Salva uma cópia do PDF mantendo destaques, traços e notas."
      : "Adicione pelo menos uma marcação no PDF para exportar.";
  }

  modal.hidden = false;
  requestAnimationFrame(() => $("exportHubCloseBtn")?.focus());
}

function setPillPopover(which) {
  const showView = which === "view";
  const showMore = which === "more";
  const showJump = which === "jump";
  if (showView || showMore || showJump) {
    if (showView || showMore) setTopbarHidden(false);
    if (S.annotBarOpen) annotations.setDockOpen(false);
    setModeMenuOpen(false);
  }
  const viewPop = $("pillViewPopover");
  const morePop = $("pillMorePopover");
  const jumpPop = $("pillJumpPopover");
  if (viewPop) {
    viewPop.hidden = !showView;
    if (showView) viewPop.scrollTop = 0;
  }
  if (morePop) {
    morePop.hidden = !showMore;
    if (showMore) {
      syncPillMoreRedundancy();
      morePop.scrollTop = 0;
    }
  }
  if (jumpPop) jumpPop.hidden = !showJump;
  const viewBtn = $("desktopViewBtn");
  if (viewBtn) {
    viewBtn.classList.toggle("is-active", showView);
    viewBtn.setAttribute("aria-expanded", String(showView));
  }
  const moreBtn = $("desktopMoreBtn");
  if (moreBtn) {
    moreBtn.classList.toggle("is-active", showMore);
    moreBtn.setAttribute("aria-expanded", String(showMore));
  }
  const statusBtn = $("readStatusBtn");
  if (statusBtn) {
    statusBtn.setAttribute("aria-expanded", String(showJump));
    statusBtn.classList.toggle("is-active", showJump);
  }
  if (showJump && S.doc && !S.doc.isReflow) {
    const input = $("pillJumpInput");
    const totalEl = $("pillJumpTotal");
    if (totalEl) totalEl.textContent = `/ ${S.doc.pageCount}`;
    if (input) {
      input.max = String(S.doc.pageCount);
      input.value = String(S.readPage || 1);
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    }
  }
  if (showMore) {
    renderPillRecentDocs();
  }
}

function renderPillRecentDocs() {
  const group = $("pillRecentDocsGroup");
  const list = $("pillRecentDocsList");
  if (!group || !list) return;
  const currentKey = docKey(S.doc);
  const recents = S.libraryItems
    .filter((it) => it?.key && it.key !== currentKey)
    .slice(0, 4);
  group.hidden = recents.length === 0;
  list.replaceChildren();
  for (const item of recents) {
    const btn = el("button", "pill-menu-item pill-recent-item");
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    const titleSpan = el("span", "pill-recent-title", item.title || item.name);
    const metaSpan = el("span", "pill-recent-meta", item.progressLabel || `${item.progressPct || 0}%`);
    btn.append(titleSpan, metaSpan);
    btn.addEventListener("click", () => {
      setPillPopover(null);
      library.openLibraryEntry(item.key);
    });
    list.appendChild(btn);
  }
}

function askPrintReflowScope(doc) {
  const modal = $("printReflowModal");
  if (!modal) return Promise.resolve("current");
  const summary = $("printReflowSummary");
  if (summary) {
    const total = doc?.chapters?.length || 1;
    summary.textContent = `${doc?.title || doc?.name || "Documento"} · ${total} capítulos`;
  }
  modal.hidden = false;
  return new Promise((resolve) => {
    const finish = (choice) => {
      modal.hidden = true;
      $("printReflowCurrentBtn")?.removeEventListener("click", onCurrent);
      $("printReflowAllBtn")?.removeEventListener("click", onAll);
      $("printReflowCancelBtn")?.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKey, true);
      resolve(choice);
    };
    const onCurrent = () => finish("current");
    const onAll = () => finish("all");
    const onCancel = () => finish(null);
    const onBackdrop = (e) => {
      if (e.target === modal) finish(null);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    };
    $("printReflowCurrentBtn")?.addEventListener("click", onCurrent);
    $("printReflowAllBtn")?.addEventListener("click", onAll);
    $("printReflowCancelBtn")?.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKey, true);
    requestAnimationFrame(() => $("printReflowCurrentBtn")?.focus());
  });
}

async function printAllReflowChapters(doc) {
  const host = $("reflowPrintAll");
  if (!host || !doc?.chapters?.length) {
    window.print();
    return;
  }
  showAppLoader("Preparando livro para impressão…", 90);
  try {
    const reflowView = $("reflowView");
    for (const prop of ["--rf-font-family", "--rf-font-size", "--rf-line-height", "--rf-text-align"]) {
      const val = reflowView?.style.getPropertyValue(prop);
      if (val) host.style.setProperty(prop, val);
    }
    const frag = document.createDocumentFragment();
    for (let i = 0; i < doc.chapters.length; i++) {
      const loaded = await doc.loadChapter?.(i);
      const ch = loaded || doc.chapters[i];
      if (!ch?.html) continue;
      const section = document.createElement("section");
      section.className = "reflow-print-chapter reflow-content";
      section.innerHTML = ch.html;
      frag.appendChild(section);
    }
    host.replaceChildren(frag);
    host.hidden = false;
    document.body.classList.add("is-printing-full-book");
  } finally {
    hideAppLoader();
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener("afterprint", cleanup);
    document.body.classList.remove("is-printing-full-book");
    host.hidden = true;
    host.replaceChildren();
  };
  window.addEventListener("afterprint", cleanup, { once: true });
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 60);
}

async function printCurrentDocument() {
  if (!S.doc) return;
  if (S.doc.isReflow) {
    if ((S.doc.chapters?.length || 0) > 1) {
      const scope = await askPrintReflowScope(S.doc);
      if (!scope) return;
      if (scope === "all") {
        await printAllReflowChapters(S.doc);
        return;
      }
    }
    window.print();
    return;
  }
  const hasFilledForm = Boolean(S.doc.formValues?.size);
  if (hasFilledForm && (S.doc.size || 0) < getDeviceMemoryProfile().pdfLibEditMaxBytes) {
    showAppLoader("Preparando formulário para impressão…", 90);
    try {
      const filledBytes = await S.doc.exportWithFormValues();
      const filledFile = new File([filledBytes], S.doc.name || "documento.pdf", {
        type: "application/pdf",
      });
      await printFileFromLibrary(filledFile);
      return;
    } catch {
      // Fallback to original file if AcroForm serialization fails.
    } finally {
      hideAppLoader();
    }
  }
  if (S.doc.file) {
    await printFileFromLibrary(S.doc.file);
  }
}

function syncBottomPill() {
  syncAnnotMobileNav();
  syncReadingScrubber();
  const pill = $("bottomPill");
  if (!pill) return;

  const hasDoc = Boolean(S.doc);
  const showToolPill = !S.showingHome && !S.showingResults && S.mode !== "read" && (hasDoc || S.mode === "join");
  pill.hidden = !showToolPill;
  if (!showToolPill) return;

  if ($("pillToolSidebarBtn")) $("pillToolSidebarBtn").hidden = !hasDoc;
  setPillPopover(null);
  const summary = $("pillToolSummary");
  const runBtn = $("pillRunBtn");
  if (!summary || !runBtn) return;

  if (S.mode === "extract") {
    const count = S.pages.size;
    summary.textContent = count ? `${count} ${count === 1 ? "pág." : "págs."}` : "Nenhuma pág.";
    runBtn.textContent = "Extrair";
    runBtn.disabled = !count || S.isRunning;
  } else if (CUTTING(S.mode)) {
    const n = segments().length;
    summary.textContent = `${n} ${n === 1 ? "parte" : "partes"}`;
    runBtn.textContent = "Dividir";
    runBtn.disabled = !hasDoc || !n || S.isRunning;
  } else if (S.mode === "join") {
    summary.textContent = `${S.join.length} ${S.join.length === 1 ? "arquivo" : "arquivos"}`;
    runBtn.textContent = "Juntar";
    runBtn.disabled = S.join.length < 2 || S.isRunning;
  }
}

function setModeMenuOpen(open) {
  const pop = $("modeMenuPopover");
  const btn = $("modeMenuBtn");
  if (!pop || !btn) return;
  if (open) setTopbarHidden(false);
  pop.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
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
    annotations.syncPrefsUI();
    reader.setLayout("continuous");
    reader.syncSeamlessMode();
  } else if (layout === "continuous") {
    S.readLayout = "continuous";
    S.annotPrefs.seamlessPages = false;
    saveAnnotPrefs(S.annotPrefs);
    annotations.syncPrefsUI();
    reader.setLayout("continuous");
    reader.syncSeamlessMode();
  } else {
    S.readLayout = layout;
    reader.setLayout(layout);
  }
  syncReadLayoutButtons();
  syncBottomPill();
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
  reader.setFit(fit);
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
  reflowReader.applyPreferences();
  textEditor.syncAppearance();
  syncBottomPill();
}

function setEbookRotation(deg) {
  const norm = (((Math.round(Number(deg) || 0) % 360) + 360) % 360);
  const valid = [0, 90, 180, 270].includes(norm) ? norm : 0;
  S.ebookRotation = valid;
  syncEbookPrefsUI();
  reflowReader.applyPreferences();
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
  await reader.setRotation(valid);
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
  reflowReader.applyPreferences();
  syncBottomPill();
  toast(`Perfil “${preset.label}” aplicado.`, 1600);
}

function closeBookInfoModal() {
  const m = $("bookInfoModal");
  if (m) m.hidden = true;
}

function openBookInfoModal() {
  const modal = $("bookInfoModal");
  if (!modal || !S.doc?.isReflow) return;
  setPillPopover(null);
  const coverEl = $("bookInfoCover");
  if (coverEl) {
    coverEl.replaceChildren();
    const coverUrl = library.getEntryCover(S.doc) || S.doc.coverUrl;
    if (coverUrl) {
      const img = document.createElement("img");
      img.src = coverUrl;
      img.alt = "";
      coverEl.appendChild(img);
    } else {
      coverEl.appendChild(el("span", "book-info-fmt", S.doc.formatLabel || "EPUB"));
    }
  }
  if ($("bookInfoTitle")) $("bookInfoTitle").textContent = S.doc.title || S.doc.name || "Livro";
  if ($("bookInfoAuthor")) {
    $("bookInfoAuthor").textContent = S.doc.author || "Autor não informado";
    $("bookInfoAuthor").hidden = !S.doc.author;
  }
  const facts = $("bookInfoFacts");
  if (facts) {
    facts.replaceChildren();
    const addFact = (label, value) => {
      if (!value) return;
      facts.append(el("dt", "", label), el("dd", "", value));
    };
    const words = Number(S.doc.totalWords) || 0;
    const estMins = words > 0 ? Math.max(1, Math.round(words / 220)) : 0;
    const fmtLang = (code) => {
      if (!code) return "";
      try {
        const dn = new Intl.DisplayNames(["pt-BR"], { type: "language" });
        return dn.of(code) || code;
      } catch {
        return code;
      }
    };
    addFact("Formato", S.doc.formatLabel || "EPUB");
    if (S.doc.kind === "md") {
      addFact("Seções", String(S.doc.outline?.length || 0));
    } else {
      addFact("Capítulos", String(S.doc.pageCount || S.doc.chapters?.length || 1));
    }
    if (words > 0) addFact("Palavras", words.toLocaleString("pt-BR"));
    if (estMins > 0) addFact("Tempo estimado", formatReadingDuration(estMins).replace(/^~/, ""));
    addFact("Idioma", fmtLang(S.doc.language));
    if (S.doc.kind === "md" && Array.isArray(S.doc.tags) && S.doc.tags.length) {
      addFact("Tags", S.doc.tags.map((t) => `#${t}`).join(" "));
    }
    addFact("Editora", S.doc.publisher);
    addFact("Publicação", S.doc.pubDate);
  }
  const descEl = $("bookInfoDesc");
  if (descEl) {
    const desc = String(S.doc.description || "").trim();
    descEl.textContent = desc;
    descEl.hidden = !desc;
  }
  modal.hidden = false;
}

const lightboxState = { zoom: 1, tx: 0, ty: 0, inverted: false, dragging: false, startX: 0, startY: 0, pinchStartDist: 0, pinchStartZoom: 1 };

function updateLightboxTransform() {
  const img = $("lightboxImg");
  const label = $("lightboxZoomLabel");
  const invBtn = $("lightboxInvertBtn");
  if (img) {
    img.style.transform = `translate(${Math.round(lightboxState.tx)}px, ${Math.round(lightboxState.ty)}px) scale(${lightboxState.zoom.toFixed(2)})`;
    img.style.cursor = lightboxState.zoom > 1 ? (lightboxState.dragging ? "grabbing" : "grab") : "zoom-in";
    img.classList.toggle("is-inverted", lightboxState.inverted);
  }
  if (label) label.textContent = `${Math.round(lightboxState.zoom * 100)}%`;
  if (invBtn) {
    invBtn.classList.toggle("is-active", lightboxState.inverted);
    invBtn.setAttribute("aria-pressed", String(lightboxState.inverted));
  }
}

function closeImageLightbox() {
  const modal = $("imageLightboxModal");
  if (!modal) return;
  modal.hidden = true;
  if ($("lightboxImg")) $("lightboxImg").removeAttribute("src");
  lightboxState.zoom = 1;
  lightboxState.tx = 0;
  lightboxState.ty = 0;
  lightboxState.inverted = false;
  lightboxState.dragging = false;
  lightboxState.pinchStartDist = 0;
}

function openImageLightbox({ src, alt = "", caption = "" } = {}) {
  const modal = $("imageLightboxModal");
  const img = $("lightboxImg");
  if (!modal || !img || !src) return;
  lightboxState.zoom = 1;
  lightboxState.tx = 0;
  lightboxState.ty = 0;
  lightboxState.inverted = Boolean(getActiveReflowPrefs().invertImagesDark && (S.paper === "dark" || S.paper === "night"));
  lightboxState.dragging = false;
  lightboxState.pinchStartDist = 0;
  img.src = src;
  img.alt = alt || "";
  const capEl = $("lightboxCaption");
  const capText = (caption || alt || "").trim();
  if (capEl) {
    capEl.textContent = capText;
    capEl.hidden = !capText;
  }
  updateLightboxTransform();
  modal.hidden = false;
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

function applyNotesFolderStatusToNodes(status, { statusEl, pickBtn, reauthBtn, clearBtn }) {
  if (!status.supported) {
    if (statusEl) {
      statusEl.textContent = "Este navegador não conecta pastas. Sem problemas: tudo continua funcionando. Para exibir imagens e abrir menções entre notas .md numa mesma pasta, use Chrome ou Edge no computador.";
    }
    if (pickBtn) pickBtn.hidden = true;
    if (reauthBtn) reauthBtn.hidden = true;
    if (clearBtn) clearBtn.hidden = true;
    return;
  }
  if (pickBtn) pickBtn.hidden = false;

  if (!status.linked) {
    if (statusEl) {
      statusEl.textContent = "Conecte uma pasta para exibir imagens e abrir menções entre notas .md. Tudo o mais continua funcionando normalmente.";
    }
    if (pickBtn) pickBtn.textContent = "Escolher pasta…";
    if (reauthBtn) reauthBtn.hidden = true;
    if (clearBtn) clearBtn.hidden = true;
    return;
  }

  if (!status.authorized) {
    if (statusEl) {
      statusEl.textContent = `A pasta “${status.name}” está guardada, mas o navegador pede para confirmar o acesso novamente.`;
    }
    if (pickBtn) pickBtn.textContent = "Trocar pasta…";
    if (reauthBtn) reauthBtn.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    return;
  }

  const notesTxt = status.noteCount === 1 ? "1 nota" : `${status.noteCount} notas`;
  const imgsTxt = status.imageCount === 1 ? "1 imagem" : `${status.imageCount} imagens`;
  if (statusEl) {
    statusEl.textContent = `Pasta “${status.name}” conectada · ${notesTxt} e ${imgsTxt} prontos para leitura.`;
  }
  if (pickBtn) pickBtn.textContent = "Trocar pasta…";
  if (reauthBtn) reauthBtn.hidden = true;
  if (clearBtn) clearBtn.hidden = false;
}

function syncNotesFolderUI() {
  const status = getNotesFolderStatus();
  applyNotesFolderStatusToNodes(status, {
    statusEl: $("homeMdNotesFolderStatus"),
    pickBtn: $("homeMdPickNotesFolderBtn"),
    reauthBtn: $("homeMdReauthNotesFolderBtn"),
    clearBtn: $("homeMdClearNotesFolderBtn"),
  });

  const showGroup = S.doc?.kind === "md";
  if ($("mdFolderSectionDivider")) $("mdFolderSectionDivider").hidden = !showGroup;
  if ($("mdNotesFolderGroup")) $("mdNotesFolderGroup").hidden = !showGroup;
  if (!showGroup) return;

  applyNotesFolderStatusToNodes(status, {
    statusEl: $("mdNotesFolderStatus"),
    pickBtn: $("mdPickNotesFolderBtn"),
    reauthBtn: $("mdReauthNotesFolderBtn"),
    clearBtn: $("mdClearNotesFolderBtn"),
  });
}

async function rerenderActiveMarkdownPreservingPosition() {
  if (S.doc?.kind !== "md") return;
  const anchor = reflowReader.captureReadingAnchor();
  await reflowReader.renderChapter(S.chapterIndex, {
    textOffset: typeof anchor?.textOffset === "number" ? anchor.textOffset : null,
    scrollRatio: anchor?.scrollRatio || 0,
  });
}

async function handlePickNotesFolder() {
  const res = await pickNotesFolder();
  if (res.ok) {
    syncNotesFolderUI();
    await rerenderActiveMarkdownPreservingPosition();
    const notesTxt = res.noteCount === 1 ? "1 nota" : `${res.noteCount} notas`;
    toast(`Pasta “${res.name}” vinculada (${notesTxt}).`, 3200);
    return;
  }
  if (res.reason === "cancelled") return;
  if (res.reason === "unsupported") {
    toast("Este navegador não permite vincular pastas locais. Suas notas na estante continuam funcionando normalmente.", 4000);
    return;
  }
  if (res.reason === "permission-denied") {
    toast("Precisamos de permissão de leitura para acessar imagens e notas dessa pasta.", 3800);
    return;
  }
  toast("Não conseguimos abrir esta pasta agora. Tente escolher novamente.", 3600);
}

async function handleReauthNotesFolder() {
  const res = await reauthorizeNotesFolder();
  if (res.ok) {
    syncNotesFolderUI();
    await rerenderActiveMarkdownPreservingPosition();
    toast(`Acesso à pasta “${res.name}” confirmado.`, 2800);
    return;
  }
  if (res.reason === "no-folder") {
    await handlePickNotesFolder();
    return;
  }
  if (res.reason === "permission-denied") {
    toast("O acesso à pasta não foi liberado. Você pode tentar novamente quando quiser.", 3600);
    return;
  }
  toast("Não conseguimos reabrir a pasta vinculada. Tente escolher a pasta novamente.", 3600);
}

async function handleClearNotesFolder() {
  await clearNotesFolder();
  syncNotesFolderUI();
  await rerenderActiveMarkdownPreservingPosition();
  toast("Pasta de notas desvinculada. Nenhum arquivo seu foi alterado.", 3200);
}

function syncDocumentKindUI() {
  const isReflow = Boolean(S.doc?.isReflow);
  const isMarkdown = S.doc?.kind === "md";
  const isTextDoc = isTextReflowKind(S.doc?.kind);
  if (isTextDoc) S.ebookRotation = 0;
  const badge = $("docFormatBadge");
  if (badge) {
    badge.hidden = !S.doc;
    badge.textContent = S.doc ? S.doc.formatLabel || "PDF" : "";
    badge.dataset.kind = S.doc?.kind || "pdf";
  }

  if ($("pdfAdvancedOpts")) $("pdfAdvancedOpts").hidden = isReflow;
  if ($("ebookAdvancedOpts")) $("ebookAdvancedOpts").hidden = !isReflow;
  if ($("pdfComfortOpts")) $("pdfComfortOpts").hidden = isReflow;
  if ($("ebookComfortOpts")) $("ebookComfortOpts").hidden = !isReflow;
  if ($("ebookOnlyPrefsGroup")) $("ebookOnlyPrefsGroup").hidden = isTextDoc;
  if ($("prefEbookPreserveStylesRow")) $("prefEbookPreserveStylesRow").hidden = isTextDoc;
  if ($("prefEbookRotateRow")) $("prefEbookRotateRow").hidden = isTextDoc;
  if ($("optSectionMarkdown")) $("optSectionMarkdown").hidden = !isMarkdown;
  const editable = isEditableDoc(S.doc);
  if ($("optSectionEditor")) $("optSectionEditor").hidden = !editable;
  if ($("readEditBtn")) $("readEditBtn").hidden = !editable || textEditor.isEditing();
  if ($("pillEditDocBtn")) $("pillEditDocBtn").hidden = !editable;
  if ($("pdfPenOnlyOpts")) $("pdfPenOnlyOpts").hidden = isReflow;
  if ($("optSectionRec")) $("optSectionRec").hidden = isReflow;
  if ($("pillPdfModesGroup")) $("pillPdfModesGroup").hidden = isReflow;
  if ($("exportAnnotatedPdfBtn")) $("exportAnnotatedPdfBtn").hidden = isReflow;
  if ($("sidebarTabPages")) $("sidebarTabPages").hidden = isReflow;
  if ($("pillViewPdf")) $("pillViewPdf").hidden = isReflow;
  if ($("pillViewEbook")) $("pillViewEbook").hidden = !isReflow;
  if ($("pillBookInfoBtn")) $("pillBookInfoBtn").hidden = !isReflow;
  if ($("pillBookInfoLabel")) $("pillBookInfoLabel").textContent = isMarkdown ? "Sobre o documento" : "Sobre o livro";
  if ($("pillTtsBtn")) $("pillTtsBtn").hidden = !isReflow;
  if ($("statPagesLabel")) $("statPagesLabel").textContent = isMarkdown ? "Seções" : isReflow ? "Cap." : "Págs.";
  if ($("searchInput")) {
    const searchPh = isMarkdown ? "Buscar no documento…" : isReflow ? "Buscar no livro…" : "Buscar no PDF…";
    $("searchInput").placeholder = searchPh;
    $("searchInput").setAttribute("aria-label", searchPh);
  }
  if ($("annotFilterCurrentPage")) {
    $("annotFilterCurrentPage").textContent = isMarkdown ? "Doc. atual" : isReflow ? "Cap. atual" : "Pág. atual";
  }
  document.querySelectorAll("[data-annot-filter]").forEach((btn) => {
    const f = btn.dataset.annotFilter;
    if (f === "ink" || f === "shape" || f === "glyph") {
      btn.hidden = isReflow;
    }
  });
  if (isReflow && ["ink", "shape", "glyph"].includes(S.annotFilter)) {
    S.annotFilter = "all";
    document.querySelectorAll("[data-annot-filter]").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.annotFilter === "all");
    });
    annotations.renderInspectorList();
  }
  annotations.syncAnnotFilterLabel?.();

  if (isReflow && S.sidebarTab === "pages") {
    setSidebarTab("outline");
  }
  syncSidebarBookHeader();
  buildScrubberTicks();
  applyEffectivePaperForCurrentContext();
  syncNotesFolderUI();
}

function stepActivePage(delta) {
  if (!S.doc) return;
  if (S.doc.isReflow) {
    if (delta > 0) reflowReader.next();
    else reflowReader.prev();
  } else {
    reader.stepPage(delta);
  }
}

function setMode(mode) {
  if (mode !== "join" && !S.doc) {
    S.mode = mode;
    syncHomeCards();
    return;
  }
  if (S.doc?.isReflow && (mode === "extract" || CUTTING(mode))) {
    mode = "read";
  }

  S.mode = mode;
  S.showingResults = false;
  clearResultsState();
  S.outputNameTouched = false;
  setModeMenuOpen(false);
  setTopbarHidden(false);
  suppressTopbarAutoHide(300);
  syncHomeCards();

  if (mode !== "read") {
    search.close();
    annotations.setDockOpen(false);
    annotations.closeNotePopover();
    annotations.hideSelectionPopover();
    selectionLookup.close();
    readContextMenu.close();
    bookmarks.closeEditor();
  }

  const ws = $("viewWorkspace");
  if (ws) ws.dataset.mode = mode;

  const tabMode = mode === "chapters" ? "ranges" : mode;
  const meta = MODE_META[mode] || MODE_META.read;
  if ($("modeMenuLabel")) $("modeMenuLabel").textContent = meta.label;
  if ($("modeMenuIcon")) $("modeMenuIcon").innerHTML = meta.icon;

  document.querySelectorAll(".mode-menu-item[data-mode]").forEach((btn) => {
    const active = btn.dataset.mode === tabMode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-current", active ? "page" : "false");
  });

  $("orgToolbar").hidden = !(mode === "extract" || CUTTING(mode));
  $("joinToolbar").hidden = mode !== "join";
  $("splitQuickMethod").hidden = !CUTTING(mode);
  $("manualMethodBtn")?.classList.toggle("is-active", mode === "ranges");
  $("chapterMethodBtn")?.classList.toggle("is-active", mode === "chapters");
  $("chapterMethodBtn").disabled = !(S.doc && S.doc.outline.length);

  if (mode !== "read" && textEditor.isEditing()) {
    textEditor.exitToRead();
  }
  $("readerView").hidden = mode !== "read" || Boolean(S.doc?.isReflow);
  if ($("reflowView")) $("reflowView").hidden = mode !== "read" || !S.doc?.isReflow || S.editorMode !== "read";
  if ($("editorView") && mode !== "read") $("editorView").hidden = true;
  $("organizerView").hidden = !(mode === "extract" || CUTTING(mode));
  $("joinView").hidden = mode !== "join";
  $("resultsView").hidden = true;
  $("readProgressWrap").hidden = mode !== "read";

  $("paneReadSettings").hidden = mode !== "read";
  $("paneExtract").hidden = mode !== "extract";
  $("paneSplit").hidden = !CUTTING(mode);
  $("paneJoinInspector").hidden = mode !== "join";

  $("cutToolsBox").hidden = mode === "chapters";
  $("chapterSplitBox").hidden = !S.doc?.outline?.length;
  $("addCurrent").hidden = !S.doc || Boolean(S.doc.isReflow);
  $("addCurrentTop").hidden = !S.doc || Boolean(S.doc.isReflow);

  const titleMap = {
    read: "Preferências",
    extract: "Extrair páginas",
    ranges: "Dividir documento",
    chapters: "Dividir por capítulos",
    join: "Combinar arquivos",
  };
  $("inspectorTitle").textContent = titleMap[mode] || "Preferências";

  if (isMobileViewport()) {
    setInspectorOpen(false);
    setSidebarOpen(false);
  } else if (isDesktopWide()) {
    setInspectorOpen(mode !== "read");
  }

  if (!S.showingHome) {
    $("viewHome").hidden = true;
    $("viewWorkspace").hidden = false;
  }

  if (mode === "read" && S.doc) {
    if (S.doc.isReflow) {
      reflowReader.applyPreferences();
      syncReaderStatus(S.chapterIndex + 1, S.doc.pageCount);
    } else {
      reader.refreshLayoutSizes();
      setReadFitUI(S.readFit);
      reader.syncNavOverlayMode();
      syncReaderStatus(S.readPage, S.doc.pageCount);
    }
    annotations.syncDockUI();
  } else if (mode === "extract" || CUTTING(mode)) {
    organizer.ensureBuilt();
    if (mode === "chapters" && S.doc?.outline?.length && !S.cuts.size) {
      organizer.applyChapters();
    } else {
      organizer.paint();
    }
  } else if (mode === "join") {
    joiner.paint();
  }

  syncActionStates();
}

function syncHomeCards() {
  if ($("dropTitle")) {
    $("dropTitle").textContent = isMobileViewport()
      ? "Toque para abrir um livro ou PDF"
      : "Arraste um EPUB, PDF, MD ou TXT ou toque para ler";
  }
  if ($("dropSub")) {
    $("dropSub").textContent =
      "Leitura confortável, anotações de estudo e estante offline no navegador.";
  }

  const fileInput = $("fileInput");
  if (fileInput) {
    fileInput.multiple = false;
    fileInput.accept =
      ".pdf,.epub,.md,.markdown,.txt,application/pdf,application/epub+zip,text/markdown,text/plain";
  }
  const formatsEl = $("dropFormats");
  if (formatsEl) {
    formatsEl.replaceChildren(...["EPUB", "PDF", "MD", "TXT"].map((fmt) => el("span", "", fmt)));
  }
  const ctaEl = $("dropCta");
  if (ctaEl) {
    ctaEl.textContent = "Abrir livro ou documento";
  }
}

function syncActionStates() {
  const hasDoc = !!S.doc;
  const isReflow = Boolean(S.doc?.isReflow);
  const hasWork = hasDoc || S.join.length > 0;

  $("viewHome").hidden = !S.showingHome;
  $("viewWorkspace").hidden = S.showingHome;
  $("backToWork").hidden = !hasWork || !S.showingHome;
  if (hasWork) {
    const backLabel = S.doc ? `Voltar para "${S.doc.title}"` : "Voltar para Combinar PDFs";
    $("backToWork").dataset.tip = backLabel;
    $("backToWork").removeAttribute("title");
    $("backToWork").setAttribute("aria-label", backLabel);
  }

  document.querySelectorAll(".mode-menu-item[data-mode]").forEach((btn) => {
    const m = btn.dataset.mode;
    const unsupportedReflow = isReflow && (m === "extract" || m === "ranges");
    btn.disabled = (!hasDoc && m !== "join") || unsupportedReflow;
  });

  if (S.doc) {
    $("docTitle").textContent = S.doc.title;
    $("statPages").textContent = S.doc.pageCount.toLocaleString();
    $("statSize").textContent = fmtSize(S.doc.size);
    $("statToc").textContent = S.doc.outline.length ? String(S.doc.outline.length) : "0";
  } else {
    $("docTitle").textContent = "Combinar PDFs";
  }

  const extractCount = S.pages.size;
  const runExtract = $("runExtract");
  if (runExtract) {
    runExtract.textContent = extractCount
      ? `Extrair ${extractCount.toLocaleString()} ${extractCount === 1 ? "página" : "páginas"}`
      : "Extrair páginas";
    runExtract.disabled = !hasDoc || !extractCount || S.isRunning;
  }

  const segCount = segments().length;
  const runSplit = $("runSplit");
  if (runSplit) {
    runSplit.textContent = `Dividir em ${segCount} arquivo${segCount === 1 ? "" : "s"}`;
    runSplit.disabled = !hasDoc || !segCount || S.isRunning;
  }

  const runJoin = $("runJoin");
  if (runJoin) {
    runJoin.textContent = `Juntar ${S.join.length} arquivos`;
    runJoin.disabled = S.join.length < 2 || S.isRunning;
  }

  syncBottomPill();
  syncBrowserChromeColor();
}

function clearResultsState() {
  for (const url of activeResultUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  activeResultUrls = [];
  $("resultList")?.replaceChildren();
  if ($("joinOutputs")) $("joinOutputs").onclick = null;
}

function showHome({ fromHistory = false, bypassEditorGuard = false } = {}) {
  if (!bypassEditorGuard && !fromHistory && textEditor.isDirty()) {
    textEditor.guardNavigation().then((ok) => {
      if (ok) showHome({ fromHistory, bypassEditorGuard: true });
    });
    return;
  }
  if (pwa.applyPendingUpdateIfIdle()) {
    return;
  }
  textEditor.teardown();
  if (isFullscreenMode) toggleFullscreenMode(false);
  S.showingHome = true;
  S.showingResults = false;
  clearResultsState();
  palette.close();
  search.close();
  annotations.closeNotePopover();
  annotations.hideSelectionPopover();
  selectionLookup.close();
  readContextMenu.close();
  annotations.setDockOpen(false);
  bookmarks.closeEditor();
  ttsReader.close();
  reflowReader.closeFootnotePopover();
  reflowReader.closePageNotesPopover();
  setModeMenuOpen(false);
  setHomeAppearanceOpen(false);
  setPillPopover(null);
  closeExportHubModal();
  hideFinishFeedback();
  setSidebarOpen(false);
  setInspectorOpen(false);
  setTopbarHidden(false);
  library.closeRemoveModal();
  applyEffectivePaperForCurrentContext();
  if ($("largeWarning") && !$("largeWarning").hidden) {
    decideLargeFile(false);
  }
  library.renderShelf();
  syncHomeCards();
  syncActionStates();
  if (!fromHistory) {
    leaveAppHistoryEntry();
  }
}

function showWorkspace({ fromHistory = false } = {}) {
  S.showingHome = false;
  S.showingResults = false;
  setHomeAppearanceOpen(false);
  setTopbarHidden(false);
  syncActionStates();
  if (!fromHistory) {
    enterAppHistoryEntry();
  }
}

function confirmStorageAction({
  title = "Confirmar ação:",
  fileName = "",
  fileSizeText = "",
  body = "Deseja continuar?",
  confirmLabel = "Continuar",
  cancelLabel = "Cancelar",
} = {}) {
  if (resolveLargeWarning) resolveLargeWarning(false);
  if ($("largeWarningHeading")) $("largeWarningHeading").textContent = title;
  if ($("largeFileName")) $("largeFileName").textContent = fileName;
  if ($("largeFileSize")) $("largeFileSize").textContent = fileSizeText ? `(${fileSizeText})` : "";
  if ($("largeWarningBody")) $("largeWarningBody").textContent = body;
  if ($("continueLarge")) $("continueLarge").textContent = confirmLabel;
  if ($("cancelLarge")) $("cancelLarge").textContent = cancelLabel;
  $("largeWarning").hidden = false;
  requestAnimationFrame(() => $("cancelLarge")?.focus());
  return new Promise((resolve) => {
    resolveLargeWarning = resolve;
  });
}

function decideLargeFile(proceed) {
  const resolve = resolveLargeWarning;
  resolveLargeWarning = null;
  $("largeWarning").hidden = true;
  resolve?.(proceed);
}

async function promptAutoCacheConfirmIfNeeded(file, libRes) {
  if (!libRes?.needsCacheConfirm || !libRes.cacheImpact || !file) return;
  const impact = libRes.cacheImpact;
  const evictCount = impact.evictedItems.length;
  const evictMsg =
    evictCount > 0
      ? ` Isso apagará ${evictCount} ${evictCount === 1 ? "arquivo antigo" : "arquivos antigos"} (${fmtSize(impact.evictedBytes)}) do cache local (suas anotações e progresso continuam salvos).`
      : " Suas anotações e progresso já são salvos automaticamente sem precisar copiar o arquivo.";
  const reasonLead = impact.exceedsSingleAutoCap
    ? "Este arquivo é grande para salvamento automático silencioso."
    : "O cache local está próximo do limite configurado.";
  const keep = await confirmStorageAction({
    title: "Manter cópia offline:",
    fileName: file.name,
    fileSizeText: fmtSize(file.size),
    body: `${reasonLead} Deseja manter uma cópia offline no navegador?${evictMsg}`,
    confirmLabel: "Manter cópia offline",
    cancelLabel: "Ler sem copiar",
  });
  if (keep) {
    const res = await library.saveEntryFileCache(libRes.entryKey, file, { pinned: false });
    if (res.ok) {
      toast("Cópia salva no armazenamento local.", 2200);
    } else {
      toast("Não foi possível salvar a cópia no armazenamento local.", 2800);
    }
  }
}

async function openPrimaryFile(file, { forceRead = false, targetMode = null, skipLibrary = false } = {}) {
  if (!(await textEditor.guardNavigation())) {
    return false;
  }
  setHomeAppearanceOpen(false);
  const isMd = MarkdownDocumentAdapter.canHandle(file);
  const isEbook = isMd || EbookDocumentAdapter.canHandle(file);
  try {
    showAppLoader(isMd ? "Abrindo documento Markdown…" : isEbook ? "Abrindo livro…" : "Abrindo PDF…", 90);

    if (isEbook) {
      const adapter = isMd
        ? await new MarkdownDocumentAdapter().open(file)
        : await new EbookDocumentAdapter().open(file);
      if (skipLibrary) adapter.isBuiltInGuide = true;
      const prevDoc = S.doc;
      reader.teardown();
      reflowReader.clear();
      organizer.teardown();
      teardownSidebarThumbs();
      prevDoc?.dispose?.();

      S.doc = adapter;
      S.chapterIndex = 0;
      S.ebookRotation = 0;
      S.readPage = 1;
      S.annotTool = "select";
      S.cuts.clear();
      S.names.clear();
      S.pages.clear();
      S.pageOrder = [];
      S.pageRotations.clear();
      S.outputNameTouched = false;
      S.showingHome = false;
      S.showingResults = false;

      await annotations.loadForDoc(adapter);
      await bookmarks.loadForDoc(adapter);
      search.clearForDoc();
      selectionLookup.close();
      readContextMenu.close();
      lastHasMarginComments = S.annotations.some((a) => a.type === "note" || !!a.comment);
      const savedReading = await idbLoadReadingState(adapter);

      paintSidebarOutline();
      bookmarks.paintSidebarList();
      setSidebarTab("outline");
      syncDocumentKindUI();
      setMode("read");
      reflowReader.open(adapter, savedReading);
      if (isEditableDoc(adapter)) {
        await textEditor.openForDoc(adapter);
      } else {
        textEditor.teardown();
      }
      bookmarks.syncButtons();
      if (skipLibrary) {
        library.syncCurrentDocPinUI();
      } else {
        await library.recordOpenedDocument(adapter, getCurrentDocProgress());
      }
      syncSidebarBookHeader();

      setTopbarHidden(false);
      enterAppHistoryEntry();
      if (!forceRead && (targetMode === "extract" || targetMode === "ranges")) {
        toast("Utilitários PDF funcionam apenas com PDF — abri o arquivo no leitor.", 3400);
      } else if (savedReading?.chapterIndex > 0) {
        toast(`Retomando do capítulo ${savedReading.chapterIndex + 1}`, 2600);
      } else {
        hideToast();
      }
      return true;
    }

    const adapter = await PdfDocumentAdapter.open(file, { onPassword: requestPdfPassword });
    const prevDoc = S.doc;
    textEditor.teardown();
    reader.teardown();
    reflowReader.clear();
    organizer.teardown();
    teardownSidebarThumbs();
    prevDoc?.dispose?.();

    S.doc = adapter;
    S.chapterIndex = 0;
    S.pdfRotation = 0;
    S.readPage = 1;
    syncPdfRotationUI();
    closeNativePdfNotePopover();
    syncJumpBackUI([]);
    S.cuts.clear();
    S.names.clear();
    S.pages.clear();
    S.pageOrder = [];
    S.pageRotations.clear();
    S.outputNameTouched = false;
    S.showingHome = false;
    S.showingResults = false;

    await annotations.loadForDoc(adapter);
    await bookmarks.loadForDoc(adapter);
    search.clearForDoc();
    selectionLookup.close();
    readContextMenu.close();
    lastHasMarginComments = S.annotations.some((a) => a.type === "note" || !!a.comment);
    const savedReading = await idbLoadReadingState(adapter);
    const resumePage =
      savedReading?.page > 1 && savedReading.page <= adapter.pageCount ? savedReading.page : 1;
    S.readPage = resumePage;

    paintSidebarOutline();
    bookmarks.paintSidebarList();
    if ($("sidebarPagesCount")) $("sidebarPagesCount").textContent = String(adapter.pageCount);
    setSidebarTab(adapter.outline.length ? "outline" : "pages");
    syncDocumentKindUI();
    organizer.fillBookmarkLevels();

    const nextMode = forceRead ? "read" : targetMode || (S.mode === "join" ? "read" : S.mode);
    setMode(nextMode);
    setTopbarHidden(false);
    enterAppHistoryEntry();
    await reader.mountDocument(adapter);
    setReadFitUI(S.readFit);
    bookmarks.syncButtons();
    const libRes = await library.recordOpenedDocument(adapter, getCurrentDocProgress());
    syncSidebarBookHeader();
    if (resumePage > 1) {
      toast(`Retomando da página ${resumePage}`, 2600);
    } else if (libRes?.skippedOversized) {
      toast(
        `Abri "${adapter.name}" para leitura direta sem copiar (${fmtSize(adapter.size)} passa do espaço reservado de ${libRes.budgetMb} MB). Suas anotações continuam salvas normalmente.`,
        4000,
      );
    } else {
      hideToast();
    }
    if (libRes?.needsCacheConfirm) {
      queueMicrotask(() => {
        promptAutoCacheConfirmIfNeeded(file, libRes);
      });
    }
    return true;
  } catch (err) {
    if (err instanceof PdfPasswordCancelledError || err?.name === "PdfPasswordCancelledError") {
      return false;
    }
    toast(reportFriendlyError("open", err));
    return false;
  } finally {
    hideAppLoader();
  }
}

async function queueJoinPdf(file) {
  try {
    showAppLoader(`Carregando ${file.name}…`, 90);
    const entry = await PdfDocumentAdapter.inspectForJoin(file, { onPassword: requestPdfPassword });
    const exists = S.join.some((x) => x.name === entry.name && x.size === entry.size);
    if (exists) {
      toast(`${entry.name} já está na lista.`);
      return false;
    }
    S.join.push(entry);
    S.showingHome = false;
    S.showingResults = false;
    joiner.paint();
    setMode("join");
    enterAppHistoryEntry();
    hideToast();
    return true;
  } catch (err) {
    if (err instanceof PdfPasswordCancelledError || err?.name === "PdfPasswordCancelledError") {
      return false;
    }
    toast(reportFriendlyError("open", err));
    return false;
  } finally {
    hideAppLoader();
  }
}

async function importMultipleFilesToShelf(files) {
  let added = 0;
  let failed = 0;
  const total = files.length;
  showAppLoader(`Importando 1 de ${total}…`);
  try {
    for (let i = 0; i < total; i++) {
      const file = files[i];
      showAppLoader(`Importando ${i + 1} de ${total}: ${file.name}`);
      let adapter = null;
      try {
        adapter = MarkdownDocumentAdapter.canHandle(file)
          ? await new MarkdownDocumentAdapter().open(file)
          : EbookDocumentAdapter.canHandle(file)
            ? await EbookDocumentAdapter.open(file)
            : await PdfDocumentAdapter.open(file);
        const progressLabel = adapter.isReflow
          ? `Cap. 1 de ${Math.max(1, adapter.chapters?.length || 1)}`
          : `Pág. 1 de ${Math.max(1, adapter.pageCount || 1)}`;
        await library.recordOpenedDocument(adapter, {
          progressPct: 0,
          progressLabel,
          annotCount: 0,
        });
        added++;
      } catch (err) {
        console.warn("[Releaf] Falha ao importar arquivo em lote:", file.name, err);
        failed++;
      } finally {
        adapter?.dispose?.();
      }
    }
    await library.refresh();
  } finally {
    hideAppLoader();
  }
  if (added > 0 && failed === 0) {
    toast(`${added} ${added === 1 ? "arquivo adicionado" : "arquivos adicionados"} à Estante.`, 3200);
  } else if (added > 0) {
    toast(`${added} de ${total} adicionados à Estante (${failed} não puderam ser importados).`, 4000);
  } else {
    toast("Não foi possível importar os arquivos selecionados.", 3600);
  }
}

async function handleFiles(files, source = "default") {
  if (!files.length) return;
  const effectiveTask =
    source === "join" || source === "extract" || source === "ranges"
      ? source
      : source === "read"
        ? "read"
        : S.showingHome
          ? S.homeTask
          : S.mode;
  const isJoin = effectiveTask === "join";
  if (isJoin) {
    const pdfs = files.filter((f) => isPdfFile(f));
    if (!pdfs.length) {
      toast("O modo Juntar aceita apenas arquivos PDF.");
      return;
    }
    for (const file of pdfs) {
      await queueJoinPdf(file);
    }
    return;
  }
  const supported = files.filter(
    (f) => isPdfFile(f) || MarkdownDocumentAdapter.canHandle(f) || EbookDocumentAdapter.canHandle(f)
  );
  if (!supported.length) {
    toast("Selecione um arquivo PDF, EPUB, Markdown (.md) ou TXT válido.");
    return;
  }
  if (supported.length > 1 && effectiveTask !== "extract" && effectiveTask !== "ranges") {
    await importMultipleFilesToShelf(supported);
    return;
  }
  await openPrimaryFile(supported[0], {
    forceRead: source === "read",
    targetMode: effectiveTask === "extract" || effectiveTask === "ranges" ? effectiveTask : "read",
  });
  if (supported.length > 1) {
    toast(`Abri ${supported[0].name}. Para combinar PDFs, use Juntar.`);
  }
}

function openFilePicker(purpose = "default") {
  pickerPurpose = purpose;
  setModeMenuOpen(false);
  const activeTask =
    purpose === "join" || purpose === "extract" || purpose === "ranges"
      ? purpose
      : purpose === "read"
        ? "read"
        : S.showingHome
          ? S.homeTask
          : S.mode;
  const isJoin = activeTask === "join";
  const allowMultiple = isJoin || activeTask === "read";
  const pdfOnly = isJoin || activeTask === "extract" || activeTask === "ranges";

  const triggerLegacyInput = () => {
    const input = $("fileInput");
    if (!input) return;
    input.multiple = allowMultiple;
    input.accept = pdfOnly
      ? "application/pdf,.pdf"
      : ".pdf,.epub,.md,.markdown,.txt,application/pdf,application/epub+zip,text/markdown,text/plain";
    input.click();
  };

  if (!supportsFileSystemAccess()) {
    triggerLegacyInput();
    return;
  }

  pickFilesWithSource({ multiple: allowMultiple, pdfOnly }).then((res) => {
    if (!res.supported) {
      triggerLegacyInput();
      return;
    }
    pickerPurpose = "default";
    if (!res.cancelled && res.files.length) {
      handleFiles(res.files, purpose);
    }
  });
}

function setProgress(done, total, label) {
  const wrap = $("workProgress");
  if (!wrap) return;
  wrap.hidden = false;
  $("progressFill").style.width = `${total ? (done / total) * 100 : 0}%`;
  $("progressLabel").textContent = label || `${done} / ${total}`;
}

function clearProgress() {
  const wrap = $("workProgress");
  if (wrap) wrap.hidden = true;
}

async function executeJob() {
  if (S.isRunning) return;
  const maxWasm32Bytes = 0xffffffff;
  if ((S.mode === "extract" || CUTTING(S.mode)) && S.doc && (S.doc.size || 0) > maxWasm32Bytes) {
    toast("Arquivos acima de 4 GB excedem o limite de edição no navegador.", 4200);
    return;
  }
  if (S.mode === "join") {
    const totalJoinBytes = S.join.reduce((acc, it) => acc + (it.size || 0), 0);
    if (totalJoinBytes > 450 * 1024 * 1024) {
      toast(
        `Os PDFs selecionados somam ${fmtSize(totalJoinBytes)} e excedem o limite seguro de junção no navegador (450 MB). Extraia ou divida as partes necessárias antes de juntar.`,
        4200,
      );
      return;
    }
  }
  S.isRunning = true;
  syncActionStates();
  const outputs = [];

  try {
    showAppLoader("Processando PDF…", 100);
    if (S.mode === "extract" && S.doc) {
      const pages = selectedPages();
      if (!pages.length) return;
      const result = await S.doc.extractPages(pages, $("extractFileName").value, setProgress, {
        rotations: S.pageRotations,
      });
      outputs.push(result);
    } else if (CUTTING(S.mode) && S.doc) {
      const segs = segments();
      const files = await S.doc.splitSegments(segs, $("template").value, setProgress);
      outputs.push(...files);
    } else if (S.mode === "join") {
      const merged = await PdfDocumentAdapter.mergeDocuments(
        S.join,
        $("joinFileName").value,
        setProgress
      );
      outputs.push(merged);
    }

    clearProgress();
    for (const file of outputs) {
      await saveOutputFile(file);
    }
    showResults(outputs);
    toast(`Pronto: ${outputs.length} PDF${outputs.length === 1 ? "" : "s"} gerado${outputs.length === 1 ? "" : "s"}.`);
  } catch (err) {
    clearProgress();
    toast(reportFriendlyError("process-pdf", err));
  } finally {
    hideAppLoader();
    S.isRunning = false;
    syncActionStates();
  }
}

function showResults(files) {
  clearResultsState();
  S.showingResults = true;
  $("readerView").hidden = true;
  $("organizerView").hidden = true;
  $("joinView").hidden = true;
  $("resultsView").hidden = false;
  setPillPopover(null);
  syncActionStates();

  const list = $("resultList");
  list.replaceChildren();
  $("joinOutputs").hidden = !(CUTTING(S.mode) && files.length > 1);
  $("resultsWhere").textContent =
    "Download iniciado no navegador. Você também pode baixar novamente abaixo:";

  for (const file of files) {
    const blob = file.blob || new Blob([file.bytes], { type: "application/pdf" });
    const li = el("li", "result-item");
    li.append(
      el("span", "result-name", file.name),
      el("span", "result-meta", `${file.pages} págs. · ${fmtSize(blob.size)}`)
    );
    const link = el("a", "result-dl", "Baixar novamente");
    const url = URL.createObjectURL(blob);
    activeResultUrls.push(url);
    link.href = url;
    link.download = file.name;
    li.appendChild(link);
    list.appendChild(li);
  }

  $("joinOutputs").onclick = async () => {
    const wrapped = [];
    for (const f of files) {
      const payload = f.blob || f.bytes;
      const fakeFile = new File([payload], f.name, { type: "application/pdf" });
      const entry = await PdfDocumentAdapter.inspectForJoin(fakeFile);
      wrapped.push(entry);
    }
    clearResultsState();
    S.join = wrapped;
    S.showingResults = false;
    joiner.paint();
    setMode("join");
  };
}

function bindReadTopbarAutoHide() {
  const tracks = [
    { el: $("readerScroll"), isEbook: false },
    { el: $("reflowViewport"), isEbook: true },
  ];
  for (const track of tracks) {
    if (!track.el) continue;
    const state = { lastTop: track.el.scrollTop || 0, downAccum: 0, upAccum: 0 };
    track.el.addEventListener(
      "scroll",
      () => {
        if (track.isEbook && isEbookPaged()) return;
        if (!track.isEbook && (reader.pinchState || reader.isZooming)) {
          state.lastTop = track.el.scrollTop;
          return;
        }
        if (S.mode !== "read" || S.topbarPinned || !S.doc || S.showingHome || S.showingResults) {
          state.lastTop = track.el.scrollTop;
          return;
        }
        const st = track.el.scrollTop;
        if (st <= 16) {
          state.lastTop = st;
          state.downAccum = 0;
          state.upAccum = 0;
          setTopbarHidden(false);
          return;
        }
        if (performance.now() < suppressTopbarUntil) {
          state.lastTop = st;
          return;
        }
        const maxScroll = Math.max(0, track.el.scrollHeight - track.el.clientHeight);
        if (maxScroll > 0 && st >= maxScroll - 2) {
          state.lastTop = st;
          return;
        }
        const dy = st - state.lastTop;
        state.lastTop = st;
        if (Math.abs(dy) < 2) return;
        if (dy > 0) {
          state.upAccum = 0;
          state.downAccum += dy;
          if (st > 48 && state.downAccum >= 28) {
            setTopbarHidden(true);
            state.downAccum = 0;
          }
        } else {
          state.downAccum = 0;
          state.upAccum += -dy;
          if (state.upAccum >= 14) {
            setTopbarHidden(false);
            state.upAccum = 0;
          }
        }
      },
      { passive: true },
    );
  }
}

function bindReadingScrubber() {
  const wrap = $("readProgressWrap");
  const range = $("readScrubberRange");
  const tooltip = $("scrubberTooltip");
  const progressBar = $("readProgressBar");
  if (range) {
    const updateTooltip = () => {
      if (!S.doc || !tooltip) return;
      const val = Number(range.value) || 0;
      let pct = 0;
      if (S.doc.isReflow) {
        pct = clamp(val, 0, 100);
        const { chapterIndex: chIdx, scrollRatio } = computeReflowScrollTarget(
          pct,
          S.doc.chapters,
          S.doc.totalWords,
        );
        const chapTitle = getCurrentChapterTitle(chIdx);
        const loadedText = S.doc.chapters?.[chIdx]?.text;
        const snippet = typeof loadedText === "string"
          ? extractReflowScrubberSnippet(loadedText, scrollRatio, 54)
          : "";
        const head = chapTitle ? `${Math.round(pct)}% · ${chapTitle}` : `${Math.round(pct)}%`;
        tooltip.textContent = snippet ? `${head}\n“${snippet}”` : head;
      } else {
        const total = Math.max(1, S.doc.pageCount || 1);
        const page = clamp(Math.round(val), 1, total);
        pct = total > 1 ? ((page - 1) / (total - 1)) * 100 : 100;
        const chap = getCurrentChapterTitle(page);
        tooltip.textContent = chap && chap !== S.doc.title ? `Pág. ${page} · ${chap}` : `Página ${page} de ${total}`;
      }
      const pctStr = `${clamp(pct, 0, 100).toFixed(2)}%`;
      range.style.setProperty("--scrubber-pct", pctStr);
      if (progressBar) progressBar.style.width = pctStr;
      tooltip.style.left = `clamp(68px, ${pctStr}, calc(100% - 68px))`;
      tooltip.hidden = false;
    };
    range.addEventListener("input", () => {
      isScrubberDragging = true;
      wrap?.classList.add("is-scrubbing");
      updateTooltip();
    });
    const finishDrag = () => {
      if (!isScrubberDragging) return;
      isScrubberDragging = false;
      wrap?.classList.remove("is-scrubbing");
      if (tooltip) tooltip.hidden = true;
    };
    range.addEventListener("change", async () => {
      const val = Number(range.value) || 0;
      finishDrag();
      if (!S.doc) return;
      if (S.doc.isReflow) {
        const pct = clamp(val, 0, 100);
        const curMetrics = reflowReader.getReadingMetrics();
        const shouldRecordJump = Math.abs(pct - curMetrics.bookPct) >= 4;
        const { chapterIndex: targetCh, scrollRatio } = computeReflowScrollTarget(
          pct,
          S.doc.chapters,
          S.doc.totalWords,
        );
        await reflowReader.goToChapter(targetCh, "", {
          scrollRatio,
          recordJump: shouldRecordJump,
          smooth: true,
        });
        syncReaderStatus(targetCh + 1, S.doc.pageCount);
      } else {
        const total = Math.max(1, S.doc.pageCount || 1);
        reader.goToPage(clamp(Math.round(val), 1, total));
      }
    });
    range.addEventListener("pointercancel", finishDrag);
    range.addEventListener("blur", finishDrag);
  }

  $("readStatusBtn")?.addEventListener("click", () => {
    if (!S.doc) return;
    if (S.doc.isReflow) {
      setPillPopover(null);
      toggleSidebarTab("outline");
    } else {
      setPillPopover($("pillJumpPopover")?.hidden ? "jump" : null);
    }
  });
}

function bindCenterTapToggle() {
  const stage = $("stage");
  const ws = $("viewWorkspace");
  if (stage) {
    let downInfo = null;
    stage.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0 || !e.isPrimary) {
          downInfo = null;
          return;
        }
        if (S.mode !== "read" || !S.doc || S.topbarPinned || S.showingHome || S.showingResults) {
          downInfo = null;
          return;
        }
        if (S.annotTool !== "select") {
          downInfo = null;
          return;
        }
        if (
          e.target.closest(
            "a, button, input, textarea, select, label, [role='button'], .annot-popover, .selection-popover, .footnote-popover, .read-progress-track, .annot-dock, .pill-popover, .reader-nav-overlay, .annot-note-pin, .annot-comment-badge, .page-bookmark-ribbon, .bookmark-popover",
          )
        ) {
          downInfo = null;
          return;
        }
        const anyPopoverOpen =
          ($("pillViewPopover") && !$("pillViewPopover").hidden) ||
          ($("pillMorePopover") && !$("pillMorePopover").hidden) ||
          ($("pillJumpPopover") && !$("pillJumpPopover").hidden) ||
          ($("annotPopover") && !$("annotPopover").hidden) ||
          ($("bookmarkPopover") && !$("bookmarkPopover").hidden) ||
          ($("selectionPopover") && !$("selectionPopover").hidden) ||
          (reflowReader.footnotePopover && !reflowReader.footnotePopover.hidden);
        if (anyPopoverOpen) {
          downInfo = null;
          return;
        }
        downInfo = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          t: performance.now(),
          hadSel: Boolean(window.getSelection()?.toString().trim()),
        };
      },
      { passive: true },
    );

    stage.addEventListener(
      "pointerup",
      (e) => {
        if (!downInfo || e.pointerId !== downInfo.pointerId) return;
        const info = downInfo;
        downInfo = null;
        if (performance.now() - info.t > 400) return;
        if (Math.hypot(e.clientX - info.x, e.clientY - info.y) > 8) return;
        if (S.mode !== "read" || !S.doc || S.topbarPinned || S.annotTool !== "select") return;
        if (info.hadSel || window.getSelection()?.toString().trim()) return;
        const rect = stage.getBoundingClientRect();
        if (rect.width <= 0) return;
        const relX = (e.clientX - rect.left) / rect.width;
        const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
        const axisPos = S.doc.isReflow ? mapRotatedAxis(relX, relY, S.ebookRotation || 0) : relX;
        const isContinuous = S.doc.isReflow
          ? !isEbookPaged()
          : reader.effectiveLayout() === "continuous";
        if (!isContinuous && (axisPos < 0.22 || axisPos > 0.78)) return;
        cancelCenterTapToggle();
        if (!S.doc.isReflow) {
          centerTapTimer = setTimeout(() => {
            centerTapTimer = null;
            if (S.mode !== "read" || !S.doc || S.topbarPinned || S.annotTool !== "select") return;
            suppressTopbarAutoHide(350);
            setTopbarHidden(!topbarHidden);
          }, 260);
          return;
        }
        suppressTopbarAutoHide(350);
        setTopbarHidden(!topbarHidden);
      },
      { passive: true },
    );

    stage.addEventListener("pointercancel", () => {
      downInfo = null;
    });
  }

  if (ws) {
    ws.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType !== "mouse") return;
        if (S.mode !== "read" || S.topbarPinned || !S.doc || S.showingHome || S.showingResults) return;
        if (!topbarHidden) return;
        if (e.clientY <= 44) {
          suppressTopbarAutoHide(600);
          setTopbarHidden(false);
        }
      },
      { passive: true },
    );
  }
}

function bindEvents() {
  bindReadTopbarAutoHide();
  bindReadingScrubber();
  bindCenterTapToggle();
  syncTheme(S.theme);
  $("homeThemeBtn").onclick = (e) => {
    e.stopPropagation();
    setHomeAppearanceOpen($("homeAppearancePopover")?.hidden);
  };
  document.addEventListener("pointerdown", (e) => {
    const pop = $("homeAppearancePopover");
    if (!pop || pop.hidden) return;
    if (e.target.closest("#homeAppearanceWrap")) return;
    setHomeAppearanceOpen(false);
  });
  $("themeCycleBtn").onclick = () => cycleTheme();
  document.querySelectorAll("[data-theme-pick]").forEach((btn) => {
    btn.onclick = () => syncTheme(btn.dataset.themePick);
  });
  syncAccent(S.accent);
  document.querySelectorAll("[data-accent-pick]").forEach((btn) => {
    btn.onclick = () => syncAccent(btn.dataset.accentPick);
  });

  syncPaperSelectors(S.paper);
  document.querySelectorAll("[data-paper-choice]").forEach((btn) => {
    btn.onclick = () => setPaper(btn.dataset.paperChoice);
  });
  const onPaperInkInput = (e) => setPaperInk(e.target.value);
  $("homePaperInkRange")?.addEventListener("input", onPaperInkInput);
  $("pillPaperInkRange")?.addEventListener("input", onPaperInkInput);
  $("settingsPaperInkRange")?.addEventListener("input", onPaperInkInput);
  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
    syncBrowserChromeColor();
  });

  $("homeOpenBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setHomeOpenMenuOpen($("homeOpenPopover")?.hidden);
  });
  $("openSourceLocalBtn")?.addEventListener("click", () => {
    setHomeOpenMenuOpen(false);
    S.homeTask = "read";
    openFilePicker("default");
  });
  $("homeCloudBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setHomeCloudOpen($("homeCloudPopover")?.hidden);
  });
  $("libSettingsBtn")?.addEventListener("click", () => {
    closeHomePopovers();
  });
  syncInstallUI();
  $("homeInstallBtn")?.addEventListener("click", () => {
    pwa.promptInstall();
  });
  $("homeInstallDismissBtn")?.addEventListener("click", () => {
    savePref(INSTALL_DISMISS_KEY, "1");
    syncInstallUI();
  });
  $("settingsInstallBtn")?.addEventListener("click", () => {
    $("libSettingsCloseBtn")?.click();
    pwa.promptInstall();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!$("homeOpenPopover")?.hidden && !e.target.closest("#homeOpenWrap")) {
      setHomeOpenMenuOpen(false);
    }
    if (!$("homeCloudPopover")?.hidden && !e.target.closest("#homeCloudWrap")) {
      setHomeCloudOpen(false);
    }
  });

  const cloudUI = initCloudUI({
    library,
    annotations,
    bookmarks,
    reader,
    reflowReader,
    onHandleFiles: (files, source) => handleFiles(files, source),
    confirmStorageAction,
    closeHomePopovers,
    setHomeCloudOpen,
    paintSidebarThumbBadges,
    syncActionStates,
    getLastHasMarginComments: () => lastHasMarginComments,
    setLastHasMarginComments: (val) => {
      lastHasMarginComments = val;
    },
  });
  scheduleCloudAutoSync = cloudUI.scheduleAutoSync;
  handleDocumentOpenedForCloud = cloudUI.handleDocumentOpened;
  handleManualCloudUpload = cloudUI.handleManualUpload;
  handleManualCloudRemove = cloudUI.handleManualRemove;
  handleOpenStorageGuide = cloudUI.openStorageGuideModal;
  onCloudPopoverOpened = cloudUI.onPopoverOpened;

  const drop = $("drop");
  const fileInput = $("fileInput");
  fileInput.onchange = () => {
    const files = [...fileInput.files];
    fileInput.value = "";
    const purpose = pickerPurpose;
    pickerPurpose = "default";
    handleFiles(files, purpose);
  };
  fileInput?.addEventListener("cancel", () => {
    pickerPurpose = "default";
  });

  drop?.addEventListener("click", (e) => {
    pickerPurpose = "default";
    syncHomeCards();
    if (supportsFileSystemAccess()) {
      e.preventDefault();
      openFilePicker("default");
    }
  });
  drop?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openFilePicker();
    }
  });

  const homeView = $("viewHome");
  let homeDragDepth = 0;
  const hasDraggedFiles = (e) => e.dataTransfer?.types && [...e.dataTransfer.types].includes("Files");
  const resetHomeDrag = () => {
    homeDragDepth = 0;
    homeView?.classList.remove("is-drag-active");
    drop?.classList.remove("is-hot");
  };
  homeView?.addEventListener("dragenter", (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    homeDragDepth++;
    homeView.classList.add("is-drag-active");
    drop?.classList.add("is-hot");
  });
  homeView?.addEventListener("dragover", (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  homeView?.addEventListener("dragleave", (e) => {
    homeDragDepth = Math.max(0, homeDragDepth - 1);
    if (!e.relatedTarget || homeDragDepth <= 0) {
      resetHomeDrag();
    }
  });
  homeView?.addEventListener("drop", async (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    resetHomeDrag();
    const files = await extractDroppedEntries(e.dataTransfer);
    handleFiles(files, "default");
  });
  window.addEventListener("dragend", resetHomeDrag);
  window.addEventListener("blur", resetHomeDrag);

  const wsView = $("viewWorkspace");
  let wsDragDepth = 0;
  const resetWsDrag = () => {
    wsDragDepth = 0;
    wsView?.classList.remove("is-drag-active");
  };
  wsView?.addEventListener("dragenter", (e) => {
    if (!hasDraggedFiles(e) || e.target.closest("#joinDrop")) return;
    e.preventDefault();
    wsDragDepth++;
    wsView.classList.add("is-drag-active");
  });
  wsView?.addEventListener("dragover", (e) => {
    if (!hasDraggedFiles(e) || e.target.closest("#joinDrop")) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  wsView?.addEventListener("dragleave", (e) => {
    if (e.target.closest("#joinDrop")) return;
    wsDragDepth = Math.max(0, wsDragDepth - 1);
    if (!e.relatedTarget || wsDragDepth <= 0) {
      resetWsDrag();
    }
  });
  wsView?.addEventListener("drop", async (e) => {
    if (!hasDraggedFiles(e) || e.target.closest("#joinDrop")) return;
    e.preventDefault();
    resetWsDrag();
    const dropped = await extractDroppedEntries(e.dataTransfer);
    const allPdfs = dropped.length > 1 && dropped.every((f) => isPdfFile(f));
    handleFiles(dropped, S.mode === "join" || allPdfs ? "join" : "read");
  });
  window.addEventListener("dragend", resetWsDrag);
  window.addEventListener("blur", resetWsDrag);

  window.addEventListener("paste", (e) => {
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        active.isContentEditable)
    ) {
      return;
    }
    const pasted = [...(e.clipboardData?.files || [])];
    if (!pasted.length) return;
    const supported = pasted.filter(
      (f) => isPdfFile(f) || MarkdownDocumentAdapter.canHandle(f) || EbookDocumentAdapter.canHandle(f)
    );
    if (!supported.length) return;
    e.preventDefault();
    const allPdfs = supported.length > 1 && supported.every((f) => isPdfFile(f));
    handleFiles(supported, allPdfs ? "join" : "read");
  });

  const joinDrop = $("joinDrop");
  ["dragenter", "dragover"].forEach((evt) => {
    joinDrop.addEventListener(evt, (e) => {
      e.preventDefault();
      joinDrop.classList.add("is-hot");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    joinDrop.addEventListener(evt, () => joinDrop.classList.remove("is-hot"));
  });
  joinDrop.addEventListener("drop", async (e) => {
    e.preventDefault();
    const files = await extractDroppedEntries(e.dataTransfer);
    handleFiles(files, "join");
  });
  joinDrop.onclick = () => openFilePicker("join");

  $("continueLarge").onclick = () => decideLargeFile(true);
  $("cancelLarge").onclick = () => decideLargeFile(false);
  $("largeWarning")?.addEventListener("click", (e) => {
    if (e.target === $("largeWarning")) decideLargeFile(false);
  });
  $("backToWork").onclick = () => showWorkspace();

  // Mode Switcher Dropdown & Inspector Quick Actions
  $("modeMenuBtn").onclick = (e) => {
    e.stopPropagation();
    setModeMenuOpen($("modeMenuPopover").hidden);
  };
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#modeMenuWrap")) {
      setModeMenuOpen(false);
    }
  });
  document.querySelectorAll(".mode-menu-item[data-mode]").forEach((btn) => {
    btn.onclick = () => setMode(btn.dataset.mode);
  });
  $("wsHomeBtn")?.addEventListener("click", () => showHome());
  $("menuOpenFileBtn").onclick = () => openFilePicker("default");
  $("readEditBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    textEditor.enterEdit();
  });
  $("pillEditDocBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    textEditor.enterEdit();
  });
  $("pillEdBackToReadBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    textEditor.exitToRead();
  });
  $("pillEdFindBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    if (textEditor.view && textEditor.cm?.openSearchPanel) {
      textEditor.cm.openSearchPanel(textEditor.view);
    }
  });
  $("pillEdSaveBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    textEditor.save();
  });
  $("pillEdDownloadBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    textEditor.downloadCopy();
  });
  $("pillEdPrefsBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setInspectorOpen(true);
    const sec = $("optSectionEditor");
    if (sec) {
      sec.open = true;
      requestAnimationFrame(() => sec.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    }
  });
  wireNewNoteModal();

  $("wsSidebarBtn")?.addEventListener("click", () => setSidebarOpen(!S.sidebarOpen));
  $("sidebarCloseBtn")?.addEventListener("click", () => setSidebarOpen(false));
  $("pillToolSidebarBtn")?.addEventListener("click", () => setSidebarOpen(!S.sidebarOpen));
  $("pillJumpPopover")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = parseInt($("pillJumpInput")?.value || "", 10);
    if (!Number.isNaN(val)) reader.goToPage(val);
    setPillPopover(null);
  });
  $("desktopViewBtn")?.addEventListener("click", () => setPillPopover($("pillViewPopover").hidden ? "view" : null));
  $("desktopMoreBtn")?.addEventListener("click", () => setPillPopover($("pillMorePopover").hidden ? "more" : null));
  $("viewAdvancedPrefsBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setInspectorOpen(!S.inspectorOpen);
  });
  $("pillPinTopbarBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setTopbarPinned(!S.topbarPinned);
  });
  $("pillFullscreenBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    toggleFullscreenMode();
  });
  const handleNativeFullscreenChange = () => {
    if (!getNativeFullscreenElement() && isFullscreenMode) {
      applyFullscreenUIState(false);
    }
  };
  document.addEventListener("fullscreenchange", handleNativeFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleNativeFullscreenChange);
  $("topbarPinBtn")?.addEventListener("click", () => {
    setTopbarPinned(!S.topbarPinned);
  });
  $("pillOpenFileBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    openFilePicker("default");
  });
  $("pillPrintBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    printCurrentDocument();
  });
  $("pillExportHubBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    openExportHubModal();
  });
  $("exportHubCloseBtn")?.addEventListener("click", closeExportHubModal);
  $("exportHubModal")?.addEventListener("click", (e) => {
    if (e.target === $("exportHubModal")) closeExportHubModal();
  });
  $("pillExportPdfBtn")?.addEventListener("click", () => {
    closeExportHubModal();
    setPillPopover(null);
    annotations.exportAnnotatedPdf();
  });
  $("pillExportMdBtn")?.addEventListener("click", () => {
    closeExportHubModal();
    setPillPopover(null);
    annotations.exportMarkdown();
  });
  $("pillExportAnkiBtn")?.addEventListener("click", () => {
    closeExportHubModal();
    setPillPopover(null);
    annotations.exportAnkiCsv();
  });
  $("reflowFinishExportBtn")?.addEventListener("click", () => openExportHubModal());
  $("reflowFinishHomeBtn")?.addEventListener("click", () => showHome());
  $("reflowFinishDismissBtn")?.addEventListener("click", () => {
    if (S.doc) dismissedPdfFinishKey = docKey(S.doc);
    if ($("reflowFinishCard")) $("reflowFinishCard").hidden = true;
  });
  $("pdfFinishExportBtn")?.addEventListener("click", () => openExportHubModal());
  $("pdfFinishHomeBtn")?.addEventListener("click", () => showHome());
  $("pdfFinishDismissBtn")?.addEventListener("click", () => {
    dismissedPdfFinishKey = docKey(S.doc);
    hideFinishFeedback();
  });
  $("homeWelcomeGuideBtn")?.addEventListener("click", () => {
    openAppDocGuide("primeiros-passos");
  });
  $("homeFooterManualBtn")?.addEventListener("click", () => openAppDocGuide("manual"));
  $("settingsManualBtn")?.addEventListener("click", () => openAppDocGuide("manual"));
  $("pillManualBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    openAppDocGuide("manual");
  });
  const pulseGuideTarget = (node) => {
    if (!node) return;
    node.classList.remove("is-guide-pulse");
    void node.offsetWidth;
    node.classList.add("is-guide-pulse");
    clearTimeout(node._guidePulseTimer);
    node._guidePulseTimer = setTimeout(() => node.classList.remove("is-guide-pulse"), 1800);
  };
  window.addEventListener("releaf:guide-action", (e) => {
    const action = e?.detail?.action;
    if (!action) return;
    setTopbarHidden(false);
    if (action === "topbar") {
      pulseGuideTarget($("workspaceTopbar"));
      pulseGuideTarget($("topbarPinBtn"));
      toast("Esta é a barra superior — toque no alfinete ou em ⋮ para fixá-la.", 3600);
    } else if (action === "sidebar") {
      setSidebarOpen(true);
      pulseGuideTarget($("wsSidebarBtn"));
    } else if (action === "appearance") {
      setPillPopover("view");
      pulseGuideTarget($("desktopViewBtn"));
    } else if (action === "more") {
      setPillPopover("more");
      pulseGuideTarget($("desktopMoreBtn"));
    } else if (action === "bookmark") {
      bookmarks.toggleCurrentPage();
    } else if (action === "cmdk") {
      palette.open();
    } else if (action === "export") {
      openExportHubModal();
    } else if (action === "notes-folder") {
      handlePickNotesFolder();
    } else if (action === "cloud") {
      showHome();
      $("homeCloudBtn")?.click();
    } else if (action === "backup") {
      showHome();
      library._setSettingsDrawerOpen?.(true);
      const d = $("libStorageDetails");
      if (d) d.open = true;
      requestAnimationFrame(() => {
        $("libBackupSubgroup")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    } else if (action === "join") {
      setMode("join");
    } else if (action === "home") {
      showHome();
    }
  });
  $("jumpBackBtn")?.addEventListener("click", () => {
    if (S.doc?.isReflow) reflowReader.jumpBack();
    else reader.jumpBack();
  });
  $("pdfNativeNoteClose")?.addEventListener("click", () => closeNativePdfNotePopover());
  document.addEventListener("pointerdown", (e) => {
    const pop = $("pdfNativeNotePopover");
    if (pop && !pop.hidden && !e.target.closest("#pdfNativeNotePopover, .pdf-native-note")) {
      closeNativePdfNotePopover();
    }
  });
let extractTextFormat = "md";
let extractTextRunning = false;
let extractTextAborted = false;

let newNoteFormat = "md";

function syncNewNoteFormatUI() {
  const mdBtn = $("newNoteFmtMdBtn");
  const txtBtn = $("newNoteFmtTxtBtn");
  if (mdBtn) {
    const active = newNoteFormat === "md";
    mdBtn.classList.toggle("is-active", active);
    mdBtn.setAttribute("aria-pressed", String(active));
  }
  if (txtBtn) {
    const active = newNoteFormat === "txt";
    txtBtn.classList.toggle("is-active", active);
    txtBtn.setAttribute("aria-pressed", String(active));
  }
}

function closeNewNoteModal() {
  const modal = $("newNoteModal");
  if (modal) modal.hidden = true;
}

function openNewNoteModal(defaultFmt = "md") {
  const modal = $("newNoteModal");
  if (!modal) return;
  newNoteFormat = defaultFmt === "txt" ? "txt" : "md";
  syncNewNoteFormatUI();
  const input = $("newNoteTitleInput");
  if (input) input.value = "";
  modal.hidden = false;
  requestAnimationFrame(() => input?.focus());
}

function sanitizeNoteFileName(rawTitle, ext) {
  const base = String(rawTitle || "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/\.(?:md|markdown|txt)$/i, "")
    .trim();
  const safe = base || "Nova nota";
  return `${safe}.${ext}`;
}

async function createAndOpenNewNote() {
  const input = $("newNoteTitleInput");
  const rawTitle = String(input?.value || "").trim() || "Nova nota";
  const ext = newNoteFormat === "txt" ? "txt" : "md";
  const fileName = sanitizeNoteFileName(rawTitle, ext);
  const initialContent = ext === "md" ? `# ${rawTitle}\n\n` : "";
  const mime = ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
  const file = new File([initialContent], fileName, { type: mime, lastModified: Date.now() });

  closeNewNoteModal();
  const opened = await openPrimaryFile(file, { forceRead: true });
  if (opened && S.doc) {
    const key = docKey(S.doc);
    if (key) {
      await library.setInShelf(key, true, { silent: true }).catch(() => {});
    }
    await textEditor.enterEdit();
  }
}

function wireNewNoteModal() {
  $("libNewNoteBtn")?.addEventListener("click", () => openNewNoteModal("md"));
  $("newNoteFmtMdBtn")?.addEventListener("click", () => {
    newNoteFormat = "md";
    syncNewNoteFormatUI();
  });
  $("newNoteFmtTxtBtn")?.addEventListener("click", () => {
    newNoteFormat = "txt";
    syncNewNoteFormatUI();
  });
  $("newNoteCancelBtn")?.addEventListener("click", () => closeNewNoteModal());
  $("newNoteCreateBtn")?.addEventListener("click", () => createAndOpenNewNote());
  $("newNoteTitleInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      createAndOpenNewNote();
    }
  });
  $("newNoteModal")?.addEventListener("click", (e) => {
    if (e.target === $("newNoteModal")) closeNewNoteModal();
  });
}

function closeExtractTextModal() {
  if (extractTextRunning) {
    extractTextAborted = true;
    return;
  }
  const modal = $("extractTextModal");
  if (modal) modal.hidden = true;
}

function openExtractTextModal() {
  if (!S.doc || S.doc.isReflow) return;
  const modal = $("extractTextModal");
  if (!modal) return;
  extractTextRunning = false;
  extractTextAborted = false;
  if ($("extractTextSummary")) {
    $("extractTextSummary").textContent = `${S.doc.name || "PDF"} · ${S.doc.pageCount} páginas`;
  }
  if ($("extractTextRangeInput")) $("extractTextRangeInput").value = "";
  if ($("extractTextError")) {
    $("extractTextError").textContent = "";
    $("extractTextError").hidden = true;
  }
  if ($("extractTextProgressWrap")) $("extractTextProgressWrap").hidden = true;
  if ($("extractTextRunBtn")) $("extractTextRunBtn").disabled = false;
  modal.hidden = false;
  requestAnimationFrame(() => $("extractTextRangeInput")?.focus());
}

async function runExtractPdfText() {
  if (!S.doc || S.doc.isReflow || extractTextRunning) return;
  const rangeStr = $("extractTextRangeInput")?.value || "";
  const { pages, error } = parsePageRangeSpec(rangeStr, S.doc.pageCount);
  const errEl = $("extractTextError");
  if (error) {
    if (errEl) {
      errEl.textContent = error;
      errEl.hidden = false;
    }
    return;
  }
  if (errEl) {
    errEl.textContent = "";
    errEl.hidden = true;
  }

  const clean = Boolean($("extractTextCleanCheck")?.checked);
  const fmt = extractTextFormat === "md" ? "md" : "txt";
  const progWrap = $("extractTextProgressWrap");
  const progFill = $("extractTextProgressFill");
  const progLbl = $("extractTextProgressLabel");
  const runBtn = $("extractTextRunBtn");

  extractTextRunning = true;
  extractTextAborted = false;
  if (runBtn) runBtn.disabled = true;
  if (progWrap) progWrap.hidden = false;

  const entries = [];
  const docRef = S.doc;
  try {
    for (let i = 0; i < pages.length; i++) {
      if (extractTextAborted || S.doc !== docRef) break;
      const p = pages[i];
      if (progFill) progFill.style.width = `${Math.round(((i + 1) / pages.length) * 100)}%`;
      if (progLbl) progLbl.textContent = `Extraindo página ${p} (${i + 1}/${pages.length})…`;
      if (clean && typeof docRef.getPageStructuredBlocks === "function") {
        const blocks = await docRef.getPageStructuredBlocks(p);
        entries.push({ page: p, blocks });
      } else {
        const text =
          typeof docRef.getPageStructuredText === "function"
            ? await docRef.getPageStructuredText(p, { format: fmt, clean })
            : await docRef.getPageText(p);
        entries.push({ page: p, text });
      }
      if ((i + 1) % 8 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    extractTextRunning = false;
    if (runBtn) runBtn.disabled = false;
    if (progWrap) progWrap.hidden = true;
  }

  if (extractTextAborted) {
    extractTextAborted = false;
    toast("Extração de texto cancelada.", 2400);
    return;
  }

  const { text, nonEmptyPages } = formatExtractedPdfText(entries, {
    format: fmt,
    title: docRef.title || fileStem(docRef.name),
    source: docRef.name || "",
    clean,
    alreadyStructured: typeof docRef.getPageStructuredText === "function",
  });
  if (!text) {
    if (errEl) {
      errEl.textContent = "Nenhuma camada de texto encontrada nas páginas selecionadas (PDF escaneado?).";
      errEl.hidden = false;
    }
    return;
  }

  const ext = fmt === "md" ? "md" : "txt";
  const mime = fmt === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
  downloadText(text, `${fileStem(docRef.name)}_texto.${ext}`, mime);
  const modal = $("extractTextModal");
  if (modal) modal.hidden = true;
  toast(
    `Texto extraído de ${nonEmptyPages} ${nonEmptyPages === 1 ? "página" : "páginas"} (.${ext}).`,
    3000
  );
}

  $("pillModeExtractBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setMode("extract");
  });
  $("pillExtractTextBtn")?.addEventListener("click", () => {
    closeExportHubModal();
    setPillPopover(null);
    openExtractTextModal();
  });
  document.querySelectorAll("[data-extract-fmt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      extractTextFormat = btn.dataset.extractFmt === "md" ? "md" : "txt";
      document.querySelectorAll("[data-extract-fmt]").forEach((b) => {
        const active = (b.dataset.extractFmt || "txt") === extractTextFormat;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
    });
  });
  $("extractTextRunBtn")?.addEventListener("click", () => runExtractPdfText());
  $("extractTextCancelBtn")?.addEventListener("click", () => closeExtractTextModal());
  $("extractTextModal")?.addEventListener("click", (e) => {
    if (e.target === $("extractTextModal")) closeExtractTextModal();
  });
  $("extractTextRangeInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runExtractPdfText();
    }
  });
  $("pillModeSplitBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setMode("ranges");
  });
  $("pillModeJoinBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setMode("join");
  });
  document.addEventListener("pointerdown", (e) => {
    const viewOpen = $("pillViewPopover") && !$("pillViewPopover").hidden;
    const moreOpen = $("pillMorePopover") && !$("pillMorePopover").hidden;
    const jumpOpen = $("pillJumpPopover") && !$("pillJumpPopover").hidden;
    if (!viewOpen && !moreOpen && !jumpOpen) return;
    if (
      e.target.closest(
        "#bottomPill, #readStatusBtn, #desktopViewBtn, #desktopMoreBtn, #pillViewPopover, #pillMorePopover, #pillJumpPopover"
      )
    ) {
      return;
    }
    setPillPopover(null);
  });
  $("sidebarBackdrop").onclick = () => setSidebarOpen(false);
  $("inspectorToggle").onclick = () => setInspectorOpen(!S.inspectorOpen);
  $("inspectorClose").onclick = () => setInspectorOpen(false);
  $("inspectorBackdrop").onclick = () => setInspectorOpen(false);

  // Sidebar Tabs (Sumário, Páginas, Anotações, Favoritos)
  $("sidebarTabOutline").onclick = () => setSidebarTab("outline");
  $("sidebarTabPages").onclick = () => setSidebarTab("pages");
  if ($("sidebarTabAnnotations")) $("sidebarTabAnnotations").onclick = () => setSidebarTab("annotations");
  if ($("sidebarTabBookmarks")) $("sidebarTabBookmarks").onclick = () => setSidebarTab("bookmarks");
  if ($("pillBookmarkBtn")) {
    $("pillBookmarkBtn").onclick = () => {
      setPillPopover(null);
      bookmarks.toggleCurrent({ openEditorIfActive: true });
    };
  }
  $("pillAnnotsListBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    if (S.mode !== "read") setMode("read");
    toggleSidebarTab("annotations");
  });
  $("pillToggleBalloonsBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    annotations.setShowCommentBalloons(!annotations.areCommentBalloonsVisible());
  });
  $("annotNavPrevBtn")?.addEventListener("click", () => stepActivePage(-1));
  $("annotNavNextBtn")?.addEventListener("click", () => stepActivePage(1));
  $("annotNavStatusBtn")?.addEventListener("click", () => {
    toggleSidebarTab("outline");
  });

  // Annotation Dock Triggers
  $("readAnnotBtn").onclick = () => toggleAnnotDock();
  $("readSearchBtn").onclick = () => search.toggle();
  $("pillSearchBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    if (S.mode !== "read") setMode("read");
    search.toggle();
  });
  $("pillViewBtn")?.addEventListener("click", () => {
    setPillPopover("view");
  });
  for (const { key, prefId } of TOPBAR_TOOL_ITEMS) {
    $(prefId)?.addEventListener("change", (e) => {
      S.topbarTools[key] = Boolean(e.target.checked);
      saveTopbarTools(S.topbarTools);
      syncTopbarTools();
    });
  }
  $("resetTopbarToolsBtn")?.addEventListener("click", () => {
    resetTopbarTools();
    syncTopbarTools();
  });
  $("prefOnlineLookup")?.addEventListener("change", (e) => {
    S.lookupPrefs.onlineAllowed = Boolean(e.target.checked);
    saveLookupPrefs(S.lookupPrefs);
  });
  document.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return;
    if (readContextMenu.openFromEvent(e)) return;
    if (isEditableContextTarget(e.target)) return;
    if (window.matchMedia("(pointer: coarse)").matches && e.target?.closest?.("#reflowArticle")) {
      return;
    }
    e.preventDefault();
  });
  document.addEventListener("dragstart", (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== "function") return;
    if (!target.closest("#viewWorkspace")) return;
    if (target.closest("[draggable='true']")) return;
    if (target.matches?.("img, canvas")) {
      e.preventDefault();
    }
  });
  for (const containerId of ["libSettingsPanel", "paneReadSettings"]) {
    const container = $(containerId);
    if (!container) continue;
    const sections = [...container.querySelectorAll("details.opt-section")];
    for (const sec of sections) {
      sec.addEventListener("toggle", () => {
        if (!sec.open) return;
        for (const other of sections) {
          if (other !== sec && other.open) other.open = false;
        }
      });
    }
  }
  $("pillInspectorBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setInspectorOpen(!S.inspectorOpen);
  });
  $("libPrecacheHeavyEditorBtn")?.addEventListener("click", async () => {
    const btn = $("libPrecacheHeavyEditorBtn");
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const labelEl = btn.querySelector("span") || btn;
    const prevText = labelEl.textContent;
    labelEl.textContent = "Baixando recurso offline…";
    try {
      await precacheHeavyEditorAssets();
      labelEl.textContent = "Edição offline de PDFs grandes pronta ✓";
      toast("Tudo pronto para editar PDFs grandes offline ✓", 2600);
    } catch (err) {
      btn.disabled = false;
      labelEl.textContent = prevText;
      toast(reportFriendlyError("engine-download", err), 3600);
    }
  });

  // Reader Navigation Overlay + Ebook controls
  $("overlayPrevBtn").onclick = () => stepActivePage(-1);
  $("overlayNextBtn").onclick = () => stepActivePage(1);
  $("overlayPillPrevBtn").onclick = () => stepActivePage(-1);
  $("overlayPillNextBtn").onclick = () => stepActivePage(1);

  if ($("pillFontDecBtn")) {
    $("pillFontDecBtn").onclick = () => {
      updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize - 1, 14, 28));
    };
  }
  if ($("pillFontIncBtn")) {
    $("pillFontIncBtn").onclick = () => {
      updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize + 1, 14, 28));
    };
  }
  if ($("rfLineDecBtn")) {
    $("rfLineDecBtn").onclick = () =>
      updateEbookPref("lineHeight", clamp(Number((getActiveReflowPrefs().lineHeight - 0.1).toFixed(1)), 1.3, 2.2));
  }
  if ($("rfLineIncBtn")) {
    $("rfLineIncBtn").onclick = () =>
      updateEbookPref("lineHeight", clamp(Number((getActiveReflowPrefs().lineHeight + 0.1).toFixed(1)), 1.3, 2.2));
  }
  document.querySelectorAll("[data-ebook-preset]").forEach((btn) => {
    btn.onclick = () => applyEbookPreset(btn.dataset.ebookPreset);
  });
  document.querySelectorAll("[data-ebook-layout]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("layout", btn.dataset.ebookLayout);
  });
  document.querySelectorAll("[data-ebook-font]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("font", btn.dataset.ebookFont);
  });
  document.querySelectorAll("[data-ebook-width]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("width", btn.dataset.ebookWidth);
  });
  const handleCustomWidthInput = (e) => {
    const px = clamp(Math.round(Number(e.target.value) || 700), CUSTOM_WIDTH_MIN, CUSTOM_WIDTH_MAX);
    const isTextDoc = isTextReflowKind(S.doc?.kind);
    const prefs = getActiveReflowPrefs();
    prefs.width = "custom";
    prefs.customWidthPx = px;
    if (isTextDoc) saveMarkdownPrefs(prefs);
    else saveEbookPrefs(prefs);
    syncEbookPrefsUI();
    reflowReader.applyPreferences();
    syncBottomPill();
  };
  $("rfWidthRange")?.addEventListener("input", handleCustomWidthInput);
  $("rfWidthRange")?.addEventListener("change", handleCustomWidthInput);
  document.querySelectorAll("[data-ebook-align]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("align", btn.dataset.ebookAlign);
  });
  document.querySelectorAll("[data-ebook-spacing]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("paragraphSpacing", btn.dataset.ebookSpacing);
  });
  document.querySelectorAll("[data-ebook-tap]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("tapMode", btn.dataset.ebookTap);
  });
  $("prefEbookIndent")?.addEventListener("change", (e) => updateEbookPref("firstLineIndent", Boolean(e.target.checked)));
  $("prefEbookDialogue")?.addEventListener("change", (e) => updateEbookPref("dialogueStyle", Boolean(e.target.checked)));
  $("prefEbookHyphenate")?.addEventListener("change", (e) => updateEbookPref("hyphenate", Boolean(e.target.checked)));
  $("prefEbookPreserveStyles")?.addEventListener("change", (e) => updateEbookPref("preserveStyles", Boolean(e.target.checked)));
  $("prefEbookDimImages")?.addEventListener("change", (e) => updateEbookPref("dimImagesDark", Boolean(e.target.checked)));
  $("prefEbookInvertImages")?.addEventListener("change", (e) => updateEbookPref("invertImagesDark", Boolean(e.target.checked)));
  $("prefEbookRuler")?.addEventListener("change", (e) => updateEbookPref("readingRuler", Boolean(e.target.checked)));
  $("prefMdShowProperties")?.addEventListener("change", (e) => updateEbookPref("showProperties", Boolean(e.target.checked)));
  $("prefMdFoldHeadings")?.addEventListener("change", (e) => updateEbookPref("foldHeadings", Boolean(e.target.checked)));
  $("mdPickNotesFolderBtn")?.addEventListener("click", () => handlePickNotesFolder());
  $("mdReauthNotesFolderBtn")?.addEventListener("click", () => handleReauthNotesFolder());
  $("mdClearNotesFolderBtn")?.addEventListener("click", () => handleClearNotesFolder());
  $("homeMdPickNotesFolderBtn")?.addEventListener("click", () => handlePickNotesFolder());
  $("homeMdReauthNotesFolderBtn")?.addEventListener("click", () => handleReauthNotesFolder());
  $("homeMdClearNotesFolderBtn")?.addEventListener("click", () => handleClearNotesFolder());
  const bindFolderInfoToggle = (btnId, boxId) => {
    const btn = $(btnId);
    const box = $(boxId);
    if (!btn || !box) return;
    btn.addEventListener("click", () => {
      const open = box.hidden;
      box.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      btn.classList.toggle("is-active", open);
    });
  };
  bindFolderInfoToggle("homeMdFolderInfoBtn", "homeMdFolderInfoBox");
  bindFolderInfoToggle("mdFolderInfoBtn", "mdFolderInfoBox");
  $("homeMdFolderExampleBtn")?.addEventListener("click", () => openAppDocGuide("pasta-de-notas"));
  $("mdFolderExampleBtn")?.addEventListener("click", () => openAppDocGuide("pasta-de-notas"));
  $("homeCloudGuideBtn")?.addEventListener("click", () => openAppDocGuide("nuvem-e-drive"));
  $("cloudPopGuideBtn")?.addEventListener("click", () => openAppDocGuide("nuvem-e-drive"));

  window.addEventListener("releaf:request-notes-folder", () => {
    const status = getNotesFolderStatus();
    if (status.linked && !status.authorized) handleReauthNotesFolder();
    else handlePickNotesFolder();
  });

  window.addEventListener("releaf:md-tag-click", (e) => {
    const tag = String(e.detail?.tag || "").trim();
    if (!tag || !S.doc) return;
    setMode("read");
    search.openWithQuery(`#${tag}`);
  });

  window.addEventListener("releaf:open-wikilink", async (e) => {
    const target = String(e.detail?.target || "").trim();
    const heading = String(e.detail?.heading || "").trim();
    if (!target) return;

    const scrollToWikiAnchor = (rawHeading) => {
      if (!rawHeading || !S.doc?.isReflow) return;
      const slug = rawHeading
        .replace(/^\^/, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const anchor = rawHeading.startsWith("^") ? `md-blk-${slug}` : slug;
      setTimeout(() => reflowReader.scrollToAnchor(anchor), 120);
    };

    // 1. Try optional local notes folder (if authorized)
    const folderStatus = getNotesFolderStatus();
    if (folderStatus.authorized) {
      const currentRelPath = resolveCurrentDocVaultPath(S.doc);
      const vaultRes = await resolveVaultNoteFile(target, currentRelPath);
      if (vaultRes.ok && vaultRes.file) {
        const opened = await openPrimaryFile(vaultRes.file, { forceRead: true });
        if (opened) scrollToWikiAnchor(heading || vaultRes.ref?.headingPart || "");
        return;
      }
    }

    // 2. Built-in Releaf documentation guides (works offline even without a linked folder)
    const guide = resolveAppDocGuide(target);
    if (guide) {
      const opened = await openAppDocGuide(guide.slug);
      if (opened) scrollToWikiAnchor(heading);
      return;
    }

    // 3. Fallback to documents already on the Shelf
    const wanted = normalizeNoteLookupKey(target);
    const items = Array.isArray(S.libraryItems) ? S.libraryItems : [];
    const found = items.find(
      (it) =>
        (it.kind || "") === "md" &&
        (normalizeNoteLookupKey(it.title) === wanted || normalizeNoteLookupKey(fileStem(it.name || "")) === wanted)
    );
    if (found) {
      await library.openLibraryEntry(found.key);
      scrollToWikiAnchor(heading);
      return;
    }

    // 3. Calm, actionable feedback depending on folder link state
    if (folderStatus.linked && !folderStatus.authorized) {
      toast(`Não encontramos “${target}” na estante.`, 4600, {
        actionLabel: "Autorizar pasta",
        onAction: () => handleReauthNotesFolder(),
      });
      return;
    }
    if (!folderStatus.linked && folderStatus.supported) {
      toast(`Não encontramos “${target}” na estante.`, 4600, {
        actionLabel: "Escolher pasta",
        onAction: () => handlePickNotesFolder(),
      });
      return;
    }
    toast(`Não encontramos a nota “${target}”.`, 3200);
  });

  $("selContinueScrollBtn")?.addEventListener("click", () => {
    annotations.hideSelectionPopover();
    updateEbookPref("layout", "scroll");
    toast("Modo Rolagem ativado para facilitar a seleção.", 2400);
  });

  $("pillTtsBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    ttsReader.open();
  });
  ttsReader.init();

  $("pillBookInfoBtn")?.addEventListener("click", () => openBookInfoModal());
  $("bookInfoCloseBtn")?.addEventListener("click", () => closeBookInfoModal());
  $("bookInfoModal")?.addEventListener("click", (e) => {
    if (e.target === $("bookInfoModal")) closeBookInfoModal();
  });

  window.addEventListener("releaf:open-lightbox", (e) => openImageLightbox(e.detail || {}));
  $("lightboxCloseBtn")?.addEventListener("click", () => closeImageLightbox());
  $("lightboxInvertBtn")?.addEventListener("click", () => {
    lightboxState.inverted = !lightboxState.inverted;
    updateLightboxTransform();
  });
  $("lightboxZoomInBtn")?.addEventListener("click", () => {
    lightboxState.zoom = clamp(lightboxState.zoom + 0.5, 1, 4);
    updateLightboxTransform();
  });
  $("lightboxZoomOutBtn")?.addEventListener("click", () => {
    lightboxState.zoom = clamp(lightboxState.zoom - 0.5, 1, 4);
    if (lightboxState.zoom <= 1) {
      lightboxState.tx = 0;
      lightboxState.ty = 0;
    }
    updateLightboxTransform();
  });
  $("lightboxResetBtn")?.addEventListener("click", () => {
    lightboxState.zoom = 1;
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    updateLightboxTransform();
  });
  const lbStage = $("lightboxStage");
  if (lbStage) {
    lbStage.addEventListener("click", (e) => {
      if (e.target === lbStage) closeImageLightbox();
    });
    lbStage.addEventListener("dblclick", (e) => {
      if (e.target.id !== "lightboxImg") return;
      if (lightboxState.zoom > 1) {
        lightboxState.zoom = 1;
        lightboxState.tx = 0;
        lightboxState.ty = 0;
      } else {
        lightboxState.zoom = 2;
      }
      updateLightboxTransform();
    });
    lbStage.addEventListener(
      "wheel",
      (e) => {
        if ($("imageLightboxModal")?.hidden) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.25 : -0.25;
        lightboxState.zoom = clamp(lightboxState.zoom + delta, 1, 4);
        if (lightboxState.zoom <= 1) {
          lightboxState.tx = 0;
          lightboxState.ty = 0;
        }
        updateLightboxTransform();
      },
      { passive: false },
    );
    lbStage.addEventListener("pointerdown", (e) => {
      if (e.target.id !== "lightboxImg" || lightboxState.zoom <= 1) return;
      lightboxState.dragging = true;
      lightboxState.startX = e.clientX - lightboxState.tx;
      lightboxState.startY = e.clientY - lightboxState.ty;
      e.target.setPointerCapture?.(e.pointerId);
      updateLightboxTransform();
    });
    lbStage.addEventListener("pointermove", (e) => {
      if (!lightboxState.dragging) return;
      lightboxState.tx = e.clientX - lightboxState.startX;
      lightboxState.ty = e.clientY - lightboxState.startY;
      updateLightboxTransform();
    });
    const endLbDrag = () => {
      if (!lightboxState.dragging) return;
      lightboxState.dragging = false;
      updateLightboxTransform();
    };
    lbStage.addEventListener("pointerup", endLbDrag);
    lbStage.addEventListener("pointercancel", endLbDrag);
    lbStage.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2) {
          e.preventDefault();
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          lightboxState.pinchStartDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
          lightboxState.pinchStartZoom = lightboxState.zoom;
        }
      },
      { passive: false },
    );
    lbStage.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches.length !== 2 || !lightboxState.pinchStartDist) return;
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        lightboxState.zoom = clamp(lightboxState.pinchStartZoom * (dist / lightboxState.pinchStartDist), 1, 4);
        if (lightboxState.zoom <= 1.02) {
          lightboxState.zoom = 1;
          lightboxState.tx = 0;
          lightboxState.ty = 0;
        }
        updateLightboxTransform();
      },
      { passive: false },
    );
    const endLbPinch = (e) => {
      if (!e.touches || e.touches.length < 2) {
        lightboxState.pinchStartDist = 0;
      }
    };
    lbStage.addEventListener("touchend", endLbPinch, { passive: true });
    lbStage.addEventListener("touchcancel", endLbPinch, { passive: true });
  }
  $("rfRotateLeftBtn")?.addEventListener("click", () => setEbookRotation((S.ebookRotation + 270) % 360));
  $("rfRotateRightBtn")?.addEventListener("click", () => setEbookRotation((S.ebookRotation + 90) % 360));
  $("rfRotateResetBtn")?.addEventListener("click", () => setEbookRotation(0));
  $("pdfRotateLeftBtn")?.addEventListener("click", () => setPdfRotation((S.pdfRotation + 270) % 360));
  $("pdfRotateRightBtn")?.addEventListener("click", () => setPdfRotation((S.pdfRotation + 90) % 360));
  $("pdfRotateResetBtn")?.addEventListener("click", () => setPdfRotation(0));

  $("readPageInput").onchange = (e) => {
    const val = parseInt(e.target.value, 10);
    if (!Number.isNaN(val)) reader.goToPage(val);
  };
  $("pillZoomOut")?.addEventListener("click", () => {
    reader.adjustZoom(-0.2);
    setReadFitUI("custom");
  });
  $("pillZoomIn")?.addEventListener("click", () => {
    reader.adjustZoom(0.2);
    setReadFitUI("custom");
  });
  $("pillZoomLabel")?.addEventListener("click", () => setReadFit("width"));
  $("pillFitToggleBtn")?.addEventListener("click", () => {
    const next = reader.cycleFit();
    setReadFitUI(next);
  });

  document.querySelectorAll("[data-read-layout]").forEach((btn) => {
    btn.onclick = () => setReadLayout(btn.dataset.readLayout);
  });
  document.querySelectorAll("[data-read-fit]").forEach((btn) => {
    btn.onclick = () => setReadFit(btn.dataset.readFit);
  });

  $("viewGridBtn").onclick = () => organizer.setView("grid");
  $("viewStripBtn").onclick = () => organizer.setView("strip");
  $("manualMethodBtn").onclick = () => setMode("ranges");
  $("chapterMethodBtn").onclick = () => {
    if (S.doc?.outline?.length) setMode("chapters");
    else toast("Este PDF não possui marcadores.");
  };

  $("joinAddMore").onclick = () => openFilePicker("join");

  $("extractFileName").oninput = () => {
    S.outputNameTouched = true;
  };
  $("runExtract").onclick = () => executeJob();
  $("runSplit").onclick = () => executeJob();
  $("runJoin").onclick = () => executeJob();
  $("pillRunBtn").onclick = () => executeJob();
  $("pillOptionsBtn").onclick = () => setInspectorOpen(!S.inspectorOpen);

  $("returnToEditor").onclick = () => {
    S.showingResults = false;
    clearResultsState();
    setMode(S.mode);
  };
  $("resultNewTask").onclick = () => {
    clearResultsState();
    S.join = [];
    joiner.paint();
    showHome();
  };

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      palette.toggle();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "e" && isEditableDoc(S.doc) && !S.showingHome) {
      e.preventDefault();
      textEditor.toggleEditMode();
      return;
    }

    const insideEditor = Boolean(e.target?.closest?.(".cm-editor")) || textEditor.isEditing();
    if (insideEditor && e.key !== "Escape") {
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && S.doc && !S.showingHome) {
      e.preventDefault();
      if (S.mode !== "read") setMode("read");
      search.open();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p" && S.doc && !S.showingHome) {
      e.preventDefault();
      printCurrentDocument();
      return;
    }

    if (e.altKey && e.key === "ArrowLeft" && S.mode === "read" && S.doc) {
      const jumped = S.doc.isReflow ? reflowReader.jumpBack() : reader.jumpBack();
      if (jumped) {
        e.preventDefault();
        return;
      }
    }

    if (
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      e.key.toLowerCase() === "r" &&
      S.mode === "read" &&
      S.doc &&
      !S.showingHome &&
      !document.activeElement?.closest("input, textarea, select, [contenteditable]")
    ) {
      e.preventDefault();
      const delta = e.shiftKey ? 270 : 90;
      if (S.doc.isReflow) setEbookRotation((S.ebookRotation + delta) % 360);
      else setPdfRotation((S.pdfRotation + delta) % 360);
      return;
    }

    if (
      (e.metaKey || e.ctrlKey) &&
      !S.showingHome &&
      !S.showingResults &&
      S.mode === "read" &&
      S.doc
    ) {
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        if (S.doc.isReflow) {
          updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize + 1, 14, 28));
        } else {
          reader.adjustZoom(0.15);
          setReadFitUI("custom");
        }
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        if (S.doc.isReflow) {
          updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize - 1, 14, 28));
        } else {
          reader.adjustZoom(-0.15);
          setReadFitUI("custom");
        }
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        if (S.doc.isReflow) {
          updateEbookPref("fontSize", isTextReflowKind(S.doc.kind) ? DEFAULT_MARKDOWN_PREFS.fontSize : 18);
        } else {
          setReadFit("width");
        }
        return;
      }
    }

    if (e.key === "Escape") {
      if ($("imageLightboxModal") && !$("imageLightboxModal").hidden) {
        closeImageLightbox();
        return;
      }
      if (reflowReader.pageNotesPopover && !reflowReader.pageNotesPopover.hidden) {
        reflowReader.closePageNotesPopover();
        return;
      }
      if (ttsReader.isOpen) {
        ttsReader.close();
        return;
      }
      if ($("newNoteModal") && !$("newNoteModal").hidden) {
        closeNewNoteModal();
        return;
      }
      if ($("editorUnsavedModal") && !$("editorUnsavedModal").hidden) {
        $("edUnsavedCancelBtn")?.click();
        return;
      }
      if ($("editorConflictModal") && !$("editorConflictModal").hidden) {
        $("edConflictCancelBtn")?.click();
        return;
      }
      if ($("bookInfoModal") && !$("bookInfoModal").hidden) {
        closeBookInfoModal();
        return;
      }
      if ($("exportHubModal") && !$("exportHubModal").hidden) {
        closeExportHubModal();
        return;
      }
      if ($("resetAllDataModal") && !$("resetAllDataModal").hidden) {
        $("resetAllCancelBtn")?.click();
        return;
      }
      if ($("bookContextMenu") && !$("bookContextMenu").hidden) {
        library.closeContextMenu();
        return;
      }
      if ($("storageGuideModal") && !$("storageGuideModal").hidden) {
        $("storageGuideCloseBtn")?.click();
        return;
      }
      if ($("cloudAccountSwitchModal") && !$("cloudAccountSwitchModal").hidden) {
        $("cloudSwitchCancelBtn")?.click();
        return;
      }
      if ($("recentRemoveModal") && !$("recentRemoveModal").hidden) {
        library.closeRemoveModal();
        return;
      }
      if ($("largeWarning") && !$("largeWarning").hidden) {
        decideLargeFile(false);
        return;
      }
      if ($("libSettingsPanel") && !$("libSettingsPanel").hidden) {
        library.closeModal();
        return;
      }
      if ($("onedrivePickerModal") && !$("onedrivePickerModal").hidden) {
        $("onedrivePickerModal").hidden = true;
        return;
      }
      if ($("extractTextModal") && !$("extractTextModal").hidden) {
        closeExtractTextModal();
        return;
      }
      if ($("backupImportModal") && !$("backupImportModal").hidden) {
        $("backupImportModal").hidden = true;
        return;
      }
      if ($("homeOpenPopover") && !$("homeOpenPopover").hidden) {
        setHomeOpenMenuOpen(false);
        return;
      }
      if ($("homeCloudPopover") && !$("homeCloudPopover").hidden) {
        setHomeCloudOpen(false);
        return;
      }
      if ($("homeAppearancePopover") && !$("homeAppearancePopover").hidden) {
        setHomeAppearanceOpen(false);
        return;
      }
      if (reflowReader.footnotePopover && !reflowReader.footnotePopover.hidden) {
        reflowReader.closeFootnotePopover();
        return;
      }
      if (palette.isOpen) {
        palette.close();
        return;
      }
      if (search.isOpen) {
        search.close();
        return;
      }
      if (!$("modeMenuPopover").hidden) {
        setModeMenuOpen(false);
        return;
      }
      if ($("bookmarkPopover") && !$("bookmarkPopover").hidden) {
        bookmarks.closeEditor();
        return;
      }
      if (!$("annotPopover").hidden) {
        annotations.closeNotePopover();
        return;
      }
      if ($("annotActionsMenu") && !$("annotActionsMenu").hidden) {
        annotations.setAnnotActionsMenuOpen(false);
        return;
      }
      if (readContextMenu.isOpen()) {
        readContextMenu.close();
        return;
      }
      if (selectionLookup.isOpen()) {
        selectionLookup.close();
        return;
      }
      if (!$("selectionPopover").hidden) {
        annotations.hideSelectionPopover();
        return;
      }
      if ($("annotStylePopover") && !$("annotStylePopover").hidden) {
        annotations.setStylePopoverOpen(false);
        return;
      }
      if (S.annotBarOpen) {
        annotations.setDockOpen(false);
        return;
      }
      if (!$("pillViewPopover").hidden || !$("pillMorePopover").hidden || ($("pillJumpPopover") && !$("pillJumpPopover").hidden)) {
        setPillPopover(null);
        return;
      }
      if (S.inspectorOpen && !isDesktopWide()) {
        setInspectorOpen(false);
        return;
      }
      if (S.sidebarOpen && !isDesktopWide()) {
        setSidebarOpen(false);
        return;
      }
      if (isFullscreenMode) {
        toggleFullscreenMode(false);
        return;
      }
      hideToast();
      return;
    }

    const active = document.activeElement;
    const isTyping =
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        active.isContentEditable);
    if (isTyping || palette.isOpen || S.showingHome) return;

    if ((e.metaKey || e.ctrlKey) && S.mode === "read" && S.doc) {
      const lower = e.key.toLowerCase();
      if ((e.shiftKey && lower === "z") || lower === "y") {
        e.preventDefault();
        annotations.redoLast();
        return;
      }
      if (lower === "z") {
        e.preventDefault();
        annotations.undoLast();
        return;
      }
    }

    const key = e.key.toLowerCase();
    const isReflow = Boolean(S.doc?.isReflow);
    if (key === "1" && S.doc) {
      e.preventDefault();
      setMode("read");
    } else if (key === "2" && S.doc && !isReflow) {
      e.preventDefault();
      setMode("extract");
    } else if (key === "3" && S.doc && !isReflow) {
      e.preventDefault();
      setMode("ranges");
    } else if (key === "4") {
      e.preventDefault();
      setMode("join");
    } else if (key === "a" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      toggleAnnotDock();
    } else if (key === "f" && !e.metaKey && !e.ctrlKey && !e.altKey && S.doc) {
      e.preventDefault();
      toggleFullscreenMode();
    } else if (key === "b" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      bookmarks.toggleCurrent();
    } else if (key === "m" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ensureReadAnnotTool("pan");
    } else if (key === "h" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ensureReadAnnotTool("highlight");
    } else if (key === "n" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ensureReadAnnotTool("note");
    } else if (key === "p" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ensureReadAnnotTool("ink");
    } else if (key === "s" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ensureReadAnnotTool("shape");
    } else if (key === "e" && !e.metaKey && !e.ctrlKey && !e.altKey && S.doc) {
      if (isEditableDoc(S.doc)) {
        e.preventDefault();
        textEditor.enterEdit();
      } else if (!isReflow) {
        e.preventDefault();
        ensureReadAnnotTool("eraser");
      }
    } else if (key === "v" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow && S.annotBarOpen) {
      e.preventDefault();
      ensureReadAnnotTool("select");
    } else if (e.key === "[") {
      e.preventDefault();
      setSidebarOpen(!S.sidebarOpen);
    } else if (e.key === "]") {
      e.preventDefault();
      setInspectorOpen(!S.inspectorOpen);
    } else if (S.mode === "read" && S.doc) {
      const pagedReflow = isReflow && isEbookPaged();
      if (e.key === "ArrowLeft" && (!isReflow || pagedReflow)) {
        e.preventDefault();
        stepActivePage(-1);
      } else if (e.key === "ArrowRight" && (!isReflow || pagedReflow)) {
        e.preventDefault();
        stepActivePage(1);
      } else if (e.code === "Space" && pagedReflow && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        stepActivePage(e.shiftKey ? -1 : 1);
      } else if (
        (e.key === "PageUp" || e.key === "PageDown") &&
        (pagedReflow || (!isReflow && reader.effectiveLayout() !== "continuous"))
      ) {
        e.preventDefault();
        stepActivePage(e.key === "PageDown" ? 1 : -1);
      }
    }
  });

  window.addEventListener("popstate", (e) => {
    if (silentHistorySync) {
      silentHistorySync = false;
      clearTimeout(silentHistoryTimer);
      if (!S.showingHome) {
        enterAppHistoryEntry();
      }
      return;
    }

    if (!S.showingHome) {
      library.closeRemoveModal();
      if ($("largeWarning") && !$("largeWarning").hidden) {
        decideLargeFile(false);
      }
      palette.close();
      search.close();
      annotations.closeNotePopover();
      annotations.hideSelectionPopover();
      selectionLookup.close();
      readContextMenu.close();
      annotations.setDockOpen(false);
      reflowReader.closeFootnotePopover();
      setModeMenuOpen(false);
      setPillPopover(null);
      setSidebarOpen(false);
      setInspectorOpen(false);
      showHome({ fromHistory: true });
      showBackExitHint();
      return;
    }

    if (e.state?.releafView === "app") {
      if (S.doc || S.join.length > 0) {
        showWorkspace({ fromHistory: true });
      } else {
        try {
          history.replaceState({ releafView: "home" }, "");
        } catch {
          // Ignore history API restrictions.
        }
      }
    }
  });

  window.addEventListener("resize", () => {
    applyPanelWidths();
    if (isDesktopWide()) {
      $("sidebarBackdrop").hidden = true;
      $("inspectorBackdrop").hidden = true;
    }
    if (isMobileViewport() && S.annotTool === "pan") {
      annotations.setTool("select");
    }
    if (S.showingHome) {
      syncHomeCards();
    }
    syncBottomPill();
  });
}

function bootstrap() {
  document.querySelectorAll("[data-app-version]").forEach((node) => {
    node.textContent = `v${APP_VERSION}`;
  });
  const presence = startWindowPresence();
  let hasSessionBooted = false;
  try {
    hasSessionBooted = sessionStorage.getItem("releaf-booted") === "1";
  } catch {
    hasSessionBooted = false;
  }
  const splashMode = decideSplashMode({
    search: window.location.search,
    hasSessionBooted,
    hasActiveSibling: presence.hadSibling,
    prefersReducedMotion: Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches),
  });
  bootSplash = createBootSplash({
    element: $("appSplash"),
    mode: splashMode,
    minCinematicMs: 1420,
    maxWaitMs: 2600,
    onWarmup: () => {
      ensurePdfJs().catch(() => {});
      if (getDeviceMemoryProfile().tier === "desktop") {
        ensureJsZip().catch(() => {});
      }
    },
  });
  if (splashMode === "cinematic") {
    presence.probeSibling(70).then((found) => {
      if (found) bootSplash?.downgradeToFast();
    });
  }

  initTooltips();
  reader.init();
  search.init();
  annotations.init();
  selectionLookup.init();
  readContextMenu.init();
  bookmarks.init();
  organizer.init();
  joiner.init();
  palette.init();
  const readyChain = Promise.resolve(library.init());
  initNotesFolderFromStorage().then(() => {
    syncNotesFolderUI();
  }).catch(() => {});
  libraryReadyPromise = readyChain.finally(() => {
    pwa.consumeSharedFiles();
    scheduleCloudAutoSync?.();
    try {
      const params = new URLSearchParams(window.location.search);
      const openKey = params.get("openKey");
      if (openKey) {
        bootSplash?.dismissImmediate();
        params.delete("openKey");
        const cleanQs = params.toString();
        const cleanUrl = `${window.location.pathname}${cleanQs ? `?${cleanQs}` : ""}${window.location.hash}`;
        history.replaceState(history.state, "", cleanUrl);
        library.openLibraryEntry(openKey);
      }
    } catch {
      // Ignore URL openKey query parsing failures.
    }
  });
  bootSplash.waitAndDismiss(libraryReadyPromise);
  bindEvents();
  initPanelResizers();
  pwa.registerPwaFeatures();

  setSidebarOpen(false);
  setInspectorOpen(false);
  setTopbarPinned(S.topbarPinned, { silent: true });
  syncTopbarTools();
  syncLookupPrefsUI();
  setSidebarTab("outline");
  syncReadLayoutButtons();
  syncDocumentKindUI();
  setPaperInk(S.paperInk);
  applyEffectivePaperForCurrentContext();
  organizer.syncViewClass();
  organizer.syncThumbSize();
  syncHomeCards();
  syncActionStates();
  try {
    history.replaceState({ releafView: "home" }, "");
  } catch {
    // Ignore history API restrictions.
  }
}

bootstrap();
