/** Main orchestrator for Releaf PDF Suite. */

import { EbookDocumentAdapter } from "./adapters/ebook-adapter.js";
import { PdfDocumentAdapter } from "./adapters/pdf-adapter.js";
import { AnnotationsController } from "./annotations.js";
import { BookmarksController } from "./bookmarks.js";
import {
  CloudSyncController,
  getCloudLibraryStats,
  loadCloudPrefs,
  saveCloudPrefs,
} from "./cloud-sync.js";
import { CommandPalette } from "./command-palette.js";
import { exportAnnotatedPdf, exportAnnotationsMarkdown } from "./exporters.js";
import {
  connectDrive,
  disconnectDrive,
  downloadDriveFile,
  getGdriveLinkState,
  hasDriveToken,
  isGdriveConfigured,
  isGdriveLinked,
  pickDriveFiles,
} from "./gdrive-source.js";
import { JoinerController } from "./joiner.js";
import { LibraryController } from "./library.js";
import {
  connectOneDrive,
  disconnectOneDrive,
  downloadOneDriveFile,
  getOneDriveLinkState,
  hasOneDriveToken,
  isOneDriveConfigured,
  isOneDriveLinked,
  listOneDriveFolder,
} from "./onedrive-source.js";
import { OrganizerController } from "./organizer.js";
import { precacheHeavyEditorAssets, saveOutputFile } from "./pdfium-editor.js";
import { ReaderController } from "./reader.js";
import { ReflowReaderController } from "./reflow-reader.js";
import { SearchController } from "./search.js";
import {
  attachFileSource,
  clearSyncFolder,
  extractDroppedEntries,
  getSyncFolderLinkState,
  getSyncFolderRecord,
  pickFilesWithSource,
  pickSyncFolder,
  resolveHandleFile,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
} from "./sources.js";
import {
  APP_VERSION,
  S,
  applyPaper,
  applyPaperInk,
  applyTheme,
  getDeviceMemoryProfile,
  isDesktopWide,
  isEbookPaged,
  isMobileViewport,
  saveAnnotPrefs,
  saveEbookPrefs,
  savePref,
  segments,
  selectedPages,
} from "./state.js";
import {
  docKey,
  estimateLibraryZipBytes,
  exportReleafBackupPayload,
  exportReleafZipBlob,
  idbClearLibrary,
  idbLoadAnnotations,
  idbLoadFileHandle,
  idbLoadLibraryFile,
  idbLoadReadingState,
  idbSaveReadingState,
  importReleafBackupPayload,
  importReleafZip,
  inspectReleafZip,
  isValidReleafBackup,
} from "./storage.js";
import { initTooltips } from "./tooltip.js";
import { ensureJsZip } from "./vendor-loader.js";
import {
  $,
  clamp,
  debounce,
  downloadBytes,
  downloadText,
  el,
  fmtSize,
  hideAppLoader,
  hideToast,
  showAppLoader,
  toast,
} from "./utils.js";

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
  sepia: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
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
let sidebarThumbObserver = null;
let sidebarThumbsBuiltForDoc = null;
const sidebarRenderedThumbs = new Map();
let activeResultUrls = [];
let lastHasMarginComments = false;
let topbarHidden = false;
let suppressTopbarUntil = 0;
let silentHistorySync = false;
let silentHistoryTimer = null;
let backExitHintTimer = null;
let pendingSwReload = false;
let pendingSwWorker = null;
let swReloadTriggered = false;
let isScrubberDragging = false;
let centerTapTimer = null;
let jumpBackHideTimer = null;
let consumingShare = false;
let libraryReadyPromise = Promise.resolve();
const SHARE_CACHE = "releaf-share-v1";
const APP_BASE_URL = new URL("../", import.meta.url);

function cancelCenterTapToggle() {
  clearTimeout(centerTapTimer);
  centerTapTimer = null;
}

function suppressTopbarAutoHide(ms = 380) {
  suppressTopbarUntil = Math.max(suppressTopbarUntil, performance.now() + ms);
}

function setTopbarHidden(hidden) {
  const canHide =
    S.mode === "read" &&
    Boolean(S.doc) &&
    !S.topbarPinned &&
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
  onPaperChange: (paper) => syncPaperSelectors(paper),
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

function syncJumpBackUI(hist = reader.jumpHistory) {
  const btn = $("jumpBackBtn");
  const num = $("jumpBackPageNum");
  if (!btn) return;
  clearTimeout(jumpBackHideTimer);
  const target = hist?.at(-1);
  if (!target || S.mode !== "read" || S.showingHome || S.showingResults) {
    btn.hidden = true;
    return;
  }
  if (num) num.textContent = String(target);
  btn.hidden = false;
  jumpBackHideTimer = setTimeout(() => {
    btn.hidden = true;
  }, 8000);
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
  onFontSizeDelta: (delta) => updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize + delta, 14, 28)),
});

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

