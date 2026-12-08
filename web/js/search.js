/** Progressive accent-insensitive full-text PDF search controller (Ctrl/Cmd+F). */

import { S } from "./state.js";
import { $, debounce, el } from "./utils.js";

function foldText(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export class SearchController {
  constructor({ reader }) {
    this.reader = reader;
    this.isOpen = false;
    this.query = "";
    this.matches = []; // [{ page, count }]
    this.totalHits = 0;
    this.currentHit = -1; // 0..totalHits-1
    this.seq = 0;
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
    const bar = $("readSearchBar");
    const input = $("searchInput");
    if (!bar || !input) return;
    this.isOpen = true;
    bar.hidden = false;
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  close() {
    const bar = $("readSearchBar");
    if (bar) bar.hidden = true;
    this.isOpen = false;
    this.clearHighlights();
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  clearForDoc() {
    this.seq++;
    this.query = "";
    this.matches = [];
    this.totalHits = 0;
    this.currentHit = -1;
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
      this.clearHighlights();
      this.updateCountUI();
      return;
    }

    for (let p = 1; p <= S.doc.pageCount; p++) {
      if (seq !== this.seq) return;
      const pageText = await S.doc.getPageText(p);
      if (seq !== this.seq) return;

      const haystack = foldText(pageText);
      let idx = 0;
      let count = 0;
      while ((idx = haystack.indexOf(folded, idx)) !== -1) {
        count++;
        idx += Math.max(1, folded.length);
      }
      if (count > 0) {
        this.matches.push({ page: p, count });
        this.totalHits += count;
      }
    }

    if (this.totalHits > 0) {
      this.currentHit = 0;
      const firstPage = this.pageForHit(0);
      if (firstPage) this.reader.goToPage(firstPage);
    }
    this.updateCountUI();
    this.highlightAllMounted();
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
    if (page) this.reader.goToPage(page);
    this.updateCountUI();
    this.highlightAllMounted();
  }

  prev() {
    if (!this.totalHits) return;
    this.currentHit = (this.currentHit - 1 + this.totalHits) % this.totalHits;
    const page = this.pageForHit(this.currentHit);
    if (page) this.reader.goToPage(page);
    this.updateCountUI();
    this.highlightAllMounted();
  }

  updateCountUI() {
    const label = $("searchMatchCount");
    if (!label) return;
    if (!this.query) {
      label.textContent = "";
    } else if (!this.totalHits) {
      label.textContent = "0 / 0";
    } else {
      label.textContent = `${this.currentHit + 1} / ${this.totalHits}`;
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
  }

  highlightAllMounted() {
    document.querySelectorAll(".reader-page-wrap").forEach((wrap) => {
      const pageNo = Number(wrap.dataset.page);
      const tl = wrap.querySelector(".textLayer");
      if (tl) this.highlightTextLayer(pageNo, tl);
    });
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
