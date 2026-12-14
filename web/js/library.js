/** Local bookshelf & offline document cache controller ("Estante"). */

import { S, saveLibraryPrefs } from "./state.js";
import {
  docKey,
  estimateStorageUsage,
  idbClearLibrary,
  idbDeleteLibraryFile,
  idbDeleteLibraryMeta,
  idbGetLibraryMeta,
  idbHasLibraryFile,
  idbListLibraryMeta,
  idbLoadLibraryFile,
  idbSaveLibraryFile,
  idbSaveLibraryMeta,
  legacyDocKey,
  requestPersistentStorage,
} from "./storage.js";
import { $, clamp, debounce, el, fmtSize, hideAppLoader, showAppLoader, toast } from "./utils.js";

const AUTO_CACHE_MAX_BYTES = 250 * 1024 * 1024;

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
  constructor({ onOpenFile, onRequestReopen, onRequestShelf, onStateChanged } = {}) {
    this.onOpenFile = onOpenFile;
    this.onRequestReopen = onRequestReopen;
    this.onRequestShelf = onRequestShelf;
    this.onStateChanged = onStateChanged;

    this.filter = "all";
    this.query = "";
    this.isOpen = false;
    this._currentHasFile = false;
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
    $("libSettingsBtn")?.addEventListener("click", () => {
      const panel = $("libSettingsPanel");
      const btn = $("libSettingsBtn");
      if (!panel || !btn) return;
      const open = panel.hidden;
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      btn.classList.toggle("is-active", open);
    });
    $("libSettingsCloseBtn")?.addEventListener("click", () => {
      const panel = $("libSettingsPanel");
      const btn = $("libSettingsBtn");
      if (panel) panel.hidden = true;
      if (btn) {
        btn.setAttribute("aria-expanded", "false");
        btn.classList.remove("is-active");
      }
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

    $("libPdfLimitSelect")?.addEventListener("change", (e) => {
      S.libraryPrefs.pdfMaxMb = Number(e.target.value) || 0;
      saveLibraryPrefs(S.libraryPrefs);
      this.syncPrefsUI();
    });

    const clearBtn = $("libClearAllBtn");
    clearBtn?.addEventListener("click", async () => {
      if (!S.libraryItems.length) return;
      if (!clearBtn.classList.contains("is-armed")) {
        clearBtn.classList.add("is-armed");
        clearBtn.textContent = "Confirmar limpeza?";
        clearTimeout(this._clearArmTimer);
        this._clearArmTimer = setTimeout(() => {
          clearBtn.classList.remove("is-armed");
          clearBtn.textContent = "Limpar biblioteca";
        }, 4000);
        return;
      }
      clearTimeout(this._clearArmTimer);
      clearBtn.classList.remove("is-armed");
      clearBtn.textContent = "Limpar estante";
      await idbClearLibrary();
      this._currentHasFile = false;
      await this.refresh();
      this.updateStorageBanner();
      toast("Estante local limpa (anotações mantidas).", 2600);
    });

    $("pinDocOfflineBtn")?.addEventListener("click", () => this.togglePinCurrentDoc());
  }

  syncPrefsUI() {
    const autoCheck = $("libAutoSaveCheck");
    const limitSel = $("libPdfLimitSelect");
    if (autoCheck) autoCheck.checked = Boolean(S.libraryPrefs.autoSave);
    if (limitSel) {
      limitSel.value = String(S.libraryPrefs.pdfMaxMb);
      limitSel.disabled = !S.libraryPrefs.autoSave;
    }
  }

  async refresh() {
    S.libraryItems = await idbListLibraryMeta();
    const currentKey = docKey(S.doc);
    const activeMeta = currentKey ? S.libraryItems.find((x) => x.key === currentKey) : null;
    this._currentHasFile = Boolean(activeMeta?.hasFile);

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
    const text = this._currentHasFile
      ? "Salvo offline ✓ (remover)"
      : "Guardar na estante offline";
    if (lbl) lbl.textContent = text;
    else btn.textContent = text;
    btn.classList.toggle("is-active", this._currentHasFile);
  }

  async updateStorageBanner() {
    const elInfo = $("libStorageInfo");
    if (!elInfo) return;
    const est = await estimateStorageUsage();
    const cachedBytes = S.libraryItems.reduce((acc, it) => acc + (it.hasFile ? it.size || 0 : 0), 0);
    const parts = [`${S.libraryItems.length} ${S.libraryItems.length === 1 ? "item" : "itens"}`];
    if (cachedBytes > 0) parts.push(`${fmtSize(cachedBytes)} offline`);
    else if (est.usage > 0) parts.push(`${fmtSize(est.usage)} em uso`);
    if (est.persisted) parts.push("armazenamento protegido");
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
    const btn = $("libSettingsBtn");
    if (panel) panel.hidden = true;
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      btn.classList.remove("is-active");
    }
  }

  async #ensureAutoCacheSpace(neededBytes, excludeKey) {
    const est = await estimateStorageUsage();
    const cap =
      est.quota > 0
        ? Math.min(AUTO_CACHE_MAX_BYTES, Math.floor(est.quota * 0.65))
        : AUTO_CACHE_MAX_BYTES;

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
    if (!key) return { skippedLargePdf: false };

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

    let hasFile = await idbHasLibraryFile(key);
    let skippedLargePdf = false;
    const maxPdfBytes = (Number(S.libraryPrefs.pdfMaxMb) || 0) * 1024 * 1024;
    const maxEbookBytes = 50 * 1024 * 1024;

    if (!hasFile && doc.file && S.libraryPrefs.autoSave) {
      const canSave = doc.isReflow
        ? doc.size <= maxEbookBytes
        : maxPdfBytes > 0 && doc.size <= maxPdfBytes;

      if (canSave) {
        const space = await this.#ensureAutoCacheSpace(doc.size || 0, key);
        if (space.ok) {
          const ok = await idbSaveLibraryFile(key, doc.file);
          if (ok) {
            hasFile = true;
            requestPersistentStorage();
          }
        }
      } else if (!doc.isReflow && maxPdfBytes > 0) {
        skippedLargePdf = true;
      }
    }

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
      hasFile,
      pinned: Boolean(existing?.pinned),
      progressPct: clamp(Math.round(progressPct || 0), 0, 100),
      progressLabel: progressLabel || (doc.isReflow ? `Cap. 1/${doc.pageCount}` : `1/${doc.pageCount}`),
      annotCount: annotCount || 0,
      lastOpenedAt: Date.now(),
    };

    await idbSaveLibraryMeta(entry);
    await this.refresh();
    return { skippedLargePdf, limitMb: S.libraryPrefs.pdfMaxMb, hasFile };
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
  }

  async togglePinCurrentDoc() {
    if (!S.doc) return;
    const key = docKey(S.doc);
    if (!key) return;
    const existing = await idbGetLibraryMeta(key);
    const hasFile = await idbHasLibraryFile(key);

    if (hasFile) {
      await idbDeleteLibraryFile(key);
      if (existing) {
        await idbSaveLibraryMeta({ ...existing, hasFile: false, pinned: false });
      }
      this._currentHasFile = false;
      await this.refresh();
      toast("Removido do cache offline (progresso e notas mantidos).", 2400);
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
      await idbSaveLibraryMeta({ ...existing, hasFile: true, pinned: true, lastOpenedAt: Date.now() });
    }
    this._currentHasFile = true;
    await this.refresh();
    toast("Documento salvo na biblioteca offline ✓", 2400);
  }

  async openLibraryEntry(key) {
    const cachedMeta = S.libraryItems.find((it) => it.key === key);
    if (cachedMeta && !cachedMeta.hasFile) {
      // Keep user gesture synchronous on iOS/mobile before opening file picker.
      this.closeModal();
      toast(`"${cachedMeta.name}" não está em cache offline — selecione o arquivo para retomar.`, 3400);
      this.onRequestReopen?.(cachedMeta);
      return;
    }

    const meta = cachedMeta || (await idbGetLibraryMeta(key));
    if (!meta) return;

    showAppLoader("Carregando da biblioteca…", 90);
    try {
      const file = await idbLoadLibraryFile(key);
      if (file) {
        this.closeModal({ openingFile: true });
        await this.onOpenFile?.(file);
        return;
      }
    } finally {
      hideAppLoader();
    }

    this.closeModal();
    toast(`"${meta.name}" não está em cache offline — selecione o arquivo para retomar.`, 3400);
    this.onRequestReopen?.(meta);
  }

  async toggleEntryFileCache(meta) {
    if (meta.hasFile) {
      await idbDeleteLibraryFile(meta.key);
      await idbSaveLibraryMeta({ ...meta, hasFile: false, pinned: false });
      await this.refresh();
      await this.updateStorageBanner();
      toast("Arquivo offline removido (notas mantidas).", 2200);
      return;
    }

    if (docKey(S.doc) === meta.key && S.doc?.file) {
      await this.togglePinCurrentDoc();
      await this.updateStorageBanner();
      return;
    }

    this.closeModal();
    toast(`Selecione "${meta.name}" para salvá-lo na biblioteca offline.`, 3200);
    this.onRequestReopen?.(meta);
  }

  async deleteLibraryEntry(key) {
    await Promise.all([idbDeleteLibraryMeta(key), idbDeleteLibraryFile(key)]);
    await this.refresh();
    await this.updateStorageBanner();
    toast("Removido da biblioteca.", 1800);
  }

  openRemoveModal(item) {
    const modal = $("recentRemoveModal");
    if (!modal || !item) return;
    this._pendingRemoveItem = item;
    if ($("recentRemoveDocName")) {
      $("recentRemoveDocName").textContent = item.title || item.name || "";
    }
    const freeBtn = $("recentFreeSpaceBtn");
    const hint = $("recentRemoveHint");
    if (item.hasFile) {
      if (hint) {
        hint.textContent = "Libere espaço mantendo o título e notas, ou remova tudo da biblioteca.";
      }
      if (freeBtn) {
        freeBtn.textContent = `Liberar espaço (${fmtSize(item.size)})`;
        freeBtn.hidden = false;
      }
    } else {
      if (hint) {
        hint.textContent = "Este título já está só na lista. Deseja removê-lo da biblioteca?";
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
    toast("Espaço liberado — título mantido na lista.", 2400);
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

    const hasItems = S.libraryItems.length > 0;
    if (shelfSec) shelfSec.hidden = !hasItems;
    if (emptyHome) emptyHome.hidden = hasItems;
    homeCard?.classList.toggle("has-books", hasItems);
    if (clearBtn) clearBtn.disabled = !hasItems;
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
      openBtn.dataset.tip = `${docTitle} · ${fmtSize(item.size)} · ${item.hasFile ? "Offline" : "Disco"}`;
      openBtn.addEventListener("click", () => this.openLibraryEntry(item.key));

      const cover = this.#buildCoverNode(item);
      if (!item.hasFile) {
        cover.appendChild(el("span", "lib-disk-badge", "Disco"));
      }
      const delBtn = el("button", "recent-remove-btn", "✕");
      delBtn.type = "button";
      delBtn.dataset.tip = "Remover ou liberar espaço";
      delBtn.setAttribute("aria-label", `Remover ou liberar espaço de ${docTitle}`);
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

      openBtn.append(cover, body);

      const foot = el("div", "lib-card-foot");
      const statusTag = el(
        "button",
        `lib-cache-pill${item.hasFile ? " is-cached" : ""}`,
        item.hasFile ? "Offline ✓" : "Salvar offline",
      );
      statusTag.type = "button";
      statusTag.dataset.tip = item.hasFile
        ? "Salvo no cache offline (clique para liberar espaço)"
        : "Somente histórico — clique para salvar arquivo offline";
      statusTag.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleEntryFileCache(item);
      });

      const rightFoot = el("div", "lib-card-actions");
      rightFoot.appendChild(el("span", "lib-time", relativeTimeLabel(item.lastOpenedAt)));

      foot.append(statusTag, rightFoot);
      card.append(openBtn, foot);
      grid.appendChild(card);
    }
  }
}
