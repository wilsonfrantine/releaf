/** Unified cloud sync orchestrator and Shared Cloud Library manager (Level 1 zero-backend). */

import {
  deleteDriveAppFile,
  getGdriveLinkState,
  isGdriveLinked,
  syncBackupWithDrive,
  uploadDriveAppFile,
} from "./gdrive-source.js";
import {
  deleteOneDriveAppItem,
  getOneDriveLinkState,
  isOneDriveLinked,
  syncBackupWithOneDrive,
  uploadOneDriveAppFile,
} from "./onedrive-source.js";
import { allowsAutoCloudUpload } from "./shelf-policy.js";
import { getSyncFolderRecord, syncBackupWithLinkedFolder } from "./sources.js";
import {
  idbGetLibraryMeta,
  idbListLibraryMeta,
  idbSaveLibraryMeta,
  inferSourceKind,
  sanitizeDocKeyForFilename,
} from "./storage.js";
import { uid } from "./utils.js";

const DEVICE_INFO_KEY = "releaf-device-info";
const CLOUD_PREFS_KEY = "releaf-cloud-prefs";

const VALID_PROVIDERS = new Set(["onedrive", "gdrive", "local-folder"]);
const VALID_BUDGETS = new Set([0, 512, 1024, 2048, 5120]);

export const DEFAULT_CLOUD_PREFS = {
  activeProvider: null, // "onedrive" | "gdrive" | "local-folder" | null
  cloudBooksMode: "off", // "off" | "auto"
  cloudBudgetMb: 2048, // 0 = unlimited
  cloudMaxFileMb: 100,
  cloudAutoEvict: true,
};

function inferDeviceLabel() {
  try {
    const ua = String(globalThis.navigator?.userAgent || "").toLowerCase();
    const coarse = Boolean(globalThis.window?.matchMedia?.("(pointer: coarse)")?.matches);
    const maxW = Number(globalThis.window?.screen?.width || 0);
    if (/ipad|tablet/.test(ua) || (coarse && maxW >= 768)) return "Tablet";
    if (/mobi|iphone|android/.test(ua) || (coarse && maxW > 0 && maxW < 768)) return "Celular";
  } catch {
    // Ignore UA detection errors
  }
  return "Desktop";
}

export function getDeviceInfo() {
  try {
    const raw = localStorage.getItem(DEVICE_INFO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.id) {
        return {
          id: String(parsed.id),
          label: String(parsed.label || inferDeviceLabel()),
        };
      }
    }
  } catch {
    // Ignore storage errors
  }
  const created = {
    id: `dev-${uid()}`,
    label: inferDeviceLabel(),
  };
  try {
    localStorage.setItem(DEVICE_INFO_KEY, JSON.stringify(created));
  } catch {
    // Ignore storage errors
  }
  return created;
}

export function loadCloudPrefs() {
  try {
    const raw = localStorage.getItem(CLOUD_PREFS_KEY);
    if (!raw) {
      // Auto-migrate existing connections, prioritizing OneDrive
      const inferredProvider = isOneDriveLinked()
        ? "onedrive"
        : isGdriveLinked()
          ? "gdrive"
          : null;
      return { ...DEFAULT_CLOUD_PREFS, activeProvider: inferredProvider };
    }
    const parsed = JSON.parse(raw);
    const activeProvider = VALID_PROVIDERS.has(parsed?.activeProvider)
      ? parsed.activeProvider
      : null;
    const cloudBooksMode = parsed?.cloudBooksMode === "auto" ? "auto" : "off";
    const budgetNum = Number(parsed?.cloudBudgetMb);
    const cloudBudgetMb = VALID_BUDGETS.has(budgetNum) ? budgetNum : DEFAULT_CLOUD_PREFS.cloudBudgetMb;
    const cloudMaxFileMb = Number.isFinite(Number(parsed?.cloudMaxFileMb)) && Number(parsed.cloudMaxFileMb) > 0
      ? Number(parsed.cloudMaxFileMb)
      : DEFAULT_CLOUD_PREFS.cloudMaxFileMb;
    const cloudAutoEvict = typeof parsed?.cloudAutoEvict === "boolean"
      ? parsed.cloudAutoEvict
      : DEFAULT_CLOUD_PREFS.cloudAutoEvict;
    return { activeProvider, cloudBooksMode, cloudBudgetMb, cloudMaxFileMb, cloudAutoEvict };
  } catch {
    return { ...DEFAULT_CLOUD_PREFS };
  }
}

