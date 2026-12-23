/** Backup, sync index, and CRDT-like merge engine for Releaf storage. */

import { mergeShelfState, mergeUserCategory } from "./shelf-policy.js";
import {
  STORE_ANNOTS,
  STORE_BOOKMARKS,
  STORE_LIB_META,
  STORE_READING,
  STORE_TOMBSTONES,
  idbClearStore,
  idbDelete,
  idbDeleteFileHandle,
  idbDeleteLibraryFile,
  idbDeleteLibraryMeta,
  idbGet,
  idbGetAllEntries,
  idbGetAllTombstones,
  idbGetLibraryMeta,
  idbHasFileHandle,
  idbHasLibraryFile,
  idbListLibraryMeta,
  idbLoadFileHandle,
  idbLoadLibraryFile,
  idbPutTombstones,
  idbSaveFileHandle,
  idbSaveLibraryFile,
  idbSaveLibraryMeta,
  idbSet,
  inferSourceKind,
  lsReadJson,
  lsWriteJson,
  tombstoneKey,
} from "./storage-db.js";

function entryStamp(item) {
  return Number(item?.updatedAt || item?.createdAt || 0);
}

function stableJson(val) {
  if (val === null || val === undefined) return String(val);
  if (typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableJson).join(",")}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(val[k])}`).join(",")}}`;
}

function mergeComments(baseComments, incomingComments, { docKey: dKey = "", annotId = "", tombstones = null, clearedTombstones = null } = {}) {
  const a = Array.isArray(baseComments) ? baseComments : [];
  const b = Array.isArray(incomingComments) ? incomingComments : [];
  const byId = new Map();
  const order = [];
  const push = (list, isIncoming) => {
    for (const c of list) {
      if (!c || typeof c !== "object") continue;
      const cid = c.id || `${c.createdAt || 0}:${c.text || ""}`;
      if (!byId.has(cid)) {
        order.push(cid);
        byId.set(cid, c);
      } else {
        const prev = byId.get(cid);
        if (isIncoming ? entryStamp(c) > entryStamp(prev) : entryStamp(c) >= entryStamp(prev)) {
          byId.set(cid, c);
        }
      }
    }
  };
  push(a, false);
  push(b, true);

  const out = [];
  for (const cid of order) {
    const c = byId.get(cid);
    if (tombstones && dKey && annotId && c.id) {
      const tKey = tombstoneKey("comment", dKey, annotId, c.id);
      const deletedAt = Number(tombstones[tKey] || 0);
      if (deletedAt > 0) {
        if (deletedAt >= entryStamp(c)) continue;
        clearedTombstones?.push(tKey);
        delete tombstones[tKey];
      }
    }
    out.push(c);
  }
  return out.sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
}

function mergeById(existingList, incomingList, { mergeItem, kind = "", docKey: dKey = "", tombstones = null, clearedTombstones = null } = {}) {
  const map = new Map();
  const order = [];
  const pushAll = (list, isIncoming) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const id = item.id || `${item.page || 0}:${item.createdAt || 0}:${item.quote || item.title || ""}`;
      if (!map.has(id)) {
        order.push(id);
        map.set(id, item);
      } else {
        const prev = map.get(id);
        if (mergeItem) {
          map.set(id, mergeItem(prev, item, { docKey: dKey, tombstones, clearedTombstones }));
        } else {
          // Strict > when incoming so local edits win timestamp ties
          map.set(id, (isIncoming ? entryStamp(item) > entryStamp(prev) : entryStamp(item) >= entryStamp(prev)) ? item : prev);
        }
      }
    }
  };
  pushAll(existingList, false);
  pushAll(incomingList, true);

  const out = [];
  for (const id of order) {
    const item = map.get(id);
    if (tombstones && kind && dKey && item?.id) {
      const tKey = tombstoneKey(kind, dKey, item.id);
      const deletedAt = Number(tombstones[tKey] || 0);
      if (deletedAt > 0) {
        if (deletedAt >= entryStamp(item)) continue;
        clearedTombstones?.push(tKey);
        delete tombstones[tKey];
      }
    }
    out.push(item);
  }
  return out;
}

