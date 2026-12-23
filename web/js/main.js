/** Main orchestrator for Releaf Reader. */

import { EbookDocumentAdapter } from "./adapters/ebook-adapter.js";
import { MarkdownDocumentAdapter } from "./adapters/markdown-adapter.js";
import { PdfDocumentAdapter, PdfPasswordCancelledError } from "./adapters/pdf-adapter.js";
import { AnnotationsController } from "./annotations.js";
import { PAPER_ORDER, createAppearanceController } from "./app-appearance.js";
import { createReadingChromeController } from "./app-chrome.js";
import { createCommandListBuilder } from "./app-commands.js";
import { bindAppEvents } from "./app-events.js";
import { createAppGuides, readAppDocGuideText, resolveAppDocGuide } from "./app-guides.js";
import { createAppModals } from "./app-modals.js";
import { createPrintExportController } from "./app-print-export.js";
import { BookmarksController } from "./bookmarks.js";
import { createBootSplash, decideSplashMode, startWindowPresence } from "./boot-splash.js";
import { CommandPalette } from "./command-palette.js";
import { isEditableDoc } from "./editor-reanchor.js";
import { JoinerController } from "./joiner.js";
import { LibraryController } from "./library.js";
import { initNotesFolderFromStorage, normalizeNoteLookupKey } from "./markdown-vault.js";
import { OrganizerController } from "./organizer.js";
import { createPwaLifecycle, isPdfFile } from "./pwa-lifecycle.js";
import { ReadContextMenuController } from "./read-context-menu.js";
import { ReaderController } from "./reader.js";
import { ReflowReaderController } from "./reflow-reader.js";
import { SearchController } from "./search.js";
import { SelectionLookupController } from "./selection-lookup.js";
import { createSidebarNav } from "./sidebar-nav.js";
import { pickFilesWithSource, resolveHandleFile, supportsFileSystemAccess } from "./sources.js";
import {
  APP_VERSION,
  DEFAULT_MARKDOWN_PREFS,
  S,
  getActiveReflowPrefs,
  getDeviceMemoryProfile,
  isDesktopWide,
  isMobileViewport,
  isTextReflowKind,
  saveEbookPrefs,
  saveMarkdownPrefs,
  segments,
  selectedPages,
} from "./state.js";
import {
  idbLoadFileHandle,
  idbLoadLibraryFile,
  idbLoadReadingState,
  idbSaveReadingState,
} from "./storage.js";
import { TextEditorController } from "./text-editor.js";
import { initTooltips } from "./tooltip.js";
import { TtsReaderController } from "./tts-reader.js";
import {
  $,
  clamp,
  debounce,
  el,
  fileStem,
  fmtSize,
  hideAppLoader,
  hideToast,
  reportFriendlyError,
  showAppLoader,
  toast,
} from "./utils.js";
import { ensureJsZip, ensurePdfJs } from "./vendor-loader.js";

const CUTTING = (m) => m === "ranges" || m === "chapters";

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
let libraryReadyPromise = Promise.resolve();
const APP_BASE_URL = new URL("../", import.meta.url);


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

const appChrome = createReadingChromeController({
  get reader() { return reader; },
  get reflowReader() { return reflowReader; },
  get textEditor() { return textEditor; },
  get annotations() { return annotations; },
  get bookmarks() { return bookmarks; },
  get library() { return library; },
  get search() { return search; },
  setMode: (...a) => setMode(...a),
  syncAnnotMobileNav: () => syncAnnotMobileNav(),
  highlightActiveOutline: (...a) => highlightActiveOutline(...a),
  highlightActiveSidebarThumb: (...a) => highlightActiveSidebarThumb(...a),
  setSidebarOpen: (...a) => setSidebarOpen(...a),
  setInspectorOpen: (...a) => setInspectorOpen(...a),
  toggleSidebarTab: (...a) => toggleSidebarTab(...a),
  getCurrentDocProgress: () => getCurrentDocProgress(),
  saveReadingPage: (...a) => saveReadingPage(...a),
  CUTTING,
});

