/** Sidebar navigation (outline, LRU page thumbnails, tabs, book header) and resizable panel layout. */

import { estimateChapterMinutes } from "./reflow-reader.js";
import { S, isDesktopWide, isMobileViewport, savePref } from "./state.js";
import { $, clamp, el } from "./utils.js";

const CUTTING = (m) => m === "ranges" || m === "chapters";

const DEFAULT_SIDEBAR_W = 284;
const DEFAULT_INSPECTOR_W = 304;
const MIN_SIDEBAR_W = 220;
const MIN_INSPECTOR_W = 240;
const MAX_PANEL_W = 520;
const MIN_STAGE_W = 320;

export function createSidebarNav({
  getReader,
  getReflowReader,
  getOrganizer,
  getAnnotations,
  getLibrary,
  getBookmarks,
  onSetMode,
  onClosePillPopover,
  onShowTopbar,
}) {
  let sidebarThumbObserver = null;
  let sidebarThumbsBuiltForDoc = null;
  const sidebarRenderedThumbs = new Map();
  let panelWidths = { sidebar: DEFAULT_SIDEBAR_W, inspector: DEFAULT_INSPECTOR_W };
  let tocCollapsedParents = new Set();
  let tocDocRef = null;

  function highlightActiveOutline(currentPage, activeAnchorId = "") {
    const list = $("sidebarTocList");
    if (!list || !S.doc?.outline?.length) return;
    let activeIdx = -1;
    if (S.doc.kind === "md" && activeAnchorId) {
      activeIdx = S.doc.outline.findIndex((entry) => entry.anchorId === activeAnchorId);
      if (activeIdx === -1) activeIdx = 0;
    } else {
      S.doc.outline.forEach((entry, idx) => {
        if (S.doc.isReflow) {
          if ((entry.chapterIndex ?? entry.page - 1) <= S.chapterIndex) activeIdx = idx;
        } else if (entry.page <= currentPage) {
          activeIdx = idx;
        }
      });
    }
    let activeBtn = null;
    list.querySelectorAll("button.outline-item[data-toc-idx]").forEach((btn) => {
      const idx = Number(btn.dataset.tocIdx);
      const isCurrent = S.mode === "read" && idx === activeIdx;
      btn.classList.toggle("is-current", isCurrent);
      if (isCurrent) activeBtn = btn;
    });
    if (activeBtn) {
      const group = activeBtn.closest(".outline-group");
      const sub = group?.querySelector(":scope > .outline-children");
      if (sub && sub.hidden && activeIdx !== Number(group?.dataset.parentIdx)) {
        sub.hidden = false;
        const pIdx = Number(group.dataset.parentIdx);
        tocCollapsedParents.delete(pIdx);
        const toggle = group.querySelector(":scope > .outline-row > .outline-toggle");
        if (toggle) toggle.setAttribute("aria-expanded", "true");
        group.classList.remove("is-collapsed");
      }
      if (S.sidebarOpen && S.sidebarTab === "outline") {
        activeBtn.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function entryRange(idx) {
    const list = S.doc?.outline || [];
    const entry = list[idx];
    let end = S.doc.pageCount;
    for (let j = idx + 1; j < list.length; j++) {
      if (list[j].level <= entry.level) {
        end = Math.max(entry.page, list[j].page - 1);
        break;
      }
    }
    return { start: entry.page, end };
  }

  function jumpToOutlineEntry(entry, idx = -1) {
    if (!S.doc) return;
    const reader = getReader();
    const reflowReader = getReflowReader();
    const organizer = getOrganizer();
    if (S.doc.isReflow) {
      if (S.mode !== "read") onSetMode("read");
      reflowReader.goToChapter(entry.chapterIndex ?? entry.page - 1, entry.anchorId || "", { recordJump: true });
    } else if (S.mode === "read") {
      reader.recordJumpFrom(S.readPage, entry.page);
      reader.goToPage(entry.page);
    } else if (S.mode === "extract") {
      const i = idx >= 0 ? idx : S.doc.outline.indexOf(entry);
      const range = i >= 0 ? entryRange(i) : { start: entry.page, end: entry.page };
      organizer.setSelection(range.start, range.end);
    } else if (CUTTING(S.mode)) {
      organizer.scrollToPage(entry.page);
    } else {
      onSetMode("read");
      reader.goToPage(entry.page);
    }
    if (isMobileViewport()) setSidebarOpen(false);
  }

  function syncSidebarTriggerStates() {
    const annotsOpen = S.sidebarOpen && S.sidebarTab === "annotations";
    const outlineOpen = S.sidebarOpen && S.sidebarTab === "outline";

    const annotBtn = $("annotOpenListBtn");
    if (annotBtn) {
      annotBtn.classList.toggle("is-active", annotsOpen);
      annotBtn.setAttribute("aria-expanded", String(annotsOpen));
    }
    $("pillAnnotsListBtn")?.classList.toggle("is-active", annotsOpen);

    const navStatusBtn = $("annotNavStatusBtn");
    if (navStatusBtn) {
      navStatusBtn.classList.toggle("is-active", outlineOpen);
      navStatusBtn.setAttribute("aria-expanded", String(outlineOpen));
    }

    if (S.doc?.isReflow) {
      const readStatusBtn = $("readStatusBtn");
      if (readStatusBtn) {
        readStatusBtn.classList.toggle("is-active", outlineOpen);
        readStatusBtn.setAttribute("aria-expanded", String(outlineOpen));
      }
    }
    getAnnotations().syncNotesPanelVisibility(annotsOpen);
  }

  async function renderSidebarThumb(pageNo, btn) {
    if (!S.doc) return;
    btn.dataset.loadingThumb = "1";
    try {
      const url = await S.doc.renderThumbnail(pageNo, 160);
      const ph = btn.querySelector(".sidebar-thumb-ph");
      if (!ph || !btn.isConnected) return;
      const img = new Image();
      img.alt = `Miniatura página ${pageNo}`;
      img.src = url;
      img.onload = () => {
        if (ph.isConnected) {
          ph.replaceWith(img);
          sidebarRenderedThumbs.delete(pageNo);
          sidebarRenderedThumbs.set(pageNo, btn);
          for (const [oldPage, oldBtn] of [...sidebarRenderedThumbs.entries()]) {
            if (sidebarRenderedThumbs.size <= 60) break;
            if (oldPage === pageNo || oldBtn.dataset.thumbVisible === "1") continue;
            const oldImg = oldBtn.querySelector("img");
            if (oldImg) oldImg.replaceWith(el("div", "sidebar-thumb-ph"));
            sidebarRenderedThumbs.delete(oldPage);
          }
        }
      };
    } catch {
      // Keep placeholder if thumbnail fails.
    } finally {
      delete btn.dataset.loadingThumb;
    }
  }

  function paintSidebarThumbBadges() {
    const counts = new Map();
    for (const item of S.annotations) {
      counts.set(item.page, (counts.get(item.page) || 0) + 1);
    }
    $("sidebarThumbList")?.querySelectorAll(".sidebar-thumb-item").forEach((btn) => {
      const pageNo = Number(btn.dataset.page);
      const n = counts.get(pageNo) || 0;
      const dot = btn.querySelector(".thumb-annot-dot");
      if (dot) {
        dot.hidden = n === 0;
        dot.textContent = n > 0 ? String(n) : "";
      }
    });
  }

  function highlightActiveSidebarThumb(currentPage) {
    const list = $("sidebarThumbList");
    if (!list) return;
    list.querySelectorAll(".sidebar-thumb-item").forEach((btn) => {
      const active = Number(btn.dataset.page) === currentPage;
      btn.classList.toggle("is-current", active);
      if (active && S.sidebarTab === "pages") {
        btn.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function buildSidebarThumbs() {
    const list = $("sidebarThumbList");
    const count = $("sidebarPagesCount");
    if (!list || !count) return;

    sidebarThumbObserver?.disconnect();
    list.replaceChildren();
    sidebarRenderedThumbs.clear();

    if (!S.doc) {
      sidebarThumbsBuiltForDoc = null;
      count.textContent = "0";
      return;
    }

    sidebarThumbsBuiltForDoc = S.doc;
    count.textContent = String(S.doc.pageCount);
    sidebarThumbObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const btn = entry.target;
          btn.dataset.thumbVisible = entry.isIntersecting ? "1" : "0";
          if (!entry.isIntersecting) continue;
          if (btn.querySelector("img") || btn.dataset.loadingThumb === "1") continue;
          const pageNo = Number(btn.dataset.page);
          renderSidebarThumb(pageNo, btn);
        }
      },
      { root: $("sidebarPagesPane"), rootMargin: "260px 0px" }
    );

    const reader = getReader();
    const organizer = getOrganizer();
    const frag = document.createDocumentFragment();
    for (let p = 1; p <= S.doc.pageCount; p++) {
      const li = el("li");
      const btn = el("button", "sidebar-thumb-item");
      btn.type = "button";
      btn.dataset.page = String(p);

      const frame = el("div", "sidebar-thumb-frame");
      frame.appendChild(el("div", "sidebar-thumb-ph"));

      const foot = el("div", "sidebar-thumb-foot");
      foot.append(el("span", "sidebar-thumb-num", `Pág. ${p}`), el("span", "thumb-annot-dot"));

      btn.append(frame, foot);
      btn.onclick = () => {
        if (S.mode === "read") {
          reader.goToPage(p);
        } else if (S.mode === "extract" || CUTTING(S.mode)) {
          organizer.scrollToPage(p);
        } else {
          onSetMode("read");
          reader.goToPage(p);
        }
        if (isMobileViewport()) setSidebarOpen(false);
      };

      li.appendChild(btn);
      frag.appendChild(li);
      sidebarThumbObserver.observe(btn);
    }
    list.appendChild(frag);
    paintSidebarThumbBadges();
    getBookmarks().syncVisualRibbons();
    highlightActiveSidebarThumb(S.readPage);
  }

  function ensureSidebarThumbs() {
    if (S.doc && !S.doc.isReflow && sidebarThumbsBuiltForDoc !== S.doc) {
      buildSidebarThumbs();
    }
  }

  function teardownSidebarThumbs() {
    sidebarThumbObserver?.disconnect();
    sidebarThumbObserver = null;
    $("sidebarThumbList")?.replaceChildren();
    sidebarThumbsBuiltForDoc = null;
  }

  function setSidebarTab(tab) {
    const valid =
      tab === "pages" || tab === "annotations" || tab === "bookmarks" ? tab : "outline";
    S.sidebarTab = valid;
    $("sidebarTabOutline")?.classList.toggle("is-active", S.sidebarTab === "outline");
    $("sidebarTabOutline")?.setAttribute("aria-selected", String(S.sidebarTab === "outline"));
    $("sidebarTabPages")?.classList.toggle("is-active", S.sidebarTab === "pages");
    $("sidebarTabPages")?.setAttribute("aria-selected", String(S.sidebarTab === "pages"));
    $("sidebarTabAnnotations")?.classList.toggle("is-active", S.sidebarTab === "annotations");
    $("sidebarTabAnnotations")?.setAttribute("aria-selected", String(S.sidebarTab === "annotations"));
    $("sidebarTabBookmarks")?.classList.toggle("is-active", S.sidebarTab === "bookmarks");
    $("sidebarTabBookmarks")?.setAttribute("aria-selected", String(S.sidebarTab === "bookmarks"));
    if ($("sidebarOutlinePane")) $("sidebarOutlinePane").hidden = S.sidebarTab !== "outline";
    if ($("sidebarPagesPane")) $("sidebarPagesPane").hidden = S.sidebarTab !== "pages";
    if ($("sidebarAnnotationsPane")) $("sidebarAnnotationsPane").hidden = S.sidebarTab !== "annotations";
    if ($("sidebarBookmarksPane")) $("sidebarBookmarksPane").hidden = S.sidebarTab !== "bookmarks";
    if (S.sidebarTab === "pages") {
      if (S.sidebarOpen) ensureSidebarThumbs();
      highlightActiveSidebarThumb(S.readPage);
    } else if (S.sidebarTab === "annotations") {
      getAnnotations().renderInspectorList();
    }
    syncSidebarTriggerStates();
  }

  function toggleSidebarTab(tab) {
    if (S.sidebarOpen && S.sidebarTab === tab) {
      setSidebarOpen(false);
      return;
    }
    setSidebarTab(tab);
    setSidebarOpen(true);
  }

  function syncSidebarBookHeader() {
    const titleEl = $("sidebarBookTitle");
    const metaEl = $("sidebarBookMeta");
    const coverEl = $("sidebarBookCover");
    if (!titleEl || !metaEl || !coverEl) return;
    if (!S.doc) {
      titleEl.textContent = "Documento";
      metaEl.textContent = "";
      coverEl.replaceChildren();
      return;
    }
    titleEl.textContent = S.doc.title || S.doc.name || "Documento";
    const countStr =
      S.doc.kind === "md"
        ? S.doc.outline?.length
          ? `${S.doc.outline.length} ${S.doc.outline.length === 1 ? "seção" : "seções"}`
          : `${(S.doc.totalWords || 0).toLocaleString("pt-BR")} palavras`
        : S.doc.isReflow
          ? `${S.doc.pageCount} cap.`
          : `${S.doc.pageCount} págs.`;
    metaEl.textContent = S.doc.author
      ? `${S.doc.author} · ${countStr}`
      : `${S.doc.formatLabel || "PDF"} · ${countStr}`;
    coverEl.replaceChildren();
    const coverUrl = getLibrary().getEntryCover(S.doc);
    if (coverUrl) {
      const img = document.createElement("img");
      img.src = coverUrl;
      img.alt = "";
      coverEl.appendChild(img);
    } else {
      coverEl.appendChild(el("span", "sidebar-book-fmt", S.doc.formatLabel || "PDF"));
    }
  }

  function paintSidebarOutline() {
    const container = $("sidebarDocNav");
    const list = $("sidebarTocList");
    const count = $("sidebarTocCount");
    if (!container || !list || !count) return;

    if (tocDocRef !== S.doc) {
      tocDocRef = S.doc;
      tocCollapsedParents = new Set();
    }

    list.replaceChildren();
    if (!S.doc) {
      container.hidden = true;
      return;
    }

    container.hidden = false;
    count.textContent = String(S.doc.outline.length);

    if (!S.doc.outline.length) {
      list.appendChild(
        el(
          "li",
          "outline-empty",
          S.doc.kind === "md"
            ? "Sem títulos neste documento."
            : S.doc.isReflow
              ? "Sem capítulos identificados neste arquivo."
              : "Sem marcadores válidos. Use a aba Páginas.",
        ),
      );
      return;
    }

    const isReflow = Boolean(S.doc.isReflow);
    const isMd = S.doc.kind === "md";
    const formatOutlineMeta = (entry) => {
      if (isMd) return "";
      if (!isReflow) return String(entry.page);
      const chIdx = entry.chapterIndex ?? entry.page - 1;
      const ch = S.doc.chapters?.[chIdx];
      const mins = ch ? estimateChapterMinutes(ch.wordCount) : 0;
      if ((entry.level || 1) === 1 && mins > 0) {
        return mins >= 60 ? `~${Math.floor(mins / 60)}h${mins % 60 ? `${mins % 60}m` : ""}` : `~${mins}m`;
      }
      return String(entry.page);
    };

    const makeItemBtn = (entry, idx) => {
      const btn = el("button", "outline-item");
      btn.type = "button";
      btn.dataset.tocIdx = String(idx);
      const stepPx = isMd ? 10 : 12;
      const indent = 10 + Math.max(0, (entry.level || 1) - 1) * stepPx;
      btn.style.paddingLeft = `${indent}px`;
      const metaText = formatOutlineMeta(entry);
      btn.append(
        el("span", "outline-title", entry.title),
        ...(metaText ? [el("span", "outline-page", metaText)] : []),
      );
      btn.onclick = () => jumpToOutlineEntry(entry, idx);
      return btn;
    };

    const outline = S.doc.outline;
    let i = 0;
    while (i < outline.length) {
      const entry = outline[i];
      const baseLevel = entry.level || 1;
      const children = [];
      let j = i + 1;
      while (j < outline.length && (outline[j].level || 1) > baseLevel) {
        children.push({ entry: outline[j], idx: j });
        j++;
      }

      if (!children.length) {
        const li = el("li");
        li.appendChild(makeItemBtn(entry, i));
        list.appendChild(li);
      } else {
        const parentIdx = i;
        const groupLi = el("li", "outline-group");
        groupLi.dataset.parentIdx = String(parentIdx);
        const collapsed = tocCollapsedParents.has(parentIdx);
        groupLi.classList.toggle("is-collapsed", collapsed);

        const row = el("div", "outline-row");
        const toggle = el("button", "outline-toggle");
        toggle.type = "button";
        toggle.setAttribute("aria-label", "Expandir ou recolher subcapítulos");
        toggle.setAttribute("aria-expanded", String(!collapsed));
        toggle.textContent = "▾";

        const subList = el("ul", "outline-children");
        subList.hidden = collapsed;
        for (const c of children) {
          const cli = el("li");
          cli.appendChild(makeItemBtn(c.entry, c.idx));
          subList.appendChild(cli);
        }

        toggle.onclick = (e) => {
          e.stopPropagation();
          const nowCollapsed = !subList.hidden;
          subList.hidden = nowCollapsed;
          groupLi.classList.toggle("is-collapsed", nowCollapsed);
          toggle.setAttribute("aria-expanded", String(!nowCollapsed));
          if (nowCollapsed) tocCollapsedParents.add(parentIdx);
          else tocCollapsedParents.delete(parentIdx);
        };

        const itemBtn = makeItemBtn(entry, parentIdx);
        itemBtn.style.paddingLeft = "4px";
        row.append(toggle, itemBtn);
        groupLi.append(row, subList);
        list.appendChild(groupLi);
      }

      i = j;
    }

    highlightActiveOutline(S.readPage);
  }

  function clampPanelWidth(side, rawWidth, otherWidth = 0) {
    const minW = side === "left" ? MIN_SIDEBAR_W : MIN_INSPECTOR_W;
    let maxW = MAX_PANEL_W;
    if (isDesktopWide()) {
      const reservedOther =
        side === "left"
          ? S.inspectorOpen
            ? otherWidth
            : 0
          : S.sidebarOpen
            ? otherWidth
            : 0;
      maxW = Math.min(MAX_PANEL_W, Math.max(minW, window.innerWidth - MIN_STAGE_W - reservedOther));
    } else {
      const ratio = side === "left" ? 0.84 : 0.9;
      maxW = Math.min(MAX_PANEL_W, Math.max(minW, Math.floor(window.innerWidth * ratio)));
    }
    return Math.round(
      clamp(Number(rawWidth) || (side === "left" ? DEFAULT_SIDEBAR_W : DEFAULT_INSPECTOR_W), minW, maxW)
    );
  }

  function applyPanelWidths({
    sidebarW = panelWidths.sidebar,
    inspectorW = panelWidths.inspector,
    persist = false,
  } = {}) {
    const nextSidebar = clampPanelWidth("left", sidebarW, inspectorW);
    const nextInspector = clampPanelWidth("right", inspectorW, nextSidebar);
    panelWidths = { sidebar: nextSidebar, inspector: nextInspector };
    const ws = $("viewWorkspace");
    if (ws) {
      ws.style.setProperty("--sidebar-w", `${nextSidebar}px`);
      ws.style.setProperty("--inspector-w", `${nextInspector}px`);
    }
    if (persist) {
      savePref("releaf-sidebar-w", String(nextSidebar));
      savePref("releaf-inspector-w", String(nextInspector));
    }
  }

  function loadPanelWidths() {
    try {
      const s = Number(localStorage.getItem("releaf-sidebar-w"));
      const i = Number(localStorage.getItem("releaf-inspector-w"));
      applyPanelWidths({
        sidebarW: Number.isFinite(s) && s > 0 ? s : DEFAULT_SIDEBAR_W,
        inspectorW: Number.isFinite(i) && i > 0 ? i : DEFAULT_INSPECTOR_W,
      });
    } catch {
      applyPanelWidths({ sidebarW: DEFAULT_SIDEBAR_W, inspectorW: DEFAULT_INSPECTOR_W });
    }
  }

  function bindPanelResizer(handleId, side) {
    const handle = $(handleId);
    const ws = $("viewWorkspace");
    const targetPanel = $(side === "left" ? "sidebar" : "inspector");
    if (!handle || !ws || !targetPanel) return;

    let dragState = null;

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || isMobileViewport()) return;
      e.preventDefault();
      const startW =
        Math.round(targetPanel.getBoundingClientRect().width) ||
        (side === "left" ? panelWidths.sidebar : panelWidths.inspector);
      dragState = { pointerId: e.pointerId, startX: e.clientX, startW };
      handle.setPointerCapture?.(e.pointerId);
      handle.classList.add("is-dragging");
      ws.classList.add("is-resizing-panel");
    });

    handle.addEventListener("pointermove", (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const delta = side === "left" ? e.clientX - dragState.startX : dragState.startX - e.clientX;
      const rawW = dragState.startW + delta;
      if (side === "left") {
        applyPanelWidths({ sidebarW: rawW, inspectorW: panelWidths.inspector });
      } else {
        applyPanelWidths({ sidebarW: panelWidths.sidebar, inspectorW: rawW });
      }
    });

    const finishDrag = (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      dragState = null;
      handle.releasePointerCapture?.(e.pointerId);
      handle.classList.remove("is-dragging");
      ws.classList.remove("is-resizing-panel");
      applyPanelWidths({ persist: true });
      window.dispatchEvent(new Event("resize"));
    };

    handle.addEventListener("pointerup", finishDrag);
    handle.addEventListener("pointercancel", finishDrag);

    handle.addEventListener("dblclick", (e) => {
      e.preventDefault();
      if (side === "left") {
        applyPanelWidths({ sidebarW: DEFAULT_SIDEBAR_W, inspectorW: panelWidths.inspector, persist: true });
      } else {
        applyPanelWidths({ sidebarW: panelWidths.sidebar, inspectorW: DEFAULT_INSPECTOR_W, persist: true });
      }
      window.dispatchEvent(new Event("resize"));
    });
  }

  function initPanelResizers() {
    loadPanelWidths();
    bindPanelResizer("sidebarResizer", "left");
    bindPanelResizer("inspectorResizer", "right");
  }

  function setSidebarOpen(open) {
    S.sidebarOpen = open;
    if (open) {
      onClosePillPopover?.();
      onShowTopbar?.();
      applyPanelWidths();
    }
    const ws = $("viewWorkspace");
    if (ws) ws.classList.toggle("sidebar-closed", !open);
    for (const id of ["wsSidebarBtn", "pillToolSidebarBtn"]) {
      const btn = $(id);
      if (!btn) continue;
      btn.classList.toggle("is-active", open);
      btn.setAttribute("aria-expanded", String(open));
    }
    const backdrop = $("sidebarBackdrop");
    if (backdrop) backdrop.hidden = !(open && !isDesktopWide());
    if (open && S.sidebarTab === "pages") {
      ensureSidebarThumbs();
    }
    syncSidebarTriggerStates();
  }

  function setInspectorOpen(open) {
    S.inspectorOpen = open;
    if (open) {
      onClosePillPopover?.();
      if (S.mode !== "read") onShowTopbar?.();
      applyPanelWidths();
    }
    if (!open) {
      for (const d of document.querySelectorAll("#paneReadSettings details.opt-section[open]")) {
        d.open = false;
      }
    }
    const ws = $("viewWorkspace");
    if (ws) ws.classList.toggle("inspector-closed", !open);
    for (const id of ["inspectorToggle", "pillInspectorBtn", "pillOptionsBtn"]) {
      const btn = $(id);
      if (!btn) continue;
      btn.classList.toggle("is-active", open);
      btn.setAttribute("aria-expanded", String(open));
    }
    const backdrop = $("inspectorBackdrop");
    if (backdrop) backdrop.hidden = !(open && (S.mode === "read" || !isDesktopWide()));
  }

  return {
    highlightActiveOutline,
    jumpToOutlineEntry,
    setSidebarTab,
    syncSidebarTriggerStates,
    toggleSidebarTab,
    syncSidebarBookHeader,
    paintSidebarOutline,
    teardownSidebarThumbs,
    paintSidebarThumbBadges,
    highlightActiveSidebarThumb,
    setSidebarOpen,
    setInspectorOpen,
    applyPanelWidths,
    initPanelResizers,
  };
}
