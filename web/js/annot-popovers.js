/** Annotation comment/note thread popover controller for AnnotationsController. */

import { cloneAnnot, copyToClipboard, formatCommentTime, getCommentEntries, syncPrimaryComment } from "./annot-geometry.js";
import { S, isMobileViewport } from "./state.js";
import { docKey, idbRecordTombstone } from "./storage.js";
import { $, clamp, el, toast, uid } from "./utils.js";

export function bindNotePopover(ctrl) {
  $("annotPopoverClose").onclick = () => closeNotePopover(ctrl, { autoSaveDraft: true });
  $("annotSaveBtn").onclick = () => saveActivePopover(ctrl, );
  $("annotCopyQuoteBtn")?.addEventListener("click", async () => {
    const item = ctrl.findById(ctrl.activePopoverId);
    if (!item?.quote) return;
    await copyToClipboard(item.quote);
    toast("Trecho copiado.", 1600);
  });
  $("annotReplyBtn")?.addEventListener("click", () => {
    const item = ctrl.findById(ctrl.activePopoverId);
    if (!item) return;
    ctrl.editingCommentId = null;
    ctrl.composerOpen = true;
    $("annotNoteInput").value = "";
    renderPopoverThread(ctrl, item);
    positionNotePopover(ctrl, item);
    requestAnimationFrame(() => $("annotNoteInput")?.focus());
  });
  $("annotCancelEditBtn")?.addEventListener("click", () => {
    const item = ctrl.findById(ctrl.activePopoverId);
    if (!item) {
      closeNotePopover(ctrl, { autoSaveDraft: false });
      return;
    }
    const entries = getCommentEntries(item);
    if (item._isDraft || entries.length === 0) {
      $("annotNoteInput").value = "";
      closeNotePopover(ctrl, { autoSaveDraft: false });
      return;
    }
    ctrl.editingCommentId = null;
    ctrl.composerOpen = false;
    $("annotNoteInput").value = "";
    renderPopoverThread(ctrl, item);
    positionNotePopover(ctrl, item);
  });
  $("annotDeleteBtn").onclick = () => {
    if (!ctrl.activePopoverId) return;
    const targetId = ctrl.activePopoverId;
    if ($("annotNoteInput")) $("annotNoteInput").value = "";
    closeNotePopover(ctrl, { autoSaveDraft: false });
    ctrl.deleteAnnotation(targetId);
  };

  document.addEventListener("pointerdown", (e) => {
    const pop = $("annotPopover");
    if (!pop || pop.hidden) return;
    if (
      e.target.closest(
        "#annotPopover, .annot-pin, .annot-handle-btn, mark.rf-highlight, .margin-comment-card, .reflow-margin-card, .annot-card, .annot-svg, #toast"
      )
    ) {
      return;
    }
    const hits = document.elementsFromPoint?.(e.clientX, e.clientY) || [];
    if (hits.some((node) => node.closest?.(".annot-handle, .annot-handle-btn, .annot-svg [data-annot-id]"))) {
      return;
    }
    closeNotePopover(ctrl, { autoSaveDraft: true });
  });

  const schedulePopReposition = () => {
    if (ctrl._popRepositionRaf) return;
    ctrl._popRepositionRaf = requestAnimationFrame(() => {
      ctrl._popRepositionRaf = null;
      const pop = $("annotPopover");
      if (!pop || pop.hidden || isMobileViewport()) return;
      const item = ctrl.findById(ctrl.activePopoverId);
      if (!item) return;
      const anchor = getAnnotationScreenAnchor(ctrl, item);
      const stageRect = $("stage")?.getBoundingClientRect();
      const hasDraftText = Boolean($("annotNoteInput")?.value.trim());
      if (
        anchor &&
        stageRect &&
        !ctrl.composerOpen &&
        !hasDraftText &&
        (anchor.bottom < stageRect.top - 10 || anchor.top > stageRect.bottom + 10)
      ) {
        closeNotePopover(ctrl, { autoSaveDraft: false });
        return;
      }
      positionNotePopover(ctrl, item);
    });
  };
  $("readerScroll")?.addEventListener("scroll", schedulePopReposition, { passive: true });
  $("reflowViewport")?.addEventListener("scroll", schedulePopReposition, { passive: true });

  if (!ctrl._vpListenersBound && window.visualViewport) {
    ctrl._vpListenersBound = true;
    const syncViewport = () => {
      if ($("annotPopover") && !$("annotPopover").hidden) {
        const item = ctrl.findById(ctrl.activePopoverId);
        if (item) positionNotePopover(ctrl, item);
      }
    };
    window.visualViewport.addEventListener("resize", syncViewport);
    window.visualViewport.addEventListener("scroll", syncViewport);
  }

  $("annotRevertRawBtn").onclick = () => {
    const item = ctrl.findById(ctrl.activePopoverId);
    if (!item?.rawPoints) return;
    const prev = cloneAnnot(item);
    item.type = "ink";
    item.points = item.rawPoints;
    item.smoothed = S.annotPrefs.inkSmooth;
    item.strokeWidth = item.strokeWidth || S.annotPrefs.inkWidth;
    item.autoRecognized = false;
    delete item.rawPoints;
    delete item.shape;
    delete item.text;
    item.updatedAt = Date.now();
    ctrl.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
    closeNotePopover(ctrl, { autoSaveDraft: false });
    ctrl.persist();
    ctrl.renderPage(item.page);
    toast("Traço original restaurado.");
  };

  $("annotNoteInput").addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      saveActivePopover(ctrl, );
    }
  });

  document.querySelectorAll("[data-pop-color]").forEach((btn) => {
    btn.onclick = () => {
      if (!ctrl.activePopoverId) return;
      ctrl.setAnnotationColor(ctrl.activePopoverId, btn.dataset.popColor);
    };
  });
}