const {
  cancelCenterTapToggle,
  suppressTopbarAutoHide,
  getNativeFullscreenElement,
  syncFullscreenUI,
  applyFullscreenUIState,
  toggleFullscreenMode,
  isFullscreenMode,
  setTopbarHidden,
  setTopbarPinned,
  syncPillMoreRedundancy,
  syncTopbarTools,
  showBackExitHint,
  enterAppHistoryEntry,
  leaveAppHistoryEntry,
  consumeSilentHistorySync,
  syncJumpBackUI,
  buildScrubberTicks,
  syncReadingScrubber,
  syncReaderStatus,
  hideFinishFeedback,
  dismissCurrentFinish,
  setPillPopover,
  syncBottomPill,
  setModeMenuOpen,
  bindReadTopbarAutoHide,
  bindReadingScrubber,
  bindCenterTapToggle,
} = appChrome;

const appAppearance = createAppearanceController({
  get reader() { return reader; },
  get reflowReader() { return reflowReader; },
  get textEditor() { return textEditor; },
  get annotations() { return annotations; },
  get selectionLookup() { return selectionLookup; },
  onCloudPopoverOpened: () => onCloudPopoverOpened?.(),
  syncBottomPill: () => syncBottomPill(),
});

const {
  closeHomePopovers,
  setHomeAppearanceOpen,
  setHomeOpenMenuOpen,
  setHomeCloudOpen,
  cycleTheme,
  syncTheme,
  syncAccent,
  syncBrowserChromeColor,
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
} = appAppearance;

const appModals = createAppModals({
  get library() { return library; },
  get reflowReader() { return reflowReader; },
  get textEditor() { return textEditor; },
  setPillPopover: (...a) => setPillPopover(...a),
  openPrimaryFile: (...a) => openPrimaryFile(...a),
});

const {
  closeNativePdfNotePopover,
  showNativePdfNotePopover,
  requestPdfPassword,
  closeExportHubModal,
  openExportHubModal,
  closeBookInfoModal,
  openBookInfoModal,
  lightboxState,
  updateLightboxTransform,
  closeImageLightbox,
  openImageLightbox,
  closeNewNoteModal,
  openNewNoteModal,
  wireNewNoteModal,
  closeExtractTextModal,
  openExtractTextModal,
  runExtractPdfText,
  setExtractTextFormat,
  syncNotesFolderUI,
  handlePickNotesFolder,
  handleReauthNotesFolder,
  handleClearNotesFolder,
} = appModals;

const appPrintExport = createPrintExportController({
  openPrimaryFile: (...a) => openPrimaryFile(...a),
  confirmStorageAction: (...a) => confirmStorageAction(...a),
  requestPdfPassword: (...a) => requestPdfPassword(...a),
});

const {
  printFileFromLibrary,
  confirmAnnotatedPagesOnlyExport,
  exportAnnotatedPdfFromLibrary,
  exportMarkdownFromLibrary,
  printCurrentDocument,
} = appPrintExport;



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
      $("readEditBtn").hidden = !isEditableDoc(S.doc);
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

const appGuides = createAppGuides({
  library,
  bookmarks,
  get palette() { return palette; },
  setInspectorOpen,
  setSidebarOpen,
  setPillPopover,
  setTopbarHidden,
  setMode,
  showHome,
  openPrimaryFile,
  openExportHubModal,
  handlePickNotesFolder,
});
const { openAppDocGuide, handleGuideAction } = appGuides;

const buildCommandList = createCommandListBuilder({
  textEditor,
  search,
  ttsReader,
  reflowReader,
  reader,
  library,
  pwa,
  bookmarks,
  annotations,
  openNewNoteModal,
  setMode,
  toggleFullscreenMode,
  isFullscreenMode,
  printCurrentDocument,
  openExtractTextModal,
  openFilePicker,
  showHome,
  toggleSidebarTab,
  toggleAnnotDock,
  ensureReadAnnotTool,
  setTopbarPinned,
  setSidebarOpen,
  setInspectorOpen,
  updateEbookPref,
  handlePickNotesFolder,
  handleReauthNotesFolder,
  handleClearNotesFolder,
  setEbookRotation,
  setReadLayout,
  setPdfRotation,
  setPaper,
  syncTheme,
  openAppDocGuide,
  jumpToOutlineEntry,
  openPrimaryFile,
});

