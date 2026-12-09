/** Bookmarks controller (IndexedDB-backed, separate from study annotations). */

import { S } from "./state.js";
import { idbLoadBookmarks, idbSaveBookmarks } from "./storage.js";
import { $, el, toast, uid } from "./utils.js";

export class BookmarksController {
  constructor({ reader, reflowReader, onEnsureReadMode, onCloseSidebarIfOverlay } = {}) {
    this.reader = reader;
    this.reflowReader = reflowReader;
    this.onEnsureReadMode = onEnsureReadMode;
    this.onCloseSidebarIfOverlay = onCloseSidebarIfOverlay;
  }

  async loadForDoc(doc) {
    S.bookmarks = doc ? await idbLoadBookmarks(doc) : [];
    return S.bookmarks;
  }

  findCurrentIndex() {
    if (!S.doc) return -1;
    if (S.doc.isReflow) {
      const chIdx = S.chapterIndex;
      const isPaged = S.ebookPrefs.layout === "paged";
      const st = this.reflowReader.getProgressState();
      return S.bookmarks.findIndex((bm) => {
        if (bm.chapterIndex !== chIdx) return false;
        if (isPaged && typeof bm.pagedIndex === "number" && bm.pagedIndex === this.reflowReader.pagedIndex) {
          return true;
        }
        return Math.abs((bm.scrollRatio || 0) - (st.scrollRatio || 0)) < 0.06;
      });
    }
    return S.bookmarks.findIndex((bm) => !bm.isReflow && bm.page === S.readPage);
  }

  syncButtons() {
    const active = this.findCurrentIndex() !== -1;
    for (const id of ["readBookmarkBtn", "pillBookmarkBtn"]) {
      const btn = $(id);
      if (!btn) continue;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
      if (id === "readBookmarkBtn") {
        btn.dataset.tip = active ? "Remover favorito (B)" : "Favoritar posição (B)";
        btn.removeAttribute("title");
      }
    }
    const pillLabel = $("pillBookmarkLabel");
    if (pillLabel) pillLabel.textContent = active ? "Remover favorito" : "Favoritar posição";
  }

  paintSidebarList() {
    const list = $("sidebarBookmarkList");
    const countEl = $("sidebarBookmarkCount");
    if (countEl) countEl.textContent = String(S.bookmarks.length);
    if (!list) return;
    list.replaceChildren();
    if (!S.doc || !S.bookmarks.length) {
      list.appendChild(
        el("li", "outline-empty", "Nenhum favorito ainda. Clique no ícone de marcador ou pressione B.")
      );
      return;
    }

    for (const bm of S.bookmarks) {
      const li = el("li", "bookmark-item");
      const goBtn = el("button", "bookmark-jump");
      goBtn.type = "button";
      const pos =
        bm.label || (bm.isReflow ? `Capítulo ${(bm.chapterIndex ?? 0) + 1}` : `Página ${bm.page}`);
      goBtn.append(
        el("span", "bookmark-title", bm.title || pos),
        el("span", "bookmark-pos", pos)
      );
      goBtn.onclick = () => {
        if (!S.doc) return;
        this.onEnsureReadMode?.();
        if (S.doc.isReflow) {
          this.reflowReader.goToChapter(bm.chapterIndex ?? 0, "", {
            scrollRatio: bm.scrollRatio || 0,
          });
        } else {
          this.reader.goToPage(bm.page || 1);
        }
        this.onCloseSidebarIfOverlay?.();
      };

      const delBtn = el("button", "icon-mini-btn", "✕");
      delBtn.type = "button";
      delBtn.ariaLabel = "Remover favorito";
      delBtn.onclick = async () => {
        S.bookmarks = S.bookmarks.filter((x) => x.id !== bm.id);
        await idbSaveBookmarks(S.doc, S.bookmarks);
        this.paintSidebarList();
        this.syncButtons();
      };
      li.append(goBtn, delBtn);
      list.appendChild(li);
    }
  }

  async toggleCurrent() {
    if (!S.doc) return;
    const idx = this.findCurrentIndex();
    if (idx !== -1) {
      S.bookmarks.splice(idx, 1);
      await idbSaveBookmarks(S.doc, S.bookmarks);
      this.paintSidebarList();
      this.syncButtons();
      toast("Favorito removido.", 1600);
      return;
    }

    const entry = S.doc.isReflow
      ? (() => {
          const ch = S.doc.chapters[S.chapterIndex];
          const st = this.reflowReader.getProgressState();
          return {
            id: uid(),
            isReflow: true,
            chapterIndex: S.chapterIndex,
            page: S.chapterIndex + 1,
            pagedIndex: S.ebookPrefs.layout === "paged" ? this.reflowReader.pagedIndex : undefined,
            scrollRatio: st.scrollRatio || 0,
            title: ch?.title || `Capítulo ${S.chapterIndex + 1}`,
            label: this.reflowReader.getPageStatusLabel() || `Cap. ${S.chapterIndex + 1}`,
            createdAt: Date.now(),
          };
        })()
      : {
          id: uid(),
          isReflow: false,
          page: S.readPage,
          title: `Página ${S.readPage}`,
          label: `Pág. ${S.readPage} / ${S.doc.pageCount}`,
          createdAt: Date.now(),
        };

    S.bookmarks.unshift(entry);
    await idbSaveBookmarks(S.doc, S.bookmarks);
    this.paintSidebarList();
    this.syncButtons();
    toast("Posição favoritada ✓", 1800);
  }
}
