/** Local bookshelf & offline document cache controller ("Estante"). */

import { clearNotesFolder } from "./markdown-vault.js";
import { filterAndSortLibraryItems, simulateLocalCacheImpact } from "./library-query.js";
import {
  closeBookContextMenu,
  closeRemoveBookModal,
  openBookContextMenu,
  openRemoveBookModal,
  renderShelfView,
} from "./library-render.js";
import {
  clearRecentCache as libClearRecentCache,
  deleteLibraryEntry as libDeleteLibraryEntry,
  flushProgress as libFlushProgress,
  freeEntrySpace as libFreeEntrySpace,
  openLibraryEntry as libOpenLibraryEntry,
  pruneRecents as libPruneRecents,
  recordOpenedDocument as libRecordOpenedDocument,
  requestFreeEntrySpace as libRequestFreeEntrySpace,
  saveEntryFileCache as libSaveEntryFileCache,
  setInShelf as libSetInShelf,
  simulateEntryCacheImpact as libSimulateEntryCacheImpact,
  toggleEntryFileCache as libToggleEntryFileCache,
  togglePinCurrentDoc as libTogglePinCurrentDoc,
  updateDocumentNote as libUpdateDocumentNote,
  updateStorageBanner as libUpdateStorageBanner,
} from "./library-storage.js";
import { isInShelf } from "./shelf-policy.js";
import { LIB_TABS, LIB_VIEW_MODES, S, saveLibraryPrefs } from "./state.js";
import {
  docKey,
  idbClearLibrary,
  idbGetLibraryMeta,
  idbListLibraryMeta,
  idbLoadFileHandle,
  idbRecordTombstone,
  idbSaveLibraryMeta,
  wipeAllReleafData,
} from "./storage.js";
import { $, debounce, hideAppLoader, showAppLoader, toast } from "./utils.js";

export { filterAndSortLibraryItems, simulateLocalCacheImpact };

const VIEW_MODE_META = {
  covers: {
    label: "Capas",
    nextLabel: "capas reduzidas",
    iconMarkup:
      `<rect x="3" y="3" width="8" height="8" rx="1.5"/>` +
      `<rect x="13" y="3" width="8" height="8" rx="1.5"/>` +
      `<rect x="3" y="13" width="8" height="8" rx="1.5"/>` +
      `<rect x="13" y="13" width="8" height="8" rx="1.5"/>`,
  },
  compact: {
    label: "Capas reduzidas",
    nextLabel: "lista em detalhes",
    iconMarkup:
      `<rect x="3" y="3" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="9.75" y="3" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="16.5" y="3" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="3" y="9.75" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="16.5" y="9.75" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="3" y="16.5" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="9.75" y="16.5" width="4.5" height="4.5" rx="1"/>` +
      `<rect x="16.5" y="16.5" width="4.5" height="4.5" rx="1"/>`,
  },
  list: {
    label: "Lista em detalhes",
    nextLabel: "capas",
    iconMarkup:
      `<line x1="8" y1="6" x2="21" y2="6"/>` +
      `<line x1="8" y1="12" x2="21" y2="12"/>` +
      `<line x1="8" y1="18" x2="21" y2="18"/>` +
      `<circle cx="4" cy="6" r="1.25" fill="currentColor" stroke="none"/>` +
      `<circle cx="4" cy="12" r="1.25" fill="currentColor" stroke="none"/>` +
      `<circle cx="4" cy="18" r="1.25" fill="currentColor" stroke="none"/>`,
  },
};

