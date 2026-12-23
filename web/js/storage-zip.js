/** ZIP library bundle export/inspect/import helpers for Releaf storage. */

import {
  STORE_LIB_FILES,
  idbGet,
  idbGetLibraryMeta,
  idbListKeys,
  idbListLibraryMeta,
  idbSaveLibraryFile,
  idbSaveLibraryMeta,
} from "./storage-db.js";
import {
  exportReleafBackupPayload,
  importReleafBackupPayload,
  isValidReleafBackup,
} from "./storage-backup.js";

export async function estimateLibraryZipBytes() {
  const [keys, metas] = await Promise.all([
    idbListKeys(STORE_LIB_FILES),
    idbListLibraryMeta(),
  ]);
  const metaSizeByKey = new Map(metas.map((m) => [m.key, Number(m.size || 0)]));
  let totalBytes = 0;
  for (const key of keys) {
    totalBytes += metaSizeByKey.get(key) || 0;
  }
  return { fileCount: keys.length, totalBytes };
}

function safeZipFileName(name, idx) {
  const cleaned = String(name || `documento-${idx}`)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96) || `documento-${idx}`;
  return `${String(idx + 1).padStart(3, "0")}_${cleaned}`;
}

export async function exportReleafZipBlob(
  JSZip,
  appVersion = "0.12.0",
  { maxTotalBytes = Infinity } = {},
) {
  const [payload, keys] = await Promise.all([
    exportReleafBackupPayload(appVersion),
    idbListKeys(STORE_LIB_FILES),
  ]);

  const zip = new JSZip();
  const filesIndex = {};
  let totalFileBytes = 0;
  let fileCount = 0;
  let skippedFiles = 0;
  let skippedBytes = 0;

  // Read cached files one by one instead of loading the entire object store into RAM at once.
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const rec = await idbGet(STORE_LIB_FILES, key);
    if (!rec?.blob) continue;
    const size = Number(rec.size || rec.blob.size || 0);
    if (Number.isFinite(maxTotalBytes) && totalFileBytes + size > maxTotalBytes) {
      skippedFiles += 1;
      skippedBytes += size;
      continue;
    }
    const name = rec.name || "documento";
    const type = rec.type || "application/octet-stream";
    const relPath = `files/${safeZipFileName(name, fileCount)}`;
    filesIndex[key] = {
      path: relPath,
      name,
      type,
      size,
    };
    zip.file(relPath, rec.blob, { compression: "STORE" });
    totalFileBytes += size;
    fileCount += 1;
  }

  payload.filesIndex = filesIndex;
  zip.file("releaf-backup.json", JSON.stringify(payload, null, 2));

  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  return {
    blob,
    docCount: payload.libraryMeta.length,
    fileCount,
    totalFileBytes,
    skippedFiles,
    skippedBytes,
  };
}

export async function inspectReleafZip(JSZip, zipFile) {
  const zip = await JSZip.loadAsync(zipFile);
  const manifestEntry = zip.file("releaf-backup.json");
  if (!manifestEntry) {
    throw new Error("Arquivo .zip não contém releaf-backup.json.");
  }
  const parsed = JSON.parse(await manifestEntry.async("string"));
  if (!isValidReleafBackup(parsed)) {
    throw new Error("Backup dentro do .zip é inválido ou incompatível.");
  }
  const fileCount =
    parsed.filesIndex && typeof parsed.filesIndex === "object"
      ? Object.keys(parsed.filesIndex).length
      : 0;
  return { zip, payload: parsed, fileCount };
}

export async function importReleafZip(zip, payload, { mode = "merge" } = {}) {
  const stats = await importReleafBackupPayload(payload, { mode });
  let filesRestored = 0;

  const filesIndex = payload?.filesIndex && typeof payload.filesIndex === "object" ? payload.filesIndex : {};
  for (const [key, info] of Object.entries(filesIndex)) {
    if (!key || !info?.path) continue;
    const entry = zip.file(info.path);
    if (!entry) continue;
    try {
      const bytes = await entry.async("uint8array");
      const file = new File([bytes], info.name || "documento", {
        type: info.type || "application/octet-stream",
        lastModified: Date.now(),
      });
      const saved = await idbSaveLibraryFile(key, file);
      if (saved) {
        const meta = await idbGetLibraryMeta(key);
        if (meta) {
          await idbSaveLibraryMeta({ ...meta, hasFile: true, pinned: true });
        }
        filesRestored++;
      }
    } catch {
      // Skip unreadable file entry inside zip
    }
  }

  return { ...stats, filesRestored };
}
