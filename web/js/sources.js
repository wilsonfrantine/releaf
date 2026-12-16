/** Document source abstraction: File System Access handles, drag-drop handles, and linked sync folder. */

import {
  exportReleafBackupPayload,
  getBackupCompatibility,
  idbDeleteFileHandle,
  idbLoadFileHandle,
  idbSaveFileHandle,
  importReleafBackupPayload,
} from "./storage.js";

export const SYNC_FOLDER_KEY = "__sync_folder__";
const SYNC_FILENAME = "releaf-sync.json";
const FOLDER_STATE_STORAGE_KEY = "releaf-folder-sync-state";

const fileSourceMap = new WeakMap();

export function attachFileSource(file, source) {
  if (file && source) {
    fileSourceMap.set(file, source);
  }
  return file;
}

export function getFileSource(file) {
  return file ? fileSourceMap.get(file) || null : null;
}

export function supportsFileSystemAccess() {
  return typeof globalThis.showOpenFilePicker === "function";
}

export function supportsDirectoryPicker() {
  return typeof globalThis.showDirectoryPicker === "function";
}

function buildPickerTypes(pdfOnly = false) {
  if (pdfOnly) {
    return [
      {
        description: "Documentos PDF",
        accept: { "application/pdf": [".pdf"] },
      },
    ];
  }
  return [
    {
      description: "Documentos suportados (PDF, EPUB, MD, TXT)",
      accept: {
        "application/pdf": [".pdf"],
        "application/epub+zip": [".epub"],
        "text/markdown": [".md", ".markdown"],
        "text/plain": [".txt"],
      },
    },
  ];
}

export async function pickFilesWithSource({ multiple = false, pdfOnly = false } = {}) {
  if (!supportsFileSystemAccess()) {
    return { supported: false, files: [], cancelled: false };
  }
  try {
    const handles = await globalThis.showOpenFilePicker({
      multiple: Boolean(multiple),
      excludeAcceptAllOption: false,
      types: buildPickerTypes(pdfOnly),
    });
    const files = [];
    for (const handle of handles) {
      try {
        const file = await handle.getFile();
        attachFileSource(file, { kind: "fs-file", handle, name: file.name });
        files.push(file);
      } catch {
        // Skip unreadable selection entry
      }
    }
    return { supported: true, files, cancelled: false };
  } catch (err) {
    if (err?.name === "AbortError") {
      return { supported: true, files: [], cancelled: true };
    }
    // SecurityError / gesture / sandbox restriction -> caller can fall back to <input type="file">
    return { supported: false, files: [], cancelled: false };
  }
}

export async function extractDroppedEntries(dataTransfer) {
  if (!dataTransfer) return [];
  const items = [...(dataTransfer.items || [])];
  const hasHandleApi = items.some((it) => it.kind === "file" && typeof it.getAsFileSystemHandle === "function");

  if (!hasHandleApi) {
    return [...(dataTransfer.files || [])];
  }

  const resolved = await Promise.all(
    items
      .filter((it) => it.kind === "file")
      .map(async (it) => {
        try {
          const handle = await it.getAsFileSystemHandle();
          if (handle && handle.kind === "file") {
            const file = await handle.getFile();
            return attachFileSource(file, { kind: "fs-file", handle, name: file.name });
          }
        } catch {
          // Fall back to regular File below
        }
        return it.getAsFile?.() || null;
      }),
  );

  const files = resolved.filter(Boolean);
  return files.length ? files : [...(dataTransfer.files || [])];
}

export async function ensureHandlePermission(handle, mode = "read", prompt = true) {
  if (!handle) return false;
  try {
    if (typeof handle.queryPermission === "function") {
      const current = await handle.queryPermission({ mode });
      if (current === "granted") return true;
      if (!prompt || typeof handle.requestPermission !== "function") return false;
      return (await handle.requestPermission({ mode })) === "granted";
    }
    return true;
  } catch {
    return false;
  }
}

export async function resolveHandleFile(handleRec, { prompt = true } = {}) {
  const handle = handleRec?.handle;
  if (!handle || typeof handle.getFile !== "function") {
    return { ok: false, reason: "not-found", file: null };
  }
  const granted = await ensureHandlePermission(handle, "read", prompt);
  if (!granted) {
    return { ok: false, reason: "permission-denied", file: null };
  }
  try {
    const file = await handle.getFile();
    attachFileSource(file, { kind: "fs-file", handle, name: file.name });
    return { ok: true, reason: null, file };
  } catch (err) {
    const notFound = err?.name === "NotFoundError" || err?.name === "NotReadableError";
    return { ok: false, reason: notFound ? "not-found" : "error", file: null };
  }
}

export async function getSyncFolderRecord() {
  const rec = await idbLoadFileHandle(SYNC_FOLDER_KEY);
  return rec?.kind === "fs-dir" ? rec : null;
}