export class LibraryController {
  constructor({
    onOpenFile,
    onRequestReopen,
    onRequestShelf,
    onOpenGuide,
    onAddDocument,
    onStateChanged,
    onLibraryMutated,
    onDocumentOpened,
    onUploadToCloud,
    onRemoveFromCloud,
    onOpenStorageGuide,
    onExportMarkdown,
    onConfirmCacheSave,
    onRequestHandlePermission,
  } = {}) {
    this.onOpenFile = onOpenFile;
    this.onRequestReopen = onRequestReopen;
    this.onRequestShelf = onRequestShelf;
    this.onOpenGuide = onOpenGuide;
    this.onAddDocument = onAddDocument;
    this.onStateChanged = onStateChanged;
    this.onLibraryMutated = onLibraryMutated;
    this.onDocumentOpened = onDocumentOpened;
    this.onUploadToCloud = onUploadToCloud;
    this.onRemoveFromCloud = onRemoveFromCloud;
    this.onOpenStorageGuide = onOpenStorageGuide;
    this.onExportMarkdown = onExportMarkdown;
    this.onConfirmCacheSave = onConfirmCacheSave;
    this.onRequestHandlePermission = onRequestHandlePermission;

    this.filter = "all";
    this.category = "all";
    this.onlyOffline = false;
    this.onlyWithNotes = false;
    this.onlyEditable = false;
    this.sortBy = S.libraryPrefs?.sortBy || "recent";
    this.viewMode = LIB_VIEW_MODES.includes(S.libraryPrefs?.viewMode)
      ? S.libraryPrefs.viewMode
      : "covers";
    this.query = "";
    this.isOpen = false;
    this._currentHasFile = false;
    this._currentPinned = false;
    this._currentHasHandle = false;
    this._handleCache = new Map();
    this._clearArmTimer = null;
    this._pendingRemoveItem = null;
    this._contextMenuItem = null;
    this._confirmMode = null;

    this._debouncedProgress = debounce((doc, stats) => {
      libFlushProgress(this, doc, stats);
    }, 550);
  }

  async init() {
    this.#bindEvents();
    this.syncPrefsUI();
    const loadingEl = $("libLoading");
    const gridEl = $("libGrid");
    const emptyEl = $("libEmptyState");
    if (loadingEl) loadingEl.hidden = false;
    if (gridEl) gridEl.hidden = true;
    if (emptyEl) emptyEl.hidden = true;
    try {
      await this.pruneRecents();
      await this.refresh();
      await this.updateStorageBanner();
    } finally {
      if (loadingEl) loadingEl.hidden = true;
      if (gridEl) gridEl.hidden = false;
    }
  }

  #bindEvents() {
    $("menuLibraryBtn")?.addEventListener("click", () => {
      this.onStateChanged?.();
      this.openModal();
    });
    $("recentRemoveCancelBtn")?.addEventListener("click", () => this.closeRemoveModal());
    $("recentRemoveModal")?.addEventListener("click", (e) => {
      if (e.target === $("recentRemoveModal")) this.closeRemoveModal();
    });
    $("recentFreeSpaceBtn")?.addEventListener("click", async () => {
      const item = this._pendingRemoveItem;
      this.closeRemoveModal();
      if (item) await this.freeEntrySpace(item);
    });
    $("recentDeleteBtn")?.addEventListener("click", async () => {
      const item = this._pendingRemoveItem;
      this.closeRemoveModal();
      if (item) await this.deleteLibraryEntry(item.key);
    });

