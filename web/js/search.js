/** Progressive accent-insensitive full-text PDF search controller (Ctrl/Cmd+F). */

import { S, getDeviceMemoryProfile, isEbookPaged } from "./state.js";
import { $, debounce, el, toast } from "./utils.js";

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
    this.scannedPage = 0;
    this.totalPages = 0;
    this._scannedWarnedDoc = null;
    this.foldedCache = new Map();
  }

  #setBoundedFoldedCache(pageNo, text) {
    const cap = Math.max(20, getDeviceMemoryProfile().searchCachePages);
    if (this.foldedCache.has(pageNo)) {
      this.foldedCache.delete(pageNo);
    } else if (this.foldedCache.size >= cap) {
      const oldest = this.foldedCache.keys().next().value;
      if (oldest !== undefined) this.foldedCache.delete(oldest);
    }
    this.foldedCache.set(pageNo, text);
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
    $("searchCancelBtn").onclick = () => this.cancel();
    $("searchCloseBtn").onclick = () => this.close();
    this.updateCountUI();
  }

  cancel() {
    if (!this.isSearching) return;
    this.seq++;
    this.isSearching = false;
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
    if (!S.doc.isReflow && typeof S.doc.detectScannedPdf === "function" && this._scannedWarnedDoc !== S.doc) {
      const targetDoc = S.doc;
      targetDoc.detectScannedPdf().then((isScanned) => {
        if (isScanned && this.isOpen && S.doc === targetDoc && this._scannedWarnedDoc !== targetDoc) {
          this._scannedWarnedDoc = targetDoc;
          toast("Este PDF parece escaneado sem camada de texto — a busca pode não encontrar termos.", 4000);
        }
      }).catch(() => {});
    }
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

  openWithQuery(rawQuery) {
    if (!S.doc) return;
    this.open();
    const input = $("searchInput");
    if (input) {
      input.value = String(rawQuery || "");
      input.focus();
      input.select();
    }
    this.execute(rawQuery);
  }

  async findQuickMatches(rawQuery, { maxResults = 6, signal } = {}) {
    const folded = foldText(rawQuery).trim();
    const hits = [];
    if (!folded || !S.doc) return { totalPagesScanned: 0, hits };

    let totalPagesScanned = 0;
    let lastYield = performance.now();
    for (let p = 1; p <= S.doc.pageCount; p++) {
      if (signal?.aborted) break;
      totalPagesScanned = p;
      let rawPage = null;
      let haystack = this.foldedCache.get(p);
      if (haystack !== undefined) {
        this.foldedCache.delete(p);
        this.foldedCache.set(p, haystack);
      } else {
        rawPage = await S.doc.getPageText(p);
        if (signal?.aborted) break;
        haystack = foldText(rawPage);
        this.#setBoundedFoldedCache(p, haystack);
      }

      const firstIdx = haystack.indexOf(folded);
      if (firstIdx !== -1) {
        let count = 0;
        let idx = firstIdx;
        while (idx !== -1) {
          count++;
          idx = haystack.indexOf(folded, idx + Math.max(1, folded.length));
        }
        if (rawPage === null) {
          rawPage = await S.doc.getPageText(p);
          if (signal?.aborted) break;
        }
        const sourceText = String(rawPage || "").replace(/\s+/g, " ").trim();
        const foldedSource = foldText(sourceText);
        const sIdx = foldedSource.indexOf(folded);
        let snippet = "";
        if (sIdx !== -1) {
          const start = Math.max(0, sIdx - 32);
          const end = Math.min(sourceText.length, sIdx + folded.length + 54);
          snippet = `${start > 0 ? "…" : ""}${sourceText.slice(start, end).trim()}${end < sourceText.length ? "…" : ""}`;
        }
        hits.push({ page: p, count, snippet });
        if (hits.length >= maxResults) break;
      }

      if (p % 12 === 0 || performance.now() - lastYield > 16) {
        await new Promise((r) => setTimeout(r, 0));
        lastYield = performance.now();
      }
    }
    return { totalPagesScanned, hits };
  }

  clearForDoc() {
    this.seq++;
    this.isSearching = false;
    this.query = "";
    this.matches = [];
    this.totalHits = 0;
    this.currentHit = -1;
    this.scannedPage = 0;
    this.totalPages = 0;
    this._scannedWarnedDoc = null;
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
    this.scannedPage = 0;
    this.totalPages = S.doc?.pageCount || 0;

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
      this.scannedPage = p;
      let haystack = this.foldedCache.get(p);
      if (haystack !== undefined) {
        this.foldedCache.delete(p);
        this.foldedCache.set(p, haystack);
      } else {
        const pageText = await S.doc.getPageText(p);
        if (seq !== this.seq) return;
        haystack = foldText(pageText);
        this.#setBoundedFoldedCache(p, haystack);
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
          await this.#jumpToPage(p);
          if (seq !== this.seq) return;
          this.updateCountUI();
          this.highlightAllMounted();
        }
      }

      if (p % 12 === 0 || performance.now() - lastYield > 18) {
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

  async #jumpToPage(pageNo) {
    if (S.doc?.isReflow) {
      await this.reflowReader?.goToPage(pageNo, { recordJump: true });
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

  async next() {
    if (!this.totalHits) return;
    const seq = (this._jumpSeq = (this._jumpSeq || 0) + 1);
    this.currentHit = (this.currentHit + 1) % this.totalHits;
    const page = this.pageForHit(this.currentHit);
    this.updateCountUI();
    if (page) await this.#jumpToPage(page);
    if (seq !== this._jumpSeq) return;
    this.highlightAllMounted();
  }

  async prev() {
    if (!this.totalHits) return;
    const seq = (this._jumpSeq = (this._jumpSeq || 0) + 1);
    this.currentHit = (this.currentHit - 1 + this.totalHits) % this.totalHits;
    const page = this.pageForHit(this.currentHit);
    this.updateCountUI();
    if (page) await this.#jumpToPage(page);
    if (seq !== this._jumpSeq) return;
    this.highlightAllMounted();
  }

  updateCountUI() {
    const label = $("searchMatchCount");
    const cancelBtn = $("searchCancelBtn");
    if (cancelBtn) cancelBtn.hidden = !this.isSearching;
    if (!label) return;
    if (!this.query) {
      label.textContent = "";
    } else if (!this.totalHits) {
      label.textContent = this.isSearching
        ? this.totalPages > 40 && this.scannedPage > 0
          ? `Buscando ${this.scannedPage}/${this.totalPages}…`
          : "Buscando…"
        : "0 / 0";
    } else {
      const progress =
        this.isSearching && this.totalPages > 40 && this.scannedPage > 0
          ? ` (${this.scannedPage}/${this.totalPages}…)`
          : this.isSearching
            ? "…"
            : "";
      label.textContent = `${this.currentHit + 1} / ${this.totalHits}${progress}`;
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
      this.reflowReader?.revealElementIfFolded?.(activeMark);
      if (isEbookPaged() && this.reflowReader?.viewport) {
        if (S.ebookRotation) {
          activeMark.scrollIntoView({ behavior: "instant", block: "nearest", inline: "start" });
          const stride = Math.max(1, this.reflowReader.viewport.clientWidth);
          const col = Math.round(this.reflowReader.viewport.scrollLeft / stride);
          this.reflowReader.goToPagedColumn(col, true);
        } else {
          const vp = this.reflowReader.viewport;
          const stride = Math.max(1, vp.clientWidth);
          const vpRect = vp.getBoundingClientRect();
          const mRect = activeMark.getBoundingClientRect();
          const absLeft = mRect.left - vpRect.left + vp.scrollLeft;
          const col = Math.floor(Math.max(0, absLeft + 2) / stride);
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
