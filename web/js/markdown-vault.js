/** Optional local notes folder (read-only Vault) resolver for Markdown links, images, and embeds. */

import { attachFileSource, ensureHandlePermission, getFileSource, supportsDirectoryPicker } from "./sources.js";
import { idbDeleteFileHandle, idbLoadFileHandle, idbSaveFileHandle } from "./storage.js";

export const MD_VAULT_FOLDER_KEY = "__md_notes_folder__";

const MD_EXT_RE = /\.(?:md|markdown)$/i;
const DOC_EXT_RE = /\.(?:pdf|epub|txt)$/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const IGNORED_DIRS = new Set(["node_modules"]);

const vaultState = {
  handle: null,
  name: "",
  authorized: false,
  indexed: false,
  entries: [], // { path, lowerPath, name, lowerName, stem, lowerStem, normStem, kind: "md"|"image", handle }
  noteCount: 0,
  imageCount: 0,
  activeBlobUrls: new Set(),
};

function safeDecodeUri(raw) {
  try {
    return decodeURIComponent(String(raw ?? ""));
  } catch {
    return String(raw ?? "");
  }
}

export function normalizeVaultPath(rawPath) {
  const decoded = safeDecodeUri(rawPath).replace(/\\/g, "/").trim();
  const stripped = decoded.split("?")[0].split("#")[0];
  const segments = stripped.split("/");
  const out = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length) out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join("/");
}

export function resolveRelativeVaultPath(baseFilePath, relRef) {
  const raw = safeDecodeUri(relRef).replace(/\\/g, "/").trim().split("?")[0].split("#")[0];
  if (!raw) return "";
  if (raw.startsWith("/")) {
    return normalizeVaultPath(raw.slice(1));
  }
  const baseNorm = normalizeVaultPath(baseFilePath || "");
  const slashIdx = baseNorm.lastIndexOf("/");
  const baseDir = slashIdx >= 0 ? baseNorm.slice(0, slashIdx) : "";
  return normalizeVaultPath(baseDir ? `${baseDir}/${raw}` : raw);
}

