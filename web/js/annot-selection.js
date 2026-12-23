/** Text selection capture and floating selection-action pill for AnnotationsController. */

import { cloneAnnot, copyToClipboard, mergeLineRects, syncPrimaryComment } from "./annot-geometry.js";
import { PdfTouchSelector } from "./pdf-touch-select.js";
import { ANNOT_SLOT_KEYS, S, getSlotColor, isEbookPaged, isMobileViewport } from "./state.js";
import { $, clamp, cleanPdfText, debounce, toast, uid } from "./utils.js";

function computeReflowOffsets(container, range) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let cursor = 0;
  let startOffset = -1;
  let endOffset = -1;
  let node;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue?.length || 0;
    if (node === range.startContainer) {
      startOffset = cursor + range.startOffset;
    }
    if (node === range.endContainer) {
      endOffset = cursor + range.endOffset;
      break;
    }
    cursor += len;
  }
  if (startOffset < 0 || endOffset < 0) {
    const pre = document.createRange();
    pre.selectNodeContents(container);
    pre.setEnd(range.startContainer, range.startOffset);
    startOffset = pre.toString().length;
    endOffset = startOffset + range.toString().length;
  }
  return { startOffset, endOffset };
}

function buildSelectionFromRange(range, selText) {
  if (S.doc?.isReflow) {
    const content = $("reflowContent");
    const article = $("reflowArticle");
    if (!content || !article) return null;
    const startNode =
      range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
    const endNode =
      range.endContainer.nodeType === 3 ? range.endContainer.parentElement : range.endContainer;
    if (!content.contains(startNode) || !content.contains(endNode)) return null;

    const articleRect = article.getBoundingClientRect();
    if (!articleRect.width || !articleRect.height) return null;

    const rawRects = [];
    for (const cr of range.getClientRects()) {
      if (cr.width < 2 || cr.height < 2) continue;
      const x = clamp((cr.left - articleRect.left) / articleRect.width, 0, 1);
      const y = clamp((cr.top - articleRect.top) / articleRect.height, 0, 1);
      const w = clamp(cr.width / articleRect.width, 0.005, 1 - x);
      const h = clamp(cr.height / articleRect.height, 0.006, 1 - y);
      rawRects.push({ x, y, w, h });
    }
    const rects = mergeLineRects(rawRects);
    if (!rects.length) return null;

    const { startOffset, endOffset } = computeReflowOffsets(content, range);
    if (endOffset <= startOffset) return null;

    const rangeRect = range.getBoundingClientRect();
    const ch = S.doc.chapters[S.chapterIndex];
    return {
      isReflow: true,
      page: S.chapterIndex + 1,
      chapterIndex: S.chapterIndex,
      chapterTitle: ch?.title || `Capítulo ${S.chapterIndex + 1}`,
      startOffset,
      endOffset,
      rects,
      containerEl: content,
      quote: selText.replace(/\s+/g, " ").trim().slice(0, 600),
      fullText: selText.trim(),
      clientX: rangeRect.left + rangeRect.width / 2,
      clientY: rangeRect.top,
      topY: rangeRect.top,
      bottomY: rangeRect.bottom,
    };
  }

  const startNode =
    range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
  const endNode =
    range.endContainer.nodeType === 3 ? range.endContainer.parentElement : range.endContainer;
  const startWrap = startNode?.closest?.(".reader-page-wrap");
  const endWrap = endNode?.closest?.(".reader-page-wrap");
  const pagesContainer = $("readerPages");
  if (!pagesContainer) return null;

  const clientRects = [...range.getClientRects()].filter((cr) => cr.width >= 2 && cr.height >= 2);
  if (!clientRects.length) return null;

  const pageGroups = [];
  if (startWrap && startWrap === endWrap) {
    const pageNo = Number(startWrap.dataset.page);
    const inner = startWrap.querySelector(".reader-page-inner") || startWrap;
    const slotRect = inner.getBoundingClientRect();
    if (!slotRect.width || !slotRect.height) return null;
    const rawRects = [];
    for (const cr of clientRects) {
      const x = clamp((cr.left - slotRect.left) / slotRect.width, 0, 1);
      const y = clamp((cr.top - slotRect.top) / slotRect.height, 0, 1);
      const w = clamp(cr.width / slotRect.width, 0.005, 1 - x);
      const h = clamp(cr.height / slotRect.height, 0.006, 1 - y);
      rawRects.push({ x, y, w, h });
    }
    const rects = mergeLineRects(rawRects);
    if (rects.length) {
      pageGroups.push({ page: pageNo, rects, wrap: startWrap });
    }
  } else {
    const wraps = [...pagesContainer.querySelectorAll(".reader-page-wrap")];
    for (const wrap of wraps) {
      const inner = wrap.querySelector(".reader-page-inner") || wrap;
      const slotRect = inner.getBoundingClientRect();
      if (!slotRect.width || !slotRect.height) continue;
      const rawRects = [];
      for (const cr of clientRects) {
        const cx = cr.left + cr.width / 2;
        const cy = cr.top + cr.height / 2;
        if (cx < slotRect.left - 4 || cx > slotRect.right + 4 || cy < slotRect.top - 4 || cy > slotRect.bottom + 4) {
          continue;
        }
        const x = clamp((cr.left - slotRect.left) / slotRect.width, 0, 1);
        const y = clamp((cr.top - slotRect.top) / slotRect.height, 0, 1);
        const w = clamp(cr.width / slotRect.width, 0.005, 1 - x);
        const h = clamp(cr.height / slotRect.height, 0.006, 1 - y);
        rawRects.push({ x, y, w, h });
      }
      const rects = mergeLineRects(rawRects);
      if (rects.length) {
        pageGroups.push({ page: Number(wrap.dataset.page), rects, wrap });
      }
    }
    pageGroups.sort((a, b) => a.page - b.page);
  }

  if (!pageGroups.length) return null;
  const rangeRect = range.getBoundingClientRect();
  const first = pageGroups[0];
  const effectiveText = S.annotPrefs.cleanPdfCopy ? cleanPdfText(selText) : selText.trim();
  return {
    isReflow: false,
    page: first.page,
    rects: first.rects,
    wrap: first.wrap,
    pageGroups,
    containerEl: first.wrap.querySelector(".textLayer"),
    quote: effectiveText.replace(/\s+/g, " ").trim().slice(0, 600),
    fullText: effectiveText,
    clientX: rangeRect.left + rangeRect.width / 2,
    clientY: rangeRect.top,
    topY: rangeRect.top,
    bottomY: rangeRect.bottom,
  };
}

