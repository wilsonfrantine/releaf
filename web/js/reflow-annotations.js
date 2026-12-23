/** Footnote popovers, page-notes pill, inline highlight marks, and margin comments for ReflowReaderController. */

import { S, resolveAnnotStyle } from "./state.js";
import { clamp, el } from "./utils.js";

export function closeFootnotePopover(ctrl) {
  if (ctrl.footnotePopover) ctrl.footnotePopover.hidden = true;
  ctrl._pendingFootnoteTarget = null;
}

export function closePageNotesPopover(ctrl) {
  if (ctrl.pageNotesPopover) ctrl.pageNotesPopover.hidden = true;
}

export function togglePageNotesPopover(ctrl) {
  if (!ctrl.pageNotesPopover) return;
  if (!ctrl.pageNotesPopover.hidden) {
    closePageNotesPopover(ctrl);
    return;
  }
  renderPageNotesPopover(ctrl);
  ctrl.pageNotesPopover.hidden = false;
}

function getVisiblePageNotes(ctrl) {
  if (!ctrl.content || !ctrl.viewport || !S.doc?.isReflow) return [];
  const commented = S.annotations
    .filter((a) => a.chapterIndex === S.chapterIndex && (a.comment || a.note)?.trim())
    .sort((a, b) => (a.startOffset ?? 0) - (b.startOffset ?? 0));
  if (!commented.length) return [];
  const vpRect = ctrl.viewport.getBoundingClientRect();
  const visible = [];
  for (const annot of commented) {
    const mark = ctrl.content.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(annot.id)}"]`);
    if (!mark) continue;
    const r = mark.getBoundingClientRect();
    const inView =
      r.right > vpRect.left + 4 &&
      r.left < vpRect.right - 4 &&
      r.bottom > vpRect.top + 4 &&
      r.top < vpRect.bottom - 4;
    if (inView) visible.push({ annot, mark });
  }
  return visible;
}

function renderPageNotesPopover(ctrl) {
  if (!ctrl.pageNotesList) return;
  ctrl.pageNotesList.replaceChildren();
  const items = getVisiblePageNotes(ctrl);
  if (!items.length) {
    ctrl.pageNotesList.appendChild(el("li", "outline-empty", "Nenhuma nota visível nesta página."));
    return;
  }
  for (const { annot, mark } of items) {
    const li = el("li", "page-notes-item");
    const btn = el("button", "page-notes-jump");
    btn.type = "button";
    const style = resolveAnnotStyle(annot);
    btn.style.setProperty("--annot-color", style.stroke);
    const q = annot.quote ? `“${annot.quote.slice(0, 64)}${annot.quote.length > 64 ? "…" : ""}”` : "Nota";
    btn.append(
      el("span", "margin-card-quote", q),
      el("span", "margin-card-note", annot.comment || annot.note),
    );
    btn.onclick = () => {
      closePageNotesPopover(ctrl);
      window.dispatchEvent(
        new CustomEvent("releaf:open-annot", { detail: { id: annot.id, rect: mark.getBoundingClientRect() } }),
      );
    };
    li.appendChild(btn);
    ctrl.pageNotesList.appendChild(li);
  }
}

export function syncPageNotesPill(ctrl) {
  if (!ctrl.pageNotesBtn) return;
  const isWideScroll = window.innerWidth >= 1280 && !ctrl.isPaged() && !S.ebookRotation;
  if (!S.doc?.isReflow || isWideScroll) {
    ctrl.pageNotesBtn.hidden = true;
    closePageNotesPopover(ctrl);
    return;
  }
  const items = getVisiblePageNotes(ctrl);
  if (!items.length) {
    ctrl.pageNotesBtn.hidden = true;
    closePageNotesPopover(ctrl);
    return;
  }
  ctrl.pageNotesBtn.hidden = false;
  ctrl.pageNotesBtn.textContent =
    items.length === 1 ? "1 nota nesta pág." : `${items.length} notas nesta pág.`;
}