export function saveCloudPrefs(patch = {}) {
  const merged = { ...loadCloudPrefs(), ...patch };
  const clean = {
    activeProvider: VALID_PROVIDERS.has(merged.activeProvider) ? merged.activeProvider : null,
    cloudBooksMode: merged.cloudBooksMode === "auto" ? "auto" : "off",
    cloudBudgetMb: VALID_BUDGETS.has(Number(merged.cloudBudgetMb))
      ? Number(merged.cloudBudgetMb)
      : DEFAULT_CLOUD_PREFS.cloudBudgetMb,
    cloudMaxFileMb: Number(merged.cloudMaxFileMb) || DEFAULT_CLOUD_PREFS.cloudMaxFileMb,
    cloudAutoEvict: Boolean(merged.cloudAutoEvict),
  };
  try {
    localStorage.setItem(CLOUD_PREFS_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
  return clean;
}

export function getCloudLibraryStats(items = [], provider = null) {
  const list = Array.isArray(items) ? items : [];
  const cloudItems = list.filter(
    (it) => it?.cloudAppFile && (!provider || it.cloudAppFile.provider === provider),
  );
  const totalBytes = cloudItems.reduce(
    (acc, it) => acc + Number(it.cloudAppFile?.size || it.size || 0),
    0,
  );
  return {
    count: cloudItems.length,
    totalBytes,
    items: cloudItems,
  };
}

export function buildCloudBookFilename(meta) {
  const rawName = String(meta?.name || meta?.title || "documento");
  const dot = rawName.lastIndexOf(".");
  const ext = dot > 0 ? rawName.slice(dot).replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12) : "";
  const stem = (dot > 0 ? rawName.slice(0, dot) : rawName)
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "documento";
  const keyHash = sanitizeDocKeyForFilename(meta?.key || "doc").slice(-8);
  return `${stem}__${keyHash}${ext}`;
}

export function simulateCloudCacheImpact({
  items = [],
  provider = null,
  neededBytes = 0,
  excludeKey = null,
  budgetMb = DEFAULT_CLOUD_PREFS.cloudBudgetMb,
  autoEvict = true,
} = {}) {
  const need = Math.max(0, Number(neededBytes || 0));
  const mb = Number(budgetMb || 0);
  if (!mb || mb <= 0) {
    return {
      ok: true,
      reason: null,
      budgetMb: 0,
      budgetBytes: 0,
      wouldEvict: false,
      evictedItems: [],
      evictedBytes: 0,
    };
  }

  const budgetBytes = mb * 1024 * 1024;
  if (need > budgetBytes) {
    return {
      ok: false,
      reason: "file-exceeds-budget",
      budgetMb: mb,
      budgetBytes,
      wouldEvict: false,
      evictedItems: [],
      evictedBytes: 0,
    };
  }

  const list = Array.isArray(items) ? items : [];
  const candidates = list.filter(
    (it) => it?.cloudAppFile?.provider === provider && it.key !== excludeKey
  );
  const usedBytes = candidates.reduce(
    (acc, it) => acc + Number(it.cloudAppFile?.size || it.size || 0),
    0
  );

  if (usedBytes + need <= budgetBytes) {
    return {
      ok: true,
      reason: null,
      budgetMb: mb,
      budgetBytes,
      wouldEvict: false,
      evictedItems: [],
      evictedBytes: 0,
    };
  }

  if (!autoEvict) {
    return {
      ok: false,
      reason: "budget-exceeded",
      budgetMb: mb,
      budgetBytes,
      wouldEvict: false,
      evictedItems: [],
      evictedBytes: 0,
    };
  }

  const evictOrder = candidates
    .filter((it) => !it.cloudAppFile?.pinnedInCloud)
    .sort((a, b) => (a.lastOpenedAt || 0) - (b.lastOpenedAt || 0));

  const evictedItems = [];
  let evictedBytes = 0;
  let remaining = usedBytes;
  for (const cand of evictOrder) {
    if (remaining + need <= budgetBytes) break;
    const sz = Number(cand.cloudAppFile?.size || cand.size || 0);
    evictedItems.push(cand);
    evictedBytes += sz;
    remaining -= sz;
  }

  const ok = remaining + need <= budgetBytes;
  return {
    ok,
    reason: ok ? null : "budget-exceeded",
    budgetMb: mb,
    budgetBytes,
    wouldEvict: evictedItems.length > 0,
    evictedItems,
    evictedBytes,
  };
}

export class CloudSyncController {
  constructor({ appVersion = "0.10.2", onStatusChange, onSyncPulled, onLibraryChanged } = {}) {
    this.appVersion = appVersion;
    this.onStatusChange = onStatusChange;
    this.onSyncPulled = onSyncPulled;
    this.onLibraryChanged = onLibraryChanged;

    this.isSyncing = false;
    this.pendingSync = false;
    this.pendingForceOverwrite = false;
    this.hasPendingChanges = false;
    this.lastError = "";
    this._timer = null;
  }

  resolveActiveProvider(override = null) {
    if (override && VALID_PROVIDERS.has(override)) return override;
    const prefs = loadCloudPrefs();
    if (prefs.activeProvider === "onedrive" && isOneDriveLinked()) return "onedrive";
    if (prefs.activeProvider === "gdrive" && isGdriveLinked()) return "gdrive";
    if (prefs.activeProvider === "local-folder") return "local-folder";
    if (isOneDriveLinked()) return "onedrive";
    if (isGdriveLinked()) return "gdrive";
    return null;
  }

  scheduleSync(delayMs = 3500) {
    const provider = this.resolveActiveProvider();
    if (!provider) return;
    this.hasPendingChanges = true;
    this.onStatusChange?.();
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._timer = null;
      this.runSync({ silent: true });
    }, delayMs);
  }

  async flushNow({ silent = true } = {}) {
    if (!this.hasPendingChanges && !this._timer) return null;
    clearTimeout(this._timer);
    this._timer = null;
    return this.runSync({ silent });
  }

  async forcePushSnapshot() {
    clearTimeout(this._timer);
    this._timer = null;
    this.hasPendingChanges = true;
    return this.runSync({ silent: false, forceOverwrite: true });
  }

  async runSync({ silent = true, forceOverwrite = false, providerOverride = null } = {}) {
    const provider = this.resolveActiveProvider(providerOverride);
    if (!provider) {
      return { ok: false, reason: "unlinked" };
    }
    if (globalThis.navigator?.onLine === false) {
      return { ok: false, reason: "offline" };
    }

    if (this.isSyncing) {
      this.pendingSync = true;
      if (forceOverwrite) this.pendingForceOverwrite = true;
      return { ok: true, queued: true };
    }

    clearTimeout(this._timer);
    this._timer = null;
    this.isSyncing = true;
    this.onStatusChange?.();

    let res = { ok: false, reason: "unlinked" };
    try {
      if (provider === "onedrive") {
        if (!isOneDriveLinked()) return { ok: false, reason: "unlinked" };
        res = await syncBackupWithOneDrive({
          appVersion: this.appVersion,
          silent,
          forceOverwrite,
        });
      } else if (provider === "gdrive") {
        if (!isGdriveLinked()) return { ok: false, reason: "unlinked" };
        res = await syncBackupWithDrive({
          appVersion: this.appVersion,
          silent,
          forceOverwrite,
        });
      } else if (provider === "local-folder") {
        const rec = await getSyncFolderRecord();
        if (!rec) return { ok: false, reason: "no-folder" };
        res = await syncBackupWithLinkedFolder({
          appVersion: this.appVersion,
          prompt: !silent,
          forceOverwrite,
        });
      }

      if (res.ok) {
        this.lastError = "";
        if (!this.pendingSync) this.hasPendingChanges = false;
        if (res.changed) {
          await this.onSyncPulled?.(res);
        }
      } else if (res.reason !== "offline") {
        this.lastError = res.error?.message || res.reason || "error";
      }
      return res;
    } finally {
      this.isSyncing = false;
      this.onStatusChange?.();
      if (this.pendingSync) {
        const nextForce = this.pendingForceOverwrite;
        this.pendingSync = false;
        this.pendingForceOverwrite = false;
        queueMicrotask(() => {
          this.runSync({ silent: true, forceOverwrite: nextForce });
        });
      }
    }
  }

  async previewCloudUploadImpact(meta, file) {
    const active = this.resolveActiveProvider();
    const provider =
      active === "onedrive" || active === "gdrive"
        ? active
        : isOneDriveLinked()
          ? "onedrive"
          : isGdriveLinked()
            ? "gdrive"
            : null;
    if (!provider) {
      return { ok: false, reason: "unlinked", wouldEvict: false, evictedItems: [], evictedBytes: 0 };
    }
    const prefs = loadCloudPrefs();
    const allMeta = await idbListLibraryMeta();
    return {
      provider,
      ...simulateCloudCacheImpact({
        items: allMeta,
        provider,
        neededBytes: file?.size || meta?.size || 0,
        excludeKey: meta?.key || null,
        budgetMb: prefs.cloudBudgetMb,
        autoEvict: prefs.cloudAutoEvict,
      }),
    };
  }

  async _evictCloudBooksIfNeeded(provider, neededBytes, excludeKey) {
    const prefs = loadCloudPrefs();
    const allMeta = await idbListLibraryMeta();
    const sim = simulateCloudCacheImpact({
      items: allMeta,
      provider,
      neededBytes,
      excludeKey,
      budgetMb: prefs.cloudBudgetMb,
      autoEvict: prefs.cloudAutoEvict,
    });
    if (!sim.ok) {
      return { ok: false, reason: sim.reason, budgetMb: sim.budgetMb };
    }
    let evicted = 0;
    for (const cand of sim.evictedItems) {
      const ref = cand.cloudAppFile;
      if (provider === "onedrive") {
        await deleteOneDriveAppItem(ref.itemId || (ref.path ? `path:${ref.path}` : ""), { silent: true });
      } else if (provider === "gdrive") {
        await deleteDriveAppFile(ref.itemId, { silent: true });
      }
      const nextMeta = { ...cand };
      delete nextMeta.cloudAppFile;
      nextMeta.sourceKind = inferSourceKind(nextMeta);
      await idbSaveLibraryMeta(nextMeta);
      evicted++;
    }
    return { ok: true, evicted };
  }

  async uploadBookToCloud(meta, file, { onProgress = null, pinnedInCloud = false, silent = false } = {}) {
    if (!meta?.key || !file) return { ok: false, reason: "invalid" };
    if (globalThis.navigator?.onLine === false) return { ok: false, reason: "offline" };

    const active = this.resolveActiveProvider();
    const provider =
      active === "onedrive" || active === "gdrive"
        ? active
        : isOneDriveLinked()
          ? "onedrive"
          : isGdriveLinked()
            ? "gdrive"
            : null;
    if (!provider) {
      return { ok: false, reason: "unlinked" };
    }

    const space = await this._evictCloudBooksIfNeeded(provider, file.size || 0, meta.key);
    if (!space.ok) return space;

    const filename = buildCloudBookFilename(meta);
    const relPath = `books/${filename}`;
    let cloudAppFile = null;

    if (provider === "onedrive") {
      const up = await uploadOneDriveAppFile(relPath, file, {
        contentType: file.type || "application/octet-stream",
        onProgress,
        silent,
      });
      if (!up.ok) return { ok: false, reason: up.reason || "error" };
      cloudAppFile = {
        provider: "onedrive",
        itemId: up.item?.id || `path:${relPath}`,
        path: relPath,
        size: file.size || 0,
        uploadedAt: Date.now(),
        pinnedInCloud: Boolean(pinnedInCloud),
      };
    } else {
      const up = await uploadDriveAppFile("books", filename, file, {
        contentType: file.type || "application/octet-stream",
        onProgress,
        silent,
      });
      if (!up.ok) return { ok: false, reason: up.reason || "error" };
      cloudAppFile = {
        provider: "gdrive",
        itemId: up.file?.id || null,
        path: relPath,
        size: file.size || 0,
        uploadedAt: Date.now(),
        pinnedInCloud: Boolean(pinnedInCloud),
      };
    }

    const latestMeta = (await idbGetLibraryMeta(meta.key)) || meta;
    const updatedMeta = {
      ...latestMeta,
      cloudAppFile,
      sourceKind: inferSourceKind({ ...latestMeta, cloudAppFile }),
    };
    await idbSaveLibraryMeta(updatedMeta);
    await this.onLibraryChanged?.();
    this.scheduleSync(600);
    return { ok: true, provider, cloudAppFile, evicted: space.evicted };
  }

  async removeBookFromCloud(meta, { silent = false } = {}) {
    const ref = meta?.cloudAppFile;
    if (!meta?.key || !ref) return { ok: false, reason: "not-found" };
    if (globalThis.navigator?.onLine === false) return { ok: false, reason: "offline" };

    if (ref.provider === "onedrive") {
      const del = await deleteOneDriveAppItem(ref.itemId || (ref.path ? `path:${ref.path}` : ""), { silent });
      if (!del.ok) return del;
    } else if (ref.provider === "gdrive") {
      const del = await deleteDriveAppFile(ref.itemId, { silent });
      if (!del.ok) return del;
    }

    const latestMeta = (await idbGetLibraryMeta(meta.key)) || meta;
    const updatedMeta = { ...latestMeta };
    delete updatedMeta.cloudAppFile;
    updatedMeta.sourceKind = inferSourceKind(updatedMeta);
    await idbSaveLibraryMeta(updatedMeta);
    await this.onLibraryChanged?.();
    this.scheduleSync(600);
    return { ok: true };
  }

  async maybeAutoUploadBook(meta, file) {
    if (!meta?.key || !file) return { ok: false, skipped: true };
    // Recentes fora da estante nunca sobem sozinhos (envio manual continua disponível).
    if (!allowsAutoCloudUpload(meta)) return { ok: false, skipped: true, reason: "not-in-shelf" };
    const prefs = loadCloudPrefs();
    if (prefs.cloudBooksMode !== "auto") return { ok: false, skipped: true };
    const provider = this.resolveActiveProvider();
    if (provider !== "onedrive" && provider !== "gdrive") return { ok: false, skipped: true };
    if (meta.cloudAppFile || meta.onedriveItemId || meta.driveFileId) {
      return { ok: false, skipped: true };
    }
    const maxBytes = (prefs.cloudMaxFileMb || 100) * 1024 * 1024;
    if ((file.size || 0) > maxBytes) {
      return { ok: false, skipped: true, reason: "too-large" };
    }
    if (provider === "onedrive" && getOneDriveLinkState().sessionExpired) return { ok: false, skipped: true };
    if (provider === "gdrive" && getGdriveLinkState().sessionExpired) return { ok: false, skipped: true };

    try {
      return await this.uploadBookToCloud(meta, file, { silent: true });
    } catch {
      return { ok: false, reason: "error" };
    }
  }
}
