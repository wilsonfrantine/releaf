/** Local bookshelf & offline document cache controller ("Estante"). */

import { getDeviceInfo, loadCloudPrefs } from "./cloud-sync.js";
import { downloadDriveFile } from "./gdrive-source.js";
import { downloadOneDriveFile } from "./onedrive-source.js";
import { getFileSource, resolveHandleFile } from "./sources.js";
import { S, saveLibraryPrefs } from "./state.js";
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
} from "./storage.js";
import { $, clamp, debounce, el, fmtSize, hideAppLoader, showAppLoader, toast } from "./utils.js";

const DEFAULT_CACHE_MAX_BYTES = 500 * 1024 * 1024;

function imageUrlToThumb(src, maxW = 200, maxH = 290) {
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
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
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
  } = {}) {
    this.onOpenFile = onOpenFile;
    this.onRequestReopen = onRequestReopen;
    this.onRequestShelf = onRequestShelf;
    this.onStateChanged = onStateChanged;
    this.onLibraryMutated = onLibraryMutated;
    this.onDocumentOpened = onDocumentOpened;
    this.onUploadToCloud = onUploadToCloud;
    this.onRemoveFromCloud = onRemoveFromCloud;

    this.filter = "all";
    this.query = "";
    this.isOpen = false;
    this._currentHasFile = false;
    this._currentPinned = false;
    this._currentHasHandle = false;
    this._clearArmTimer = null;
    this._pendingRemoveItem = null;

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
    $("recentUploadCloudBtn")?.addEventListener("click", async () => {
      const item = this._pendingRemoveItem;
      this.closeRemoveModal();
      if (item) await this.onUploadToCloud?.(item);
    });
    $("recentRemoveCloudBtn")?.addEventListener("click", async () => {
      const item = this._pendingRemoveItem;
      this.closeRemoveModal();
      if (item) await this.onRemoveFromCloud?.(item);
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
    const setSettingsDrawerOpen = (open) => {
      const panel = $("libSettingsPanel");
      const backdrop = $("libSettingsBackdrop");
      const btn = $("libSettingsBtn");
      const next = Boolean(open);
      if (panel) panel.hidden = !next;
      if (backdrop) backdrop.hidden = !next;
      if (btn) {
        btn.setAttribute("aria-expanded", String(next));
        btn.classList.toggle("is-active", next);
      }
    };
    $("libSettingsBtn")?.addEventListener("click", () => {
      const panel = $("libSettingsPanel");
      setSettingsDrawerOpen(panel ? panel.hidden : false);
    });
    $("libSettingsCloseBtn")?.addEventListener("click", () => setSettingsDrawerOpen(false));
    $("libSettingsBackdrop")?.addEventListener("click", () => setSettingsDrawerOpen(false));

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

    document.querySelectorAll("[data-lib-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.filter = btn.dataset.libFilter || "all";
        document.querySelectorAll("[data-lib-filter]").forEach((b) => {
          const active = b.dataset.libFilter === this.filter;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        const toggleBtn = $("libFilterToggleBtn");
        const toggleLabel = $("libFilterBtnLabel");
        if (toggleLabel) {
          toggleLabel.textContent =
            this.filter === "all" ? "Filtros" : `Filtro: ${this.filter.toUpperCase()}`;
        }
        toggleBtn?.classList.toggle("has-active-filter", this.filter !== "all");
        this.renderShelf();
      });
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
      if (!clearBtn.classList.contains("is-armed")) {
        clearBtn.classList.add("is-armed");
        clearBtn.textContent = "Confirmar limpeza?";
        clearTimeout(this._clearArmTimer);
        this._clearArmTimer = setTimeout(() => {
          clearBtn.classList.remove("is-armed");
          clearBtn.textContent = "Limpar estante";
        }, 4000);
        return;
      }
      clearTimeout(this._clearArmTimer);
      clearBtn.classList.remove("is-armed");
      clearBtn.textContent = "Limpar estante";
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

    $("pinDocOfflineBtn")?.addEventListener("click", () => this.togglePinCurrentDoc());
  }

  syncPrefsUI() {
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
  }

  getEntryCover(doc) {
    const key = docKey(doc);
    if (!key) return null;
    return S.libraryItems.find((x) => x.key === key)?.coverDataUrl || null;
  }

  syncCurrentDocPinUI() {
    const btn = $("pinDocOfflineBtn");
    const lbl = $("pinDocOfflineLabel");
    if (!btn) return;
    btn.hidden = !S.doc;
    if (!S.doc) return;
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

  async updateStorageBanner() {
    const elInfo = $("libStorageInfo");
    if (!elInfo) return;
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
    const parts = [`${S.libraryItems.length} ${S.libraryItems.length === 1 ? "livro" : "livros"}`];
    if (pointerCount > 0) {
      parts.push(`${pointerCount} direto da sua pasta`);
    }
    if (cloudCount > 0) {
      parts.push(`${cloudCount} na nuvem`);
    }
    if (cachedBytes > 0) {
      parts.push(`${fmtSize(cachedBytes)} de ${fmtSize(budgetBytes)} usados`);
    } else if (est.usage > 0 && pointerCount === 0) {
      parts.push(`${fmtSize(est.usage)} em uso`);
    }
    if (est.persisted) parts.push("protegido");
    elInfo.textContent = parts.join(" · ");
  }

  async openModal() {
    this.onRequestShelf?.();
    await this.refresh();
    requestAnimationFrame(() => $("libSearchInput")?.focus());
  }

  closeModal() {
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

  async #ensureAutoCacheSpace(neededBytes, excludeKey) {
    const est = await estimateStorageUsage();
    const configuredCap = (Number(S.libraryPrefs.cacheMaxMb) || 0) * 1024 * 1024 || DEFAULT_CACHE_MAX_BYTES;
    const cap =
      est.quota > 0
        ? Math.min(configuredCap, Math.floor(est.quota * 0.65))
        : configuredCap;

    if (neededBytes > cap) {
      return { ok: false, evicted: 0 };
    }

    let cachedBytes = S.libraryItems.reduce(
      (acc, it) => acc + (it.hasFile && it.key !== excludeKey ? it.size || 0 : 0),
      0
    );
    if (cachedBytes + neededBytes <= cap) {
      return { ok: true, evicted: 0 };
    }

    const candidates = S.libraryItems
      .filter((it) => it.hasFile && !it.pinned && it.key !== excludeKey)
      .sort((a, b) => (a.lastOpenedAt || 0) - (b.lastOpenedAt || 0));

    let evicted = 0;
    for (const cand of candidates) {
      if (cachedBytes + neededBytes <= cap) break;
      await idbDeleteLibraryFile(cand.key);
      await idbSaveLibraryMeta({ ...cand, hasFile: false });
      cand.hasFile = false;
      cachedBytes -= cand.size || 0;
      evicted++;
    }

    return { ok: cachedBytes + neededBytes <= cap, evicted };
  }

  async recordOpenedDocument(doc, { progressPct = 0, progressLabel = "", annotCount = 0 } = {}) {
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
    if (!coverDataUrl) {
      if (doc.isReflow && doc.coverUrl) {
        coverDataUrl = await imageUrlToThumb(doc.coverUrl);
      } else if (!doc.isReflow && typeof doc.renderThumbnail === "function") {
        try {
          coverDataUrl = await doc.renderThumbnail(1, 200);
        } catch {
          coverDataUrl = null;
        }
      }
    }

    const fileSource = doc.file ? getFileSource(doc.file) : null;
    let hasHandle = await idbHasFileHandle(key);
    if (fileSource?.kind === "fs-file" && fileSource.handle) {
      const savedHandle = await idbSaveFileHandle(key, {
        handle: fileSource.handle,
        kind: "fs-file",
        name: doc.name,
      });
      if (savedHandle) {
        hasHandle = true;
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
    const budgetMb = Number(S.libraryPrefs.cacheMaxMb) || 500;

    if (!hasHandle && !hasFile && doc.file && S.libraryPrefs.autoSave) {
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

    const entry = {
      key,
      name: doc.name,
      title: doc.title || doc.name,
      author: doc.author || "",
      kind: doc.isReflow ? doc.kind : "pdf",
      formatLabel: doc.formatLabel || (doc.isReflow ? doc.kind.toUpperCase() : "PDF"),
      size: doc.size || 0,
      pageCount: doc.pageCount || 1,
      coverDataUrl,
      hasCloudCover: Boolean(existing?.hasCloudCover),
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
      progressPct: clamp(Math.round(progressPct || 0), 0, 100),
      progressLabel: progressLabel || (doc.isReflow ? `Cap. 1/${doc.pageCount}` : `1/${doc.pageCount}`),
      annotCount: annotCount || 0,
      lastOpenedAt: Date.now(),
    };

    await idbSaveLibraryMeta(entry);
    await this.refresh();
    this.onLibraryMutated?.();
    if (doc.file) {
      this.onDocumentOpened?.(entry, doc.file);
    }
    return { skippedOversized, budgetMb, hasFile, hasHandle };
  }

  updateDocumentProgress(doc, stats) {
    if (!doc) return;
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
    await idbSaveLibraryMeta(updated);

    if (existingIdx >= 0) {
      S.libraryItems.splice(existingIdx, 1);
    }
    S.libraryItems.unshift(updated);

    if (S.showingHome) {
      this.renderShelf();
    }
    this.onLibraryMutated?.();
  }

  async togglePinCurrentDoc({ confirmFree = true } = {}) {
    if (!S.doc) return;
    const key = docKey(S.doc);
    if (!key) return;
    const existing = await idbGetLibraryMeta(key);
    const hasFile = await idbHasLibraryFile(key);

    if (hasFile && existing?.pinned) {
      if (confirmFree && $("recentRemoveModal")) {
        this.openRemoveModal(existing, { freeOnly: true });
        return;
      }
      await this.freeEntrySpace(existing);
      return;
    }

    if (hasFile && !existing?.pinned) {
      requestPersistentStorage();
      if (existing) {
        await idbSaveLibraryMeta({ ...existing, hasFile: true, pinned: true });
      }
      this._currentHasFile = true;
      this._currentPinned = true;
      await this.refresh();
      toast("Marcado como sempre disponível ✓", 2400);
      return;
    }

    if (!S.doc.file) return;
    const ok = await idbSaveLibraryFile(key, S.doc.file);
    if (!ok) {
      toast("Não foi possível salvar no armazenamento local (espaço insuficiente).");
      return;
    }
    requestPersistentStorage();
    if (existing) {
      await idbSaveLibraryMeta({ ...existing, hasFile: true, pinned: true });
    }
    this._currentHasFile = true;
    this._currentPinned = true;
    await this.refresh();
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

  async openLibraryEntry(key) {
    const cachedMeta = S.libraryItems.find((it) => it.key === key);
    let meta = cachedMeta || (await idbGetLibraryMeta(key));
    if (!meta) return;

    // 1. Try persistent local handle first if file isn't explicitly cached offline
    if (meta.hasHandle && !meta.hasFile) {
      const handleRec = await idbLoadFileHandle(key);
      if (handleRec) {
        const resolved = await resolveHandleFile(handleRec, { prompt: true });
        if (resolved.ok && resolved.file) {
          this.closeModal({ openingFile: true });
          await this.onOpenFile?.(resolved.file, { expectedMeta: meta });
          return;
        }
        if (resolved.reason === "not-found") {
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
          toast(
            `O navegador precisa da sua autorização para abrir "${meta.name}". Toque no livro de novo ou escolha o arquivo.`,
            3600,
          );
          this.onRequestReopen?.(meta);
          return;
        }
      } else {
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
          await this.onOpenFile?.(file, { expectedMeta: meta });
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
        await this.onOpenFile?.(res.file, { expectedMeta: meta });
        return;
      }
      this.closeModal();
      if (res?.reason === "offline") {
        toast(`Sem internet para baixar "${meta.name}" do ${providerLabel}.`, 3600);
      } else if (res?.reason === "session-expired") {
        toast(`Sessão do ${providerLabel} expirada. Reconecte no botão da nuvem para baixar "${meta.name}".`, 3800);
      } else if (res?.reason === "unconfigured") {
        toast(`Configure o ${providerLabel} nas opções da estante para abrir "${meta.name}".`, 3600);
      } else if (res?.reason === "not-found") {
        toast(`"${meta.name}" não foi encontrado no ${providerLabel}.`, 3600);
      } else {
        toast(`Não foi possível abrir "${meta.name}" do ${providerLabel} — tente novamente.`, 3600);
      }
      return;
    }

    this.closeModal();
    const curDevice = getDeviceInfo();
    if (meta.originDeviceId && meta.originDeviceId !== curDevice.id) {
      toast(
        `"${meta.name}" foi aberto no ${meta.originDeviceLabel || "outro dispositivo"} e não está na nuvem. Suas notas estão sincronizadas — envie o arquivo no aparelho original ou selecione uma cópia aqui.`,
        4600,
      );
    } else {
      toast(
        `Suas notas e página de "${meta.name}" estão salvas, mas o arquivo não está guardado aqui. Selecione-o para continuar lendo.`,
        3600,
      );
    }
    this.onRequestReopen?.(meta);
  }

  async toggleEntryFileCache(meta, { confirmFree = true } = {}) {
    if (meta.hasFile && meta.pinned) {
      if (confirmFree && $("recentRemoveModal")) {
        this.openRemoveModal(meta, { freeOnly: true });
        return;
      }
      await this.freeEntrySpace(meta);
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
          const ok = await idbSaveLibraryFile(meta.key, resolved.file);
          if (ok) {
            requestPersistentStorage();
            await idbSaveLibraryMeta({ ...meta, hasFile: true, pinned: true });
            await this.refresh();
            await this.updateStorageBanner();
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
        const ok = await idbSaveLibraryFile(meta.key, res.file);
        if (ok) {
          requestPersistentStorage();
          await idbSaveLibraryMeta({ ...meta, hasFile: true, pinned: true });
          await this.refresh();
          await this.updateStorageBanner();
          toast("Salvo como sempre disponível ✓", 2400);
          return;
        }
        toast("Não foi possível salvar no armazenamento local (espaço insuficiente).");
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

  openRemoveModal(item, { freeOnly = false } = {}) {
    const modal = $("recentRemoveModal");
    if (!modal || !item) return;
    this._pendingRemoveItem = item;
    if ($("recentRemoveTitle")) {
      $("recentRemoveTitle").textContent = freeOnly ? "Remover cópia offline?" : "Liberar ou remover";
    }
    if ($("recentRemoveDocName")) {
      $("recentRemoveDocName").textContent = item.title || item.name || "";
    }
    const freeBtn = $("recentFreeSpaceBtn");
    const delBtn = $("recentDeleteBtn");
    const upCloudBtn = $("recentUploadCloudBtn");
    const rmCloudBtn = $("recentRemoveCloudBtn");
    const hint = $("recentRemoveHint");
    if (delBtn) delBtn.hidden = Boolean(freeOnly);
    const activeProvider = loadCloudPrefs().activeProvider;
    const canCloudUpload =
      !freeOnly &&
      (activeProvider === "onedrive" || activeProvider === "gdrive") &&
      !item.cloudAppFile &&
      !item.onedriveItemId &&
      !item.driveFileId &&
      (item.hasFile || item.hasHandle);
    if (upCloudBtn) upCloudBtn.hidden = !canCloudUpload;
    if (rmCloudBtn) rmCloudBtn.hidden = freeOnly || !item.cloudAppFile;
    if (item.hasFile) {
      if (hint) {
        hint.textContent = freeOnly
          ? item.hasHandle
            ? "A cópia sairá do espaço offline do Releaf, mas o livro continuará abrindo direto da sua pasta e suas anotações permanecem intactas."
            : "O arquivo sairá do espaço offline do Releaf, mas suas anotações, favoritos e página atual continuam intactos."
          : "Você pode liberar espaço removendo só o arquivo e mantendo suas notas, ou tirar o livro da estante.";
      }
      if (freeBtn) {
        freeBtn.textContent = `Liberar espaço (${fmtSize(item.size)})`;
        freeBtn.hidden = false;
      }
    } else {
      if (hint) {
        hint.textContent = "Este livro não está ocupando espaço aqui. Deseja tirá-lo da estante?";
      }
      if (freeBtn) freeBtn.hidden = true;
    }
    modal.hidden = false;
    requestAnimationFrame(() => $("recentRemoveCancelBtn")?.focus());
  }

  closeRemoveModal() {
    this._pendingRemoveItem = null;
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
        ? "Cópia removida — o livro continua ligado ao arquivo do seu computador e suas notas foram preservadas."
        : "Espaço liberado — o livro e suas anotações continuam na estante.",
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

  #buildStatusBadgeIcon(origin, state) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    if (origin === "cloud") {
      const cloudPath = "M5.6 15.6h8.9a3.3 3.3 0 0 0 .5-6.56A4.7 4.7 0 0 0 6 7.6 3.5 3.5 0 0 0 5.6 15.6Z";
      if (state === "pinned") {
        svg.innerHTML =
          `<path d="${cloudPath}" fill="currentColor" stroke="none"/>` +
          `<path d="M7.5 11.4 9.4 13.3 13 9.4" fill="none" stroke="var(--bg-surface)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
      } else if (state === "recent") {
        svg.innerHTML =
          `<path d="${cloudPath}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>` +
          `<path d="M7.6 11.4 9.4 13.2 12.9 9.5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`;
      } else {
        svg.innerHTML = `<path d="${cloudPath}" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>`;
      }
      return svg;
    }

    const folderPath = "M2.8 6a1.7 1.7 0 0 1 1.7-1.7h3.3l1.6 1.7h6.1A1.7 1.7 0 0 1 17.2 7.7v6.6A1.7 1.7 0 0 1 15.5 16h-11a1.7 1.7 0 0 1-1.7-1.7V6Z";
    if (state === "pinned") {
      svg.innerHTML =
        `<path d="${folderPath}" fill="currentColor" stroke="none"/>` +
        `<path d="M7.2 11.1 9.2 13.1 13.1 9" fill="none" stroke="var(--bg-surface)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    } else if (state === "recent") {
      svg.innerHTML =
        `<path d="${folderPath}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>` +
        `<path d="M7.3 11.1 9.2 13 13 9.1" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`;
    } else {
      svg.innerHTML = `<path d="${folderPath}" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>`;
    }
    return svg;
  }

  #buildCoverNode(item) {
    const wrap = el("div", "lib-cover");
    wrap.dataset.kind = item.kind || "pdf";
    if (item.coverDataUrl) {
      const img = document.createElement("img");
      img.src = item.coverDataUrl;
      img.alt = "";
      img.loading = "lazy";
      wrap.appendChild(img);
    } else {
      const ph = el("div", "cover-placeholder");
      ph.append(
        el("span", "cover-ph-fmt", item.formatLabel || "DOC"),
        el("span", "cover-ph-title", (item.title || item.name).slice(0, 46)),
      );
      wrap.appendChild(ph);
    }
    const badge = el("span", "lib-fmt-badge", item.formatLabel || "PDF");
    badge.dataset.kind = item.kind || "pdf";
    wrap.appendChild(badge);
    return wrap;
  }

  renderShelf() {
    const shelfSec = $("homeShelfSection");
    const emptyHome = $("homeEmptyState");
    const homeCard = document.querySelector(".home-card");
    const grid = $("libGrid");
    const empty = $("libEmptyState");
    const clearBtn = $("libClearAllBtn");
    const clearRecentBtn = $("libClearRecentBtn");

    const hasItems = S.libraryItems.length > 0;
    const hasRecentCache = S.libraryItems.some((it) => it.hasFile && !it.pinned);
    if (shelfSec) shelfSec.hidden = !hasItems;
    if (emptyHome) emptyHome.hidden = hasItems;
    homeCard?.classList.toggle("has-books", hasItems);
    if (clearBtn) clearBtn.disabled = !hasItems;
    if (clearRecentBtn) clearRecentBtn.disabled = !hasRecentCache;
    if (!grid) return;

    grid.replaceChildren();
    if (!hasItems) {
      if (empty) empty.hidden = true;
      return;
    }

    const filtered = S.libraryItems.filter((item) => {
      if (this.filter !== "all" && item.kind !== this.filter) return false;
      if (this.query) {
        const hay = `${item.title || ""} ${item.author || ""} ${item.name || ""}`.toLowerCase();
        if (!hay.includes(this.query)) return false;
      }
      return true;
    });

    if (empty) {
      empty.hidden = filtered.length > 0;
      empty.textContent = "Nenhum livro corresponde a este filtro.";
    }

    const currentKey = docKey(S.doc);
    for (const item of filtered) {
      const isCurrent = Boolean(currentKey && currentKey === item.key);
      const card = el("article", `lib-card${isCurrent ? " is-current-doc" : ""}${item.hasFile ? " is-offline" : ""}`);
      const openBtn = el("button", "lib-card-main");
      openBtn.type = "button";
      const docTitle = item.title || item.name;
      openBtn.addEventListener("click", () => this.openLibraryEntry(item.key));

      const cover = this.#buildCoverNode(item);
      const delBtn = el("button", "recent-remove-btn", "✕");
      delBtn.type = "button";
      delBtn.dataset.tip = "Liberar espaço ou tirar da estante";
      delBtn.setAttribute("aria-label", `Liberar espaço ou tirar ${docTitle} da estante`);
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openRemoveModal(item);
      });
      cover.appendChild(delBtn);

      const body = el("div", "lib-card-body");
      body.appendChild(el("h3", "lib-card-title", docTitle));
      if (item.author) {
        body.appendChild(el("p", "lib-card-author", item.author));
      }

      const stats = [];
      if (item.progressLabel) stats.push(item.progressLabel);
      stats.push(fmtSize(item.size));
      if (item.annotCount > 0) stats.push(`${item.annotCount} notas`);
      body.appendChild(el("div", "lib-card-meta", stats.join(" · ")));

      const prog = el("div", "recent-progress");
      const fill = el("span");
      fill.style.width = `${clamp(item.progressPct || 0, 0, 100)}%`;
      prog.appendChild(fill);
      body.appendChild(prog);

      const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
      const curDevice = getDeviceInfo();
      const isRemoteLocalOnly =
        !hasCloud &&
        !item.hasFile &&
        !item.hasHandle &&
        Boolean(item.originDeviceId && item.originDeviceId !== curDevice.id);
      const origin = hasCloud ? "cloud" : "local";
      const state = item.hasFile ? (item.pinned ? "pinned" : "recent") : "ref";
      const cloudProvider = item.cloudAppFile?.provider === "onedrive" || (!item.cloudAppFile && item.onedriveItemId)
        ? "OneDrive"
        : "Google Drive";
      const originLabel = hasCloud ? cloudProvider : "Dispositivo";

      let statusSummary = "";
      let statusTip = "";
      if (origin === "cloud") {
        const cloudKindLabel = item.cloudAppFile
          ? `Biblioteca na nuvem (${cloudProvider})`
          : cloudProvider;
        if (state === "pinned") {
          statusSummary = `${cloudKindLabel} · Fixado offline`;
          statusTip = `Da nuvem (${cloudKindLabel}) — fixado offline neste aparelho (use o ✕ na capa para liberar espaço)`;
        } else if (state === "recent") {
          statusSummary = `${cloudKindLabel} · Recente`;
          statusTip = `Da nuvem (${cloudKindLabel}) — em cache recente (pode sair se faltar espaço). Toque para fixar offline`;
        } else {
          statusSummary = `Na nuvem (${cloudProvider})`;
          statusTip = item.cloudAppFile
            ? `Na biblioteca do Releaf (${cloudProvider}) — toque para baixar e fixar offline`
            : `Apenas no ${cloudProvider} — toque para baixar e fixar offline`;
        }
      } else if (state === "pinned") {
        statusSummary = `${originLabel} · Fixado offline`;
        statusTip = "Do dispositivo — fixado offline neste aparelho (use o ✕ na capa para liberar espaço)";
      } else if (state === "recent") {
        statusSummary = `${originLabel} · Recente`;
        statusTip = "Do dispositivo — em cache recente (pode sair se faltar espaço). Toque para fixar offline";
      } else if (item.hasHandle) {
        statusSummary = "Direto da sua pasta";
        statusTip = "Aberto direto da sua pasta sem duplicar espaço — toque para salvar cópia offline";
      } else if (isRemoteLocalOnly) {
        const devLabel = item.originDeviceLabel || "outro dispositivo";
        statusSummary = `Somente no ${devLabel}`;
        statusTip = `Arquivo local apenas no ${devLabel} — notas sincronizadas. Envie para a nuvem no aparelho original ou selecione uma cópia aqui`;
      } else {
        statusSummary = "Apenas referência";
        statusTip = "Apenas notas e página salvas — toque para selecionar o arquivo novamente";
      }

      openBtn.append(cover, body);
      openBtn.dataset.tip = `${docTitle} · ${fmtSize(item.size)} · ${statusSummary}`;

      const foot = el("div", "lib-card-foot");
      const refVariant = origin === "local" && state === "ref"
        ? (item.hasHandle ? " is-pointer" : isRemoteLocalOnly ? " is-remote-only" : " is-unlinked")
        : "";
      const badgeClass = `lib-status-badge is-${origin} is-${state}${refVariant}`;
      const statusEl = state === "pinned"
        ? el("span", badgeClass)
        : el("button", badgeClass);
      if (state === "pinned") {
        statusEl.setAttribute("role", "img");
      } else {
        statusEl.type = "button";
        statusEl.addEventListener("click", (e) => {
          e.stopPropagation();
          this.toggleEntryFileCache(item);
        });
      }
      statusEl.dataset.tip = statusTip;
      statusEl.setAttribute("aria-label", `${docTitle}: ${statusTip}`);
      statusEl.appendChild(this.#buildStatusBadgeIcon(origin, state));

      const rightFoot = el("div", "lib-card-actions");
      rightFoot.appendChild(el("span", "lib-time", relativeTimeLabel(item.lastOpenedAt)));

      foot.append(statusEl, rightFoot);
      card.append(openBtn, foot);
      grid.appendChild(card);
    }
  }
}