function mergeAnnotItem(prev, next, { docKey: dKey = "", tombstones = null, clearedTombstones = null } = {}) {
  const winner = entryStamp(next) > entryStamp(prev) ? next : prev;
  const mergedComments = mergeComments(
    prev.comments,
    next.comments,
    { docKey: dKey, annotId: winner.id || prev.id || next.id || "", tombstones, clearedTombstones },
  );
  if (mergedComments.length) {
    return { ...winner, comments: mergedComments };
  }
  if ("comments" in winner) {
    const copy = { ...winner, comments: [] };
    delete copy.comment;
    return copy;
  }
  return winner;
}

function sanitizeLibraryMetaForBackup(entry, { includeCovers = true } = {}) {
  if (!entry || typeof entry !== "object" || !entry.key) return null;
  const { hasFile, pinned, hasHandle, sourceKind, coverDataUrl, ...rest } = entry;
  if (includeCovers && coverDataUrl) {
    rest.coverDataUrl = coverDataUrl;
  }
  return rest;
}

function readAnnotColorPrefsForBackup() {
  const raw = lsReadJson("releaf-annot-prefs");
  if (!raw || typeof raw !== "object") return null;
  const colors = Array.isArray(raw.colors)
    ? raw.colors.slice(0, 8).map((c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? c.toLowerCase() : null))
    : null;
  const colorNames = Array.isArray(raw.colorNames)
    ? raw.colorNames.slice(0, 8).map((n) => String(n ?? "").trim().replace(/\s+/g, " ").slice(0, 24))
    : null;
  const parsedCount = Math.round(Number(raw.colorCount));
  const colorCount = Number.isFinite(parsedCount) ? Math.max(5, Math.min(8, parsedCount)) : null;
  if (!colors && !colorNames && colorCount === null) return null;
  return {
    ...(colors ? { colors } : {}),
    ...(colorNames ? { colorNames } : {}),
    ...(colorCount !== null ? { colorCount } : {}),
    updatedAt: Number(raw.updatedAt || 0),
  };
}

