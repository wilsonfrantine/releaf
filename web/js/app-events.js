/** Centralized DOM event listeners and global keyboard shortcuts for Releaf Reader. */

import { EbookDocumentAdapter } from "./adapters/ebook-adapter.js";
import { MarkdownDocumentAdapter } from "./adapters/markdown-adapter.js";
import { TOPBAR_TOOL_ITEMS } from "./app-chrome.js";
import { initCloudUI } from "./cloud-ui.js";
import { isEditableDoc } from "./editor-reanchor.js";
import {
  getNotesFolderStatus,
  normalizeNoteLookupKey,
  resolveCurrentDocVaultPath,
  resolveVaultNoteFile,
} from "./markdown-vault.js";
import { precacheHeavyEditorAssets } from "./pdfium-editor.js";
import { isPdfFile } from "./pwa-lifecycle.js";
import { isEditableContextTarget } from "./selection-lookup.js";
import { extractDroppedEntries, supportsFileSystemAccess } from "./sources.js";
import {
  CUSTOM_WIDTH_MAX,
  CUSTOM_WIDTH_MIN,
  DEFAULT_MARKDOWN_PREFS,
  S,
  getActiveReflowPrefs,
  isDesktopWide,
  isEbookPaged,
  isMobileViewport,
  isTextReflowKind,
  resetTopbarTools,
  saveEbookPrefs,
  saveLookupPrefs,
  saveMarkdownPrefs,
  savePref,
  saveTopbarTools,
} from "./state.js";
import { $, clamp, fileStem, hideToast, reportFriendlyError, toast } from "./utils.js";