export function normalizeNoteLookupKey(name) {
  return safeDecodeUri(name)
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(MD_EXT_RE, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function parseTargetRef(rawTarget) {
  const str = String(rawTarget ?? "").trim();
  const hashPos = str.indexOf("#");
  const pathPart = (hashPos >= 0 ? str.slice(0, hashPos) : str).trim();
  const headingPart = hashPos >= 0 ? str.slice(hashPos + 1).trim() : "";
  const isBlockRef = headingPart.startsWith("^");
  return {
    pathPart,
    headingPart,
    isBlockRef,
    blockId: isBlockRef ? headingPart.slice(1).trim() : "",
  };
}

export function parseEmbedSizeSpec(sizeStr) {
  const m = String(sizeStr || "").trim().match(/^(\d{1,4})(?:x(\d{1,4}))?$/);
  if (!m) return { width: "", height: "" };
  return { width: m[1] || "", height: m[2] || "" };
}

export function isImageFilePath(filePath) {
  const clean = String(filePath || "").split("?")[0].split("#")[0].trim();
  return IMAGE_EXT_RE.test(clean);
}

export function isMarkdownFilePath(filePath) {
  const clean = String(filePath || "").split("?")[0].split("#")[0].trim();
  return MD_EXT_RE.test(clean);
}

export function isDocumentFilePath(filePath) {
  const clean = String(filePath || "").split("?")[0].split("#")[0].trim();
  return DOC_EXT_RE.test(clean);
}

function getDirSegments(relPath) {
  const norm = normalizeVaultPath(relPath);
  const idx = norm.lastIndexOf("/");
  return idx >= 0 ? norm.slice(0, idx).split("/").filter(Boolean) : [];
}

function commonPrefixLength(aSegs, bSegs) {
  const limit = Math.min(aSegs.length, bSegs.length);
  let n = 0;
  for (let i = 0; i < limit; i++) {
    if (aSegs[i].toLowerCase() === bSegs[i].toLowerCase()) n++;
    else break;
  }
  return n;
}

function pickClosestEntry(candidates, currentDocRelPath) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  const docDirs = getDirSegments(currentDocRelPath || "");
  return [...candidates].sort((a, b) => {
    const prefDiff =
      commonPrefixLength(docDirs, getDirSegments(b.path)) -
      commonPrefixLength(docDirs, getDirSegments(a.path));
    if (prefDiff !== 0) return prefDiff;
    const lenDiff = a.path.length - b.path.length;
    if (lenDiff !== 0) return lenDiff;
    return a.path.localeCompare(b.path);
  })[0];
}

function buildEntryMeta(relPath, handle, kind) {
  const norm = normalizeVaultPath(relPath);
  const slashIdx = norm.lastIndexOf("/");
  const name = slashIdx >= 0 ? norm.slice(slashIdx + 1) : norm;
  const stem =
    kind === "md"
      ? name.replace(MD_EXT_RE, "")
      : kind === "doc"
        ? name.replace(DOC_EXT_RE, "")
        : name;
  return {
    path: norm,
    lowerPath: norm.toLowerCase(),
    name,
    lowerName: name.toLowerCase(),
    stem,
    lowerStem: stem.toLowerCase(),
    normStem: normalizeNoteLookupKey(stem),
    kind,
    handle,
  };
}

/** Resolve a wikilink, embed, or relative image path against indexed folder entries. */
export function matchVaultEntry(entries, rawTarget, currentDocRelPath = "", { preferKind = "any" } = {}) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const { pathPart } = parseTargetRef(rawTarget);
  if (!pathPart) return null;

  const pool = preferKind === "any" ? entries : entries.filter((e) => e.kind === preferKind);
  if (!pool.length) return null;

  const relNorm = resolveRelativeVaultPath(currentDocRelPath, pathPart);
  const rootNorm = normalizeVaultPath(pathPart);
  const isImage = preferKind === "image" || isImageFilePath(rootNorm);

  const exactCandidates = (candidatePaths) => {
    for (const p of candidatePaths) {
      if (!p) continue;
      const found = pool.find((e) => e.path === p);
      if (found) return found;
    }
    return null;
  };

  const lowerCandidates = (candidatePaths) => {
    for (const p of candidatePaths) {
      if (!p) continue;
      const lp = p.toLowerCase();
      const found = pool.find((e) => e.lowerPath === lp);
      if (found) return found;
    }
    return null;
  };

  const isDoc = preferKind === "doc";
  const expandTarget = (base) => {
    if (!base) return [];
    if (isImage) return [base];
    if (isDoc) return [base, `${base}.pdf`, `${base}.epub`, `${base}.txt`];
    return [base, `${base}.md`, `${base}.markdown`, `${base}.pdf`, `${base}.epub`, `${base}.txt`];
  };
  const relPaths = expandTarget(relNorm).filter((p) => p && !/^\.(?:md|markdown|pdf|epub|txt)$/i.test(p));
  const rootPaths = expandTarget(rootNorm).filter((p) => p && !/^\.(?:md|markdown|pdf|epub|txt)$/i.test(p));

  // 1. Exact path relative to current document directory
  const exactRel = exactCandidates(relPaths);
  if (exactRel) return exactRel;

  // 2. Exact path relative to Vault root
  const exactRoot = exactCandidates(rootPaths);
  if (exactRoot) return exactRoot;

  // 3. Case-insensitive path match (relative, then root)
  const ciMatch = lowerCandidates([...relPaths, ...rootPaths]);
  if (ciMatch) return ciMatch;

  // 4. Shortest-path filename / stem match (Obsidian style)
  const targetName = rootNorm.split("/").pop() || "";
  const targetLowerName = targetName.toLowerCase();
  const targetStem = isImage ? targetName : targetName.replace(MD_EXT_RE, "");
  const targetLowerStem = targetStem.toLowerCase();

  const nameMatches = pool.filter((e) =>
    isImage
      ? e.lowerName === targetLowerName
      : e.lowerName === targetLowerName || e.lowerStem === targetLowerStem
  );
  if (nameMatches.length) {
    return pickClosestEntry(nameMatches, currentDocRelPath);
  }

  // 5. Accent-insensitive stem match for Markdown notes
  if (!isImage) {
    const targetNormKey = normalizeNoteLookupKey(targetStem);
    if (targetNormKey) {
      const normMatches = pool.filter((e) => e.kind === "md" && e.normStem === targetNormKey);
      if (normMatches.length) {
        return pickClosestEntry(normMatches, currentDocRelPath);
      }
    }
  }

  return null;
}

