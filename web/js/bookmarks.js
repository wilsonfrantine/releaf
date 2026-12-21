/** Bookmarks controller ("Marca-página", IndexedDB-backed, separate from study annotations). */

import { S, isEbookPaged, isMobileViewport } from "./state.js";
import { docKey, idbClearTombstone, idbLoadBookmarks, idbRecordTombstone, idbSaveBookmarks } from "./storage.js";
import { $, clamp, el, toast, uid } from "./utils.js";

const DEFAULT_BOOKMARK_COLOR = "#c84b31";

function buildRibbonSvg() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 34");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute(
    "d",
    "M2 0h20a1 1 0 0 1 1 1v31.5a1 1 0 0 1-1.64.77L12 25.5l-9.36 7.77A1 1 0 0 1 1 32.5V1a1 1 0 0 1 1-1Z"
  );
  svg.appendChild(path);
  return svg;
}

export class BookmarksController {
  constructor({ reader, reflowReader, onEnsureReadMode, onCloseSidebarIfOverlay, onBookmarksChanged } = {}) {
    this.reader = reader;
    this.reflowReader = reflowReader;
    this.onEnsureReadMode = onEnsureReadMode;
    this.onCloseSidebarIfOverlay = onCloseSidebarIfOverlay;
    this.onBookmarksChanged = onBookmarksChanged;
    this._editingId = null;
    this._selectedColor = DEFAULT_BOOKMARK_COLOR;
  }

  isEditorOpen() {
    const pop = $("bookmarkPopover");
    return Boolean(pop && !pop.hidden);
  }

