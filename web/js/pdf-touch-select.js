import { S } from "./state.js";
import { $, clamp, cleanPdfText, el } from "./utils.js";

function verticalOverlapRatio(a, b) {
  const top = Math.max(a.y, b.y);
  const bot = Math.min(a.y + a.h, b.y + b.h);
  const ov = Math.max(0, bot - top);
  const minH = Math.max(0.001, Math.min(a.h, b.h));
  return ov / minH;
}

function mergeFragmentBoxes(fragments) {
  if (!fragments.length) return [];
  // Group fragments into provisional horizontal lines so slight sub/superscript offsets stay together.
  const sorted = [...fragments].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const frag of sorted) {
    let targetLine = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (verticalOverlapRatio(line.anchor, frag) >= 0.45) {
        targetLine = line;
        break;
      }
      if (frag.y - (line.anchor.y + line.anchor.h) > 0.03) break;
    }
    if (targetLine) {
      targetLine.items.push(frag);
    } else {
      lines.push({ anchor: frag, items: [frag] });
    }
  }

  const merged = [];
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    for (const cur of line.items) {
      const prev = merged.at(-1);
      if (
        prev &&
        verticalOverlapRatio(prev, cur) >= 0.45 &&
        cur.x >= prev.x - prev.h * 0.15 &&
        cur.x - (prev.x + prev.w) <= Math.max(prev.h, cur.h) * 0.18
      ) {
        const right = Math.max(prev.x + prev.w, cur.x + cur.w);
        const top = Math.min(prev.y, cur.y);
        const bottom = Math.max(prev.y + prev.h, cur.y + cur.h);
        prev.text += cur.text;
        prev.x = Math.min(prev.x, cur.x);
        prev.y = top;
        prev.w = right - prev.x;
        prev.h = bottom - top;
        prev.cx = prev.x + prev.w / 2;
        prev.cy = prev.y + prev.h / 2;
      } else {
        merged.push({ ...cur });
      }
    }
  }
  return merged;
}

function sortWordsReadingOrder(words) {
  if (words.length <= 1) return words;

  // Group words into horizontal line segments without merging across wide column gutters.
  const segments = [];
  const sorted = [...words].sort((a, b) => a.cy - b.cy || a.x - b.x);
  for (const word of sorted) {
    let bestSeg = null;
    let bestGap = Infinity;
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      if (word.y - seg.y1 > 0.04) break;
      const sample = { y: seg.y0, h: Math.max(0.004, seg.y1 - seg.y0) };
      if (verticalOverlapRatio(sample, word) < 0.45) continue;
      let gap = 0;
      if (word.x > seg.x1) gap = word.x - seg.x1;
      else if (word.x + word.w < seg.x0) gap = seg.x0 - (word.x + word.w);
      if (gap <= 0.06 && gap < bestGap) {
        bestGap = gap;
        bestSeg = seg;
      }
    }
    if (bestSeg) {
      bestSeg.words.push(word);
      bestSeg.x0 = Math.min(bestSeg.x0, word.x);
      bestSeg.x1 = Math.max(bestSeg.x1, word.x + word.w);
      bestSeg.y0 = Math.min(bestSeg.y0, word.y);
      bestSeg.y1 = Math.max(bestSeg.y1, word.y + word.h);
      bestSeg.cy = (bestSeg.y0 + bestSeg.y1) / 2;
    } else {
      segments.push({
        x0: word.x,
        x1: word.x + word.w,
        y0: word.y,
        y1: word.y + word.h,
        cy: word.cy,
        words: [word],
      });
    }
  }

  for (const seg of segments) {
    seg.words.sort((a, b) => a.x - b.x);
  }

  // Detect 2-column page gutter.
  const splits = [0.44, 0.46, 0.48, 0.50, 0.52, 0.54, 0.56];
  let bestSplit = null;
  for (const xSplit of splits) {
    let cross = 0;
    let left = 0;
    let right = 0;
    for (const seg of segments) {
      if (seg.x0 < xSplit - 0.01 && seg.x1 > xSplit + 0.01) {
        cross++;
      } else if ((seg.x0 + seg.x1) / 2 < xSplit) {
        left++;
      } else {
        right++;
      }
    }
    const crossRatio = cross / Math.max(1, segments.length);
    if (left >= 5 && right >= 5 && crossRatio < 0.14) {
      if (!bestSplit || cross < bestSplit.cross || (cross === bestSplit.cross && Math.abs(xSplit - 0.5) < Math.abs(bestSplit.xSplit - 0.5))) {
        bestSplit = { xSplit, cross };
      }
    }
  }

  const orderedSegments = [];
  if (bestSplit) {
    const { xSplit } = bestSplit;
    let colMinY = Infinity;
    let colMaxY = -Infinity;
    for (const seg of segments) {
      const crosses = seg.x0 < xSplit - 0.01 && seg.x1 > xSplit + 0.01;
      if (!crosses) {
        if (seg.cy < colMinY) colMinY = seg.cy;
        if (seg.cy > colMaxY) colMaxY = seg.cy;
      }
    }

    const topFull = [];
    const leftCol = [];
    const rightCol = [];
    const bottomFull = [];
    for (const seg of segments) {
      const crosses = seg.x0 < xSplit - 0.01 && seg.x1 > xSplit + 0.01;
      if (crosses && seg.cy < colMinY) {
        topFull.push(seg);
      } else if (crosses && seg.cy > colMaxY) {
        bottomFull.push(seg);
      } else if ((seg.x0 + seg.x1) / 2 < xSplit) {
        leftCol.push(seg);
      } else {
        rightCol.push(seg);
      }
    }
    const byYThenX = (a, b) => a.cy - b.cy || a.x0 - b.x0;
    topFull.sort(byYThenX);
    leftCol.sort(byYThenX);
    rightCol.sort(byYThenX);
    bottomFull.sort(byYThenX);
    orderedSegments.push(...topFull, ...leftCol, ...rightCol, ...bottomFull);
  } else {
    segments.sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
    orderedSegments.push(...segments);
  }

  const out = [];
  for (const seg of orderedSegments) {
    for (const w of seg.words) out.push(w);
  }
  return out;
}