export function bindSelectionPopover(ctrl) {
  const pages = $("readerPages");
  const reflowArticle = $("reflowArticle");
  if (!pages) return;

  ctrl.touchSelector = new PdfTouchSelector({
    onSelectionChange: (selData) => {
      if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || !S.annotPrefs.selectionPopover) {
        ctrl.touchSelector?.clear({ notify: false });
        hideSelectionPopover(ctrl);
        return;
      }
      ctrl.pendingSelection = selData;
      showSelectionPopover(ctrl, selData);
    },
    onSelectionClear: () => {
      hideSelectionPopover(ctrl);
    },
  });
  ctrl.touchSelector.init();

  const handleSelectionCheck = () => {
    if (ctrl.touchSelector?.isActive()) return;
    if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || !S.annotPrefs.selectionPopover) {
      hideSelectionPopover(ctrl);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      hideSelectionPopover(ctrl);
      return;
    }
    const rawText = sel.toString();
    if (!rawText.replace(/\s+/g, " ").trim()) {
      hideSelectionPopover(ctrl);
      return;
    }

    const range = sel.getRangeAt(0);
    const selData = buildSelectionFromRange(range, rawText);
    if (!selData) {
      hideSelectionPopover(ctrl);
      return;
    }

    ctrl.pendingSelection = selData;
    showSelectionPopover(ctrl, selData);
  };

  const repositionActiveSelection = () => {
    const pop = $("selectionPopover");
    if (!pop || pop.hidden) return;
    if (ctrl.touchSelector?.isActive()) {
      const rect = ctrl.touchSelector.getScreenBounds();
      const stageRect = $("stage")?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) {
        hideSelectionPopover(ctrl);
        return;
      }
      if (stageRect && (rect.bottom < stageRect.top - 20 || rect.top > stageRect.bottom + 20)) {
        hideSelectionPopover(ctrl);
        return;
      }
      if (ctrl.pendingSelection) {
        ctrl.pendingSelection.clientX = rect.left + rect.width / 2;
        ctrl.pendingSelection.clientY = rect.top;
        ctrl.pendingSelection.topY = rect.top;
        ctrl.pendingSelection.bottomY = rect.bottom;
        showSelectionPopover(ctrl, ctrl.pendingSelection);
      }
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) {
      hideSelectionPopover(ctrl);
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const stage = $("stage");
    const stageRect = stage?.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      hideSelectionPopover(ctrl);
      return;
    }
    if (stageRect && (rect.bottom < stageRect.top - 20 || rect.top > stageRect.bottom + 20)) {
      hideSelectionPopover(ctrl);
      return;
    }
    if (ctrl.pendingSelection) {
      ctrl.pendingSelection.clientX = rect.left + rect.width / 2;
      ctrl.pendingSelection.clientY = rect.top;
      ctrl.pendingSelection.topY = rect.top;
      ctrl.pendingSelection.bottomY = rect.bottom;
      showSelectionPopover(ctrl, ctrl.pendingSelection);
    }
  };

  const scheduleReposition = () => {
    if (ctrl._selRepositionRaf) return;
    ctrl._selRepositionRaf = requestAnimationFrame(() => {
      ctrl._selRepositionRaf = null;
      repositionActiveSelection();
    });
  };

  const syncSelectingTextLayers = (activeTextLayer, range = null) => {
    document
      .querySelectorAll("#readerPages .textLayer .startOfContent.active, #readerPages .textLayer .endOfContent.active")
      .forEach((node) => {
        if (!activeTextLayer || node.parentElement !== activeTextLayer) {
          node.classList.remove("active");
          node.style.top = "";
          node.style.bottom = "";
        }
      });
    if (!activeTextLayer) return;
    const startEl = activeTextLayer.querySelector(".startOfContent");
    const endEl = activeTextLayer.querySelector(".endOfContent");
    if (range) {
      const tlRect = activeTextLayer.getBoundingClientRect();
      const rRect = range.getBoundingClientRect();
      if (tlRect.height > 0 && (rRect.width > 0 || rRect.height > 0)) {
        const topPct = clamp(((rRect.top - tlRect.top) / tlRect.height) * 100, 0, 100);
        const bottomPct = clamp(((rRect.bottom - tlRect.top) / tlRect.height) * 100, 0, 100);
        if (startEl) {
          startEl.style.bottom = `${(100 - topPct).toFixed(2)}%`;
          startEl.classList.add("active");
        }
        if (endEl) {
          endEl.style.top = `${bottomPct.toFixed(2)}%`;
          endEl.classList.add("active");
        }
        return;
      }
    }
    if (startEl) {
      startEl.classList.remove("active");
      startEl.style.bottom = "";
    }
    if (endEl) {
      endEl.classList.remove("active");
      endEl.style.top = "";
    }
  };

  const bindHost = (host) => {
    if (!host) return;
    host.addEventListener("mouseup", () => setTimeout(handleSelectionCheck, 20));
    host.addEventListener("touchend", () => setTimeout(handleSelectionCheck, 120));
  };

  bindHost(pages);
  bindHost(reflowArticle);
  document.addEventListener(
    "touchstart",
    () => {
      ctrl._isTouchingReader = true;
    },
    { passive: true }
  );
  const onTouchRelease = () => {
    ctrl._isTouchingReader = false;
    requestAnimationFrame(() => {
      if (window.getSelection()?.isCollapsed) {
        syncSelectingTextLayers(null);
      }
    });
  };
  document.addEventListener("touchend", onTouchRelease, { passive: true });
  document.addEventListener("touchcancel", onTouchRelease, { passive: true });
  document.addEventListener(
    "pointerup",
    () => {
      requestAnimationFrame(() => {
        if (window.getSelection()?.isCollapsed) {
          syncSelectingTextLayers(null);
        }
      });
    },
    { passive: true }
  );
  $("readerScroll")?.addEventListener("scroll", scheduleReposition, { passive: true });
  $("reflowViewport")?.addEventListener("scroll", scheduleReposition, { passive: true });
  window.addEventListener("resize", scheduleReposition);

  document.addEventListener("selectionchange", () => {
    if (ctrl.touchSelector?.isActive()) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      const anchor = sel.anchorNode;
      const anchorEl = anchor?.nodeType === 3 ? anchor.parentElement : anchor;
      const tl = anchorEl?.closest?.(".textLayer") || null;
      syncSelectingTextLayers(tl, range);
    } else {
      syncSelectingTextLayers(null);
      hideSelectionPopover(ctrl);
    }
  });

  document.addEventListener(
    "selectionchange",
    debounce(() => {
      if (ctrl.touchSelector?.isActive()) return;
      if (ctrl._isTouchingReader) return;
      if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || !S.annotPrefs.selectionPopover) {
        hideSelectionPopover(ctrl);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        hideSelectionPopover(ctrl);
        return;
      }
      handleSelectionCheck();
    }, 220)
  );

  const selPop = $("selectionPopover");
  if (selPop) {
    selPop.addEventListener("pointerdown", (e) => e.preventDefault());
    selPop.addEventListener("mousedown", (e) => e.preventDefault());
  }

  pages.addEventListener("copy", (e) => {
    if (S.mode !== "read" || !S.doc || S.doc.isReflow || !S.annotPrefs.cleanPdfCopy) return;
    const raw = window.getSelection()?.toString() || "";
    if (!raw.trim()) return;
    const cleaned = cleanPdfText(raw);
    if (cleaned && e.clipboardData) {
      e.clipboardData.setData("text/plain", cleaned);
      e.preventDefault();
    }
  });

  $("selCopyBtn").onclick = async (e) => {
    e.stopPropagation();
    const rawText = ctrl.pendingSelection?.fullText || window.getSelection()?.toString() || "";
    const text =
      !ctrl.pendingSelection?.isReflow && S.annotPrefs.cleanPdfCopy
        ? cleanPdfText(rawText)
        : rawText.trim();
    if (!text) return;
    await copyToClipboard(text);
    window.getSelection()?.removeAllRanges();
    hideSelectionPopover(ctrl);
    toast("Texto copiado.");
  };

  document.querySelectorAll("[data-sel-color]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      if (!ctrl.pendingSelection) return;
      createHighlightFromSelection(ctrl, btn.dataset.selColor, false);
    };
  });

  $("selCommentBtn").onclick = (e) => {
    e.stopPropagation();
    if (!ctrl.pendingSelection) return;
    createHighlightFromSelection(ctrl, S.annotColor, true);
  };

  const extractCleanSelection = () => {
    const rawText = ctrl.pendingSelection?.fullText || window.getSelection()?.toString() || "";
    return !ctrl.pendingSelection?.isReflow && S.annotPrefs.cleanPdfCopy
      ? cleanPdfText(rawText)
      : rawText.trim();
  };

  $("selTranslateBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!ctrl.pendingSelection) return;
    const text = extractCleanSelection();
    if (!text) return;
    ctrl.onLookupSelection?.("translate", { ...ctrl.pendingSelection }, text);
  });

  $("selSearchBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!ctrl.pendingSelection) return;
    const text = extractCleanSelection();
    if (!text) return;
    ctrl.onLookupSelection?.("doc", { ...ctrl.pendingSelection }, text);
  });

  $("selHighlightBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!ctrl.pendingSelection) return;
    createHighlightFromSelection(ctrl, S.annotColor, false);
  });

  $("selMoreBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setSelectionPopoverExpanded(ctrl, !$("selectionPopover")?.classList.contains("is-expanded"));
  });

  $("selLookupBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!ctrl.pendingSelection) return;
    const text = extractCleanSelection();
    if (!text) return;
    ctrl.onLookupSelection?.("define", { ...ctrl.pendingSelection }, text);
  });
}