function mergeIncomingAnnotColorPrefs(incoming, { replace = false } = {}) {
  if (!incoming || typeof incoming !== "object") return false;
  const inColors = Array.isArray(incoming.colors) ? incoming.colors : null;
  const inNames = Array.isArray(incoming.colorNames) ? incoming.colorNames : null;
  const inCountRaw = Math.round(Number(incoming.colorCount));
  const inCount = Number.isFinite(inCountRaw) ? Math.max(5, Math.min(8, inCountRaw)) : null;
  if (!inColors && !inNames && inCount === null) return false;

  const cur = lsReadJson("releaf-annot-prefs") || {};
  const curTs = Number(cur.updatedAt || 0);
  const incTs = Number(incoming.updatedAt || 0);
  const incomingWins = replace || incTs > curTs;

  const next = { ...cur };
  let changed = false;

  if (inColors) {
    const curColors = Array.isArray(cur.colors) ? [...cur.colors] : [];
    const maxLen = Math.max(5, curColors.length, Math.min(8, inColors.length));
    const mergedColors = Array.from({ length: maxLen }, (_, i) => {
      const incHex = /^#[0-9a-f]{6}$/i.test(inColors[i] || "") ? inColors[i].toLowerCase() : null;
      const curHex = /^#[0-9a-f]{6}$/i.test(curColors[i] || "") ? curColors[i].toLowerCase() : null;
      if (incomingWins && incHex) return incHex;
      return curHex || incHex;
    });
    if (mergedColors.slice(0, 5).every(Boolean) && stableJson(cur.colors || []) !== stableJson(mergedColors)) {
      next.colors = mergedColors;
      changed = true;
    }
  }

  if (inNames) {
    const curNames = Array.isArray(cur.colorNames) ? cur.colorNames : [];
    const mergedNames = Array.from({ length: 8 }, (_, i) => {
      const incName = String(inNames[i] ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
      const curName = String(curNames[i] ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
      if (incomingWins) return incName;
      return curName || incName;
    });
    if (stableJson(cur.colorNames || []) !== stableJson(mergedNames)) {
      next.colorNames = mergedNames;
      changed = true;
    }
  }

  if (inCount !== null) {
    const curCount = Number.isFinite(Number(cur.colorCount)) ? Math.max(5, Math.min(8, Math.round(Number(cur.colorCount)))) : 5;
    const mergedCount = incomingWins ? inCount : Math.max(curCount, inCount);
    if (mergedCount !== cur.colorCount) {
      next.colorCount = mergedCount;
      changed = true;
    }
  }

  if (changed) {
    next.updatedAt = Math.max(curTs, incTs, Date.now());
    lsWriteJson("releaf-annot-prefs", next);
    try {
      if (typeof window !== "undefined" && typeof CustomEvent === "function") {
        window.dispatchEvent(new CustomEvent("releaf:annot-prefs-updated"));
      }
    } catch {
      // ignore in non-DOM test environments
    }
  }
  return changed;
}

export async function exportReleafBackupPayload(appVersion = "0.18.0", { includeCovers = true } = {}) {
  const [annotEntries, readingEntries, bookmarkEntries, metaRows, tombstones] = await Promise.all([
    idbGetAllEntries(STORE_ANNOTS),
    idbGetAllEntries(STORE_READING),
    idbGetAllEntries(STORE_BOOKMARKS),
    idbListLibraryMeta(),
    idbGetAllTombstones(),
  ]);

  const annotations = {};
  for (const { key, value } of annotEntries) {
    if (Array.isArray(value) && value.length) annotations[key] = value;
  }
  const readingState = {};
  for (const { key, value } of readingEntries) {
    if (value && typeof value === "object") readingState[key] = value;
  }
  const bookmarks = {};
  for (const { key, value } of bookmarkEntries) {
    if (Array.isArray(value) && value.length) bookmarks[key] = value;
  }
  const libraryMeta = metaRows
    .map((m) => sanitizeLibraryMetaForBackup(m, { includeCovers }))
    .filter(Boolean);

  const annotPrefs = readAnnotColorPrefsForBackup();

  return {
    schema: "releaf-backup",
    schemaVersion: 2,
    appVersion,
    exportedAt: Date.now(),
    libraryMeta,
    annotations,
    readingState,
    bookmarks,
    tombstones,
    ...(annotPrefs ? { annotPrefs } : {}),
  };
}

export async function exportReleafSyncIndex(appVersion = "0.18.0") {
  const [annotEntries, readingEntries, bookmarkEntries, metaRows, tombstones] = await Promise.all([
    idbGetAllEntries(STORE_ANNOTS),
    idbGetAllEntries(STORE_READING),
    idbGetAllEntries(STORE_BOOKMARKS),
    idbListLibraryMeta(),
    idbGetAllTombstones(),
  ]);

  const readingState = {};
  for (const { key, value } of readingEntries) {
    if (value && typeof value === "object") readingState[key] = value;
  }

  const docStamps = {};
  const bumpStamp = (key, ts) => {
    if (!key) return;
    const n = Number(ts || 0);
    if (n > Number(docStamps[key] || 0)) docStamps[key] = n;
  };

  for (const { key, value } of annotEntries) {
    if (!Array.isArray(value) || !value.length) continue;
    for (const a of value) {
      bumpStamp(key, entryStamp(a));
      if (Array.isArray(a.comments)) {
        for (const c of a.comments) bumpStamp(key, entryStamp(c));
      }
    }
  }
  for (const { key, value } of bookmarkEntries) {
    if (!Array.isArray(value) || !value.length) continue;
    for (const b of value) bumpStamp(key, entryStamp(b));
  }
  for (const [tKey, ts] of Object.entries(tombstones)) {
    if (tKey.startsWith("annot:") || tKey.startsWith("bookmark:")) {
      const rest = tKey.slice(tKey.indexOf(":") + 1);
      const lastColon = rest.lastIndexOf(":");
      if (lastColon > 0) bumpStamp(rest.slice(0, lastColon), ts);
    } else if (tKey.startsWith("comment:")) {
      const rest = tKey.slice(tKey.indexOf(":") + 1);
      const c2 = rest.lastIndexOf(":");
      const c1 = c2 > 0 ? rest.lastIndexOf(":", c2 - 1) : -1;
      if (c1 > 0) bumpStamp(rest.slice(0, c1), ts);
    }
  }

  const libraryMeta = metaRows
    .map((m) => sanitizeLibraryMetaForBackup(m, { includeCovers: false }))
    .filter(Boolean);

  const annotPrefs = readAnnotColorPrefsForBackup();

  return {
    schema: "releaf-sync-index",
    schemaVersion: 2,
    appVersion,
    exportedAt: Date.now(),
    libraryMeta,
    readingState,
    tombstones,
    docStamps,
    ...(annotPrefs ? { annotPrefs } : {}),
  };
}

export async function exportReleafDocPayload(key) {
  if (!key) return null;
  const [annots, bookmarks] = await Promise.all([
    idbGet(STORE_ANNOTS, key),
    idbGet(STORE_BOOKMARKS, key),
  ]);
  const aList = Array.isArray(annots) ? annots : [];
  const bList = Array.isArray(bookmarks) ? bookmarks : [];
  let maxTs = 0;
  for (const a of aList) {
    maxTs = Math.max(maxTs, entryStamp(a));
    if (Array.isArray(a.comments)) {
      for (const c of a.comments) maxTs = Math.max(maxTs, entryStamp(c));
    }
  }
  for (const b of bList) maxTs = Math.max(maxTs, entryStamp(b));
  return {
    schema: "releaf-doc-sync",
    schemaVersion: 2,
    key,
    updatedAt: maxTs,
    annotations: aList,
    bookmarks: bList,
  };
}

export function getBackupCompatibility(payload) {
  if (!payload || typeof payload !== "object") return "invalid";
  if (payload.schema === "releaf-backup" || payload.schema === "releaf-sync-index") {
    const ver = Number(payload.schemaVersion || 1);
    if (!Number.isFinite(ver) || ver < 1) return "invalid";
    if (ver > 2) return "incompatible-version";
    return "ok";
  }
  if (
    payload.annotations &&
    typeof payload.annotations === "object" &&
    (payload.readingState || payload.bookmarks || payload.libraryMeta)
  ) {
    return "ok";
  }
  return "invalid";
}

export function isValidReleafBackup(payload) {
  return getBackupCompatibility(payload) === "ok";
}

function legacyKeyFromMeta(inc) {
  if (!inc?.name || inc?.size === undefined || inc?.pageCount === undefined) return null;
  return `${inc.name}::${inc.size}::${inc.pageCount}`;
}

async function migrateLegacyKeyIfNeeded(newKey, legacyKey, localMetaMap) {
  if (!newKey || !legacyKey || newKey === legacyKey || !localMetaMap.has(legacyKey)) return;
  const oldMeta = localMetaMap.get(legacyKey);
  if (!oldMeta) return;
  if (!localMetaMap.has(newKey)) {
    const migratedMeta = { ...oldMeta, key: newKey };
    await idbSaveLibraryMeta(migratedMeta);
    localMetaMap.set(newKey, migratedMeta);
  }
  const [oldAnnots, oldBm, oldRead, hasFile, hasHandle] = await Promise.all([
    idbGet(STORE_ANNOTS, legacyKey),
    idbGet(STORE_BOOKMARKS, legacyKey),
    idbGet(STORE_READING, legacyKey),
    idbHasLibraryFile(legacyKey),
    idbHasFileHandle(legacyKey),
  ]);
  if (Array.isArray(oldAnnots) && oldAnnots.length && !(await idbGet(STORE_ANNOTS, newKey))) {
    await idbSet(STORE_ANNOTS, newKey, oldAnnots);
  }
  if (Array.isArray(oldBm) && oldBm.length && !(await idbGet(STORE_BOOKMARKS, newKey))) {
    await idbSet(STORE_BOOKMARKS, newKey, oldBm);
  }
  if (oldRead && !(await idbGet(STORE_READING, newKey))) {
    await idbSet(STORE_READING, newKey, oldRead);
  }
  if (hasFile && !(await idbHasLibraryFile(newKey))) {
    const f = await idbLoadLibraryFile(legacyKey);
    if (f) await idbSaveLibraryFile(newKey, f);
  }
  if (hasHandle && !(await idbHasFileHandle(newKey))) {
    const h = await idbLoadFileHandle(legacyKey);
    if (h) await idbSaveFileHandle(newKey, h);
  }
  await Promise.all([
    idbDeleteLibraryMeta(legacyKey),
    idbDeleteLibraryFile(legacyKey),
    idbDeleteFileHandle(legacyKey),
    idbDelete(STORE_ANNOTS, legacyKey),
    idbDelete(STORE_BOOKMARKS, legacyKey),
    idbDelete(STORE_READING, legacyKey),
  ]);
  localMetaMap.delete(legacyKey);
}

export async function importReleafDocPayload(docPayload, { tombstones: extTombstones = null } = {}) {
  if (!docPayload || typeof docPayload !== "object" || !docPayload.key) {
    return { changed: false, annotsChanged: false, bookmarksChanged: false };
  }
  const key = docPayload.key;
  const tombstones = extTombstones ? { ...extTombstones } : await idbGetAllTombstones();
  const clearedTombstones = [];
  let annotsChanged = false;
  let bookmarksChanged = false;

  if (Array.isArray(docPayload.annotations)) {
    const existing = await idbGet(STORE_ANNOTS, key);
    const merged = mergeById(existing, docPayload.annotations, {
      mergeItem: mergeAnnotItem,
      kind: "annot",
      docKey: key,
      tombstones,
      clearedTombstones,
    });
    if (stableJson(existing || []) !== stableJson(merged)) {
      await idbSet(STORE_ANNOTS, key, merged);
      annotsChanged = true;
    }
    const meta = await idbGetLibraryMeta(key);
    if (meta && Number(meta.annotCount || 0) !== merged.length) {
      await idbSaveLibraryMeta({ ...meta, annotCount: merged.length });
    }
  }

  if (Array.isArray(docPayload.bookmarks)) {
    const existing = await idbGet(STORE_BOOKMARKS, key);
    const merged = mergeById(existing, docPayload.bookmarks, {
      kind: "bookmark",
      docKey: key,
      tombstones,
      clearedTombstones,
    });
    if (stableJson(existing || []) !== stableJson(merged)) {
      await idbSet(STORE_BOOKMARKS, key, merged);
      bookmarksChanged = true;
    }
  }

  for (const tKey of clearedTombstones) {
    await idbDelete(STORE_TOMBSTONES, tKey);
  }

  return {
    changed: annotsChanged || bookmarksChanged,
    annotsChanged,
    bookmarksChanged,
  };
}

export async function importReleafBackupPayload(payload, { mode = "merge" } = {}) {
  const compat = getBackupCompatibility(payload);
  if (compat === "incompatible-version") {
    throw new Error("Este backup foi criado por uma versão mais nova do Releaf. Atualize o app para importar.");
  }
  if (compat !== "ok") {
    throw new Error("Arquivo de backup inválido ou incompatível.");
  }

  const replace = mode === "replace";
  const inAnnots = payload.annotations && typeof payload.annotations === "object" ? payload.annotations : {};
  const inReading = payload.readingState && typeof payload.readingState === "object" ? payload.readingState : {};
  const inBookmarks = payload.bookmarks && typeof payload.bookmarks === "object" ? payload.bookmarks : {};
  const inMeta = Array.isArray(payload.libraryMeta) ? payload.libraryMeta : [];
  const inTombstones = payload.tombstones && typeof payload.tombstones === "object" ? payload.tombstones : {};

  if (replace) {
    await Promise.all([
      idbClearStore(STORE_ANNOTS),
      idbClearStore(STORE_READING),
      idbClearStore(STORE_BOOKMARKS),
      idbClearStore(STORE_TOMBSTONES),
    ]);
  }

  const tombstones = await idbPutTombstones(inTombstones);
  const clearedTombstones = [];

  let annotsMerged = 0;
  let bookmarksMerged = 0;
  let readingMerged = 0;
  const touchedDocs = new Set();
  const changedAnnotsDocs = new Set();
  const changedBookmarksDocs = new Set();
  const changedReadingDocs = new Set();
  const changedMetaDocs = new Set();
  const mergedAnnotCounts = new Map();

  for (const [key, list] of Object.entries(inAnnots)) {
    if (!key || !Array.isArray(list)) continue;
    const existing = replace ? [] : await idbGet(STORE_ANNOTS, key);
    const merged = mergeById(existing, list, {
      mergeItem: mergeAnnotItem,
      kind: "annot",
      docKey: key,
      tombstones,
      clearedTombstones,
    });
    mergedAnnotCounts.set(key, merged.length);
    if (replace || stableJson(existing || []) !== stableJson(merged)) {
      await idbSet(STORE_ANNOTS, key, merged);
      changedAnnotsDocs.add(key);
    }
    annotsMerged += list.length;
    touchedDocs.add(key);
  }

  // Also apply any incoming annot/comment tombstones to local annotations not present in inAnnots
  if (!replace) {
    const localAnnotEntries = await idbGetAllEntries(STORE_ANNOTS);
    for (const { key, value } of localAnnotEntries) {
      if (key in inAnnots || !Array.isArray(value)) continue;
      const filtered = mergeById(value, [], {
        mergeItem: mergeAnnotItem,
        kind: "annot",
        docKey: key,
        tombstones,
        clearedTombstones,
      });
      mergedAnnotCounts.set(key, filtered.length);
      if (stableJson(value) !== stableJson(filtered)) {
        await idbSet(STORE_ANNOTS, key, filtered);
        changedAnnotsDocs.add(key);
        touchedDocs.add(key);
      }
    }
  }

  for (const [key, list] of Object.entries(inBookmarks)) {
    if (!key || !Array.isArray(list)) continue;
    const existing = replace ? [] : await idbGet(STORE_BOOKMARKS, key);
    const merged = mergeById(existing, list, {
      kind: "bookmark",
      docKey: key,
      tombstones,
      clearedTombstones,
    });
    if (replace || stableJson(existing || []) !== stableJson(merged)) {
      await idbSet(STORE_BOOKMARKS, key, merged);
      changedBookmarksDocs.add(key);
    }
    bookmarksMerged += list.length;
    touchedDocs.add(key);
  }

  if (!replace) {
    const localBmEntries = await idbGetAllEntries(STORE_BOOKMARKS);
    for (const { key, value } of localBmEntries) {
      if (key in inBookmarks || !Array.isArray(value)) continue;
      const filtered = mergeById(value, [], {
        kind: "bookmark",
        docKey: key,
        tombstones,
        clearedTombstones,
      });
      if (stableJson(value) !== stableJson(filtered)) {
        await idbSet(STORE_BOOKMARKS, key, filtered);
        changedBookmarksDocs.add(key);
        touchedDocs.add(key);
      }
    }
  }

  const readingWinnerByKey = new Map();
  for (const [key, state] of Object.entries(inReading)) {
    if (!key || !state || typeof state !== "object") continue;
    const existing = replace ? null : await idbGet(STORE_READING, key);
    const takeIncoming =
      !existing ||
      Number(state.updatedAt || 0) > Number(existing.updatedAt || 0) ||
      (!existing.updatedAt && !state.updatedAt && Number(state.page || 0) > Number(existing.page || 0));
    readingWinnerByKey.set(key, takeIncoming ? "incoming" : "local");
    if (takeIncoming && stableJson(existing || null) !== stableJson(state)) {
      await idbSet(STORE_READING, key, state);
      readingMerged++;
      changedReadingDocs.add(key);
    }
    touchedDocs.add(key);
  }

  const localMetaRows = await idbListLibraryMeta();
  const localMetaMap = new Map(localMetaRows.map((m) => [m.key, m]));
  if (replace) {
    const incomingKeys = new Set(inMeta.map((m) => m?.key).filter(Boolean));
    for (const old of localMetaRows) {
      if (!incomingKeys.has(old.key) && !old.hasFile && !old.hasHandle) {
        await idbDeleteLibraryMeta(old.key);
        localMetaMap.delete(old.key);
        changedMetaDocs.add(old.key);
      }
    }
  }

  for (const inc of inMeta) {
    if (!inc?.key) continue;
    if (inc.key.startsWith("fp:")) {
      const legacy = legacyKeyFromMeta(inc);
      if (legacy) await migrateLegacyKeyIfNeeded(inc.key, legacy, localMetaMap);
    }

    const cur = localMetaMap.get(inc.key);
    const docTombKey = tombstoneKey("doc", inc.key);
    const deletedAt = Number(tombstones[docTombKey] || 0);
    const newestOpenedAt = Math.max(Number(cur?.lastOpenedAt || 0), Number(inc.lastOpenedAt || 0));
    if (deletedAt > 0) {
      if (deletedAt >= newestOpenedAt) {
        if (cur) {
          await Promise.all([
            idbDeleteLibraryMeta(inc.key),
            idbDeleteLibraryFile(inc.key),
            idbDeleteFileHandle(inc.key),
          ]);
          localMetaMap.delete(inc.key);
          changedMetaDocs.add(inc.key);
        }
        touchedDocs.add(inc.key);
        continue;
      }
      clearedTombstones.push(docTombKey);
      delete tombstones[docTombKey];
    }

    const incomingNewer = !cur || Number(inc.lastOpenedAt || 0) > Number(cur.lastOpenedAt || 0);
    const readingWinner = readingWinnerByKey.get(inc.key);
    const useIncomingProgress =
      readingWinner === "incoming" ? true : readingWinner === "local" ? false : incomingNewer;

    const mergedDriveId = incomingNewer
      ? (inc.driveFileId || cur?.driveFileId || null)
      : (cur?.driveFileId || inc.driveFileId || null);
    const mergedOneDriveId = incomingNewer
      ? (inc.onedriveItemId || cur?.onedriveItemId || null)
      : (cur?.onedriveItemId || inc.onedriveItemId || null);
    const mergedCloudAppFile = incomingNewer
      ? (inc.cloudAppFile !== undefined ? inc.cloudAppFile : (cur?.cloudAppFile || null))
      : (cur?.cloudAppFile || inc.cloudAppFile || null);

    let realAnnotCount = mergedAnnotCounts.get(inc.key);
    if (realAnnotCount === undefined) {
      const storedAnnots = await idbGet(STORE_ANNOTS, inc.key);
      realAnnotCount = Array.isArray(storedAnnots)
        ? storedAnnots.length
        : Math.max(Number(cur?.annotCount || 0), Number(inc.annotCount || 0));
    }

    const curNoteTs = Number(cur?.docNoteUpdatedAt || 0);
    const incNoteTs = Number(inc?.docNoteUpdatedAt || 0);
    const useIncomingNote = incNoteTs > curNoteTs || (!curNoteTs && !cur?.docNote && Boolean(inc?.docNote));
    const mergedDocNote = useIncomingNote ? (inc.docNote || "") : (cur?.docNote || "");
    const mergedDocNoteUpdatedAt = Math.max(curNoteTs, incNoteTs);
    const noteFields =
      mergedDocNote || mergedDocNoteUpdatedAt
        ? { docNote: mergedDocNote, docNoteUpdatedAt: mergedDocNoteUpdatedAt }
        : {};

    const base = cur
      ? {
          ...cur,
          title: incomingNewer ? (inc.title || cur.title) : (cur.title || inc.title),
          author: incomingNewer ? (inc.author ?? cur.author) : (cur.author || inc.author || ""),
          coverDataUrl: cur.coverDataUrl || inc.coverDataUrl || null,
          hasCloudCover: Boolean(cur.hasCloudCover || inc.hasCloudCover),
          driveFileId: mergedDriveId,
          onedriveItemId: mergedOneDriveId,
          cloudAppFile: mergedCloudAppFile,
          originDeviceId: cur.originDeviceId || inc.originDeviceId || null,
          originDeviceLabel: cur.originDeviceLabel || inc.originDeviceLabel || "",
          progressPct: useIncomingProgress ? (inc.progressPct ?? cur.progressPct) : cur.progressPct,
          progressLabel: useIncomingProgress ? (inc.progressLabel ?? cur.progressLabel) : cur.progressLabel,
          annotCount: realAnnotCount,
          lastOpenedAt: Math.max(Number(cur.lastOpenedAt || 0), Number(inc.lastOpenedAt || 0)),
          ...noteFields,
          ...mergeShelfState(cur, inc),
          ...mergeUserCategory(cur, inc),
        }
      : {
          ...inc,
          hasFile: false,
          pinned: false,
          hasHandle: false,
          driveFileId: mergedDriveId,
          onedriveItemId: mergedOneDriveId,
          cloudAppFile: mergedCloudAppFile,
          annotCount: realAnnotCount,
          ...noteFields,
        };
    const mergedMeta = {
      ...base,
      sourceKind: inferSourceKind(base),
    };

    if (!cur || stableJson(cur) !== stableJson(mergedMeta)) {
      await idbSaveLibraryMeta(mergedMeta);
      changedMetaDocs.add(inc.key);
    }
    localMetaMap.set(inc.key, mergedMeta);
    touchedDocs.add(inc.key);
  }

  // Apply doc tombstones to local-only entries not present in inMeta
  if (!replace) {
    for (const [key, cur] of [...localMetaMap.entries()]) {
      const docTombKey = tombstoneKey("doc", key);
      const deletedAt = Number(tombstones[docTombKey] || 0);
      if (deletedAt > 0) {
        if (deletedAt >= Number(cur.lastOpenedAt || 0)) {
          await Promise.all([
            idbDeleteLibraryMeta(key),
            idbDeleteLibraryFile(key),
            idbDeleteFileHandle(key),
          ]);
          localMetaMap.delete(key);
          changedMetaDocs.add(key);
          touchedDocs.add(key);
        } else {
          clearedTombstones.push(docTombKey);
          delete tombstones[docTombKey];
        }
      }
    }
  }

  for (const tKey of clearedTombstones) {
    await idbDelete(STORE_TOMBSTONES, tKey);
  }

  const annotPrefsChanged = mergeIncomingAnnotColorPrefs(payload.annotPrefs, { replace });

  const changedDocs = new Set([
    ...changedAnnotsDocs,
    ...changedBookmarksDocs,
    ...changedReadingDocs,
    ...changedMetaDocs,
  ]);

  return {
    docsTouched: touchedDocs.size,
    annotsMerged,
    bookmarksMerged,
    readingMerged,
    annotPrefsChanged,
    changed: changedDocs.size > 0 || annotPrefsChanged,
    changedDocs: [...changedDocs],
    changedAnnotsDocs: [...changedAnnotsDocs],
    changedBookmarksDocs: [...changedBookmarksDocs],
    changedReadingDocs: [...changedReadingDocs],
    changedMetaDocs: [...changedMetaDocs],
  };
}
