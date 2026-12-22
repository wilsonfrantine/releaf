/** Cloud sync, Google Drive / OneDrive pickers, local sync folder, backup import/export & storage guide UI. */

import {
  CloudSyncController,
  getCloudLibraryStats,
  loadCloudPrefs,
  saveCloudPrefs,
} from "./cloud-sync.js";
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
import {
  clearSyncFolder,
  getSyncFolderLinkState,
  getSyncFolderRecord,
  pickSyncFolder,
  resolveHandleFile,
  supportsDirectoryPicker,
} from "./sources.js";
import { APP_VERSION, S, getDeviceMemoryProfile } from "./state.js";
import {
  docKey,
  estimateLibraryZipBytes,
  exportReleafBackupPayload,
  exportReleafZipBlob,
  idbClearLibrary,
  idbLoadFileHandle,
  idbLoadLibraryFile,
  idbLoadReadingState,
  importReleafBackupPayload,
  importReleafZip,
  inspectReleafZip,
  isValidReleafBackup,
} from "./storage.js";
import { $, debounce, downloadText, el, fmtSize, hideAppLoader, reportFriendlyError, showAppLoader, toast } from "./utils.js";
import { ensureJsZip } from "./vendor-loader.js";

const LAST_CLOUD_ACCOUNT_KEY = "releaf-last-cloud-account";

const CLOUD_BADGE_CHECK_SVG =
  `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.4 6.2 4.9 8.7 9.6 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CLOUD_BADGE_ALERT_SVG =
  `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.6v3.9M6 9.1h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

