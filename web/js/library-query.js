/** Pure query, filter, sort, cache-impact simulation, and thumbnail helpers for the bookshelf. */

import { sortEvictionCandidates } from "./shelf-policy.js";
import { resolveDocumentProfile } from "./utils.js";

export const DEFAULT_CACHE_MAX_BYTES = 500 * 1024 * 1024;
export const MANUAL_CACHE_CONFIRM_BYTES = 100 * 1024 * 1024;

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

export const COVER_THUMB_WIDTH = 400;
export const COVER_THUMB_HEIGHT = 560;
export const COVER_THUMB_QUALITY = 0.85;
export const COVER_THUMB_VERSION = 2;

export function imageUrlToThumb(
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

export function relativeTimeLabel(ts) {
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

