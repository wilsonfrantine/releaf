/** Local bookshelf & offline document cache controller ("Estante"). */

import { getDeviceInfo, loadCloudPrefs } from "./cloud-sync.js";
import { downloadDriveFile } from "./gdrive-source.js";
import { clearNotesFolder } from "./markdown-vault.js";
import { downloadOneDriveFile } from "./onedrive-source.js";
import { getFileSource, resolveHandleFile } from "./sources.js";
import {
  applyAutoPromotion,
  initialShelfState,
  isInShelf,
  partitionShelfAndRecents,
  pickShelfSuggestionCandidate,
  selectRecentsMaintenance,
  sortEvictionCandidates,
  withShelfState,
} from "./shelf-policy.js";
import { LIB_TABS, LIB_VIEW_MODES, S, getDeviceMemoryProfile, saveLibraryPrefs } from "./state.js";
import {
  docKey,
  estimateStorageUsage,
  idbClearLibrary,
  idbClearTombstone,
  idbDeleteFileHandle,
  idbDeleteLibraryFile,
  idbDeleteLibraryMeta,
  idbGetLibraryMeta,
  idbHasFileHandle,
  idbHasLibraryFile,
  idbListLibraryMeta,
  idbLoadFileHandle,
  idbLoadLibraryFile,
  idbRecordTombstone,
  idbSaveFileHandle,
  idbSaveLibraryFile,
  idbSaveLibraryMeta,
  inferSourceKind,
  legacyDocKey,
  requestPersistentStorage,
  wipeAllReleafData,
} from "./storage.js";
import {
  $,
  clamp,
  classifyDocumentProfile,
  debounce,
  el,
  fmtSize,
  hideAppLoader,
  pickHomeGreeting,
  resolveDocumentProfile,
  showAppLoader,
  toast,
} from "./utils.js";

const DEFAULT_CACHE_MAX_BYTES = 500 * 1024 * 1024;
const MANUAL_CACHE_CONFIRM_BYTES = 100 * 1024 * 1024;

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

export function simulateLocalCacheImpact({
  items = [],
  neededBytes = 0,
  excludeKey = null,
  configuredCapBytes = DEFAULT_CACHE_MAX_BYTES,
  quotaBytes = 0,
  singleFileAutoCapBytes = 0,
} = {}) {
  const capBytes =
    quotaBytes > 0
      ? Math.min(configuredCapBytes, Math.floor(quotaBytes * 0.65))
      : configuredCapBytes;
  const need = Math.max(0, Number(neededBytes || 0));
  const fitsWithinBudget = need <= capBytes;
  const exceedsSingleAutoCap = Boolean(singleFileAutoCapBytes > 0 && need > singleFileAutoCapBytes);

  const list = Array.isArray(items) ? items : [];
  const usedBytes = list.reduce(
    (acc, it) => acc + (it?.hasFile && it.key !== excludeKey ? Number(it.size || 0) : 0),
    0
  );

  if (!fitsWithinBudget) {
    return {
      fitsInCap: false,
      fitsWithinBudget: false,
      exceedsSingleAutoCap,
      wouldEvict: false,
      evictedItems: [],
      evictedBytes: 0,
      neededBytes: need,
      capBytes,
    };
  }

  if (usedBytes + need <= capBytes) {
    return {
      fitsInCap: true,
      fitsWithinBudget: true,
      exceedsSingleAutoCap,
      wouldEvict: false,
      evictedItems: [],
      evictedBytes: 0,
      neededBytes: need,
      capBytes,
    };
  }

  // Itens fora da estante saem primeiro; depois os da estante (fixados offline nunca).
  const candidates = sortEvictionCandidates(
    list.filter((it) => it?.hasFile && !it.pinned && it.key !== excludeKey),
  );

  const evictedItems = [];
  let evictedBytes = 0;
  let remaining = usedBytes;
  for (const cand of candidates) {
    if (remaining + need <= capBytes) break;
    const sz = Number(cand.size || 0);
    evictedItems.push(cand);
    evictedBytes += sz;
    remaining -= sz;
  }

  return {
    fitsInCap: remaining + need <= capBytes,
    fitsWithinBudget: true,
    exceedsSingleAutoCap,
    wouldEvict: evictedItems.length > 0,
    evictedItems,
    evictedBytes,
    neededBytes: need,
    capBytes,
  };
}