export async function scanDirectoryEntries(dirHandle, { maxEntries = 5000, maxDepth = 10 } = {}) {
  const entries = [];
  let noteCount = 0;
  let imageCount = 0;

  const walk = async (handle, prefix, depth) => {
    if (depth > maxDepth || entries.length >= maxEntries) return;
    if (typeof handle?.entries !== "function") return;
    for await (const [name, child] of handle.entries()) {
      if (entries.length >= maxEntries) break;
      if (!name) continue;
      if (child.kind === "directory") {
        if (name.startsWith(".") || IGNORED_DIRS.has(name.toLowerCase())) continue;
        await walk(child, prefix ? `${prefix}/${name}` : name, depth + 1);
      } else if (child.kind === "file") {
        if (name.startsWith(".")) continue;
        const relPath = prefix ? `${prefix}/${name}` : name;
        if (isMarkdownFilePath(name)) {
          entries.push(buildEntryMeta(relPath, child, "md"));
          noteCount++;
        } else if (isImageFilePath(name)) {
          entries.push(buildEntryMeta(relPath, child, "image"));
          imageCount++;
        } else if (isDocumentFilePath(name)) {
          entries.push(buildEntryMeta(relPath, child, "doc"));
        }
      }
    }
  };

  await walk(dirHandle, "", 0);
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { entries, noteCount, imageCount };
}

function resetIndexState() {
  vaultState.entries = [];
  vaultState.noteCount = 0;
  vaultState.imageCount = 0;
  vaultState.indexed = false;
}

export function revokeVaultBlobUrls() {
  for (const url of vaultState.activeBlobUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revocation errors
    }
  }
  vaultState.activeBlobUrls.clear();
}

export function trackVaultBlobUrl(url) {
  if (url) vaultState.activeBlobUrls.add(url);
  return url;
}

export function getNotesFolderStatus() {
  return {
    supported: supportsDirectoryPicker(),
    linked: Boolean(vaultState.handle),
    name: vaultState.name || vaultState.handle?.name || "",
    authorized: Boolean(vaultState.authorized),
    indexed: Boolean(vaultState.indexed),
    noteCount: vaultState.noteCount,
    imageCount: vaultState.imageCount,
  };
}

async function indexCurrentHandle() {
  if (!vaultState.handle) return false;
  const scanned = await scanDirectoryEntries(vaultState.handle);
  vaultState.entries = scanned.entries;
  vaultState.noteCount = scanned.noteCount;
  vaultState.imageCount = scanned.imageCount;
  vaultState.indexed = true;
  vaultState.authorized = true;
  return true;
}

export async function initNotesFolderFromStorage() {
  if (!supportsDirectoryPicker()) return getNotesFolderStatus();
  try {
    const rec = await idbLoadFileHandle(MD_VAULT_FOLDER_KEY);
    if (!rec?.handle || rec.kind !== "fs-dir") {
      return getNotesFolderStatus();
    }
    vaultState.handle = rec.handle;
    vaultState.name = rec.name || rec.handle.name || "Pasta de notas";
    const granted = await ensureHandlePermission(rec.handle, "read", false);
    vaultState.authorized = granted;
    if (granted) {
      await indexCurrentHandle();
    } else {
      resetIndexState();
    }
  } catch {
    // Keep startup resilient if handle restoration fails
  }
  return getNotesFolderStatus();
}

export async function pickNotesFolder() {
  if (!supportsDirectoryPicker()) {
    return { ok: false, reason: "unsupported" };
  }
  try {
    const handle = await globalThis.showDirectoryPicker({ mode: "read" });
    const granted = await ensureHandlePermission(handle, "read", true);
    if (!granted) {
      return { ok: false, reason: "permission-denied" };
    }
    const name = handle.name || "Pasta de notas";
    await idbSaveFileHandle(MD_VAULT_FOLDER_KEY, {
      handle,
      kind: "fs-dir",
      name,
    });
    revokeVaultBlobUrls();
    vaultState.handle = handle;
    vaultState.name = name;
    vaultState.authorized = true;
    await indexCurrentHandle();
    return {
      ok: true,
      name,
      noteCount: vaultState.noteCount,
      imageCount: vaultState.imageCount,
    };
  } catch (err) {
    if (err?.name === "AbortError") {
      return { ok: false, reason: "cancelled" };
    }
    return { ok: false, reason: "error", error: err };
  }
}