export function renderPopoverThread(ctrl, item) {
  const threadList = $("annotThreadList");
  const composer = $("annotComposer");
  const replyBtn = $("annotReplyBtn");
  const cancelBtn = $("annotCancelEditBtn");
  const saveBtn = $("annotSaveBtn");
  const deleteBtn = $("annotDeleteBtn");
  const copyQuoteBtn = $("annotCopyQuoteBtn");
  if (!threadList || !composer) return;

  const entries = getCommentEntries(item);
  threadList.replaceChildren();
  threadList.hidden = entries.length === 0;

  for (const entry of entries) {
    const li = el("li", "annot-thread-item");
    const meta = el("div", "annot-thread-meta");
    const stamp = formatCommentTime(entry.updatedAt || entry.createdAt);
    const dateText = entry.updatedAt ? `${stamp} · editado` : stamp;
    meta.appendChild(el("span", "annot-thread-date", dateText || "Agora"));

    const actions = el("div", "annot-thread-actions");
    const editBtn = el("button", "link-reset-btn", "Editar");
    editBtn.type = "button";
    editBtn.onclick = () => {
      ctrl.editingCommentId = entry.id;
      ctrl.composerOpen = true;
      $("annotNoteInput").value = entry.text;
      renderPopoverThread(ctrl, item);
      positionNotePopover(ctrl, item);
      requestAnimationFrame(() => $("annotNoteInput")?.focus());
    };

    const delBtn = el("button", "link-reset-btn", "Remover");
    delBtn.type = "button";
    delBtn.onclick = () => {
      const prev = cloneAnnot(item);
      const key = docKey(S.doc);
      if (key && item.id && entry.id) {
        idbRecordTombstone("comment", [key, item.id, entry.id]);
      }
      item.comments = getCommentEntries(item).filter((c) => c.id !== entry.id);
      item.updatedAt = Date.now();
      syncPrimaryComment(item);
      ctrl.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
      if (ctrl.editingCommentId === entry.id) ctrl.editingCommentId = null;
      ctrl.composerOpen = item.comments.length === 0;
      ctrl.persist();
      ctrl.renderPage(item.page);
      renderPopoverThread(ctrl, item);
      positionNotePopover(ctrl, item);
    };

    actions.append(editBtn, delBtn);
    meta.appendChild(actions);
    li.append(meta, el("p", "annot-thread-text", entry.text));
    threadList.appendChild(li);
  }

  const showComposer = entries.length === 0 || ctrl.composerOpen;
  composer.hidden = !showComposer;
  if (replyBtn) replyBtn.hidden = showComposer || entries.length === 0;
  if (cancelBtn) cancelBtn.hidden = !(ctrl.composerOpen || item._isDraft);
  if (deleteBtn) deleteBtn.hidden = Boolean(item._isDraft);
  if (copyQuoteBtn) copyQuoteBtn.hidden = !item.quote;
  if (saveBtn) {
    const isTouch = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
    const baseLabel = ctrl.editingCommentId ? "Salvar" : "Salvar nota";
    saveBtn.textContent = isTouch ? baseLabel : `${baseLabel} (⌘↵)`;
  }
}

