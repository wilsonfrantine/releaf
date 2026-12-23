/** Lightweight Markdown/TXT editor controller backed by lazy-loaded CodeMirror 6 and markdown-engine.js preview. */

import { EbookDocumentAdapter } from "./adapters/ebook-adapter.js";
import { MarkdownDocumentAdapter } from "./adapters/markdown-adapter.js";
import {
  applyMarkdownFormat,
  extractEditorStats,
  isEditableDoc,
  reanchorAnnotationsAfterEdit,
} from "./editor-reanchor.js";
import { renderMarkdownDocument } from "./markdown-engine.js";
import { createMarkdownLivePreview } from "./markdown-live-preview.js";
import {
  getNotesFolderStatus,
  resolveCurrentDocVaultPath,
  resolveVaultImageUrl,
} from "./markdown-vault.js";
import { attachFileSource, ensureHandlePermission, getFileSource } from "./sources.js";
import {
  S,
  getActiveReflowPrefs,
  resolvePaperForDoc,
  resolveReflowMaxWidth,
  saveEditorPrefs,
} from "./state.js";
import {
  docKey,
  idbDeleteDraft,
  idbLoadDraft,
  idbLoadFileHandle,
  idbMigrateDocumentKey,
  idbSaveDraft,
} from "./storage.js";
import { $, debounce, reportFriendlyError, toast } from "./utils.js";
import { ensureCodeMirror, ensureKaTeX, ensureMermaid } from "./vendor-loader.js";

const SPLIT_MIN_WIDTH = 900;
const DRAFT_DEBOUNCE_MS = 1800;
const PREVIEW_DEBOUNCE_MS = 180;
const SCROLL_LOCK_MS = 90;

const EDITOR_FONT_STACKS = {
  serif: "'Literata', Georgia, Cambria, 'Times New Roman', serif",
  sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  dyslexic: "'Atkinson Hyperlegible', 'Inter', sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
};