export function createHighlightFromSelection(ctrl, colorKey, openComment, { initialComment = "", selData: overrideSelData = null } = {}) {
  const selData = overrideSelData || ctrl.pendingSelection;
  if (!selData) return;

  const slot = ANNOT_SLOT_KEYS.includes(colorKey) ? colorKey : "yellow";
  const hex = getSlotColor(slot);
  const createdItems = [];
  const cleanInitialComment = String(initialComment || "").trim();
  const now = Date.now();

  if (!selData.isReflow && selData.pageGroups?.length > 1) {
    selData.pageGroups.forEach((grp, idx) => {
      const item = {
        id: uid(),
        page: grp.page,
        type: "highlight",
        color: slot,
        hex,
        alpha: S.annotPrefs.alpha,
        quote: idx === 0 ? selData.quote : "",
        comment: "",
        rects: grp.rects,
        createdAt: now,
      };
      if (idx === 0 && cleanInitialComment) {
        item.comments = [{ id: uid(), text: cleanInitialComment, createdAt: now, updatedAt: now }];
        syncPrimaryComment(item);
      }
      S.annotations.push(item);
      createdItems.push(item);
    });
    ctrl.pushUndo({ type: "add-batch", items: createdItems.map(cloneAnnot) });
  } else {
    const item = {
      id: uid(),
      page: selData.page,
      type: "highlight",
      color: slot,
      hex,
      alpha: S.annotPrefs.alpha,
      quote: selData.quote,
      comment: "",
      createdAt: now,
    };
    if (cleanInitialComment) {
      item.comments = [{ id: uid(), text: cleanInitialComment, createdAt: now, updatedAt: now }];
      syncPrimaryComment(item);
    }
    if (selData.isReflow) {
      item.chapterIndex = selData.chapterIndex;
      item.chapterTitle = selData.chapterTitle;
      item.startOffset = selData.startOffset;
      item.endOffset = selData.endOffset;
    } else {
      item.rects = selData.rects;
    }
    S.annotations.push(item);
    createdItems.push(item);
    ctrl.pushUndo({ type: "add", item: cloneAnnot(item) });
  }

  const primary = createdItems[0];
  const clientX = selData.clientX;
  const clientY = selData.clientY;
  window.getSelection()?.removeAllRanges();
  hideSelectionPopover(ctrl);
  ctrl.persist();
  for (const item of createdItems) {
    ctrl.renderPage(item.page);
  }

  if (openComment && primary) {
    if (selData.isReflow) {
      const mark = $("reflowContent")?.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(primary.id)}"]`);
      const mr = mark?.getBoundingClientRect();
      ctrl.openNotePopover(primary.id, mr ? mr.right : clientX, mr ? mr.top : clientY, { startEditing: true });
    } else {
      const first = primary.rects?.[0];
      const wrapEl = ctrl.reader.getSlot(primary.page);
      const innerEl = wrapEl?.querySelector(".reader-page-inner") || wrapEl;
      if (innerEl && first) {
        const sr = innerEl.getBoundingClientRect();
        ctrl.openNotePopover(
          primary.id,
          sr.left + (first.x + first.w) * sr.width,
          sr.top + first.y * sr.height,
          { startEditing: true }
        );
      } else {
        ctrl.openNotePopover(primary.id, null, null, { startEditing: true });
      }
    }
  }
}