async function exportAnnotatedPdfFromLibrary(file, expectedMeta) {
  if (!isPdfFile(file)) return;
  showAppLoader("Preparando PDF anotado…", 90);
  let adapter = null;
  try {
    adapter = await PdfDocumentAdapter.open(file);
    const annots = await idbLoadAnnotations(adapter);
    if (!annots.length) {
      toast("Este documento não possui anotações para exportar.");
      return;
    }
    await exportAnnotatedPdf(adapter, annots, {
      confirmAnnotatedPagesOnly: confirmAnnotatedPagesOnlyExport,
    });
  } catch (err) {
    toast(`Não foi possível exportar "${expectedMeta?.name || file.name}": ${err.message}`);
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
  onJumpToAnnotation: (item, opts = {}) => {
    if (!item) return;
    if (S.mode !== "read") setMode("read");
    if (S.doc?.isReflow) {
      reflowReader.goToPage(item.page);
      requestAnimationFrame(() => reflowReader.scrollToAnnotation(item.id));
    } else {
      const normY = item.y ?? item.rects?.[0]?.y ?? item.points?.[0]?.y ?? 0;
      reader.scrollToNormalizedPoint(item.page, normY, { smooth: opts.smooth !== false });
      requestAnimationFrame(() => reader.flashAnnotation(item.page, item.id));
    }
    if (isMobileViewport()) setSidebarOpen(false);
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

const palette = new CommandPalette({
  getCommands: () => buildCommandList(),
});

function buildCommandList() {
  const isReflow = Boolean(S.doc?.isReflow);
  const cmds = [
    { group: "Navegação", label: "Buscar texto no PDF…", shortcut: "⌘F", requiresDoc: true, run: () => { setMode("read"); search.open(); } },
    ...(S.doc && !isReflow && reader.jumpHistory?.length ? [{ group: "Navegação", label: "Voltar à página anterior do salto", shortcut: "Alt+←", requiresDoc: true, run: () => reader.jumpBack() }] : []),
    ...(S.doc ? [{ group: "Navegação", label: "Imprimir documento", shortcut: "⌘P", requiresDoc: true, run: () => printCurrentDocument() }] : []),
    { group: "Navegação", label: "Abrir arquivo (PDF, EPUB, MD, TXT)...", shortcut: "O", keywords: "open file", run: () => openFilePicker("default") },
    { group: "Navegação", label: "Abrir biblioteca local (Retomar)", keywords: "library biblioteca estante livros retomar", run: () => library.openModal() },
    ...(S.doc ? [{ group: "Navegação", label: "Marcar página / posição atual", shortcut: "B", requiresDoc: true, run: () => bookmarks.toggleCurrent() }] : []),
    ...(S.doc ? [{ group: "Navegação", label: "Alternar salvamento offline deste documento", keywords: "offline biblioteca estante fixar", run: () => library.togglePinCurrentDoc() }] : []),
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
    { group: "Anotar", label: S.annotBarOpen ? "Ocultar barra de anotações" : "Abrir barra de anotações", shortcut: "A", requiresDoc: true, run: () => toggleAnnotDock() },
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
    { group: "Anotar", label: "Alternar menu rápido ao selecionar texto", requiresDoc: true, run: () => annotations.setSelectionPopoverEnabled(!S.annotPrefs.selectionPopover) },
    { group: "Anotar", label: "Alternar balões de comentários", requiresDoc: true, run: () => annotations.setShowCommentBalloons(!annotations.areCommentBalloonsVisible()) },
    { group: "Anotar", label: isReflow ? "Personalizar cores e transparência" : "Personalizar cores, alfa e reconhecimento", requiresDoc: true, run: () => { setMode("read"); setInspectorOpen(true); $("annotPrefsSection")?.scrollIntoView({ behavior: "smooth" }); } },
    { group: "Anotar", label: S.sidebarOpen && S.sidebarTab === "annotations" ? "Fechar anotações do livro" : "Abrir anotações do livro", requiresDoc: true, run: () => { setMode("read"); toggleSidebarTab("annotations"); } },
    ...(!isReflow ? [{ group: "Anotar", label: "Exportar PDF com anotações", requiresDoc: true, run: () => annotations.exportAnnotatedPdf() }] : []),
    { group: "Anotar", label: "Exportar notas em Markdown (.md)", requiresDoc: true, run: () => annotations.exportMarkdown() },
    { group: "Anotar", label: "Exportar flashcards Anki (.csv)", requiresDoc: true, run: () => annotations.exportAnkiCsv() },
    { group: "Visualização", label: S.topbarPinned ? "Desafixar barra superior" : "Fixar barra superior", requiresDoc: true, run: () => setTopbarPinned(!S.topbarPinned) },
    { group: "Visualização", label: S.sidebarOpen ? "Recolher barra lateral" : "Abrir barra lateral", shortcut: "[", run: () => setSidebarOpen(!S.sidebarOpen) },
    { group: "Visualização", label: S.inspectorOpen ? "Fechar opções / inspetor" : "Abrir opções / inspetor", shortcut: "]", run: () => setInspectorOpen(!S.inspectorOpen) },
    ...(isReflow
      ? [
          { group: "Leitor", label: "Ebook: Rolagem contínua", requiresDoc: true, run: () => updateEbookPref("layout", "scroll") },
          { group: "Leitor", label: "Ebook: Página única", requiresDoc: true, run: () => updateEbookPref("layout", "paged") },
          { group: "Leitor", label: "Ebook: Duas páginas (lado a lado)", requiresDoc: true, run: () => updateEbookPref("layout", "spread") },
          { group: "Leitor", label: "Ebook: Girar página 90°", requiresDoc: true, run: () => setEbookRotation((S.ebookRotation + 90) % 360) },
          { group: "Leitor", label: "Ebook: Restaurar rotação (0°)", requiresDoc: true, run: () => setEbookRotation(0) },
          { group: "Leitor", label: "Ebook: Aumentar tamanho da fonte", requiresDoc: true, run: () => updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize + 2, 14, 28)) },
          { group: "Leitor", label: "Ebook: Diminuir tamanho da fonte", requiresDoc: true, run: () => updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize - 2, 14, 28)) },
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
  return cmds;
}

function toggleAnnotDock() {
  if (!S.doc) return;
  if (S.mode !== "read") setMode("read");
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
        : "#f6f6f4";
  meta.setAttribute("content", color);
}

function cyclePaper() {
  const next = PAPER_ORDER[(PAPER_ORDER.indexOf(S.paper) + 1) % PAPER_ORDER.length];
  setPaper(next);
  toast(PAPER_LABELS[next] || next, 1800);
}

function setPaper(paper) {
  applyPaper(paper);
  reader.setPaper(S.paper);
  if ($("reflowView")) $("reflowView").dataset.paper = S.paper;
  if ($("viewWorkspace")) $("viewWorkspace").dataset.paper = S.paper;
  syncPaperSelectors(S.paper);
  syncBrowserChromeColor();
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
}

function highlightActiveOutline(currentPage) {
  const list = $("sidebarTocList");
  if (!list || !S.doc?.outline?.length) return;
  let activeIdx = -1;
  S.doc.outline.forEach((entry, idx) => {
    if (S.doc.isReflow) {
      if ((entry.chapterIndex ?? entry.page - 1) <= S.chapterIndex) activeIdx = idx;
    } else if (entry.page <= currentPage) {
      activeIdx = idx;
    }
  });
  list.querySelectorAll("button").forEach((btn, idx) => {
    btn.classList.toggle("is-current", S.mode === "read" && idx === activeIdx);
  });
}

function entryRange(idx) {
  const list = S.doc?.outline || [];
  const entry = list[idx];
  let end = S.doc.pageCount;
  for (let j = idx + 1; j < list.length; j++) {
    if (list[j].level <= entry.level) {
      end = Math.max(entry.page, list[j].page - 1);
      break;
    }
  }
  return { start: entry.page, end };
}

function jumpToOutlineEntry(entry, idx = -1) {
  if (!S.doc) return;
  if (S.doc.isReflow) {
    if (S.mode !== "read") setMode("read");
    reflowReader.goToChapter(entry.chapterIndex ?? entry.page - 1, entry.anchorId || "");
  } else if (S.mode === "read") {
    reader.recordJumpFrom(S.readPage, entry.page);
    reader.goToPage(entry.page);
  } else if (S.mode === "extract") {
    const i = idx >= 0 ? idx : S.doc.outline.indexOf(entry);
    const range = i >= 0 ? entryRange(i) : { start: entry.page, end: entry.page };
    organizer.setSelection(range.start, range.end);
  } else if (CUTTING(S.mode)) {
    organizer.scrollToPage(entry.page);
  } else {
    setMode("read");
    reader.goToPage(entry.page);
  }
  if (isMobileViewport()) setSidebarOpen(false);
}

function setSidebarTab(tab) {
  const valid =
    tab === "pages" || tab === "annotations" || tab === "bookmarks" ? tab : "outline";
  S.sidebarTab = valid;
  $("sidebarTabOutline")?.classList.toggle("is-active", S.sidebarTab === "outline");
  $("sidebarTabOutline")?.setAttribute("aria-selected", String(S.sidebarTab === "outline"));
  $("sidebarTabPages")?.classList.toggle("is-active", S.sidebarTab === "pages");
  $("sidebarTabPages")?.setAttribute("aria-selected", String(S.sidebarTab === "pages"));
  $("sidebarTabAnnotations")?.classList.toggle("is-active", S.sidebarTab === "annotations");
  $("sidebarTabAnnotations")?.setAttribute("aria-selected", String(S.sidebarTab === "annotations"));
  $("sidebarTabBookmarks")?.classList.toggle("is-active", S.sidebarTab === "bookmarks");
  $("sidebarTabBookmarks")?.setAttribute("aria-selected", String(S.sidebarTab === "bookmarks"));
  if ($("sidebarOutlinePane")) $("sidebarOutlinePane").hidden = S.sidebarTab !== "outline";
  if ($("sidebarPagesPane")) $("sidebarPagesPane").hidden = S.sidebarTab !== "pages";
  if ($("sidebarAnnotationsPane")) $("sidebarAnnotationsPane").hidden = S.sidebarTab !== "annotations";
  if ($("sidebarBookmarksPane")) $("sidebarBookmarksPane").hidden = S.sidebarTab !== "bookmarks";
  if (S.sidebarTab === "pages") {
    if (S.sidebarOpen) ensureSidebarThumbs();
    highlightActiveSidebarThumb(S.readPage);
  } else if (S.sidebarTab === "annotations") {
    annotations.renderInspectorList();
  }
  syncSidebarTriggerStates();
}

function syncSidebarTriggerStates() {
  const annotsOpen = S.sidebarOpen && S.sidebarTab === "annotations";
  const outlineOpen = S.sidebarOpen && S.sidebarTab === "outline";

  const annotBtn = $("annotOpenListBtn");
  if (annotBtn) {
    annotBtn.classList.toggle("is-active", annotsOpen);
    annotBtn.setAttribute("aria-expanded", String(annotsOpen));
  }
  $("pillAnnotsListBtn")?.classList.toggle("is-active", annotsOpen);

  const navStatusBtn = $("annotNavStatusBtn");
  if (navStatusBtn) {
    navStatusBtn.classList.toggle("is-active", outlineOpen);
    navStatusBtn.setAttribute("aria-expanded", String(outlineOpen));
  }

  if (S.doc?.isReflow) {
    const readStatusBtn = $("readStatusBtn");
    if (readStatusBtn) {
      readStatusBtn.classList.toggle("is-active", outlineOpen);
      readStatusBtn.setAttribute("aria-expanded", String(outlineOpen));
    }
  }
  annotations.syncNotesPanelVisibility(annotsOpen);
}

function toggleSidebarTab(tab) {
  if (S.sidebarOpen && S.sidebarTab === tab) {
    setSidebarOpen(false);
    return;
  }
  setSidebarTab(tab);
  setSidebarOpen(true);
}

function syncSidebarBookHeader() {
  const titleEl = $("sidebarBookTitle");
  const metaEl = $("sidebarBookMeta");
  const coverEl = $("sidebarBookCover");
  if (!titleEl || !metaEl || !coverEl) return;
  if (!S.doc) {
    titleEl.textContent = "Documento";
    metaEl.textContent = "";
    coverEl.replaceChildren();
    return;
  }
  titleEl.textContent = S.doc.title || S.doc.name || "Documento";
  const countStr = S.doc.isReflow
    ? `${S.doc.pageCount} cap.`
    : `${S.doc.pageCount} págs.`;
  metaEl.textContent = S.doc.author ? `${S.doc.author} · ${countStr}` : `${S.doc.formatLabel || "PDF"} · ${countStr}`;
  coverEl.replaceChildren();
  const coverUrl = library.getEntryCover(S.doc);
  if (coverUrl) {
    const img = document.createElement("img");
    img.src = coverUrl;
    img.alt = "";
    coverEl.appendChild(img);
  } else {
    coverEl.appendChild(el("span", "sidebar-book-fmt", S.doc.formatLabel || "PDF"));
  }
}

function paintSidebarOutline() {
  const container = $("sidebarDocNav");
  const list = $("sidebarTocList");
  const count = $("sidebarTocCount");
  if (!container || !list || !count) return;

  list.replaceChildren();
  if (!S.doc) {
    container.hidden = true;
    return;
  }

  container.hidden = false;
  count.textContent = String(S.doc.outline.length);

  if (!S.doc.outline.length) {
    list.appendChild(el("li", "outline-empty", "Sem marcadores válidos. Use a aba Páginas."));
    return;
  }

  S.doc.outline.forEach((entry, idx) => {
    const li = el("li");
    const btn = el("button", "outline-item");
    btn.type = "button";
    btn.style.paddingLeft = `${10 + (entry.level - 1) * 12}px`;
    btn.append(el("span", "outline-title", entry.title), el("span", "outline-page", String(entry.page)));
    btn.onclick = () => jumpToOutlineEntry(entry, idx);
    li.appendChild(btn);
    list.appendChild(li);
  });

  highlightActiveOutline(S.readPage);
}

function teardownSidebarThumbs() {
  sidebarThumbObserver?.disconnect();
  sidebarThumbObserver = null;
  $("sidebarThumbList")?.replaceChildren();
  sidebarThumbsBuiltForDoc = null;
}

function ensureSidebarThumbs() {
  if (S.doc && !S.doc.isReflow && sidebarThumbsBuiltForDoc !== S.doc) {
    buildSidebarThumbs();
  }
}

function buildSidebarThumbs() {
  const list = $("sidebarThumbList");
  const count = $("sidebarPagesCount");
  if (!list || !count) return;

  sidebarThumbObserver?.disconnect();
  list.replaceChildren();
  sidebarRenderedThumbs.clear();

  if (!S.doc) {
    sidebarThumbsBuiltForDoc = null;
    count.textContent = "0";
    return;
  }

  sidebarThumbsBuiltForDoc = S.doc;
  count.textContent = String(S.doc.pageCount);
  sidebarThumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const btn = entry.target;
        btn.dataset.thumbVisible = entry.isIntersecting ? "1" : "0";
        if (!entry.isIntersecting) continue;
        if (btn.querySelector("img") || btn.dataset.loadingThumb === "1") continue;
        const pageNo = Number(btn.dataset.page);
        renderSidebarThumb(pageNo, btn);
      }
    },
    { root: $("sidebarPagesPane"), rootMargin: "260px 0px" }
  );

  const frag = document.createDocumentFragment();
  for (let p = 1; p <= S.doc.pageCount; p++) {
    const li = el("li");
    const btn = el("button", "sidebar-thumb-item");
    btn.type = "button";
    btn.dataset.page = String(p);

    const frame = el("div", "sidebar-thumb-frame");
    frame.appendChild(el("div", "sidebar-thumb-ph"));

    const foot = el("div", "sidebar-thumb-foot");
    foot.append(el("span", "sidebar-thumb-num", `Pág. ${p}`), el("span", "thumb-annot-dot"));

    btn.append(frame, foot);
    btn.onclick = () => {
      if (S.mode === "read") {
        reader.goToPage(p);
      } else if (S.mode === "extract" || CUTTING(S.mode)) {
        organizer.scrollToPage(p);
      } else {
        setMode("read");
        reader.goToPage(p);
      }
      if (isMobileViewport()) setSidebarOpen(false);
    };

    li.appendChild(btn);
    frag.appendChild(li);
    sidebarThumbObserver.observe(btn);
  }
  list.appendChild(frag);
  paintSidebarThumbBadges();
  bookmarks.syncVisualRibbons();
  highlightActiveSidebarThumb(S.readPage);
}

async function renderSidebarThumb(pageNo, btn) {
  if (!S.doc) return;
  btn.dataset.loadingThumb = "1";
  try {
    const url = await S.doc.renderThumbnail(pageNo, 160);
    const ph = btn.querySelector(".sidebar-thumb-ph");
    if (!ph || !btn.isConnected) return;
    const img = new Image();
    img.alt = `Miniatura página ${pageNo}`;
    img.src = url;
    img.onload = () => {
      if (ph.isConnected) {
        ph.replaceWith(img);
        sidebarRenderedThumbs.delete(pageNo);
        sidebarRenderedThumbs.set(pageNo, btn);
        for (const [oldPage, oldBtn] of [...sidebarRenderedThumbs.entries()]) {
          if (sidebarRenderedThumbs.size <= 60) break;
          if (oldPage === pageNo || oldBtn.dataset.thumbVisible === "1") continue;
          const oldImg = oldBtn.querySelector("img");
          if (oldImg) oldImg.replaceWith(el("div", "sidebar-thumb-ph"));
          sidebarRenderedThumbs.delete(oldPage);
        }
      }
    };
  } catch {
    // Keep placeholder if thumbnail fails.
  } finally {
    delete btn.dataset.loadingThumb;
  }
}

function paintSidebarThumbBadges() {
  const counts = new Map();
  for (const item of S.annotations) {
    counts.set(item.page, (counts.get(item.page) || 0) + 1);
  }
  $("sidebarThumbList")?.querySelectorAll(".sidebar-thumb-item").forEach((btn) => {
    const pageNo = Number(btn.dataset.page);
    const n = counts.get(pageNo) || 0;
    const dot = btn.querySelector(".thumb-annot-dot");
    if (dot) {
      dot.hidden = n === 0;
      dot.textContent = n > 0 ? String(n) : "";
    }
  });
}

function highlightActiveSidebarThumb(currentPage) {
  const list = $("sidebarThumbList");
  if (!list) return;
  list.querySelectorAll(".sidebar-thumb-item").forEach((btn) => {
    const active = Number(btn.dataset.page) === currentPage;
    btn.classList.toggle("is-current", active);
    if (active && S.sidebarTab === "pages") {
      btn.scrollIntoView({ block: "nearest" });
    }
  });
}

function setSidebarOpen(open) {
  S.sidebarOpen = open;
  if (open) {
    setPillPopover(null);
    setTopbarHidden(false);
    applyPanelWidths();
  }
  const ws = $("viewWorkspace");
  if (ws) ws.classList.toggle("sidebar-closed", !open);
  for (const id of ["wsSidebarBtn", "pillToolSidebarBtn"]) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle("is-active", open);
    btn.setAttribute("aria-expanded", String(open));
  }
  const backdrop = $("sidebarBackdrop");
  if (backdrop) backdrop.hidden = !(open && !isDesktopWide());
  if (open && S.sidebarTab === "pages") {
    ensureSidebarThumbs();
  }
  syncSidebarTriggerStates();
}

