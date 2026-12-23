/** Workspace reading chrome: fullscreen, topbar auto-hide/pin, history exit hint, scrubber, status & bottom pill. */

import {
  computeReflowScrollTarget,
  extractReflowScrubberSnippet,
  mapRotatedAxis,
} from "./reflow-reader.js";
import { S, isDesktopWide, isEbookPaged, isMobileViewport, savePref, segments } from "./state.js";
import { docKey } from "./storage.js";
import { $, clamp, classifyDocumentProfile, el, fileStem, resolveDocumentProfile, toast } from "./utils.js";

export const TOPBAR_TOOL_ITEMS = [
  { key: "search", btnId: "readSearchBtn", prefId: "prefTopbarSearch" },
  { key: "view", btnId: "desktopViewBtn", prefId: "prefTopbarView" },
  { key: "annotate", btnId: "readAnnotBtn", prefId: "prefTopbarAnnotate" },
  { key: "pin", btnId: "topbarPinBtn", prefId: "prefTopbarPin" },
];


export function createReadingChromeController(deps) {
  let topbarHidden = false;
  let suppressTopbarUntil = 0;
  let silentHistorySync = false;
  let silentHistoryTimer = null;
  let backExitHintTimer = null;
  let isScrubberDragging = false;
  let centerTapTimer = null;
  let jumpBackHideTimer = null;

  function cancelCenterTapToggle() {
    clearTimeout(centerTapTimer);
    centerTapTimer = null;
  }

  function suppressTopbarAutoHide(ms = 380) {
    suppressTopbarUntil = Math.max(suppressTopbarUntil, performance.now() + ms);
  }

  let isFullscreenModeState = false;
  let fullscreenPrevState = null;

  function getNativeFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function syncFullscreenUI() {
    const btn = $("pillFullscreenBtn");
    const lbl = $("pillFullscreenLabel");
    if (btn) {
      btn.classList.toggle("is-active", isFullscreenModeState);
      btn.setAttribute("aria-pressed", String(isFullscreenModeState));
    }
    if (lbl) {
      lbl.textContent = isFullscreenModeState ? "Sair da tela cheia" : "Tela cheia";
    }
    $("viewWorkspace")?.classList.toggle("is-fullscreen", isFullscreenModeState);
  }

  function applyFullscreenUIState(active) {
    if (active === isFullscreenModeState) {
      syncFullscreenUI();
      return;
    }
    isFullscreenModeState = active;
    if (active) {
      fullscreenPrevState = {
        sidebarOpen: S.sidebarOpen,
        inspectorOpen: S.inspectorOpen,
        topbarHidden,
      };
      setPillPopover(null);
      if (S.sidebarOpen) deps.setSidebarOpen(false);
      if (S.inspectorOpen) deps.setInspectorOpen(false);
      setTopbarHidden(true);
    } else {
      const prev = fullscreenPrevState;
      fullscreenPrevState = null;
      if (prev) {
        if (prev.sidebarOpen && isDesktopWide()) deps.setSidebarOpen(true);
        if (prev.inspectorOpen && isDesktopWide()) deps.setInspectorOpen(true);
        setTopbarHidden(S.topbarPinned ? false : prev.topbarHidden);
      } else {
        setTopbarHidden(false);
      }
    }
    syncFullscreenUI();
  }

  async function toggleFullscreenMode(force = null) {
    const target = force === null ? !isFullscreenModeState : Boolean(force);
    if (target && (!S.doc || S.showingHome)) return;
    if (target) {
      if (S.mode !== "read") deps.setMode("read");
      applyFullscreenUIState(true);
      const root = document.documentElement;
      const req = root.requestFullscreen || root.webkitRequestFullscreen;
      if (typeof req === "function" && !getNativeFullscreenElement()) {
        try {
          await req.call(root);
        } catch {
          // Fallback to internal distraction-free state when native Fullscreen API is unavailable/denied.
        }
      }
    } else {
      if (getNativeFullscreenElement()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (typeof exit === "function") {
          try {
            await exit.call(document);
          } catch {
            // Ignore exit errors and still restore UI below.
          }
        }
      }
      applyFullscreenUIState(false);
    }
  }

  function setTopbarHidden(hidden) {
    const canHide =
      S.mode === "read" &&
      !deps.textEditor.isEditing() &&
      Boolean(S.doc) &&
      (!S.topbarPinned || isFullscreenModeState) &&
      !S.showingHome &&
      !S.showingResults &&
      !S.sidebarOpen &&
      !S.inspectorOpen &&
      !S.annotBarOpen &&
      !deps.search.isOpen &&
      !isScrubberDragging &&
      ($("modeMenuPopover")?.hidden ?? true) &&
      ($("pillViewPopover")?.hidden ?? true) &&
      ($("pillMorePopover")?.hidden ?? true) &&
      ($("pillJumpPopover")?.hidden ?? true) &&
      ($("bookmarkPopover")?.hidden ?? true);
    const next = Boolean(hidden) && canHide;
    if (next === topbarHidden) return;
    topbarHidden = next;
    $("viewWorkspace")?.classList.toggle("is-topbar-hidden", topbarHidden);
  }

  function setTopbarPinned(pinned, { silent = false } = {}) {
    S.topbarPinned = Boolean(pinned);
    savePref("releaf-topbar-pinned", String(S.topbarPinned));
    const menuBtn = $("pillPinTopbarBtn");
    if (menuBtn) {
      menuBtn.classList.toggle("is-active", S.topbarPinned);
      menuBtn.setAttribute("aria-pressed", String(S.topbarPinned));
    }
    const topBtn = $("topbarPinBtn");
    if (topBtn) {
      topBtn.classList.toggle("is-active", S.topbarPinned);
      topBtn.setAttribute("aria-pressed", String(S.topbarPinned));
      const tip = S.topbarPinned
        ? "Barra superior fixada (clique para auto-ocultar)"
        : "Fixar barra superior (desativar auto-ocultar)";
      topBtn.dataset.tip = tip;
      topBtn.setAttribute("aria-label", tip);
      topBtn.removeAttribute("title");
    }
    const lbl = $("pillPinTopbarLabel");
    if (lbl) {
      lbl.textContent = S.topbarPinned ? "Desafixar barra superior" : "Fixar barra superior";
    }
    if (S.topbarPinned) {
      setTopbarHidden(false);
    }
    if (!silent) {
      toast(S.topbarPinned ? "Barra superior fixada." : "Barra superior com recolhimento automático.", 1800);
    }
  }


  function syncPillMoreRedundancy() {
    const editing = deps.textEditor.isEditing();
    const isReflow = Boolean(S.doc?.isReflow);
    const edGroup = $("pillGroupEditor");
    if (edGroup) edGroup.hidden = !editing;

    const docGroup = $("pillGroupDoc");
    if (docGroup) docGroup.hidden = editing;
    const outputGroup = $("pillGroupOutput");
    if (outputGroup) outputGroup.hidden = editing;
    const pdfGroup = $("pillPdfModesGroup");
    if (pdfGroup) pdfGroup.hidden = editing || isReflow;
    const recentGroup = $("pillRecentDocsGroup");
    if (recentGroup && editing) recentGroup.hidden = true;
    const fsBtn = $("pillFullscreenBtn");
    if (fsBtn) fsBtn.hidden = editing;
    const pinBtn = $("pillPinTopbarBtn");
    if (pinBtn) pinBtn.hidden = editing;

    const searchBtn = $("pillSearchBtn");
    if (searchBtn) {
      searchBtn.hidden = editing || (!isMobileViewport() && S.topbarTools.search !== false);
    }
    const viewBtn = $("pillViewBtn");
    if (viewBtn) {
      viewBtn.hidden = editing || S.topbarTools.view !== false;
    }
    const edViewBtn = $("pillEdViewBtn");
    if (edViewBtn) {
      edViewBtn.hidden = !editing || !window.matchMedia("(max-width: 420px)").matches;
    }
  }

  function syncTopbarTools() {
    for (const { key, btnId, prefId } of TOPBAR_TOOL_ITEMS) {
      const visible = S.topbarTools[key] !== false;
      const btn = $(btnId);
      if (btn) btn.hidden = !visible;
      const input = $(prefId);
      if (input) input.checked = visible;
    }
    syncPillMoreRedundancy();
  }

  function hideBackExitHint() {
    clearTimeout(backExitHintTimer);
    const node = $("backExitHint");
    if (!node) return;
    node.classList.remove("is-visible");
    node.hidden = true;
  }

  function showBackExitHint() {
    const node = $("backExitHint");
    if (!node) return;
    clearTimeout(backExitHintTimer);
    const isTouch = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
    node.textContent = isTouch ? "Toque novamente para sair" : "Voltar novamente para sair";
    node.hidden = false;
    requestAnimationFrame(() => node.classList.add("is-visible"));
    backExitHintTimer = setTimeout(() => {
      node.classList.remove("is-visible");
      backExitHintTimer = setTimeout(() => {
        node.hidden = true;
      }, 220);
    }, 2800);
  }

  function enterAppHistoryEntry() {
    hideBackExitHint();
    try {
      if (history.state?.releafView !== "app") {
        history.pushState({ releafView: "app" }, "");
      }
    } catch {
      // Ignore history API restrictions.
    }
  }

  function leaveAppHistoryEntry() {
    try {
      if (history.state?.releafView === "app") {
        silentHistorySync = true;
        clearTimeout(silentHistoryTimer);
        silentHistoryTimer = setTimeout(() => {
          silentHistorySync = false;
        }, 350);
        history.back();
      }
    } catch {
      silentHistorySync = false;
    }
  }


  function syncJumpBackUI(hist = S.doc?.isReflow ? deps.reflowReader.jumpHistory : deps.reader.jumpHistory) {
    const btn = $("jumpBackBtn");
    const prefix = $("jumpBackPrefix");
    const num = $("jumpBackPageNum");
    if (!btn) return;
    clearTimeout(jumpBackHideTimer);
    const target = hist?.at(-1);
    if (!target || S.mode !== "read" || S.showingHome || S.showingResults) {
      btn.hidden = true;
      return;
    }
    if (typeof target === "object" && target !== null) {
      if (prefix) prefix.textContent = "← Voltar para ";
      if (num) num.textContent = target.label || `Cap. ${(target.chapterIndex ?? 0) + 1}`;
    } else {
      if (prefix) prefix.textContent = "← Voltar pág. ";
      if (num) num.textContent = String(target);
    }
    btn.hidden = false;
    jumpBackHideTimer = setTimeout(() => {
      btn.hidden = true;
    }, 8500);
  }


  function getCurrentChapterTitle(posVal) {
    if (!S.doc) return "";
    const isReflow = Boolean(S.doc.isReflow);
    if (S.doc.outline?.length) {
      let activeTitle = "";
      for (const entry of S.doc.outline) {
        const entryPos = isReflow ? (entry.chapterIndex ?? entry.page - 1) : entry.page;
        if (entryPos <= posVal) activeTitle = entry.title;
      }
      if (activeTitle) return activeTitle;
    }
    if (isReflow) {
      return S.doc.chapters?.[S.chapterIndex]?.title || `Capítulo ${S.chapterIndex + 1}`;
    }
    return S.doc.title || "Início";
  }

  function buildScrubberTicks() {
    const ticks = $("scrubberTicks");
    if (!ticks) return;
    ticks.replaceChildren();
    if (!S.doc || !S.doc.outline?.length) return;

    const isReflow = Boolean(S.doc.isReflow);
    const totalPages = Math.max(1, S.doc.pageCount || 1);
    const totalWords = Math.max(0, S.doc.totalWords || 0);
    const chCount = Math.max(1, S.doc.chapters?.length || 1);

    let lastPct = -5;
    for (const entry of S.doc.outline) {
      if ((entry.level || 1) > 1) continue;
      let pct = 0;
      if (isReflow) {
        const chIdx = clamp(entry.chapterIndex ?? entry.page - 1, 0, chCount - 1);
        const ch = S.doc.chapters?.[chIdx];
        pct =
          totalWords > 0 && ch
            ? ((ch.wordStart || 0) / totalWords) * 100
            : chCount > 1
              ? (chIdx / (chCount - 1)) * 100
              : 0;
      } else {
        pct = totalPages > 1 ? ((clamp(entry.page || 1, 1, totalPages) - 1) / (totalPages - 1)) * 100 : 0;
      }
      pct = clamp(pct, 0, 100);
      if (pct - lastPct < 1.2) continue;
      lastPct = pct;
      const mark = el("span", "scrubber-tick");
      mark.style.left = `${pct.toFixed(2)}%`;
      ticks.appendChild(mark);
    }
  }

  function getReflowChapterAtPct(pct) {
    const chapters = S.doc?.chapters || [];
    if (!chapters.length) return 0;
    const totalWords = Math.max(0, S.doc.totalWords || 0);
    if (totalWords <= 0) {
      return clamp(Math.round((pct / 100) * (chapters.length - 1)), 0, chapters.length - 1);
    }
    const targetWord = (clamp(pct, 0, 100) / 100) * totalWords;
    let found = 0;
    for (let i = 0; i < chapters.length; i++) {
      if ((chapters[i].wordStart || 0) <= targetWord) found = i;
      else break;
    }
    return found;
  }

  function syncReadingScrubber() {
    const wrap = $("readProgressWrap");
    if (!wrap) return;
    const show = !S.showingHome && !S.showingResults && S.mode === "read" && Boolean(S.doc);
    wrap.hidden = !show;
    if (!show) return;

    const isReflow = Boolean(S.doc.isReflow);
    const range = $("readScrubberRange");
    const statusBtn = $("readStatusBtn");
    const statusEl = $("readStatusText");
    const progressBar = $("readProgressBar");

    if (isReflow) {
      const metrics = deps.reflowReader.getReadingMetrics();
      const pct = clamp(metrics.bookPct, 0, 100);
      if (range && !isScrubberDragging) {
        range.min = "0";
        range.max = "100";
        range.step = "0.5";
        range.value = String(pct);
        range.style.setProperty("--scrubber-pct", `${pct.toFixed(2)}%`);
        if (progressBar) progressBar.style.width = `${pct.toFixed(2)}%`;
      }
      if (statusBtn) {
        const chap = getCurrentChapterTitle(S.chapterIndex);
        const posLabel = deps.reflowReader.getPageStatusLabel() || `Cap. ${S.chapterIndex + 1}`;
        statusBtn.title = chap ? `${chap} · ${posLabel}` : "Abrir sumário";
      }
      if (statusEl) {
        const timePart = metrics.minsLeft > 0 ? ` · ~${metrics.minsLeft}m` : "";
        statusEl.textContent = `${Math.round(pct)}%${timePart}`;
      }
      return;
    }

    const total = Math.max(1, S.doc.pageCount || 1);
    const page = clamp(S.readPage || 1, 1, total);
    const pct = total > 1 ? ((page - 1) / (total - 1)) * 100 : 100;
    if (range && !isScrubberDragging) {
      range.min = "1";
      range.max = String(total);
      range.step = "1";
      range.value = String(page);
      range.style.setProperty("--scrubber-pct", `${clamp(pct, 0, 100).toFixed(2)}%`);
      if (progressBar) progressBar.style.width = `${clamp(pct, 0, 100).toFixed(2)}%`;
    }
    if (statusBtn) {
      const chap = getCurrentChapterTitle(page);
      statusBtn.title = chap && chap !== S.doc.title ? `${chap} · Ir para página` : "Ir para página";
    }
    if (statusEl) {
      statusEl.textContent = `${page} / ${total}`;
    }
  }

  function syncReaderStatus(page, total) {
    if (S.doc?.isReflow) {
      const metrics = deps.reflowReader.getReadingMetrics();
      const bar = $("readProgressBar");
      if (bar) bar.style.width = `${clamp(metrics.bookPct, 0, 100)}%`;

      syncReadingScrubber();
      deps.syncAnnotMobileNav();

      deps.highlightActiveOutline(page);
      deps.bookmarks.syncButtons();
      if (S.doc && S.mode === "read") {
        deps.library.updateDocumentProgress(S.doc, deps.getCurrentDocProgress());
      }
      if (S.annotFilter === "page") {
        deps.annotations.renderInspectorList();
      }
      syncFinishFeedback(page, total);
      return;
    }

    const pct = total > 1 ? ((page - 1) / (total - 1)) * 100 : 100;
    const bar = $("readProgressBar");
    if (bar) bar.style.width = `${clamp(pct, 0, 100)}%`;

    const pageInput = $("readPageInput");
    if (pageInput) {
      pageInput.max = String(total);
      if (document.activeElement !== pageInput) {
        pageInput.value = String(page);
      }
    }
    const pageTotal = $("readPageTotal");
    if (pageTotal) {
      pageTotal.textContent = `/ ${total}`;
    }

    syncReadingScrubber();
    deps.syncAnnotMobileNav();

    deps.highlightActiveOutline(page);
    deps.highlightActiveSidebarThumb(page);
    deps.bookmarks.syncButtons();
    if (S.doc && S.mode === "read") {
      deps.saveReadingPage(S.doc, page);
      deps.library.updateDocumentProgress(S.doc, deps.getCurrentDocProgress());
    }
    if (S.annotFilter === "page") {
      deps.annotations.renderInspectorList();
    }
    syncFinishFeedback(page, total);
  }

  let dismissedPdfFinishKey = null;

  function getCurrentDocProfile() {
    if (!S.doc) return "document";
    const key = docKey(S.doc);
    const meta = key ? S.libraryItems.find((it) => it.key === key) : null;
    if (meta) return resolveDocumentProfile(meta);
    return classifyDocumentProfile({
      kind: S.doc.isReflow ? S.doc.kind : "pdf",
      name: S.doc.name,
      title: S.doc.title || S.doc.name,
      pageCount: S.doc.pageCount || 1,
      hasOutline: Boolean(S.doc.outline?.length),
    });
  }

  function hideFinishFeedback() {
    const rf = $("reflowFinishCard");
    if (rf) rf.hidden = true;
    const pdf = $("pdfFinishBanner");
    if (pdf) pdf.hidden = true;
  }

  function syncFinishFeedback(page, total) {
    const rfCard = $("reflowFinishCard");
    const pdfBanner = $("pdfFinishBanner");
    if (!S.doc || S.mode !== "read" || S.showingHome) {
      hideFinishFeedback();
      return;
    }
    const isReading = getCurrentDocProfile() === "reading";
    const atEnd = Number(total) > 0 && Number(page) >= Number(total);
    const annotCount = S.annotations.filter((a) => !a._isDraft).length;
    const hasNotes = annotCount > 0 || Boolean(String(S.docNote || "").trim());
    const title = S.doc.title || fileStem(S.doc.name) || "esta leitura";
    const metaCopy = annotCount > 0
      ? `${annotCount} ${annotCount === 1 ? "anotação guardada" : "anotações guardadas"} durante a leitura.`
      : "Que bom acompanhar essa leitura com você.";

    if (S.doc.isReflow) {
      if (pdfBanner) pdfBanner.hidden = true;
      if (!rfCard) return;
      const isTrulyAtEnd = deps.reflowReader.isAtDocumentEnd();
      const curKey = docKey(S.doc);
      const show = isReading && isTrulyAtEnd && dismissedPdfFinishKey !== curKey;
      rfCard.hidden = !show;
      if (show) {
        if ($("reflowFinishTitle")) $("reflowFinishTitle").textContent = `Você concluiu ${title}!`;
        if ($("reflowFinishMeta")) $("reflowFinishMeta").textContent = metaCopy;
        if ($("reflowFinishExportBtn")) $("reflowFinishExportBtn").hidden = !hasNotes;
      }
      return;
    }

    if (rfCard) rfCard.hidden = true;
    if (!pdfBanner) return;
    const curKey = docKey(S.doc);
    const show = isReading && atEnd && dismissedPdfFinishKey !== curKey;
    pdfBanner.hidden = !show;
    if (show) {
      if ($("pdfFinishTitle")) $("pdfFinishTitle").textContent = `Você concluiu ${title}!`;
      if ($("pdfFinishMeta")) $("pdfFinishMeta").textContent = metaCopy;
      if ($("pdfFinishExportBtn")) $("pdfFinishExportBtn").hidden = !hasNotes;
    }
  }


  function setPillPopover(which) {
    const showView = which === "view";
    const showMore = which === "more";
    const showJump = which === "jump";
    if (showView || showMore || showJump) {
      if (showView || showMore) setTopbarHidden(false);
      if (S.annotBarOpen) deps.annotations.setDockOpen(false);
      setModeMenuOpen(false);
    }
    const viewPop = $("pillViewPopover");
    const morePop = $("pillMorePopover");
    const jumpPop = $("pillJumpPopover");
    if (viewPop) {
      viewPop.hidden = !showView;
      if (showView) viewPop.scrollTop = 0;
    }
    if (morePop) {
      morePop.hidden = !showMore;
      if (showMore) {
        syncPillMoreRedundancy();
        morePop.scrollTop = 0;
      } else {
        const edOpts = $("pillEdOptsDetails");
        if (edOpts) edOpts.open = false;
      }
    }
    if (jumpPop) jumpPop.hidden = !showJump;
    const viewBtn = $("desktopViewBtn");
    if (viewBtn) {
      viewBtn.classList.toggle("is-active", showView);
      viewBtn.setAttribute("aria-expanded", String(showView));
    }
    const moreBtn = $("desktopMoreBtn");
    if (moreBtn) {
      moreBtn.classList.toggle("is-active", showMore);
      moreBtn.setAttribute("aria-expanded", String(showMore));
    }
    const statusBtn = $("readStatusBtn");
    if (statusBtn) {
      statusBtn.setAttribute("aria-expanded", String(showJump));
      statusBtn.classList.toggle("is-active", showJump);
    }
    if (showJump && S.doc && !S.doc.isReflow) {
      const input = $("pillJumpInput");
      const totalEl = $("pillJumpTotal");
      if (totalEl) totalEl.textContent = `/ ${S.doc.pageCount}`;
      if (input) {
        input.max = String(S.doc.pageCount);
        input.value = String(S.readPage || 1);
        requestAnimationFrame(() => {
          input.focus();
          input.select();
        });
      }
    }
    if (showMore) {
      renderPillRecentDocs();
    }
  }

  function renderPillRecentDocs() {
    const group = $("pillRecentDocsGroup");
    const list = $("pillRecentDocsList");
    if (!group || !list) return;
    const currentKey = docKey(S.doc);
    const recents = S.libraryItems
      .filter((it) => it?.key && it.key !== currentKey)
      .slice(0, 4);
    group.hidden = recents.length === 0;
    list.replaceChildren();
    for (const item of recents) {
      const btn = el("button", "pill-menu-item pill-recent-item");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      const titleSpan = el("span", "pill-recent-title", item.title || item.name);
      const metaSpan = el("span", "pill-recent-meta", item.progressLabel || `${item.progressPct || 0}%`);
      btn.append(titleSpan, metaSpan);
      btn.addEventListener("click", () => {
        setPillPopover(null);
        deps.library.openLibraryEntry(item.key);
      });
      list.appendChild(btn);
    }
  }


  function syncBottomPill() {
    deps.syncAnnotMobileNav();
    syncReadingScrubber();
    const pill = $("bottomPill");
    if (!pill) return;

    const hasDoc = Boolean(S.doc);
    const showToolPill = !S.showingHome && !S.showingResults && S.mode !== "read" && (hasDoc || S.mode === "join");
    pill.hidden = !showToolPill;
    if (!showToolPill) return;

    if ($("pillToolSidebarBtn")) $("pillToolSidebarBtn").hidden = !hasDoc;
    setPillPopover(null);
    const summary = $("pillToolSummary");
    const runBtn = $("pillRunBtn");
    if (!summary || !runBtn) return;

    if (S.mode === "extract") {
      const count = S.pages.size;
      summary.textContent = count ? `${count} ${count === 1 ? "pág." : "págs."}` : "Nenhuma pág.";
      runBtn.textContent = "Extrair";
      runBtn.disabled = !count || S.isRunning;
    } else if (deps.CUTTING(S.mode)) {
      const n = segments().length;
      summary.textContent = `${n} ${n === 1 ? "parte" : "partes"}`;
      runBtn.textContent = "Dividir";
      runBtn.disabled = !hasDoc || !n || S.isRunning;
    } else if (S.mode === "join") {
      summary.textContent = `${S.join.length} ${S.join.length === 1 ? "arquivo" : "arquivos"}`;
      runBtn.textContent = "Juntar";
      runBtn.disabled = S.join.length < 2 || S.isRunning;
    }
  }

  function setModeMenuOpen(open) {
    const pop = $("modeMenuPopover");
    const btn = $("modeMenuBtn");
    if (!pop || !btn) return;
    if (open) setTopbarHidden(false);
    pop.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  }


  function bindReadTopbarAutoHide() {
    const tracks = [
      { el: $("readerScroll"), isEbook: false },
      { el: $("reflowViewport"), isEbook: true },
    ];
    for (const track of tracks) {
      if (!track.el) continue;
      const state = { lastTop: track.el.scrollTop || 0, downAccum: 0, upAccum: 0 };
      track.el.addEventListener(
        "scroll",
        () => {
          if (track.isEbook && isEbookPaged()) return;
          if (!track.isEbook && (deps.reader.pinchState || deps.reader.isZooming)) {
            state.lastTop = track.el.scrollTop;
            return;
          }
          if (S.mode !== "read" || S.topbarPinned || !S.doc || S.showingHome || S.showingResults) {
            state.lastTop = track.el.scrollTop;
            return;
          }
          const st = track.el.scrollTop;
          if (st <= 16) {
            state.lastTop = st;
            state.downAccum = 0;
            state.upAccum = 0;
            setTopbarHidden(false);
            return;
          }
          if (performance.now() < suppressTopbarUntil) {
            state.lastTop = st;
            return;
          }
          const maxScroll = Math.max(0, track.el.scrollHeight - track.el.clientHeight);
          if (maxScroll > 0 && st >= maxScroll - 2) {
            state.lastTop = st;
            return;
          }
          const dy = st - state.lastTop;
          state.lastTop = st;
          if (Math.abs(dy) < 2) return;
          if (dy > 0) {
            state.upAccum = 0;
            state.downAccum += dy;
            if (st > 48 && state.downAccum >= 28) {
              setTopbarHidden(true);
              state.downAccum = 0;
            }
          } else {
            state.downAccum = 0;
            state.upAccum += -dy;
            if (state.upAccum >= 14) {
              setTopbarHidden(false);
              state.upAccum = 0;
            }
          }
        },
        { passive: true },
      );
    }
  }

  function bindReadingScrubber() {
    const wrap = $("readProgressWrap");
    const range = $("readScrubberRange");
    const tooltip = $("scrubberTooltip");
    const progressBar = $("readProgressBar");
    if (range) {
      const updateTooltip = () => {
        if (!S.doc || !tooltip) return;
        const val = Number(range.value) || 0;
        let pct = 0;
        if (S.doc.isReflow) {
          pct = clamp(val, 0, 100);
          const { chapterIndex: chIdx, scrollRatio } = computeReflowScrollTarget(
            pct,
            S.doc.chapters,
            S.doc.totalWords,
          );
          const chapTitle = getCurrentChapterTitle(chIdx);
          const loadedText = S.doc.chapters?.[chIdx]?.text;
          const snippet = typeof loadedText === "string"
            ? extractReflowScrubberSnippet(loadedText, scrollRatio, 54)
            : "";
          const head = chapTitle ? `${Math.round(pct)}% · ${chapTitle}` : `${Math.round(pct)}%`;
          tooltip.textContent = snippet ? `${head}\n“${snippet}”` : head;
        } else {
          const total = Math.max(1, S.doc.pageCount || 1);
          const page = clamp(Math.round(val), 1, total);
          pct = total > 1 ? ((page - 1) / (total - 1)) * 100 : 100;
          const chap = getCurrentChapterTitle(page);
          tooltip.textContent = chap && chap !== S.doc.title ? `Pág. ${page} · ${chap}` : `Página ${page} de ${total}`;
        }
        const pctStr = `${clamp(pct, 0, 100).toFixed(2)}%`;
        range.style.setProperty("--scrubber-pct", pctStr);
        if (progressBar) progressBar.style.width = pctStr;
        tooltip.style.left = `clamp(68px, ${pctStr}, calc(100% - 68px))`;
        tooltip.hidden = false;
      };
      range.addEventListener("input", () => {
        isScrubberDragging = true;
        wrap?.classList.add("is-scrubbing");
        updateTooltip();
      });
      const finishDrag = () => {
        if (!isScrubberDragging) return;
        isScrubberDragging = false;
        wrap?.classList.remove("is-scrubbing");
        if (tooltip) tooltip.hidden = true;
      };
      range.addEventListener("change", async () => {
        const val = Number(range.value) || 0;
        finishDrag();
        if (!S.doc) return;
        if (S.doc.isReflow) {
          const pct = clamp(val, 0, 100);
          const curMetrics = deps.reflowReader.getReadingMetrics();
          const shouldRecordJump = Math.abs(pct - curMetrics.bookPct) >= 4;
          const { chapterIndex: targetCh, scrollRatio } = computeReflowScrollTarget(
            pct,
            S.doc.chapters,
            S.doc.totalWords,
          );
          await deps.reflowReader.goToChapter(targetCh, "", {
            scrollRatio,
            recordJump: shouldRecordJump,
            smooth: true,
          });
          syncReaderStatus(targetCh + 1, S.doc.pageCount);
        } else {
          const total = Math.max(1, S.doc.pageCount || 1);
          deps.reader.goToPage(clamp(Math.round(val), 1, total));
        }
      });
      range.addEventListener("pointercancel", finishDrag);
      range.addEventListener("blur", finishDrag);
    }

    $("readStatusBtn")?.addEventListener("click", () => {
      if (!S.doc) return;
      if (S.doc.isReflow) {
        setPillPopover(null);
        deps.toggleSidebarTab("outline");
      } else {
        setPillPopover($("pillJumpPopover")?.hidden ? "jump" : null);
      }
    });
  }

  function bindCenterTapToggle() {
    const stage = $("stage");
    const ws = $("viewWorkspace");
    if (stage) {
      let downInfo = null;
      stage.addEventListener(
        "pointerdown",
        (e) => {
          if (e.button !== 0 || !e.isPrimary) {
            downInfo = null;
            return;
          }
          if (S.mode !== "read" || !S.doc || S.topbarPinned || S.showingHome || S.showingResults) {
            downInfo = null;
            return;
          }
          if (S.annotTool !== "select") {
            downInfo = null;
            return;
          }
          if (
            e.target.closest(
              "a, button, input, textarea, select, label, [role='button'], .annot-popover, .selection-popover, .footnote-popover, .read-progress-track, .annot-dock, .pill-popover, .reader-nav-overlay, .annot-note-pin, .annot-comment-badge, .page-bookmark-ribbon, .bookmark-popover",
            )
          ) {
            downInfo = null;
            return;
          }
          const anyPopoverOpen =
            ($("pillViewPopover") && !$("pillViewPopover").hidden) ||
            ($("pillMorePopover") && !$("pillMorePopover").hidden) ||
            ($("pillJumpPopover") && !$("pillJumpPopover").hidden) ||
            ($("annotPopover") && !$("annotPopover").hidden) ||
            ($("bookmarkPopover") && !$("bookmarkPopover").hidden) ||
            ($("selectionPopover") && !$("selectionPopover").hidden) ||
            (deps.reflowReader.footnotePopover && !deps.reflowReader.footnotePopover.hidden);
          if (anyPopoverOpen) {
            downInfo = null;
            return;
          }
          downInfo = {
            pointerId: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            t: performance.now(),
            hadSel: Boolean(window.getSelection()?.toString().trim()),
          };
        },
        { passive: true },
      );

      stage.addEventListener(
        "pointerup",
        (e) => {
          if (!downInfo || e.pointerId !== downInfo.pointerId) return;
          const info = downInfo;
          downInfo = null;
          if (performance.now() - info.t > 400) return;
          if (Math.hypot(e.clientX - info.x, e.clientY - info.y) > 8) return;
          if (S.mode !== "read" || !S.doc || S.topbarPinned || S.annotTool !== "select") return;
          if (info.hadSel || window.getSelection()?.toString().trim()) return;
          const rect = stage.getBoundingClientRect();
          if (rect.width <= 0) return;
          const relX = (e.clientX - rect.left) / rect.width;
          const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
          const axisPos = S.doc.isReflow ? mapRotatedAxis(relX, relY, S.ebookRotation || 0) : relX;
          const isContinuous = S.doc.isReflow
            ? !isEbookPaged()
            : deps.reader.effectiveLayout() === "continuous";
          if (!isContinuous && (axisPos < 0.22 || axisPos > 0.78)) return;
          cancelCenterTapToggle();
          if (!S.doc.isReflow) {
            centerTapTimer = setTimeout(() => {
              centerTapTimer = null;
              if (S.mode !== "read" || !S.doc || S.topbarPinned || S.annotTool !== "select") return;
              suppressTopbarAutoHide(350);
              setTopbarHidden(!topbarHidden);
            }, 260);
            return;
          }
          suppressTopbarAutoHide(350);
          setTopbarHidden(!topbarHidden);
        },
        { passive: true },
      );

      stage.addEventListener("pointercancel", () => {
        downInfo = null;
      });
    }

    if (ws) {
      ws.addEventListener(
        "pointermove",
        (e) => {
          if (e.pointerType !== "mouse") return;
          if (S.mode !== "read" || S.topbarPinned || !S.doc || S.showingHome || S.showingResults) return;
          if (!topbarHidden) return;
          if (e.clientY <= 44) {
            suppressTopbarAutoHide(600);
            setTopbarHidden(false);
          }
        },
        { passive: true },
      );
    }
  }


  function isFullscreenMode() { return isFullscreenModeState; }
  function getTopbarHidden() { return topbarHidden; }
  function consumeSilentHistorySync() {
    if (!silentHistorySync) return false;
    silentHistorySync = false;
    clearTimeout(silentHistoryTimer);
    return true;
  }
  function clearDismissedFinish() { dismissedPdfFinishKey = null; }
  function dismissCurrentFinish() {
    if (S.doc) dismissedPdfFinishKey = docKey(S.doc);
    hideFinishFeedback();
  }

  return {
    cancelCenterTapToggle,
    suppressTopbarAutoHide,
    getNativeFullscreenElement,
    syncFullscreenUI,
    applyFullscreenUIState,
    toggleFullscreenMode,
    isFullscreenMode,
    setTopbarHidden,
    getTopbarHidden,
    setTopbarPinned,
    syncPillMoreRedundancy,
    syncTopbarTools,
    hideBackExitHint,
    showBackExitHint,
    enterAppHistoryEntry,
    leaveAppHistoryEntry,
    consumeSilentHistorySync,
    syncJumpBackUI,
    getCurrentChapterTitle,
    buildScrubberTicks,
    getReflowChapterAtPct,
    syncReadingScrubber,
    syncReaderStatus,
    getCurrentDocProfile,
    hideFinishFeedback,
    dismissCurrentFinish,
    clearDismissedFinish,
    syncFinishFeedback,
    setPillPopover,
    renderPillRecentDocs,
    syncBottomPill,
    setModeMenuOpen,
    bindReadTopbarAutoHide,
    bindReadingScrubber,
    bindCenterTapToggle,
  };
}