export async function tryOpenFootnote(ctrl, link, targetCh, anchorId) {
  if (!ctrl.footnotePopover || !ctrl.footnoteBody || !ctrl.reflowView || !anchorId) return false;
  const clean = anchorId.replace(/^#/, "");
  let root = null;
  if (targetCh === S.chapterIndex) {
    root = ctrl.content;
  } else {
    await S.doc?.loadChapter?.(targetCh);
    const chHtml = S.doc?.chapters?.[targetCh]?.html;
    if (!chHtml) return false;
    root = document.createElement("div");
    root.innerHTML = chHtml;
  }

  const esc = CSS.escape(clean);
  let targetEl = root.querySelector(`[id="${esc}"], a[name="${esc}"]`);
  if (!targetEl) return false;

  const looksFootnote =
    link.dataset.rfNoteref === "1" ||
    /^(?:fn|ftn|note|nt|footnote|endnote|bib)[-_:]?\w*/i.test(clean) ||
    /footnote|endnote|rearnote/i.test(targetEl.getAttribute("data-rf-epub-type") || "") ||
    /footnote|endnote/i.test(targetEl.className || "");
  if (!looksFootnote) return false;

  if (!targetEl.textContent?.trim() || targetEl.tagName?.toLowerCase() === "a") {
    const container = targetEl.closest("aside, li, dd, p, div");
    if (container && container.textContent?.trim()) {
      targetEl = container;
    }
  }

  const clone = targetEl.cloneNode(true);
  for (const back of clone.querySelectorAll("a[href]")) {
    const txt = back.textContent?.trim() || "";
    if (txt.length <= 4 || /^[↑↩←]/.test(txt) || /back/i.test(back.className || "")) {
      back.remove();
    }
  }
  const text = clone.textContent?.replace(/\s+/g, " ").trim() || "";
  if (!text) return false;

  ctrl.footnoteBody.textContent = text;
  ctrl._pendingFootnoteTarget = { chapterIndex: targetCh, anchorId: clean };
  ctrl.footnotePopover.hidden = false;

  const viewRect = ctrl.reflowView.getBoundingClientRect();
  const linkRect = link.getBoundingClientRect();
  const popW = Math.min(360, viewRect.width - 24);
  ctrl.footnotePopover.style.width = `${popW}px`;
  const popH = ctrl.footnotePopover.offsetHeight || 120;

  let left;
  let top;
  if (S.ebookRotation) {
    left = Math.round((viewRect.width - popW) / 2);
    top = clamp(Math.round(viewRect.height - popH - 64), 16, Math.max(16, viewRect.height - popH - 16));
  } else {
    left = clamp(
      linkRect.left + linkRect.width / 2 - viewRect.left - popW / 2,
      12,
      Math.max(12, viewRect.width - popW - 12),
    );
    const spaceBelow = viewRect.bottom - linkRect.bottom;
    top =
      spaceBelow >= popH + 18
        ? linkRect.bottom - viewRect.top + 8
        : clamp(linkRect.top - viewRect.top - popH - 8, 12, Math.max(12, viewRect.height - popH - 12));
  }
  ctrl.footnotePopover.style.left = `${Math.round(left)}px`;
  ctrl.footnotePopover.style.top = `${Math.round(top)}px`;
  return true;
}


export function renderChapterAnnotations(ctrl, { remeasure = true } = {}) {
  if (!ctrl.content || !S.doc?.isReflow) return;
  const hadSearchHits = Boolean(ctrl.content.querySelector("mark.search-hit"));
  for (const mark of [...ctrl.content.querySelectorAll("mark.rf-highlight, mark.search-hit")]) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
  }
  ctrl.content.normalize();

  const list = S.annotations.filter(
    (a) =>
      a.chapterIndex === S.chapterIndex &&
      !a.staleAnchor &&
      typeof a.startOffset === "number" &&
      a.startOffset >= 0 &&
      typeof a.endOffset === "number" &&
      a.endOffset > a.startOffset,
  );

  if (list.length) {
    const boundarySet = new Set();
    for (const a of list) {
      boundarySet.add(a.startOffset);
      boundarySet.add(a.endOffset);
    }
    const boundaries = [...boundarySet].sort((a, b) => a - b);

    const spans = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const a = boundaries[i];
      const b = boundaries[i + 1];
      if (b <= a) continue;
      const covering = list.filter((x) => x.startOffset <= a && x.endOffset >= b);
      if (!covering.length) continue;
      covering.sort((x, y) => {
        const xHas = (x.comment || x.note)?.trim() ? 1 : 0;
        const yHas = (y.comment || y.note)?.trim() ? 1 : 0;
        if (yHas !== xHas) return yHas - xHas;
        return (y.createdAt || 0) - (x.createdAt || 0);
      });
      const winner = covering[0];
      const prev = spans.at(-1);
      if (prev && prev.end === a && prev.annot.id === winner.id) {
        prev.end = b;
      } else {
        spans.push({ start: a, end: b, annot: winner });
      }
    }

    const walker = document.createTreeWalker(ctrl.content, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let cursor = 0;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.nodeValue?.length || 0;
      if (len > 0) {
        textNodes.push({ node, start: cursor, end: cursor + len });
      }
      cursor += len;
    }

    let spanIdx = 0;
    for (const tn of textNodes) {
      while (spanIdx < spans.length && spans[spanIdx].end <= tn.start) {
        spanIdx++;
      }
      if (spanIdx >= spans.length || spans[spanIdx].start >= tn.end) {
        continue;
      }
      const orig = tn.node.nodeValue || "";
      const frag = document.createDocumentFragment();
      let pos = tn.start;
      let k = spanIdx;
      while (k < spans.length && spans[k].start < tn.end) {
        const sp = spans[k];
        const s = Math.max(tn.start, sp.start);
        const e = Math.min(tn.end, sp.end);
        if (s > pos) {
          frag.appendChild(document.createTextNode(orig.slice(pos - tn.start, s - tn.start)));
        }
        if (e > s) {
          const style = resolveAnnotStyle(sp.annot);
          const mark = document.createElement("mark");
          mark.className = "rf-highlight";
          mark.dataset.annotId = sp.annot.id;
          mark.dataset.color = sp.annot.color || "yellow";
          mark.style.setProperty("--rf-hl-bg", style.fill);
          mark.style.setProperty("--rf-hl-border", style.stroke);
          if (sp.annot.comment || sp.annot.note) {
            mark.classList.add("has-note");
            mark.title = sp.annot.comment || sp.annot.note;
          }
          mark.textContent = orig.slice(s - tn.start, e - tn.start);
          frag.appendChild(mark);
          pos = e;
        }
        if (sp.end <= tn.end) k++;
        else break;
      }
      if (pos < tn.end) {
        frag.appendChild(document.createTextNode(orig.slice(pos - tn.start)));
      }
      tn.node.parentNode?.replaceChild(frag, tn.node);
    }
  }

  renderMarginComments(ctrl);
  if (hadSearchHits) {
    ctrl.onAfterRender?.();
  }
  if (remeasure && ctrl.isPaged()) {
    ctrl.measurePagedColumns({ keepIndex: true });
  }
}