function setInspectorOpen(open) {
  S.inspectorOpen = open;
  if (open) {
    setPillPopover(null);
    setTopbarHidden(false);
    applyPanelWidths();
  }
  const ws = $("viewWorkspace");
  if (ws) ws.classList.toggle("inspector-closed", !open);
  for (const id of ["inspectorToggle", "pillInspectorBtn", "pillOptionsBtn"]) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle("is-active", open);
    btn.setAttribute("aria-expanded", String(open));
  }
  const backdrop = $("inspectorBackdrop");
  if (backdrop) backdrop.hidden = !(open && !isDesktopWide());
}

const DEFAULT_SIDEBAR_W = 284;
const DEFAULT_INSPECTOR_W = 304;
const MIN_SIDEBAR_W = 220;
const MIN_INSPECTOR_W = 240;
const MAX_PANEL_W = 520;
const MIN_STAGE_W = 320;

let panelWidths = { sidebar: DEFAULT_SIDEBAR_W, inspector: DEFAULT_INSPECTOR_W };

function clampPanelWidth(side, rawWidth, otherWidth = 0) {
  const minW = side === "left" ? MIN_SIDEBAR_W : MIN_INSPECTOR_W;
  let maxW = MAX_PANEL_W;
  if (isDesktopWide()) {
    const reservedOther =
      side === "left"
        ? S.inspectorOpen
          ? otherWidth
          : 0
        : S.sidebarOpen
          ? otherWidth
          : 0;
    maxW = Math.min(MAX_PANEL_W, Math.max(minW, window.innerWidth - MIN_STAGE_W - reservedOther));
  } else {
    const ratio = side === "left" ? 0.84 : 0.9;
    maxW = Math.min(MAX_PANEL_W, Math.max(minW, Math.floor(window.innerWidth * ratio)));
  }
  return Math.round(
    clamp(Number(rawWidth) || (side === "left" ? DEFAULT_SIDEBAR_W : DEFAULT_INSPECTOR_W), minW, maxW),
  );
}

function applyPanelWidths({
  sidebarW = panelWidths.sidebar,
  inspectorW = panelWidths.inspector,
  persist = false,
} = {}) {
  const nextSidebar = clampPanelWidth("left", sidebarW, inspectorW);
  const nextInspector = clampPanelWidth("right", inspectorW, nextSidebar);
  panelWidths = { sidebar: nextSidebar, inspector: nextInspector };
  const ws = $("viewWorkspace");
  if (ws) {
    ws.style.setProperty("--sidebar-w", `${nextSidebar}px`);
    ws.style.setProperty("--inspector-w", `${nextInspector}px`);
  }
  if (persist) {
    savePref("releaf-sidebar-w", String(nextSidebar));
    savePref("releaf-inspector-w", String(nextInspector));
  }
}

function loadPanelWidths() {
  try {
    const s = Number(localStorage.getItem("releaf-sidebar-w"));
    const i = Number(localStorage.getItem("releaf-inspector-w"));
    applyPanelWidths({
      sidebarW: Number.isFinite(s) && s > 0 ? s : DEFAULT_SIDEBAR_W,
      inspectorW: Number.isFinite(i) && i > 0 ? i : DEFAULT_INSPECTOR_W,
    });
  } catch {
    applyPanelWidths({ sidebarW: DEFAULT_SIDEBAR_W, inspectorW: DEFAULT_INSPECTOR_W });
  }
}

function bindPanelResizer(handleId, side) {
  const handle = $(handleId);
  const ws = $("viewWorkspace");
  const targetPanel = $(side === "left" ? "sidebar" : "inspector");
  if (!handle || !ws || !targetPanel) return;

  let dragState = null;

  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || isMobileViewport()) return;
    e.preventDefault();
    const startW =
      Math.round(targetPanel.getBoundingClientRect().width) ||
      (side === "left" ? panelWidths.sidebar : panelWidths.inspector);
    dragState = { pointerId: e.pointerId, startX: e.clientX, startW };
    handle.setPointerCapture?.(e.pointerId);
    handle.classList.add("is-dragging");
    ws.classList.add("is-resizing-panel");
  });

  handle.addEventListener("pointermove", (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const delta = side === "left" ? e.clientX - dragState.startX : dragState.startX - e.clientX;
    const rawW = dragState.startW + delta;
    if (side === "left") {
      applyPanelWidths({ sidebarW: rawW, inspectorW: panelWidths.inspector });
    } else {
      applyPanelWidths({ sidebarW: panelWidths.sidebar, inspectorW: rawW });
    }
  });

  const finishDrag = (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    dragState = null;
    handle.releasePointerCapture?.(e.pointerId);
    handle.classList.remove("is-dragging");
    ws.classList.remove("is-resizing-panel");
    applyPanelWidths({ persist: true });
    window.dispatchEvent(new Event("resize"));
  };

  handle.addEventListener("pointerup", finishDrag);
  handle.addEventListener("pointercancel", finishDrag);

  handle.addEventListener("dblclick", (e) => {
    e.preventDefault();
    if (side === "left") {
      applyPanelWidths({ sidebarW: DEFAULT_SIDEBAR_W, inspectorW: panelWidths.inspector, persist: true });
    } else {
      applyPanelWidths({ sidebarW: panelWidths.sidebar, inspectorW: DEFAULT_INSPECTOR_W, persist: true });
    }
    window.dispatchEvent(new Event("resize"));
  });
}