export async function reauthorizeNotesFolder() {
  if (!vaultState.handle) {
    return { ok: false, reason: "no-folder" };
  }
  try {
    const granted = await ensureHandlePermission(vaultState.handle, "read", true);
    if (!granted) {
      return { ok: false, reason: "permission-denied" };
    }
    await indexCurrentHandle();
    return {
      ok: true,
      name: vaultState.name,
      noteCount: vaultState.noteCount,
      imageCount: vaultState.imageCount,
    };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}

export async function clearNotesFolder() {
  revokeVaultBlobUrls();
  vaultState.handle = null;
  vaultState.name = "";
  vaultState.authorized = false;
  resetIndexState();
  try {
    await idbDeleteFileHandle(MD_VAULT_FOLDER_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

export function listVaultNotes() {
  if (!vaultState.authorized || !vaultState.indexed) return [];
  return vaultState.entries
    .filter((e) => e.kind === "md")
    .map((e) => ({ path: e.path, name: e.name, stem: e.stem }));
}

export function listVaultDocuments() {
  if (!vaultState.authorized || !vaultState.indexed) return [];
  return vaultState.entries
    .filter((e) => e.kind === "md" || e.kind === "doc")
    .map((e) => ({
      path: e.path,
      name: e.name,
      stem: e.stem,
      ext: String(e.name.split(".").pop() || "md").toLowerCase(),
    }));
}

export function resolveCurrentDocVaultPath(doc) {
  if (!doc?.file) return "";
  const source = getFileSource(doc.file);
  if (source?.vaultRelPath) return source.vaultRelPath;
  if (vaultState.authorized && vaultState.indexed && doc.name) {
    const match = matchVaultEntry(vaultState.entries, doc.name, "", { preferKind: "md" });
    if (match) return match.path;
  }
  return "";
}

export async function resolveVaultImageUrl(rawSrc, currentDocRelPath = "") {
  if (!vaultState.authorized || !vaultState.indexed) return "";
  const entry = matchVaultEntry(vaultState.entries, rawSrc, currentDocRelPath, { preferKind: "image" });
  if (!entry?.handle?.getFile) return "";
  try {
    const file = await entry.handle.getFile();
    const url = URL.createObjectURL(file);
    return trackVaultBlobUrl(url);
  } catch {
    return "";
  }
}

export async function resolveVaultNoteFile(rawTarget, currentDocRelPath = "", { includeDocs = false } = {}) {
  if (!vaultState.authorized || !vaultState.indexed) {
    return { ok: false, reason: vaultState.handle ? "permission-denied" : "no-folder" };
  }
  const ref = parseTargetRef(rawTarget);
  const entry =
    matchVaultEntry(vaultState.entries, ref.pathPart, currentDocRelPath, { preferKind: "md" }) ||
    (includeDocs
      ? matchVaultEntry(vaultState.entries, ref.pathPart, currentDocRelPath, { preferKind: "doc" })
      : null);
  if (!entry?.handle?.getFile) {
    return { ok: false, reason: "not-found", ref };
  }
  try {
    const file = await entry.handle.getFile();
    attachFileSource(file, {
      kind: "fs-file",
      handle: entry.handle,
      name: file.name,
      vaultRelPath: entry.path,
    });
    return { ok: true, file, entry, ref };
  } catch {
    return { ok: false, reason: "read-error", ref };
  }
}

export async function readVaultNoteText(rawTarget, currentDocRelPath = "") {
  if (!vaultState.authorized || !vaultState.indexed) return null;
  const ref = parseTargetRef(rawTarget);
  const entry = matchVaultEntry(vaultState.entries, ref.pathPart, currentDocRelPath, { preferKind: "md" });
  if (!entry?.handle?.getFile) return null;
  try {
    const file = await entry.handle.getFile();
    const text = await file.text();
    return { text, entry, ref };
  } catch {
    return null;
  }
}
