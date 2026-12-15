/** Progressive accent-insensitive full-text PDF search controller (Ctrl/Cmd+F). */

import { S, isEbookPaged } from "./state.js";
import { $, debounce, el } from "./utils.js";

function foldText(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export class SearchController {
  constructor({ reader, reflowReader, onOpen }) {
    this.reader = reader;
    this.reflowReader = reflowReader;
    this.onOpen = onOpen;
    this.isOpen = false;
    this.isSearching = false;
    this.query = "";
    this.matches = []; // [{ page, count }]
    this.totalHits = 0;
    this.currentHit = -1; // 0..totalHits-1
    this.seq = 0;
    this.foldedCache = new Map();
  }

  init() {
    const input = $("searchInput");
    if (!input) return;

    const runDebounced = debounce(() => this.execute(input.value), 180);
    input.addEventListener("input", runDebounced);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) this.prev();
        else this.next();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
    });

    $("searchPrevBtn").onclick = () => this.prev();
    $("searchNextBtn").onclick = () => this.next();
    $("searchCloseBtn").onclick = () => this.close();
    this.updateCountUI();
  }

  open() {
    if (!S.doc) return;
    this.onOpen?.();
    const bar = $("readSearchBar");
    const input = $("searchInput");
    if (!bar || !input) return;
    this.isOpen = true;
    bar.hidden = false;
    $("readSearchBtn")?.classList.add("is-active");
    $("readSearchBtn")?.setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  close() {
    const bar = $("readSearchBar");
    if (bar) bar.hidden = true;
    this.isOpen = false;
    $("readSearchBtn")?.classList.remove("is-active");
    $("readSearchBtn")?.setAttribute("aria-expanded", "false");
    this.clearHighlights();
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  clearForDoc() {
    this.seq++;
    this.isSearching = false;
    this.query = "";
    this.matches = [];
    this.totalHits = 0;
    this.currentHit = -1;
    this.foldedCache.clear();
    if ($("searchInput")) $("searchInput").value = "";
    this.updateCountUI();
    this.close();
  }

  async execute(rawQuery) {
    const seq = ++this.seq;
    const folded = foldText(rawQuery).trim();
    this.query = folded;
    this.matches = [];
    this.totalHits = 0;
    this.currentHit = -1;

    if (!folded || !S.doc) {
      this.isSearching = false;
      this.clearHighlights();
      this.updateCountUI();
      return;
    }

    this.isSearching = true;
    this.updateCountUI();
    let jumped = false;
    let lastYield = performance.now();

    for (let p = 1; p <= S.doc.pageCount; p++) {
      if (seq !== this.seq) return;
      let haystack = this.foldedCache.get(p);
      if (haystack === undefined) {
        const pageText = await S.doc.getPageText(p);
        if (seq !== this.seq) return;
        haystack = foldText(pageText);
        this.foldedCache.set(p, haystack);
      }

      let idx = 0;
      let count = 0;
      while ((idx = haystack.indexOf(folded, idx)) !== -1) {
        count++;
        idx += Math.max(1, folded.length);
      }
      if (count > 0) {
        this.matches.push({ page: p, count });
        this.totalHits += count;
        if (!jumped) {
          jumped = true;
          this.currentHit = 0;
          this.#jumpToPage(p);
          this.updateCountUI();
          this.highlightAllMounted();
        }
      }

      if (p % 15 === 0 || performance.now() - lastYield > 20) {
        this.updateCountUI();
        await new Promise((r) => setTimeout(r, 0));
        if (seq !== this.seq) return;
        lastYield = performance.now();
      }
    }

    if (seq !== this.seq) return;
    this.isSearching = false;
    this.updateCountUI();
    this.highlightAllMounted();
  }

  #jumpToPage(pageNo) {
    if (S.doc?.isReflow) {
      this.reflowReader?.goToPage(pageNo);
    } else {
      this.reader.goToPage(pageNo);
    }
  }

  pageForHit(hitIndex) {
    let acc = 0;
    for (const m of this.matches) {
      if (hitIndex < acc + m.count) return m.page;
      acc += m.count;
    }
    return null;
  }

  pageHitOffset(pageNo) {
    let acc = 0;
    for (const m of this.matches) {
      if (m.page === pageNo) return acc;
      acc += m.count;
    }
    return -1;
  }

  next() {
    if (!this.totalHits) return;
    this.currentHit = (this.currentHit + 1) % this.totalHits;
    const page = this.pageForHit(this.currentHit);
    if (page) this.#jumpToPage(page);
    this.updateCountUI();
    this.highlightAllMounted();
  }

  prev() {
    if (!this.totalHits) return;
    this.currentHit = (this.currentHit - 1 + this.totalHits) % this.totalHits;
    const page = this.pageForHit(this.currentHit);
    if (page) this.#jumpToPage(page);
    this.updateCountUI();
    this.highlightAllMounted();
  }

  updateCountUI() {
    const label = $("searchMatchCount");
    if (!label) return;
    if (!this.query) {
      label.textContent = "";
    } else if (!this.totalHits) {
      label.textContent = this.isSearching ? "Buscando…" : "0 / 0";
    } else {
      label.textContent = `${this.currentHit + 1} / ${this.totalHits}${this.isSearching ? "…" : ""}`;
    }
    const disabled = this.totalHits === 0;
    if ($("searchPrevBtn")) $("searchPrevBtn").disabled = disabled;
    if ($("searchNextBtn")) $("searchNextBtn").disabled = disabled;
  }

  clearHighlights() {
    document.querySelectorAll(".textLayer span[data-orig-text]").forEach((span) => {
      span.textContent = span.dataset.origText;
      delete span.dataset.origText;
    });
    const reflowContent = $("reflowContent");
    if (reflowContent) {
      reflowContent.querySelectorAll("mark.search-hit").forEach((m) => {
        const p = m.parentNode;
        if (!p) return;
        while (m.firstChild) p.insertBefore(m.firstChild, m);
        p.removeChild(m);
      });
      reflowContent.normalize();
    }
  }

  highlightAllMounted() {
    if (S.doc?.isReflow) {
      this.highlightReflowContent();
      return;
    }
    document.querySelectorAll(".reader-page-wrap").forEach((wrap) => {
      const pageNo = Number(wrap.dataset.page);
      const tl = wrap.querySelector(".textLayer");
      if (tl) this.highlightTextLayer(pageNo, tl);
    });
  }

  highlightReflowContent() {
    const container = $("reflowContent");
    if (!container) return;
    container.querySelectorAll("mark.search-hit").forEach((m) => {
      const p = m.parentNode;
      if (!p) return;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      p.removeChild(m);
    });
    container.normalize();

    if (!this.isOpen || !this.query || !S.doc?.isReflow) return;
    const q = this.query;
    const pageNo = S.chapterIndex + 1;
    const pageOffset = this.pageHitOffset(pageNo);
    let localHit = 0;

    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue && foldText(n.nodeValue).includes(q)) {
        nodes.push(n);
      }
    }

    for (const textNode of nodes) {
      const orig = textNode.nodeValue;
      const folded = foldText(orig);
      const frag = document.createDocumentFragment();
      let cursor = 0;
      let pos = 0;
      while ((pos = folded.indexOf(q, cursor)) !== -1) {
        if (pos > cursor) {
          frag.appendChild(document.createTextNode(orig.slice(cursor, pos)));
        }
        const mark = el("mark", "search-hit", orig.slice(pos, pos + q.length));
        if (pageOffset >= 0 && pageOffset + localHit === this.currentHit) {
          mark.classList.add("is-current");
        }
        localHit++;
        frag.appendChild(mark);
        cursor = pos + q.length;
      }
      if (cursor < orig.length) {
        frag.appendChild(document.createTextNode(orig.slice(cursor)));
      }
      textNode.parentNode?.replaceChild(frag, textNode);
    }

    const activeMark = container.querySelector("mark.search-hit.is-current");
    if (activeMark) {
      if (isEbookPaged() && this.reflowReader?.viewport) {
        if (S.ebookRotation) {
          activeMark.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
        } else {
          const vp = this.reflowReader.viewport;
          const stride = Math.max(1, vp.clientWidth);
          const vpRect = vp.getBoundingClientRect();
          const mRect = activeMark.getBoundingClientRect();
          const absLeft = mRect.left - vpRect.left + vp.scrollLeft;
          const col = Math.floor(Math.max(0, absLeft) / stride);
          this.reflowReader.goToPagedColumn(col, true);
        }
      } else {
        activeMark.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }

  highlightTextLayer(pageNo, textLayer) {
    if (!textLayer) return;
    textLayer.querySelectorAll("span[data-orig-text]").forEach((span) => {
      span.textContent = span.dataset.origText;
      delete span.dataset.origText;
    });

    if (!this.isOpen || !this.query) return;
    const q = this.query;
    const pageOffset = this.pageHitOffset(pageNo);
    let localHit = 0;

    textLayer.querySelectorAll("span").forEach((span) => {
      const orig = span.textContent;
      if (!orig) return;
      const folded = foldText(orig);
      if (!folded.includes(q)) return;

      // Map folded indices cleanly when lengths match (common Latin/PT case)
      span.dataset.origText = orig;
      const frag = document.createDocumentFragment();
      let cursor = 0;
      let pos = 0;

      while ((pos = folded.indexOf(q, cursor)) !== -1) {
        if (pos > cursor) {
          frag.appendChild(document.createTextNode(orig.slice(cursor, pos)));
        }
        const mark = el("mark", "search-hit", orig.slice(pos, pos + q.length));
        if (pageOffset >= 0 && pageOffset + localHit === this.currentHit) {
          mark.classList.add("is-current");
        }
        localHit++;
        frag.appendChild(mark);
        cursor = pos + q.length;
      }
      if (cursor < orig.length) {
        frag.appendChild(document.createTextNode(orig.slice(cursor)));
      }
      span.replaceChildren(frag);
    });

    const activeMark = textLayer.querySelector("mark.search-hit.is-current");
    if (activeMark) {
      activeMark.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
}