export function getSyncFolderLinkState() {
  try {
    const raw = localStorage.getItem(FOLDER_STATE_STORAGE_KEY);
    if (!raw) return { lastSyncedAt: 0, lastError: "" };
    const parsed = JSON.parse(raw);
    return {
      lastSyncedAt: Number(parsed?.lastSyncedAt || 0),
      lastError: String(parsed?.lastError || ""),
    };
  } catch {
    return { lastSyncedAt: 0, lastError: "" };
  }
}

function saveSyncFolderLinkState(patch) {
  const next = { ...getSyncFolderLinkState(), ...patch };
  try {
    if (!next.lastSyncedAt && !next.lastError) {
      localStorage.removeItem(FOLDER_STATE_STORAGE_KEY);
    } else {
      localStorage.setItem(FOLDER_STATE_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

export async function clearSyncFolder() {
  try {
    localStorage.removeItem(FOLDER_STATE_STORAGE_KEY);
  } catch {
    // Ignore
  }
  return idbDeleteFileHandle(SYNC_FOLDER_KEY);
}

export async function pickSyncFolder() {
  if (!supportsDirectoryPicker()) {
    return { ok: false, reason: "unsupported" };
  }
  try {
    const handle = await globalThis.showDirectoryPicker({ mode: "readwrite" });
    const ok = await ensureHandlePermission(handle, "readwrite", true);
    if (!ok) return { ok: false, reason: "permission-denied" };
    await idbSaveFileHandle(SYNC_FOLDER_KEY, {
      handle,
      kind: "fs-dir",
      name: handle.name || "Pasta sincronizada",
    });
    return { ok: true, name: handle.name || "Pasta sincronizada", handle };
  } catch (err) {
    if (err?.name === "AbortError") {
      return { ok: false, reason: "cancelled" };
    }
    return { ok: false, reason: "error", error: err };
  }
}

export async function syncBackupWithLinkedFolder({ appVersion = "0.10.2", prompt = true, forceOverwrite = false } = {}) {
  const rec = await getSyncFolderRecord();
  if (!rec?.handle) {
    return { ok: false, reason: "no-folder" };
  }
  const granted = await ensureHandlePermission(rec.handle, "readwrite", prompt);
  if (!granted) {
    return { ok: false, reason: "permission-denied" };
  }

  let mergedFromFolder = null;
  if (!forceOverwrite) {
    let existingHandle = null;
    try {
      existingHandle = await rec.handle.getFileHandle(SYNC_FILENAME, { create: false });
    } catch (err) {
      if (err?.name === "NotAllowedError") {
        return { ok: false, reason: "permission-denied" };
      }
      if (err?.name !== "NotFoundError") {
        saveSyncFolderLinkState({ lastError: "Erro ao acessar arquivo na pasta sincronizada." });
        return { ok: false, reason: "remote-read-error", error: err };
      }
    }

    if (existingHandle) {
      try {
        const existingFile = await existingHandle.getFile();
        const raw = await existingFile.text();
        if (raw.trim()) {
          const parsed = JSON.parse(raw);
          const compat = getBackupCompatibility(parsed);
          if (compat === "incompatible-version") {
            saveSyncFolderLinkState({ lastError: "Backup na pasta pertence a versão mais recente." });
            return { ok: false, reason: "incompatible-schema" };
          }
          if (compat !== "ok") {
            saveSyncFolderLinkState({ lastError: "Arquivo na pasta sincronizada inválido." });
            return { ok: false, reason: "remote-read-error" };
          }
          mergedFromFolder = await importReleafBackupPayload(parsed, { mode: "merge" });
        }
      } catch (err) {
        if (err?.name === "NotAllowedError") {
          return { ok: false, reason: "permission-denied" };
        }
        saveSyncFolderLinkState({ lastError: "Erro ao ler backup na pasta sincronizada." });
        return { ok: false, reason: "remote-read-error", error: err };
      }
    }
  }

  const payload = await exportReleafBackupPayload(appVersion);
  const fileHandle = await rec.handle.getFileHandle(SYNC_FILENAME, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(payload));
  await writable.close();

  const syncedAt = Date.now();
  saveSyncFolderLinkState({ lastSyncedAt: syncedAt, lastError: "" });

  return {
    ok: true,
    folderName: rec.name || rec.handle.name || "Pasta sincronizada",
    mergedFromFolder,
    ...(mergedFromFolder || {
      changed: false,
      changedDocs: [],
      changedAnnotsDocs: [],
      changedBookmarksDocs: [],
      changedReadingDocs: [],
      changedMetaDocs: [],
    }),
    exportedDocs: payload.libraryMeta.length,
    syncedAt,
  };
}