export function bindAppEvents(ctx) {
  const {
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
  } = ctx;
  const INSTALL_DISMISS_KEY = "releaf-install-dismissed";

  ctx.bindReadTopbarAutoHide();
  ctx.bindReadingScrubber();
  ctx.bindCenterTapToggle();
  ctx.syncTheme(S.theme);
  $("homeThemeBtn").onclick = (e) => {
    e.stopPropagation();
    ctx.setHomeAppearanceOpen($("homeAppearancePopover")?.hidden);
  };
  document.addEventListener("pointerdown", (e) => {
    const pop = $("homeAppearancePopover");
    if (!pop || pop.hidden) return;
    if (e.target.closest("#homeAppearanceWrap")) return;
    ctx.setHomeAppearanceOpen(false);
  });
  $("themeCycleBtn").onclick = () => ctx.cycleTheme();
  document.querySelectorAll("[data-theme-pick]").forEach((btn) => {
    btn.onclick = () => ctx.syncTheme(btn.dataset.themePick);
  });
  ctx.syncAccent(S.accent);
  document.querySelectorAll("[data-accent-pick]").forEach((btn) => {
    btn.onclick = () => ctx.syncAccent(btn.dataset.accentPick);
  });

  ctx.syncPaperSelectors(S.paper);
  document.querySelectorAll("[data-paper-choice]").forEach((btn) => {
    btn.onclick = () => ctx.setPaper(btn.dataset.paperChoice);
  });
  const onPaperInkInput = (e) => ctx.setPaperInk(e.target.value);
  $("homePaperInkRange")?.addEventListener("input", onPaperInkInput);
  $("pillPaperInkRange")?.addEventListener("input", onPaperInkInput);
  $("settingsPaperInkRange")?.addEventListener("input", onPaperInkInput);
  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
    ctx.syncBrowserChromeColor();
  });

  $("homeOpenBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.setHomeOpenMenuOpen($("homeOpenPopover")?.hidden);
  });
  $("openSourceLocalBtn")?.addEventListener("click", () => {
    ctx.setHomeOpenMenuOpen(false);
    S.homeTask = "read";
    ctx.openFilePicker("default");
  });
  $("homeCloudBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.setHomeCloudOpen($("homeCloudPopover")?.hidden);
  });
  $("libSettingsBtn")?.addEventListener("click", () => {
    ctx.closeHomePopovers();
  });
  ctx.syncInstallUI();
  $("homeInstallBtn")?.addEventListener("click", () => {
    pwa.promptInstall();
  });
  $("homeInstallDismissBtn")?.addEventListener("click", () => {
    savePref(INSTALL_DISMISS_KEY, "1");
    ctx.syncInstallUI();
  });
  $("settingsInstallBtn")?.addEventListener("click", () => {
    $("libSettingsCloseBtn")?.click();
    pwa.promptInstall();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!$("homeOpenPopover")?.hidden && !e.target.closest("#homeOpenWrap")) {
      ctx.setHomeOpenMenuOpen(false);
    }
    if (!$("homeCloudPopover")?.hidden && !e.target.closest("#homeCloudWrap")) {
      ctx.setHomeCloudOpen(false);
    }
  });

  const cloudUI = initCloudUI({
    library,
    annotations,
    bookmarks,
    reader,
    reflowReader,
    onHandleFiles: (files, source) => ctx.handleFiles(files, source),
    confirmStorageAction: ctx.confirmStorageAction,
    closeHomePopovers: ctx.closeHomePopovers,
    setHomeCloudOpen: ctx.setHomeCloudOpen,
    paintSidebarThumbBadges: ctx.paintSidebarThumbBadges,
    syncActionStates: ctx.syncActionStates,
    getLastHasMarginComments: () => ctx.getLastHasMarginComments(),
    setLastHasMarginComments: (val) => ctx.setLastHasMarginComments(val),
  });
  ctx.onCloudBindingsReady(cloudUI);

  const drop = $("drop");
  const fileInput = $("fileInput");
  fileInput.onchange = () => {
    const files = [...fileInput.files];
    fileInput.value = "";
    const purpose = ctx.getPickerPurpose();
    ctx.setPickerPurpose("default");
    ctx.handleFiles(files, purpose);
  };
  fileInput?.addEventListener("cancel", () => {
    ctx.setPickerPurpose("default");
  });

  drop?.addEventListener("click", (e) => {
    ctx.setPickerPurpose("default");
    ctx.syncHomeCards();
    if (supportsFileSystemAccess()) {
      e.preventDefault();
      ctx.openFilePicker("default");
    }
  });
  drop?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      ctx.openFilePicker();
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
    ctx.handleFiles(files, "default");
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
    ctx.handleFiles(dropped, S.mode === "join" || allPdfs ? "join" : "read");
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
    ctx.handleFiles(supported, allPdfs ? "join" : "read");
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
    ctx.handleFiles(files, "join");
  });
  joinDrop.onclick = () => ctx.openFilePicker("join");

  $("continueLarge").onclick = () => ctx.decideLargeFile(true);
  $("cancelLarge").onclick = () => ctx.decideLargeFile(false);
  $("largeWarning")?.addEventListener("click", (e) => {
    if (e.target === $("largeWarning")) ctx.decideLargeFile(false);
  });

  // Mode Switcher Dropdown & Inspector Quick Actions
  $("modeMenuBtn").onclick = (e) => {
    e.stopPropagation();
    ctx.setModeMenuOpen($("modeMenuPopover").hidden);
  };
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#modeMenuWrap")) {
      ctx.setModeMenuOpen(false);
    }
  });
  document.querySelectorAll(".mode-menu-item[data-mode]").forEach((btn) => {
    btn.onclick = () => ctx.setMode(btn.dataset.mode);
  });
  $("wsHomeBtn")?.addEventListener("click", () => ctx.showHome());
  $("menuOpenFileBtn").onclick = () => ctx.openFilePicker("default");
  $("readEditBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    textEditor.toggleEditMode();
  });
  $("pillEditDocBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    textEditor.enterEdit();
  });
  $("pillEdBackToReadBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    textEditor.exitToRead();
  });
  $("pillEdFindBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    if (textEditor.view && textEditor.cm?.openSearchPanel) {
      textEditor.cm.openSearchPanel(textEditor.view);
    }
  });
  $("pillEdSaveBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    textEditor.save();
  });
  $("editorSaveDiskBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    textEditor.save({ writeToDisk: true });
  });
  $("pillEdDownloadBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    textEditor.downloadCopy();
  });
  $("pillEdViewBtn")?.addEventListener("click", () => {
    ctx.setPillPopover("view");
  });
  document.querySelectorAll("[data-ed-mode-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      textEditor.setViewMode(btn.dataset.edModePick);
      ctx.setPillPopover(null);
    });
  });
  $("pillEdPrefsBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.setInspectorOpen(true);
    const sec = $("optSectionEditor");
    if (sec) {
      sec.open = true;
      requestAnimationFrame(() => sec.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    }
  });
  ctx.wireNewNoteModal();

  $("wsSidebarBtn")?.addEventListener("click", () => ctx.setSidebarOpen(!S.sidebarOpen));
  $("sidebarCloseBtn")?.addEventListener("click", () => ctx.setSidebarOpen(false));
  $("pillToolSidebarBtn")?.addEventListener("click", () => ctx.setSidebarOpen(!S.sidebarOpen));
  $("pillJumpPopover")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = parseInt($("pillJumpInput")?.value || "", 10);
    if (!Number.isNaN(val)) reader.goToPage(val);
    ctx.setPillPopover(null);
  });
  $("desktopViewBtn")?.addEventListener("click", () => ctx.setPillPopover($("pillViewPopover").hidden ? "view" : null));
  $("desktopMoreBtn")?.addEventListener("click", () => ctx.setPillPopover($("pillMorePopover").hidden ? "more" : null));
  $("viewAdvancedPrefsBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.setInspectorOpen(!S.inspectorOpen);
  });
  $("pillPinTopbarBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.setTopbarPinned(!S.topbarPinned);
  });
  $("pillFullscreenBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.toggleFullscreenMode();
  });
  const handleNativeFullscreenChange = () => {
    if (!ctx.getNativeFullscreenElement() && ctx.isFullscreenMode()) {
      ctx.applyFullscreenUIState(false);
    }
  };
  document.addEventListener("fullscreenchange", handleNativeFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleNativeFullscreenChange);
  $("topbarPinBtn")?.addEventListener("click", () => {
    ctx.setTopbarPinned(!S.topbarPinned);
  });
  $("pillOpenFileBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.openFilePicker("default");
  });
  $("pillPrintBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.printCurrentDocument();
  });
  $("pillExportHubBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.openExportHubModal();
  });
  $("exportHubCloseBtn")?.addEventListener("click", ctx.closeExportHubModal);
  $("exportHubModal")?.addEventListener("click", (e) => {
    if (e.target === $("exportHubModal")) ctx.closeExportHubModal();
  });
  $("pillExportPdfBtn")?.addEventListener("click", () => {
    ctx.closeExportHubModal();
    ctx.setPillPopover(null);
    annotations.exportAnnotatedPdf();
  });
  $("pillExportMdBtn")?.addEventListener("click", () => {
    ctx.closeExportHubModal();
    ctx.setPillPopover(null);
    annotations.exportMarkdown();
  });
  $("pillExportAnkiBtn")?.addEventListener("click", () => {
    ctx.closeExportHubModal();
    ctx.setPillPopover(null);
    annotations.exportAnkiCsv();
  });
  $("reflowFinishExportBtn")?.addEventListener("click", () => ctx.openExportHubModal());
  $("reflowFinishHomeBtn")?.addEventListener("click", () => ctx.showHome());
  $("reflowFinishDismissBtn")?.addEventListener("click", () => {
    ctx.dismissCurrentFinish();
    if ($("reflowFinishCard")) $("reflowFinishCard").hidden = true;
  });
  $("pdfFinishExportBtn")?.addEventListener("click", () => ctx.openExportHubModal());
  $("pdfFinishHomeBtn")?.addEventListener("click", () => ctx.showHome());
  $("pdfFinishDismissBtn")?.addEventListener("click", () => {
    ctx.dismissCurrentFinish();
    ctx.hideFinishFeedback();
  });
  $("homeWelcomeGuideBtn")?.addEventListener("click", () => {
    ctx.openAppDocGuide("primeiros-passos");
  });
  $("homeFooterManualBtn")?.addEventListener("click", () => ctx.openAppDocGuide("manual"));
  $("settingsManualBtn")?.addEventListener("click", () => ctx.openAppDocGuide("manual"));
  $("pillManualBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.openAppDocGuide("manual");
  });
  window.addEventListener("releaf:guide-action", (e) => ctx.handleGuideAction(e?.detail?.action));
  $("jumpBackBtn")?.addEventListener("click", () => {
    if (S.doc?.isReflow) reflowReader.jumpBack();
    else reader.jumpBack();
  });
  $("pdfNativeNoteClose")?.addEventListener("click", () => ctx.closeNativePdfNotePopover());
  document.addEventListener("pointerdown", (e) => {
    const pop = $("pdfNativeNotePopover");
    if (pop && !pop.hidden && !e.target.closest("#pdfNativeNotePopover, .pdf-native-note")) {
      ctx.closeNativePdfNotePopover();
    }
  });

  $("pillModeExtractBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.setMode("extract");
  });
  $("pillExtractTextBtn")?.addEventListener("click", () => {
    ctx.closeExportHubModal();
    ctx.setPillPopover(null);
    ctx.openExtractTextModal();
  });
  document.querySelectorAll("[data-extract-fmt]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.setExtractTextFormat(btn.dataset.extractFmt));
  });
  $("extractTextRunBtn")?.addEventListener("click", () => ctx.runExtractPdfText());
  $("extractTextCancelBtn")?.addEventListener("click", () => ctx.closeExtractTextModal());
  $("extractTextModal")?.addEventListener("click", (e) => {
    if (e.target === $("extractTextModal")) ctx.closeExtractTextModal();
  });
  $("extractTextRangeInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ctx.runExtractPdfText();
    }
  });
  $("pillModeSplitBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.setMode("ranges");
  });
  $("pillModeJoinBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ctx.setMode("join");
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
    ctx.setPillPopover(null);
  });
  $("sidebarBackdrop").onclick = () => ctx.setSidebarOpen(false);
  $("inspectorToggle").onclick = () => ctx.setInspectorOpen(!S.inspectorOpen);
  $("inspectorClose").onclick = () => ctx.setInspectorOpen(false);
  $("inspectorBackdrop").onclick = () => ctx.setInspectorOpen(false);

  // Sidebar Tabs (Sumário, Páginas, Anotações, Favoritos)
  $("sidebarTabOutline").onclick = () => ctx.setSidebarTab("outline");
  $("sidebarTabPages").onclick = () => ctx.setSidebarTab("pages");
  if ($("sidebarTabAnnotations")) $("sidebarTabAnnotations").onclick = () => ctx.setSidebarTab("annotations");
  if ($("sidebarTabBookmarks")) $("sidebarTabBookmarks").onclick = () => ctx.setSidebarTab("bookmarks");
  if ($("pillBookmarkBtn")) {
    $("pillBookmarkBtn").onclick = () => {
      ctx.setPillPopover(null);
      bookmarks.toggleCurrent({ openEditorIfActive: true });
    };
  }
  $("pillAnnotsListBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    if (S.mode !== "read") ctx.setMode("read");
    ctx.toggleSidebarTab("annotations");
  });
  $("pillToggleBalloonsBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    annotations.setShowCommentBalloons(!annotations.areCommentBalloonsVisible());
  });
  $("annotNavPrevBtn")?.addEventListener("click", () => ctx.stepActivePage(-1));
  $("annotNavNextBtn")?.addEventListener("click", () => ctx.stepActivePage(1));
  $("annotNavStatusBtn")?.addEventListener("click", () => {
    ctx.toggleSidebarTab("outline");
  });

  // Annotation Dock Triggers
  $("readAnnotBtn").onclick = () => ctx.toggleAnnotDock();
  $("readSearchBtn").onclick = () => search.toggle();
  $("pillSearchBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    if (S.mode !== "read") ctx.setMode("read");
    search.toggle();
  });
  $("pillViewBtn")?.addEventListener("click", () => {
    ctx.setPillPopover("view");
  });
  for (const { key, prefId } of TOPBAR_TOOL_ITEMS) {
    $(prefId)?.addEventListener("change", (e) => {
      S.topbarTools[key] = Boolean(e.target.checked);
      saveTopbarTools(S.topbarTools);
      ctx.syncTopbarTools();
    });
  }
  $("resetTopbarToolsBtn")?.addEventListener("click", () => {
    resetTopbarTools();
    ctx.syncTopbarTools();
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
    ctx.setPillPopover(null);
    ctx.setInspectorOpen(!S.inspectorOpen);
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
  $("overlayPrevBtn").onclick = () => ctx.stepActivePage(-1);
  $("overlayNextBtn").onclick = () => ctx.stepActivePage(1);
  $("overlayPillPrevBtn").onclick = () => ctx.stepActivePage(-1);
  $("overlayPillNextBtn").onclick = () => ctx.stepActivePage(1);

  if ($("pillFontDecBtn")) {
    $("pillFontDecBtn").onclick = () => {
      ctx.updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize - 1, 14, 28));
    };
  }
  if ($("pillFontIncBtn")) {
    $("pillFontIncBtn").onclick = () => {
      ctx.updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize + 1, 14, 28));
    };
  }
  if ($("rfLineDecBtn")) {
    $("rfLineDecBtn").onclick = () =>
      ctx.updateEbookPref("lineHeight", clamp(Number((getActiveReflowPrefs().lineHeight - 0.1).toFixed(1)), 1.3, 2.2));
  }
  if ($("rfLineIncBtn")) {
    $("rfLineIncBtn").onclick = () =>
      ctx.updateEbookPref("lineHeight", clamp(Number((getActiveReflowPrefs().lineHeight + 0.1).toFixed(1)), 1.3, 2.2));
  }
  document.querySelectorAll("[data-ebook-preset]").forEach((btn) => {
    btn.onclick = () => ctx.applyEbookPreset(btn.dataset.ebookPreset);
  });
  document.querySelectorAll("[data-ebook-layout]").forEach((btn) => {
    btn.onclick = () => ctx.updateEbookPref("layout", btn.dataset.ebookLayout);
  });
  document.querySelectorAll("[data-ebook-font]").forEach((btn) => {
    btn.onclick = () => ctx.updateEbookPref("font", btn.dataset.ebookFont);
  });
  document.querySelectorAll("[data-ebook-width]").forEach((btn) => {
    btn.onclick = () => ctx.updateEbookPref("width", btn.dataset.ebookWidth);
  });
  const handleCustomWidthInput = (e) => {
    const px = clamp(Math.round(Number(e.target.value) || 700), CUSTOM_WIDTH_MIN, CUSTOM_WIDTH_MAX);
    const isTextDoc = isTextReflowKind(S.doc?.kind);
    const prefs = getActiveReflowPrefs();
    prefs.width = "custom";
    prefs.customWidthPx = px;
    if (isTextDoc) saveMarkdownPrefs(prefs);
    else saveEbookPrefs(prefs);
    ctx.syncEbookPrefsUI();
    reflowReader.applyPreferences();
    ctx.syncBottomPill();
  };
  $("rfWidthRange")?.addEventListener("input", handleCustomWidthInput);
  $("rfWidthRange")?.addEventListener("change", handleCustomWidthInput);
  document.querySelectorAll("[data-ebook-align]").forEach((btn) => {
    btn.onclick = () => ctx.updateEbookPref("align", btn.dataset.ebookAlign);
  });
  document.querySelectorAll("[data-ebook-spacing]").forEach((btn) => {
    btn.onclick = () => ctx.updateEbookPref("paragraphSpacing", btn.dataset.ebookSpacing);
  });
  document.querySelectorAll("[data-ebook-tap]").forEach((btn) => {
    btn.onclick = () => ctx.updateEbookPref("tapMode", btn.dataset.ebookTap);
  });
  $("prefEbookIndent")?.addEventListener("change", (e) => ctx.updateEbookPref("firstLineIndent", Boolean(e.target.checked)));
  $("prefEbookDialogue")?.addEventListener("change", (e) => ctx.updateEbookPref("dialogueStyle", Boolean(e.target.checked)));
  $("prefEbookHyphenate")?.addEventListener("change", (e) => ctx.updateEbookPref("hyphenate", Boolean(e.target.checked)));
  $("prefEbookPreserveStyles")?.addEventListener("change", (e) => ctx.updateEbookPref("preserveStyles", Boolean(e.target.checked)));
  $("prefEbookDimImages")?.addEventListener("change", (e) => ctx.updateEbookPref("dimImagesDark", Boolean(e.target.checked)));
  $("prefEbookInvertImages")?.addEventListener("change", (e) => ctx.updateEbookPref("invertImagesDark", Boolean(e.target.checked)));
  $("prefEbookRuler")?.addEventListener("change", (e) => ctx.updateEbookPref("readingRuler", Boolean(e.target.checked)));
  $("prefMdShowProperties")?.addEventListener("change", (e) => ctx.updateEbookPref("showProperties", Boolean(e.target.checked)));
  $("prefMdFoldHeadings")?.addEventListener("change", (e) => ctx.updateEbookPref("foldHeadings", Boolean(e.target.checked)));
  $("mdPickNotesFolderBtn")?.addEventListener("click", () => ctx.handlePickNotesFolder());
  $("mdReauthNotesFolderBtn")?.addEventListener("click", () => ctx.handleReauthNotesFolder());
  $("mdClearNotesFolderBtn")?.addEventListener("click", () => ctx.handleClearNotesFolder());
  $("homeMdPickNotesFolderBtn")?.addEventListener("click", () => ctx.handlePickNotesFolder());
  $("homeMdReauthNotesFolderBtn")?.addEventListener("click", () => ctx.handleReauthNotesFolder());
  $("homeMdClearNotesFolderBtn")?.addEventListener("click", () => ctx.handleClearNotesFolder());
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
  $("homeMdFolderExampleBtn")?.addEventListener("click", () => ctx.openAppDocGuide("pasta-de-notas"));
  $("mdFolderExampleBtn")?.addEventListener("click", () => ctx.openAppDocGuide("pasta-de-notas"));
  $("homeCloudGuideBtn")?.addEventListener("click", () => ctx.openAppDocGuide("nuvem-e-drive"));
  $("cloudPopGuideBtn")?.addEventListener("click", () => ctx.openAppDocGuide("nuvem-e-drive"));

  window.addEventListener("releaf:request-notes-folder", () => {
    const status = getNotesFolderStatus();
    if (status.linked && !status.authorized) ctx.handleReauthNotesFolder();
    else ctx.handlePickNotesFolder();
  });

  window.addEventListener("releaf:md-tag-click", (e) => {
    const tag = String(e.detail?.tag || "").trim();
    if (!tag || !S.doc) return;
    ctx.setMode("read");
    search.openWithQuery(`#${tag}`);
  });

  window.addEventListener("releaf:open-wikilink", async (e) => {
    const target = String(e.detail?.target || "").trim();
    const heading = String(e.detail?.heading || "").trim();
    if (!target) return;

    const scrollToWikiAnchor = (rawHeading) => {
      if (!rawHeading || !S.doc) return;
      const cleanRaw = String(rawHeading).trim();
      const pageAnnotMatch = cleanRaw.match(/^p(\d+)(?:~(.+))?$/i);
      const onlyAnnotMatch = !pageAnnotMatch ? cleanRaw.match(/^annot~(.+)$/i) : null;

      if (pageAnnotMatch || onlyAnnotMatch) {
        const pageNo = pageAnnotMatch ? Math.max(1, Number(pageAnnotMatch[1]) || 1) : 0;
        const annotId = pageAnnotMatch ? String(pageAnnotMatch[2] || "").trim() : String(onlyAnnotMatch[1] || "").trim();
        setTimeout(async () => {
          const item = annotId ? (S.annotations || []).find((a) => String(a?.id || "") === annotId) : null;
          if (item) {
            if (S.doc?.isReflow) {
              await reflowReader.goToPage(item.page || pageNo || 1, { recordJump: true });
              reflowReader.scrollToAnnotation(item.id);
            } else {
              const normY = item.y ?? item.rects?.[0]?.y ?? item.points?.[0]?.y ?? 0;
              reader.scrollToNormalizedPoint(item.page || pageNo || 1, normY, { smooth: true });
              requestAnimationFrame(() => reader.flashAnnotation(item.page || pageNo || 1, item.id));
            }
            return;
          }
          if (pageNo > 0) {
            if (S.doc?.isReflow) reflowReader.goToPage(pageNo, { recordJump: true });
            else reader.goToPage(pageNo);
          }
        }, 160);
        return;
      }

      if (!S.doc.isReflow) return;
      const slug = cleanRaw
        .replace(/^\^/, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const anchor = cleanRaw.startsWith("^") ? `md-blk-${slug}` : slug;
      setTimeout(() => reflowReader.scrollToAnchor(anchor), 120);
    };

    // 1. Try optional local notes folder (if authorized) — notes (.md) first, then docs (.pdf/.epub/.txt)
    const folderStatus = getNotesFolderStatus();
    if (folderStatus.authorized) {
      const currentRelPath = resolveCurrentDocVaultPath(S.doc);
      const vaultRes = await resolveVaultNoteFile(target, currentRelPath, { includeDocs: true });
      if (vaultRes.ok && vaultRes.file) {
        const opened = await ctx.openPrimaryFile(vaultRes.file, { forceRead: true });
        if (opened) {
          scrollToWikiAnchor(heading || vaultRes.ref?.headingPart || "");
        }
        return;
      }
    }

    // 2. Built-in Releaf documentation guides (works offline even without a linked folder)
    const guide = ctx.resolveAppDocGuide(target);
    if (guide) {
      const opened = await ctx.openAppDocGuide(guide.slug);
      if (opened) scrollToWikiAnchor(heading);
      return;
    }

    // 3. Fallback to documents already on the Shelf (MD first, then PDF / EPUB / TXT)
    const wanted = normalizeNoteLookupKey(target);
    const items = Array.isArray(S.libraryItems) ? S.libraryItems : [];
    const matchesTarget = (it) =>
      normalizeNoteLookupKey(it.title) === wanted ||
      normalizeNoteLookupKey(fileStem(it.name || "")) === wanted ||
      normalizeNoteLookupKey(it.name || "") === wanted;
    const found =
      items.find((it) => (it.kind || "") === "md" && matchesTarget(it)) ||
      items.find((it) => matchesTarget(it));
    if (found) {
      await library.openLibraryEntry(found.key);
      scrollToWikiAnchor(heading);
      return;
    }

    // 4. Friendly fallback popup offering to open the file locally
    if (folderStatus.linked && !folderStatus.authorized) {
      toast(`Não encontramos “${target}” na estante.`, 4600, {
        actionLabel: "Autorizar pasta",
        onAction: () => ctx.handleReauthNotesFolder(),
      });
      return;
    }
    const openLocally = await ctx.confirmStorageAction({
      title: "Abrir arquivo localmente:",
      fileName: target,
      body: `Não encontramos “${target}” na pasta vinculada nem na estante. Deseja selecionar este arquivo no aparelho para abri-lo agora?`,
      confirmLabel: "Escolher arquivo…",
      cancelLabel: "Agora não",
    });
    if (openLocally) {
      ctx.openFilePicker("default");
    }
  });

  $("selContinueScrollBtn")?.addEventListener("click", () => {
    annotations.hideSelectionPopover();
    ctx.updateEbookPref("layout", "scroll");
    toast("Modo Rolagem ativado para facilitar a seleção.", 2400);
  });

  $("pillTtsBtn")?.addEventListener("click", () => {
    ctx.setPillPopover(null);
    ttsReader.open();
  });
  ttsReader.init();

  $("pillBookInfoBtn")?.addEventListener("click", () => ctx.openBookInfoModal());
  $("bookInfoCloseBtn")?.addEventListener("click", () => ctx.closeBookInfoModal());
  $("bookInfoModal")?.addEventListener("click", (e) => {
    if (e.target === $("bookInfoModal")) ctx.closeBookInfoModal();
  });

  window.addEventListener("releaf:open-lightbox", (e) => ctx.openImageLightbox(e.detail || {}));
  $("lightboxCloseBtn")?.addEventListener("click", () => ctx.closeImageLightbox());
  $("lightboxInvertBtn")?.addEventListener("click", () => {
    lightboxState.inverted = !lightboxState.inverted;
    ctx.updateLightboxTransform();
  });
  $("lightboxZoomInBtn")?.addEventListener("click", () => {
    lightboxState.zoom = clamp(lightboxState.zoom + 0.5, 1, 4);
    ctx.updateLightboxTransform();
  });
  $("lightboxZoomOutBtn")?.addEventListener("click", () => {
    lightboxState.zoom = clamp(lightboxState.zoom - 0.5, 1, 4);
    if (lightboxState.zoom <= 1) {
      lightboxState.tx = 0;
      lightboxState.ty = 0;
    }
    ctx.updateLightboxTransform();
  });
  $("lightboxResetBtn")?.addEventListener("click", () => {
    lightboxState.zoom = 1;
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    ctx.updateLightboxTransform();
  });
  const lbStage = $("lightboxStage");
  if (lbStage) {
    lbStage.addEventListener("click", (e) => {
      if (e.target === lbStage) ctx.closeImageLightbox();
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
      ctx.updateLightboxTransform();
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
        ctx.updateLightboxTransform();
      },
      { passive: false },
    );
    lbStage.addEventListener("pointerdown", (e) => {
      if (e.target.id !== "lightboxImg" || lightboxState.zoom <= 1) return;
      lightboxState.dragging = true;
      lightboxState.startX = e.clientX - lightboxState.tx;
      lightboxState.startY = e.clientY - lightboxState.ty;
      e.target.setPointerCapture?.(e.pointerId);
      ctx.updateLightboxTransform();
    });
    lbStage.addEventListener("pointermove", (e) => {
      if (!lightboxState.dragging) return;
      lightboxState.tx = e.clientX - lightboxState.startX;
      lightboxState.ty = e.clientY - lightboxState.startY;
      ctx.updateLightboxTransform();
    });
    const endLbDrag = () => {
      if (!lightboxState.dragging) return;
      lightboxState.dragging = false;
      ctx.updateLightboxTransform();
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
        ctx.updateLightboxTransform();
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
  $("rfRotateLeftBtn")?.addEventListener("click", () => ctx.setEbookRotation((S.ebookRotation + 270) % 360));
  $("rfRotateRightBtn")?.addEventListener("click", () => ctx.setEbookRotation((S.ebookRotation + 90) % 360));
  $("rfRotateResetBtn")?.addEventListener("click", () => ctx.setEbookRotation(0));
  $("pdfRotateLeftBtn")?.addEventListener("click", () => ctx.setPdfRotation((S.pdfRotation + 270) % 360));
  $("pdfRotateRightBtn")?.addEventListener("click", () => ctx.setPdfRotation((S.pdfRotation + 90) % 360));
  $("pdfRotateResetBtn")?.addEventListener("click", () => ctx.setPdfRotation(0));

  $("readPageInput").onchange = (e) => {
    const val = parseInt(e.target.value, 10);
    if (!Number.isNaN(val)) reader.goToPage(val);
  };
  $("pillZoomOut")?.addEventListener("click", () => {
    reader.adjustZoom(-0.2);
    ctx.setReadFitUI("custom");
  });
  $("pillZoomIn")?.addEventListener("click", () => {
    reader.adjustZoom(0.2);
    ctx.setReadFitUI("custom");
  });
  $("pillZoomLabel")?.addEventListener("click", () => ctx.setReadFit("width"));
  $("pillFitToggleBtn")?.addEventListener("click", () => {
    const next = reader.cycleFit();
    ctx.setReadFitUI(next);
  });

  document.querySelectorAll("[data-read-layout]").forEach((btn) => {
    btn.onclick = () => ctx.setReadLayout(btn.dataset.readLayout);
  });
  document.querySelectorAll("[data-read-fit]").forEach((btn) => {
    btn.onclick = () => ctx.setReadFit(btn.dataset.readFit);
  });

  $("viewGridBtn").onclick = () => organizer.setView("grid");
  $("viewStripBtn").onclick = () => organizer.setView("strip");
  $("manualMethodBtn").onclick = () => ctx.setMode("ranges");
  $("chapterMethodBtn").onclick = () => {
    if (S.doc?.outline?.length) ctx.setMode("chapters");
    else toast("Este PDF não possui marcadores.");
  };

  $("joinAddMore").onclick = () => ctx.openFilePicker("join");

  $("extractFileName").oninput = () => {
    S.outputNameTouched = true;
  };
  $("runExtract").onclick = () => ctx.executeJob();
  $("runSplit").onclick = () => ctx.executeJob();
  $("runJoin").onclick = () => ctx.executeJob();
  $("pillRunBtn").onclick = () => ctx.executeJob();
  $("pillOptionsBtn").onclick = () => ctx.setInspectorOpen(!S.inspectorOpen);

  $("returnToEditor").onclick = () => {
    S.showingResults = false;
    ctx.clearResultsState();
    ctx.setMode(S.mode);
  };
  $("resultNewTask").onclick = () => {
    ctx.clearResultsState();
    S.join = [];
    joiner.paint();
    ctx.showHome();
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
      if (S.mode !== "read") ctx.setMode("read");
      search.open();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p" && S.doc && !S.showingHome) {
      e.preventDefault();
      ctx.printCurrentDocument();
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
      if (S.doc.isReflow) ctx.setEbookRotation((S.ebookRotation + delta) % 360);
      else ctx.setPdfRotation((S.pdfRotation + delta) % 360);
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
          ctx.updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize + 1, 14, 28));
        } else {
          reader.adjustZoom(0.15);
          ctx.setReadFitUI("custom");
        }
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        if (S.doc.isReflow) {
          ctx.updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize - 1, 14, 28));
        } else {
          reader.adjustZoom(-0.15);
          ctx.setReadFitUI("custom");
        }
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        if (S.doc.isReflow) {
          ctx.updateEbookPref("fontSize", isTextReflowKind(S.doc.kind) ? DEFAULT_MARKDOWN_PREFS.fontSize : 18);
        } else {
          ctx.setReadFit("width");
        }
        return;
      }
    }

    if (e.key === "Escape") {
      if ($("imageLightboxModal") && !$("imageLightboxModal").hidden) {
        ctx.closeImageLightbox();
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
        ctx.closeNewNoteModal();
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
      if (textEditor.closeOpenPopovers?.()) {
        return;
      }
      if ($("bookInfoModal") && !$("bookInfoModal").hidden) {
        ctx.closeBookInfoModal();
        return;
      }
      if ($("exportHubModal") && !$("exportHubModal").hidden) {
        ctx.closeExportHubModal();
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
        ctx.decideLargeFile(false);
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
        ctx.closeExtractTextModal();
        return;
      }
      if ($("backupImportModal") && !$("backupImportModal").hidden) {
        $("backupImportModal").hidden = true;
        return;
      }
      if ($("homeOpenPopover") && !$("homeOpenPopover").hidden) {
        ctx.setHomeOpenMenuOpen(false);
        return;
      }
      if ($("homeCloudPopover") && !$("homeCloudPopover").hidden) {
        ctx.setHomeCloudOpen(false);
        return;
      }
      if ($("homeAppearancePopover") && !$("homeAppearancePopover").hidden) {
        ctx.setHomeAppearanceOpen(false);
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
        ctx.setModeMenuOpen(false);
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
        ctx.setPillPopover(null);
        return;
      }
      if (S.inspectorOpen && !isDesktopWide()) {
        ctx.setInspectorOpen(false);
        return;
      }
      if (S.sidebarOpen && !isDesktopWide()) {
        ctx.setSidebarOpen(false);
        return;
      }
      if (ctx.isFullscreenMode()) {
        ctx.toggleFullscreenMode(false);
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
      ctx.setMode("read");
    } else if (key === "2" && S.doc && !isReflow) {
      e.preventDefault();
      ctx.setMode("extract");
    } else if (key === "3" && S.doc && !isReflow) {
      e.preventDefault();
      ctx.setMode("ranges");
    } else if (key === "4") {
      e.preventDefault();
      ctx.setMode("join");
    } else if (key === "a" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      ctx.toggleAnnotDock();
    } else if (key === "f" && !e.metaKey && !e.ctrlKey && !e.altKey && S.doc) {
      e.preventDefault();
      ctx.toggleFullscreenMode();
    } else if (key === "b" && !e.metaKey && !e.ctrlKey && S.doc) {
      e.preventDefault();
      bookmarks.toggleCurrent();
    } else if (key === "m" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ctx.ensureReadAnnotTool("pan");
    } else if (key === "h" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ctx.ensureReadAnnotTool("highlight");
    } else if (key === "n" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ctx.ensureReadAnnotTool("note");
    } else if (key === "p" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ctx.ensureReadAnnotTool("ink");
    } else if (key === "s" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow) {
      e.preventDefault();
      ctx.ensureReadAnnotTool("shape");
    } else if (key === "e" && !e.metaKey && !e.ctrlKey && !e.altKey && S.doc) {
      if (isEditableDoc(S.doc)) {
        e.preventDefault();
        textEditor.enterEdit();
      } else if (!isReflow) {
        e.preventDefault();
        ctx.ensureReadAnnotTool("eraser");
      }
    } else if (key === "v" && !e.metaKey && !e.ctrlKey && S.doc && !isReflow && S.annotBarOpen) {
      e.preventDefault();
      ctx.ensureReadAnnotTool("select");
    } else if (e.key === "[") {
      e.preventDefault();
      ctx.setSidebarOpen(!S.sidebarOpen);
    } else if (e.key === "]") {
      e.preventDefault();
      ctx.setInspectorOpen(!S.inspectorOpen);
    } else if (S.mode === "read" && S.doc) {
      const pagedReflow = isReflow && isEbookPaged();
      if (e.key === "ArrowLeft" && (!isReflow || pagedReflow)) {
        e.preventDefault();
        ctx.stepActivePage(-1);
      } else if (e.key === "ArrowRight" && (!isReflow || pagedReflow)) {
        e.preventDefault();
        ctx.stepActivePage(1);
      } else if (e.code === "Space" && pagedReflow && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        ctx.stepActivePage(e.shiftKey ? -1 : 1);
      } else if (
        (e.key === "PageUp" || e.key === "PageDown") &&
        (pagedReflow || (!isReflow && reader.effectiveLayout() !== "continuous"))
      ) {
        e.preventDefault();
        ctx.stepActivePage(e.key === "PageDown" ? 1 : -1);
      }
    }
  });

  window.addEventListener("popstate", (e) => {
    if (ctx.consumeSilentHistorySync()) {
      if (!S.showingHome) {
        ctx.enterAppHistoryEntry();
      }
      return;
    }

    if (!S.showingHome) {
      if (textEditor.isDirty()) {
        ctx.enterAppHistoryEntry();
        textEditor.guardNavigation().then((ok) => {
          if (ok) {
            ctx.showHome({ fromHistory: false, bypassEditorGuard: true });
          }
        });
        return;
      }
      library.closeRemoveModal();
      if ($("largeWarning") && !$("largeWarning").hidden) {
        ctx.decideLargeFile(false);
      }
      palette.close();
      search.close();
      annotations.closeNotePopover();
      annotations.hideSelectionPopover();
      selectionLookup.close();
      readContextMenu.close();
      annotations.setDockOpen(false);
      reflowReader.closeFootnotePopover();
      ctx.setModeMenuOpen(false);
      ctx.setPillPopover(null);
      ctx.setSidebarOpen(false);
      ctx.setInspectorOpen(false);
      ctx.showHome({ fromHistory: true });
      ctx.showBackExitHint();
      return;
    }

    if (e.state?.releafView === "app") {
      if (S.doc || S.join.length > 0) {
        ctx.showWorkspace({ fromHistory: true });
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
    ctx.applyPanelWidths();
    if (isDesktopWide()) {
      $("sidebarBackdrop").hidden = true;
      $("inspectorBackdrop").hidden = true;
    }
    if (isMobileViewport() && S.annotTool === "pan") {
      annotations.setTool("select");
    }
    if (S.showingHome) {
      ctx.syncHomeCards();
    }
    ctx.syncBottomPill();
  });
}