export function filterAndSortLibraryItems(
  items = [],
  {
    format = "all",
    category = "all",
    onlyOffline = false,
    onlyWithNotes = false,
    onlyEditable = false,
    query = "",
    sortBy = "recent",
  } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || "").trim().toLowerCase();
  const filtered = list.filter((item) => {
    if (!item) return false;
    if (format && format !== "all" && item.kind !== format) return false;
    if (category && category !== "all" && resolveDocumentProfile(item) !== category) return false;
    if (onlyEditable && item.kind !== "md" && item.kind !== "txt") return false;
    if (onlyOffline && !(item.hasFile || item.hasHandle)) return false;
    if (onlyWithNotes) {
      const hasNotes = Number(item.annotCount || 0) > 0 || Boolean(String(item.docNote || "").trim());
      if (!hasNotes) return false;
    }
    if (q) {
      const hay = `${item.title || ""} ${item.author || ""} ${item.name || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  if (sortBy === "title") {
    sorted.sort((a, b) =>
      String(a.title || a.name || "").localeCompare(String(b.title || b.name || ""), "pt-BR", {
        sensitivity: "base",
      })
    );
  } else if (sortBy === "progress") {
    sorted.sort(
      (a, b) =>
        Number(b.progressPct || 0) - Number(a.progressPct || 0) ||
        Number(b.lastOpenedAt || 0) - Number(a.lastOpenedAt || 0)
    );
  } else {
    sorted.sort((a, b) => Number(b.lastOpenedAt || 0) - Number(a.lastOpenedAt || 0));
  }
  return sorted;
}

const COVER_THUMB_WIDTH = 400;
const COVER_THUMB_HEIGHT = 560;
const COVER_THUMB_QUALITY = 0.85;
const COVER_THUMB_VERSION = 2;

function imageUrlToThumb(
  src,
  maxW = COVER_THUMB_WIDTH,
  maxH = COVER_THUMB_HEIGHT,
  quality = COVER_THUMB_QUALITY,
) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(maxW / Math.max(1, img.width), maxH / Math.max(1, img.height), 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { alpha: false });
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function relativeTimeLabel(ts) {
  if (!ts) return "";
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "ontem";
  if (diffDays < 30) return `${diffDays}d`;
  return new Date(ts).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

export class LibraryController {
  constructor({
    onOpenFile,
    onRequestReopen,
    onRequestShelf,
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
      this.#flushProgress(doc, stats);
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

  async updateStorageBanner() {
    const elInfo = $("libStorageInfo");
    const elSettingsSummary = $("libSettingsStorageSummary");
    const est = await estimateStorageUsage();
    const cachedBytes = S.libraryItems.reduce((acc, it) => acc + (it.hasFile ? it.size || 0 : 0), 0);
    const pointerCount = S.libraryItems.filter((it) => it.hasHandle && !it.hasFile).length;
    const cloudCount = S.libraryItems.filter(
      (it) =>
        !it.hasFile &&
        !it.hasHandle &&
        Boolean(it.cloudAppFile || it.onedriveItemId || it.driveFileId),
    ).length;
    const budgetBytes = (Number(S.libraryPrefs.cacheMaxMb) || 500) * 1024 * 1024;
    const nearLimit = budgetBytes > 0 && cachedBytes / budgetBytes >= 0.85;
    this._nearStorageLimit = nearLimit;

    if (elInfo) {
      this.#updateToolbarCount(this._lastVisibleCount ?? S.libraryItems.length);
    }

    if (elSettingsSummary) {
      const detailParts = [];
      if (cachedBytes > 0) {
        detailParts.push(`${fmtSize(cachedBytes)} de ${fmtSize(budgetBytes)} usados offline`);
      } else if (est.usage > 0 && pointerCount === 0) {
        detailParts.push(`${fmtSize(est.usage)} usados por notas e capas`);
      }
      if (pointerCount > 0) {
        detailParts.push(`${pointerCount} ${pointerCount === 1 ? "aberto direto da pasta" : "abertos direto da pasta"}`);
      }
      if (cloudCount > 0) {
        detailParts.push(`${cloudCount} na nuvem`);
      }
      elSettingsSummary.textContent = detailParts.length
        ? detailParts.join(" · ")
        : "Nenhum arquivo salvo offline ainda.";
    }
  }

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

  async simulateEntryCacheImpact(neededBytes, excludeKey, { useAutoCap = false } = {}) {
    const est = await estimateStorageUsage();
    const configuredCapBytes =
      (Number(S.libraryPrefs.cacheMaxMb) || 0) * 1024 * 1024 || DEFAULT_CACHE_MAX_BYTES;
    const capForSingle = est.quota > 0
      ? Math.min(configuredCapBytes, Math.floor(est.quota * 0.65))
      : configuredCapBytes;
    const profileCap = getDeviceMemoryProfile().autoCacheSingleMaxBytes;
    const singleFileAutoCapBytes = useAutoCap
      ? Math.min(profileCap, Math.floor(capForSingle * 0.35))
      : 0;
    return simulateLocalCacheImpact({
      items: S.libraryItems,
      neededBytes,
      excludeKey,
      configuredCapBytes,
      quotaBytes: est.quota,
      singleFileAutoCapBytes,
    });
  }

  async #ensureAutoCacheSpace(neededBytes, excludeKey) {
    const impact = await this.simulateEntryCacheImpact(neededBytes, excludeKey, { useAutoCap: false });
    if (!impact.fitsInCap) {
      return { ok: false, evicted: 0 };
    }
    let evicted = 0;
    for (const cand of impact.evictedItems) {
      await idbDeleteLibraryFile(cand.key);
      await idbSaveLibraryMeta({ ...cand, hasFile: false });
      cand.hasFile = false;
      evicted++;
    }
    if (evicted > 0) {
      const names = impact.evictedItems
        .slice(0, 2)
        .map((it) => `“${it.title || it.name}”`)
        .join(", ");
      const more = evicted > 2 ? ` e mais ${evicted - 2}` : "";
      toast(
        `Liberamos espaço: removemos a cópia offline de ${names}${more}. Notas e progresso continuam salvos.`,
        5200,
      );
    }
    return { ok: true, evicted };
  }

  async saveEntryFileCache(key, file, { pinned = false } = {}) {
    if (!key || !file) return { ok: false, reason: "invalid" };
    const space = await this.#ensureAutoCacheSpace(file.size || 0, key);
    if (!space.ok) {
      return { ok: false, reason: "insufficient-space" };
    }
    const ok = await idbSaveLibraryFile(key, file);
    if (!ok) {
      return { ok: false, reason: "write-failed" };
    }
    requestPersistentStorage();
    const meta = (await idbGetLibraryMeta(key)) || S.libraryItems.find((it) => it.key === key);
    if (meta) {
      const nextMeta = { ...meta, hasFile: true, pinned: Boolean(pinned || meta.pinned) };
      const promoted = pinned ? applyAutoPromotion(nextMeta) : null;
      await idbSaveLibraryMeta(promoted || nextMeta);
      if (promoted) this.#announceAutoPromotion(promoted);
    }
    if (docKey(S.doc) === key) {
      this._currentHasFile = true;
      this._currentPinned = Boolean(pinned || meta?.pinned);
    }
    await this.refresh();
    await this.updateStorageBanner();
    return { ok: true, evicted: space.evicted };
  }

  async recordOpenedDocument(doc, { progressPct = 0, progressLabel = "", annotCount = 0 } = {}) {
    if (doc?.isBuiltInGuide) return { skippedBuiltInGuide: true, hasHandle: false, hasFile: false };
    const key = docKey(doc);
    if (!key) return { skippedLargePdf: false, hasHandle: false, hasFile: false };

    let existing = await idbGetLibraryMeta(key);
    if (!existing) {
      const legacy = legacyDocKey(doc);
      if (legacy && legacy !== key) {
        const oldMeta = await idbGetLibraryMeta(legacy);
        if (oldMeta) {
          existing = { ...oldMeta, key };
          if (await idbHasLibraryFile(legacy)) {
            const oldFile = await idbLoadLibraryFile(legacy);
            if (oldFile) {
              await idbSaveLibraryFile(key, oldFile);
            }
            await idbDeleteLibraryFile(legacy);
          }
          if (await idbHasFileHandle(legacy)) {
            const oldHandle = await idbLoadFileHandle(legacy);
            if (oldHandle) {
              await idbSaveFileHandle(key, oldHandle);
            }
            await idbDeleteFileHandle(legacy);
          }
          await idbDeleteLibraryMeta(legacy);
        }
      }
    }

    let coverDataUrl = existing?.coverDataUrl || null;
    let coverVersion = Number(existing?.coverVersion || 0);
    let coverUpgraded = false;
    const needsCoverUpgrade = Boolean(coverDataUrl) && coverVersion < COVER_THUMB_VERSION;
    if (!coverDataUrl || needsCoverUpgrade) {
      let freshCover = null;
      if (doc.isReflow && doc.coverUrl) {
        freshCover = await imageUrlToThumb(doc.coverUrl);
      } else if (!doc.isReflow && typeof doc.renderThumbnail === "function") {
        try {
          freshCover = await doc.renderThumbnail(1, COVER_THUMB_WIDTH, COVER_THUMB_QUALITY);
        } catch {
          freshCover = null;
        }
      }
      if (freshCover) {
        coverDataUrl = freshCover;
        coverVersion = COVER_THUMB_VERSION;
        if (needsCoverUpgrade) coverUpgraded = true;
      }
    }

    const fileSource = doc.file ? getFileSource(doc.file) : null;
    let hasHandle = await idbHasFileHandle(key);
    if (fileSource?.kind === "fs-file" && fileSource.handle) {
      const handleRec = {
        handle: fileSource.handle,
        kind: "fs-file",
        name: doc.name,
      };
      const savedHandle = await idbSaveFileHandle(key, handleRec);
      if (savedHandle) {
        hasHandle = true;
        this._handleCache.set(key, handleRec);
        requestPersistentStorage();
      }
    }

    let hasFile = await idbHasLibraryFile(key);
    let pinned = Boolean(existing?.pinned);

    // Avoid duplicating bytes on disk when a persistent local handle exists unless explicitly pinned.
    if (hasHandle && hasFile && !pinned) {
      await idbDeleteLibraryFile(key);
      hasFile = false;
    }

    let skippedOversized = false;
    let needsCacheConfirm = false;
    let cacheImpact = null;
    const budgetMb = Number(S.libraryPrefs.cacheMaxMb) || 500;

    if (!hasHandle && !hasFile && doc.file && S.libraryPrefs.autoSave) {
      const impact = await this.simulateEntryCacheImpact(doc.size || 0, key, { useAutoCap: true });
      const interactiveConfirm = typeof this.onConfirmCacheSave === "function";
      if (!impact.fitsInCap) {
        if ((doc.size || 0) > budgetMb * 1024 * 1024 || !impact.fitsWithinBudget) {
          skippedOversized = true;
        }
      } else if (interactiveConfirm && (impact.exceedsSingleAutoCap || impact.wouldEvict)) {
        needsCacheConfirm = true;
        cacheImpact = impact;
      } else {
        const space = await this.#ensureAutoCacheSpace(doc.size || 0, key);
        if (space.ok) {
          const ok = await idbSaveLibraryFile(key, doc.file);
          if (ok) {
            hasFile = true;
            requestPersistentStorage();
          }
        } else if ((doc.size || 0) > budgetMb * 1024 * 1024) {
          skippedOversized = true;
        }
      }
    }

    await idbClearTombstone("doc", key);

    const driveFileId =
      fileSource?.kind === "gdrive" && fileSource.driveFileId
        ? fileSource.driveFileId
        : existing?.driveFileId || null;
    const onedriveItemId =
      fileSource?.kind === "onedrive" && fileSource.onedriveItemId
        ? fileSource.onedriveItemId
        : existing?.onedriveItemId || null;
    const cloudAppFile = existing?.cloudAppFile || null;

    const currentDevice = getDeviceInfo();
    const hasLocalOrigin = hasHandle || hasFile || (!driveFileId && !onedriveItemId && !cloudAppFile);
    const originDeviceId = hasLocalOrigin
      ? currentDevice.id
      : existing?.originDeviceId || null;
    const originDeviceLabel = hasLocalOrigin
      ? currentDevice.label
      : existing?.originDeviceLabel || "";

    const sourceKind = inferSourceKind({
      hasHandle,
      cloudAppFile,
      onedriveItemId,
      driveFileId,
    });

    const hasOutline = Boolean(doc.outline?.length || existing?.hasOutline);
    const keepUserCategory =
      existing?.docCategorySource === "user" &&
      (existing?.docCategory === "reading" ||
        existing?.docCategory === "article" ||
        existing?.docCategory === "document");
    const docCategory = keepUserCategory
      ? existing.docCategory
      : classifyDocumentProfile({
          kind: doc.isReflow ? doc.kind : "pdf",
          name: doc.name,
          title: doc.title || doc.name,
          pageCount: doc.pageCount || 1,
          hasOutline,
        });
    const docCategorySource = keepUserCategory ? "user" : "auto";

    // Estante x Recentes: registros legados (sem o campo) contam como guardados.
    const shelfBase = existing
      ? {
          inShelf: isInShelf(existing),
          inShelfUpdatedAt: Number(existing.inShelfUpdatedAt || 0),
        }
      : initialShelfState({ showRecents: Boolean(S.libraryPrefs.showRecents) });

    let entry = {
      key,
      name: doc.name,
      title: doc.title || doc.name,
      author: doc.author || "",
      kind: doc.isReflow ? doc.kind : "pdf",
      formatLabel: doc.formatLabel || (doc.isReflow ? doc.kind.toUpperCase() : "PDF"),
      size: doc.size || 0,
      pageCount: doc.pageCount || 1,
      hasOutline,
      docCategory,
      docCategorySource,
      coverDataUrl,
      coverVersion: coverDataUrl ? coverVersion : 0,
      hasCloudCover: coverUpgraded ? false : Boolean(existing?.hasCloudCover),
      hasFile,
      hasHandle,
      sourceKind,
      driveFileId,
      onedriveItemId,
      cloudAppFile,
      originDeviceId,
      originDeviceLabel,
      mimeType: fileSource?.mimeType || doc.file?.type || existing?.mimeType || "",
      pinned,
      ...shelfBase,
      ...(existing?.shelfPromoteDeclined ? { shelfPromoteDeclined: true } : {}),
      ...(existing?.shelfSuggestionDismissed ? { shelfSuggestionDismissed: true } : {}),
      ...(existing?.docCategoryUpdatedAt
        ? { docCategoryUpdatedAt: Number(existing.docCategoryUpdatedAt) }
        : {}),
      progressPct: clamp(Math.round(progressPct || 0), 0, 100),
      progressLabel: progressLabel || (doc.isReflow ? `Cap. 1/${doc.pageCount}` : `1/${doc.pageCount}`),
      annotCount: annotCount || 0,
      ...(existing?.docNote || existing?.docNoteUpdatedAt
        ? {
            docNote: existing?.docNote || "",
            docNoteUpdatedAt: Number(existing?.docNoteUpdatedAt || 0),
          }
        : {}),
      lastOpenedAt: Date.now(),
    };

    const promoted = applyAutoPromotion(entry);
    if (promoted) entry = promoted;
    await idbSaveLibraryMeta(entry);
    this._lastOpenedKey = key;
    await this.refresh();
    this.onLibraryMutated?.();
    if (promoted) this.#announceAutoPromotion(entry);
    if (doc.file) {
      this.onDocumentOpened?.(entry, doc.file);
    }
    return { skippedOversized, needsCacheConfirm, cacheImpact, entryKey: key, budgetMb, hasFile, hasHandle };
  }

  updateDocumentProgress(doc, stats) {
    if (!doc || doc.isBuiltInGuide) return;
    this._debouncedProgress(doc, stats);
  }

  async #flushProgress(doc, { progressPct, progressLabel, annotCount } = {}) {
    const key = docKey(doc);
    if (!key) return;
    const existingIdx = S.libraryItems.findIndex((x) => x.key === key);
    const existing = existingIdx >= 0 ? S.libraryItems[existingIdx] : await idbGetLibraryMeta(key);
    if (!existing) return;

    const updated = {
      ...existing,
      progressPct: typeof progressPct === "number" ? clamp(Math.round(progressPct), 0, 100) : existing.progressPct,
      progressLabel: progressLabel ?? existing.progressLabel,
      annotCount: typeof annotCount === "number" ? annotCount : existing.annotCount,
      lastOpenedAt: Date.now(),
    };
    const promoted = applyAutoPromotion(updated);
    const toSave = promoted || updated;
    await idbSaveLibraryMeta(toSave);

    if (existingIdx >= 0) {
      S.libraryItems.splice(existingIdx, 1);
    }
    S.libraryItems.unshift(toSave);
    if (promoted) this.#announceAutoPromotion(toSave);

    if (S.showingHome) {
      this.renderShelf();
    }
    this.onLibraryMutated?.();
  }

  /** Guarda (ou tira) um item da estante por ação do usuário. Recentes continuam existindo. */
  async setInShelf(key, inShelf, { silent = false, declinePromotion = false } = {}) {
    if (!key) return false;
    const meta = (await idbGetLibraryMeta(key)) || S.libraryItems.find((x) => x.key === key);
    if (!meta) return false;
    if (isInShelf(meta) === Boolean(inShelf)) return true;
    const updated = {
      ...withShelfState(meta, inShelf),
      // Guardar manualmente limpa a recusa; recusar (Desfazer) impede nova promoção automática.
      shelfPromoteDeclined: inShelf ? false : declinePromotion || Boolean(meta.shelfPromoteDeclined),
    };
    await idbSaveLibraryMeta(updated);
    const idx = S.libraryItems.findIndex((x) => x.key === key);
    if (idx >= 0) S.libraryItems[idx] = updated;
    this.renderShelf();
    this.syncCurrentDocShelfUI();
    this.onLibraryMutated?.();
    if (!silent) {
      toast(inShelf ? "Guardado na estante ✓" : "Tirado da estante — continua em Recentes.", 2400);
    }
    if (inShelf && S.doc?.file && docKey(S.doc) === key) {
      this.onDocumentOpened?.(updated, S.doc.file);
    }
    return true;
  }

  #announceAutoPromotion(meta) {
    toast("Guardamos este item na sua estante, já que você trabalhou nele.", 5200, {
      actionLabel: "Desfazer",
      onAction: () => {
        // Desfazer não deve ser promovido de novo: fica fora da estante até nova ação do usuário.
        this.setInShelf(meta.key, false, { silent: true, declinePromotion: true });
      },
    });
  }

  /**
   * Mantém Recentes enxutos (30 itens / 60 dias). Engajados (notas, fichamento, fixados)
   * são promovidos à estante em vez de expirar. Não gera tombstone: não apaga em outros aparelhos.
   */
  async pruneRecents({ now = Date.now() } = {}) {
    if (!S.libraryPrefs.showRecents) return { expired: 0, promoted: 0 };
    const items = await idbListLibraryMeta();
    const { expire, promote } = selectRecentsMaintenance(items, {
      now,
      protectKey: docKey(S.doc) || null,
    });
    for (const item of promote) await idbSaveLibraryMeta(item);
    for (const item of expire) {
      await Promise.all([
        idbDeleteLibraryMeta(item.key),
        idbDeleteLibraryFile(item.key),
        idbDeleteFileHandle(item.key),
      ]);
    }
    if (promote.length || expire.length) await this.refresh();
    return { expired: expire.length, promoted: promote.length };
  }

  updateDocumentNote(doc, text, updatedAt) {
    const key = docKey(doc);
    if (!key) return;
    const idx = S.libraryItems.findIndex((x) => x.key === key);
    if (idx >= 0) {
      let nextItem = {
        ...S.libraryItems[idx],
        docNote: String(text || ""),
        docNoteUpdatedAt: Number(updatedAt || Date.now()),
      };
      const promoted = applyAutoPromotion(nextItem);
      if (promoted) {
        nextItem = promoted;
        idbSaveLibraryMeta(nextItem).catch(() => {});
        this.#announceAutoPromotion(nextItem);
      }
      S.libraryItems[idx] = nextItem;
      if (S.showingHome) {
        this.renderShelf();
      }
    }
    this.onLibraryMutated?.();
  }

  #needsPickerToReopen(item) {
    if (!item) return true;
    const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
    return !item.hasHandle && !hasCloud;
  }

  async requestFreeEntrySpace(item, { confirmIfNeedsPicker = true } = {}) {
    if (!item?.hasFile) return;
    if (confirmIfNeedsPicker && this.#needsPickerToReopen(item) && $("recentRemoveModal")) {
      this.openRemoveModal(item, { freeOnly: true });
      return;
    }
    await this.freeEntrySpace(item);
  }

  async togglePinCurrentDoc({ confirmFree = true } = {}) {
    if (!S.doc) return;
    const key = docKey(S.doc);
    if (!key) return;
    const existing = await idbGetLibraryMeta(key);
    const hasFile = await idbHasLibraryFile(key);

    if (hasFile && existing?.pinned) {
      await this.requestFreeEntrySpace(existing, { confirmIfNeedsPicker: confirmFree });
      return;
    }

    if (hasFile && !existing?.pinned) {
      requestPersistentStorage();
      if (existing) {
        const pinnedMeta = { ...existing, hasFile: true, pinned: true };
        const promoted = applyAutoPromotion(pinnedMeta);
        await idbSaveLibraryMeta(promoted || pinnedMeta);
        if (promoted) this.#announceAutoPromotion(promoted);
      }
      this._currentHasFile = true;
      this._currentPinned = true;
      await this.refresh();
      toast("Marcado como sempre disponível ✓", 2400);
      return;
    }

    if (!S.doc.file) return;
    const file = S.doc.file;
    const impact = await this.simulateEntryCacheImpact(file.size || 0, key, { useAutoCap: false });
    if (!impact.fitsInCap) {
      toast(`Esse arquivo é maior que o espaço reservado (${fmtSize(impact.capBytes)}).`, 5500, {
        actionLabel: "Ajustar limite",
        onAction: () => this.openStorageSettings(),
      });
      return;
    }
    if (
      typeof this.onConfirmCacheSave === "function" &&
      ((file.size || 0) > MANUAL_CACHE_CONFIRM_BYTES || impact.wouldEvict)
    ) {
      const okConfirm = await this.onConfirmCacheSave({
        meta: existing || { key, name: S.doc.name, title: S.doc.title, size: file.size },
        file,
        impact,
        mode: "pin",
      });
      if (!okConfirm) return;
    }
    const saved = await this.saveEntryFileCache(key, file, { pinned: true });
    if (!saved.ok) {
      toast("Faltou espaço neste aparelho para salvar a cópia offline.", 4800, {
        actionLabel: "Ajustar limite",
        onAction: () => this.openStorageSettings(),
      });
      return;
    }
    toast("Salvo como sempre disponível ✓", 2400);
  }

  #getCloudCandidates(meta) {
    const raw = [];
    if (meta?.cloudAppFile?.provider && (meta.cloudAppFile.itemId || meta.cloudAppFile.path)) {
      raw.push({
        provider: meta.cloudAppFile.provider,
        itemId: meta.cloudAppFile.itemId || `path:${meta.cloudAppFile.path}`,
        isAppLibrary: true,
      });
    }
    if (meta?.onedriveItemId) {
      raw.push({ provider: "onedrive", itemId: meta.onedriveItemId, isAppLibrary: false });
    }
    if (meta?.driveFileId) {
      raw.push({ provider: "gdrive", itemId: meta.driveFileId, isAppLibrary: false });
    }
    const active = loadCloudPrefs().activeProvider;
    if (active === "onedrive" || active === "gdrive") {
      raw.sort((a, b) => (a.provider === active ? -1 : b.provider === active ? 1 : 0));
    }
    const seen = new Set();
    return raw.filter((c) => {
      const k = `${c.provider}:${c.itemId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  async #downloadFromCloudCandidates(meta) {
    const candidates = this.#getCloudCandidates(meta);
    if (!candidates.length) return { attempted: false, res: null, providerLabel: "" };

    let lastRes = null;
    let lastProviderLabel = "";
    for (const cand of candidates) {
      const providerLabel = cand.provider === "onedrive" ? "OneDrive" : "Google Drive";
      lastProviderLabel = providerLabel;
      showAppLoader(`Baixando do ${providerLabel}…`, 90);
      try {
        const res =
          cand.provider === "gdrive"
            ? await downloadDriveFile(cand.itemId, { name: meta.name, mimeType: meta.mimeType })
            : await downloadOneDriveFile(cand.itemId, { name: meta.name, mimeType: meta.mimeType });
        if (res.ok && res.file) {
          return { attempted: true, res, providerLabel };
        }
        lastRes = res;
      } finally {
        hideAppLoader();
      }
    }
    return { attempted: true, res: lastRes, providerLabel: lastProviderLabel };
  }

  async openLibraryEntry(key, { action = "read" } = {}) {
    const cachedMeta = S.libraryItems.find((it) => it.key === key);
    const cachedHandle = this._handleCache.get(key) || null;
    let meta = cachedMeta || (await idbGetLibraryMeta(key));
    if (!meta) return;

    // 1. Try persistent local handle first if file isn't explicitly cached offline
    if ((meta.hasHandle || cachedHandle) && !meta.hasFile) {
      const handleRec = cachedHandle || (await idbLoadFileHandle(key));
      if (handleRec) {
        this._handleCache.set(key, handleRec);
        const resolved = await resolveHandleFile(handleRec, { prompt: true });
        if (resolved.ok && resolved.file) {
          this.closeModal({ openingFile: true });
          await this.onOpenFile?.(resolved.file, { expectedMeta: meta, action });
          return;
        }
        if (resolved.reason === "not-found") {
          this._handleCache.delete(key);
          await idbDeleteFileHandle(key);
          const nextMeta = { ...meta, hasHandle: false };
          nextMeta.sourceKind = inferSourceKind(nextMeta);
          await idbSaveLibraryMeta(nextMeta);
          meta = nextMeta;
          await this.refresh();
          if (!this.#getCloudCandidates(meta).length) {
            this.closeModal();
            toast(
              `Não achamos "${meta.name}" onde ele estava antes. Escolha o arquivo novamente para continuar da mesma página.`,
              3800,
            );
            this.onRequestReopen?.(meta);
            return;
          }
        } else {
          this.closeModal();
          if (typeof this.onRequestHandlePermission === "function") {
            const retryFile = await this.onRequestHandlePermission(meta, handleRec);
            if (retryFile) {
              await this.onOpenFile?.(retryFile, { expectedMeta: meta, action });
            }
            return;
          }
          toast(
            `O navegador precisa da sua autorização para abrir "${meta.name}". Toque no livro novamente para permitir o acesso.`,
            3600,
          );
          return;
        }
      } else {
        this._handleCache.delete(key);
        const nextMeta = { ...meta, hasHandle: false };
        nextMeta.sourceKind = inferSourceKind(nextMeta);
        await idbSaveLibraryMeta(nextMeta);
        meta = nextMeta;
        await this.refresh();
      }
    }

    // 2. Try local IndexedDB cache (mobile / Safari / pinned offline)
    if (meta.hasFile) {
      showAppLoader("Carregando da biblioteca…", 90);
      try {
        const file = await idbLoadLibraryFile(key);
        if (file) {
          this.closeModal({ openingFile: true });
          await this.onOpenFile?.(file, { expectedMeta: meta, action });
          return;
        }
      } finally {
        hideAppLoader();
      }
    }

    // 3. Try cloud pointers (Shared Cloud Library -> OneDrive -> Google Drive fallback)
    const cloudAttempt = await this.#downloadFromCloudCandidates(meta);
    if (cloudAttempt.attempted) {
      const { res, providerLabel } = cloudAttempt;
      if (res?.ok && res.file) {
        this.closeModal({ openingFile: true });
        await this.onOpenFile?.(res.file, { expectedMeta: meta, action });
        return;
      }
      this.closeModal();
      if (res?.reason === "offline") {
        toast(`Sem conexão para baixar "${meta.name}" do ${providerLabel} agora.`, 3600);
      } else if (res?.reason === "session-expired") {
        toast(`Por segurança, o ${providerLabel} pede para confirmar seu acesso novamente. Suas notas aqui continuam seguras.`, 4600);
      } else if (res?.reason === "unconfigured") {
        toast(`Conecte o ${providerLabel} no botão da nuvem para abrir "${meta.name}".`, 3600);
      } else if (res?.reason === "not-found") {
        toast(`Não encontramos "${meta.name}" no ${providerLabel}.`, 3600);
      } else {
        toast(`Não conseguimos abrir "${meta.name}" do ${providerLabel} agora. Tente novamente em instantes.`, 3600);
      }
      return;
    }

    this.closeModal();
    const curDevice = getDeviceInfo();
    if (meta.originDeviceId && meta.originDeviceId !== curDevice.id) {
      toast(
        `"${meta.name}" está salvo apenas em outro dispositivo. Suas notas estão sincronizadas — envie o livro para a nuvem no dispositivo original ou vincule uma cópia aqui.`,
        4600,
      );
    } else {
      toast(
        `Suas notas e progresso de "${meta.name}" estão salvos, mas o arquivo não está disponível neste dispositivo. Selecione-o para continuar lendo.`,
        3600,
      );
    }
    this.onRequestReopen?.(meta);
  }

  async toggleEntryFileCache(meta, { confirmFree = true } = {}) {
    if (meta.hasFile && meta.pinned) {
      await this.requestFreeEntrySpace(meta, { confirmIfNeedsPicker: confirmFree });
      return;
    }

    if (meta.hasFile && !meta.pinned) {
      requestPersistentStorage();
      await idbSaveLibraryMeta({ ...meta, hasFile: true, pinned: true });
      await this.refresh();
      await this.updateStorageBanner();
      toast("Marcado como sempre disponível ✓", 2400);
      return;
    }

    if (docKey(S.doc) === meta.key && S.doc?.file) {
      await this.togglePinCurrentDoc();
      await this.updateStorageBanner();
      return;
    }

    if (meta.hasHandle) {
      const handleRec = await idbLoadFileHandle(meta.key);
      if (handleRec) {
        const resolved = await resolveHandleFile(handleRec, { prompt: true });
        if (resolved.ok && resolved.file) {
          const impact = await this.simulateEntryCacheImpact(resolved.file.size || 0, meta.key, {
            useAutoCap: false,
          });
          if (!impact.fitsInCap) {
            toast(`Esse arquivo é maior que o espaço reservado (${fmtSize(impact.capBytes)}).`, 5500, {
              actionLabel: "Ajustar limite",
              onAction: () => this.openStorageSettings(),
            });
            return;
          }
          if (
            typeof this.onConfirmCacheSave === "function" &&
            ((resolved.file.size || 0) > MANUAL_CACHE_CONFIRM_BYTES || impact.wouldEvict)
          ) {
            const okConfirm = await this.onConfirmCacheSave({
              meta,
              file: resolved.file,
              impact,
              mode: "pin",
            });
            if (!okConfirm) return;
          }
          const saved = await this.saveEntryFileCache(meta.key, resolved.file, { pinned: true });
          if (saved.ok) {
            toast("Salvo como sempre disponível ✓", 2400);
            return;
          }
        }
      }
    }

    const cloudAttempt = await this.#downloadFromCloudCandidates(meta);
    if (cloudAttempt.attempted) {
      const { res, providerLabel } = cloudAttempt;
      if (res?.ok && res.file) {
        const impact = await this.simulateEntryCacheImpact(res.file.size || 0, meta.key, {
          useAutoCap: false,
        });
        if (!impact.fitsInCap) {
          toast(`Esse arquivo é maior que o espaço reservado (${fmtSize(impact.capBytes)}).`, 5500, {
            actionLabel: "Ajustar limite",
            onAction: () => this.openStorageSettings(),
          });
          return;
        }
        if (
          typeof this.onConfirmCacheSave === "function" &&
          ((res.file.size || 0) > MANUAL_CACHE_CONFIRM_BYTES || impact.wouldEvict)
        ) {
          const okConfirm = await this.onConfirmCacheSave({
            meta,
            file: res.file,
            impact,
            mode: "pin",
          });
          if (!okConfirm) return;
        }
        const saved = await this.saveEntryFileCache(meta.key, res.file, { pinned: true });
        if (saved.ok) {
          toast("Salvo como sempre disponível ✓", 2400);
          return;
        }
        toast("Faltou espaço neste aparelho para salvar a cópia offline.", 4800, {
          actionLabel: "Ajustar limite",
          onAction: () => this.openStorageSettings(),
        });
        return;
      }
      toast(
        res?.reason === "offline"
          ? `Sem internet para baixar "${meta.name}" do ${providerLabel}.`
          : `Não foi possível baixar "${meta.name}" do ${providerLabel}.`,
        3200,
      );
      return;
    }

    this.closeModal();
    toast(`Selecione "${meta.name}" para salvar uma cópia no aparelho.`, 3200);
    this.onRequestReopen?.(meta);
  }

  async deleteLibraryEntry(key) {
    this._handleCache.delete(key);
    await idbRecordTombstone("doc", key);
    await Promise.all([
      idbDeleteLibraryMeta(key),
      idbDeleteLibraryFile(key),
      idbDeleteFileHandle(key),
    ]);
    await this.refresh();
    await this.updateStorageBanner();
    this.onLibraryMutated?.();
    toast("Removido da biblioteca.", 1800);
  }

  #describeItemLocation(item) {
    const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
    const cloudProvider =
      item.cloudAppFile?.provider === "onedrive" || (!item.cloudAppFile && item.onedriveItemId)
        ? "OneDrive"
        : "Google Drive";
    const curDevice = getDeviceInfo();
    const isRemoteOnly =
      !hasCloud &&
      !item.hasFile &&
      !item.hasHandle &&
      Boolean(item.originDeviceId && item.originDeviceId !== curDevice.id);

    const parts = [];
    if (item.hasFile) {
      parts.push(
        item.pinned
          ? `Fixado offline neste dispositivo (${fmtSize(item.size)})`
          : `Em cache neste dispositivo (${fmtSize(item.size)})`,
      );
    } else if (item.hasHandle) {
      parts.push("Aberto direto da pasta neste dispositivo");
    }
    if (hasCloud) {
      parts.push(item.cloudAppFile ? `Na biblioteca da nuvem (${cloudProvider})` : `Na nuvem (${cloudProvider})`);
    }
    if (!parts.length) {
      parts.push(
        isRemoteOnly
          ? "Arquivo em outro dispositivo · apenas notas sincronizadas"
          : "Apenas notas e progresso salvos neste dispositivo",
      );
    }
    return parts.join(" · ");
  }

  openContextMenu(item, { anchorEl = null, clientX = null, clientY = null } = {}) {
    const menu = $("bookContextMenu");
    if (!menu || !item) return;

    this._contextMenuItem = item;
    const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
    const activeProvider = loadCloudPrefs().activeProvider;
    const canCloudUpload =
      (activeProvider === "onedrive" || activeProvider === "gdrive") &&
      !hasCloud &&
      (item.hasFile || item.hasHandle);
    const canPinOffline = !(item.hasFile && item.pinned) && (item.hasFile || item.hasHandle || hasCloud);

    if ($("bookCtxTitle")) $("bookCtxTitle").textContent = item.title || item.name || "";
    if ($("bookCtxStatus")) $("bookCtxStatus").textContent = this.#describeItemLocation(item);
    if ($("bookCtxOpenLabel")) {
      $("bookCtxOpenLabel").textContent = !item.hasFile && !item.hasHandle && hasCloud ? "Baixar e abrir" : "Abrir";
    }
    if ($("bookCtxToggleShelfBtn")) {
      const showRecents = Boolean(S.libraryPrefs.showRecents);
      const inShelf = isInShelf(item);
      $("bookCtxToggleShelfBtn").hidden = !showRecents;
      if ($("bookCtxToggleShelfLabel")) {
        $("bookCtxToggleShelfLabel").textContent = inShelf ? "Tirar da estante" : "Guardar na estante";
      }
    }
    if ($("bookCtxDeleteLabel")) {
      $("bookCtxDeleteLabel").textContent = S.libraryPrefs.showRecents
        ? "Apagar dos registros"
        : "Tirar da estante";
    }
    const profile = resolveDocumentProfile(item);
    document.querySelectorAll("[data-book-ctx-cat]").forEach((btn) => {
      const active = btn.dataset.bookCtxCat === profile;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const pinBtn = $("bookCtxPinBtn");
    if (pinBtn) {
      pinBtn.hidden = !canPinOffline;
      if ($("bookCtxPinLabel")) {
        $("bookCtxPinLabel").textContent = item.hasFile
          ? "Manter sempre offline"
          : hasCloud
            ? `Baixar e fixar offline (${fmtSize(item.size)})`
            : `Salvar cópia offline (${fmtSize(item.size)})`;
      }
    }
    const upBtn = $("bookCtxUploadCloudBtn");
    if (upBtn) {
      upBtn.hidden = !canCloudUpload;
      if ($("bookCtxUploadCloudLabel")) {
        $("bookCtxUploadCloudLabel").textContent = `Enviar para a nuvem (${fmtSize(item.size)})`;
      }
    }
    const rmCloudBtn = $("bookCtxRemoveCloudBtn");
    if (rmCloudBtn) rmCloudBtn.hidden = !item.cloudAppFile;
    const freeBtn = $("bookCtxFreeSpaceBtn");
    if (freeBtn) {
      freeBtn.hidden = !item.hasFile;
      if ($("bookCtxFreeSpaceLabel")) {
        $("bookCtxFreeSpaceLabel").textContent = `Liberar espaço (${fmtSize(item.size)})`;
      }
    }
    const isPdf = (item.kind || "pdf") === "pdf";
    const hasAnnots = Number(item.annotCount || 0) > 0;
    const hasDocNote = Boolean(String(item.docNote || "").trim());
    const expMdBtn = $("bookCtxExportMdBtn");
    if (expMdBtn) expMdBtn.hidden = !(hasAnnots || hasDocNote);
    const expPdfBtn = $("bookCtxExportPdfBtn");
    if (expPdfBtn) expPdfBtn.hidden = !(isPdf && hasAnnots);
    const pdfTools = $("bookCtxPdfTools");
    if (pdfTools) {
      pdfTools.hidden = !isPdf;
      pdfTools.open = false;
    }

    menu.hidden = false;
    menu.scrollTop = 0;
    const mw = menu.offsetWidth || 248;
    const mh = menu.offsetHeight || 220;
    const vw = globalThis.window?.innerWidth || 1024;
    const vh = globalThis.window?.innerHeight || 768;

    let x = 12;
    let y = 12;
    if (typeof clientX === "number" && typeof clientY === "number") {
      x = clientX;
      y = clientY;
    } else if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
      const rect = anchorEl.getBoundingClientRect();
      x = rect.right - mw;
      y = rect.bottom + 6;
      if (y + mh > vh - 12) {
        y = rect.top - mh - 6;
      }
    }
    x = clamp(x, 10, Math.max(10, vw - mw - 10));
    y = clamp(y, 10, Math.max(10, vh - mh - 10));
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;
  }

  closeContextMenu() {
    this._contextMenuItem = null;
    const menu = $("bookContextMenu");
    if (menu) menu.hidden = true;
  }

  openRemoveModal(item, { freeOnly = false, deleteOnly = false } = {}) {
    const modal = $("recentRemoveModal");
    if (!modal || !item) return;
    this.closeContextMenu();
    this._pendingRemoveItem = item;
    this._confirmMode = freeOnly ? "free" : deleteOnly ? "delete" : "both";

    const titleEl = $("recentRemoveTitle");
    const docEl = $("recentRemoveDocName");
    const hintEl = $("recentRemoveHint");
    const freeBtn = $("recentFreeSpaceBtn");
    const delBtn = $("recentDeleteBtn");
    const cancelBtn = $("recentRemoveCancelBtn");

    if (docEl) docEl.textContent = item.title || item.name || "";
    if (cancelBtn) cancelBtn.textContent = "Cancelar";

    if (freeOnly) {
      if (titleEl) titleEl.textContent = "Liberar espaço neste dispositivo?";
      if (hintEl) {
        hintEl.textContent =
          "O arquivo sairá do armazenamento do navegador e será necessário selecioná-lo novamente para ler. Suas notas, favoritos e progresso continuam salvos.";
      }
      if (freeBtn) {
        freeBtn.textContent = `Liberar espaço (${fmtSize(item.size)})`;
        freeBtn.hidden = !item.hasFile;
      }
      if (delBtn) delBtn.hidden = true;
    } else if (deleteOnly) {
      if (titleEl) titleEl.textContent = "Tirar livro da estante?";
      if (hintEl) {
        hintEl.textContent =
          "O livro sairá da estante neste dispositivo e na nuvem sincronizada. Suas anotações salvas continuam preservadas.";
      }
      if (freeBtn) freeBtn.hidden = true;
      if (delBtn) {
        delBtn.textContent = "Tirar da estante";
        delBtn.hidden = false;
      }
    } else {
      if (titleEl) titleEl.textContent = "Liberar ou remover";
      if (hintEl) {
        hintEl.textContent = item.hasFile
          ? "Você pode liberar espaço mantendo suas notas, ou tirar o livro da estante."
          : "Deseja tirar este livro da estante?";
      }
      if (freeBtn) {
        freeBtn.textContent = `Liberar espaço (${fmtSize(item.size)})`;
        freeBtn.hidden = !item.hasFile;
      }
      if (delBtn) {
        delBtn.textContent = "Tirar da estante";
        delBtn.hidden = false;
      }
    }

    modal.hidden = false;
    requestAnimationFrame(() => $("recentRemoveCancelBtn")?.focus());
  }

  closeRemoveModal() {
    this._pendingRemoveItem = null;
    this._confirmMode = null;
    const modal = $("recentRemoveModal");
    if (modal) modal.hidden = true;
  }

  async freeEntrySpace(meta) {
    await idbDeleteLibraryFile(meta.key);
    await idbSaveLibraryMeta({ ...meta, hasFile: false, pinned: false });
    await this.refresh();
    await this.updateStorageBanner();
    toast(
      meta.hasHandle
        ? "Cópia removida — o livro continua ligado à sua pasta e suas notas foram preservadas."
        : "Espaço liberado — o livro e suas notas continuam na estante.",
      2800,
    );
  }

  async clearRecentCache() {
    const targets = S.libraryItems.filter((it) => it.hasFile && !it.pinned);
    if (!targets.length) {
      toast("Não há cópias recentes temporárias para liberar.", 2200);
      return { cleared: 0, freedBytes: 0 };
    }
    let freedBytes = 0;
    for (const item of targets) {
      await idbDeleteLibraryFile(item.key);
      await idbSaveLibraryMeta({ ...item, hasFile: false, pinned: false });
      freedBytes += item.size || 0;
    }
    await this.refresh();
    await this.updateStorageBanner();
    toast(
      `Espaço recente liberado (${fmtSize(freedBytes)}) — livros fixados e notas mantidos.`,
      2800,
    );
    return { cleared: targets.length, freedBytes };
  }

  #buildAvailabilityIcon(avail) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    if (avail === "pinned") {
      svg.innerHTML =
        `<circle cx="10" cy="10" r="7.6" fill="currentColor" stroke="none"/>` +
        `<path d="M6.8 10.2 9 12.4 13.4 7.8" fill="none" stroke="var(--bg-surface)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
      return svg;
    }
    if (avail === "available") {
      svg.innerHTML =
        `<circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
        `<path d="M6.9 10.2 9 12.3 13.2 7.9" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`;
      return svg;
    }
    if (avail === "cloud") {
      svg.innerHTML =
        `<path d="M5.6 15.2h8.9a3.1 3.1 0 0 0 .5-6.16A4.5 4.5 0 0 0 6 7.6 3.3 3.3 0 0 0 5.6 15.2Z" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>` +
        `<path d="M10 9.4v3.8M8.3 11.7 10 13.4l1.7-1.7" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>`;
      return svg;
    }
    svg.innerHTML =
      `<path d="M5.5 3.6h6.4l3.1 3.1v9.7a1.2 1.2 0 0 1-1.2 1.2H5.5a1.2 1.2 0 0 1-1.2-1.2V4.8a1.2 1.2 0 0 1 1.2-1.2Z" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>` +
      `<path d="M7.4 10.2h5.2M7.4 13h3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`;
    return svg;
  }

  #buildMoreDotsIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML =
      `<circle cx="10" cy="4.6" r="1.5" fill="currentColor" stroke="none"/>` +
      `<circle cx="10" cy="10" r="1.5" fill="currentColor" stroke="none"/>` +
      `<circle cx="10" cy="15.4" r="1.5" fill="currentColor" stroke="none"/>`;
    return svg;
  }

  #buildCoverNode(item) {
    const kind = item.kind || "pdf";
    const wrap = el("div", "lib-cover");
    wrap.dataset.kind = kind;
    if (item.coverDataUrl) {
      const img = document.createElement("img");
      img.src = item.coverDataUrl;
      img.alt = "";
      img.loading = "lazy";
      wrap.appendChild(img);
    } else {
      wrap.classList.add("has-placeholder");
      const iconFmt = ["pdf", "epub", "md", "txt"].includes(kind) ? kind : "txt";
      const ph = el("div", "cover-placeholder");
      ph.dataset.kind = iconFmt;
      const svgNs = "http://www.w3.org/2000/svg";
      const brandSvg = document.createElementNS(svgNs, "svg");
      brandSvg.setAttribute("class", "brand-glyph cover-ph-brand");
      brandSvg.setAttribute("viewBox", "24 82 143 143");
      brandSvg.setAttribute("aria-hidden", "true");
      const pFront = document.createElementNS(svgNs, "path");
      pFront.setAttribute("class", "logo-plane-front");
      pFront.setAttribute("d", "M 162.15151,87.384024 43.798318,205.73722 l 48.311349,-0.007 c 40.553123,0 69.927573,-29.94601 69.927643,-70.47572 z");
      const pBack = document.createElementNS(svgNs, "path");
      pBack.setAttribute("class", "logo-plane-back");
      pBack.setAttribute("d", "M 43.798728,205.73722 162.15192,87.384024 l -48.31135,0.0067 c -40.553122,1.5e-5 -69.927569,29.946036 -69.927549,70.475826 z");
      const pVein = document.createElementNS(svgNs, "path");
      pVein.setAttribute("class", "logo-vein-nib");
      pVein.setAttribute("d", "m 145.38787,104.14766 -88.70468,80.77574 -12.8842,17.83999 -11.398151,6.44236 -3.468692,11.39764 c 0,0 7.974849,-2.35545 11.397635,-3.46869 l 6.442627,-11.39789 17.839724,-12.88447 z");
      brandSvg.append(pFront, pBack, pVein);

      const fmtTag = el("span", "cover-ph-tag", item.formatLabel || iconFmt.toUpperCase());
      fmtTag.dataset.kind = iconFmt;
      const lines = el("div", "cover-ph-lines");
      lines.setAttribute("aria-hidden", "true");
      lines.append(el("span"), el("span"), el("span"), el("span"));
      ph.append(lines, brandSvg, fmtTag);
      wrap.appendChild(ph);
    }
    const badge = el("span", "lib-fmt-badge", item.formatLabel || "PDF");
    badge.dataset.kind = kind;
    wrap.appendChild(badge);
    return wrap;
  }

  #getActiveTab() {
    if (!S.libraryPrefs.showRecents) return "shelf";
    return LIB_TABS.includes(S.libraryPrefs.activeTab) ? S.libraryPrefs.activeTab : "shelf";
  }

  #setActiveTab(tab, { persist = true, focus = false } = {}) {
    const next = !S.libraryPrefs.showRecents || !LIB_TABS.includes(tab) ? "shelf" : tab;
    if (persist) {
      S.libraryPrefs.activeTab = next;
      saveLibraryPrefs(S.libraryPrefs);
    }
    this.#syncTabsUI(S.libraryItems);
    if (focus) {
      document.querySelector(`[data-lib-tab="${next}"]`)?.focus();
    }
    this.renderShelf();
  }

  #syncTabsUI(items = []) {
    const tabsEl = $("libTabs");
    const dotEl = $("libRecentsDot");
    const grid = $("libGrid");
    const showRecents = Boolean(S.libraryPrefs.showRecents);
    const activeTab = this.#getActiveTab();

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

  #updateToolbarCount(count) {
    const elInfo = $("libStorageInfo");
    if (!elInfo) return;
    const n = Math.max(0, Number(count) || 0);
    this._lastVisibleCount = n;
    const countLabel = `${n} ${n === 1 ? "arquivo" : "arquivos"}`;
    const nearLimit = Boolean(this._nearStorageLimit);
    elInfo.textContent = nearLimit ? `${countLabel} · espaço quase cheio` : countLabel;
    elInfo.classList.toggle("is-warning", nearLimit);
  }

  #renderHomeGreeting({ hasItems = false } = {}) {
    const titleEl = $("homeGreeting");
    const subEl = $("homeGreetingSub");
    if (titleEl) {
      if (hasItems) {
        if (!this._sessionGreetingShelf) {
          this._sessionGreetingShelf = pickHomeGreeting({ hasItems: true });
        }
        titleEl.textContent = this._sessionGreetingShelf;
      } else {
        if (!this._sessionGreetingEmpty) {
          this._sessionGreetingEmpty = pickHomeGreeting({ hasItems: false });
        }
        titleEl.textContent = this._sessionGreetingEmpty;
      }
    }
    if (subEl) {
      subEl.textContent = hasItems
        ? "Seus arquivos e leituras, prontos neste aparelho."
        : "Traga um livro, artigo ou documento para ler com calma, sem distrações.";
      subEl.hidden = false;
    }
  }

  #renderShelfSuggestion(items) {
    const banner = $("homeShelfSuggestBanner");
    const titleEl = $("homeShelfSuggestTitle");
    if (!banner) return;
    if (!items?.length) {
      this._suggestedKey = null;
      banner.hidden = true;
      return;
    }
    const candidate = pickShelfSuggestionCandidate(items, {
      preferredKey: this._lastOpenedKey || null,
    });
    if (!candidate) {
      this._suggestedKey = null;
      banner.hidden = true;
      return;
    }
    this._suggestedKey = candidate.item.key;
    if (titleEl) {
      titleEl.textContent = `“${candidate.item.title || candidate.item.name || ""}”`;
    }
    banner.hidden = false;
  }

  #buildLibraryCard(item, viewMode, currentKey, { isOngoing = false, showSaveAction = false } = {}) {
      const isCurrent = Boolean(currentKey && currentKey === item.key);
      const isReadingDone = resolveDocumentProfile(item) === "reading" && (item.progressPct || 0) >= 100;
      const showOngoing = Boolean(isOngoing && !isReadingDone);
      const card = el(
        "article",
        `lib-card${isCurrent ? " is-current-doc" : ""}${showOngoing ? " is-ongoing-reading" : ""}${item.hasFile ? " is-offline" : ""}`,
      );
      const openBtn = el("button", "lib-card-main");
      openBtn.type = "button";
      const docTitle = item.title || item.name;

      let holdTimer = null;
      let holdTriggered = false;
      let downX = 0;
      let downY = 0;
      const clearHold = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
      };

      openBtn.addEventListener("pointerdown", (e) => {
        if (e.pointerType !== "touch") return;
        holdTriggered = false;
        downX = e.clientX;
        downY = e.clientY;
        clearHold();
        holdTimer = setTimeout(() => {
          holdTimer = null;
          holdTriggered = true;
          this.openContextMenu(item, { clientX: downX, clientY: downY });
        }, 480);
      });
      openBtn.addEventListener("pointermove", (e) => {
        if (!holdTimer) return;
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 10) clearHold();
      });
      openBtn.addEventListener("pointerup", clearHold);
      openBtn.addEventListener("pointercancel", clearHold);

      openBtn.addEventListener("click", (e) => {
        if (holdTriggered) {
          e.preventDefault();
          holdTriggered = false;
          return;
        }
        this.openLibraryEntry(item.key);
      });

      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        clearHold();
        this.openContextMenu(item, { clientX: e.clientX, clientY: e.clientY });
      });

      const cover = this.#buildCoverNode(item);
      if (isReadingDone && viewMode !== "list") {
        cover.appendChild(el("span", "lib-done-badge", "Lido ✓"));
      } else if (showOngoing && viewMode !== "list") {
        cover.appendChild(el("span", "lib-reading-badge", "▸ Lendo"));
      }

      const body = el("div", "lib-card-body");
      if (viewMode === "list") {
        const primary = el("div", "lib-list-primary");
        primary.appendChild(el("h3", "lib-card-title", docTitle));
        const subText = item.author || (item.name && item.name !== docTitle ? item.name : "");
        if (subText) {
          primary.appendChild(el("p", "lib-card-author", subText));
        }

        const details = el("div", "lib-list-details");
        const fmtPill = el("span", "lib-list-fmt", item.formatLabel || "PDF");
        fmtPill.dataset.kind = item.kind || "pdf";
        details.appendChild(fmtPill);
        if (isReadingDone) {
          details.appendChild(el("span", "lib-list-done-badge", "Lido ✓"));
        } else if (showOngoing) {
          details.appendChild(el("span", "lib-list-reading-badge", "Lendo"));
        }

        const progWrap = el("div", "lib-list-progress");
        const prog = el("div", "recent-progress");
        const fill = el("span");
        const pct = clamp(item.progressPct || 0, 0, 100);
        fill.style.width = `${pct}%`;
        prog.appendChild(fill);
        const progText = item.progressLabel || `${Math.round(pct)}%`;
        progWrap.append(prog, el("span", "lib-list-prog-label", progText));
        details.appendChild(progWrap);

        details.appendChild(el("span", "lib-list-size", fmtSize(item.size)));

        const notesText =
          item.annotCount > 0
            ? `${item.annotCount} ${item.annotCount === 1 ? "nota" : "notas"}`
            : String(item.docNote || "").trim()
              ? "fichamento"
              : "";
        const notesEl = el("span", `lib-list-notes${notesText ? "" : " is-empty"}`, notesText);
        if (!notesText) notesEl.setAttribute("aria-hidden", "true");
        details.appendChild(notesEl);

        body.append(primary, details);
      } else {
        body.appendChild(el("h3", "lib-card-title", docTitle));
        if (item.author) {
          body.appendChild(el("p", "lib-card-author", item.author));
        }

        const stats = [];
        if (item.progressLabel) stats.push(item.progressLabel);
        stats.push(fmtSize(item.size));
        if (item.annotCount > 0) stats.push(`${item.annotCount} notas`);
        else if (String(item.docNote || "").trim()) stats.push("fichamento");
        body.appendChild(el("div", "lib-card-meta", stats.join(" · ")));

        const prog = el("div", "recent-progress");
        const fill = el("span");
        fill.style.width = `${clamp(item.progressPct || 0, 0, 100)}%`;
        prog.appendChild(fill);
        body.appendChild(prog);
      }

      const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
      const avail =
        item.hasFile && item.pinned
          ? "pinned"
          : item.hasFile || item.hasHandle
            ? "available"
            : hasCloud
              ? "cloud"
              : "notes";
      const badgeClass =
        avail === "pinned"
          ? "lib-status-badge is-pinned"
          : avail === "available"
            ? "lib-status-badge is-available"
            : avail === "cloud"
              ? "lib-status-badge is-cloud-ref"
              : "lib-status-badge is-notes-only";
      const statusSummary = this.#describeItemLocation(item);

      openBtn.append(cover, body);
      openBtn.dataset.tip = `${docTitle} · ${fmtSize(item.size)} · ${statusSummary}`;

      const foot = el("div", "lib-card-foot");
      const leftFoot = el("div", "lib-card-meta-left");
      const statusEl = el("button", badgeClass);
      statusEl.type = "button";
      statusEl.dataset.tip = statusSummary;
      statusEl.setAttribute("aria-label", `${docTitle}: ${statusSummary}`);
      statusEl.appendChild(this.#buildAvailabilityIcon(avail));
      statusEl.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openContextMenu(item, { anchorEl: statusEl });
      });
      leftFoot.append(statusEl, el("span", "lib-time", relativeTimeLabel(item.lastOpenedAt)));

      const rightFoot = el("div", "lib-card-foot-right");
      if (showSaveAction && !isInShelf(item)) {
        const saveBtn = el("button", "lib-card-save-btn", "Guardar");
        saveBtn.type = "button";
        saveBtn.setAttribute("aria-label", `Guardar ${docTitle} na estante`);
        saveBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          await this.setInShelf(item.key, true);
        });
        rightFoot.appendChild(saveBtn);
      }

      const moreBtn = el("button", "lib-card-more-btn");
      moreBtn.type = "button";
      moreBtn.dataset.tip = "Opções do livro";
      moreBtn.setAttribute("aria-label", `Opções de ${docTitle}`);
      moreBtn.appendChild(this.#buildMoreDotsIcon());
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openContextMenu(item, { anchorEl: moreBtn });
      });

      rightFoot.appendChild(moreBtn);
      foot.append(leftFoot, rightFoot);
      card.append(openBtn, foot);
      return card;
  }

  renderShelf() {
    const shelfSec = $("homeShelfSection");
    const emptyHome = $("homeEmptyState");
    const homeCard = document.querySelector(".home-card");
    const grid = $("libGrid");
    const empty = $("libEmptyState");
    const clearFiltersBtn = $("libClearFiltersBtn");
    const openRecentsEmptyBtn = $("libOpenRecentsEmptyBtn");
    const recentsSearchSec = $("libRecentsSearchSection");
    const recentsSearchGrid = $("libRecentsSearchGrid");
    const clearBtn = $("libClearAllBtn");
    const clearRecentBtn = $("libClearRecentBtn");

    const showRecents = Boolean(S.libraryPrefs.showRecents);
    const activeTab = this.#getActiveTab();
    const hasItems = S.libraryItems.length > 0;
    const hasRecentCache = S.libraryItems.some((it) => it.hasFile && !it.pinned);
    if (shelfSec) shelfSec.hidden = !hasItems;
    if (emptyHome) emptyHome.hidden = hasItems;
    homeCard?.classList.toggle("has-books", hasItems);
    if (clearBtn) clearBtn.disabled = !hasItems;
    if (clearRecentBtn) clearRecentBtn.disabled = !hasRecentCache;
    if (!grid) return;

    const viewMode = LIB_VIEW_MODES.includes(this.viewMode) ? this.viewMode : "covers";
    grid.dataset.view = viewMode;
    grid.replaceChildren();
    if (recentsSearchGrid) {
      recentsSearchGrid.dataset.view = viewMode;
      recentsSearchGrid.replaceChildren();
    }
    if (recentsSearchSec) recentsSearchSec.hidden = true;

    this.#syncTabsUI(S.libraryItems);

    if (!hasItems) {
      if (empty) empty.hidden = true;
      this.#renderShelfSuggestion([]);
      this.#renderHomeGreeting({ hasItems: false });
      this.#updateToolbarCount(0);
      return;
    }

    const isFiltering = Boolean(
      this.query ||
        this.filter !== "all" ||
        this.category !== "all" ||
        this.onlyOffline ||
        this.onlyWithNotes ||
        this.onlyEditable,
    );
    const { shelfItems, recentsOnly } = partitionShelfAndRecents(S.libraryItems, { showRecents });
    const filterOpts = {
      format: this.filter,
      category: this.category,
      onlyOffline: this.onlyOffline,
      onlyWithNotes: this.onlyWithNotes,
      onlyEditable: this.onlyEditable,
      query: this.query,
      sortBy: this.sortBy,
    };

    const isRecentsTab = activeTab === "recents";
    const primaryItems = isRecentsTab
      ? filterAndSortLibraryItems(S.libraryItems, filterOpts)
      : filterAndSortLibraryItems(shelfItems, filterOpts);
    const filteredRecents =
      !isRecentsTab && showRecents && this.query
        ? filterAndSortLibraryItems(recentsOnly, { ...filterOpts, sortBy: "recent" })
        : [];

    const ongoingItem = !isFiltering
      ? [...S.libraryItems]
          .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))
          .find((it) => resolveDocumentProfile(it) === "reading" && (it.progressPct || 0) < 100)
      : null;
    const ongoingKey = ongoingItem?.key || null;

    this.#renderHomeGreeting({ hasItems: true });
    this.#renderShelfSuggestion(showRecents && !isFiltering ? S.libraryItems : []);
    this.#updateToolbarCount(isRecentsTab ? primaryItems.length : isFiltering ? primaryItems.length : shelfItems.length);

    if (empty) {
      const noPrimaryMatches = primaryItems.length === 0;
      const shelfReallyEmpty = !isRecentsTab && showRecents && shelfItems.length === 0 && !isFiltering;
      empty.hidden = !noPrimaryMatches || filteredRecents.length > 0;
      const msgEl = $("libEmptyMsg");
      if (msgEl) {
        msgEl.textContent = shelfReallyEmpty
          ? "Seus arquivos abertos recentemente estão em Recentes. Toque em “Guardar” para montar sua estante."
          : "Não encontramos nada com esses filtros.";
      }
      if (clearFiltersBtn) clearFiltersBtn.hidden = shelfReallyEmpty;
      if (openRecentsEmptyBtn) openRecentsEmptyBtn.hidden = !shelfReallyEmpty;
    }

    const currentKey = docKey(S.doc);
    for (const item of primaryItems) {
      grid.appendChild(
        this.#buildLibraryCard(item, viewMode, currentKey, {
          isOngoing: item.key === ongoingKey,
          showSaveAction: isRecentsTab,
        }),
      );
    }

    if (recentsSearchSec && recentsSearchGrid && filteredRecents.length > 0) {
      for (const item of filteredRecents) {
        recentsSearchGrid.appendChild(
          this.#buildLibraryCard(item, viewMode, currentKey, {
            isOngoing: item.key === ongoingKey,
            showSaveAction: true,
          }),
        );
      }
      recentsSearchSec.hidden = false;
    }
  }
}