function initPanelResizers() {
  loadPanelWidths();
  bindPanelResizer("sidebarResizer", "left");
  bindPanelResizer("inspectorResizer", "right");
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
  if (viewPop) viewPop.hidden = !showView;
  if (morePop) morePop.hidden = !showMore;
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
    const isReflow = Boolean(S.doc?.isReflow);
    const hasAnnots = S.annotations.some((a) => !a._isDraft);
    const hasDocNote = Boolean(String(S.docNote || "").trim());
    const expPdf = $("pillExportPdfBtn");
    if (expPdf) {
      expPdf.hidden = isReflow;
      expPdf.disabled = !hasAnnots;
    }
    const expMd = $("pillExportMdBtn");
    if (expMd) {
      expMd.disabled = !(hasAnnots || hasDocNote);
    }
    const expAnki = $("pillExportAnkiBtn");
    if (expAnki) {
      expAnki.disabled = !hasAnnots;
    }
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

async function printCurrentDocument() {
  if (!S.doc) return;
  if (S.doc.isReflow) {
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
  S.ebookPrefs[key] = val;
  saveEbookPrefs(S.ebookPrefs);
  syncEbookPrefsUI();
  reflowReader.applyPreferences();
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

function syncEbookPrefsUI() {
  const p = S.ebookPrefs;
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
    const active = btn.dataset.ebookWidth === p.width;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll("[data-ebook-align]").forEach((btn) => {
    const active = btn.dataset.ebookAlign === p.align;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  if ($("pillFontSizeLabel")) $("pillFontSizeLabel").textContent = `${p.fontSize}px`;
  if ($("rfLineHeightLabel")) $("rfLineHeightLabel").textContent = `${p.lineHeight.toFixed(1)}`;
  const rotBtn = $("rfRotateResetBtn");
  if (rotBtn) {
    rotBtn.textContent = `${S.ebookRotation || 0}°`;
    rotBtn.classList.toggle("is-active", Boolean(S.ebookRotation));
  }
  if ($("rfVirtualBreaksGroup")) $("rfVirtualBreaksGroup").hidden = isEbookPaged(p);
  if ($("rfVirtualBreaksCheck")) $("rfVirtualBreaksCheck").checked = Boolean(p.virtualBreaks);
  if ($("rfVirtualBreakHeight")) {
    $("rfVirtualBreakHeight").value = String(p.virtualBreakHeight);
    $("rfVirtualBreakHeight").disabled = !p.virtualBreaks;
  }
  if ($("rfVirtualBreakHeightVal")) $("rfVirtualBreakHeightVal").textContent = `${p.virtualBreakHeight}px`;
  if ($("rfVirtualBreakHeightWrap")) $("rfVirtualBreakHeightWrap").classList.toggle("is-disabled", !p.virtualBreaks);
}

function syncDocumentKindUI() {
  const isReflow = Boolean(S.doc?.isReflow);
  const badge = $("docFormatBadge");
  if (badge) {
    badge.hidden = !S.doc;
    badge.textContent = S.doc ? S.doc.formatLabel || "PDF" : "";
    badge.dataset.kind = S.doc?.kind || "pdf";
  }

  if ($("pdfAdvancedOpts")) $("pdfAdvancedOpts").hidden = isReflow;
  if ($("ebookAdvancedOpts")) $("ebookAdvancedOpts").hidden = !isReflow;
  if ($("pdfPenOnlyOpts")) $("pdfPenOnlyOpts").hidden = isReflow;
  if ($("optSectionRec")) $("optSectionRec").hidden = isReflow;
  if ($("pillPdfModesGroup")) $("pillPdfModesGroup").hidden = isReflow;
  if ($("exportAnnotatedPdfBtn")) $("exportAnnotatedPdfBtn").hidden = isReflow;
  if ($("sidebarTabPages")) $("sidebarTabPages").hidden = isReflow;
  if ($("pillViewPdf")) $("pillViewPdf").hidden = isReflow;
  if ($("pillViewEbook")) $("pillViewEbook").hidden = !isReflow;
  if ($("statPagesLabel")) $("statPagesLabel").textContent = isReflow ? "Cap." : "Págs.";
  if ($("searchInput")) {
    const searchPh = isReflow ? "Buscar no livro…" : "Buscar no PDF…";
    $("searchInput").placeholder = searchPh;
    $("searchInput").setAttribute("aria-label", searchPh);
  }
  if ($("annotFilterCurrentPage")) {
    $("annotFilterCurrentPage").textContent = isReflow ? "Cap. atual" : "Pág. atual";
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
  syncEbookPrefsUI();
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

  $("readerView").hidden = mode !== "read" || Boolean(S.doc?.isReflow);
  if ($("reflowView")) $("reflowView").hidden = mode !== "read" || !S.doc?.isReflow;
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
    read: "Leitura & Opções",
    extract: "Extrair páginas",
    ranges: "Dividir documento",
    chapters: "Dividir por capítulos",
    join: "Combinar arquivos",
  };
  $("inspectorTitle").textContent = titleMap[mode] || "Opções";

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

function showHome({ fromHistory = false } = {}) {
  if (pendingSwReload && !S.doc && !S.join.length && !S.isRunning) {
    activatePendingSw();
    return;
  }
  S.showingHome = true;
  S.showingResults = false;
  clearResultsState();
  palette.close();
  search.close();
  annotations.closeNotePopover();
  annotations.hideSelectionPopover();
  annotations.setDockOpen(false);
  bookmarks.closeEditor();
  reflowReader.closeFootnotePopover();
  setModeMenuOpen(false);
  setHomeAppearanceOpen(false);
  setPillPopover(null);
  setSidebarOpen(false);
  setInspectorOpen(false);
  setTopbarHidden(false);
  library.closeRemoveModal();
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

async function openPrimaryFile(file, { forceRead = false, targetMode = null } = {}) {
  setHomeAppearanceOpen(false);
  const isEbook = EbookDocumentAdapter.canHandle(file);
  try {
    showAppLoader(isEbook ? "Abrindo livro…" : "Abrindo PDF…", 90);

    if (isEbook) {
      const adapter = await new EbookDocumentAdapter().open(file);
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
      lastHasMarginComments = S.annotations.some((a) => a.type === "note" || !!a.comment);
      const savedReading = await idbLoadReadingState(adapter);

      paintSidebarOutline();
      bookmarks.paintSidebarList();
      setSidebarTab("outline");
      syncDocumentKindUI();
      setMode("read");
      reflowReader.open(adapter, savedReading);
      bookmarks.syncButtons();
      await library.recordOpenedDocument(adapter, getCurrentDocProgress());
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

    const adapter = await PdfDocumentAdapter.open(file);
    const prevDoc = S.doc;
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
    toast(`Não foi possível abrir o arquivo: ${err.message}`);
    return false;
  } finally {
    hideAppLoader();
  }
}

async function queueJoinPdf(file) {
  try {
    showAppLoader(`Carregando ${file.name}…`, 90);
    const entry = await PdfDocumentAdapter.inspectForJoin(file);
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
    toast(err.message);
    return false;
  } finally {
    hideAppLoader();
  }
}

function isPdfFile(file) {
  const name = String(file?.name || "").toLowerCase();
  if (name.endsWith(".pdf")) return true;
  const mime = String(file?.type || "").split(";")[0].trim().toLowerCase();
  return mime === "application/pdf" || mime === "application/x-pdf";
}

function normalizeSharedFileName(rawName, mimeType) {
  const base = String(rawName || "documento").trim() || "documento";
  if (/\.(pdf|epub|md|markdown|txt)$/i.test(base)) return base;
  const mime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  if (mime === "application/pdf" || mime === "application/x-pdf") return `${base}.pdf`;
  if (mime === "application/epub+zip" || mime === "application/epub") return `${base}.epub`;
  if (mime === "text/markdown" || mime === "text/x-markdown") return `${base}.md`;
  if (mime === "text/plain") return `${base}.txt`;
  return base;
}

async function sniffSharedFileType(blob, rawName, rawMime) {
  let mime = String(rawMime || blob?.type || "").split(";")[0].trim().toLowerCase();
  const base = String(rawName || "documento").trim() || "documento";
  if (/\.(pdf|epub|md|markdown|txt)$/i.test(base)) {
    return { name: base, type: mime };
  }
  if (!mime || mime === "application/octet-stream") {
    try {
      const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      if (head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) {
        mime = "application/pdf";
      } else if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
        mime = "application/epub+zip";
      }
    } catch {
      // Ignore header read error.
    }
  }
  return { name: normalizeSharedFileName(base, mime), type: mime };
}

async function consumeSharedFiles() {
  if (location.search.includes("share-target")) {
    try {
      const url = new URL(location.href);
      url.searchParams.delete("share-target");
      history.replaceState(history.state || { releafView: "home" }, "", url.pathname + url.search + url.hash);
    } catch {
      // Ignore history API restrictions.
    }
  }
  if (consumingShare || !("caches" in window)) return;
  consumingShare = true;
  try {
    await libraryReadyPromise;
    const cache = await caches.open(SHARE_CACHE);
    const manifestKey = new URL("releaf-shared/manifest.json", APP_BASE_URL).href;
    const manifestRes = await cache.match(manifestKey);
    if (!manifestRes) return;

    const payload = await manifestRes.json().catch(() => null);
    const files = [];
    if (payload?.files?.length) {
      for (const meta of payload.files) {
        const fileRes = meta?.key ? await cache.match(meta.key) : null;
        if (!fileRes) continue;
        const blob = await fileRes.blob();
        const { name, type } = await sniffSharedFileType(blob, meta.name, meta.type);
        files.push(
          new File([blob], name, {
            type,
            lastModified: meta.lastModified || Date.now(),
          }),
        );
      }
    }

    const keys = await cache.keys();
    await Promise.all(keys.map((k) => cache.delete(k)));

    if (!files.length && (payload?.text || payload?.url || payload?.title)) {
      const content = [payload.title, payload.text, payload.url].filter(Boolean).join("\n\n");
      const rawTitle = (payload.title || "nota-compartilhada").slice(0, 48).replace(/[\\/:*?"<>|]+/g, "-");
      files.push(new File([content], `${rawTitle || "nota-compartilhada"}.txt`, { type: "text/plain" }));
    }

    if (files.length) {
      const allPdfs = files.length > 1 && files.every((f) => isPdfFile(f));
      await handleFiles(files, allPdfs ? "join" : "read");
    }
  } catch {
    // Ignore cache read errors on restricted contexts.
  } finally {
    consumingShare = false;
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
  const supported = files.filter((f) => isPdfFile(f) || EbookDocumentAdapter.canHandle(f));
  if (!supported.length) {
    toast("Selecione um arquivo PDF, EPUB, Markdown (.md) ou TXT válido.");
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
  const pdfOnly = isJoin || activeTask === "extract" || activeTask === "ranges";

  const triggerLegacyInput = () => {
    const input = $("fileInput");
    if (!input) return;
    input.multiple = isJoin;
    input.accept = pdfOnly
      ? "application/pdf,.pdf"
      : ".pdf,.epub,.md,.markdown,.txt,application/pdf,application/epub+zip,text/markdown,text/plain";
    input.click();
  };

  if (!supportsFileSystemAccess()) {
    triggerLegacyInput();
    return;
  }

  pickFilesWithSource({ multiple: isJoin, pdfOnly }).then((res) => {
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
    toast(`Erro ao processar PDF: ${err.message}`);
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
        const chIdx = getReflowChapterAtPct(pct);
        const chapTitle = getCurrentChapterTitle(chIdx);
        tooltip.textContent = chapTitle ? `${Math.round(pct)}% · ${chapTitle}` : `${Math.round(pct)}%`;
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
        const targetCh = getReflowChapterAtPct(pct);
        if (targetCh !== S.chapterIndex) {
          await reflowReader.goToChapter(targetCh, "", { restoreScroll: false });
        } else if (!isEbookPaged() && $("reflowViewport")) {
          const vp = $("reflowViewport");
          const totalWords = Math.max(0, S.doc.totalWords || 0);
          const ch = S.doc.chapters[targetCh] || { wordStart: 0, wordCount: 0 };
          let intraFrac = 0;
          if (totalWords > 0) {
            const targetWord = (pct / 100) * totalWords;
            intraFrac = clamp((targetWord - (ch.wordStart || 0)) / Math.max(1, ch.wordCount || 1), 0, 1);
          } else {
            const chCount = Math.max(1, S.doc.chapters.length);
            intraFrac = clamp((pct / 100) * chCount - targetCh, 0, 1);
          }
          const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
          vp.scrollTop = intraFrac * maxScroll;
          syncReaderStatus(targetCh + 1, S.doc.pageCount);
        }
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
        const isContinuous = S.doc.isReflow
          ? !isEbookPaged()
          : reader.effectiveLayout() === "continuous";
        if (!isContinuous && (relX < 0.22 || relX > 0.78)) return;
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
  document.addEventListener("pointerdown", (e) => {
    if (!$("homeOpenPopover")?.hidden && !e.target.closest("#homeOpenWrap")) {
      setHomeOpenMenuOpen(false);
    }
    if (!$("homeCloudPopover")?.hidden && !e.target.closest("#homeCloudWrap")) {
      setHomeCloudOpen(false);
    }
  });

  const syncFolderBtn = $("libSyncFolderBtn");
  const syncFolderLabel = $("libSyncFolderLabel");
  const unlinkFolderBtn = $("libUnlinkFolderBtn");
  const localFolderSection = $("cloudLocalFolderSection");
  const LAST_CLOUD_ACCOUNT_KEY = "releaf-last-cloud-account";
  let hasLinkedLocalFolder = false;

  const formatSyncTime = (ts) => {
    if (!ts) return "";
    const diffMin = Math.floor((Date.now() - ts) / 60000);
    if (diffMin < 1) return "sincronizado agora";
    if (diffMin < 60) return `sincronizado há ${diffMin}m`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `sincronizado há ${diffHr}h`;
    return `sincronizado em ${new Date(ts).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}`;
  };

  const readLastCloudAccount = () => {
    try {
      const raw = localStorage.getItem(LAST_CLOUD_ACCOUNT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const writeLastCloudAccount = (provider, profile) => {
    if (!profile?.accountId) return;
    try {
      localStorage.setItem(
        LAST_CLOUD_ACCOUNT_KEY,
        JSON.stringify({ provider, accountId: profile.accountId, accountEmail: profile.accountEmail || "" }),
      );
    } catch {
      // Ignore storage errors
    }
  };

  const reloadAfterSyncOrImport = async (syncResult = null) => {
    const isFull = !syncResult;
    if (isFull || syncResult.changedMetaDocs?.length || syncResult.changed) {
      await library.refresh();
    }
    syncCloudLibrarySettingsUI();
    if (!S.doc) return;

    const activeKey = docKey(S.doc);
    if (isFull || syncResult.changedAnnotsDocs?.includes(activeKey)) {
      const changed = isFull
        ? (await annotations.loadForDoc(S.doc), true)
        : await annotations.reloadFromStoragePreservingUI(S.doc);
      if (changed) {
        paintSidebarThumbBadges();
        syncActionStates();
        const hasMargin = S.annotations.some((a) => a.type === "note" || !!a.comment);
        if (hasMargin !== lastHasMarginComments || (hasMargin && window.innerWidth >= 1280)) {
          lastHasMarginComments = hasMargin;
          if (S.mode === "read" && window.innerWidth >= 1280) {
            if (S.doc.isReflow) reflowReader.renderMarginComments();
            else reader.refreshLayoutSizes();
          }
        }
      }
    }

    if (isFull || (syncResult.changedBookmarksDocs?.includes(activeKey) && !bookmarks.isEditorOpen())) {
      await bookmarks.loadForDoc(S.doc);
      bookmarks.paintSidebarList();
      bookmarks.syncButtons();
    }

    if (!isFull && syncResult.changedReadingDocs?.includes(activeKey)) {
      const st = await idbLoadReadingState(S.doc);
      if (st) {
        if (S.doc.isReflow && typeof st.chapterIndex === "number" && st.chapterIndex !== S.chapterIndex) {
          toast(`Progresso mais recente na nuvem (Cap. ${st.chapterIndex + 1}).`, 5500, {
            actionLabel: "Ir",
            onAction: () => reflowReader.goToChapter(st.chapterIndex, "", { scrollRatio: st.scrollRatio || 0 }),
          });
        } else if (!S.doc.isReflow && typeof st.page === "number" && st.page >= 1 && st.page <= S.doc.pageCount && st.page !== S.readPage) {
          toast(`Progresso mais recente na nuvem (Pág. ${st.page}).`, 5500, {
            actionLabel: "Ir",
            onAction: () => reader.goToPage(st.page),
          });
        }
      }
    }
  };

  let cloudSync = null;

  const CLOUD_BADGE_CHECK_SVG =
    `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.4 6.2 4.9 8.7 9.6 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const CLOUD_BADGE_ALERT_SVG =
    `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.6v3.9M6 9.1h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

  const refreshCloudIndicatorDot = () => {
    const od = getOneDriveLinkState();
    const gd = getGdriveLinkState();
    const active = cloudSync?.resolveActiveProvider() || loadCloudPrefs().activeProvider;
    const anyLinked = od.linked || gd.linked || hasLinkedLocalFolder;
    const activeState =
      active === "onedrive" ? od
        : active === "gdrive" ? gd
          : active === "local-folder" ? getSyncFolderLinkState()
            : null;
    const hasExpired = Boolean(
      (active === "onedrive" && (od.sessionExpired || !hasOneDriveToken())) ||
      (active === "gdrive" && (gd.sessionExpired || !hasDriveToken())),
    );
    const hasError = Boolean(cloudSync?.lastError || activeState?.lastError);
    const hasPending = Boolean(cloudSync?.hasPendingChanges);
    const isWarning = anyLinked && (hasExpired || hasPending);
    const isErr = anyLinked && hasError && !hasExpired;

    const dot = $("homeCloudDot");
    if (dot) {
      dot.hidden = !anyLinked;
      dot.classList.toggle("is-error", isErr);
      dot.classList.toggle("is-warning", !isErr && isWarning);
      if (anyLinked) {
        const nextSvg = isErr || isWarning ? CLOUD_BADGE_ALERT_SVG : CLOUD_BADGE_CHECK_SVG;
        if (dot.dataset.icon !== (isErr || isWarning ? "alert" : "check")) {
          dot.innerHTML = nextSvg;
          dot.dataset.icon = isErr || isWarning ? "alert" : "check";
        }
      }
    }
    const btn = $("homeCloudBtn");
    if (btn) {
      const activeList = [];
      if (od.linked) activeList.push(`OneDrive${active === "onedrive" ? " (ativo)" : ""}`);
      if (gd.linked) activeList.push(`Google Drive${active === "gdrive" ? " (ativo)" : ""}`);
      if (hasLinkedLocalFolder) activeList.push(`Pasta local${active === "local-folder" ? " (ativo)" : ""}`);
      const statusSuffix = isErr ? " · atenção (erro)" : hasExpired ? " · sessão expirada" : hasPending ? " · alterações pendentes" : " · sincronizado";
      btn.title = activeList.length
        ? `${activeList.join(" · ")}${statusSuffix} — clique para gerenciar`
        : "Nuvem e sincronização";
    }
  };

  const refreshSyncFolderUI = async () => {
    if (!localFolderSection || !supportsDirectoryPicker()) return;
    localFolderSection.hidden = false;
    const rec = await getSyncFolderRecord();
    hasLinkedLocalFolder = Boolean(rec);
    const active = cloudSync?.resolveActiveProvider() || loadCloudPrefs().activeProvider;
    const fState = getSyncFolderLinkState();
    if ($("cloudLocalFolderDot")) {
      $("cloudLocalFolderDot").classList.toggle("is-linked", hasLinkedLocalFolder);
      $("cloudLocalFolderDot").classList.toggle("is-error", hasLinkedLocalFolder && Boolean(fState.lastError));
    }
    if ($("cloudLocalFolderMeta")) {
      $("cloudLocalFolderMeta").textContent = rec
        ? (fState.lastError
            ? fState.lastError
            : fState.lastSyncedAt
              ? `${active === "local-folder" ? "Ativo · " : ""}${formatSyncTime(fState.lastSyncedAt)}`
              : `Conectada: "${rec.name}"`)
        : "Não vinculada";
    }
    if (rec) {
      if (syncFolderLabel) syncFolderLabel.textContent = `Atualizar pasta "${rec.name}"`;
      if (syncFolderBtn) syncFolderBtn.title = "Atualizar e mesclar releaf-sync.json nesta pasta";
      if (unlinkFolderBtn) unlinkFolderBtn.hidden = false;
    } else {
      if (syncFolderLabel) syncFolderLabel.textContent = "Escolher pasta para notas";
      if (syncFolderBtn) syncFolderBtn.title = "Escolher uma pasta neste dispositivo para salvar releaf-sync.json";
      if (unlinkFolderBtn) unlinkFolderBtn.hidden = true;
    }
    refreshCloudIndicatorDot();
  };

  const syncCloudLibrarySettingsUI = () => {
    const prefs = loadCloudPrefs();
    const autoCheck = $("cloudBooksAutoCheck");
    const budgetSel = $("cloudBudgetSelect");
    const infoEl = $("cloudLibraryUsageInfo");
    const shortcutBtn = $("cloudBooksShortcutBtn");
    const shortcutLbl = $("cloudBooksShortcutLabel");
    const active = cloudSync?.resolveActiveProvider() || prefs.activeProvider;
    const cloudAvailable = active === "onedrive" || active === "gdrive";

    if (autoCheck) {
      autoCheck.checked = prefs.cloudBooksMode === "auto";
      autoCheck.disabled = !cloudAvailable;
    }
    if (budgetSel) {
      budgetSel.value = String(prefs.cloudBudgetMb ?? 2048);
      budgetSel.disabled = !cloudAvailable;
    }
    if (!cloudAvailable) {
      if (infoEl) {
        infoEl.textContent = "Conecte o OneDrive ou Google Drive para sincronizar entre dispositivos.";
      }
      if (shortcutBtn) shortcutBtn.hidden = true;
      return;
    }

    const providerName = active === "onedrive" ? "OneDrive" : "Google Drive";
    const folderLabel = active === "onedrive" ? "Apps/Releaf" : "Releaf/";
    const stats = getCloudLibraryStats(S.libraryItems, active);
    const budgetLabel = prefs.cloudBudgetMb > 0 ? fmtSize(prefs.cloudBudgetMb * 1024 * 1024) : "sem limite";

    if (infoEl) {
      if (prefs.cloudBooksMode === "auto" || stats.count > 0) {
        infoEl.textContent = `${providerName} (${folderLabel}/books) · ${stats.count} ${stats.count === 1 ? "livro" : "livros"} (${fmtSize(stats.totalBytes)} de ${budgetLabel}).`;
      } else {
        infoEl.textContent = `${providerName} (${folderLabel}) · sincronizando só notas e capas.`;
      }
    }
    if (shortcutBtn && shortcutLbl) {
      shortcutBtn.hidden = false;
      shortcutLbl.textContent =
        prefs.cloudBooksMode === "auto" || stats.count > 0
          ? `Livros na nuvem: ${stats.count} (${fmtSize(stats.totalBytes)} / ${budgetLabel}) · Ajustar →`
          : "Livros na nuvem: só notas · Ajustar →";
    }
  };

  const openStorageGuideModal = () => {
    closeHomePopovers();
    const modal = $("storageGuideModal");
    if (!modal) return;
    modal.hidden = false;
    requestAnimationFrame(() => $("storageGuideCloseBtn")?.focus());
  };
  handleOpenStorageGuide = openStorageGuideModal;
  const closeStorageGuideModal = () => {
    const modal = $("storageGuideModal");
    if (modal) modal.hidden = true;
  };
  $("cloudStorageGuideBtn")?.addEventListener("click", openStorageGuideModal);
  $("settingsStorageGuideBtn")?.addEventListener("click", () => {
    library.closeModal();
    openStorageGuideModal();
  });
  $("storageGuideCloseBtn")?.addEventListener("click", closeStorageGuideModal);
  $("storageGuideModal")?.addEventListener("click", (e) => {
    if (e.target === $("storageGuideModal")) closeStorageGuideModal();
  });

  $("cloudLocalFolderInfoBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const info = $("cloudLocalFolderInfoText");
    const btn = $("cloudLocalFolderInfoBtn");
    if (!info || !btn) return;
    const nextOpen = info.hidden;
    info.hidden = !nextOpen;
    btn.classList.toggle("is-active", nextOpen);
    btn.setAttribute("aria-expanded", String(nextOpen));
  });

  $("cloudBooksShortcutBtn")?.addEventListener("click", () => {
    closeHomePopovers();
    const panel = $("libSettingsPanel");
    const backdrop = $("libSettingsBackdrop");
    const btn = $("libSettingsBtn");
    const storageDetails = $("libStorageDetails");
    if (panel) panel.hidden = false;
    if (backdrop) backdrop.hidden = false;
    if (btn) {
      btn.setAttribute("aria-expanded", "true");
      btn.classList.add("is-active");
    }
    if (storageDetails) storageDetails.open = true;
    requestAnimationFrame(() => {
      $("cloudLibrarySettingsSection")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      $("cloudBooksAutoCheck")?.focus();
    });
  });

  $("cloudBooksAutoCheck")?.addEventListener("change", (e) => {
    saveCloudPrefs({ cloudBooksMode: e.target.checked ? "auto" : "off" });
    syncCloudLibrarySettingsUI();
  });
  $("cloudBudgetSelect")?.addEventListener("change", (e) => {
    saveCloudPrefs({ cloudBudgetMb: Number(e.target.value) });
    syncCloudLibrarySettingsUI();
  });

  $("libExportBackupBtn")?.addEventListener("click", async () => {
    const payload = await exportReleafBackupPayload(APP_VERSION);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(JSON.stringify(payload, null, 2), `releaf-backup-${stamp}.json`, "application/json");
    const count = payload.libraryMeta.length;
    toast(`Backup leve salvo (${count} ${count === 1 ? "livro" : "livros"}).`, 2600);
  });

  $("libExportZipBtn")?.addEventListener("click", async () => {
    const profile = getDeviceMemoryProfile();
    const safeZipLimitBytes = profile.tier === "mobile" ? 250 * 1024 * 1024 : 500 * 1024 * 1024;
    const est = await estimateLibraryZipBytes().catch(() => ({ fileCount: 0, totalBytes: 0 }));
    let maxTotalBytes = Infinity;
    if (est.totalBytes > safeZipLimitBytes) {
      const proceed = await confirmStorageAction({
        title: "Biblioteca offline muito grande para .zip",
        message: `Você tem cerca de ${fmtSize(est.totalBytes)} em ${est.fileCount} arquivo(s) offline. Gerar um .zip único acima de ${fmtSize(safeZipLimitBytes)} neste dispositivo pode travar a aba por falta de RAM. Deseja exportar o .zip incluindo apenas os arquivos que couberem até ${fmtSize(safeZipLimitBytes)} (mantendo 100% das anotações/favoritos)? Para backup completo sem limites, use "Backup leve (.json)" ou sincronize via pasta/nuvem.`,
        confirmLabel: `Exportar .zip até ${fmtSize(safeZipLimitBytes)}`,
        cancelLabel: "Cancelar",
      });
      if (!proceed) return;
      maxTotalBytes = safeZipLimitBytes;
    }

    showAppLoader("Gerando pacote .zip da biblioteca…", 90);
    try {
      const JSZip = await ensureJsZip();
      const res = await exportReleafZipBlob(JSZip, APP_VERSION, { maxTotalBytes });
      const stamp = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(res.blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `releaf-biblioteca-${stamp}.zip`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const skippedNote =
        res.skippedFiles > 0
          ? ` (${res.skippedFiles} arquivo(s) grande(s) pulado(s) para proteger a RAM)`
          : "";
      toast(
        `Biblioteca exportada (${res.docCount} ${res.docCount === 1 ? "livro" : "livros"}, ${res.fileCount} ${res.fileCount === 1 ? "arquivo" : "arquivos"} offline)${skippedNote}.`,
        3800,
      );
    } catch (err) {
      toast(`Não foi possível gerar o .zip: ${err.message}`);
    } finally {
      hideAppLoader();
    }
  });

  let pendingBackupSource = null;
  const closeBackupImportModal = () => {
    pendingBackupSource = null;
    const modal = $("backupImportModal");
    if (modal) modal.hidden = true;
  };
  $("libImportBackupBtn")?.addEventListener("click", () => {
    $("backupImportInput")?.click();
  });
  $("backupImportInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const isZip = file.name.toLowerCase().endsWith(".zip") || file.type === "application/zip";
    try {
      let parsed = null;
      let zipInstance = null;
      let zipFileCount = 0;
      if (isZip) {
        showAppLoader("Lendo pacote .zip…", 90);
        try {
          const JSZip = await ensureJsZip();
          const inspected = await inspectReleafZip(JSZip, file);
          parsed = inspected.payload;
          zipInstance = inspected.zip;
          zipFileCount = inspected.fileCount;
        } finally {
          hideAppLoader();
        }
      } else {
        parsed = JSON.parse(await file.text());
        if (!isValidReleafBackup(parsed)) {
          toast("Arquivo .json não é um backup válido do Releaf.");
          return;
        }
      }
      pendingBackupSource = { kind: isZip ? "zip" : "json", payload: parsed, zip: zipInstance };
      const docCount = Array.isArray(parsed.libraryMeta) ? parsed.libraryMeta.length : Object.keys(parsed.annotations || {}).length;
      const annotDocs = Object.keys(parsed.annotations || {}).length;
      const bmDocs = Object.keys(parsed.bookmarks || {}).length;
      if ($("backupImportSummary")) {
        const parts = [`${file.name}`, `${docCount} documentos`];
        if (zipFileCount > 0) parts.push(`${zipFileCount} arquivos offline`);
        parts.push(`${annotDocs} com anotações`, `${bmDocs} com favoritos`);
        $("backupImportSummary").textContent = parts.join(" · ");
      }
      const modal = $("backupImportModal");
      if (modal) modal.hidden = false;
      requestAnimationFrame(() => $("backupMergeBtn")?.focus());
    } catch (err) {
      toast(err?.message || "Não foi possível ler o arquivo de backup (.json ou .zip).");
    }
  });
  const applyBackupImport = async (mode) => {
    const source = pendingBackupSource;
    closeBackupImportModal();
    if (!source?.payload) return;
    showAppLoader(source.kind === "zip" ? "Restaurando biblioteca (.zip)…" : "Restaurando backup…", 90);
    try {
      const stats =
        source.kind === "zip" && source.zip
          ? await importReleafZip(source.zip, source.payload, { mode })
          : await importReleafBackupPayload(source.payload, { mode });
      await reloadAfterSyncOrImport();
      if (mode === "replace" && cloudSync?.resolveActiveProvider()) {
        await cloudSync.forcePushSnapshot();
      }
      const extraFiles = stats.filesRestored ? ` e ${stats.filesRestored} arquivos` : "";
      toast(
        mode === "replace"
          ? `Backup restaurado (${stats.docsTouched} documentos${extraFiles}).`
          : `Backup mesclado (${stats.docsTouched} documentos${extraFiles}).`,
        3200,
      );
    } catch (err) {
      toast(`Erro ao importar backup: ${err.message}`);
    } finally {
      hideAppLoader();
    }
  };
  $("backupMergeBtn")?.addEventListener("click", () => applyBackupImport("merge"));
  $("backupReplaceBtn")?.addEventListener("click", () => applyBackupImport("replace"));
  $("backupCancelBtn")?.addEventListener("click", closeBackupImportModal);
  $("backupImportModal")?.addEventListener("click", (e) => {
    if (e.target === $("backupImportModal")) closeBackupImportModal();
  });

  syncFolderBtn?.addEventListener("click", async () => {
    let rec = await getSyncFolderRecord();
    if (!rec) {
      const picked = await pickSyncFolder();
      if (!picked.ok) {
        if (picked.reason !== "cancelled") {
          toast("Não foi possível vincular a pasta selecionada.");
        }
        return;
      }
    }
    saveCloudPrefs({ activeProvider: "local-folder" });
    await refreshSyncFolderUI();
    syncOneDriveUI();
    syncGdriveConfigUI();
    syncCloudLibrarySettingsUI();
    const res = await cloudSync.runSync({ silent: false, providerOverride: "local-folder" });
    await refreshSyncFolderUI();
    if (res.ok) {
      const count = res.exportedDocs;
      toast(`Pasta "${res.folderName}" atualizada (${count} ${count === 1 ? "livro" : "livros"}) ✓`, 3000);
    } else if (res.reason === "permission-denied") {
      toast("O navegador precisa da sua permissão para salvar na pasta conectada.");
    } else if (res.reason === "incompatible-schema") {
      toast("O arquivo da pasta conectada pertence a uma versão mais nova do Releaf.");
    } else if (res.reason === "remote-read-error") {
      toast("Não foi possível ler o arquivo existente da pasta sem risco de perda — verifique o arquivo releaf-sync.json.");
    } else {
      toast("Não foi possível atualizar a pasta conectada.");
    }
  });
  unlinkFolderBtn?.addEventListener("click", async () => {
    await clearSyncFolder();
    if (loadCloudPrefs().activeProvider === "local-folder") {
      const fallback = isOneDriveLinked() ? "onedrive" : isGdriveLinked() ? "gdrive" : null;
      saveCloudPrefs({ activeProvider: fallback });
    }
    await refreshSyncFolderUI();
    syncOneDriveUI();
    syncGdriveConfigUI();
    syncCloudLibrarySettingsUI();
    toast("Pasta desconectada.", 2200);
  });

  const cloudConnectBtn = $("cloudDriveConnectBtn");
  const cloudOpenBtn = $("cloudDriveOpenBtn");
  const cloudSyncBtn = $("cloudDriveSyncBtn");
  const cloudDisconnectBtn = $("cloudDriveDisconnectBtn");

  const syncGdriveConfigUI = () => {
    const ready = isGdriveConfigured();
    const st = getGdriveLinkState();
    const { linked, lastSyncedAt, accountEmail, lastError } = st;
    const tokenOk = hasDriveToken();
    const expired = linked && (st.sessionExpired || !tokenOk);
    const active = cloudSync?.resolveActiveProvider() === "gdrive";

    if ($("cloudDriveDot")) {
      $("cloudDriveDot").classList.toggle("is-linked", linked && !expired && !lastError);
      $("cloudDriveDot").classList.toggle("is-warning", linked && expired);
      $("cloudDriveDot").classList.toggle("is-error", linked && !expired && Boolean(lastError));
    }
    if ($("cloudDriveMeta")) {
      if (!linked) {
        $("cloudDriveMeta").textContent = "Não vinculado";
      } else if (expired) {
        $("cloudDriveMeta").textContent = "Releaf/ · sessão (~1h) expirada";
      } else if (lastError) {
        $("cloudDriveMeta").textContent = lastError;
      } else {
        const who = accountEmail ? `${accountEmail} · ` : "";
        const where = active ? "Releaf/ · " : "só abrir · ";
        $("cloudDriveMeta").textContent = lastSyncedAt
          ? `${who}${where}${formatSyncTime(lastSyncedAt)}`
          : `${who}${where}vinculado`;
      }
    }
    if ($("cloudDriveHint")) $("cloudDriveHint").hidden = linked;
    if (cloudConnectBtn) {
      cloudConnectBtn.hidden = linked;
      cloudConnectBtn.disabled = !ready;
    }
    if (cloudOpenBtn) {
      cloudOpenBtn.hidden = !linked;
      cloudOpenBtn.disabled = !ready;
    }
    if (cloudSyncBtn) {
      cloudSyncBtn.hidden = !linked;
      cloudSyncBtn.disabled = !ready;
    }
    if (cloudDisconnectBtn) cloudDisconnectBtn.hidden = !linked;
    refreshCloudIndicatorDot();
  };

  const openFromGoogleDrive = async () => {
    closeHomePopovers();
    if (!isGdriveConfigured()) {
      toast("Integração com o Google Drive indisponível neste ambiente.", 3200);
      return;
    }

    const wasLinked = isGdriveLinked();
    const picked = await pickDriveFiles({ multiple: false, pdfOnly: false });
    if (isGdriveLinked() && !loadCloudPrefs().activeProvider) {
      saveCloudPrefs({ activeProvider: "gdrive" });
    }
    syncGdriveConfigUI();
    syncCloudLibrarySettingsUI();
    if (!picked.ok) {
      if (picked.cancelled) return;
      if (picked.reason === "offline") {
        toast("Sem conexão com a internet para acessar o Google Drive.");
      } else {
        toast(picked.error?.message || "Não foi possível abrir o seletor do Google Drive.");
      }
      return;
    }
    if (!picked.files.length) return;

    const chosen = picked.files[0];
    showAppLoader(`Baixando "${chosen.name}"…`, 90);
    try {
      const dl = await downloadDriveFile(chosen.id, {
        name: chosen.name,
        mimeType: chosen.mimeType,
      });
      syncGdriveConfigUI();
      if (dl.ok && dl.file) {
        await handleFiles([dl.file], "read");
        if (!wasLinked && isGdriveLinked()) {
          cloudSync.runSync({ silent: true, providerOverride: "gdrive" });
        }
      } else if (dl.reason === "permission-denied") {
        toast(`Sem permissão para baixar "${chosen.name}" do Google Drive.`);
      } else if (dl.reason === "not-found") {
        toast(`"${chosen.name}" não foi encontrado no Google Drive.`);
      } else if (dl.reason === "offline") {
        toast("Sem conexão com a internet para baixar do Google Drive.");
      } else {
        toast(`Não foi possível baixar "${chosen.name}" do Google Drive.`);
      }
    } finally {
      hideAppLoader();
    }
  };

  $("openSourceDriveBtn")?.addEventListener("click", openFromGoogleDrive);
  cloudOpenBtn?.addEventListener("click", openFromGoogleDrive);

  cloudSync = new CloudSyncController({
    appVersion: APP_VERSION,
    onStatusChange: () => {
      syncOneDriveUI();
      syncGdriveConfigUI();
      refreshSyncFolderUI();
      syncCloudLibrarySettingsUI();
    },
    onSyncPulled: async (res) => {
      await reloadAfterSyncOrImport(res);
    },
    onLibraryChanged: async () => {
      await library.refresh();
      syncCloudLibrarySettingsUI();
    },
  });

  scheduleCloudAutoSync = () => cloudSync.scheduleSync(3500);
  handleDocumentOpenedForCloud = (meta, file) => cloudSync.maybeAutoUploadBook(meta, file);

  handleManualCloudUpload = async (item) => {
    let file = item.hasFile ? await idbLoadLibraryFile(item.key) : null;
    if (!file && item.hasHandle) {
      const hRec = await idbLoadFileHandle(item.key);
      if (hRec) {
        const res = await resolveHandleFile(hRec, { prompt: true });
        if (res.ok) file = res.file;
      }
    }
    if (!file) {
      toast("Não foi possível acessar o arquivo local para enviar à nuvem.");
      return;
    }
    const impact = await cloudSync.previewCloudUploadImpact(item, file);
    if (!impact.ok) {
      if (impact.reason === "file-exceeds-budget" || impact.reason === "budget-exceeded") {
        toast(`O livro excede o espaço reservado na nuvem (${impact.budgetMb} MB). Ajuste nas configurações da estante.`);
      } else {
        toast("Conecte uma conta na nuvem nas opções da estante antes de enviar.");
      }
      return;
    }
    if (impact.wouldEvict || (file.size || 0) > 100 * 1024 * 1024) {
      const evictCount = impact.evictedItems?.length || 0;
      const evictText =
        evictCount > 0
          ? ` Isso removerá ${evictCount} ${evictCount === 1 ? "livro antigo" : "livros antigos"} (${fmtSize(impact.evictedBytes)}) da biblioteca na nuvem (notas mantidas).`
          : "";
      const confirmed = await confirmStorageAction({
        title: "Enviar livro para a nuvem:",
        fileName: item.title || item.name || file.name,
        fileSizeText: fmtSize(file.size),
        body: `Confirmar envio deste arquivo para sua nuvem?${evictText}`,
        confirmLabel: "Enviar para a nuvem",
        cancelLabel: "Cancelar",
      });
      if (!confirmed) return;
    }
    showAppLoader(`Enviando "${item.title || item.name}" para a nuvem…`, 90);
    try {
      const res = await cloudSync.uploadBookToCloud(item, file);
      if (res.ok) {
        toast("Livro salvo na biblioteca da nuvem ✓", 2800);
      } else if (res.reason === "offline") {
        toast("Sem internet para enviar para a nuvem.");
      } else if (res.reason === "file-exceeds-budget" || res.reason === "budget-exceeded") {
        toast(`O livro excede o espaço reservado na nuvem (${res.budgetMb} MB). Ajuste nas configurações da estante.`);
      } else {
        toast("Não foi possível enviar o livro para a nuvem.");
      }
    } finally {
      hideAppLoader();
    }
  };

  handleManualCloudRemove = async (item) => {
    showAppLoader("Removendo cópia da nuvem…", 90);
    try {
      const res = await cloudSync.removeBookFromCloud(item);
      if (res.ok) {
        toast("Arquivo removido da nuvem (suas notas permanecem salvas).", 2800);
      } else if (res.reason === "offline") {
        toast("Sem internet para remover da nuvem.");
      } else {
        toast("Não foi possível remover o arquivo da nuvem.");
      }
    } finally {
      hideAppLoader();
    }
  };

  onCloudPopoverOpened = () => {
    syncOneDriveUI();
    syncGdriveConfigUI();
    refreshSyncFolderUI();
    syncCloudLibrarySettingsUI();
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      cloudSync.flushNow({ silent: true });
    } else if (document.visibilityState === "visible") {
      cloudSync.scheduleSync(800);
    }
  });
  window.addEventListener("pagehide", () => {
    cloudSync.flushNow({ silent: true });
  });
  window.addEventListener("online", () => {
    cloudSync.scheduleSync(600);
  });

  // Account switch confirmation helper
  let pendingAccountSwitchAction = null;
  const closeAccountSwitchModal = () => {
    pendingAccountSwitchAction = null;
    const modal = $("cloudAccountSwitchModal");
    if (modal) modal.hidden = true;
  };
  const promptAccountSwitchIfNeeded = async (provider, res, onDisconnect) => {
    const prev = readLastCloudAccount();
    const nextId = res?.profile?.accountId || null;
    const email = res?.profile?.accountEmail || "";
    const changed = Boolean(prev?.accountId && nextId && (prev.accountId !== nextId || prev.provider !== provider));
    if (!changed || S.libraryItems.length === 0) {
      if (nextId) writeLastCloudAccount(provider, res.profile);
      return "proceed";
    }
    return new Promise((resolve) => {
      pendingAccountSwitchAction = { resolve, provider, profile: res.profile, onDisconnect };
      if ($("cloudSwitchTitle")) {
        $("cloudSwitchTitle").textContent = "Outra conta conectada";
      }
      if ($("cloudSwitchHint")) {
        const who = email ? ` (${email})` : "";
        $("cloudSwitchHint").textContent =
          `Você conectou uma conta diferente${who} enquanto há ${S.libraryItems.length} ${S.libraryItems.length === 1 ? "livro" : "livros"} nesta estante. Deseja mesclar ou limpar os dados locais antes?`;
      }
      const modal = $("cloudAccountSwitchModal");
      if (modal) modal.hidden = false;
      requestAnimationFrame(() => $("cloudSwitchMergeBtn")?.focus());
    });
  };

  $("cloudSwitchMergeBtn")?.addEventListener("click", () => {
    const act = pendingAccountSwitchAction;
    closeAccountSwitchModal();
    if (!act) return;
    writeLastCloudAccount(act.provider, act.profile);
    act.resolve("merge");
  });
  $("cloudSwitchReplaceBtn")?.addEventListener("click", async () => {
    const act = pendingAccountSwitchAction;
    closeAccountSwitchModal();
    if (!act) return;
    await idbClearLibrary();
    await library.refresh();
    writeLastCloudAccount(act.provider, act.profile);
    act.resolve("replace");
  });
  $("cloudSwitchCancelBtn")?.addEventListener("click", async () => {
    const act = pendingAccountSwitchAction;
    closeAccountSwitchModal();
    if (!act) return;
    await act.onDisconnect?.();
    act.resolve("cancel");
  });
  $("cloudAccountSwitchModal")?.addEventListener("click", (e) => {
    if (e.target === $("cloudAccountSwitchModal")) {
      $("cloudSwitchCancelBtn")?.click();
    }
  });

  cloudConnectBtn?.addEventListener("click", async () => {
    const res = await connectDrive();
    if (res.ok) {
      const choice = await promptAccountSwitchIfNeeded("gdrive", res, disconnectDrive);
      if (choice === "cancel") {
        syncGdriveConfigUI();
        return;
      }
      saveCloudPrefs({ activeProvider: "gdrive" });
      syncGdriveConfigUI();
      syncOneDriveUI();
      await refreshSyncFolderUI();
      syncCloudLibrarySettingsUI();
      toast("Google Drive vinculado como nuvem principal ✓", 2400);
      await cloudSync.runSync({ silent: false, providerOverride: "gdrive" });
    } else if (res.reason === "offline") {
      syncGdriveConfigUI();
      toast("Sem conexão com a internet para conectar o Google Drive.");
    } else {
      syncGdriveConfigUI();
      toast(res.error?.message || "Não foi possível conectar o Google Drive.");
    }
  });

  cloudDisconnectBtn?.addEventListener("click", async () => {
    await disconnectDrive();
    if (loadCloudPrefs().activeProvider === "gdrive") {
      const fallback = isOneDriveLinked() ? "onedrive" : hasLinkedLocalFolder ? "local-folder" : null;
      saveCloudPrefs({ activeProvider: fallback });
    }
    syncGdriveConfigUI();
    syncOneDriveUI();
    await refreshSyncFolderUI();
    syncCloudLibrarySettingsUI();
    setHomeCloudOpen(false);
    toast("Google Drive desconectado.", 2200);
  });

  cloudSyncBtn?.addEventListener("click", async () => {
    setHomeCloudOpen(false);
    saveCloudPrefs({ activeProvider: "gdrive" });
    showAppLoader("Sincronizando notas no Google Drive…", 90);
    try {
      const res = await cloudSync.runSync({ silent: false, providerOverride: "gdrive" });
      syncGdriveConfigUI();
      syncCloudLibrarySettingsUI();
      if (res.ok) {
        const count = res.exportedDocs;
        toast(`Notas sincronizadas no Google Drive (${count} ${count === 1 ? "livro" : "livros"}) ✓`, 3000);
      } else if (res.reason === "offline") {
        toast("Sem conexão com a internet para sincronizar no Google Drive.");
      } else if (res.reason === "permission-denied" || res.reason === "session-expired") {
        toast("Permissão ou sessão expirada no Google Drive.");
      } else if (res.reason === "incompatible-schema") {
        toast("Backup no Google Drive foi criado por uma versão mais nova do Releaf.");
      } else if (res.reason === "remote-read-error") {
        toast("Erro ao ler dados existentes do Google Drive — sync interrompido para proteger seu backup.");
      } else {
        toast("Não foi possível sincronizar notas no Google Drive.");
      }
    } finally {
      hideAppLoader();
    }
  });

  // ── OneDrive controls & native-themed browser modal ────────────────────────
  const odConnectBtn = $("cloudOneDriveConnectBtn");
  const odOpenBtn = $("cloudOneDriveOpenBtn");
  const odSyncBtn = $("cloudOneDriveSyncBtn");
  const odDisconnectBtn = $("cloudOneDriveDisconnectBtn");

  const syncOneDriveUI = () => {
    const st = getOneDriveLinkState();
    const { linked, lastSyncedAt, accountEmail, lastError } = st;
    const expired = linked && (st.sessionExpired || !hasOneDriveToken());
    const active = cloudSync?.resolveActiveProvider() === "onedrive";

    if ($("cloudOneDriveDot")) {
      $("cloudOneDriveDot").classList.toggle("is-linked", linked && !expired && !lastError);
      $("cloudOneDriveDot").classList.toggle("is-warning", linked && expired);
      $("cloudOneDriveDot").classList.toggle("is-error", linked && !expired && Boolean(lastError));
    }
    if ($("cloudOneDriveMeta")) {
      if (!linked) {
        $("cloudOneDriveMeta").textContent = "Não vinculado";
      } else if (expired) {
        $("cloudOneDriveMeta").textContent = "Apps/Releaf · sessão (24h) expirada";
      } else if (lastError) {
        $("cloudOneDriveMeta").textContent = lastError;
      } else {
        const who = accountEmail ? `${accountEmail} · ` : "";
        const where = active ? "Apps/Releaf · " : "só abrir · ";
        $("cloudOneDriveMeta").textContent = lastSyncedAt
          ? `${who}${where}${formatSyncTime(lastSyncedAt)}`
          : `${who}${where}vinculado`;
      }
    }
    if ($("cloudOneDriveHint")) $("cloudOneDriveHint").hidden = linked;
    if (odConnectBtn) odConnectBtn.hidden = linked;
    if (odOpenBtn) odOpenBtn.hidden = !linked;
    if (odSyncBtn) odSyncBtn.hidden = !linked;
    if (odDisconnectBtn) odDisconnectBtn.hidden = !linked;
    refreshCloudIndicatorDot();
  };
  syncOneDriveUI();
  syncGdriveConfigUI();
  refreshSyncFolderUI();
  syncCloudLibrarySettingsUI();

  const promptOneDriveConfig = () => {
    closeHomePopovers();
    toast("Integração com o OneDrive indisponível neste ambiente.", 3200);
  };

  const odModal = $("onedrivePickerModal");
  const odListEl = $("odPickerList");
  const odStatusEl = $("odPickerStatus");
  const odPathEl = $("odPickerPath");
  const odBackBtn = $("odPickerBackBtn");
  const odSearchInput = $("odPickerSearchInput");
  let odStack = [{ id: null, name: "OneDrive" }];
  let odRequestSeq = 0;

  const closeOneDrivePicker = () => {
    odRequestSeq++;
    if (odModal) odModal.hidden = true;
  };

  const renderOneDriveItems = (items) => {
    if (!odListEl) return;
    odListEl.replaceChildren();
    if (!items.length) {
      if (odStatusEl) {
        odStatusEl.textContent = "Nenhum PDF, EPUB, MD ou TXT nesta pasta.";
        odStatusEl.hidden = false;
      }
      return;
    }
    if (odStatusEl) odStatusEl.hidden = true;

    for (const item of items) {
      const li = document.createElement("li");
      const btn = el("button", `od-picker-item${item.isFolder ? " is-folder" : ""}`);
      btn.type = "button";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      svg.innerHTML = item.isFolder
        ? `<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>`
        : `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>`;
      const nameSpan = el("span", "od-picker-item-name", item.name);
      const metaSpan = el(
        "span",
        "od-picker-item-meta",
        item.isFolder ? `${item.childCount} itens` : fmtSize(item.size),
      );
      btn.append(svg, nameSpan, metaSpan);
      btn.addEventListener("click", async () => {
        if (item.isFolder) {
          const fromSearch = Boolean(odSearchInput?.value.trim());
          if (fromSearch) {
            odStack = [{ id: null, name: "OneDrive" }, { id: item.id, name: item.name }];
            if (odSearchInput) odSearchInput.value = "";
          } else {
            odStack.push({ id: item.id, name: item.name });
          }
          await loadOneDriveBrowserView();
          return;
        }
        closeOneDrivePicker();
        const wasLinked = isOneDriveLinked();
        showAppLoader(`Baixando "${item.name}"…`, 90);
        try {
          const dl = await downloadOneDriveFile(item.id, {
            name: item.name,
            mimeType: item.mimeType,
            downloadUrl: item.downloadUrl,
          });
          if (isOneDriveLinked() && !loadCloudPrefs().activeProvider) {
            saveCloudPrefs({ activeProvider: "onedrive" });
          }
          syncOneDriveUI();
          syncCloudLibrarySettingsUI();
          if (dl.ok && dl.file) {
            await handleFiles([dl.file], "read");
            if (!wasLinked && isOneDriveLinked()) {
              cloudSync.runSync({ silent: true, providerOverride: "onedrive" });
            }
          } else {
            const detail = dl.error?.message ? ` (${dl.error.message})` : "";
            toast(`Não foi possível baixar "${item.name}" do OneDrive${detail}.`);
          }
        } finally {
          hideAppLoader();
        }
      });
      li.appendChild(btn);
      odListEl.appendChild(li);
    }
  };

  const loadOneDriveBrowserView = async () => {
    const seq = ++odRequestSeq;
    const current = odStack[odStack.length - 1] || { id: null, name: "OneDrive" };
    const query = (odSearchInput?.value || "").trim();
    if (odPathEl) {
      odPathEl.textContent = query ? `Busca: "${query}"` : odStack.map((s) => s.name).join(" / ");
    }
    if (odBackBtn) odBackBtn.disabled = odStack.length <= 1 && !query;
    if (odListEl) odListEl.replaceChildren();
    if (odStatusEl) {
      odStatusEl.textContent = "Carregando OneDrive…";
      odStatusEl.hidden = false;
    }

    const res = await listOneDriveFolder(current.id, { query });
    if (seq !== odRequestSeq) return;
    if (isOneDriveLinked() && !loadCloudPrefs().activeProvider) {
      saveCloudPrefs({ activeProvider: "onedrive" });
    }
    syncOneDriveUI();
    syncCloudLibrarySettingsUI();
    if (!res.ok) {
      if (odStatusEl) {
        odStatusEl.textContent =
          res.reason === "offline"
            ? "Sem conexão com a internet."
            : res.error?.message || "Não foi possível listar arquivos do OneDrive.";
        odStatusEl.hidden = false;
      }
      return;
    }
    renderOneDriveItems(res.items);
  };

  const openFromOneDrive = async () => {
    closeHomePopovers();
    if (!isOneDriveConfigured()) {
      promptOneDriveConfig();
      return;
    }
    odStack = [{ id: null, name: "OneDrive" }];
    if (odSearchInput) odSearchInput.value = "";
    if (odModal) odModal.hidden = false;
    await loadOneDriveBrowserView();
  };

  $("openSourceOneDriveBtn")?.addEventListener("click", openFromOneDrive);
  odOpenBtn?.addEventListener("click", openFromOneDrive);
  $("odPickerCloseBtn")?.addEventListener("click", closeOneDrivePicker);
  odModal?.addEventListener("click", (e) => {
    if (e.target === odModal) closeOneDrivePicker();
  });
  odBackBtn?.addEventListener("click", async () => {
    if (odSearchInput?.value.trim()) {
      odSearchInput.value = "";
    } else if (odStack.length > 1) {
      odStack.pop();
    }
    await loadOneDriveBrowserView();
  });
  const debouncedOdSearch = debounce(() => {
    if (odModal && !odModal.hidden) loadOneDriveBrowserView();
  }, 350);
  odSearchInput?.addEventListener("input", debouncedOdSearch);

  odConnectBtn?.addEventListener("click", async () => {
    if (!isOneDriveConfigured()) {
      promptOneDriveConfig();
      return;
    }
    const res = await connectOneDrive();
    if (res.ok) {
      const choice = await promptAccountSwitchIfNeeded("onedrive", res, disconnectOneDrive);
      if (choice === "cancel") {
        syncOneDriveUI();
        return;
      }
      saveCloudPrefs({ activeProvider: "onedrive" });
      syncOneDriveUI();
      syncGdriveConfigUI();
      await refreshSyncFolderUI();
      syncCloudLibrarySettingsUI();
      toast("OneDrive vinculado como nuvem principal ✓", 2400);
      await cloudSync.runSync({ silent: false, providerOverride: "onedrive" });
    } else if (res.reason === "offline") {
      syncOneDriveUI();
      toast("Sem conexão com a internet para conectar o OneDrive.");
    } else {
      syncOneDriveUI();
      toast(res.error?.message || "Não foi possível conectar o OneDrive.");
    }
  });

  odDisconnectBtn?.addEventListener("click", async () => {
    await disconnectOneDrive();
    if (loadCloudPrefs().activeProvider === "onedrive") {
      const fallback = isGdriveLinked() ? "gdrive" : hasLinkedLocalFolder ? "local-folder" : null;
      saveCloudPrefs({ activeProvider: fallback });
    }
    syncOneDriveUI();
    syncGdriveConfigUI();
    await refreshSyncFolderUI();
    syncCloudLibrarySettingsUI();
    setHomeCloudOpen(false);
    toast("OneDrive desconectado.", 2200);
  });

  odSyncBtn?.addEventListener("click", async () => {
    setHomeCloudOpen(false);
    saveCloudPrefs({ activeProvider: "onedrive" });
    showAppLoader("Sincronizando notas no OneDrive…", 90);
    try {
      const res = await cloudSync.runSync({ silent: false, providerOverride: "onedrive" });
      syncOneDriveUI();
      syncCloudLibrarySettingsUI();
      if (res.ok) {
        const count = res.exportedDocs;
        toast(`Notas sincronizadas no OneDrive (${count} ${count === 1 ? "livro" : "livros"}) ✓`, 3000);
      } else if (res.reason === "offline") {
        toast("Sem conexão com a internet para sincronizar no OneDrive.");
      } else if (res.reason === "permission-denied" || res.reason === "session-expired") {
        toast("Sessão ou permissão expirada no OneDrive.");
      } else if (res.reason === "incompatible-schema") {
        toast("Os dados no OneDrive pertencem a uma versão mais nova do Releaf.");
      } else if (res.reason === "remote-read-error") {
        toast("Erro ao ler backup do OneDrive — sync interrompido para evitar sobrescrita.");
      } else {
        toast("Não foi possível sincronizar notas no OneDrive.");
      }
    } finally {
      hideAppLoader();
    }
  });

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
    const supported = pasted.filter((f) => isPdfFile(f) || EbookDocumentAdapter.canHandle(f));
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
  $("pillExportPdfBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    annotations.exportAnnotatedPdf();
  });
  $("pillExportMdBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    annotations.exportMarkdown();
  });
  $("pillExportAnkiBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    annotations.exportAnkiCsv();
  });
  $("jumpBackBtn")?.addEventListener("click", () => reader.jumpBack());
  $("pdfNativeNoteClose")?.addEventListener("click", () => closeNativePdfNotePopover());
  document.addEventListener("pointerdown", (e) => {
    const pop = $("pdfNativeNotePopover");
    if (pop && !pop.hidden && !e.target.closest("#pdfNativeNotePopover, .pdf-native-note")) {
      closeNativePdfNotePopover();
    }
  });
  $("pillModeExtractBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setMode("extract");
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
  $("pillInspectorBtn")?.addEventListener("click", () => {
    setPillPopover(null);
    setInspectorOpen(!S.inspectorOpen);
  });
  $("settingsCmdkBtn")?.addEventListener("click", () => {
    library.closeModal();
    palette.toggle();
  });
  $("libPrecacheHeavyEditorBtn")?.addEventListener("click", async () => {
    const btn = $("libPrecacheHeavyEditorBtn");
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const prevText = btn.textContent;
    btn.textContent = "Baixando motor pesado…";
    try {
      await precacheHeavyEditorAssets();
      btn.textContent = "Motor para PDFs grandes pronto offline ✓";
      toast("Motor PDFium salvo para uso offline ✓", 2600);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = prevText;
      toast(`Não foi possível baixar o motor: ${err.message}`, 3400);
    }
  });

  // Reader Navigation Overlay + Ebook controls
  $("overlayPrevBtn").onclick = () => stepActivePage(-1);
  $("overlayNextBtn").onclick = () => stepActivePage(1);
  $("overlayPillPrevBtn").onclick = () => stepActivePage(-1);
  $("overlayPillNextBtn").onclick = () => stepActivePage(1);

  if ($("pillFontDecBtn")) {
    $("pillFontDecBtn").onclick = () => {
      updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize - 1, 14, 28));
    };
  }
  if ($("pillFontIncBtn")) {
    $("pillFontIncBtn").onclick = () => {
      updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize + 1, 14, 28));
    };
  }
  if ($("rfVirtualBreaksCheck")) {
    $("rfVirtualBreaksCheck").onchange = (e) => updateEbookPref("virtualBreaks", e.target.checked);
  }
  if ($("rfVirtualBreakHeight")) {
    $("rfVirtualBreakHeight").oninput = (e) => updateEbookPref("virtualBreakHeight", Number(e.target.value));
  }
  if ($("rfLineDecBtn")) {
    $("rfLineDecBtn").onclick = () =>
      updateEbookPref("lineHeight", clamp(Number((S.ebookPrefs.lineHeight - 0.1).toFixed(1)), 1.3, 2.2));
  }
  if ($("rfLineIncBtn")) {
    $("rfLineIncBtn").onclick = () =>
      updateEbookPref("lineHeight", clamp(Number((S.ebookPrefs.lineHeight + 0.1).toFixed(1)), 1.3, 2.2));
  }
  document.querySelectorAll("[data-ebook-layout]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("layout", btn.dataset.ebookLayout);
  });
  document.querySelectorAll("[data-ebook-font]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("font", btn.dataset.ebookFont);
  });
  document.querySelectorAll("[data-ebook-width]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("width", btn.dataset.ebookWidth);
  });
  document.querySelectorAll("[data-ebook-align]").forEach((btn) => {
    btn.onclick = () => updateEbookPref("align", btn.dataset.ebookAlign);
  });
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

    if (e.altKey && e.key === "ArrowLeft" && S.mode === "read" && S.doc && !S.doc.isReflow) {
      if (reader.jumpBack()) {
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
          updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize + 1, 14, 28));
        } else {
          reader.adjustZoom(0.15);
          setReadFitUI("custom");
        }
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        if (S.doc.isReflow) {
          updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize - 1, 14, 28));
        } else {
          reader.adjustZoom(-0.15);
          setReadFitUI("custom");
        }
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        if (S.doc.isReflow) {
          updateEbookPref("fontSize", 18);
        } else {
          setReadFit("width");
        }
        return;
      }
    }

    if (e.key === "Escape") {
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
    } else if (key === "e" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ensureReadAnnotTool("eraser");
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
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepActivePage(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepActivePage(1);
      } else if (
        (e.key === "PageUp" || e.key === "PageDown") &&
        ((isReflow && isEbookPaged()) || (!isReflow && reader.effectiveLayout() !== "continuous"))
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

function triggerSwAutoReload() {
  if (swReloadTriggered) return;
  try {
    const last = Number(sessionStorage.getItem("releaf-sw-reloaded-at") || 0);
    if (last && Date.now() - last < 15000) return;
    sessionStorage.setItem("releaf-sw-reloaded-at", String(Date.now()));
  } catch {
    // Ignore sessionStorage restrictions.
  }
  swReloadTriggered = true;
  pendingSwReload = false;
  showAppLoader("Atualizando Releaf…", 0);
  location.reload();
}

function activatePendingSw(worker = pendingSwWorker) {
  if (worker) {
    pendingSwWorker = null;
    pendingSwReload = true;
    try {
      worker.postMessage({ type: "SKIP_WAITING" });
      return;
    } catch {
      // Fallback to direct reload below.
    }
  }
  triggerSwAutoReload();
}

function handleWaitingSw(worker) {
  if (!worker || !navigator.serviceWorker.controller) return;
  if (consumingShare || location.search.includes("share-target")) {
    pendingSwWorker = worker;
    pendingSwReload = true;
    return;
  }
  if (!S.doc && !S.join.length && !S.isRunning) {
    activatePendingSw(worker);
    return;
  }
  pendingSwWorker = worker;
  pendingSwReload = true;
  toast("Nova versão pronta.", 6000, {
    actionLabel: "Atualizar",
    onAction: () => activatePendingSw(worker),
  });
}

function registerPwaFeatures() {
  if ("serviceWorker" in navigator) {
    const isSecure =
      location.protocol === "https:" ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    if (isSecure) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener("message", (event) => {
        if (event.data?.type === "RELEAF_SHARE_READY") {
          consumeSharedFiles();
        }
      });
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController) return;
        if (consumingShare || location.search.includes("share-target")) return;
        if (pendingSwReload || (!S.doc && !S.join.length && !S.isRunning)) {
          triggerSwAutoReload();
        } else {
          pendingSwReload = true;
          toast("Nova versão pronta.", 6000, {
            actionLabel: "Atualizar",
            onAction: () => triggerSwAutoReload(),
          });
        }
      });

      navigator.serviceWorker
        .register("./sw.js")
        .then((reg) => {
          if (reg.waiting && navigator.serviceWorker.controller) {
            handleWaitingSw(reg.waiting);
          }
          reg.addEventListener("updatefound", () => {
            const next = reg.installing;
            if (!next) return;
            next.addEventListener("statechange", () => {
              if (next.state === "installed" && navigator.serviceWorker.controller) {
                handleWaitingSw(next);
              }
            });
          });
          document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
              reg.update().catch(() => {});
            }
          });
        })
        .catch(() => {
          // Service worker registration failed silently
        });
    }
  }

  if (window.launchQueue?.setConsumer) {
    window.launchQueue.setConsumer(async (launchParams) => {
      await libraryReadyPromise;
      const handles = launchParams?.files || [];
      if (handles.length) {
        const files = [];
        for (const h of handles) {
          try {
            if (typeof h.getFile === "function") {
              const rawFile = await h.getFile();
              const { name, type } = await sniffSharedFileType(rawFile, rawFile.name, rawFile.type);
              const finalFile =
                name !== rawFile.name || type !== rawFile.type
                  ? new File([rawFile], name, { type, lastModified: rawFile.lastModified || Date.now() })
                  : rawFile;
              attachFileSource(finalFile, { kind: "fs-file", handle: h, name: finalFile.name });
              files.push(finalFile);
            }
          } catch {
            // Ignore inaccessible file handles
          }
        }
        if (files.length) {
          const allPdfs = files.length > 1 && files.every((f) => isPdfFile(f));
          handleFiles(files, allPdfs ? "join" : "read");
        }
        return;
      }
      if (launchParams?.targetURL?.includes("share-target")) {
        consumeSharedFiles();
      }
    });
  }
}