export function renderMarginComments(ctrl) {
  if (!ctrl.marginComments || !ctrl.reflowView || !ctrl.content || !S.doc?.isReflow) return;
  const isWide = window.innerWidth >= 1280 && !ctrl.isPaged() && !S.ebookRotation;
  const commented = S.annotations
    .filter((a) => a.chapterIndex === S.chapterIndex && (a.comment || a.note)?.trim())
    .sort((a, b) => (a.startOffset ?? 0) - (b.startOffset ?? 0));

  if (!isWide || !commented.length) {
    ctrl.marginComments.innerHTML = "";
    ctrl.marginComments.hidden = true;
    ctrl.reflowView.classList.remove("has-margin-comments");
    return;
  }

  ctrl.marginComments.hidden = false;
  ctrl.reflowView.classList.add("has-margin-comments");
  ctrl.marginComments.innerHTML = "";

  const articleRect = ctrl.article.getBoundingClientRect();
  let minNextTop = 0;

  for (const annot of commented) {
    const firstMark = ctrl.content.querySelector(`mark.rf-highlight[data-annot-id="${CSS.escape(annot.id)}"]`);
    let desiredTop = minNextTop;
    if (firstMark) {
      desiredTop = Math.max(minNextTop, firstMark.getBoundingClientRect().top - articleRect.top);
    }
    const style = resolveAnnotStyle(annot);
    const card = el("div", "reflow-margin-card");
    card.dataset.annotId = annot.id;
    card.dataset.color = annot.color || "yellow";
    card.style.setProperty("--annot-color", style.stroke);
    card.style.top = `${Math.round(desiredTop)}px`;
    const qText = annot.quote
      ? `“${annot.quote.slice(0, 72)}${annot.quote.length > 72 ? "…" : ""}”`
      : "Nota";
    card.append(
      el("div", "margin-card-quote", qText),
      el("div", "margin-card-note", annot.comment || annot.note),
    );
    card.addEventListener("click", () => {
      const rect = firstMark?.getBoundingClientRect() || card.getBoundingClientRect();
      window.dispatchEvent(new CustomEvent("releaf:open-annot", { detail: { id: annot.id, rect } }));
    });
    ctrl.marginComments.appendChild(card);
    const cardH = card.offsetHeight || 68;
    minNextTop = desiredTop + cardH + 8;
  }
}