function findNearestWord(words, nx, ny, maxDist = Infinity) {
  if (!words?.length) return null;
  for (const w of words) {
    if (
      nx >= w.x - 0.004 &&
      nx <= w.x + w.w + 0.004 &&
      ny >= w.y - 0.004 &&
      ny <= w.y + w.h + 0.004
    ) {
      return w;
    }
  }
  let best = null;
  let bestScore = Infinity;
  let bestEuclid = Infinity;
  for (const w of words) {
    const dx = nx < w.x ? w.x - nx : nx > w.x + w.w ? nx - (w.x + w.w) : 0;
    const dy = ny < w.y ? w.y - ny : ny > w.y + w.h ? ny - (w.y + w.h) : 0;
    const score = Math.hypot(dx, dy * 3.0);
    if (score < bestScore) {
      bestScore = score;
      bestEuclid = Math.hypot(dx, dy);
      best = w;
    }
  }
  if (best && bestEuclid <= maxDist) return best;
  return null;
}

function mergeSelectionRects(words, startIdx, endIdx) {
  const slice = words.slice(startIdx, endIdx + 1);
  if (!slice.length) return [];
  const merged = [];
  for (const w of slice) {
    const prev = merged.at(-1);
    if (
      prev &&
      Math.abs(prev.y - w.y) < Math.max(prev.h, w.h) * 0.65 &&
      w.x >= prev.x - 0.01 &&
      w.x <= prev.x + prev.w + 0.045
    ) {
      const right = Math.max(prev.x + prev.w, w.x + w.w);
      const top = Math.min(prev.y, w.y);
      const bottom = Math.max(prev.y + prev.h, w.y + w.h);
      prev.x = Math.min(prev.x, w.x);
      prev.y = top;
      prev.w = right - prev.x;
      prev.h = bottom - top;
    } else {
      merged.push({ x: w.x, y: w.y, w: w.w, h: w.h });
    }
  }
  return merged;
}

function joinSelectedText(words, startIdx, endIdx) {
  const slice = words.slice(startIdx, endIdx + 1);
  if (!slice.length) return "";
  let out = slice[0].text;
  for (let i = 1; i < slice.length; i++) {
    const prev = slice[i - 1];
    const cur = slice[i];
    const sameLine = Math.abs(cur.cy - prev.cy) <= Math.max(cur.h, prev.h) * 0.8 && cur.x >= prev.x - 0.01;
    out += (sameLine ? " " : "\n") + cur.text;
  }
  return out;
}