export function getAnnotationScreenAnchor(ctrl, item) {
  if (!item) return null;
  if (S.doc?.isReflow) {
    const mark = $("reflowContent")?.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(item.id)}"]`);
    if (mark) {
      const r = mark.getBoundingClientRect();
      return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom };
    }
    return null;
  }
  const slot = ctrl.reader.getSlot(item.page);
  if (!slot) return null;
  const node = slot.querySelector(`[data-annot-id="${CSS.escape(item.id)}"]`);
  if (node) {
    const r = node.getBoundingClientRect();
    if (r.width || r.height) {
      return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom };
    }
  }
  const inner = slot.querySelector(".reader-page-inner") || slot;
  const sr = inner.getBoundingClientRect();
  const normX = item.x ?? item.rects?.[0]?.x ?? item.points?.[0]?.x ?? 0.5;
  const normY = item.y ?? item.rects?.[0]?.y ?? item.points?.[0]?.y ?? 0.25;
  const y = sr.top + normY * sr.height;
  return {
    x: sr.left + normX * sr.width,
    top: y - 10,
    bottom: y + 10,
  };
}

export function positionNotePopover(ctrl, item, clientX = null, clientY = null) {
  const pop = $("annotPopover");
  const stage = $("stage");
  if (!pop || pop.hidden || !stage) return;

  if (isMobileViewport()) {
    const vv = window.visualViewport;
    const vvTop = vv?.offsetTop || 0;
    const vvH = vv?.height || window.innerHeight;
    const topbar = $("workspaceTopbar");
    const topbarVisible =
      !$("viewWorkspace")?.classList.contains("is-topbar-hidden") &&
      topbar &&
      topbar.getBoundingClientRect().height > 0;
    const topbarBottom = topbarVisible ? Math.max(0, topbar.getBoundingClientRect().bottom) : 0;
    const safeTop = Math.max(vvTop + 10, topbarBottom + 8);
    const maxH = Math.max(160, vvTop + vvH - safeTop - 12);

    pop.style.left = "50%";
    pop.style.top = `${Math.round(safeTop)}px`;
    pop.style.maxHeight = `${Math.round(maxH)}px`;
    return;
  }

  pop.style.maxHeight = "";
  const stageRect = stage.getBoundingClientRect();
  const popW = pop.offsetWidth || 320;
  const popH = pop.offsetHeight || 240;
  const safeTop = ctrl.getSafeTopInStage(stageRect);

  const anchor = getAnnotationScreenAnchor(ctrl, item);
  const ax = clientX ?? anchor?.x ?? null;
  const anchorTop = anchor?.top ?? (clientY != null ? clientY - 12 : null);
  const anchorBottom = anchor?.bottom ?? (clientY != null ? clientY + 12 : null);

  const targetX = ax != null ? ax - stageRect.left : stageRect.width / 2;
  const left = clamp(targetX - popW / 2, 10, Math.max(10, stageRect.width - popW - 10));

  let top = Math.max(safeTop, stageRect.height * 0.22);
  if (anchorBottom != null && anchorTop != null) {
    const belowTop = anchorBottom - stageRect.top + 10;
    const aboveTop = anchorTop - stageRect.top - popH - 10;
    if (belowTop + popH <= stageRect.height - 12) {
      top = Math.max(safeTop, belowTop);
    } else if (aboveTop >= safeTop) {
      top = aboveTop;
    } else {
      top = clamp(belowTop, safeTop, Math.max(safeTop, stageRect.height - popH - 12));
    }
  }

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

export function openNotePopover(ctrl, id, clientX = null, clientY = null, { startEditing = false } = {}) {
  const item = ctrl.findById(id);
  const pop = $("annotPopover");
  const stage = $("stage");
  if (!item || !pop || !stage) return;

  const prevSelected = ctrl.selectedAnnotId;
  const isEditableGeom =
    item.type === "shape" ||
    item.type === "glyph" ||
    item.type === "ink" ||
    (item.type === "highlight" && item.rects?.length >= 1);
  ctrl.selectedAnnotId = !S.doc?.isReflow && isEditableGeom ? id : null;
  if (prevSelected && prevSelected !== ctrl.selectedAnnotId) {
    const prevItem = ctrl.findById(prevSelected);
    if (prevItem) ctrl.renderPage(prevItem.page);
  }
  if (ctrl.selectedAnnotId && ctrl.selectedAnnotId !== prevSelected) {
    ctrl.renderPage(item.page);
  }

  ctrl.activePopoverId = id;
  ctrl.editingCommentId = null;
  const entries = getCommentEntries(item);
  ctrl.composerOpen = entries.length === 0 || startEditing;

  $("annotPopoverPage").textContent =
    S.doc?.isReflow || typeof item.chapterIndex === "number"
      ? `Capítulo ${(item.chapterIndex ?? item.page - 1) + 1}`
      : `Página ${item.page}`;
  $("annotNoteInput").value = "";
  syncPopoverColors(ctrl, item.color);

  const glyphWrap = $("annotGlyphInputWrap");
  if (glyphWrap) {
    glyphWrap.hidden = item.type !== "glyph";
    if (item.type === "glyph") {
      $("annotGlyphInput").value = item.text || "";
    }
  }
  if ($("annotRevertRawBtn")) {
    $("annotRevertRawBtn").hidden = !item.rawPoints;
  }

  const quoteEl = $("annotPopoverQuote");
  if (item.quote) {
    quoteEl.textContent = `"${item.quote}"`;
    quoteEl.hidden = false;
  } else {
    quoteEl.hidden = true;
  }

  renderPopoverThread(ctrl, item);
  pop.hidden = false;
  positionNotePopover(ctrl, item, clientX, clientY);

  const isTouchUi = isMobileViewport() || window.matchMedia("(pointer: coarse)").matches;
  if (ctrl.composerOpen && (!isTouchUi || startEditing)) {
    requestAnimationFrame(() => $("annotNoteInput")?.focus());
  }
}

export function syncPopoverColors(ctrl, activeColor) {
  document.querySelectorAll("[data-pop-color]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.popColor === activeColor);
  });
}

