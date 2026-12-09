/** Main orchestrator for Releaf PDF Suite. */

import { EbookDocumentAdapter } from "./adapters/ebook-adapter.js";
import { LARGE_FILE_BYTES, PdfDocumentAdapter } from "./adapters/pdf-adapter.js";
import { AnnotationsController } from "./annotations.js";
import { CommandPalette } from "./command-palette.js";
import { JoinerController } from "./joiner.js";
import { LibraryController } from "./library.js";
import { OrganizerController } from "./organizer.js";
import { ReaderController } from "./reader.js";
import { ReflowReaderController } from "./reflow-reader.js";
import { SearchController } from "./search.js";
import {
  S,
  applyPaper,
  applyTheme,
  isDesktopWide,
  isMobileViewport,
  saveAnnotPrefs,
  saveEbookPrefs,
  segments,
  selectedPages,
} from "./state.js";
import { idbLoadBookmarks, idbLoadReadingState, idbSaveBookmarks, idbSaveReadingState } from "./storage.js";
import { initTooltips } from "./tooltip.js";
import { $, clamp, debounce, downloadBytes, el, fmtSize, hideToast, toast, uid } from "./utils.js";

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
const PAPER_ORDER = ["original", "sepia", "night"];
const PAPER_LABELS = {
  original: "Papel: Original",
  sepia: "Papel: Sépia",
  night: "Papel: Noturno",
};
const PAPER_ICONS = {
  original: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`,
  sepia: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="12" cy="14" r="2.6" fill="currentColor" stroke="none"/></svg>`,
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
let activeResultUrls = [];
let peekTimer = null;
let lastHasMarginComments = false;
let focusHintTimer = null;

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
  onTapStage: () => {
    if (S.mode === "read" && S.doc && !S.showingHome && !S.showingResults) {
      setFocusMode(!S.focusMode);
    }
  },
  onEdgeTap: (zone) => handleFocusEdgeTap(zone),
  onSlotMounted: (pageNo, slot) => annotations.renderSlotOverlays(pageNo, slot),
  onTextLayerReady: (pageNo, tl) => search.highlightTextLayer(pageNo, tl),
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
  onFocusTap: () => handleFocusEdgeTap("center"),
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

const library = new LibraryController({
  onOpenFile: (file) => openPrimaryFile(file),
  onRequestReopen: () => openFilePicker("default"),
  onStateChanged: () => setModeMenuOpen(false),
});

const search = new SearchController({ reader, reflowReader });

const annotations = new AnnotationsController({
  reader,
  reflowReader,
  onJumpToPage: (page) => {
    if (S.mode !== "read") setMode("read");
    if (S.doc?.isReflow) reflowReader.goToPage(page);
    else reader.goToPage(page);
    if (isMobileViewport()) setInspectorOpen(false);
  },
  onOpenInspectorAnnots: () => {
    if (S.focusMode && isDesktopWide()) setFocusMode(false);
    setReadInspectorTab("annotations");
    setInspectorOpen(true);
  },
  onOpenAnnotPrefs: () => {
    if (S.focusMode && isDesktopWide()) setFocusMode(false);
    setReadInspectorTab("settings");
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
    const hasMargin = S.annotations.some((a) => a.type === "note" || !!a.comment);
    if (hasMargin !== lastHasMarginComments) {
      lastHasMarginComments = hasMargin;
      if (S.mode === "read" && S.doc && window.innerWidth >= 1280) {
        if (S.doc.isReflow) reflowReader.renderMarginComments();
        else reader.refreshLayoutSizes();
      }
    }
  },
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

const palette = new CommandPalette({
  getCommands: () => buildCommandList(),
});

function buildCommandList() {
  const isReflow = Boolean(S.doc?.isReflow);
  const cmds = [
    { group: "Navegação", label: isReflow ? "Buscar texto no livro…" : "Buscar texto no PDF…", shortcut: "⌘F", requiresDoc: true, run: () => { setMode("read"); search.open(); } },
    { group: "Navegação", label: "Abrir arquivo (PDF, EPUB, MD, TXT)...", shortcut: "O", keywords: "open file", run: () => openFilePicker("default") },
    { group: "Navegação", label: "Abrir estante local (Continuar lendo)", keywords: "library estante livros", run: () => library.openModal() },
    ...(S.doc ? [{ group: "Navegação", label: "Favoritar página/capítulo atual", shortcut: "B", requiresDoc: true, run: () => toggleBookmarkCurrent() }] : []),
    ...(S.doc ? [{ group: "Navegação", label: "Alternar salvamento offline deste documento", keywords: "offline estante fixar", run: () => library.togglePinCurrentDoc() }] : []),
    { group: "Navegação", label: "Ir para tela inicial", keywords: "home inicio", run: () => showHome() },
    { group: "Navegação", label: "Sidebar: Sumário / Marcadores", requiresDoc: true, run: () => { setSidebarOpen(true); setSidebarTab("outline"); } },
    { group: "Navegação", label: "Sidebar: Favoritos", requiresDoc: true, run: () => { setSidebarOpen(true); setSidebarTab("bookmarks"); } },
    ...(!isReflow ? [{ group: "Navegação", label: "Sidebar: Miniaturas das páginas", requiresDoc: true, run: () => { setSidebarOpen(true); setSidebarTab("pages"); } }] : []),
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
        ]
      : []),
    { group: "Anotar", label: "Alternar menu rápido ao selecionar texto", requiresDoc: true, run: () => annotations.setSelectionPopoverEnabled(!S.annotPrefs.selectionPopover) },
    { group: "Anotar", label: isReflow ? "Personalizar cores e transparência" : "Personalizar cores, alfa e reconhecimento", requiresDoc: true, run: () => { setMode("read"); setReadInspectorTab("settings"); setInspectorOpen(true); $("annotPrefsSection")?.scrollIntoView({ behavior: "smooth" }); } },
    { group: "Anotar", label: "Abrir painel de anotações", requiresDoc: true, run: () => { setMode("read"); setReadInspectorTab("annotations"); setInspectorOpen(true); } },
    ...(!isReflow ? [{ group: "Anotar", label: "Exportar PDF com anotações", requiresDoc: true, run: () => annotations.exportAnnotatedPdf() }] : []),
    { group: "Anotar", label: "Exportar notas em Markdown (.md)", requiresDoc: true, run: () => annotations.exportMarkdown() },
    { group: "Visualização", label: S.focusMode ? "Sair do modo foco" : "Entrar no modo foco", shortcut: "F", requiresDoc: true, run: () => setFocusMode(!S.focusMode) },
    { group: "Visualização", label: S.sidebarOpen ? "Recolher barra lateral" : "Abrir barra lateral", shortcut: "[", run: () => setSidebarOpen(!S.sidebarOpen) },
    { group: "Visualização", label: S.inspectorOpen ? "Fechar opções / inspetor" : "Abrir opções / inspetor", shortcut: "]", run: () => setInspectorOpen(!S.inspectorOpen) },
    ...(isReflow
      ? [
          { group: "Leitor", label: "Ebook: Rolagem contínua", requiresDoc: true, run: () => updateEbookPref("layout", "scroll") },
          { group: "Leitor", label: "Ebook: Paginado (colunas)", requiresDoc: true, run: () => updateEbookPref("layout", "paged") },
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
        ]),
    { group: "Leitor", label: "Papel: Original", requiresDoc: true, run: () => setPaper("original") },
    { group: "Leitor", label: "Papel: Sépia confortável", requiresDoc: true, run: () => setPaper("sepia") },
    { group: "Leitor", label: "Papel: Noturno invertido", requiresDoc: true, run: () => setPaper("night") },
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
  annotations.setDockOpen(!S.annotBarOpen);
}

function ensureReadAnnotTool(tool) {
  if (!S.doc) return;
  if (S.mode !== "read") setMode("read");
  annotations.setDockOpen(true);
  annotations.setTool(tool);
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
  for (const id of ["themeCycleBtn", "homeThemeBtn", "peekThemeBtn"]) {
    const btn = $(id);
    if (btn) {
      btn.innerHTML = icon;
      btn.title = `${label} (clique para alternar)`;
      btn.setAttribute("aria-label", label);
    }
  }
  document.querySelectorAll("[data-theme-pick]").forEach((btn) => {
    const active = btn.dataset.themePick === S.theme;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function cyclePaper() {
  const next = PAPER_ORDER[(PAPER_ORDER.indexOf(S.paper) + 1) % PAPER_ORDER.length];
  setPaper(next);
  toast(PAPER_LABELS[next] || next, 1800);
}

function setPaper(paper) {
  applyPaper(paper);
  reader.setPaper(paper);
  if ($("reflowView")) $("reflowView").dataset.paper = paper;
  syncPaperSelectors(paper);
}

function syncPaperSelectors(paper) {
  const icon = PAPER_ICONS[paper] || PAPER_ICONS.original;
  const label = PAPER_LABELS[paper] || "Cor do papel";
  for (const id of ["paperCycleBtn", "mobilePaperBtn", "focusPaperBtn", "peekPaperBtn"]) {
    const btn = $(id);
    if (btn) {
      btn.innerHTML = icon;
      btn.title = `${label} (clique para alternar)`;
      btn.setAttribute("aria-label", label);
    }
  }
  document.querySelectorAll("[data-paper-choice]").forEach((btn) => {
    const active = btn.dataset.paperChoice === paper;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function syncReaderStatus(page, total) {
  if (S.doc?.isReflow) {
    const metrics = reflowReader.getReadingMetrics();
    const bar = $("readProgressBar");
    if (bar) bar.style.width = `${clamp(metrics.bookPct, 0, 100)}%`;
    const chLabel = $("ebookChapterLabel");
    if (chLabel) chLabel.textContent = reflowReader.getPageStatusLabel();
    if ($("rfTopPrevBtn")) $("rfTopPrevBtn").disabled = S.chapterIndex <= 0 && (S.ebookPrefs.layout !== "paged" || reflowReader.pagedIndex <= 0);
    if ($("rfTopNextBtn")) {
      $("rfTopNextBtn").disabled =
        S.chapterIndex >= total - 1 && (S.ebookPrefs.layout !== "paged" || reflowReader.pagedIndex >= reflowReader.pagedTotal - 1);
    }

    const statusStr = reflowReader.getPageStatusLabel();
    const mobileLabel = $("mobilePageIndicator");
    if (mobileLabel) mobileLabel.textContent = statusStr;

    const focusLabel = $("focusStatusText");
    if (focusLabel && S.mode === "read") {
      focusLabel.textContent = statusStr;
    }

    highlightActiveOutline(page);
    syncBookmarkButtons();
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

  const input = $("readPageInput");
  if (input && document.activeElement !== input) {
    input.value = String(page);
    input.max = String(total);
  }
  const totalLabel = $("readPageTotal");
  if (totalLabel) totalLabel.textContent = `/ ${total}`;

  const mobileLabel = $("mobilePageIndicator");
  if (mobileLabel) mobileLabel.textContent = `Pág. ${page} de ${total}`;

  const focusLabel = $("focusStatusText");
  if (focusLabel && S.mode === "read") {
    focusLabel.textContent = `${page} / ${total}`;
  }

  highlightActiveOutline(page);
  highlightActiveSidebarThumb(page);
  syncBookmarkButtons();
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
  if (isMobileViewport() || S.focusMode) setSidebarOpen(false);
}

function setSidebarTab(tab) {
  const valid = tab === "pages" || tab === "bookmarks" ? tab : "outline";
  S.sidebarTab = valid;
  $("sidebarTabOutline")?.classList.toggle("is-active", S.sidebarTab === "outline");
  $("sidebarTabPages")?.classList.toggle("is-active", S.sidebarTab === "pages");
  $("sidebarTabBookmarks")?.classList.toggle("is-active", S.sidebarTab === "bookmarks");
  if ($("sidebarOutlinePane")) $("sidebarOutlinePane").hidden = S.sidebarTab !== "outline";
  if ($("sidebarPagesPane")) $("sidebarPagesPane").hidden = S.sidebarTab !== "pages";
  if ($("sidebarBookmarksPane")) $("sidebarBookmarksPane").hidden = S.sidebarTab !== "bookmarks";
  if (S.sidebarTab === "pages") {
    if (S.sidebarOpen) ensureSidebarThumbs();
    highlightActiveSidebarThumb(S.readPage);
  }
}

function findCurrentBookmarkIndex() {
  if (!S.doc) return -1;
  if (S.doc.isReflow) {
    const chIdx = S.chapterIndex;
    const isPaged = S.ebookPrefs.layout === "paged";
    const st = reflowReader.getProgressState();
    return S.bookmarks.findIndex((bm) => {
      if (bm.chapterIndex !== chIdx) return false;
      if (isPaged && typeof bm.pagedIndex === "number") {
        return bm.pagedIndex === reflowReader.pagedIndex;
      }
      return Math.abs((bm.scrollRatio || 0) - (st.scrollRatio || 0)) < 0.06;
    });
  }
  return S.bookmarks.findIndex((bm) => !bm.isReflow && bm.page === S.readPage);
}

function syncBookmarkButtons() {
  const active = findCurrentBookmarkIndex() !== -1;
  for (const id of ["readBookmarkBtn", "focusBookmarkBtn"]) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.dataset.tip = active ? "Remover favorito (B)" : "Favoritar posição (B)";
    btn.removeAttribute("title");
  }
}

function paintSidebarBookmarks() {
  const list = $("sidebarBookmarkList");
  const countEl = $("sidebarBookmarkCount");
  if (countEl) countEl.textContent = String(S.bookmarks.length);
  if (!list) return;
  list.replaceChildren();
  if (!S.doc || !S.bookmarks.length) {
    list.appendChild(
      el("li", "outline-empty", "Nenhum favorito ainda. Clique no ícone de marcador ou pressione B."),
    );
    return;
  }

  for (const bm of S.bookmarks) {
    const li = el("li", "bookmark-item");
    const goBtn = el("button", "bookmark-jump");
    goBtn.type = "button";
    const pos = bm.label || (bm.isReflow ? `Capítulo ${(bm.chapterIndex ?? 0) + 1}` : `Página ${bm.page}`);
    goBtn.append(
      el("span", "bookmark-title", bm.title || pos),
      el("span", "bookmark-pos", pos),
    );
    goBtn.onclick = () => {
      if (!S.doc) return;
      if (S.mode !== "read") setMode("read");
      if (S.doc.isReflow) {
        reflowReader.goToChapter(bm.chapterIndex ?? 0, "", { scrollRatio: bm.scrollRatio || 0 });
      } else {
        reader.goToPage(bm.page || 1);
      }
      if (isMobileViewport() || S.focusMode) setSidebarOpen(false);
    };

    const delBtn = el("button", "icon-mini-btn", "✕");
    delBtn.type = "button";
    delBtn.ariaLabel = "Remover favorito";
    delBtn.onclick = async () => {
      S.bookmarks = S.bookmarks.filter((x) => x.id !== bm.id);
      await idbSaveBookmarks(S.doc, S.bookmarks);
      paintSidebarBookmarks();
      syncBookmarkButtons();
    };
    li.append(goBtn, delBtn);
    list.appendChild(li);
  }
}

async function toggleBookmarkCurrent() {
  if (!S.doc) return;
  const idx = findCurrentBookmarkIndex();
  if (idx !== -1) {
    S.bookmarks.splice(idx, 1);
    await idbSaveBookmarks(S.doc, S.bookmarks);
    paintSidebarBookmarks();
    syncBookmarkButtons();
    toast("Favorito removido.", 1600);
    return;
  }

  const entry = S.doc.isReflow
    ? (() => {
        const ch = S.doc.chapters[S.chapterIndex];
        const st = reflowReader.getProgressState();
        return {
          id: uid(),
          isReflow: true,
          chapterIndex: S.chapterIndex,
          page: S.chapterIndex + 1,
          pagedIndex: S.ebookPrefs.layout === "paged" ? reflowReader.pagedIndex : undefined,
          scrollRatio: st.scrollRatio || 0,
          title: ch?.title || `Capítulo ${S.chapterIndex + 1}`,
          label: reflowReader.getPageStatusLabel() || `Cap. ${S.chapterIndex + 1}`,
          createdAt: Date.now(),
        };
      })()
    : {
        id: uid(),
        isReflow: false,
        page: S.readPage,
        title: `Página ${S.readPage}`,
        label: `Pág. ${S.readPage} / ${S.doc.pageCount}`,
        createdAt: Date.now(),
      };

  S.bookmarks.unshift(entry);
  await idbSaveBookmarks(S.doc, S.bookmarks);
  paintSidebarBookmarks();
  syncBookmarkButtons();
  toast("Posição favoritada ✓", 1800);
}

function setReadInspectorTab(tab) {
  S.readInspectorTab = tab === "annotations" ? "annotations" : "settings";
  $("readInsTabSettings")?.classList.toggle("is-active", S.readInspectorTab === "settings");
  $("readInsTabAnnots")?.classList.toggle("is-active", S.readInspectorTab === "annotations");
  $("readTabSettings").hidden = S.readInspectorTab !== "settings";
  $("readTabAnnotations").hidden = S.readInspectorTab !== "annotations";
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
        if (!entry.isIntersecting) continue;
        const btn = entry.target;
        sidebarThumbObserver.unobserve(btn);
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
      if (isMobileViewport() || S.focusMode) setSidebarOpen(false);
    };

    li.appendChild(btn);
    frag.appendChild(li);
    sidebarThumbObserver.observe(btn);
  }
  list.appendChild(frag);
  paintSidebarThumbBadges();
  highlightActiveSidebarThumb(S.readPage);
}

async function renderSidebarThumb(pageNo, btn) {
  if (!S.doc) return;
  try {
    const url = await S.doc.renderThumbnail(pageNo, 160);
    const ph = btn.querySelector(".sidebar-thumb-ph");
    if (!ph) return;
    const img = new Image();
    img.alt = `Miniatura página ${pageNo}`;
    img.src = url;
    img.onload = () => ph.replaceWith(img);
  } catch {
    // Keep placeholder if thumbnail fails.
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
  const ws = $("viewWorkspace");
  if (ws) ws.classList.toggle("sidebar-closed", !open);
  $("sidebarToggle")?.setAttribute("aria-expanded", String(open));
  const backdrop = $("sidebarBackdrop");
  if (backdrop) backdrop.hidden = !(open && (!isDesktopWide() || S.focusMode));
  if (open && S.sidebarTab === "pages") {
    ensureSidebarThumbs();
  }
}

function setInspectorOpen(open) {
  S.inspectorOpen = open;
  const ws = $("viewWorkspace");
  if (ws) ws.classList.toggle("inspector-closed", !open);
  $("inspectorToggle")?.setAttribute("aria-expanded", String(open));
  const backdrop = $("inspectorBackdrop");
  if (backdrop) backdrop.hidden = !(open && (!isDesktopWide() || S.focusMode));
}

function setFocusTopPeek(open) {
  const peek = $("focusTopPeek");
  if (!peek) return;
  clearTimeout(peekTimer);
  peek.hidden = !open || !S.focusMode;
  if (!peek.hidden) {
    peekTimer = setTimeout(() => {
      if (!peek.matches(":hover")) peek.hidden = true;
    }, 4000);
  }
}

function handleFocusEdgeTap(zone) {
  if (!S.focusMode) return;
  const ws = $("viewWorkspace");
  if (zone === "top") {
    setFocusTopPeek($("focusTopPeek").hidden);
  } else if (zone === "left") {
    setFocusTopPeek(false);
    setSidebarOpen(!S.sidebarOpen);
  } else if (zone === "right") {
    setFocusTopPeek(false);
    setInspectorOpen(!S.inspectorOpen);
  } else if (zone === "center") {
    if (!$("focusTopPeek").hidden) {
      setFocusTopPeek(false);
    } else if (ws) {
      ws.classList.toggle("is-pill-hidden");
    }
  }
}

function dismissFocusHint() {
  const hint = $("focusEdgeHint");
  if (!hint) return;
  clearTimeout(focusHintTimer);
  hint.hidden = true;
}

function maybeShowFocusHint() {
  if (!isMobileViewport()) return;
  try {
    if (localStorage.getItem("releaf-focus-hint-seen")) return;
    localStorage.setItem("releaf-focus-hint-seen", "1");
  } catch {
    return;
  }
  const hint = $("focusEdgeHint");
  if (!hint) return;
  hint.hidden = false;
  clearTimeout(focusHintTimer);
  focusHintTimer = setTimeout(() => {
    hint.hidden = true;
  }, 5500);
}

function setFocusMode(active) {
  S.focusMode = active;
  const ws = $("viewWorkspace");
  if (ws) {
    ws.classList.toggle("is-focus", active);
    ws.classList.remove("is-pill-hidden");
  }
  $("focusToggle")?.setAttribute("aria-pressed", String(active));
  $("focusToggle")?.classList.toggle("is-active", active);
  if (active) {
    setSidebarOpen(false);
    setInspectorOpen(false);
    setFocusTopPeek(false);
    setModeMenuOpen(false);
    maybeShowFocusHint();
  } else {
    dismissFocusHint();
    setFocusTopPeek(false);
    if (isDesktopWide()) setSidebarOpen(true);
  }
  syncFocusPill();
  syncMobileActionBar();
}

function syncFocusPill() {
  const prevBtn = $("focusPrevBtn");
  const nextBtn = $("focusNextBtn");
  const annotBtn = $("focusAnnotBtn");
  const paperBtn = $("focusPaperBtn");
  const status = $("focusStatusText");
  if (!status || !prevBtn || !nextBtn) return;

  const isRead = S.mode === "read" && !!S.doc;
  const isReflowRead = isRead && Boolean(S.doc?.isReflow);
  prevBtn.hidden = !isRead;
  nextBtn.hidden = !isRead;
  if ($("focusFontControls")) $("focusFontControls").hidden = !isReflowRead;
  if (annotBtn) annotBtn.hidden = !isRead;
  if (paperBtn) paperBtn.hidden = !isRead;

  if (isRead) {
    status.textContent = S.doc.isReflow ? reflowReader.getPageStatusLabel() : `${S.readPage} / ${S.doc.pageCount}`;
  } else if (S.mode === "extract") {
    status.textContent = `${S.pages.size} sel.`;
  } else if (CUTTING(S.mode)) {
    status.textContent = `${segments().length} partes`;
  } else {
    status.textContent = `${S.join.length} arq.`;
  }
}

function setModeMenuOpen(open) {
  const pop = $("modeMenuPopover");
  const btn = $("modeMenuBtn");
  if (!pop || !btn) return;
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
}

function setReadFitUI(fit) {
  document.querySelectorAll("[data-read-fit]").forEach((btn) => {
    const active = btn.dataset.readFit === fit;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const fitBtn = $("readFitToggleBtn");
  if (fitBtn) {
    fitBtn.innerHTML = fit === "page" ? FIT_ICONS.page : FIT_ICONS.width;
    fitBtn.classList.toggle("is-active", fit === "page");
    fitBtn.dataset.tip =
      fit === "page"
        ? "Ajustado à altura da página (clique para largura)"
        : "Ajustado à largura (clique para página inteira)";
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
  if ($("rfFontSizeLabel")) $("rfFontSizeLabel").textContent = `${p.fontSize}px`;
  if ($("rfTopFontSize")) $("rfTopFontSize").textContent = `${p.fontSize}px`;
  if ($("rfLineHeightLabel")) $("rfLineHeightLabel").textContent = `${p.lineHeight.toFixed(1)}`;
  if ($("rfVirtualBreaksGroup")) $("rfVirtualBreaksGroup").hidden = p.layout === "paged";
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

  if ($("pdfTopControls")) $("pdfTopControls").hidden = isReflow;
  if ($("ebookTopControls")) $("ebookTopControls").hidden = !isReflow;
  if ($("pdfViewOpts")) $("pdfViewOpts").hidden = isReflow;
  if ($("ebookViewOpts")) $("ebookViewOpts").hidden = !isReflow;
  if ($("pdfPenOnlyOpts")) $("pdfPenOnlyOpts").hidden = isReflow;
  if ($("optSectionRec")) $("optSectionRec").hidden = isReflow;
  if ($("exportAnnotatedPdfBtn")) $("exportAnnotatedPdfBtn").hidden = isReflow;
  if ($("sidebarTabPages")) $("sidebarTabPages").hidden = isReflow;
  if ($("focusFontControls")) $("focusFontControls").hidden = !(S.mode === "read" && isReflow);

  if (isReflow && S.sidebarTab === "pages") {
    setSidebarTab("outline");
  }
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
  syncHomeCards();

  if (mode !== "read") {
    search.close();
    annotations.setDockOpen(false);
    annotations.closeNotePopover();
    annotations.hideSelectionPopover();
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

  $("readToolbar").hidden = mode !== "read";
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
  $("addCurrent").hidden = !S.doc;
  $("addCurrentTop").hidden = !S.doc;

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
  } else if (isDesktopWide() && !S.focusMode) {
    setInspectorOpen(mode !== "read");
  }

  if (mode === "read" && S.doc) {
    if (S.doc.isReflow) {
      reflowReader.applyPreferences();
      syncReaderStatus(S.chapterIndex + 1, S.doc.pageCount);
    } else {
      reader.refreshLayoutSizes();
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
  syncFocusPill();
}

function syncHomeCards() {
  const tabMode = S.mode === "chapters" ? "ranges" : S.mode;
  document.querySelectorAll(".task-choice[data-task]").forEach((btn) => {
    const active = btn.dataset.task === tabMode;
    btn.classList.toggle("selected", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const copyMap = {
    read: {
      title: "Arraste um EPUB, PDF, MD ou TXT ou toque para ler",
      sub: "Leitura confortável, anotações de estudo e estante offline no navegador.",
    },
    extract: {
      title: "Selecione um PDF para extrair páginas ou capítulos",
      sub: "Escolha páginas específicas e salve um novo PDF localmente.",
    },
    ranges: {
      title: "Selecione um PDF para dividir em partes",
      sub: "Separe por intervalos, lotes ou marcadores sem sair do navegador.",
    },
    join: {
      title: "Arraste PDFs ou toque para combinar vários arquivos",
      sub: "Ordene e una múltiplos documentos PDF localmente.",
    },
  };
  const copy = copyMap[tabMode] || copyMap.read;
  $("dropTitle").textContent = copy.title;
  $("dropSub").textContent = copy.sub;
}

function syncActionStates() {
  const hasDoc = !!S.doc;
  const isReflow = Boolean(S.doc?.isReflow);
  const hasWork = hasDoc || S.join.length > 0;

  $("viewHome").hidden = !S.showingHome;
  $("viewWorkspace").hidden = S.showingHome;
  $("backToWork").hidden = !hasWork || !S.showingHome;

  document.querySelectorAll(".mode-menu-item[data-mode]").forEach((btn) => {
    const m = btn.dataset.mode;
    const unsupportedReflow = isReflow && (m === "extract" || m === "ranges");
    btn.disabled = (!hasDoc && m !== "join") || unsupportedReflow;
  });

  if (S.doc) {
    $("docTitle").textContent = S.doc.title;
    if ($("peekDocTitle")) $("peekDocTitle").textContent = S.doc.title;
    $("statPages").textContent = isReflow
      ? `${S.doc.pageCount.toLocaleString()} cap.`
      : S.doc.pageCount.toLocaleString();
    $("statSize").textContent = fmtSize(S.doc.size);
    $("statToc").textContent = S.doc.outline.length ? String(S.doc.outline.length) : "0";
  } else {
    $("docTitle").textContent = "Combinar PDFs";
    if ($("peekDocTitle")) $("peekDocTitle").textContent = "Combinar PDFs";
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

  syncMobileActionBar();
  syncFocusPill();
}

function syncMobileActionBar() {
  const bar = $("mobileActionBar");
  if (!bar) return;

  const show = !S.showingHome && !S.showingResults && !S.focusMode;
  bar.hidden = !show;
  if (!show) return;

  const isRead = S.mode === "read";
  $("mobileReadControls").hidden = !isRead;
  $("mobileToolControls").hidden = isRead;

  if (isRead && S.doc) {
    $("mobilePageIndicator").textContent = `${S.readPage} / ${S.doc.pageCount}`;
    return;
  }

  const summary = $("mobileToolSummary");
  const runBtn = $("mobileRunBtn");
  if (S.mode === "extract") {
    const count = S.pages.size;
    summary.textContent = count ? `${count} ${count === 1 ? "pág." : "págs."}` : "Nenhuma pág.";
    runBtn.textContent = "Extrair";
    runBtn.disabled = !count || S.isRunning;
  } else if (CUTTING(S.mode)) {
    const n = segments().length;
    summary.textContent = `${n} ${n === 1 ? "parte" : "partes"}`;
    runBtn.textContent = "Dividir";
    runBtn.disabled = !S.doc || !n || S.isRunning;
  } else if (S.mode === "join") {
    summary.textContent = `${S.join.length} ${S.join.length === 1 ? "arquivo" : "arquivos"}`;
    runBtn.textContent = "Juntar";
    runBtn.disabled = S.join.length < 2 || S.isRunning;
  }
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

function showHome() {
  S.showingHome = true;
  S.showingResults = false;
  clearResultsState();
  setModeMenuOpen(false);
  setFocusMode(false);
  library.renderHomeRecent();
  syncActionStates();
}

function showWorkspace() {
  S.showingHome = false;
  S.showingResults = false;
  syncActionStates();
}

function confirmLargeFile(file) {
  if (file.size < LARGE_FILE_BYTES) return Promise.resolve(true);
  if (resolveLargeWarning) resolveLargeWarning(false);
  $("largeFileName").textContent = file.name;
  $("largeFileSize").textContent = fmtSize(file.size);
  $("largeWarning").hidden = false;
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

async function openPrimaryFile(file) {
  if (!(await confirmLargeFile(file))) return false;
  const isEbook = EbookDocumentAdapter.canHandle(file);
  try {
    toast(isEbook ? "Abrindo livro localmente…" : "Abrindo PDF localmente…", 0);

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
      S.readPage = 1;
      S.annotTool = "select";
      S.cuts.clear();
      S.names.clear();
      S.pages.clear();
      S.outputNameTouched = false;
      S.showingHome = false;
      S.showingResults = false;

      await annotations.loadForDoc(adapter);
      S.bookmarks = await idbLoadBookmarks(adapter);
      search.clearForDoc();
      lastHasMarginComments = S.annotations.some((a) => a.type === "note" || !!a.comment);
      const savedReading = await idbLoadReadingState(adapter);

      paintSidebarOutline();
      paintSidebarBookmarks();
      setSidebarTab("outline");
      syncDocumentKindUI();
      setMode("read");
      reflowReader.open(adapter, savedReading);
      syncBookmarkButtons();
      await library.recordOpenedDocument(adapter, getCurrentDocProgress());

      if (isMobileViewport() && S.annotPrefs.mobileAutoFocus) {
        setFocusMode(true);
      }
      if (savedReading?.chapterIndex > 0) {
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
    S.readPage = 1;
    S.cuts.clear();
    S.names.clear();
    S.pages.clear();
    S.outputNameTouched = false;
    S.showingHome = false;
    S.showingResults = false;

    await annotations.loadForDoc(adapter);
    S.bookmarks = await idbLoadBookmarks(adapter);
    search.clearForDoc();
    lastHasMarginComments = S.annotations.some((a) => a.type === "note" || !!a.comment);
    const savedReading = await idbLoadReadingState(adapter);
    const resumePage =
      savedReading?.page > 1 && savedReading.page <= adapter.pageCount ? savedReading.page : 1;
    S.readPage = resumePage;

    paintSidebarOutline();
    paintSidebarBookmarks();
    if ($("sidebarPagesCount")) $("sidebarPagesCount").textContent = String(adapter.pageCount);
    setSidebarTab(adapter.outline.length ? "outline" : "pages");
    syncDocumentKindUI();
    organizer.fillBookmarkLevels();
    await reader.mountDocument(adapter);

    const targetMode = S.mode === "join" ? "read" : S.mode;
    setMode(targetMode);
    syncBookmarkButtons();
    if (isMobileViewport() && S.annotPrefs.mobileAutoFocus && targetMode === "read") {
      setFocusMode(true);
    }
    const libRes = await library.recordOpenedDocument(adapter, getCurrentDocProgress());
    if (resumePage > 1) {
      toast(`Retomando da página ${resumePage}`, 2600);
    } else if (libRes?.skippedLargePdf) {
      toast(`PDF > ${libRes.limitMb} MB: histórico salvo (ative "Guardar offline" se quiser mantê-lo em cache).`, 3600);
    } else {
      hideToast();
    }
    return true;
  } catch (err) {
    toast(`Não foi possível abrir o arquivo: ${err.message}`);
    return false;
  }
}

async function queueJoinPdf(file) {
  if (!(await confirmLargeFile(file))) return false;
  try {
    toast(`Carregando ${file.name}…`, 0);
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
    hideToast();
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
}

async function handleFiles(files, source = "default") {
  if (!files.length) return;
  const isJoin = source === "join" || S.mode === "join";
  if (isJoin) {
    const pdfs = files.filter((f) => f.name.toLowerCase().endsWith(".pdf"));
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
    (f) => f.name.toLowerCase().endsWith(".pdf") || EbookDocumentAdapter.canHandle(f),
  );
  if (!supported.length) {
    toast("Selecione um arquivo PDF, EPUB, Markdown (.md) ou TXT válido.");
    return;
  }
  await openPrimaryFile(supported[0]);
  if (supported.length > 1) {
    toast(`Abri ${supported[0].name}. Para combinar PDFs, use Juntar.`);
  }
}

function openFilePicker(purpose = "default") {
  pickerPurpose = purpose;
  setModeMenuOpen(false);
  const input = $("fileInput");
  if (!input) return;
  const isJoin = purpose === "join" || S.mode === "join";
  input.multiple = isJoin;
  input.accept = isJoin
    ? "application/pdf,.pdf"
    : ".pdf,.epub,.md,.markdown,.txt,application/pdf,application/epub+zip,text/markdown,text/plain";
  input.click();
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
  S.isRunning = true;
  syncActionStates();
  const outputs = [];

  try {
    if (S.mode === "extract" && S.doc) {
      const pages = selectedPages();
      if (!pages.length) return;
      const result = await S.doc.extractPages(pages, $("extractFileName").value, setProgress);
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
      downloadBytes(file.bytes, file.name);
    }
    showResults(outputs);
    toast(`Pronto: ${outputs.length} PDF${outputs.length === 1 ? "" : "s"} gerado${outputs.length === 1 ? "" : "s"}.`);
  } catch (err) {
    clearProgress();
    toast(`Erro ao processar PDF: ${err.message}`);
  } finally {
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
  $("mobileActionBar").hidden = true;

  const list = $("resultList");
  list.replaceChildren();
  $("joinOutputs").hidden = !(CUTTING(S.mode) && files.length > 1);
  $("resultsWhere").textContent =
    "Download iniciado no navegador. Você também pode baixar novamente abaixo:";

  for (const file of files) {
    const li = el("li", "result-item");
    li.append(
      el("span", "result-name", file.name),
      el("span", "result-meta", `${file.pages} págs. · ${fmtSize(file.bytes.length)}`)
    );
    const link = el("a", "result-dl", "Baixar novamente");
    const url = URL.createObjectURL(new Blob([file.bytes], { type: "application/pdf" }));
    activeResultUrls.push(url);
    link.href = url;
    link.download = file.name;
    li.appendChild(link);
    list.appendChild(li);
  }

  $("joinOutputs").onclick = async () => {
    const wrapped = [];
    for (const f of files) {
      const fakeFile = new File([f.bytes], f.name, { type: "application/pdf" });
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

function bindEvents() {
  syncTheme(S.theme);
  $("homeThemeBtn").onclick = () => cycleTheme();
  $("themeCycleBtn").onclick = () => cycleTheme();
  $("peekThemeBtn").onclick = () => cycleTheme();
  document.querySelectorAll("[data-theme-pick]").forEach((btn) => {
    btn.onclick = () => syncTheme(btn.dataset.themePick);
  });

  syncPaperSelectors(S.paper);
  $("paperCycleBtn").onclick = () => cyclePaper();
  $("mobilePaperBtn").onclick = () => cyclePaper();
  $("focusPaperBtn").onclick = () => cyclePaper();
  $("peekPaperBtn").onclick = () => cyclePaper();
  document.querySelectorAll("[data-paper-choice]").forEach((btn) => {
    btn.onclick = () => setPaper(btn.dataset.paperChoice);
  });

  document.querySelectorAll(".task-choice[data-task]").forEach((btn) => {
    btn.onclick = () => {
      S.mode = btn.dataset.task;
      syncHomeCards();
    };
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

  ["dragenter", "dragover"].forEach((evt) => {
    drop.addEventListener(evt, (e) => {
      e.preventDefault();
      drop.classList.add("is-hot");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    drop.addEventListener(evt, () => drop.classList.remove("is-hot"));
  });
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    handleFiles([...e.dataTransfer.files], "default");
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
  joinDrop.addEventListener("drop", (e) => {
    e.preventDefault();
    handleFiles([...e.dataTransfer.files], "join");
  });
  joinDrop.onclick = () => openFilePicker("join");

  $("continueLarge").onclick = () => decideLargeFile(true);
  $("cancelLarge").onclick = () => decideLargeFile(false);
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
  $("menuOpenFileBtn").onclick = () => openFilePicker("default");
  $("menuHomeBtn").onclick = () => showHome();
  $("inspectorOpenFileBtn").onclick = () => openFilePicker("default");
  $("inspectorHomeBtn").onclick = () => showHome();
  $("inspectorCmdkBtn").onclick = () => palette.open();

  $("sidebarToggle").onclick = () => setSidebarOpen(!S.sidebarOpen);
  $("sidebarBackdrop").onclick = () => setSidebarOpen(false);
  $("inspectorToggle").onclick = () => setInspectorOpen(!S.inspectorOpen);
  $("inspectorClose").onclick = () => setInspectorOpen(false);
  $("inspectorBackdrop").onclick = () => setInspectorOpen(false);
  $("focusToggle").onclick = () => setFocusMode(!S.focusMode);
  $("exitFocusBtn").onclick = () => setFocusMode(false);

  // Focus Top Peek Bar controls
  $("peekSidebarBtn").onclick = () => {
    setFocusTopPeek(false);
    setSidebarOpen(!S.sidebarOpen);
  };
  $("peekInspectorBtn").onclick = () => {
    setFocusTopPeek(false);
    setInspectorOpen(!S.inspectorOpen);
  };
  $("peekExitFocusBtn").onclick = () => setFocusMode(false);

  // Sidebar & Read Inspector Tabs
  $("sidebarTabOutline").onclick = () => setSidebarTab("outline");
  $("sidebarTabPages").onclick = () => setSidebarTab("pages");
  if ($("sidebarTabBookmarks")) $("sidebarTabBookmarks").onclick = () => setSidebarTab("bookmarks");
  if ($("readBookmarkBtn")) $("readBookmarkBtn").onclick = () => toggleBookmarkCurrent();
  if ($("focusBookmarkBtn")) $("focusBookmarkBtn").onclick = () => toggleBookmarkCurrent();
  $("readInsTabSettings").onclick = () => setReadInspectorTab("settings");
  $("readInsTabAnnots").onclick = () => setReadInspectorTab("annotations");

  // Annotation Dock Triggers
  $("readAnnotBtn").onclick = () => toggleAnnotDock();
  $("focusAnnotBtn").onclick = () => toggleAnnotDock();
  $("mobileAnnotBtn").onclick = () => toggleAnnotDock();
  $("readSearchBtn").onclick = () => search.toggle();
  $("peekSearchBtn").onclick = () => {
    setFocusTopPeek(false);
    search.open();
  };
  $("focusEdgeHintClose").onclick = () => dismissFocusHint();
  $("homeCmdkBtn").onclick = () => palette.open();

  // Reader Navigation Overlay + Mobile + Focus + Ebook controls
  $("overlayPrevBtn").onclick = () => stepActivePage(-1);
  $("overlayNextBtn").onclick = () => stepActivePage(1);
  $("overlayPillPrevBtn").onclick = () => stepActivePage(-1);
  $("overlayPillNextBtn").onclick = () => stepActivePage(1);
  $("mobilePrevBtn").onclick = () => stepActivePage(-1);
  $("mobileNextBtn").onclick = () => stepActivePage(1);
  $("focusPrevBtn").onclick = () => stepActivePage(-1);
  $("focusNextBtn").onclick = () => stepActivePage(1);
  if ($("rfTopPrevBtn")) $("rfTopPrevBtn").onclick = () => stepActivePage(-1);
  if ($("rfTopNextBtn")) $("rfTopNextBtn").onclick = () => stepActivePage(1);

  if ($("rfTopFontDec")) {
    $("rfTopFontDec").onclick = () => updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize - 1, 14, 28));
  }
  if ($("rfTopFontInc")) {
    $("rfTopFontInc").onclick = () => updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize + 1, 14, 28));
  }
  if ($("rfFontDecBtn")) {
    $("rfFontDecBtn").onclick = () => updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize - 1, 14, 28));
  }
  if ($("rfFontIncBtn")) {
    $("rfFontIncBtn").onclick = () => updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize + 1, 14, 28));
  }
  if ($("focusFontDecBtn")) {
    $("focusFontDecBtn").onclick = () => {
      updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize - 1, 14, 28));
      toast(`Fonte: ${S.ebookPrefs.fontSize}px`, 900);
    };
  }
  if ($("focusFontIncBtn")) {
    $("focusFontIncBtn").onclick = () => {
      updateEbookPref("fontSize", clamp(S.ebookPrefs.fontSize + 1, 14, 28));
      toast(`Fonte: ${S.ebookPrefs.fontSize}px`, 900);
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

  $("readPageInput").onchange = (e) => {
    const val = parseInt(e.target.value, 10);
    if (!Number.isNaN(val)) reader.goToPage(val);
  };
  $("readZoomOut").onclick = () => {
    reader.adjustZoom(-0.2);
    setReadFitUI("custom");
  };
  $("readZoomIn").onclick = () => {
    reader.adjustZoom(0.2);
    setReadFitUI("custom");
  };
  $("readZoomLabel").onclick = () => setReadFit("width");
  $("readFitToggleBtn").onclick = () => {
    const next = reader.cycleFit();
    setReadFitUI(next);
  };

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
  $("mobileRunBtn").onclick = () => executeJob();
  $("mobileOptionsBtn").onclick = () => setInspectorOpen(true);
  $("mobileReadSettingsBtn").onclick = () => setInspectorOpen(true);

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

    if (e.key === "Escape") {
      if (library.isOpen) {
        library.closeModal();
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
      if (!$("annotPopover").hidden) {
        annotations.closeNotePopover();
        return;
      }
      if (!$("selectionPopover").hidden) {
        annotations.hideSelectionPopover();
        return;
      }
      if (S.annotBarOpen) {
        annotations.setDockOpen(false);
        return;
      }
      if (!$("focusTopPeek").hidden) {
        setFocusTopPeek(false);
        return;
      }
      if (S.inspectorOpen && (!isDesktopWide() || S.focusMode)) {
        setInspectorOpen(false);
        return;
      }
      if (S.sidebarOpen && (!isDesktopWide() || S.focusMode)) {
        setSidebarOpen(false);
        return;
      }
      if (S.focusMode) {
        setFocusMode(false);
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

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && S.mode === "read" && S.doc) {
      e.preventDefault();
      annotations.undoLast();
      return;
    }

    const key = e.key.toLowerCase();
    if (key === "1" && S.doc) {
      e.preventDefault();
      setMode("read");
    } else if (key === "2" && S.doc) {
      e.preventDefault();
      setMode("extract");
    } else if (key === "3" && S.doc) {
      e.preventDefault();
      setMode("ranges");
    } else if (key === "4") {
      e.preventDefault();
      setMode("join");
    } else if (key === "f" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      setFocusMode(!S.focusMode);
    } else if (key === "a" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      toggleAnnotDock();
    } else if (key === "b" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      toggleBookmarkCurrent();
    } else if (key === "m" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      ensureReadAnnotTool("pan");
    } else if (key === "h" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      ensureReadAnnotTool("highlight");
    } else if (key === "n" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      ensureReadAnnotTool("note");
    } else if (key === "p" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      ensureReadAnnotTool("ink");
    } else if (key === "s" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      ensureReadAnnotTool("shape");
    } else if (key === "v" && !e.metaKey && !e.ctrlKey && S.doc && S.annotBarOpen) {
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
      }
    }
  });

  window.addEventListener("resize", () => {
    if (isDesktopWide() && !S.focusMode) {
      $("sidebarBackdrop").hidden = true;
      $("inspectorBackdrop").hidden = true;
    }
    if (isMobileViewport() && S.annotTool === "pan") {
      annotations.setTool("select");
    }
    syncMobileActionBar();
  });
}

function registerPwaFeatures() {
  if ("serviceWorker" in navigator) {
    const isSecure =
      location.protocol === "https:" ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    if (isSecure) {
      navigator.serviceWorker
        .register("./sw.js")
        .then((reg) => {
          reg.addEventListener("updatefound", () => {
            const next = reg.installing;
            if (!next) return;
            next.addEventListener("statechange", () => {
              if (next.state === "installed" && navigator.serviceWorker.controller) {
                toast("Nova versão em cache — recarregue para atualizar.", 3600);
              }
            });
          });
        })
        .catch(() => {
          // Service worker registration failed silently
        });
    }
  }

  if (window.launchQueue?.setConsumer) {
    window.launchQueue.setConsumer(async (launchParams) => {
      const handles = launchParams?.files || [];
      if (!handles.length) return;
      const files = [];
      for (const h of handles) {
        try {
          if (typeof h.getFile === "function") {
            files.push(await h.getFile());
          }
        } catch {
          // Ignore inaccessible file handles
        }
      }
      if (files.length) handleFiles(files, "default");
    });
  }
}

function bootstrap() {
  initTooltips();
  reader.init();
  search.init();
  annotations.init();
  organizer.init();
  joiner.init();
  palette.init();
  library.init();
  bindEvents();
  registerPwaFeatures();

  setSidebarOpen(isDesktopWide());
  setInspectorOpen(false);
  setSidebarTab("outline");
  setReadInspectorTab("settings");
  syncReadLayoutButtons();
  syncDocumentKindUI();
  setPaper(S.paper);
  organizer.syncViewClass();
  organizer.syncThumbSize();
  syncHomeCards();
  syncActionStates();
}

bootstrap();