export class PdfTouchSelector {
  constructor({ onSelectionChange, onSelectionClear } = {}) {
    this.onSelectionChange = onSelectionChange;
    this.onSelectionClear = onSelectionClear;
    this.wordCache = new WeakMap();
    this.active = null;
    this.longPress = null;
    this.handleDrag = null;
    this.autoScrollRaf = null;
    this._suppressClickUntil = 0;
    this._clearing = false;
  }

  init() {
    const pages = $("readerPages");
    const scroll = $("readerScroll");
    if (!pages || !scroll) return;

    const isCoarsePdfSelect = () =>
      S.mode === "read" &&
      S.annotTool === "select" &&
      Boolean(S.doc && !S.doc.isReflow) &&
      window.matchMedia("(pointer: coarse)").matches;

    pages.addEventListener("contextmenu", (e) => {
      if (isCoarsePdfSelect() && e.target.closest(".textLayer")) {
        e.preventDefault();
      }
    });

    pages.addEventListener(
      "touchstart",
      (e) => {
        if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || S.doc.isReflow) return;
        if (e.touches.length >= 2) {
          this.#cancelLongPress();
          return;
        }
        if (
          e.target.closest(
            ".annot-pin, .annot-handle-btn, .annot-popover, .selection-popover, .margin-comment-card, .pdf-sel-handle, .page-bookmark-ribbon, .bookmark-popover"
          )
        ) {
          return;
        }
        const wrap = e.target.closest(".reader-page-wrap");
        const inner = wrap?.querySelector(".reader-page-inner");
        if (!wrap || !inner || !e.touches[0]) return;

        this.#cancelLongPress();
        const t = e.touches[0];
        const lp = {
          touchId: t.identifier,
          startX: t.clientX,
          startY: t.clientY,
          wrap,
          inner,
          pageNo: Number(wrap.dataset.page),
          triggered: false,
          hadActive: Boolean(this.active),
          timer: null,
        };
        lp.timer = setTimeout(() => {
          if (this.longPress !== lp) return;
          if (S.mode !== "read" || S.annotTool !== "select" || !S.doc || S.doc.isReflow) {
            this.longPress = null;
            return;
          }
          const ir = lp.inner.getBoundingClientRect();
          if (!ir.width || !ir.height) {
            this.longPress = null;
            return;
          }
          const nx = clamp((lp.startX - ir.left) / ir.width, 0, 1);
          const ny = clamp((lp.startY - ir.top) / ir.height, 0, 1);
          const words = this.extractWords(lp.wrap, lp.inner);
          const hit = findNearestWord(words, nx, ny, 0.055);
          if (!hit) {
            this.longPress = null;
            return;
          }
          lp.triggered = true;
          this._suppressClickUntil = Date.now() + 600;
          try {
            navigator.vibrate?.(12);
          } catch {
            // Ignore vibration error.
          }
          if (this.active && this.active.inner !== lp.inner) {
            this.clear({ notify: false });
          }
          this.active = {
            pageNo: lp.pageNo,
            wrap: lp.wrap,
            inner: lp.inner,
            layer: this.active?.inner === lp.inner ? this.active.layer : null,
            rectsEl: this.active?.inner === lp.inner ? this.active.rectsEl : null,
            startBtn: this.active?.inner === lp.inner ? this.active.startBtn : null,
            endBtn: this.active?.inner === lp.inner ? this.active.endBtn : null,
            words,
            startIdx: hit.idx,
            endIdx: hit.idx,
            anchorIdx: hit.idx,
          };
          this.renderActive();
          this.emitSelection();
        }, 320);
        this.longPress = lp;
      },
      { passive: false }
    );