function formatShortTime(ts) {
  const n = Number(ts);
  if (!n || !Number.isFinite(n)) return "";
  try {
    const d = new Date(n);
    const sameDay = d.toDateString() === new Date().toDateString();
    if (sameDay) {
      return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    }
    return d.toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function isSplitCapableViewport() {
  return Boolean(window.matchMedia?.(`(min-width: ${SPLIT_MIN_WIDTH}px)`)?.matches);
}

function getMermaidThemeConfig(paper) {
  if (paper === "dark" || paper === "night") {
    return {
      theme: "dark",
      themeVariables: {
        background: "transparent",
        primaryColor: paper === "night" ? "#1e2228" : "#252932",
        primaryTextColor: "#e6e8ec",
        primaryBorderColor: "#485263",
        lineColor: "#9aa5b5",
      },
    };
  }
  if (paper === "sepia") {
    return {
      theme: "base",
      themeVariables: {
        background: "transparent",
        primaryColor: "#ede4cc",
        primaryTextColor: "#2b2a24",
        primaryBorderColor: "#bcae87",
        lineColor: "#6d634a",
      },
    };
  }
  return {
    theme: "base",
    themeVariables: {
      background: "transparent",
      primaryColor: "#eef2f6",
      primaryTextColor: "#1f242c",
      primaryBorderColor: "#b7c2d0",
      lineColor: "#5b6675",
    },
  };
}

function buildReleafHighlightStyle(cm) {
  const t = cm.tags;
  return cm.HighlightStyle.define([
    { tag: [t.heading, t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], color: "var(--ed-syn-heading)", fontWeight: "700" },
    { tag: t.strong, color: "var(--ed-syn-strong)", fontWeight: "700" },
    { tag: t.emphasis, color: "var(--ed-syn-emphasis)", fontStyle: "italic" },
    { tag: [t.link, t.url], color: "var(--ed-syn-link)", textDecoration: "underline" },
    { tag: [t.monospace, t.processingInstruction], color: "var(--ed-syn-code)" },
    { tag: t.quote, color: "var(--ed-syn-quote)", fontStyle: "italic" },
    { tag: [t.meta, t.comment], color: "var(--ed-syn-meta)" },
    { tag: [t.list, t.contentSeparator], color: "var(--ed-syn-list)" },
    { tag: t.strikethrough, textDecoration: "line-through", color: "var(--ed-syn-meta)" },
  ]);
}

export class TextEditorController {
  constructor({ onDocumentSaved, onModeChange } = {}) {
    this.onDocumentSaved = onDocumentSaved;
    this.onModeChange = onModeChange;

    this.cm = null;
    this.view = null;
    this.lineNumbersComp = null;
    this.wordWrapComp = null;
    this.parserComp = null;
    this.syntaxComp = null;
    this.livePreviewComp = null;
    this.highlightStyle = null;

    this.activeDoc = null;
    this.baseText = "";
    this.currentText = "";
    this.dirty = false;
    this.saving = false;
    this.mobilePreview = false;
    this.pendingDraft = null;
    this.splitPct = 50;
    this.hasFileHandle = false;
    this._previewToken = 0;
    this._scrollLockUntil = 0;
    this._suppressDocChange = false;
    this._mermaidSeq = 0;

    this._modalResolver = null;
    this._conflictResolver = null;

    this._debouncedSaveDraft = debounce(() => this.#persistDraftNow(), DRAFT_DEBOUNCE_MS);
    this._debouncedRenderPreview = debounce(() => this.#renderPreview(), PREVIEW_DEBOUNCE_MS);

    this.bound = false;
    this.#bindEvents();
  }

  #bindEvents() {
    if (this.bound) return;
    this.bound = true;

    // Topbar segmented controls
    $("edModeLiveBtn")?.addEventListener("click", () => {
      if (!isEditableDoc(this.activeDoc) || this.activeDoc.kind !== "md") return;
      S.editorPrefs.preferredMdMode = "live";
      saveEditorPrefs(S.editorPrefs);
      this.mobilePreview = false;
      this.#setMode("live");
    });

    $("edModeCodeBtn")?.addEventListener("click", () => {
      if (!isEditableDoc(this.activeDoc)) return;
      if (this.activeDoc.kind === "md") {
        S.editorPrefs.preferredMdMode = "code";
        saveEditorPrefs(S.editorPrefs);
      }
      this.mobilePreview = false;
      this.#setMode("code");
    });

    $("edModeSplitBtn")?.addEventListener("click", () => {
      if (!isEditableDoc(this.activeDoc) || this.activeDoc.kind !== "md") return;
      S.editorPrefs.preferredMdMode = "split";
      saveEditorPrefs(S.editorPrefs);
      this.mobilePreview = false;
      this.#setMode(isSplitCapableViewport() ? "split" : "code");
    });

    $("edModeReadBtn")?.addEventListener("click", () => {
      this.exitToRead();
    });

    $("edMobilePreviewToggleBtn")?.addEventListener("click", () => {
      if (this.activeDoc?.kind !== "md") return;
      this.mobilePreview = !this.mobilePreview;
      this.#syncLayoutClasses();
      if (this.mobilePreview) {
        this.#renderPreview();
      } else {
        this.view?.focus();
      }
    });

    // Save button + save dropdown menu
    $("editorSaveBtn")?.addEventListener("click", () => this.save());
    $("editorSaveMenuBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = $("editorSaveMenu");
      if (!menu) return;
      const open = menu.hidden;
      this.#closePopovers();
      menu.hidden = !open;
      $("editorSaveMenuBtn")?.setAttribute("aria-expanded", String(open));
    });
    $("editorSaveDiskBtn")?.addEventListener("click", () => {
      this.#closePopovers();
      this.save({ writeToDisk: true });
    });
    $("editorDownloadBtn")?.addEventListener("click", () => {
      this.#closePopovers();
      this.downloadCopy();
    });

    // Options popover
    $("editorOptionsBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = $("editorOptionsPopover");
      if (!pop) return;
      const open = pop.hidden;
      this.#closePopovers();
      pop.hidden = !open;
      $("editorOptionsBtn")?.setAttribute("aria-expanded", String(open));
    });

    // Close popovers when clicking outside
    document.addEventListener("click", (e) => {
      if (!e.target?.closest?.("#editorOptionsPopover, #editorOptionsBtn, #editorSaveMenu, #editorSaveMenuBtn")) {
        this.#closePopovers();
      }
    });

    // Bidirectional option switches (popover + Preferências)
    const optionBindings = [
      ["lineNumbers", "edOptLineNumbers", "prefEdLineNumbers"],
      ["wordWrap", "edOptWordWrap", "prefEdWordWrap"],
      ["syntaxHighlight", "edOptSyntax", "prefEdSyntax"],
      ["showToolbar", "edOptToolbar", "prefEdToolbar"],
      ["syncScroll", "edOptSyncScroll", "prefEdSyncScroll"],
    ];
    for (const [prefKey, popId, panelId] of optionBindings) {
      for (const id of [popId, panelId]) {
        $(id)?.addEventListener("change", (e) => {
          this.setOption(prefKey, Boolean(e.target.checked));
        });
      }
    }

    // Format bar actions
    document.querySelectorAll("[data-ed-fmt]").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => {
        // Keep focus inside CodeMirror while clicking toolbar buttons.
        e.preventDefault();
      });
      btn.addEventListener("click", () => {
        this.applyFormat(btn.dataset.edFmt);
      });
    });

    $("edFindBtn")?.addEventListener("click", () => {
      if (this.view && this.cm?.openSearchPanel) {
        this.cm.openSearchPanel(this.view);
      }
    });
    $("edUndoBtn")?.addEventListener("click", () => {
      if (this.view && this.cm?.undo) {
        this.cm.undo(this.view);
        this.view.focus();
      }
    });
    $("edRedoBtn")?.addEventListener("click", () => {
      if (this.view && this.cm?.redo) {
        this.cm.redo(this.view);
        this.view.focus();
      }
    });

    // Draft recovery banner
    $("editorDraftRestoreBtn")?.addEventListener("click", () => this.restoreDraft());
    $("editorDraftDiscardBtn")?.addEventListener("click", () => this.discardDraft());

    // Read-mode unsaved banner
    $("editorUnsavedReadSaveBtn")?.addEventListener("click", () => this.save());
    $("editorUnsavedReadBackBtn")?.addEventListener("click", () => this.enterEdit());

    // Resizable split divider
    this.#bindSplitDivider();

    // Sync scroll from preview -> editor
    $("editorPreviewPane")?.addEventListener(
      "scroll",
      () => {
        if (!S.editorPrefs.syncScroll || S.editorMode !== "split" || !this.view) return;
        if (Date.now() < this._scrollLockUntil) return;
        const preview = $("editorPreviewPane");
        const scroller = this.view.scrollDOM;
        if (!preview || !scroller) return;
        const maxP = preview.scrollHeight - preview.clientHeight;
        const maxE = scroller.scrollHeight - scroller.clientHeight;
        if (maxP <= 0 || maxE <= 0) return;
        this._scrollLockUntil = Date.now() + SCROLL_LOCK_MS;
        scroller.scrollTop = (preview.scrollTop / maxP) * maxE;
      },
      { passive: true }
    );

    // Responsive split collapse on resize
    window.addEventListener("resize", () => {
      if (!this.isEditing()) return;
      if (!isSplitCapableViewport() && S.editorMode === "split") {
        S.editorMode = "code";
        this.#syncLayoutClasses();
      } else if (
        isSplitCapableViewport() &&
        this.activeDoc?.kind === "md" &&
        S.editorPrefs.preferredMdMode === "split" &&
        S.editorMode === "code" &&
        !this.mobilePreview
      ) {
        this.#syncLayoutClasses();
      }
    });

    // Unsaved changes browser warning
    window.addEventListener("beforeunload", (e) => {
      if (this.dirty && this.activeDoc) {
        e.preventDefault();
        e.returnValue = "";
      }
    });

    // Unsaved modal buttons
    $("edUnsavedSaveBtn")?.addEventListener("click", () => this.#resolveUnsavedModal("save"));
    $("edUnsavedDiscardBtn")?.addEventListener("click", () => this.#resolveUnsavedModal("discard"));
    $("edUnsavedCancelBtn")?.addEventListener("click", () => this.#resolveUnsavedModal("cancel"));
    $("editorUnsavedModal")?.addEventListener("click", (e) => {
      if (e.target === $("editorUnsavedModal")) this.#resolveUnsavedModal("cancel");
    });

    // Disk conflict modal buttons
    $("edConflictOverwriteBtn")?.addEventListener("click", () => this.#resolveConflictModal("overwrite"));
    $("edConflictDownloadBtn")?.addEventListener("click", () => this.#resolveConflictModal("download"));
    $("edConflictCancelBtn")?.addEventListener("click", () => this.#resolveConflictModal("cancel"));
    $("editorConflictModal")?.addEventListener("click", (e) => {
      if (e.target === $("editorConflictModal")) this.#resolveConflictModal("cancel");
    });

    // Preview link clicks (external links open safely in new tab)
    $("editorPreviewContent")?.addEventListener("click", (e) => {
      const a = e.target.closest("a[href]");
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      } else if (href.startsWith("#")) {
        e.preventDefault();
        const target = $("editorPreviewContent")?.querySelector(
          `[id="${CSS.escape(href.slice(1))}"]`
        );
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });

    this.syncOptionsUI();
  }

  #bindSplitDivider() {
    const divider = $("editorSplitDivider");
    const workspace = $("editorWorkspace");
    if (!divider || !workspace) return;
    let dragging = false;

    const onMove = (e) => {
      if (!dragging) return;
      const rect = workspace.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = Math.min(75, Math.max(25, ((e.clientX - rect.left) / rect.width) * 100));
      this.splitPct = pct;
      workspace.style.setProperty("--editor-split-pct", `${pct.toFixed(1)}%`);
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove("is-resizing-editor");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    divider.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      dragging = true;
      document.body.classList.add("is-resizing-editor");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      e.preventDefault();
    });
  }

  #closePopovers() {
    const optPop = $("editorOptionsPopover");
    if (optPop && !optPop.hidden) {
      optPop.hidden = true;
      $("editorOptionsBtn")?.setAttribute("aria-expanded", "false");
    }
    const saveMenu = $("editorSaveMenu");
    if (saveMenu && !saveMenu.hidden) {
      saveMenu.hidden = true;
      $("editorSaveMenuBtn")?.setAttribute("aria-expanded", "false");
    }
  }

  isEditing() {
    return S.editorMode === "live" || S.editorMode === "code" || S.editorMode === "split";
  }

  isDirty() {
    return Boolean(this.dirty && this.activeDoc);
  }

  async openForDoc(doc) {
    this.teardown({ clearUi: true });
    if (!isEditableDoc(doc)) return;

    this.activeDoc = doc;
    this.baseText = typeof doc.rawText === "string" ? doc.rawText : await doc.file?.text?.().catch(() => "") || "";
    this.currentText = this.baseText;
    this.dirty = false;
    this.mobilePreview = false;
    S.editorMode = "read";

    // Detect if document has a FileSystemFileHandle for direct disk write option.
    const key = docKey(doc);
    this.hasFileHandle = Boolean(getFileSource(doc.file)?.handle);
    if (!this.hasFileHandle && key) {
      const rec = await idbLoadFileHandle(key).catch(() => null);
      this.hasFileHandle = Boolean(rec?.handle);
    }
    this.#syncSaveMenuUI();
    this.syncAppearance();
    this.syncOptionsUI();

    // Check for an unsaved draft from a previous session.
    if (key) {
      const draft = await idbLoadDraft(key).catch(() => null);
      if (draft && typeof draft.text === "string" && draft.text !== this.baseText) {
        this.pendingDraft = draft;
        this.#showDraftBanner(draft);
      }
    }
  }

  teardown({ clearUi = true } = {}) {
    this._debouncedSaveDraft.cancel?.();
    this._debouncedRenderPreview.cancel?.();
    this.#closePopovers();
    if (this.view) {
      this.view.destroy();
      this.view = null;
    }
    this.activeDoc = null;
    this.baseText = "";
    this.currentText = "";
    this.dirty = false;
    this.pendingDraft = null;
    this.mobilePreview = false;
    this.hasFileHandle = false;
    S.editorMode = "read";

    if (clearUi) {
      const edView = $("editorView");
      if (edView) edView.hidden = true;
      const toolbar = $("editorToolbar");
      if (toolbar) toolbar.hidden = true;
      const modeBadge = $("editorModeBadge");
      if (modeBadge) modeBadge.hidden = true;
      const draftBanner = $("editorDraftBanner");
      if (draftBanner) draftBanner.hidden = true;
      const unsavedBanner = $("editorUnsavedReadBanner");
      if (unsavedBanner) unsavedBanner.hidden = true;
      document.body.classList.remove("is-editing-text");
      this.#syncDirtyUI();
    }
  }

  #showDraftBanner(draft) {
    const banner = $("editorDraftBanner");
    const msg = $("editorDraftMsg");
    if (!banner || !msg) return;
    const when = formatShortTime(draft.savedAt);
    msg.textContent = when
      ? `Há um rascunho não salvo de ${when}.`
      : "Há um rascunho não salvo deste arquivo.";
    banner.hidden = false;
  }

  async restoreDraft() {
    if (!this.pendingDraft || !this.activeDoc) return;
    const draftText = this.pendingDraft.text;
    this.pendingDraft = null;
    const banner = $("editorDraftBanner");
    if (banner) banner.hidden = true;

    this.currentText = draftText;
    this.dirty = draftText !== this.baseText;
    this.#syncDirtyUI();
    await this.enterEdit();
    if (this.view && this.view.state.doc.toString() !== draftText) {
      this._suppressDocChange = true;
      this.view.dispatch({
        changes: { from: 0, to: this.view.state.doc.length, insert: draftText },
      });
      this._suppressDocChange = false;
    }
    this.#updateStatusBar();
    this.#renderPreview();
    toast("Rascunho restaurado.", 2400);
  }

  async discardDraft() {
    const key = docKey(this.activeDoc);
    this.pendingDraft = null;
    const banner = $("editorDraftBanner");
    if (banner) banner.hidden = true;
    if (key) await idbDeleteDraft(key).catch(() => {});
    toast("Rascunho descartado.", 2000);
  }

  async enterEdit(targetMode = null) {
    if (!isEditableDoc(this.activeDoc)) return false;
    const isMd = this.activeDoc.kind === "md";
    const preferred = S.editorPrefs.preferredMdMode || "live";
    let resolvedMode = "code";
    if (isMd) {
      const requested = targetMode || preferred;
      if (requested === "split") {
        resolvedMode = isSplitCapableViewport() ? "split" : "live";
      } else if (requested === "code") {
        resolvedMode = "code";
      } else {
        resolvedMode = "live";
      }
    }

    try {
      if (!this.cm) {
        toast("Carregando editor…", 1800);
        this.cm = await ensureCodeMirror();
        this.lineNumbersComp = new this.cm.Compartment();
        this.wordWrapComp = new this.cm.Compartment();
        this.parserComp = new this.cm.Compartment();
        this.syntaxComp = new this.cm.Compartment();
        this.livePreviewComp = new this.cm.Compartment();
        this.highlightStyle = buildReleafHighlightStyle(this.cm);
      }
    } catch (err) {
      reportFriendlyError(err, "Não foi possível abrir o editor agora.");
      return false;
    }

    if (!this.view) {
      this.#mountCodeMirror();
    }

    this.mobilePreview = false;
    this.#setMode(resolvedMode);
    this.#updateStatusBar();
    this.syncAppearance();
    this.syncOptionsUI();
    this.#syncSaveMenuUI();
    this.#syncDirtyUI();
    if (resolvedMode === "split") {
      this.#renderPreview();
    }
    requestAnimationFrame(() => this.view?.focus());
    return true;
  }

  exitToRead() {
    if (!this.activeDoc) return;
    this.#closePopovers();
    S.editorMode = "read";
    this.mobilePreview = false;
    this.#syncLayoutClasses();
    const unsavedBanner = $("editorUnsavedReadBanner");
    if (unsavedBanner) unsavedBanner.hidden = !this.dirty;
    this.onModeChange?.("read");
  }

  toggleEditMode() {
    if (!isEditableDoc(this.activeDoc)) return;
    if (this.isEditing()) this.exitToRead();
    else this.enterEdit();
  }

  #setMode(mode) {
    S.editorMode = mode;
    if (this.view && this.cm && this.livePreviewComp) {
      this.view.dispatch({
        effects: this.livePreviewComp.reconfigure(this.#buildLivePreviewExt()),
      });
    }
    this.#syncLayoutClasses();
    if (mode === "split") {
      this.#renderPreview();
    }
    this.onModeChange?.(mode);
  }

  #syncLayoutClasses() {
    const editing = this.isEditing();
    const isMd = this.activeDoc?.kind === "md";
    const liveActive = editing && isMd && S.editorMode === "live";
    const splitActive = editing && isMd && S.editorMode === "split" && isSplitCapableViewport();
    const mobilePrev = editing && isMd && !isSplitCapableViewport() && S.editorMode === "code" && this.mobilePreview;

    document.body.classList.toggle("is-editing-text", editing);
    const edView = $("editorView");
    const rfView = $("reflowView");
    const toolbar = $("editorToolbar");
    const readEditBtn = $("readEditBtn");
    const unsavedBanner = $("editorUnsavedReadBanner");

    if (edView) {
      edView.hidden = !editing;
      edView.dataset.editorMode = S.editorMode;
      edView.classList.toggle("is-live-preview", liveActive);
      edView.classList.toggle("is-split", splitActive);
      edView.classList.toggle("is-mobile-preview", mobilePrev);
    }
    if (rfView && isEditableDoc(this.activeDoc)) {
      rfView.hidden = editing;
    }
    if (toolbar) toolbar.hidden = !editing;
    const modeBadge = $("editorModeBadge");
    if (modeBadge) modeBadge.hidden = !editing;
    const modeGroup = $("editorModeGroup");
    if (modeGroup) modeGroup.hidden = !isMd;
    if (readEditBtn) readEditBtn.hidden = editing || !isEditableDoc(this.activeDoc);
    if (unsavedBanner) unsavedBanner.hidden = editing || !this.dirty;

    // Mode segmented buttons
    const liveBtn = $("edModeLiveBtn");
    const codeBtn = $("edModeCodeBtn");
    const splitBtn = $("edModeSplitBtn");
    const mobileBtn = $("edMobilePreviewToggleBtn");

    if (liveBtn) {
      liveBtn.hidden = !isMd;
      liveBtn.classList.toggle("is-active", liveActive);
      liveBtn.setAttribute("aria-pressed", String(liveActive));
    }
    if (codeBtn) {
      codeBtn.textContent = "Código";
      const active = S.editorMode === "code" && !mobilePrev;
      codeBtn.classList.toggle("is-active", active);
      codeBtn.setAttribute("aria-pressed", String(active));
    }
    if (splitBtn) {
      splitBtn.hidden = !isMd || !isSplitCapableViewport();
      const active = splitActive;
      splitBtn.classList.toggle("is-active", active);
      splitBtn.setAttribute("aria-pressed", String(active));
    }
    if (mobileBtn) {
      mobileBtn.hidden = !isMd || isSplitCapableViewport() || liveActive;
      mobileBtn.textContent = mobilePrev ? "Código" : "Preview";
      mobileBtn.classList.toggle("is-active", mobilePrev);
      mobileBtn.setAttribute("aria-pressed", String(mobilePrev));
    }

    // Format bar visibility
    const fmtBar = $("editorFormatBar");
    if (fmtBar) {
      fmtBar.hidden = !editing || !S.editorPrefs.showToolbar;
      fmtBar.querySelectorAll("[data-ed-fmt]").forEach((btn) => {
        btn.hidden = !isMd;
      });
    }
  }

  #buildLineNumbersExt() {
    return S.editorPrefs.lineNumbers
      ? [this.cm.lineNumbers(), this.cm.highlightActiveLineGutter()]
      : [];
  }

  #buildWordWrapExt() {
    return S.editorPrefs.wordWrap ? this.cm.EditorView.lineWrapping : [];
  }

  #buildParserExt() {
    if (this.activeDoc?.kind !== "md") return [];
    return [this.cm.markdown({ base: this.cm.markdownLanguage })];
  }

  #buildSyntaxExt() {
    if (!S.editorPrefs.syntaxHighlight || this.activeDoc?.kind !== "md") return [];
    return [this.cm.syntaxHighlighting(this.highlightStyle)];
  }

  #buildLivePreviewExt() {
    if (S.editorMode !== "live" || this.activeDoc?.kind !== "md") return [];
    return createMarkdownLivePreview(this.cm, {
      getShowProperties: () => Boolean(S.markdownPrefs?.showProperties),
      getPaper: () => resolvePaperForDoc(this.activeDoc || S.doc) || S.paper || "original",
      getDocRelPath: () => resolveCurrentDocVaultPath(this.activeDoc),
    });
  }

  #mountCodeMirror() {
    const host = $("editorCmHost");
    if (!host || !this.cm) return;
    host.replaceChildren();
    const cm = this.cm;
    const isMd = this.activeDoc?.kind === "md";

    const keyBindings = [
      {
        key: "Mod-s",
        run: () => {
          this.save();
          return true;
        },
      },
      {
        key: "Mod-e",
        run: () => {
          this.exitToRead();
          return true;
        },
      },
    ];
    if (isMd) {
      keyBindings.push(
        {
          key: "Mod-b",
          run: () => {
            this.applyFormat("bold");
            return true;
          },
        },
        {
          key: "Mod-i",
          run: () => {
            this.applyFormat("italic");
            return true;
          },
        },
        {
          key: "Mod-k",
          run: () => {
            this.applyFormat("link");
            return true;
          },
        }
      );
    }

    const updateListener = cm.EditorView.updateListener.of((update) => {
      if (update.docChanged && !this._suppressDocChange) {
        this.currentText = update.state.doc.toString();
        const nextDirty = this.currentText !== this.baseText;
        if (nextDirty !== this.dirty) {
          this.dirty = nextDirty;
          this.#syncDirtyUI();
        }
        this._debouncedSaveDraft();
        if (S.editorMode === "split" || this.mobilePreview) {
          this._debouncedRenderPreview();
        }
      }
      if (update.docChanged || update.selectionSet) {
        this.#updateStatusBar();
      }
    });

    const scrollListener = cm.EditorView.domEventHandlers({
      scroll: () => {
        if (!S.editorPrefs.syncScroll || S.editorMode !== "split") return;
        if (Date.now() < this._scrollLockUntil) return;
        const preview = $("editorPreviewPane");
        const scroller = this.view?.scrollDOM;
        if (!preview || !scroller) return;
        const maxE = scroller.scrollHeight - scroller.clientHeight;
        const maxP = preview.scrollHeight - preview.clientHeight;
        if (maxE <= 0 || maxP <= 0) return;
        this._scrollLockUntil = Date.now() + SCROLL_LOCK_MS;
        preview.scrollTop = (scroller.scrollTop / maxE) * maxP;
      },
    });

    const state = cm.EditorState.create({
      doc: this.currentText,
      extensions: [
        cm.keymap.of([
          ...keyBindings,
          cm.indentWithTab,
          ...cm.searchKeymap,
          ...cm.historyKeymap,
          ...cm.defaultKeymap,
        ]),
        cm.history(),
        cm.drawSelection(),
        cm.dropCursor(),
        cm.indentOnInput(),
        cm.bracketMatching(),
        cm.highlightActiveLine(),
        cm.highlightSelectionMatches(),
        cm.search({ top: true }),
        cm.placeholder(isMd ? "Comece a escrever em Markdown…" : "Comece a escrever…"),
        this.lineNumbersComp.of(this.#buildLineNumbersExt()),
        this.wordWrapComp.of(this.#buildWordWrapExt()),
        this.parserComp.of(this.#buildParserExt()),
        this.syntaxComp.of(this.#buildSyntaxExt()),
        this.livePreviewComp.of(this.#buildLivePreviewExt()),
        updateListener,
        scrollListener,
        cm.EditorView.theme({
          "&": {
            height: "100%",
            backgroundColor: "var(--ed-bg)",
            color: "var(--ed-fg)",
            fontFamily: "var(--font-mono)",
            fontSize: "var(--ed-font-size, 15px)",
          },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "inherit",
            lineHeight: "var(--ed-line-height, 1.65)",
          },
          ".cm-content": {
            padding: "20px 24px 80px",
            caretColor: "var(--accent)",
          },
          ".cm-gutters": {
            backgroundColor: "var(--ed-gutter-bg)",
            color: "var(--ed-gutter-fg)",
            borderRight: "1px solid var(--border)",
          },
          ".cm-activeLine": {
            backgroundColor: "var(--ed-active-line)",
          },
          ".cm-activeLineGutter": {
            backgroundColor: "var(--ed-active-line)",
            color: "var(--ed-fg)",
          },
          "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
            backgroundColor: "var(--ed-selection)",
          },
        }),
      ],
    });

    this.view = new cm.EditorView({ state, parent: host });
  }

  setOption(key, value) {
    if (!(key in S.editorPrefs)) return;
    S.editorPrefs[key] = Boolean(value);
    saveEditorPrefs(S.editorPrefs);
    this.syncOptionsUI();

    if (this.view && this.cm) {
      if (key === "lineNumbers") {
        this.view.dispatch({ effects: this.lineNumbersComp.reconfigure(this.#buildLineNumbersExt()) });
      } else if (key === "wordWrap") {
        this.view.dispatch({ effects: this.wordWrapComp.reconfigure(this.#buildWordWrapExt()) });
      } else if (key === "syntaxHighlight") {
        this.view.dispatch({ effects: this.syntaxComp.reconfigure(this.#buildSyntaxExt()) });
      }
    }
    if (key === "showToolbar") {
      this.#syncLayoutClasses();
    }
  }

  syncOptionsUI() {
    const map = [
      ["lineNumbers", "edOptLineNumbers", "prefEdLineNumbers"],
      ["wordWrap", "edOptWordWrap", "prefEdWordWrap"],
      ["syntaxHighlight", "edOptSyntax", "prefEdSyntax"],
      ["showToolbar", "edOptToolbar", "prefEdToolbar"],
      ["syncScroll", "edOptSyncScroll", "prefEdSyncScroll"],
    ];
    for (const [key, popId, panelId] of map) {
      const checked = Boolean(S.editorPrefs[key]);
      for (const id of [popId, panelId]) {
        const input = $(id);
        if (input) input.checked = checked;
      }
    }
  }

  syncAppearance() {
    const edView = $("editorView");
    if (!edView) return;
    const doc = this.activeDoc || S.doc;
    const paper = resolvePaperForDoc(doc) || S.paper || "original";
    edView.dataset.paper = paper;
    edView.dataset.docKind = doc?.kind || "";
    const prefs = getActiveReflowPrefs(doc);
    const rfFs = Math.max(14, Math.min(28, Number(prefs?.fontSize || 16)));
    const edFs = Math.max(13, Math.min(24, rfFs - 1));
    const lh = Number(prefs?.lineHeight || 1.65);
    const fontStack = EDITOR_FONT_STACKS[prefs?.font] || EDITOR_FONT_STACKS.sans;
    const maxW = resolveReflowMaxWidth(prefs?.width, prefs?.customWidthPx, { isPaged: false });

    edView.style.setProperty("--ed-font-size", `${edFs}px`);
    edView.style.setProperty("--ed-line-height", String(lh));
    edView.style.setProperty("--rf-font-family", fontStack);
    edView.style.setProperty("--rf-font-size", `${rfFs}px`);
    edView.style.setProperty("--rf-line-height", String(lh));
    edView.style.setProperty("--rf-max-width", maxW);
    edView.style.setProperty("--rf-text-align", prefs?.align === "justify" ? "justify" : "left");

    const preview = $("editorPreviewPane");
    if (preview) {
      preview.style.setProperty("--rf-font-family", fontStack);
      preview.style.setProperty("--rf-font-size", `${rfFs}px`);
      preview.style.setProperty("--rf-line-height", String(lh));
      preview.style.setProperty("--rf-max-width", maxW);
    }
    if (S.editorMode === "split" || this.mobilePreview) {
      this.#renderPreview();
    } else if (S.editorMode === "live" && this.view && this.cm && this.livePreviewComp) {
      this.view.dispatch({
        effects: this.livePreviewComp.reconfigure(this.#buildLivePreviewExt()),
      });
    }
  }

  applyFormat(action) {
    if (!this.view || !action || this.activeDoc?.kind !== "md") return;
    const sel = this.view.state.selection.main;
    const src = this.view.state.doc.toString();
    const res = applyMarkdownFormat(src, sel.from, sel.to, action);
    this.view.dispatch({
      changes: { from: 0, to: src.length, insert: res.text },
      selection: { anchor: res.selectionFrom, head: res.selectionTo },
    });
    this.view.focus();
  }

  #updateStatusBar() {
    const stats = extractEditorStats(this.currentText);
    const wordsEl = $("editorStatusWords");
    if (wordsEl) {
      const wLabel = stats.words === 1 ? "palavra" : "palavras";
      wordsEl.textContent = `${stats.words.toLocaleString("pt-BR")} ${wLabel} · ${stats.chars.toLocaleString("pt-BR")} car.`;
    }
    const posEl = $("editorStatusPos");
    if (posEl && this.view) {
      const head = this.view.state.selection.main.head;
      const line = this.view.state.doc.lineAt(head);
      posEl.textContent = `Ln ${line.number}, Col ${head - line.from + 1}`;
    }
    this.#syncDirtyUI();
  }

  #syncDirtyUI() {
    const dot = $("editorDirtyDot");
    if (dot) dot.hidden = !this.dirty;
    const saveEl = $("editorStatusSave");
    if (saveEl) {
      if (this.saving) saveEl.textContent = "Salvando…";
      else if (this.dirty) saveEl.textContent = "Alterações não salvas";
      else saveEl.textContent = "Salvo";
    }
    const saveBtn = $("editorSaveBtn");
    if (saveBtn) {
      saveBtn.classList.toggle("is-dirty", this.dirty);
    }
  }

  #syncSaveMenuUI() {
    const diskBtn = $("editorSaveDiskBtn");
    if (diskBtn) diskBtn.hidden = !this.hasFileHandle;
  }

  async #persistDraftNow() {
    if (!this.activeDoc) return;
    const key = docKey(this.activeDoc);
    if (!key) return;
    if (!this.dirty || this.currentText === this.baseText) {
      await idbDeleteDraft(key).catch(() => {});
      return;
    }
    await idbSaveDraft(key, {
      text: this.currentText,
      savedAt: Date.now(),
      name: this.activeDoc.name,
      kind: this.activeDoc.kind,
      baseDocKey: key,
    }).catch(() => {});
  }

  async #renderPreview() {
    const container = $("editorPreviewContent");
    if (!container || this.activeDoc?.kind !== "md") return;
    const token = ++this._previewToken;
    const rendered = renderMarkdownDocument(this.currentText, {
      highlight: true,
      wrapTables: true,
      includeProperties: Boolean(S.markdownPrefs?.showProperties),
    });
    container.innerHTML = rendered.html || '<p class="editor-preview-empty">Nada para pré-visualizar ainda.</p>';

    // Hydrate relative vault images when a notes folder is connected.
    if (getNotesFolderStatus().authorized) {
      const relBase = resolveCurrentDocVaultPath(this.activeDoc);
      const imgs = [...container.querySelectorAll("img[src]")];
      await Promise.all(
        imgs.map(async (img) => {
          const raw = img.getAttribute("src") || "";
          if (!raw || /^(?:https?:|data:|blob:)/i.test(raw)) return;
          const url = await resolveVaultImageUrl(raw, relBase);
          if (url && token === this._previewToken) img.src = url;
        })
      );
    }

    if (token !== this._previewToken) return;

    // Hydrate KaTeX formulas lazily.
    if (rendered.hasMath) {
      try {
        const katex = await ensureKaTeX();
        if (token !== this._previewToken) return;
        container.querySelectorAll("[data-math-tex]").forEach((node) => {
          const tex = node.getAttribute("data-math-tex") || "";
          const displayMode = node.getAttribute("data-math-display") === "1";
          if (!tex) return;
          try {
            katex.render(tex, node, { displayMode, throwOnError: false, strict: "ignore" });
          } catch {
            // keep source text on error
          }
        });
      } catch {
        // ignore if optional KaTeX unavailable
      }
    }

    // Hydrate Mermaid diagrams lazily.
    if (rendered.hasMermaid) {
      try {
        const mermaid = await ensureMermaid();
        if (token !== this._previewToken) return;
        const paper = resolvePaperForDoc(this.activeDoc) || S.paper || "original";
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", ...getMermaidThemeConfig(paper) });
        const blocks = [...container.querySelectorAll(".md-mermaid-block")];
        for (const blk of blocks) {
          const srcEl = blk.querySelector("code");
          const code = srcEl?.textContent?.trim() || "";
          if (!code) continue;
          try {
            const { svg } = await mermaid.render(`ed-mmd-${++this._mermaidSeq}`, code);
            if (token !== this._previewToken) return;
            const out = document.createElement("div");
            out.className = "md-mermaid-canvas";
            out.innerHTML = svg;
            const pre = blk.querySelector("pre");
            if (pre) pre.replaceWith(out);
          } catch {
            // leave readable source block
          }
        }
      } catch {
        // ignore if optional Mermaid unavailable
      }
    }
  }

  async save({ writeToDisk = false } = {}) {
    if (!this.activeDoc || this.saving) return false;
    this._debouncedSaveDraft.cancel?.();
    const doc = this.activeDoc;
    const oldKey = docKey(doc);
    const oldPlainText = doc.chapters?.[0]?.text || this.baseText;
    const text = this.view ? this.view.state.doc.toString() : this.currentText;
    const isMd = doc.kind === "md";
    const mime = isMd ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    const now = Date.now();

    this.saving = true;
    this.#syncDirtyUI();

    try {
      let handle = getFileSource(doc.file)?.handle || null;
      if (!handle && oldKey && writeToDisk) {
        const rec = await idbLoadFileHandle(oldKey).catch(() => null);
        handle = rec?.handle || null;
      }

      if (writeToDisk) {
        if (!handle || typeof handle.createWritable !== "function") {
          toast("Este arquivo não tem vínculo com o disco. Use \"Baixar cópia\".", 3400);
          return false;
        }
        const granted = await ensureHandlePermission(handle, "readwrite", true);
        if (!granted) {
          toast("Permissão negada para salvar no arquivo original. Salvando apenas na estante.", 3600);
          writeToDisk = false;
        } else {
          const diskFile = await handle.getFile();
          if (doc.fileLastModified > 0 && diskFile.lastModified > doc.fileLastModified + 1000) {
            const decision = await this.#openConflictModal(doc.name);
            if (decision === "cancel") return false;
            if (decision === "download") {
              this.downloadCopy();
              return false;
            }
          }
          const writable = await handle.createWritable();
          await writable.write(text);
          await writable.close();
        }
      }

      const newFile = new File([text], doc.name, { type: mime, lastModified: now });
      if (handle) {
        attachFileSource(newFile, {
          ...(getFileSource(doc.file) || {}),
          kind: "fs-file",
          handle,
          name: newFile.name,
        });
      }

      const newDoc = isMd
        ? await new MarkdownDocumentAdapter().open(newFile)
        : await new EbookDocumentAdapter().open(newFile);
      const newKey = docKey(newDoc);

      const newPlainText = newDoc.chapters?.[0]?.text || text;
      const { annotations: nextAnnots, stats } = reanchorAnnotationsAfterEdit(
        S.annotations,
        newPlainText,
        oldPlainText
      );

      await idbMigrateDocumentKey(oldKey, newKey, {
        annotations: nextAnnots,
        readingState: {
          page: S.readPage || 1,
          chapterIndex: S.chapterIndex || 0,
        },
        bookmarks: S.bookmarks,
        docNote: S.docNote,
        file: newFile,
        metaUpdates: {
          title: newDoc.title,
          author: newDoc.author || "",
          kind: newDoc.kind,
          formatLabel: newDoc.formatLabel,
          name: newDoc.name,
          size: newDoc.size,
          totalWords: newDoc.totalWords || 0,
          pageCount: newDoc.pageCount || 1,
          annotCount: nextAnnots.length,
          hasHandle: Boolean(handle),
          lastOpenedAt: now,
        },
        preserveHandle: true,
      });

      this.activeDoc = newDoc;
      this.baseText = text;
      this.currentText = text;
      this.dirty = false;
      this.hasFileHandle = Boolean(handle);
      this.pendingDraft = null;
      const draftBanner = $("editorDraftBanner");
      if (draftBanner) draftBanner.hidden = true;
      const unsavedBanner = $("editorUnsavedReadBanner");
      if (unsavedBanner) unsavedBanner.hidden = true;

      this.#syncSaveMenuUI();
      this.#syncDirtyUI();

      await this.onDocumentSaved?.({
        newDoc,
        oldKey,
        newKey,
        annotations: nextAnnots,
        stats,
        wroteToDisk: writeToDisk,
      });

      const baseMsg = writeToDisk
        ? "Salvo no arquivo original e na estante."
        : "Alterações salvas na estante.";
      const staleMsg =
        stats.stale > 0
          ? ` ${stats.stale} ${stats.stale === 1 ? "destaque marcado" : "destaques marcados"} como alterado na edição.`
          : "";
      toast(`${baseMsg}${staleMsg}`, stats.stale > 0 ? 4500 : 2500);
      return true;
    } catch (err) {
      reportFriendlyError(err, "Não conseguimos salvar as alterações agora. Seu rascunho continua seguro.");
      return false;
    } finally {
      this.saving = false;
      this.#syncDirtyUI();
    }
  }

  downloadCopy() {
    if (!this.activeDoc) return;
    const text = this.view ? this.view.state.doc.toString() : this.currentText;
    const mime = this.activeDoc.kind === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = this.activeDoc.name || (this.activeDoc.kind === "md" ? "nota.md" : "nota.txt");
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Cópia baixada.", 2000);
  }

  #openUnsavedModal() {
    const modal = $("editorUnsavedModal");
    if (!modal) return Promise.resolve("discard");
    const msg = $("editorUnsavedMsg");
    if (msg) {
      msg.textContent = `Você editou "${this.activeDoc?.title || this.activeDoc?.name || "esta nota"}" e ainda não salvou.`;
    }
    modal.hidden = false;
    $("edUnsavedSaveBtn")?.focus();
    return new Promise((resolve) => {
      this._modalResolver = resolve;
    });
  }

  #resolveUnsavedModal(choice) {
    const modal = $("editorUnsavedModal");
    if (modal) modal.hidden = true;
    const res = this._modalResolver;
    this._modalResolver = null;
    res?.(choice);
  }

  #openConflictModal(fileName) {
    const modal = $("editorConflictModal");
    if (!modal) return Promise.resolve("overwrite");
    const msg = $("editorConflictMsg");
    if (msg) {
      msg.textContent = `O arquivo "${fileName}" foi alterado fora do Releaf desde que você o abriu. Como deseja prosseguir?`;
    }
    modal.hidden = false;
    $("edConflictDownloadBtn")?.focus();
    return new Promise((resolve) => {
      this._conflictResolver = resolve;
    });
  }

  #resolveConflictModal(choice) {
    const modal = $("editorConflictModal");
    if (modal) modal.hidden = true;
    const res = this._conflictResolver;
    this._conflictResolver = null;
    res?.(choice);
  }

  /** Guard called before leaving the current document (Home, open another file, etc.). */
  async guardNavigation() {
    if (!this.isDirty()) return true;
    const choice = await this.#openUnsavedModal();
    if (choice === "cancel") return false;
    if (choice === "save") {
      return await this.save();
    }
    // Discard draft and proceed.
    const key = docKey(this.activeDoc);
    this.dirty = false;
    if (key) await idbDeleteDraft(key).catch(() => {});
    this.#syncDirtyUI();
    return true;
  }
}