function formatSyncTime(ts) {
  if (!ts) return "";
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return "sincronizado agora";
  if (diffMin < 60) return `sincronizado há ${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `sincronizado há ${diffHr}h`;
  return `sincronizado em ${new Date(ts).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}`;
}

function readLastCloudAccount() {
  try {
    const raw = localStorage.getItem(LAST_CLOUD_ACCOUNT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLastCloudAccount(provider, profile) {
  if (!profile?.accountId) return;
  try {
    localStorage.setItem(
      LAST_CLOUD_ACCOUNT_KEY,
      JSON.stringify({ provider, accountId: profile.accountId, accountEmail: profile.accountEmail || "" }),
    );
  } catch {
    // Ignore storage errors
  }
}

export function initCloudUI({
  library,
  annotations,
  bookmarks,
  reader,
  reflowReader,
  onHandleFiles,
  confirmStorageAction,
  closeHomePopovers,
  setHomeCloudOpen,
  paintSidebarThumbBadges,
  syncActionStates,
  getLastHasMarginComments,
  setLastHasMarginComments,
}) {
  const syncFolderBtn = $("libSyncFolderBtn");
  const syncFolderLabel = $("libSyncFolderLabel");
  const unlinkFolderBtn = $("libUnlinkFolderBtn");
  const localFolderSection = $("cloudLocalFolderSection");
  let hasLinkedLocalFolder = false;
  let cloudSync = null;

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
        if (hasMargin !== getLastHasMarginComments() || (hasMargin && window.innerWidth >= 1280)) {
          setLastHasMarginComments(hasMargin);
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
        } else if (
          !S.doc.isReflow &&
          typeof st.page === "number" &&
          st.page >= 1 &&
          st.page <= S.doc.pageCount &&
          st.page !== S.readPage
        ) {
          toast(`Progresso mais recente na nuvem (Pág. ${st.page}).`, 5500, {
            actionLabel: "Ir",
            onAction: () => reader.goToPage(st.page),
          });
        }
      }
    }
  };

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
    const summaryDot = $("cloudSummaryDot");
    const summaryText = $("cloudSummaryText");
    if (summaryDot && summaryText) {
      const providerName =
        active === "onedrive" ? "OneDrive" : active === "gdrive" ? "Google Drive" : "pasta local";
      summaryDot.classList.toggle("is-linked", !isErr && !isWarning);
      summaryDot.classList.toggle("is-warning", !isErr && isWarning);
      summaryDot.classList.toggle("is-error", isErr);
      if (!anyLinked) {
        summaryText.textContent = "Tudo salvo neste aparelho";
      } else if (hasExpired) {
        summaryText.textContent = `Confirme seu acesso no ${providerName} — suas notas aqui estão seguras`;
      } else if (isErr) {
        summaryText.textContent = `Não conseguimos sincronizar com ${providerName} agora`;
      } else if (hasPending) {
        summaryText.textContent = `Salvando alterações em ${providerName}…`;
      } else if (active === "local-folder") {
        summaryText.textContent = "Notas salvas na pasta local";
      } else {
        const when = activeState?.lastSyncedAt ? formatSyncTime(activeState.lastSyncedAt) : "";
        summaryText.textContent = when
          ? `${providerName}: ${when}`
          : `Conectado ao ${providerName}`;
      }
    }
    const btn = $("homeCloudBtn");
    if (btn) {
      const activeList = [];
      if (od.linked) activeList.push(`OneDrive${active === "onedrive" ? " (ativo)" : ""}`);
      if (gd.linked) activeList.push(`Google Drive${active === "gdrive" ? " (ativo)" : ""}`);
      if (hasLinkedLocalFolder) activeList.push(`Pasta local${active === "local-folder" ? " (ativo)" : ""}`);
      const statusSuffix = isErr
        ? " · atenção (erro)"
        : hasExpired
          ? " · sessão expirada"
          : hasPending
            ? " · alterações pendentes"
            : " · sincronizado";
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
    const shelfCloudDetails = $("libShelfCloudDetails");
    if (panel) panel.hidden = false;
    if (backdrop) backdrop.hidden = false;
    if (btn) {
      btn.setAttribute("aria-expanded", "true");
      btn.classList.add("is-active");
    }
    if (shelfCloudDetails) shelfCloudDetails.open = true;
    requestAnimationFrame(() => {
      $("cloudBooksAutoCheck")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
      toast(reportFriendlyError("backup-export", err));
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
      toast(reportFriendlyError("backup-import", err));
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
      toast(reportFriendlyError("backup-import", err));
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
    const rec = await getSyncFolderRecord();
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
        $("cloudDriveMeta").textContent = "Não conectado";
      } else if (expired) {
        $("cloudDriveMeta").textContent = "Confirme seu acesso novamente";
      } else if (lastError) {
        $("cloudDriveMeta").textContent = "Não conseguimos sincronizar agora";
      } else {
        const who = accountEmail ? `${accountEmail} · ` : "";
        const where = active ? "Releaf/ · " : "só abrir · ";
        $("cloudDriveMeta").textContent = lastSyncedAt
          ? `${who}${where}${formatSyncTime(lastSyncedAt)}`
          : `${who}${where}conectado`;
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
        await onHandleFiles([dl.file], "read");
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

  const handleManualUpload = async (item) => {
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

  const handleManualRemove = async (item) => {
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
        $("cloudOneDriveMeta").textContent = "Não conectado";
      } else if (expired) {
        $("cloudOneDriveMeta").textContent = "Confirme seu acesso novamente";
      } else if (lastError) {
        $("cloudOneDriveMeta").textContent = "Não conseguimos sincronizar agora";
      } else {
        const who = accountEmail ? `${accountEmail} · ` : "";
        const where = active ? "Apps/Releaf · " : "só abrir · ";
        $("cloudOneDriveMeta").textContent = lastSyncedAt
          ? `${who}${where}${formatSyncTime(lastSyncedAt)}`
          : `${who}${where}conectado`;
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
            await onHandleFiles([dl.file], "read");
            if (!wasLinked && isOneDriveLinked()) {
              cloudSync.runSync({ silent: true, providerOverride: "onedrive" });
            }
          } else {
            toast(reportFriendlyError("cloud-download", dl.error));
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

  return {
    scheduleAutoSync: () => cloudSync.scheduleSync(3500),
    handleDocumentOpened: (meta, file) => cloudSync.maybeAutoUploadBook(meta, file),
    handleManualUpload,
    handleManualRemove,
    openStorageGuideModal,
    onPopoverOpened: () => {
      syncOneDriveUI();
      syncGdriveConfigUI();
      refreshSyncFolderUI();
      syncCloudLibrarySettingsUI();
    },
  };
}