  init() {
    const pop = $("bookmarkPopover");
    if (pop) {
      pop.addEventListener("submit", async (e) => {
        e.preventDefault();
        await this.saveEditor();
      });
    }

    $("bookmarkPopoverClose")?.addEventListener("click", () => this.closeEditor());

    $("bookmarkDeleteBtn")?.addEventListener("click", async () => {
      if (!this._editingId || !S.doc) return;
      const id = this._editingId;
      const key = docKey(S.doc);
      this.closeEditor();
      S.bookmarks = S.bookmarks.filter((x) => x.id !== id);
      if (key) await idbRecordTombstone("bookmark", [key, id]);
      await idbSaveBookmarks(S.doc, S.bookmarks);
      this.paintSidebarList();
      this.syncButtons();
      this.onBookmarksChanged?.();
      toast("Marca-página removido.", 1600);
    });

    document.querySelectorAll("[data-bm-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._selectedColor = btn.dataset.bmColor || DEFAULT_BOOKMARK_COLOR;
        this.#syncColorDots();
      });
    });

    $("reflowBookmarkRibbon")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const bm = this.getCurrentBookmark();
      if (bm) this.openEditor(bm, e.currentTarget);
    });

    document.addEventListener("pointerdown", (e) => {
      const popEl = $("bookmarkPopover");
      if (!popEl || popEl.hidden) return;
      if (e.target.closest("#bookmarkPopover, .page-bookmark-ribbon")) return;
      this.closeEditor();
    });
  }

  #syncColorDots() {
    document.querySelectorAll("[data-bm-color]").forEach((btn) => {
      const active = (btn.dataset.bmColor || "").toLowerCase() === this._selectedColor.toLowerCase();
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  async loadForDoc(doc) {
    this.closeEditor();
    S.bookmarks = doc ? await idbLoadBookmarks(doc) : [];
    return S.bookmarks;
  }

  findByPage(pageNo) {
    return S.bookmarks.find((bm) => !bm.isReflow && bm.page === pageNo) || null;
  }

  findCurrentIndex() {
    if (!S.doc) return -1;
    if (S.doc.isReflow) {
      const chIdx = S.chapterIndex;
      const isPaged = isEbookPaged();
      const pos = this.reflowReader.getCurrentBookmarkPosition?.() || this.reflowReader.getProgressState();
      return S.bookmarks.findIndex((bm) => {
        if ((bm.chapterIndex ?? (bm.page - 1)) !== chIdx) return false;
        if (isPaged && typeof bm.pagedIndex === "number" && bm.pagedIndex === this.reflowReader.pagedIndex) {
          return true;
        }
        if (typeof bm.textOffset === "number" && typeof pos.textOffset === "number" && bm.textOffset > 0 && pos.textOffset > 0) {
          return Math.abs(bm.textOffset - pos.textOffset) < 120;
        }
        return Math.abs((bm.scrollRatio || 0) - (pos.scrollRatio || 0)) < 0.06;
      });
    }
    return S.bookmarks.findIndex((bm) => !bm.isReflow && bm.page === S.readPage);
  }

  getCurrentBookmark() {
    const idx = this.findCurrentIndex();
    return idx !== -1 ? S.bookmarks[idx] : null;
  }

  syncButtons() {
    const active = this.findCurrentIndex() !== -1;
    const btn = $("pillBookmarkBtn");
    if (btn) {
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    const pillLabel = $("pillBookmarkLabel");
    if (pillLabel) pillLabel.textContent = active ? "Editar marca-página" : "Marcar página";
    this.syncVisualRibbons();
  }

  renderPageRibbon(pageNo, wrap) {
    if (!wrap) return;
    const slot = wrap.querySelector(".reader-page-slot");
    if (!slot) return;
    const bm = this.findByPage(pageNo);
    const existing = slot.querySelector(".page-bookmark-ribbon");
    if (!bm) {
      existing?.remove();
      return;
    }

    const ribbon = existing || document.createElement("button");
    ribbon.type = "button";
    ribbon.className = "page-bookmark-ribbon";
    ribbon.style.setProperty("--bm-color", bm.color || DEFAULT_BOOKMARK_COLOR);
    const tip = `Marca-página: ${bm.title || `Página ${pageNo}`} (clique para editar)`;
    ribbon.title = tip;
    ribbon.setAttribute("aria-label", tip);
    if (!existing) {
      ribbon.appendChild(buildRibbonSvg());
      slot.appendChild(ribbon);
    }
    ribbon.onclick = (e) => {
      e.stopPropagation();
      const latest = this.findByPage(pageNo) || bm;
      this.openEditor(latest, ribbon);
    };
  }

  syncVisualRibbons() {
    if (!S.doc) {
      if ($("reflowBookmarkRibbon")) $("reflowBookmarkRibbon").hidden = true;
      return;
    }

    if (S.doc.isReflow) {
      const btn = $("reflowBookmarkRibbon");
      if (!btn) return;
      const bm = this.getCurrentBookmark();
      btn.hidden = !bm;
      if (bm) {
        btn.style.setProperty("--bm-color", bm.color || DEFAULT_BOOKMARK_COLOR);
        const tip = `Marca-página: ${bm.title || bm.label || "Posição"} (clique para editar)`;
        btn.title = tip;
        btn.setAttribute("aria-label", tip);
      }
      return;
    }

    if ($("reflowBookmarkRibbon")) $("reflowBookmarkRibbon").hidden = true;

    if (this.reader?.slots) {
      for (const [pageNo, wrap] of this.reader.slots.entries()) {
        this.renderPageRibbon(pageNo, wrap);
      }
    }

    const bmByPage = new Map();
    for (const bm of S.bookmarks) {
      if (!bm.isReflow && bm.page) bmByPage.set(bm.page, bm);
    }
    $("sidebarThumbList")?.querySelectorAll(".sidebar-thumb-item").forEach((btn) => {
      const pageNo = Number(btn.dataset.page);
      const bm = bmByPage.get(pageNo);
      const frame = btn.querySelector(".sidebar-thumb-frame");
      if (!frame) return;
      let mark = frame.querySelector(".thumb-bm-mark");
      if (bm) {
        if (!mark) {
          mark = el("span", "thumb-bm-mark");
          frame.appendChild(mark);
        }
        mark.style.setProperty("--bm-color", bm.color || DEFAULT_BOOKMARK_COLOR);
      } else {
        mark?.remove();
      }
    });
  }

  openEditor(bm, anchorEl = null) {
    const pop = $("bookmarkPopover");
    if (!pop || !bm || !S.doc) return;
    this._editingId = bm.id;
    this._selectedColor = bm.color || DEFAULT_BOOKMARK_COLOR;

    const posEl = $("bookmarkPopoverPos");
    if (posEl) {
      posEl.textContent = bm.isReflow
        ? bm.label || `Capítulo ${(bm.chapterIndex ?? 0) + 1}`
        : `Página ${bm.page} de ${S.doc.pageCount}`;
    }

    const titleInput = $("bookmarkTitleInput");
    if (titleInput) {
      titleInput.value = bm.title || "";
    }

    const pageWrap = $("bookmarkPageFieldWrap");
    const pageInput = $("bookmarkPageInput");
    if (pageWrap && pageInput) {
      pageWrap.hidden = Boolean(bm.isReflow);
      if (!bm.isReflow) {
        pageInput.max = String(S.doc.pageCount);
        pageInput.value = String(bm.page || 1);
      }
    }

    this.#syncColorDots();
    pop.hidden = false;
    this.#positionEditor(anchorEl);

    requestAnimationFrame(() => {
      titleInput?.focus();
      titleInput?.select();
    });
  }

  #positionEditor(anchorEl) {
    const pop = $("bookmarkPopover");
    const stage = $("stage");
    if (!pop || pop.hidden || !stage) return;

    if (isMobileViewport()) {
      const topbar = $("workspaceTopbar");
      const topbarHidden = $("viewWorkspace")?.classList.contains("is-topbar-hidden");
      const tbBottom = !topbarHidden && topbar ? topbar.getBoundingClientRect().bottom : 0;
      pop.style.left = "50%";
      pop.style.top = `${Math.round(Math.max(12, tbBottom + 10))}px`;
      pop.style.transform = "translateX(-50%)";
      return;
    }

    pop.style.transform = "none";
    const stageRect = stage.getBoundingClientRect();
    const popW = pop.offsetWidth || 290;
    const popH = pop.offsetHeight || 220;
    const topbar = $("workspaceTopbar");
    const topbarHidden = $("viewWorkspace")?.classList.contains("is-topbar-hidden");
    const minTop = !topbarHidden && topbar ? Math.max(10, topbar.getBoundingClientRect().bottom - stageRect.top + 8) : 12;

    let left = Math.max(12, stageRect.width - popW - 20);
    let top = minTop + 8;

    if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
      const ar = anchorEl.getBoundingClientRect();
      if (ar.width || ar.height) {
        left = clamp(ar.right - stageRect.left - popW, 10, Math.max(10, stageRect.width - popW - 10));
        const below = ar.bottom - stageRect.top + 8;
        const above = ar.top - stageRect.top - popH - 8;
        top =
          below + popH <= stageRect.height - 12
            ? Math.max(minTop, below)
            : Math.max(minTop, above);
      }
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  closeEditor() {
    this._editingId = null;
    const pop = $("bookmarkPopover");
    if (pop) pop.hidden = true;
  }

  async saveEditor() {
    if (!this._editingId || !S.doc) return;
    const idx = S.bookmarks.findIndex((x) => x.id === this._editingId);
    if (idx === -1) {
      this.closeEditor();
      return;
    }

    const bm = { ...S.bookmarks[idx] };
    const prevPage = bm.page;
    const rawTitle = ($("bookmarkTitleInput")?.value || "").trim();
    bm.color = this._selectedColor || DEFAULT_BOOKMARK_COLOR;

    let jumpedToNewPage = false;
    if (!bm.isReflow) {
      const rawPage = parseInt($("bookmarkPageInput")?.value || "", 10);
      const targetPage = Number.isNaN(rawPage)
        ? bm.page
        : clamp(rawPage, 1, Math.max(1, S.doc.pageCount));
      const existingAtTarget = S.bookmarks.find(
        (x) => !x.isReflow && x.id !== bm.id && x.page === targetPage
      );
      if (existingAtTarget) {
        toast(`A página ${targetPage} já possui um marca-página.`, 2200);
        return;
      }
      if (targetPage !== prevPage) {
        bm.page = targetPage;
        bm.label = `Pág. ${targetPage} / ${S.doc.pageCount}`;
        jumpedToNewPage = true;
      }
      if (!rawTitle || rawTitle === `Página ${prevPage}`) {
        bm.title = `Página ${bm.page}`;
      } else {
        bm.title = rawTitle;
      }
    } else {
      bm.title = rawTitle || bm.title || `Capítulo ${(bm.chapterIndex ?? 0) + 1}`;
    }

    bm.updatedAt = Date.now();
    S.bookmarks[idx] = bm;
    await idbSaveBookmarks(S.doc, S.bookmarks);
    this.closeEditor();
    this.paintSidebarList();
    this.syncButtons();
    this.onBookmarksChanged?.();
    if (jumpedToNewPage) {
      this.reader?.goToPage(bm.page);
    }
    toast("Marca-página atualizado ✓", 1800);
  }

  paintSidebarList() {
    const list = $("sidebarBookmarkList");
    const countEl = $("sidebarBookmarkCount");
    if (countEl) countEl.textContent = String(S.bookmarks.length);
    if (!list) return;
    list.replaceChildren();
    if (!S.doc || !S.bookmarks.length) {
      list.appendChild(
        el("li", "outline-empty", "Guarde pontos importantes para voltar depois. Use “Marcar página” no menu ou pressione B.")
      );
      return;
    }

    for (const bm of S.bookmarks) {
      const li = el("li", "bookmark-item");
      const dot = el("span", "bookmark-color-dot");
      dot.style.background = bm.color || DEFAULT_BOOKMARK_COLOR;

      const goBtn = el("button", "bookmark-jump");
      goBtn.type = "button";
      const pos =
        bm.label || (bm.isReflow ? `Capítulo ${(bm.chapterIndex ?? 0) + 1}` : `Página ${bm.page}`);
      const mainRow = el("span", "bookmark-main-row");
      mainRow.append(
        dot,
        el("span", "bookmark-title", bm.title || pos),
        el("span", "bookmark-pos", pos)
      );
      goBtn.append(mainRow);
      if (bm.snippet) {
        goBtn.appendChild(el("span", "bookmark-snippet", `“${bm.snippet}”`));
      }
      goBtn.onclick = () => {
        if (!S.doc) return;
        this.onEnsureReadMode?.();
        if (S.doc.isReflow) {
          this.reflowReader.goToBookmark(bm);
        } else {
          this.reader.goToPage(bm.page || 1);
        }
        this.onCloseSidebarIfOverlay?.();
      };

      const editBtn = el("button", "icon-mini-btn", "✎");
      editBtn.type = "button";
      editBtn.title = "Editar marca-página";
      editBtn.ariaLabel = "Editar marca-página";
      editBtn.onclick = (e) => {
        e.stopPropagation();
        this.onEnsureReadMode?.();
        if (!bm.isReflow && bm.page !== S.readPage) {
          this.reader.goToPage(bm.page || 1);
        }
        this.onCloseSidebarIfOverlay?.();
        this.openEditor(bm, isMobileViewport() ? null : editBtn);
      };

      const delBtn = el("button", "icon-mini-btn", "✕");
      delBtn.type = "button";
      delBtn.ariaLabel = "Remover marca-página";
      delBtn.onclick = async () => {
        if (this._editingId === bm.id) this.closeEditor();
        const key = docKey(S.doc);
        S.bookmarks = S.bookmarks.filter((x) => x.id !== bm.id);
        if (key && bm.id) await idbRecordTombstone("bookmark", [key, bm.id]);
        await idbSaveBookmarks(S.doc, S.bookmarks);
        this.paintSidebarList();
        this.syncButtons();
        this.onBookmarksChanged?.();
      };
      li.append(goBtn, editBtn, delBtn);
      list.appendChild(li);
    }
  }

  async toggleCurrent({ openEditorIfActive = false } = {}) {
    if (!S.doc) return;
    const idx = this.findCurrentIndex();
    if (idx !== -1) {
      const existing = S.bookmarks[idx];
      if (openEditorIfActive) {
        const anchor = S.doc.isReflow
          ? $("reflowBookmarkRibbon")
          : this.reader?.getSlot(existing.page)?.querySelector(".page-bookmark-ribbon");
        this.openEditor(existing, anchor);
        return;
      }
      if (this._editingId === existing.id) this.closeEditor();
      const key = docKey(S.doc);
      S.bookmarks.splice(idx, 1);
      if (key && existing.id) await idbRecordTombstone("bookmark", [key, existing.id]);
      await idbSaveBookmarks(S.doc, S.bookmarks);
      this.paintSidebarList();
      this.syncButtons();
      this.onBookmarksChanged?.();
      toast("Marca-página removido.", 1600);
      return;
    }

    const entry = S.doc.isReflow
      ? (() => {
          const bp = this.reflowReader.getCurrentBookmarkPosition();
          return {
            id: uid(),
            isReflow: true,
            chapterIndex: bp.chapterIndex,
            page: bp.page,
            pagedIndex: bp.pagedIndex,
            scrollRatio: bp.scrollRatio || 0,
            textOffset: bp.textOffset || 0,
            snippet: bp.snippet || "",
            title: bp.title,
            label: bp.label,
            color: DEFAULT_BOOKMARK_COLOR,
            createdAt: Date.now(),
          };
        })()
      : {
          id: uid(),
          isReflow: false,
          page: S.readPage,
          title: `Página ${S.readPage}`,
          label: `Pág. ${S.readPage} / ${S.doc.pageCount}`,
          color: DEFAULT_BOOKMARK_COLOR,
          createdAt: Date.now(),
        };

    const key = docKey(S.doc);
    if (key && entry.id) await idbClearTombstone("bookmark", [key, entry.id]);
    S.bookmarks.unshift(entry);
    await idbSaveBookmarks(S.doc, S.bookmarks);
    this.paintSidebarList();
    this.syncButtons();
    this.onBookmarksChanged?.();
    toast("Página marcada ✓", 3200, {
      actionLabel: "Editar",
      onAction: () => {
        const anchor = S.doc?.isReflow
          ? $("reflowBookmarkRibbon")
          : this.reader?.getSlot(entry.page)?.querySelector(".page-bookmark-ribbon");
        this.openEditor(entry, anchor);
      },
    });
  }
}