    pages.addEventListener(
      "touchmove",
      (e) => {
        const lp = this.longPress;
        if (!lp) return;
        if (e.touches.length >= 2) {
          this.#cancelLongPress();
          return;
        }
        const t = [...e.touches].find((touch) => touch.identifier === lp.touchId);
        if (!t) {
          this.#cancelLongPress();
          return;
        }
        if (!lp.triggered) {
          if (Math.hypot(t.clientX - lp.startX, t.clientY - lp.startY) > 10) {
            this.#cancelLongPress();
          }
          return;
        }
        if (!this.active) return;
        e.preventDefault();
        $("selectionPopover")?.classList.add("is-dragging-target");
        const ir = this.active.inner.getBoundingClientRect();
        if (!ir.width || !ir.height) return;
        const nx = clamp((t.clientX - ir.left) / ir.width, 0, 1);
        const ny = clamp((t.clientY - ir.top) / ir.height, 0, 1);
        const hit = findNearestWord(this.active.words, nx, ny);
        if (hit) {
          this.active.startIdx = Math.min(this.active.anchorIdx, hit.idx);
          this.active.endIdx = Math.max(this.active.anchorIdx, hit.idx);
          this.renderActive();
        }
      },
      { passive: false }
    );

    const finishLongPress = (e) => {
      const lp = this.longPress;
      if (!lp) return;
      this.longPress = null;
      clearTimeout(lp.timer);
      $("selectionPopover")?.classList.remove("is-dragging-target");

      if (lp.triggered) {
        this._suppressClickUntil = Date.now() + 500;
        this.emitSelection();
        return;
      }
      if (lp.hadActive && e.type === "touchend") {
        const t = [...(e.changedTouches || [])].find((touch) => touch.identifier === lp.touchId);
        const dist = t ? Math.hypot(t.clientX - lp.startX, t.clientY - lp.startY) : 0;
        if (dist <= 10) {
          this._suppressClickUntil = Date.now() + 350;
          this.clear();
        }
      }
    };