export function saveActivePopover(ctrl, { fromAutoClose = false } = {}) {
  const item = ctrl.findById(ctrl.activePopoverId);
  if (!item) {
    closeNotePopover(ctrl, { autoSaveDraft: false });
    return;
  }
  const prev = item._isDraft ? null : cloneAnnot(item);
  const text = $("annotNoteInput").value.trim();
  const list = getCommentEntries(item).map((c) => ({ ...c }));

  if (ctrl.editingCommentId) {
    if (text) {
      const target = list.find((c) => c.id === ctrl.editingCommentId);
      if (target) {
        target.text = text;
        target.updatedAt = Date.now();
      }
    }
  } else if (text) {
    list.push({
      id: uid(),
      text,
      createdAt: Date.now(),
    });
  }

  item.comments = list;
  syncPrimaryComment(item);
  if (item.type === "glyph" && $("annotGlyphInput")) {
    const nextText = $("annotGlyphInput").value.trim();
    if (nextText) item.text = nextText;
  }

  if (item._isDraft && list.length > 0) {
    delete item._isDraft;
    item.updatedAt = Date.now();
    ctrl.pushUndo({ type: "add", item: cloneAnnot(item) });
  } else if (prev && (text || (item.type === "glyph" && item.text !== prev.text))) {
    item.updatedAt = Date.now();
    ctrl.pushUndo({ type: "replace", id: item.id, prev, next: cloneAnnot(item) });
  }

  ctrl.editingCommentId = null;
  ctrl.composerOpen = list.length === 0;
  $("annotNoteInput").value = "";
  ctrl.persist();
  ctrl.renderPage(item.page);
  if (!fromAutoClose) {
    renderPopoverThread(ctrl, item);
    positionNotePopover(ctrl, item);
  }
}

export function closeNotePopover(ctrl, { autoSaveDraft = true } = {}) {
  const pop = $("annotPopover");
  const activeId = ctrl.activePopoverId;
  const prevSelected = ctrl.selectedAnnotId;

  if (autoSaveDraft && activeId) {
    const composer = $("annotComposer");
    const input = $("annotNoteInput");
    if (composer && !composer.hidden && input?.value.trim()) {
      saveActivePopover(ctrl, { fromAutoClose: true });
      toast("Comentário salvo.", 1600);
    }
  }

  if (activeId) {
    const item = ctrl.findById(activeId);
    if (item?._isDraft && getCommentEntries(item).length === 0) {
      S.annotations = S.annotations.filter((a) => a.id !== activeId);
      ctrl.renderPage(item.page);
      ctrl.syncCounters();
    }
  }

  ctrl.selectedAnnotId = null;
  if (prevSelected) {
    const prevItem = ctrl.findById(prevSelected);
    if (prevItem) ctrl.renderPage(prevItem.page);
  }

  if (pop) {
    pop.hidden = true;
    pop.style.maxHeight = "";
  }
  ctrl.activePopoverId = null;
  ctrl.editingCommentId = null;
  ctrl.composerOpen = false;
  if (ctrl._pendingReloadAfterSync && S.doc) {
    ctrl._pendingReloadAfterSync = false;
    ctrl.reloadFromStoragePreservingUI(S.doc);
  }
}