const palette = new CommandPalette({
  getCommands: () => buildCommandList(),
});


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
  if ($("readEditBtn")) $("readEditBtn").hidden = !editable;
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

  if ($("orgToolbar")) $("orgToolbar").hidden = !(mode === "extract" || CUTTING(mode));
  if ($("joinToolbar")) $("joinToolbar").hidden = mode !== "join";
  if ($("splitQuickMethod")) $("splitQuickMethod").hidden = !CUTTING(mode);
  $("manualMethodBtn")?.classList.toggle("is-active", mode === "ranges");
  $("chapterMethodBtn")?.classList.toggle("is-active", mode === "chapters");
  if ($("chapterMethodBtn")) $("chapterMethodBtn").disabled = !(S.doc && S.doc.outline.length);

  if (mode !== "read" && textEditor.isEditing()) {
    textEditor.exitToRead();
  }
  if ($("readerView")) $("readerView").hidden = mode !== "read" || Boolean(S.doc?.isReflow);
  if ($("reflowView")) $("reflowView").hidden = mode !== "read" || !S.doc?.isReflow || S.editorMode !== "read";
  if ($("editorView") && mode !== "read") $("editorView").hidden = true;
  if ($("organizerView")) $("organizerView").hidden = !(mode === "extract" || CUTTING(mode));
  if ($("joinView")) $("joinView").hidden = mode !== "join";
  if ($("resultsView")) $("resultsView").hidden = true;
  if ($("readProgressWrap")) $("readProgressWrap").hidden = mode !== "read";

  if ($("paneReadSettings")) $("paneReadSettings").hidden = mode !== "read";
  if ($("paneExtract")) $("paneExtract").hidden = mode !== "extract";
  if ($("paneSplit")) $("paneSplit").hidden = !CUTTING(mode);
  if ($("paneJoinInspector")) $("paneJoinInspector").hidden = mode !== "join";

  if ($("cutToolsBox")) $("cutToolsBox").hidden = mode === "chapters";
  if ($("chapterSplitBox")) $("chapterSplitBox").hidden = !S.doc?.outline?.length;
  if ($("addCurrent")) $("addCurrent").hidden = !S.doc || Boolean(S.doc.isReflow);
  if ($("addCurrentTop")) $("addCurrentTop").hidden = !S.doc || Boolean(S.doc.isReflow);

  const titleMap = {
    read: "Preferências",
    extract: "Extrair páginas",
    ranges: "Dividir documento",
    chapters: "Dividir por capítulos",
    join: "Combinar arquivos",
  };
  if ($("inspectorTitle")) $("inspectorTitle").textContent = titleMap[mode] || "Preferências";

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

  if ($("viewHome")) $("viewHome").hidden = !S.showingHome;
  if ($("viewWorkspace")) $("viewWorkspace").hidden = S.showingHome;

  document.querySelectorAll(".mode-menu-item[data-mode]").forEach((btn) => {
    const m = btn.dataset.mode;
    const unsupportedReflow = isReflow && (m === "extract" || m === "ranges");
    btn.disabled = (!hasDoc && m !== "join") || unsupportedReflow;
  });

  if (S.doc) {
    if ($("docTitle")) $("docTitle").textContent = S.doc.title;
    if ($("statPages")) $("statPages").textContent = S.doc.pageCount.toLocaleString();
    if ($("statSize")) $("statSize").textContent = fmtSize(S.doc.size);
    if ($("statToc")) $("statToc").textContent = S.doc.outline.length ? String(S.doc.outline.length) : "0";
  } else {
    if ($("docTitle")) $("docTitle").textContent = "Combinar PDFs";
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
  if (isFullscreenMode()) toggleFullscreenMode(false);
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
  if (S.doc && isEditableDoc(S.doc) && !textEditor.activeDoc) {
    textEditor.openForDoc(S.doc);
  }
  if ($("reflowView") && S.doc?.isReflow && S.mode === "read" && !textEditor.isEditing()) {
    $("reflowView").hidden = false;
  }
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
  if (textEditor.isDirty() && !(await textEditor.guardNavigation())) {
    return false;
  }
  const pushedHistory = S.showingHome;
  if (pushedHistory) {
    enterAppHistoryEntry();
  }
  let openedOk = false;
  let errorStage = "open";
  setHomeAppearanceOpen(false);
  const isMd = MarkdownDocumentAdapter.canHandle(file);
  const isEbook = isMd || EbookDocumentAdapter.canHandle(file);
  try {
    showAppLoader(isMd ? "Abrindo documento Markdown…" : isEbook ? "Abrindo livro…" : "Abrindo PDF…", 90);

    if (isEbook) {
      const adapter = isMd
        ? await new MarkdownDocumentAdapter().open(file)
        : await new EbookDocumentAdapter().open(file);
      errorStage = "generic";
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
      openedOk = true;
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
    errorStage = "generic";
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
    openedOk = true;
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
    toast(reportFriendlyError(errorStage, err));
    return false;
  } finally {
    if (!openedOk && pushedHistory && S.showingHome) {
      leaveAppHistoryEntry();
    }
    hideAppLoader();
  }
}

async function queueJoinPdf(file) {
  const pushedHistory = S.showingHome;
  if (pushedHistory) {
    enterAppHistoryEntry();
  }
  let openedOk = false;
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
    openedOk = true;
    hideToast();
    return true;
  } catch (err) {
    if (err instanceof PdfPasswordCancelledError || err?.name === "PdfPasswordCancelledError") {
      return false;
    }
    toast(reportFriendlyError("open", err));
    return false;
  } finally {
    if (!openedOk && pushedHistory && S.showingHome) {
      leaveAppHistoryEntry();
    }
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
  bindAppEvents({
    library,
    annotations,
    bookmarks,
    reader,
    reflowReader,
    ttsReader,
    textEditor,
    organizer,
    joiner,
    search,
    palette,
    selectionLookup,
    readContextMenu,
    pwa,
    lightboxState,
    bindReadTopbarAutoHide,
    bindReadingScrubber,
    bindCenterTapToggle,
    syncTheme,
    setHomeAppearanceOpen,
    cycleTheme,
    syncAccent,
    syncPaperSelectors,
    setPaper,
    setPaperInk,
    syncBrowserChromeColor,
    setHomeOpenMenuOpen,
    openFilePicker,
    setHomeCloudOpen,
    closeHomePopovers,
    syncInstallUI,
    handleFiles,
    confirmStorageAction,
    paintSidebarThumbBadges,
    syncActionStates,
    syncHomeCards,
    decideLargeFile,
    showWorkspace,
    setModeMenuOpen,
    setMode,
    showHome,
    setPillPopover,
    setInspectorOpen,
    wireNewNoteModal,
    setSidebarOpen,
    setTopbarPinned,
    applyPanelWidths,
    toggleFullscreenMode,
    getNativeFullscreenElement,
    applyFullscreenUIState,
    printCurrentDocument,
    openExportHubModal,
    closeExportHubModal,
    hideFinishFeedback,
    dismissCurrentFinish,
    openAppDocGuide,
    handleGuideAction,
    closeNativePdfNotePopover,
    openExtractTextModal,
    runExtractPdfText,
    closeExtractTextModal,
    setExtractTextFormat,
    setSidebarTab,
    toggleSidebarTab,
    stepActivePage,
    toggleAnnotDock,
    syncTopbarTools,
    updateEbookPref,
    applyEbookPreset,
    syncEbookPrefsUI,
    syncBottomPill,
    handlePickNotesFolder,
    handleReauthNotesFolder,
    handleClearNotesFolder,
    resolveAppDocGuide,
    openPrimaryFile,
    openBookInfoModal,
    closeBookInfoModal,
    openImageLightbox,
    closeImageLightbox,
    updateLightboxTransform,
    setEbookRotation,
    setPdfRotation,
    setReadFitUI,
    setReadFit,
    setReadLayout,
    executeJob,
    clearResultsState,
    closeNewNoteModal,
    ensureReadAnnotTool,
    consumeSilentHistorySync,
    enterAppHistoryEntry,
    showBackExitHint,
    isFullscreenMode,
    getPickerPurpose: () => pickerPurpose,
    setPickerPurpose: (val) => { pickerPurpose = val; },
    getLastHasMarginComments: () => lastHasMarginComments,
    setLastHasMarginComments: (val) => { lastHasMarginComments = val; },
    onCloudBindingsReady: (cloudUI) => {
      scheduleCloudAutoSync = cloudUI.scheduleAutoSync;
      handleDocumentOpenedForCloud = cloudUI.handleDocumentOpened;
      handleManualCloudUpload = cloudUI.handleManualUpload;
      handleManualCloudRemove = cloudUI.handleManualRemove;
      handleOpenStorageGuide = cloudUI.openStorageGuideModal;
      onCloudPopoverOpened = cloudUI.onPopoverOpened;
    },
  });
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