    pages.addEventListener("touchend", finishLongPress);
    pages.addEventListener("touchcancel", finishLongPress);
  }

  #cancelLongPress() {
    if (!this.longPress) return;
    clearTimeout(this.longPress.timer);
    this.longPress = null;
  }

  #stopAutoScroll() {
    if (this.autoScrollRaf) {
      cancelAnimationFrame(this.autoScrollRaf);
      this.autoScrollRaf = null;
    }
  }

  #updateHandleFromClient(clientX, clientY) {
    const st = this.handleDrag;
    const act = this.active;
    if (!st || !act) return;
    const ir = act.inner.getBoundingClientRect();
    if (!ir.width || !ir.height) return;
    const nx = clamp((clientX - ir.left) / ir.width, 0, 1);
    const ny = clamp((clientY - st.grabOffsetY - ir.top) / ir.height, 0, 1);
    const hit = findNearestWord(act.words, nx, ny);
    if (!hit) return;
    if (st.which === "start") {
      const nextStart = Math.min(hit.idx, st.fixedIdx);
      if (nextStart !== act.startIdx) {
        act.startIdx = nextStart;
        act.endIdx = st.fixedIdx;
        this.renderActive();
      }
    } else {
      const nextEnd = Math.max(hit.idx, st.fixedIdx);
      if (nextEnd !== act.endIdx) {
        act.endIdx = nextEnd;
        act.startIdx = st.fixedIdx;
        this.renderActive();
      }
    }
  }

  extractWords(wrap, inner) {
    const textLayer = inner?.querySelector(".textLayer");
    if (!textLayer) return [];
    const gen = textLayer.dataset.tlGen || "0";
    const cached = this.wordCache.get(textLayer);
    if (cached && cached.gen === gen) return cached.words;

    const ir = inner.getBoundingClientRect();
    if (!ir.width || !ir.height) return [];

    const fragments = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parentEl = node.parentElement;
      if (!parentEl || parentEl.closest(".startOfContent, .endOfContent")) continue;
      const val = node.nodeValue;
      if (!val || !val.trim()) continue;
      const re = /\S+/g;
      let match;
      while ((match = re.exec(val))) {
        try {
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
        } catch {
          continue;
        }
        const wr = range.getBoundingClientRect();
        if (wr.width < 1 || wr.height < 1) continue;
        const x = clamp((wr.left - ir.left) / ir.width, 0, 1);
        const y = clamp((wr.top - ir.top) / ir.height, 0, 1);
        const w = clamp(wr.width / ir.width, 0.002, 1 - x);
        const h = clamp(wr.height / ir.height, 0.005, 1 - y);
        fragments.push({
          text: match[0],
          x,
          y,
          w,
          h,
          cx: x + w / 2,
          cy: y + h / 2,
        });
      }
    }

    const merged = mergeFragmentBoxes(fragments);
    const words = sortWordsReadingOrder(merged);
    for (let i = 0; i < words.length; i++) {
      words[i].idx = i;
    }
    this.wordCache.set(textLayer, { gen, words });
    return words;
  }

  #bindHandleButton(btn, which) {
    btn.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      { passive: false }
    );

    btn.addEventListener("pointerdown", (e) => {
      if (!this.active) return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.stopPropagation();
      this.#cancelLongPress();

      const act = this.active;
      const ir = act.inner.getBoundingClientRect();
      const refWord = which === "start" ? act.words[act.startIdx] : act.words[act.endIdx];
      const anchorClientY = refWord
        ? ir.top + (refWord.y + refWord.h / 2) * ir.height
        : e.clientY;
      const grabOffsetY = clamp(e.clientY - anchorClientY, 0, 38);

      try {
        btn.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore capture failure.
      }
      this.handleDrag = {
        which,
        pointerId: e.pointerId,
        btn,
        fixedIdx: which === "start" ? act.endIdx : act.startIdx,
        grabOffsetY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
      };
      btn.classList.add("is-dragging");
      $("selectionPopover")?.classList.add("is-dragging-target");
    });

    btn.addEventListener("pointermove", (e) => {
      const st = this.handleDrag;
      if (!st || st.btn !== btn || e.pointerId !== st.pointerId) return;
      e.preventDefault();
      st.lastClientX = e.clientX;
      st.lastClientY = e.clientY;
      this.#updateHandleFromClient(e.clientX, e.clientY);

      const scroll = $("readerScroll");
      if (!scroll) return;
      const sr = scroll.getBoundingClientRect();
      const speed =
        e.clientY < sr.top + 48 ? -6 : e.clientY > sr.bottom - 48 ? 6 : 0;
      if (speed !== 0) {
        if (!this.autoScrollRaf) {
          const tick = () => {
            const cur = this.handleDrag;
            if (!cur || !this.active) {
              this.autoScrollRaf = null;
              return;
            }
            const scRect = scroll.getBoundingClientRect();
            const dy =
              cur.lastClientY < scRect.top + 48
                ? -6
                : cur.lastClientY > scRect.bottom - 48
                  ? 6
                  : 0;
            if (dy === 0) {
              this.autoScrollRaf = null;
              return;
            }
            scroll.scrollTop += dy;
            this.#updateHandleFromClient(cur.lastClientX, cur.lastClientY);
            this.autoScrollRaf = requestAnimationFrame(tick);
          };
          this.autoScrollRaf = requestAnimationFrame(tick);
        }
      } else {
        this.#stopAutoScroll();
      }
    });

    const finishDrag = (e) => {
      const st = this.handleDrag;
      if (!st || st.btn !== btn || e.pointerId !== st.pointerId) return;
      this.handleDrag = null;
      this.#stopAutoScroll();
      btn.classList.remove("is-dragging");
      $("selectionPopover")?.classList.remove("is-dragging-target");
      try {
        btn.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore release error.
      }
      this._suppressClickUntil = Date.now() + 350;
      this.emitSelection();
    };

    btn.addEventListener("pointerup", finishDrag);
    btn.addEventListener("pointercancel", finishDrag);
  }

  renderActive() {
    const act = this.active;
    if (!act || !act.inner || !act.words.length) return;

    if (!act.layer || !act.layer.isConnected) {
      act.inner.querySelector(".pdf-sel-layer")?.remove();
      const layer = el("div", "pdf-sel-layer");
      const rectsEl = el("div", "pdf-sel-rects");
      const startBtn = el("button", "pdf-sel-handle is-start");
      startBtn.type = "button";
      startBtn.setAttribute("aria-label", "Ajustar início da seleção");
      startBtn.append(el("span", "pdf-sel-drop"));

      const endBtn = el("button", "pdf-sel-handle is-end");
      endBtn.type = "button";
      endBtn.setAttribute("aria-label", "Ajustar fim da seleção");
      endBtn.append(el("span", "pdf-sel-drop"));

      this.#bindHandleButton(startBtn, "start");
      this.#bindHandleButton(endBtn, "end");

      layer.append(rectsEl, startBtn, endBtn);
      act.inner.appendChild(layer);
      act.layer = layer;
      act.rectsEl = rectsEl;
      act.startBtn = startBtn;
      act.endBtn = endBtn;
    }

    const rects = mergeSelectionRects(act.words, act.startIdx, act.endIdx);
    const frag = document.createDocumentFragment();
    for (const r of rects) {
      const box = el("div", "pdf-sel-rect");
      box.style.left = `${(r.x * 100).toFixed(3)}%`;
      box.style.top = `${(r.y * 100).toFixed(3)}%`;
      box.style.width = `${(r.w * 100).toFixed(3)}%`;
      box.style.height = `${(r.h * 100).toFixed(3)}%`;
      frag.appendChild(box);
    }
    act.rectsEl.replaceChildren(frag);

    const firstWord = act.words[act.startIdx];
    const lastWord = act.words[act.endIdx];
    if (firstWord && act.startBtn) {
      act.startBtn.style.left = `${(clamp(firstWord.x, 0, 1) * 100).toFixed(3)}%`;
      act.startBtn.style.top = `${(clamp(firstWord.y + firstWord.h, 0, 1) * 100).toFixed(3)}%`;
    }
    if (lastWord && act.endBtn) {
      act.endBtn.style.left = `${(clamp(lastWord.x + lastWord.w, 0, 1) * 100).toFixed(3)}%`;
      act.endBtn.style.top = `${(clamp(lastWord.y + lastWord.h, 0, 1) * 100).toFixed(3)}%`;
    }
  }

  getScreenBounds() {
    const act = this.active;
    if (!act || !act.inner) return null;
    const ir = act.inner.getBoundingClientRect();
    if (!ir.width || !ir.height) return null;
    const rects = mergeSelectionRects(act.words, act.startIdx, act.endIdx);
    if (!rects.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rects) {
      if (r.x < minX) minX = r.x;
      if (r.y < minY) minY = r.y;
      if (r.x + r.w > maxX) maxX = r.x + r.w;
      if (r.y + r.h > maxY) maxY = r.y + r.h;
    }
    const left = ir.left + minX * ir.width;
    const right = ir.left + maxX * ir.width;
    const top = ir.top + minY * ir.height;
    const bottom = ir.top + maxY * ir.height;
    return {
      left,
      right,
      top,
      bottom,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top),
    };
  }

  emitSelection() {
    const act = this.active;
    if (!act || !act.words.length) return;
    const rects = mergeSelectionRects(act.words, act.startIdx, act.endIdx);
    const rawText = joinSelectedText(act.words, act.startIdx, act.endIdx);
    const fullText = S.annotPrefs.cleanPdfCopy ? cleanPdfText(rawText) : rawText.trim();
    const quote = fullText.replace(/\s+/g, " ").trim().slice(0, 600);
    const bounds = this.getScreenBounds();
    if (!rects.length || !quote || !bounds) return;

    this.onSelectionChange?.({
      isReflow: false,
      isTouchCustom: true,
      page: act.pageNo,
      rects,
      wrap: act.wrap,
      pageGroups: [{ page: act.pageNo, rects, wrap: act.wrap }],
      containerEl: act.wrap.querySelector(".textLayer"),
      quote,
      fullText,
      clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top,
      topY: bounds.top,
      bottomY: bounds.bottom,
    });
  }

  isActive() {
    return Boolean(this.active);
  }

  shouldSuppressClick() {
    return Date.now() < this._suppressClickUntil;
  }

  clear({ notify = true } = {}) {
    if (this._clearing) return;
    this._clearing = true;
    try {
      this.#cancelLongPress();
      this.#stopAutoScroll();
      this.handleDrag = null;
      if (this.active?.layer) {
        this.active.layer.remove();
      }
      this.active = null;
      $("selectionPopover")?.classList.remove("is-dragging-target");
      if (notify) {
        this.onSelectionClear?.();
      }
    } finally {
      this._clearing = false;
    }
  }
}
