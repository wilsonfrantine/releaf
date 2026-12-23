/** Storage, cache budgeting, cloud fallback, and document-lifecycle flows for LibraryController. */

import { getDeviceInfo, loadCloudPrefs } from "./cloud-sync.js";
import { downloadDriveFile } from "./gdrive-source.js";
import {
  COVER_THUMB_QUALITY,
  COVER_THUMB_VERSION,
  COVER_THUMB_WIDTH,
  DEFAULT_CACHE_MAX_BYTES,
  MANUAL_CACHE_CONFIRM_BYTES,
  imageUrlToThumb,
  simulateLocalCacheImpact,
} from "./library-query.js";
import { downloadOneDriveFile } from "./onedrive-source.js";
import {
  applyAutoPromotion,
  initialShelfState,
  isInShelf,
  selectRecentsMaintenance,
  withShelfState,
} from "./shelf-policy.js";
import { getFileSource, resolveHandleFile } from "./sources.js";
import { S, getDeviceMemoryProfile } from "./state.js";
import {
  docKey,
  estimateStorageUsage,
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
import {
  $,
  clamp,
  classifyDocumentProfile,
  fmtSize,
  hideAppLoader,
  showAppLoader,
  toast,
} from "./utils.js";

export async function updateStorageBanner(ctrl) {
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
  ctrl._nearStorageLimit = nearLimit;

  if (elInfo) {
    ctrl._updateToolbarCount(ctrl._lastVisibleCount ?? S.libraryItems.length);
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


export async function simulateEntryCacheImpact(ctrl, neededBytes, excludeKey, { useAutoCap = false } = {}) {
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

export async function ensureAutoCacheSpace(ctrl, neededBytes, excludeKey) {
  const impact = await simulateEntryCacheImpact(ctrl, neededBytes, excludeKey, { useAutoCap: false });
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

export async function saveEntryFileCache(ctrl, key, file, { pinned = false } = {}) {
  if (!key || !file) return { ok: false, reason: "invalid" };
  const space = await ensureAutoCacheSpace(ctrl, file.size || 0, key);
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
    if (promoted) announceAutoPromotion(ctrl, promoted);
  }
  if (docKey(S.doc) === key) {
    ctrl._currentHasFile = true;
    ctrl._currentPinned = Boolean(pinned || meta?.pinned);
  }
  await ctrl.refresh();
  await updateStorageBanner(ctrl);
  return { ok: true, evicted: space.evicted };
}

export async function recordOpenedDocument(ctrl, doc, { progressPct = 0, progressLabel = "", annotCount = 0 } = {}) {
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
      ctrl._handleCache.set(key, handleRec);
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
    const impact = await simulateEntryCacheImpact(ctrl, doc.size || 0, key, { useAutoCap: true });
    const interactiveConfirm = typeof ctrl.onConfirmCacheSave === "function";
    if (!impact.fitsInCap) {
      if ((doc.size || 0) > budgetMb * 1024 * 1024 || !impact.fitsWithinBudget) {
        skippedOversized = true;
      }
    } else if (interactiveConfirm && (impact.exceedsSingleAutoCap || impact.wouldEvict)) {
      needsCacheConfirm = true;
      cacheImpact = impact;
    } else {
      const space = await ensureAutoCacheSpace(ctrl, doc.size || 0, key);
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
  ctrl._lastOpenedKey = key;
  await ctrl.refresh();
  ctrl.onLibraryMutated?.();
  if (promoted) announceAutoPromotion(ctrl, entry);
  if (doc.file) {
    ctrl.onDocumentOpened?.(entry, doc.file);
  }
  return { skippedOversized, needsCacheConfirm, cacheImpact, entryKey: key, budgetMb, hasFile, hasHandle };
}

export function updateDocumentProgress(ctrl, doc, stats) {
  if (!doc || doc.isBuiltInGuide) return;
  ctrl._debouncedProgress(doc, stats);
}

export async function flushProgress(ctrl, doc, { progressPct, progressLabel, annotCount } = {}) {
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
  if (promoted) announceAutoPromotion(ctrl, toSave);

  if (S.showingHome) {
    ctrl.renderShelf();
  }
  ctrl.onLibraryMutated?.();
}

/** Guarda (ou tira) um item da estante por ação do usuário. Recentes continuam existindo. */
export async function setInShelf(ctrl, key, inShelf, { silent = false, declinePromotion = false } = {}) {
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
  ctrl.renderShelf();
  ctrl.syncCurrentDocShelfUI();
  ctrl.onLibraryMutated?.();
  if (!silent) {
    toast(inShelf ? "Guardado na estante ✓" : "Tirado da estante — continua em Recentes.", 2400);
  }
  if (inShelf && S.doc?.file && docKey(S.doc) === key) {
    ctrl.onDocumentOpened?.(updated, S.doc.file);
  }
  return true;
}

export function announceAutoPromotion(ctrl, meta) {
  toast("Guardamos este item na sua estante, já que você trabalhou nele.", 5200, {
    actionLabel: "Desfazer",
    onAction: () => {
      // Desfazer não deve ser promovido de novo: fica fora da estante até nova ação do usuário.
      setInShelf(ctrl, meta.key, false, { silent: true, declinePromotion: true });
    },
  });
}

/**
 * Mantém Recentes enxutos (30 itens / 60 dias). Engajados (notas, fichamento, fixados)
 * são promovidos à estante em vez de expirar. Não gera tombstone: não apaga em outros aparelhos.
 */
export async function pruneRecents(ctrl, { now = Date.now() } = {}) {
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
  if (promote.length || expire.length) await ctrl.refresh();
  return { expired: expire.length, promoted: promote.length };
}

export function updateDocumentNote(ctrl, doc, text, updatedAt) {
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
      announceAutoPromotion(ctrl, nextItem);
    }
    S.libraryItems[idx] = nextItem;
    if (S.showingHome) {
      ctrl.renderShelf();
    }
  }
  ctrl.onLibraryMutated?.();
}

function needsPickerToReopen(item) {
  if (!item) return true;
  const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
  return !item.hasHandle && !hasCloud;
}

export async function requestFreeEntrySpace(ctrl, item, { confirmIfNeedsPicker = true } = {}) {
  if (!item?.hasFile) return;
  if (confirmIfNeedsPicker && needsPickerToReopen(item) && $("recentRemoveModal")) {
    ctrl.openRemoveModal(item, { freeOnly: true });
    return;
  }
  await freeEntrySpace(ctrl, item);
}

export async function togglePinCurrentDoc(ctrl, { confirmFree = true } = {}) {
  if (!S.doc) return;
  const key = docKey(S.doc);
  if (!key) return;
  const existing = await idbGetLibraryMeta(key);
  const hasFile = await idbHasLibraryFile(key);

  if (hasFile && existing?.pinned) {
    await requestFreeEntrySpace(ctrl, existing, { confirmIfNeedsPicker: confirmFree });
    return;
  }

  if (hasFile && !existing?.pinned) {
    requestPersistentStorage();
    if (existing) {
      const pinnedMeta = { ...existing, hasFile: true, pinned: true };
      const promoted = applyAutoPromotion(pinnedMeta);
      await idbSaveLibraryMeta(promoted || pinnedMeta);
      if (promoted) announceAutoPromotion(ctrl, promoted);
    }
    ctrl._currentHasFile = true;
    ctrl._currentPinned = true;
    await ctrl.refresh();
    toast("Marcado como sempre disponível ✓", 2400);
    return;
  }

  if (!S.doc.file) return;
  const file = S.doc.file;
  const impact = await simulateEntryCacheImpact(ctrl, file.size || 0, key, { useAutoCap: false });
  if (!impact.fitsInCap) {
    toast(`Esse arquivo é maior que o espaço reservado (${fmtSize(impact.capBytes)}).`, 5500, {
      actionLabel: "Ajustar limite",
      onAction: () => ctrl.openStorageSettings(),
    });
    return;
  }
  if (
    typeof ctrl.onConfirmCacheSave === "function" &&
    ((file.size || 0) > MANUAL_CACHE_CONFIRM_BYTES || impact.wouldEvict)
  ) {
    const okConfirm = await ctrl.onConfirmCacheSave({
      meta: existing || { key, name: S.doc.name, title: S.doc.title, size: file.size },
      file,
      impact,
      mode: "pin",
    });
    if (!okConfirm) return;
  }
  const saved = await saveEntryFileCache(ctrl, key, file, { pinned: true });
  if (!saved.ok) {
    toast("Faltou espaço neste aparelho para salvar a cópia offline.", 4800, {
      actionLabel: "Ajustar limite",
      onAction: () => ctrl.openStorageSettings(),
    });
    return;
  }
  toast("Salvo como sempre disponível ✓", 2400);
}

function getCloudCandidates(meta) {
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

async function downloadFromCloudCandidates(meta) {
  const candidates = getCloudCandidates(meta);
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

export async function openLibraryEntry(ctrl, key, { action = "read" } = {}) {
  const cachedMeta = S.libraryItems.find((it) => it.key === key);
  const cachedHandle = ctrl._handleCache.get(key) || null;
  let meta = cachedMeta || (await idbGetLibraryMeta(key));
  if (!meta) return;

  // 1. Try persistent local handle first if file isn't explicitly cached offline
  if ((meta.hasHandle || cachedHandle) && !meta.hasFile) {
    const handleRec = cachedHandle || (await idbLoadFileHandle(key));
    if (handleRec) {
      ctrl._handleCache.set(key, handleRec);
      const resolved = await resolveHandleFile(handleRec, { prompt: true });
      if (resolved.ok && resolved.file) {
        ctrl.closeModal({ openingFile: true });
        await ctrl.onOpenFile?.(resolved.file, { expectedMeta: meta, action });
        return;
      }
      if (resolved.reason === "not-found") {
        ctrl._handleCache.delete(key);
        await idbDeleteFileHandle(key);
        const nextMeta = { ...meta, hasHandle: false };
        nextMeta.sourceKind = inferSourceKind(nextMeta);
        await idbSaveLibraryMeta(nextMeta);
        meta = nextMeta;
        await ctrl.refresh();
        if (!getCloudCandidates(meta).length) {
          ctrl.closeModal();
          toast(
            `Não achamos "${meta.name}" onde ele estava antes. Escolha o arquivo novamente para continuar da mesma página.`,
            3800,
          );
          ctrl.onRequestReopen?.(meta);
          return;
        }
      } else {
        ctrl.closeModal();
        if (typeof ctrl.onRequestHandlePermission === "function") {
          const retryFile = await ctrl.onRequestHandlePermission(meta, handleRec);
          if (retryFile) {
            await ctrl.onOpenFile?.(retryFile, { expectedMeta: meta, action });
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
      ctrl._handleCache.delete(key);
      const nextMeta = { ...meta, hasHandle: false };
      nextMeta.sourceKind = inferSourceKind(nextMeta);
      await idbSaveLibraryMeta(nextMeta);
      meta = nextMeta;
      await ctrl.refresh();
    }
  }

  // 2. Try local IndexedDB cache (mobile / Safari / pinned offline)
  if (meta.hasFile) {
    showAppLoader("Carregando da biblioteca…", 90);
    try {
      const file = await idbLoadLibraryFile(key);
      if (file) {
        ctrl.closeModal({ openingFile: true });
        await ctrl.onOpenFile?.(file, { expectedMeta: meta, action });
        return;
      }
    } finally {
      hideAppLoader();
    }
  }

  // 3. Try cloud pointers (Shared Cloud Library -> OneDrive -> Google Drive fallback)
  const cloudAttempt = await downloadFromCloudCandidates(meta);
  if (cloudAttempt.attempted) {
    const { res, providerLabel } = cloudAttempt;
    if (res?.ok && res.file) {
      ctrl.closeModal({ openingFile: true });
      await ctrl.onOpenFile?.(res.file, { expectedMeta: meta, action });
      return;
    }
    ctrl.closeModal();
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

  ctrl.closeModal();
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
  ctrl.onRequestReopen?.(meta);
}

export async function toggleEntryFileCache(ctrl, meta, { confirmFree = true } = {}) {
  if (meta.hasFile && meta.pinned) {
    await requestFreeEntrySpace(ctrl, meta, { confirmIfNeedsPicker: confirmFree });
    return;
  }

  if (meta.hasFile && !meta.pinned) {
    requestPersistentStorage();
    await idbSaveLibraryMeta({ ...meta, hasFile: true, pinned: true });
    await ctrl.refresh();
    await updateStorageBanner(ctrl);
    toast("Marcado como sempre disponível ✓", 2400);
    return;
  }

  if (docKey(S.doc) === meta.key && S.doc?.file) {
    await togglePinCurrentDoc(ctrl, );
    await updateStorageBanner(ctrl);
    return;
  }

  if (meta.hasHandle) {
    const handleRec = await idbLoadFileHandle(meta.key);
    if (handleRec) {
      const resolved = await resolveHandleFile(handleRec, { prompt: true });
      if (resolved.ok && resolved.file) {
        const impact = await simulateEntryCacheImpact(ctrl, resolved.file.size || 0, meta.key, {
          useAutoCap: false,
        });
        if (!impact.fitsInCap) {
          toast(`Esse arquivo é maior que o espaço reservado (${fmtSize(impact.capBytes)}).`, 5500, {
            actionLabel: "Ajustar limite",
            onAction: () => ctrl.openStorageSettings(),
          });
          return;
        }
        if (
          typeof ctrl.onConfirmCacheSave === "function" &&
          ((resolved.file.size || 0) > MANUAL_CACHE_CONFIRM_BYTES || impact.wouldEvict)
        ) {
          const okConfirm = await ctrl.onConfirmCacheSave({
            meta,
            file: resolved.file,
            impact,
            mode: "pin",
          });
          if (!okConfirm) return;
        }
        const saved = await saveEntryFileCache(ctrl, meta.key, resolved.file, { pinned: true });
        if (saved.ok) {
          toast("Salvo como sempre disponível ✓", 2400);
          return;
        }
      }
    }
  }

  const cloudAttempt = await downloadFromCloudCandidates(meta);
  if (cloudAttempt.attempted) {
    const { res, providerLabel } = cloudAttempt;
    if (res?.ok && res.file) {
      const impact = await simulateEntryCacheImpact(ctrl, res.file.size || 0, meta.key, {
        useAutoCap: false,
      });
      if (!impact.fitsInCap) {
        toast(`Esse arquivo é maior que o espaço reservado (${fmtSize(impact.capBytes)}).`, 5500, {
          actionLabel: "Ajustar limite",
          onAction: () => ctrl.openStorageSettings(),
        });
        return;
      }
      if (
        typeof ctrl.onConfirmCacheSave === "function" &&
        ((res.file.size || 0) > MANUAL_CACHE_CONFIRM_BYTES || impact.wouldEvict)
      ) {
        const okConfirm = await ctrl.onConfirmCacheSave({
          meta,
          file: res.file,
          impact,
          mode: "pin",
        });
        if (!okConfirm) return;
      }
      const saved = await saveEntryFileCache(ctrl, meta.key, res.file, { pinned: true });
      if (saved.ok) {
        toast("Salvo como sempre disponível ✓", 2400);
        return;
      }
      toast("Faltou espaço neste aparelho para salvar a cópia offline.", 4800, {
        actionLabel: "Ajustar limite",
        onAction: () => ctrl.openStorageSettings(),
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

  ctrl.closeModal();
  toast(`Selecione "${meta.name}" para salvar uma cópia no aparelho.`, 3200);
  ctrl.onRequestReopen?.(meta);
}

export async function deleteLibraryEntry(ctrl, key) {
  ctrl._handleCache.delete(key);
  await idbRecordTombstone("doc", key);
  await Promise.all([
    idbDeleteLibraryMeta(key),
    idbDeleteLibraryFile(key),
    idbDeleteFileHandle(key),
  ]);
  await ctrl.refresh();
  await updateStorageBanner(ctrl);
  ctrl.onLibraryMutated?.();
  toast("Removido da biblioteca.", 1800);
}


export async function freeEntrySpace(ctrl, meta) {
  await idbDeleteLibraryFile(meta.key);
  await idbSaveLibraryMeta({ ...meta, hasFile: false, pinned: false });
  await ctrl.refresh();
  await updateStorageBanner(ctrl);
  toast(
    meta.hasHandle
      ? "Cópia removida — o livro continua ligado à sua pasta e suas notas foram preservadas."
      : "Espaço liberado — o livro e suas notas continuam na estante.",
    2800,
  );
}

export async function clearRecentCache(ctrl) {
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
  await ctrl.refresh();
  await updateStorageBanner(ctrl);
  toast(
    `Espaço recente liberado (${fmtSize(freedBytes)}) — livros fixados e notas mantidos.`,
    2800,
  );
  return { cleared: targets.length, freedBytes };
}