function bootstrap() {
  document.querySelectorAll("[data-app-version]").forEach((node) => {
    node.textContent = `v${APP_VERSION}`;
  });
  const splash = $("appSplash");
  let splashDismissed = false;
  const dismissAppSplash = () => {
    if (splashDismissed) return;
    splashDismissed = true;
    if (!splash) return;
    splash.classList.add("is-hidden");
    setTimeout(() => {
      splash.hidden = true;
    }, 220);
  };
  setTimeout(dismissAppSplash, 1600);

  initTooltips();
  reader.init();
  search.init();
  annotations.init();
  bookmarks.init();
  organizer.init();
  joiner.init();
  palette.init();
  libraryReadyPromise = Promise.resolve(library.init()).finally(() => {
    dismissAppSplash();
    consumeSharedFiles();
    scheduleCloudAutoSync?.();
    try {
      const params = new URLSearchParams(window.location.search);
      const openKey = params.get("openKey");
      if (openKey) {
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
  bindEvents();
  initPanelResizers();
  registerPwaFeatures();

  setSidebarOpen(false);
  setInspectorOpen(false);
  setTopbarPinned(S.topbarPinned, { silent: true });
  setSidebarTab("outline");
  syncReadLayoutButtons();
  syncDocumentKindUI();
  setPaperInk(S.paperInk);
  setPaper(S.paper);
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