    // Floating book context menu actions
    $("bookCtxOpenBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.openLibraryEntry(item.key);
    });
    $("bookCtxOpenWindowBtn")?.addEventListener("click", () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (!item?.key) return;
      const url = new URL("./", globalThis.location?.href || "http://localhost/");
      url.searchParams.set("openKey", item.key);
      globalThis.window?.open?.(url.toString(), "_blank", "noopener");
    });
    $("bookCtxPinBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.toggleEntryFileCache(item, { confirmFree: false });
    });
    $("bookCtxUploadCloudBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.onUploadToCloud?.(item);
    });
    $("bookCtxRemoveCloudBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.onRemoveFromCloud?.(item);
    });
    $("bookCtxFreeSpaceBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.requestFreeEntrySpace(item);
    });
    $("bookCtxPrintBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.openLibraryEntry(item.key, { action: "print" });
    });
    $("bookCtxExportMdBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.onExportMarkdown?.(item);
    });
    $("bookCtxExportPdfBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.openLibraryEntry(item.key, { action: "export-annotated-pdf" });
    });
    $("bookCtxExtractBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.openLibraryEntry(item.key, { action: "extract" });
    });
    $("bookCtxSplitBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.openLibraryEntry(item.key, { action: "ranges" });
    });
    $("bookCtxJoinBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) await this.openLibraryEntry(item.key, { action: "join" });
    });
    $("bookCtxPdfTools")?.addEventListener("toggle", (e) => {
      const menu = $("bookContextMenu");
      if (!menu || menu.hidden) return;
      const rect = menu.getBoundingClientRect();
      const vh = globalThis.window?.innerHeight || 768;
      if (rect.bottom > vh - 10) {
        menu.style.top = `${Math.max(10, Math.round(vh - rect.height - 10))}px`;
      }
      if (e.currentTarget?.open) {
        e.currentTarget.scrollIntoView?.({ block: "nearest" });
      }
    });
    $("bookCtxToggleShelfBtn")?.addEventListener("click", async () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (!item?.key) return;
      await this.setInShelf(item.key, !isInShelf(item));
    });
    document.querySelectorAll("[data-book-ctx-cat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const item = this._contextMenuItem;
        const nextCategory = btn.dataset.bookCtxCat;
        this.closeContextMenu();
        if (!item?.key || !["reading", "article", "document"].includes(nextCategory)) return;
        const updated = {
          ...item,
          docCategory: nextCategory,
          docCategorySource: "user",
          docCategoryUpdatedAt: Date.now(),
        };
        await idbSaveLibraryMeta(updated);
        const idx = S.libraryItems.findIndex((x) => x.key === item.key);
        if (idx >= 0) S.libraryItems[idx] = updated;
        this.renderShelf();
        this.onLibraryMutated?.();
        const msg =
          nextCategory === "reading"
            ? "Marcado como leitura longa."
            : nextCategory === "article"
              ? "Marcado como artigo / estudo."
              : "Marcado como documento rápido.";
        toast(msg, 2200);
      });
    });
    $("bookCtxDeleteBtn")?.addEventListener("click", () => {
      const item = this._contextMenuItem;
      this.closeContextMenu();
      if (item) this.openRemoveModal(item, { deleteOnly: true });
    });

    document.addEventListener?.("pointerdown", (e) => {
      const menu = $("bookContextMenu");
      if (!menu || menu.hidden) return;
      if (e.target.closest("#bookContextMenu, .lib-card-more-btn, .lib-status-badge")) return;
      this.closeContextMenu();
    });
    globalThis.addEventListener?.("scroll", () => this.closeContextMenu(), { capture: true, passive: true });
    globalThis.addEventListener?.("resize", () => this.closeContextMenu(), { passive: true });
    const setSettingsDrawerOpen = (open) => {
      const panel = $("libSettingsPanel");
      const backdrop = $("libSettingsBackdrop");
      const btn = $("libSettingsBtn");
      const next = Boolean(open);
      if (panel) {
        if (!next) {
          for (const d of panel.querySelectorAll("details.opt-section[open]")) d.open = false;
        }
        panel.hidden = !next;
      }
      if (backdrop) backdrop.hidden = !next;
      if (btn) {
        btn.setAttribute("aria-expanded", String(next));
        btn.classList.toggle("is-active", next);
      }
    };
    this._setSettingsDrawerOpen = setSettingsDrawerOpen;
    $("libSettingsBtn")?.addEventListener("click", () => {
      const panel = $("libSettingsPanel");
      setSettingsDrawerOpen(panel ? panel.hidden : false);
    });
    $("libSettingsCloseBtn")?.addEventListener("click", () => setSettingsDrawerOpen(false));
    $("libSettingsBackdrop")?.addEventListener("click", () => setSettingsDrawerOpen(false));

    const tabBtns = [...document.querySelectorAll("[data-lib-tab]")];
    for (const btn of tabBtns) {
      btn.addEventListener("click", () => {
        this.#setActiveTab(btn.dataset.libTab || "shelf");
      });
    }
    $("libTabs")?.addEventListener("keydown", (e) => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (!keys.includes(e.key)) return;
      const visible = [...document.querySelectorAll("[data-lib-tab]")].filter((b) => !b.hidden);
      if (visible.length < 2) return;
      const idx = visible.indexOf(document.activeElement);
      if (idx < 0) return;
      e.preventDefault();
      let nextIdx = idx;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % visible.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + visible.length) % visible.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = visible.length - 1;
      const target = visible[nextIdx];
      if (target) this.#setActiveTab(target.dataset.libTab || "shelf", { focus: true });
    });
    $("libOpenRecentsEmptyBtn")?.addEventListener("click", () => {
      this.#setActiveTab("recents", { focus: true });
    });

    $("libFilterToggleBtn")?.addEventListener("click", () => {
      const panel = $("libFilterPanel");
      const btn = $("libFilterToggleBtn");
      if (!panel || !btn) return;
      const open = panel.hidden;
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      btn.classList.toggle("is-active", open);
    });

    $("libSearchInput")?.addEventListener("input", (e) => {
      this.query = e.target.value.trim().toLowerCase();
      this.renderShelf();
    });

    $("libViewModeBtn")?.addEventListener("click", () => {
      this.cycleViewMode();
    });
    this.#syncViewModeUI();

    document.querySelectorAll("[data-lib-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.filter = btn.dataset.libFilter || "all";
        document.querySelectorAll("[data-lib-filter]").forEach((b) => {
          const active = b.dataset.libFilter === this.filter;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        this.#syncFilterToggleBadge();
        this.renderShelf();
      });
    });

    document.querySelectorAll("[data-lib-category]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.category = btn.dataset.libCategory || "all";
        document.querySelectorAll("[data-lib-category]").forEach((b) => {
          const active = b.dataset.libCategory === this.category;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        this.#syncFilterToggleBadge();
        this.renderShelf();
      });
    });

    $("libFilterOfflineBtn")?.addEventListener("click", () => {
      this.onlyOffline = !this.onlyOffline;
      const btn = $("libFilterOfflineBtn");
      btn?.classList.toggle("is-active", this.onlyOffline);
      btn?.setAttribute("aria-pressed", String(this.onlyOffline));
      this.#syncFilterToggleBadge();
      this.renderShelf();
    });

    $("libFilterNotesBtn")?.addEventListener("click", () => {
      this.onlyWithNotes = !this.onlyWithNotes;
      const btn = $("libFilterNotesBtn");
      btn?.classList.toggle("is-active", this.onlyWithNotes);
      btn?.setAttribute("aria-pressed", String(this.onlyWithNotes));
      this.#syncFilterToggleBadge();
      this.renderShelf();
    });

    $("libFilterEditableBtn")?.addEventListener("click", () => {
      this.onlyEditable = !this.onlyEditable;
      const btn = $("libFilterEditableBtn");
      btn?.classList.toggle("is-active", this.onlyEditable);
      btn?.setAttribute("aria-pressed", String(this.onlyEditable));
      this.#syncFilterToggleBadge();
      this.renderShelf();
    });

    document.querySelectorAll("[data-lib-sort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.sortBy = btn.dataset.libSort || "recent";
        S.libraryPrefs.sortBy = this.sortBy;
        saveLibraryPrefs(S.libraryPrefs);
        this.#syncSortUI();
        this.#syncFilterToggleBadge();
        this.renderShelf();
      });
    });
    this.#syncSortUI();
    this.#syncFilterToggleBadge();

    $("libShowRecentsCheck")?.addEventListener("change", (e) => {
      S.libraryPrefs.showRecents = Boolean(e.target.checked);
      saveLibraryPrefs(S.libraryPrefs);
      if (!S.libraryPrefs.showRecents && S.libraryPrefs.activeTab !== "shelf") {
        this.#setActiveTab("shelf", { persist: false });
        return;
      }
      this.renderShelf();
    });
    $("libAutoSaveCheck")?.addEventListener("change", (e) => {
      S.libraryPrefs.autoSave = Boolean(e.target.checked);
      saveLibraryPrefs(S.libraryPrefs);
      this.syncPrefsUI();
    });

    $("libCacheLimitSelect")?.addEventListener("change", (e) => {
      S.libraryPrefs.cacheMaxMb = Number(e.target.value) || 500;
      saveLibraryPrefs(S.libraryPrefs);
      this.syncPrefsUI();
      this.updateStorageBanner();
    });

    $("libClearRecentBtn")?.addEventListener("click", () => this.clearRecentCache());

    const clearBtn = $("libClearAllBtn");
    clearBtn?.addEventListener("click", async () => {
      if (!S.libraryItems.length) return;
      const clearLabel = clearBtn.querySelector("span") || clearBtn;
      if (!clearBtn.classList.contains("is-armed")) {
        clearBtn.classList.add("is-armed");
        clearLabel.textContent = "Confirmar limpeza?";
        clearTimeout(this._clearArmTimer);
        this._clearArmTimer = setTimeout(() => {
          clearBtn.classList.remove("is-armed");
          clearLabel.textContent = "Limpar estante";
        }, 4000);
        return;
      }
      clearTimeout(this._clearArmTimer);
      clearBtn.classList.remove("is-armed");
      clearLabel.textContent = "Limpar estante";
      const existingKeys = S.libraryItems.map((it) => it.key).filter(Boolean);
      const now = Date.now();
      for (const k of existingKeys) {
        await idbRecordTombstone("doc", k, now);
      }
      await idbClearLibrary();
      this._currentHasFile = false;
      this._currentPinned = false;
      await this.refresh();
      this.updateStorageBanner();
      this.onLibraryMutated?.();
      toast("Estante local limpa (anotações mantidas).", 2600);
    });

    const resetAllBtn = $("libResetAllDataBtn");
    const resetModal = $("resetAllDataModal");
    const closeResetModal = () => {
      if (resetModal) resetModal.hidden = true;
    };
    resetAllBtn?.addEventListener("click", () => {
      if (!resetModal) return;
      const totalFiles = S.libraryItems.length;
      const totalAnnots = S.libraryItems.reduce((acc, it) => acc + (Number(it.annotCount) || 0), 0);
      const summaryEl = $("resetAllDataSummary");
      if (summaryEl) {
        const parts = [];
        if (totalFiles > 0) parts.push(`${totalFiles} ${totalFiles === 1 ? "arquivo na estante" : "arquivos na estante"}`);
        if (totalAnnots > 0) parts.push(`${totalAnnots} ${totalAnnots === 1 ? "anotação" : "anotações"}`);
        summaryEl.textContent = parts.length
          ? `Isso vai remover ${parts.join(" e ")}, além das cópias offline e preferências deste aparelho.`
          : "Isso vai limpar suas preferências e dados locais deste aparelho.";
      }
      resetModal.hidden = false;
      $("resetAllCancelBtn")?.focus();
    });
    $("resetAllCancelBtn")?.addEventListener("click", closeResetModal);
    resetModal?.addEventListener("click", (e) => {
      if (e.target === resetModal) closeResetModal();
    });
    $("resetAllBackupBtn")?.addEventListener("click", () => {
      $("libExportBackupBtn")?.click();
    });
    $("resetAllConfirmBtn")?.addEventListener("click", async () => {
      closeResetModal();
      showAppLoader("Apagando dados locais…");
      try {
        await clearNotesFolder();
        await wipeAllReleafData();
      } finally {
        hideAppLoader();
      }
      toast("Tudo limpo neste aparelho. Recarregando…", 2000);
      setTimeout(() => location.reload(), 350);
    });

    $("libClearFiltersBtn")?.addEventListener("click", () => {
      this.clearFilters();
    });

    $("toggleDocShelfBtn")?.addEventListener("click", () => this.toggleCurrentDocInShelf());
    $("pinDocOfflineBtn")?.addEventListener("click", () => this.togglePinCurrentDoc());
    $("homeShelfSuggestAcceptBtn")?.addEventListener("click", async () => {
      const key = this._suggestedKey;
      if (!key) return;
      this._suggestedKey = null;
      await this.setInShelf(key, true);
    });
    $("homeShelfSuggestDismissBtn")?.addEventListener("click", async () => {
      const key = this._suggestedKey;
      if (!key) return;
      this._suggestedKey = null;
      await this.dismissShelfSuggestion(key);
    });
  }

  syncPrefsUI() {
    const showRecentsCheck = $("libShowRecentsCheck");
    if (showRecentsCheck) showRecentsCheck.checked = Boolean(S.libraryPrefs.showRecents);
    const autoCheck = $("libAutoSaveCheck");
    const cacheSel = $("libCacheLimitSelect");
    if (autoCheck) autoCheck.checked = Boolean(S.libraryPrefs.autoSave);
    if (cacheSel) {
      cacheSel.value = String(S.libraryPrefs.cacheMaxMb || 500);
      cacheSel.disabled = !S.libraryPrefs.autoSave;
    }
  }

  async refresh() {
    S.libraryItems = await idbListLibraryMeta();
    const currentKey = docKey(S.doc);
    const activeMeta = currentKey ? S.libraryItems.find((x) => x.key === currentKey) : null;
    this._currentHasFile = Boolean(activeMeta?.hasFile);
    this._currentPinned = Boolean(activeMeta?.pinned);
    this._currentHasHandle = Boolean(activeMeta?.hasHandle);

    this.renderShelf();
    this.syncCurrentDocPinUI();
    await this.updateStorageBanner();
    this.#preloadHandles();
  }

  cycleViewMode() {
    const idx = LIB_VIEW_MODES.indexOf(this.viewMode);
    this.viewMode = LIB_VIEW_MODES[(idx + 1) % LIB_VIEW_MODES.length];
    S.libraryPrefs.viewMode = this.viewMode;
    saveLibraryPrefs(S.libraryPrefs);
    this.#syncViewModeUI();
    this.renderShelf();
  }

  #syncViewModeUI() {
    const mode = LIB_VIEW_MODES.includes(this.viewMode) ? this.viewMode : "covers";
    const meta = VIEW_MODE_META[mode] || VIEW_MODE_META.covers;
    const btn = $("libViewModeBtn");
    const icon = $("libViewModeIcon");
    const grid = $("libGrid");
    if (btn) {
      btn.dataset.view = mode;
      btn.dataset.tip = `Visualização: ${meta.label} (alternar para ${meta.nextLabel})`;
      btn.setAttribute(
        "aria-label",
        `Modo de visualização: ${meta.label}. Alternar para ${meta.nextLabel}`
      );
    }
    if (icon) {
      icon.innerHTML = meta.iconMarkup;
    }
    if (grid) {
      grid.dataset.view = mode;
    }
  }

  #syncSortUI() {
    document.querySelectorAll("[data-lib-sort]").forEach((b) => {
      const active = (b.dataset.libSort || "recent") === this.sortBy;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
  }

  #syncFilterToggleBadge() {
    const toggleBtn = $("libFilterToggleBtn");
    const toggleLabel = $("libFilterBtnLabel");
    const activeParts = [];
    if (this.filter !== "all") activeParts.push(this.filter.toUpperCase());
    if (this.category === "reading") activeParts.push("Leituras");
    else if (this.category === "article") activeParts.push("Artigos");
    else if (this.category === "document") activeParts.push("Rápidos");
    if (this.onlyOffline) activeParts.push("Offline");
    if (this.onlyWithNotes) activeParts.push("Notas");
    if (this.onlyEditable) activeParts.push("Editáveis");
    const hasSort = this.sortBy && this.sortBy !== "recent";
    if (hasSort) {
      activeParts.push(this.sortBy === "title" ? "A–Z" : "Progresso");
    }
    if (toggleLabel) {
      toggleLabel.textContent = activeParts.length ? activeParts.join(" · ") : "Filtros";
    }
    toggleBtn?.classList.toggle("has-active-filter", activeParts.length > 0);
  }

  #preloadHandles() {
    const validKeys = new Set();
    for (const item of S.libraryItems) {
      if (!item?.key || !item.hasHandle) continue;
      validKeys.add(item.key);
      if (!this._handleCache.has(item.key)) {
        idbLoadFileHandle(item.key)
          .then((rec) => {
            if (rec?.handle) this._handleCache.set(item.key, rec);
          })
          .catch(() => {});
      }
    }
    for (const k of [...this._handleCache.keys()]) {
      if (!validKeys.has(k)) this._handleCache.delete(k);
    }
  }

  getEntryCover(doc) {
    const key = docKey(doc);
    if (!key) return null;
    return S.libraryItems.find((x) => x.key === key)?.coverDataUrl || null;
  }

  syncCurrentDocPinUI() {
    this.syncCurrentDocShelfUI();
    const btn = $("pinDocOfflineBtn");
    const lbl = $("pinDocOfflineLabel");
    if (!btn) return;
    btn.hidden = !S.doc || Boolean(S.doc.isBuiltInGuide);
    if (btn.hidden) return;
    const isPinned = this._currentHasFile && this._currentPinned;
    const isRecent = this._currentHasFile && !this._currentPinned;
    const text = isPinned
      ? "Sempre disponível ✓"
      : isRecent
        ? "Manter sempre disponível"
        : "Salvar cópia no aparelho";
    if (lbl) lbl.textContent = text;
    else btn.textContent = text;
    btn.classList.toggle("is-active", isPinned);
  }

  syncCurrentDocShelfUI() {
    const btn = $("toggleDocShelfBtn");
    const lbl = $("toggleDocShelfLabel");
    if (!btn) return;
    const show = Boolean(S.doc && !S.doc.isBuiltInGuide && S.libraryPrefs.showRecents);
    btn.hidden = !show;
    if (!show) return;
    const key = docKey(S.doc);
    const meta = key ? S.libraryItems.find((x) => x.key === key) : null;
    const inShelf = meta ? isInShelf(meta) : false;
    const text = inShelf ? "Na estante ✓" : "Guardar na estante";
    if (lbl) lbl.textContent = text;
    else btn.textContent = text;
    btn.classList.toggle("is-active", inShelf);
  }

  async toggleCurrentDocInShelf() {
    if (!S.doc) return;
    const key = docKey(S.doc);
    if (!key) return;
    const meta = (await idbGetLibraryMeta(key)) || S.libraryItems.find((x) => x.key === key);
    if (!meta) return;
    await this.setInShelf(key, !isInShelf(meta));
    this.syncCurrentDocShelfUI();
  }

  async dismissShelfSuggestion(key) {
    if (!key) return;
    const meta = (await idbGetLibraryMeta(key)) || S.libraryItems.find((x) => x.key === key);
    if (!meta) return;
    const updated = { ...meta, shelfSuggestionDismissed: true };
    await idbSaveLibraryMeta(updated);
    const idx = S.libraryItems.findIndex((x) => x.key === key);
    if (idx >= 0) S.libraryItems[idx] = updated;
    this.renderShelf();
    this.onLibraryMutated?.();
  }

  clearFilters() {
    this.query = "";
    this.filter = "all";
    this.category = "all";
    this.onlyOffline = false;
    this.onlyWithNotes = false;
    this.onlyEditable = false;
    const searchInput = $("libSearchInput");
    if (searchInput) searchInput.value = "";
    document.querySelectorAll("[data-lib-filter]").forEach((b) => {
      const active = b.dataset.libFilter === "all";
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-lib-category]").forEach((b) => {
      const active = b.dataset.libCategory === "all";
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    const offBtn = $("libFilterOfflineBtn");
    if (offBtn) {
      offBtn.classList.remove("is-active");
      offBtn.setAttribute("aria-pressed", "false");
    }
    const notesBtn = $("libFilterNotesBtn");
    if (notesBtn) {
      notesBtn.classList.remove("is-active");
      notesBtn.setAttribute("aria-pressed", "false");
    }
    const editBtn = $("libFilterEditableBtn");
    if (editBtn) {
      editBtn.classList.remove("is-active");
      editBtn.setAttribute("aria-pressed", "false");
    }
    this.#syncFilterToggleBadge();
    this.renderShelf();
  }

  openStorageSettings() {
    if (!S.showingHome) {
      this.onRequestShelf?.();
    }
    this._setSettingsDrawerOpen?.(true);
    const details = $("libStorageDetails");
    if (details) details.open = true;
    $("libCacheLimitSelect")?.focus();
  }

  updateStorageBanner() { return libUpdateStorageBanner(this); }

  async openModal() {
    this.onRequestShelf?.();
    await this.refresh();
    requestAnimationFrame(() => $("libSearchInput")?.focus());
  }

  closeModal() {
    this.closeContextMenu();
    this.closeRemoveModal();
    const panel = $("libSettingsPanel");
    const backdrop = $("libSettingsBackdrop");
    const btn = $("libSettingsBtn");
    if (panel) panel.hidden = true;
    if (backdrop) backdrop.hidden = true;
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      btn.classList.remove("is-active");
    }
  }

  simulateEntryCacheImpact(neededBytes, excludeKey, opts) {
    return libSimulateEntryCacheImpact(this, neededBytes, excludeKey, opts);
  }
  saveEntryFileCache(key, file, opts) { return libSaveEntryFileCache(this, key, file, opts); }
  recordOpenedDocument(doc, opts) { return libRecordOpenedDocument(this, doc, opts); }
  updateDocumentProgress(doc, stats) {
    if (!doc || doc.isBuiltInGuide) return;
    this._debouncedProgress(doc, stats);
  }
  setInShelf(key, inShelf, opts) { return libSetInShelf(this, key, inShelf, opts); }
  pruneRecents(opts) { return libPruneRecents(this, opts); }
  updateDocumentNote(doc, text, updatedAt) { return libUpdateDocumentNote(this, doc, text, updatedAt); }
  requestFreeEntrySpace(item, opts) { return libRequestFreeEntrySpace(this, item, opts); }
  togglePinCurrentDoc(opts) { return libTogglePinCurrentDoc(this, opts); }
  openLibraryEntry(key, opts) { return libOpenLibraryEntry(this, key, opts); }
  toggleEntryFileCache(meta, opts) { return libToggleEntryFileCache(this, meta, opts); }
  deleteLibraryEntry(key) { return libDeleteLibraryEntry(this, key); }
  openContextMenu(item, opts) { return openBookContextMenu(this, item, opts); }
  closeContextMenu() { return closeBookContextMenu(this); }
  openRemoveModal(item, opts) { return openRemoveBookModal(this, item, opts); }
  closeRemoveModal() { return closeRemoveBookModal(this); }
  freeEntrySpace(meta) { return libFreeEntrySpace(this, meta); }
  clearRecentCache() { return libClearRecentCache(this); }

  _getActiveTab() {
    if (!S.libraryPrefs.showRecents) return "shelf";
    return LIB_TABS.includes(S.libraryPrefs.activeTab) ? S.libraryPrefs.activeTab : "shelf";
  }

  #setActiveTab(tab, { persist = true, focus = false } = {}) {
    const next = !S.libraryPrefs.showRecents || !LIB_TABS.includes(tab) ? "shelf" : tab;
    if (persist) {
      S.libraryPrefs.activeTab = next;
      saveLibraryPrefs(S.libraryPrefs);
    }
    this._syncTabsUI(S.libraryItems);
    if (focus) {
      document.querySelector(`[data-lib-tab="${next}"]`)?.focus();
    }
    this.renderShelf();
  }

  _syncTabsUI(items = []) {
    const tabsEl = $("libTabs");
    const dotEl = $("libRecentsDot");
    const grid = $("libGrid");
    const showRecents = Boolean(S.libraryPrefs.showRecents);
    const activeTab = this._getActiveTab();

    if (tabsEl) tabsEl.hidden = !showRecents || !items.length;

    let activeBtnId = "libTabShelfBtn";
    for (const btn of document.querySelectorAll("[data-lib-tab]")) {
      const isSelected = btn.dataset.libTab === activeTab;
      btn.classList.toggle("is-active", isSelected);
      btn.setAttribute("aria-selected", String(isSelected));
      btn.setAttribute("tabindex", isSelected ? "0" : "-1");
      if (isSelected && btn.id) activeBtnId = btn.id;
    }
    if (grid) grid.setAttribute("aria-labelledby", activeBtnId);

    const hasUnsaved = showRecents && items.some((it) => it?.key && !isInShelf(it));
    if (dotEl) dotEl.hidden = !hasUnsaved;
  }

  _updateToolbarCount(count) {
    const elInfo = $("libStorageInfo");
    if (!elInfo) return;
    const n = Math.max(0, Number(count) || 0);
    this._lastVisibleCount = n;
    const countLabel = `${n} ${n === 1 ? "arquivo" : "arquivos"}`;
    const nearLimit = Boolean(this._nearStorageLimit);
    elInfo.textContent = nearLimit ? `${countLabel} · espaço quase cheio` : countLabel;
    elInfo.classList.toggle("is-warning", nearLimit);
  }


  renderShelf() { return renderShelfView(this); }
}