export function showSelectionPopover(ctrl, selData) {
  const pop = $("selectionPopover");
  const stage = $("stage");
  if (!pop || !stage || !selData) return;
  ctrl.setStylePopoverOpen(false);
  if ($("pillViewPopover")) $("pillViewPopover").hidden = true;
  if ($("pillMorePopover")) $("pillMorePopover").hidden = true;
  if ($("pillJumpPopover")) $("pillJumpPopover").hidden = true;
  for (const id of ["desktopViewBtn", "desktopMoreBtn"]) {
    $(id)?.classList.remove("is-active");
    $(id)?.setAttribute("aria-expanded", "false");
  }
  pop.hidden = false;
  $("viewWorkspace")?.classList.add("has-selection-popover");
  const contScrollBtn = $("selContinueScrollBtn");
  if (contScrollBtn) {
    contScrollBtn.hidden = !(S.doc?.isReflow && isEbookPaged());
  }
  if (!ctrl._pulsedSelPopoverOnce && S.doc?.isReflow) {
    ctrl._pulsedSelPopoverOnce = true;
    pop.classList.remove("is-guide-pulse");
    void pop.offsetWidth;
    pop.classList.add("is-guide-pulse");
    clearTimeout(ctrl._selPulseTimer);
    ctrl._selPulseTimer = setTimeout(() => pop.classList.remove("is-guide-pulse"), 1800);
  }

  if (isMobileViewport()) {
    pop.classList.add("is-mobile-pos");
    pop.style.left = "";
    pop.style.top = "";
    const bottomY = selData.bottomY ?? selData.clientY ?? 0;
    if (!ctrl._mobileTopDock && bottomY > window.innerHeight - 105) {
      ctrl._mobileTopDock = true;
    } else if (ctrl._mobileTopDock && bottomY < window.innerHeight - 175) {
      ctrl._mobileTopDock = false;
    }
    pop.classList.toggle("is-top-dock", ctrl._mobileTopDock);
    return;
  }

  ctrl._mobileTopDock = false;
  pop.classList.remove("is-mobile-pos", "is-top-dock");
  const stageRect = stage.getBoundingClientRect();
  const popW = pop.offsetWidth || 270;
  const popH = pop.offsetHeight || 40;
  const safeTop = ctrl.getSafeTopInStage(stageRect);
  const left = clamp(
    (selData.clientX ?? stageRect.left + stageRect.width / 2) - stageRect.left - popW / 2,
    10,
    Math.max(10, stageRect.width - popW - 10)
  );
  const topY = selData.topY ?? selData.clientY ?? stageRect.top + 80;
  const bottomY = selData.bottomY ?? topY + 20;
  const aboveTop = topY - stageRect.top - popH - 10;
  const belowTop = bottomY - stageRect.top + 10;
  const top =
    aboveTop >= safeTop
      ? aboveTop
      : clamp(belowTop, safeTop, Math.max(safeTop, stageRect.height - popH - 10));

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

/** Mobile only: swap the compact quick-actions row for the colors/comment row. */
export function setSelectionPopoverExpanded(ctrl, expanded) {
  const pop = $("selectionPopover");
  if (!pop) return;
  pop.classList.toggle("is-expanded", Boolean(expanded));
  $("selMoreBtn")?.setAttribute("aria-expanded", expanded ? "true" : "false");
}

export function hideSelectionPopover(ctrl) {
  const pop = $("selectionPopover");
  if (pop) {
    pop.hidden = true;
    pop.classList.remove("is-top-dock");
    setSelectionPopoverExpanded(ctrl, false);
  }
  $("viewWorkspace")?.classList.remove("has-selection-popover");
  ctrl._mobileTopDock = false;
  ctrl.pendingSelection = null;
  ctrl.touchSelector?.clear({ notify: false });
}

