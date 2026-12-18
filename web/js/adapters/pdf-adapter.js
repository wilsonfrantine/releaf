/** Format-agnostic PDF adapter wrapping PDF.js (reading/rendering) and pdf-lib (editing). */

import { sampleSmoothCurve } from "../ink-recognizer.js";
import { extractPdfLines, extractStructuredPdfBlocks, renderStructuredBlocks } from "../pdf-text-layout.js";
import { extractPagesHeavy, splitSegmentsHeavy } from "../pdfium-editor.js";
import { getDeviceMemoryProfile, resolveAnnotStyle } from "../state.js";
import { computeFileFingerprint } from "../storage.js";
import { fileStem, fillTemplate, pdfFilename, toWinAnsi } from "../utils.js";
import { ensurePdfJs, ensurePdfLib } from "../vendor-loader.js";

export const LARGE_FILE_BYTES = 700 * 1024 * 1024;
export const PDF_LIB_EDIT_MAX_BYTES = 250 * 1024 * 1024;
const RANGE_THRESHOLD_BYTES = 8 * 1024 * 1024;
const ARRAY_BUFFER_FALLBACK_MAX_BYTES = 32 * 1024 * 1024;
const MAX_THUMB_CACHE = 160;

export class PdfPasswordCancelledError extends Error {
  constructor(message = "Abertura do PDF protegida por senha cancelada.") {
    super(message);
    this.name = "PdfPasswordCancelledError";
  }
}

function attachPasswordHandler(task, fileName, pdfjsLib, onPassword, state) {
  if (typeof onPassword !== "function" || !task) return;
  const incorrectCode = pdfjsLib?.PasswordResponses?.INCORRECT_PASSWORD ?? 2;
  task.onPassword = (updatePassword, reason) => {
    state.passwordRequired = true;
    const incorrect = reason === incorrectCode;
    Promise.resolve()
      .then(() => onPassword({ fileName, incorrect }))
      .then((password) => {
        if (password == null) {
          state.cancelled = true;
          task.destroy().catch(() => {});
          return;
        }
        updatePassword(String(password));
      })
      .catch(() => {
        state.cancelled = true;
        task.destroy().catch(() => {});
      });
  };
}

export async function openPdfJsDocument(file, pdfjsLib, { onPassword = null } = {}) {
  const profile = getDeviceMemoryProfile();
  if (file.size > RANGE_THRESHOLD_BYTES && pdfjsLib.PDFDataRangeTransport) {
    class FileRangeTransport extends pdfjsLib.PDFDataRangeTransport {
      constructor(targetFile) {
        super(targetFile.size, null, false);
        this.file = targetFile;
        this._aborted = false;
        this._onReadError = null;
      }

      requestDataRange(begin, end) {
        if (this._aborted) return;
        this.file
          .slice(begin, end)
          .arrayBuffer()
          .then((buf) => {
            if (!this._aborted) {
              this.onDataRange(begin, new Uint8Array(buf));
            }
          })
          .catch((err) => {
            if (!this._aborted) {
              this._aborted = true;
              this._onReadError?.(err);
            }
          });
      }

      abort() {
        this._aborted = true;
      }
    }

    const transport = new FileRangeTransport(file);
    const ioErrorPromise = new Promise((_, reject) => {
      transport._onReadError = (err) => {
        reject(new Error(`Falha ao ler trecho do arquivo (${err?.message || "arquivo inacessível"}).`));
      };
    });
    const task = pdfjsLib.getDocument({
      range: transport,
      length: file.size,
      rangeChunkSize: profile.sparseChunkSize,
      disableAutoFetch: true,
      disableStream: true,
    });
    const pwdState = { passwordRequired: false, cancelled: false };
    attachPasswordHandler(task, file.name, pdfjsLib, onPassword, pwdState);
    try {
      const pdf = await Promise.race([task.promise, ioErrorPromise]);
      return { task, pdf, passwordRequired: pwdState.passwordRequired };
    } catch (err) {
      transport.abort();
      await task.destroy().catch(() => {});
      if (pwdState.cancelled) {
        throw new PdfPasswordCancelledError();
      }
      if (err?.name === "PasswordException" || file.size > ARRAY_BUFFER_FALLBACK_MAX_BYTES) {
        throw err;
      }
    }
  }

  if (file.size > ARRAY_BUFFER_FALLBACK_MAX_BYTES && !pdfjsLib.PDFDataRangeTransport) {
    throw new Error("Leitura por trechos indisponível para arquivo grande.");
  }

  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjsLib.getDocument({ data });
  const pwdState = { passwordRequired: false, cancelled: false };
  attachPasswordHandler(task, file.name, pdfjsLib, onPassword, pwdState);
  try {
    const pdf = await task.promise;
    return { task, pdf, passwordRequired: pwdState.passwordRequired };
  } catch (err) {
    await task.destroy().catch(() => {});
    if (pwdState.cancelled) {
      throw new PdfPasswordCancelledError();
    }
    throw err;
  }
}

function addOutlines(doc, entries) {
  if (!entries.length) return;
  const { PDFName, PDFString } = globalThis.PDFLib;
  const ctx = doc.context;
  const root = ctx.obj({ Type: "Outlines" });
  const rootRef = ctx.register(root);
  const nodes = [];

  for (const entry of entries) {
    const page = Math.max(1, Math.min(entry.page, doc.getPageCount()));
    const dict = ctx.obj({
      Title: PDFString.of(entry.title || "Sem título"),
      Parent: rootRef,
      Dest: ctx.obj([doc.getPage(page - 1).ref, PDFName.of("Fit")]),
    });
    nodes.push({ entry, dict, ref: ctx.register(dict) });
  }

  root.set(PDFName.of("First"), nodes[0].ref);
  root.set(PDFName.of("Last"), nodes[nodes.length - 1].ref);
  root.set(PDFName.of("Count"), ctx.obj(nodes.length));
  nodes.forEach((node, i) => {
    if (i) node.dict.set(PDFName.of("Prev"), nodes[i - 1].ref);
    if (i + 1 < nodes.length) node.dict.set(PDFName.of("Next"), nodes[i + 1].ref);
  });
  doc.catalog.set(PDFName.of("Outlines"), rootRef);
}

async function readOutline(pdf) {
  const outline = await pdf.getOutline().catch(() => null);
  const rows = [];
  async function walk(items, level) {
    for (const item of items || []) {
      let page = null;
      try {
        const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
        if (Array.isArray(dest) && dest[0]) {
          const idx = await pdf.getPageIndex(dest[0]);
          if (Number.isInteger(idx) && idx >= 0 && idx < pdf.numPages) {
            page = idx + 1;
          }
        }
      } catch {
        page = null;
      }
      if (page !== null) {
        rows.push({
          level,
          title: (item.title || "Sem título").trim() || "Sem título",
          page,
        });
      }
      await walk(item.items, page !== null ? level + 1 : level);
    }
  }
  await walk(outline, 1);
  return rows;
}

function formatSummaryThread(item) {
  if (Array.isArray(item.comments) && item.comments.length) {
    return item.comments
      .map((c) => {
        const ts = c.updatedAt || c.createdAt;
        if (!ts) return c.text;
        try {
          const d = new Date(ts);
          const stamp = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
          return `[${stamp}] ${c.text}`;
        } catch {
          return c.text;
        }
      })
      .join("\n");
  }
  return item.comment || "";
}

function clampCoord(val, lo, hi) {
  return Math.max(lo, Math.min(hi, val));
}

function wrapWinAnsi(text, maxChars = 84) {
  const clean = toWinAnsi(text).replace(/\r/g, "");
  const out = [];
  for (const para of clean.split("\n")) {
    if (!para.trim()) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!line) {
        line = word.slice(0, maxChars);
      } else if (line.length + 1 + word.length <= maxChars) {
        line += " " + word;
      } else {
        out.push(line);
        line = word.slice(0, maxChars);
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function appendNotesSummaryPages(doc, entries, font, bold, rgb) {
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN = 48;

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const drawHeader = () => {
    page.drawText(toWinAnsi("Anotacoes e Comentarios - Releaf"), {
      x: MARGIN,
      y,
      size: 15,
      font: bold,
      color: rgb(0.15, 0.17, 0.22),
    });
    y -= 24;
  };
  drawHeader();

  const ensureSpace = (needed) => {
    if (y - needed < MARGIN) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
      drawHeader();
    }
  };

  for (const item of entries) {
    const quoteLines = item.quote ? wrapWinAnsi(`"${item.quote}"`, 80) : [];
    const commentLines = item.comment ? wrapWinAnsi(item.comment, 82) : [];
    const needed = 22 + quoteLines.length * 13 + commentLines.length * 14 + 12;
    ensureSpace(Math.min(needed, 160));

    page.drawText(toWinAnsi(`#${item.num}  [Pag. ${item.page}]  ${item.kind}`), {
      x: MARGIN,
      y,
      size: 10.5,
      font: bold,
      color: rgb(0.32, 0.36, 0.65),
    });
    y -= 15;

    for (const qLine of quoteLines) {
      ensureSpace(16);
      page.drawText(qLine, {
        x: MARGIN + 10,
        y,
        size: 9.5,
        font,
        color: rgb(0.42, 0.44, 0.5),
      });
      y -= 13;
    }

    for (const cLine of commentLines) {
      ensureSpace(16);
      page.drawText(cLine, {
        x: MARGIN + 10,
        y,
        size: 10,
        font,
        color: rgb(0.12, 0.14, 0.18),
      });
      y -= 14;
    }
    y -= 10;
  }
}

export class PdfDocumentAdapter {
  constructor({ file, contentId, task, pdf, name, title, pageCount, outline, isPasswordProtected = false }) {
    this.kind = "pdf";
    this.isReflow = false;
    this.file = file;
    this.contentId = contentId || null;
    this.loadingTask = task;
    this.pdf = pdf;
    this.name = name;
    this.title = title || name;
    this.size = file.size;
    this.pageCount = pageCount;
    this.outline = outline;
    this.isPasswordProtected = Boolean(isPasswordProtected);
    this.thumbCache = new Map();
    this.ratioCache = new Map();
    this.sizeCache = new Map();
    this.textCache = new Map();
    this._pageRefs = new Map();
    this.formValues = new Map();
    this.extraRotation = 0;
    this.isLikelyScanned = null;
    this._disposed = false;
  }

  #effectivePageRotation(page) {
    return ((page?.rotate || 0) + (this.extraRotation || 0)) % 360;
  }

  setExtraRotation(deg) {
    const norm = ((Math.round(Number(deg) || 0) % 360) + 360) % 360;
    const valid = [0, 90, 180, 270].includes(norm) ? norm : 0;
    this.extraRotation = valid;
    this.ratioCache.clear();
    this.sizeCache.clear();
  }

  async readBytes() {
    return new Uint8Array(await this.file.arrayBuffer());
  }

  static async open(file, { onPassword = null } = {}) {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      throw new Error(`${file.name} não é um arquivo PDF.`);
    }
    const pdfjsLib = await ensurePdfJs();
    const [{ task, pdf, passwordRequired }, contentId] = await Promise.all([
      openPdfJsDocument(file, pdfjsLib, { onPassword }),
      computeFileFingerprint(file),
    ]);
    const outline = await readOutline(pdf);
    let title = file.name;
    try {
      const meta = await pdf.getMetadata();
      const candidate = (meta?.info?.Title || "").trim();
      if (candidate) title = candidate;
    } catch {
      // Keep filename as fallback title.
    }
    return new PdfDocumentAdapter({
      file,
      contentId,
      task,
      pdf,
      name: file.name,
      title,
      pageCount: pdf.numPages,
      outline,
      isPasswordProtected: passwordRequired,
    });
  }

  static async inspectForJoin(file, { onPassword = null } = {}) {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      throw new Error(`${file.name} não é um arquivo PDF.`);
    }
    const pdfjsLib = await ensurePdfJs();
    const { task, pdf } = await openPdfJsDocument(file, pdfjsLib, { onPassword });
    try {
      const pageCount = pdf.numPages;
      const outline = await readOutline(pdf);
      return {
        kind: "pdf-ref",
        file,
        name: file.name,
        size: file.size,
        pageCount,
        outline,
        dispose() {},
      };
    } finally {
      await task.destroy().catch(() => {});
    }
  }

  async getPageViewport(pageNo, scale = 1) {
    const page = await this.pdf.getPage(pageNo);
    this._pageRefs.set(pageNo, page);
    const rot = this.#effectivePageRotation(page);
    const base = page.getViewport({ scale: 1, rotation: rot });
    this.ratioCache.set(pageNo, base.height / base.width);
    this.sizeCache.set(pageNo, { width: base.width, height: base.height });
    const viewport = scale === 1 ? base : page.getViewport({ scale, rotation: rot });
    return { page, viewport };
  }

  async renderPageToCanvas(pageNo, canvas, targetCssWidth, dpr = 1, activeTaskRef = null) {
    const page = await this.pdf.getPage(pageNo);
    this._pageRefs.set(pageNo, page);
    const rot = this.#effectivePageRotation(page);
    const base = page.getViewport({ scale: 1, rotation: rot });
    const ratio = base.height / base.width;
    this.ratioCache.set(pageNo, ratio);
    this.sizeCache.set(pageNo, { width: base.width, height: base.height });

    const targetCssHeight = targetCssWidth * ratio;
    const MAX_CANVAS_PIXELS = 16_000_000;
    const MAX_CANVAS_DIM = 8192;
    const maxDprByPixels = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, targetCssWidth * targetCssHeight));
    const maxDprByDim = MAX_CANVAS_DIM / Math.max(1, targetCssWidth, targetCssHeight);
    const safeDpr = Math.max(0.5, Math.min(dpr, maxDprByPixels, maxDprByDim));

    const cssScale = targetCssWidth / base.width;
    const renderScale = cssScale * safeDpr;
    const viewport = page.getViewport({ scale: renderScale, rotation: rot });

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    canvas.style.width = "100%";
    canvas.style.height = "100%";

    const ctx = canvas.getContext("2d", { alpha: false });
    const task = page.render({ canvasContext: ctx, viewport });
    if (activeTaskRef) activeTaskRef.task = task;

    try {
      await task.promise;
      return true;
    } catch (err) {
      if (err?.name === "RenderingCancelledException") {
        return false;
      }
      throw err;
    }
  }

  cleanupPage(pageNo) {
    const page = this._pageRefs.get(pageNo);
    if (page) {
      try {
        page.cleanup?.();
      } catch {
        // Ignore cleanup errors.
      }
      this._pageRefs.delete(pageNo);
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const page of this._pageRefs.values()) {
      try {
        page?.cleanup?.();
      } catch {
        // Ignore cleanup errors.
      }
    }
    this._pageRefs.clear();
    this.thumbCache.clear();
    this.ratioCache.clear();
    this.sizeCache.clear();
    this.textCache.clear();
    try {
      this.loadingTask?.destroy?.().catch(() => {});
    } catch {
      // Ignore destroy errors.
    }
    try {
      this.pdf?.destroy?.().catch(() => {});
    } catch {
      // Ignore destroy errors.
    }
    this.pdf = null;
    this.loadingTask = null;
  }

  async renderThumbnail(pageNo, maxWidth = 220, quality = 0.78) {
    const cacheKey = quality === 0.78 ? `${pageNo}@${maxWidth}` : `${pageNo}@${maxWidth}@${quality}`;
    if (this.thumbCache.has(cacheKey)) {
      const hit = this.thumbCache.get(cacheKey);
      this.thumbCache.delete(cacheKey);
      this.thumbCache.set(cacheKey, hit);
      return hit;
    }
    const page = await this.pdf.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    this.ratioCache.set(pageNo, base.height / base.width);
    this.sizeCache.set(pageNo, { width: base.width, height: base.height });
    const viewport = page.getViewport({ scale: maxWidth / base.width });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext("2d", { alpha: false });
    await page.render({ canvasContext: ctx, viewport }).promise;
    const url = canvas.toDataURL("image/jpeg", quality);
    canvas.width = 0;
    canvas.height = 0;
    if (!this._pageRefs.has(pageNo)) {
      try {
        page.cleanup?.();
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (this.thumbCache.size >= MAX_THUMB_CACHE) {
      const oldestKey = this.thumbCache.keys().next().value;
      if (oldestKey !== undefined) this.thumbCache.delete(oldestKey);
    }
    this.thumbCache.set(cacheKey, url);
    return url;
  }

  #setBoundedTextCache(pageNo, text) {
    const cap = Math.max(20, getDeviceMemoryProfile().searchCachePages);
    if (this.textCache.has(pageNo)) {
      this.textCache.delete(pageNo);
    } else if (this.textCache.size >= cap) {
      const oldest = this.textCache.keys().next().value;
      if (oldest !== undefined) this.textCache.delete(oldest);
    }
    this.textCache.set(pageNo, text);
  }

  async getPageText(pageNo) {
    if (this.textCache.has(pageNo)) {
      const hit = this.textCache.get(pageNo);
      this.textCache.delete(pageNo);
      this.textCache.set(pageNo, hit);
      return hit;
    }
    let page = null;
    try {
      page = await this.pdf.getPage(pageNo);
      const tc = await page.getTextContent();
      const text = (tc.items || []).map((it) => it.str || "").join(" ");
      this.#setBoundedTextCache(pageNo, text);
      return text;
    } catch {
      this.#setBoundedTextCache(pageNo, "");
      return "";
    } finally {
      if (page && !this._pageRefs.has(pageNo)) {
        try {
          page.cleanup?.();
        } catch {
          // Ignore cleanup errors.
        }
      }
    }
  }

  async getPageStructuredBlocks(pageNo) {
    let page = null;
    try {
      page = await this.pdf.getPage(pageNo);
      const tc = await page.getTextContent();
      const vp = page.getViewport({ scale: 1 });
      return extractStructuredPdfBlocks(tc.items || [], {
        styles: tc.styles || {},
        pageHeight: vp?.height || 0,
        stripPageNumbers: true,
      });
    } catch {
      return [];
    } finally {
      if (page && !this._pageRefs.has(pageNo)) {
        try {
          page.cleanup?.();
        } catch {
          // Ignore cleanup errors.
        }
      }
    }
  }

  async getPageStructuredText(pageNo, { format = "md", clean = true } = {}) {
    let page = null;
    try {
      page = await this.pdf.getPage(pageNo);
      const tc = await page.getTextContent();
      if (!clean) {
        return extractPdfLines(tc.items || [], tc.styles || {})
          .map((l) => l.text)
          .join("\n");
      }
      const vp = page.getViewport({ scale: 1 });
      const blocks = extractStructuredPdfBlocks(tc.items || [], {
        styles: tc.styles || {},
        pageHeight: vp?.height || 0,
        stripPageNumbers: true,
      });
      return renderStructuredBlocks(blocks, { format });
    } catch {
      return "";
    } finally {
      if (page && !this._pageRefs.has(pageNo)) {
        try {
          page.cleanup?.();
        } catch {
          // Ignore cleanup errors.
        }
      }
    }
  }

  async detectScannedPdf() {
    if (this.isLikelyScanned !== null) return this.isLikelyScanned;
    if (!this.pdf || this.pageCount <= 0) {
      this.isLikelyScanned = false;
      return false;
    }
    const samplePages = [...new Set([
      1,
      Math.min(2, this.pageCount),
      Math.max(1, Math.ceil(this.pageCount / 2)),
    ])];
    let totalChars = 0;
    for (const p of samplePages) {
      const txt = await this.getPageText(p);
      totalChars += txt.replace(/\s+/g, "").length;
      if (totalChars >= 20) {
        this.isLikelyScanned = false;
        return false;
      }
    }
    this.isLikelyScanned = totalChars < 20;
    return this.isLikelyScanned;
  }

  async renderTextLayer(pageNo, container, targetCssWidth) {
    if (!container) return;
    try {
      const page = await this.pdf.getPage(pageNo);
      const rotAngle = this.#effectivePageRotation(page);
      const base = page.getViewport({ scale: 1, rotation: rotAngle });
      const cssScale = targetCssWidth / base.width;
      const viewport = page.getViewport({ scale: cssScale, rotation: rotAngle });
      const textContent = await page.getTextContent();
      const staging = document.createElement("div");
      staging.style.setProperty("--scale-factor", String(cssScale));
      staging.style.setProperty("--total-scale-factor", String(cssScale));
      const pdfjs = globalThis.pdfjsLib;
      if (pdfjs?.TextLayer) {
        const textLayer = new pdfjs.TextLayer({
          textContentSource: textContent,
          container: staging,
          viewport,
        });
        await textLayer.render();
      } else if (pdfjs?.renderTextLayer) {
        const renderTask = pdfjs.renderTextLayer({
          textContentSource: textContent,
          container: staging,
          viewport,
          textDivs: [],
        });
        await (renderTask?.promise || renderTask);
      }
      const startOfContent = document.createElement("div");
      startOfContent.className = "startOfContent";
      staging.prepend(startOfContent);
      if (!staging.querySelector(".endOfContent")) {
        const endOfContent = document.createElement("div");
        endOfContent.className = "endOfContent";
        staging.append(endOfContent);
      }

      container.dataset.baseWidth = String(base.width);
      const rot = staging.getAttribute("data-main-rotation");
      if (rot !== null && rot !== "0") {
        container.setAttribute("data-main-rotation", rot);
      } else {
        container.removeAttribute("data-main-rotation");
      }
      if (rot === "90" || rot === "270") {
        container.style.width = staging.style.width;
        container.style.height = staging.style.height;
        container.style.right = "auto";
        container.style.bottom = "auto";
      } else {
        container.style.width = "";
        container.style.height = "";
        container.style.right = "";
        container.style.bottom = "";
      }
      container.style.setProperty("--scale-factor", String(cssScale));
      container.style.setProperty("--total-scale-factor", String(cssScale));
      container.replaceChildren(...staging.childNodes);
      container.dataset.tlGen = String((Number(container.dataset.tlGen) || 0) + 1);
    } catch {
      // Scanned PDFs or unsupported text encodings fail silently without blocking canvas.
    }
  }

  async renderAnnotationLayer(
    pageNo,
    container,
    targetCssWidth,
    { onNavigatePage = null, onExternalLink = null, onShowNativeNote = null } = {}
  ) {
    if (!container || !this.pdf) return;
    try {
      const page = await this.pdf.getPage(pageNo);
      const annots = await page.getAnnotations({ intent: "display" });
      if (!container.isConnected) return;
      if (!annots?.length) {
        container.replaceChildren();
        return;
      }

      const rotAngle = this.#effectivePageRotation(page);
      const base = page.getViewport({ scale: 1, rotation: rotAngle });
      const vw = Math.max(1, base.width);
      const vh = Math.max(1, base.height);
      const frag = document.createDocumentFragment();

      const applyNormBox = (node, rect) => {
        const vpRect = base.convertToViewportRectangle(rect);
        const x1 = Math.min(vpRect[0], vpRect[2]);
        const y1 = Math.min(vpRect[1], vpRect[3]);
        const x2 = Math.max(vpRect[0], vpRect[2]);
        const y2 = Math.max(vpRect[1], vpRect[3]);
        const left = clampCoord(x1 / vw, 0, 1);
        const top = clampCoord(y1 / vh, 0, 1);
        const right = clampCoord(x2 / vw, 0, 1);
        const bottom = clampCoord(y2 / vh, 0, 1);
        node.style.left = `${(left * 100).toFixed(3)}%`;
        node.style.top = `${(top * 100).toFixed(3)}%`;
        node.style.width = `${(Math.max(0.008, right - left) * 100).toFixed(3)}%`;
        node.style.height = `${(Math.max(0.008, bottom - top) * 100).toFixed(3)}%`;
      };

      for (const annot of annots) {
        if (!Array.isArray(annot?.rect) || annot.rect.length < 4) continue;

        if (annot.subtype === "Link") {
          const rawUrl = annot.url || annot.unsafeUrl || "";
          if (rawUrl) {
            let safeUrl = null;
            try {
              const parsed = new URL(rawUrl);
              if (["http:", "https:", "mailto:"].includes(parsed.protocol)) {
                safeUrl = parsed.href;
              }
            } catch {
              safeUrl = null;
            }
            if (!safeUrl) continue;
            const link = document.createElement("a");
            link.className = "pdf-link-annot is-external";
            link.href = safeUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.title = `Abrir link externo: ${safeUrl}`;
            link.setAttribute("aria-label", `Abrir link externo: ${safeUrl}`);
            applyNormBox(link, annot.rect);
            link.addEventListener("click", (e) => {
              e.stopPropagation();
              onExternalLink?.(safeUrl, e);
            });
            frag.appendChild(link);
            continue;
          }

          if (annot.dest || annot.action === "GoTo") {
            const link = document.createElement("a");
            link.className = "pdf-link-annot is-internal";
            link.href = "#";
            link.title = "Ir para o destino no documento";
            link.setAttribute("aria-label", "Ir para o destino no documento");
            applyNormBox(link, annot.rect);
            link.addEventListener("click", async (e) => {
              e.preventDefault();
              e.stopPropagation();
              try {
                const dest = typeof annot.dest === "string"
                  ? await this.pdf.getDestination(annot.dest)
                  : annot.dest;
                if (Array.isArray(dest) && dest[0]) {
                  const idx = await this.pdf.getPageIndex(dest[0]);
                  if (Number.isInteger(idx) && idx >= 0 && idx < this.pageCount) {
                    onNavigatePage?.(idx + 1, pageNo);
                  }
                }
              } catch {
                // Ignore broken internal link targets.
              }
            });
            frag.appendChild(link);
            continue;
          }
        }

        if (annot.subtype === "Widget" && annot.fieldName && !annot.pushButton) {
          const fieldKey = annot.fieldName;
          const stored = this.formValues.has(fieldKey)
            ? this.formValues.get(fieldKey)
            : annot.fieldValue;

          if (annot.fieldType === "Tx") {
            const elField = document.createElement(annot.multiLine ? "textarea" : "input");
            if (!annot.multiLine) {
              elField.type = annot.password ? "password" : "text";
            }
            elField.className = "pdf-form-field is-text";
            elField.value = String(stored ?? "");
            if (annot.readOnly) elField.readOnly = true;
            if (annot.maxLen > 0) elField.maxLength = annot.maxLen;
            elField.setAttribute("aria-label", annot.alternativeText || fieldKey);
            const approxFontPx = clampCoord(
              (Math.abs(annot.rect[3] - annot.rect[1]) * (targetCssWidth / vw)) * 0.68,
              9,
              22
            );
            elField.style.fontSize = `${approxFontPx.toFixed(1)}px`;
            applyNormBox(elField, annot.rect);
            elField.addEventListener("input", () => {
              this.formValues.set(fieldKey, elField.value);
            });
            elField.addEventListener("click", (e) => e.stopPropagation());
            frag.appendChild(elField);
            continue;
          }

          if (annot.fieldType === "Btn") {
            const input = document.createElement("input");
            input.className = annot.radioButton ? "pdf-form-field is-radio" : "pdf-form-field is-check";
            input.type = annot.radioButton ? "radio" : "checkbox";
            if (annot.radioButton) {
              input.name = `pdf-radio-${fieldKey}`;
              input.checked = stored === annot.buttonValue;
            } else {
              const exp = annot.exportValue || "Yes";
              input.checked = stored === true || stored === exp || stored === "Yes";
            }
            if (annot.readOnly) input.disabled = true;
            input.setAttribute("aria-label", annot.alternativeText || fieldKey);
            applyNormBox(input, annot.rect);
            input.addEventListener("change", () => {
              if (annot.radioButton) {
                if (input.checked) this.formValues.set(fieldKey, annot.buttonValue || "Yes");
              } else {
                this.formValues.set(fieldKey, input.checked ? (annot.exportValue || "Yes") : "Off");
              }
            });
            input.addEventListener("click", (e) => e.stopPropagation());
            frag.appendChild(input);
            continue;
          }

          if (annot.fieldType === "Ch" && Array.isArray(annot.options)) {
            const sel = document.createElement("select");
            sel.className = "pdf-form-field is-select";
            if (annot.readOnly) sel.disabled = true;
            sel.setAttribute("aria-label", annot.alternativeText || fieldKey);
            for (const opt of annot.options) {
              const option = document.createElement("option");
              option.value = opt.exportValue ?? opt.displayValue ?? "";
              option.textContent = opt.displayValue ?? opt.exportValue ?? "";
              sel.appendChild(option);
            }
            if (stored !== undefined && stored !== null) {
              sel.value = Array.isArray(stored) ? String(stored[0] ?? "") : String(stored);
            }
            applyNormBox(sel, annot.rect);
            sel.addEventListener("change", () => {
              this.formValues.set(fieldKey, sel.value);
            });
            sel.addEventListener("click", (e) => e.stopPropagation());
            frag.appendChild(sel);
            continue;
          }
        }

        const noteText = (annot.contentsObj?.str || annot.contents || "").trim();
        if (noteText && annot.subtype !== "Link" && annot.subtype !== "Widget") {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "pdf-native-note";
          btn.title = "Ver anotação do PDF";
          btn.setAttribute("aria-label", "Ver anotação nativa do PDF");
          btn.textContent = "💬";
          const vpRect = base.convertToViewportRectangle(annot.rect);
          const left = clampCoord(Math.min(vpRect[0], vpRect[2]) / vw, 0, 0.96);
          const top = clampCoord(Math.min(vpRect[1], vpRect[3]) / vh, 0, 0.96);
          btn.style.left = `${(left * 100).toFixed(3)}%`;
          btn.style.top = `${(top * 100).toFixed(3)}%`;
          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            onShowNativeNote?.({
              pageNo,
              author: (annot.titleObj?.str || annot.title || "").trim(),
              text: noteText,
              anchorEl: btn,
            });
          });
          frag.appendChild(btn);
        }
      }

      container.replaceChildren(frag);
    } catch {
      // Ignore malformed annotation entries without blocking page interaction.
    }
  }

  #applyFormValuesToPdfLibDoc(doc) {
    if (!this.formValues.size) return;
    let form = null;
    try {
      form = doc.getForm();
    } catch {
      return;
    }
    for (const [name, value] of this.formValues.entries()) {
      try {
        const field = form.getField(name);
        if (!field) continue;
        if (typeof field.setText === "function") {
          field.setText(String(value ?? ""));
        } else if (typeof field.check === "function" && typeof field.uncheck === "function") {
          if (value && value !== "Off") field.check();
          else field.uncheck();
        } else if (typeof field.select === "function") {
          field.select(String(value ?? ""));
        }
      } catch {
        // Ignore individual unsupported AcroForm fields.
      }
    }
  }

  async exportWithFormValues() {
    const { PDFDocument } = await ensurePdfLib();
    const doc = await PDFDocument.load(await this.readBytes());
    this.#applyFormValuesToPdfLibDoc(doc);
    return await doc.save();
  }

  async exportWithAnnotations(annotations, filename, onProgress) {
    const { PDFDocument, StandardFonts, rgb, degrees } = await ensurePdfLib();
    const doc = await PDFDocument.load(await this.readBytes());
    this.#applyFormValuesToPdfLibDoc(doc);
    const pages = doc.getPages();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);

    const byPage = new Map();
    for (const annot of annotations || []) {
      const list = byPage.get(annot.page) || [];
      list.push(annot);
      byPage.set(annot.page, list);
    }

    let noteSeq = 0;
    const notesSummary = [];

    for (let p = 1; p <= pages.length; p++) {
      const pageAnnots = byPage.get(p) || [];
      if (!pageAnnots.length) continue;

      const pdfPage = pages[p - 1];
      const { width: W, height: H } = pdfPage.getSize();
      const rot = (((pdfPage.getRotation?.()?.angle || 0) % 360) + 360) % 360;
      const visW = rot === 90 || rot === 270 ? H : W;
      const visH = rot === 90 || rot === 270 ? W : H;

      const toPdfPoint = (nx, ny) => {
        if (rot === 90) return { x: ny * W, y: nx * H };
        if (rot === 180) return { x: (1 - nx) * W, y: ny * H };
        if (rot === 270) return { x: (1 - ny) * W, y: (1 - nx) * H };
        return { x: nx * W, y: (1 - ny) * H };
      };

      const toPdfRect = (rx, ry, rw, rh) => {
        const a = toPdfPoint(rx, ry);
        const b = toPdfPoint(rx + rw, ry + rh);
        return {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          width: Math.max(1, Math.abs(b.x - a.x)),
          height: Math.max(1, Math.abs(b.y - a.y)),
        };
      };

      for (const item of pageAnnots) {
        const style = resolveAnnotStyle(item);
        const color = rgb(...style.pdfRgb);
        const threadText = formatSummaryThread(item);

        if (item.type === "highlight") {
          for (const rect of item.rects || []) {
            const box = toPdfRect(rect.x, rect.y, rect.w, rect.h);
            pdfPage.drawRectangle({
              ...box,
              color,
              opacity: style.alpha,
            });
          }
          if (threadText || item.quote) {
            noteSeq++;
            const first = item.rects?.[0];
            if (threadText && first) {
              const pt = toPdfPoint(Math.min(0.98, first.x + first.w + 0.01), Math.max(0.02, first.y));
              pdfPage.drawCircle({
                x: clampCoord(pt.x, 12, W - 12),
                y: clampCoord(pt.y, 12, H - 12),
                size: 7,
                color,
                opacity: 0.9,
              });
            }
            notesSummary.push({
              num: noteSeq,
              page: item.sourcePage || p,
              kind: "Destaque",
              quote: item.quote || "",
              comment: threadText,
            });
          }
        } else if (item.type === "ink") {
          const pts = sampleSmoothCurve(item.points || [], item.smoothed !== false);
          const thickness = Math.max(1, (item.strokeWidth || 0.004) * visW);
          for (let i = 1; i < pts.length; i++) {
            pdfPage.drawLine({
              start: toPdfPoint(pts[i - 1].x, pts[i - 1].y),
              end: toPdfPoint(pts[i].x, pts[i].y),
              thickness,
              color,
              opacity: 0.88,
            });
          }
          if (threadText) {
            noteSeq++;
            notesSummary.push({
              num: noteSeq,
              page: item.sourcePage || p,
              kind: "Traço",
              quote: "",
              comment: threadText,
            });
          }
        } else if (item.type === "shape") {
          const borderWidth = Math.max(1.2, (item.strokeWidth || 0.004) * visW);
          if (item.shape === "rect") {
            const box = toPdfRect(item.x, item.y, item.w, item.h);
            pdfPage.drawRectangle({
              x: box.x,
              y: box.y,
              width: Math.max(2, box.width),
              height: Math.max(2, box.height),
              borderColor: color,
              borderWidth,
              opacity: 0,
              borderOpacity: 0.9,
            });
          } else if (item.shape === "ellipse") {
            const center = toPdfPoint(item.x + item.w / 2, item.y + item.h / 2);
            const swapAxes = rot === 90 || rot === 270;
            pdfPage.drawEllipse({
              x: center.x,
              y: center.y,
              xScale: Math.max(2, ((swapAxes ? item.h : item.w) / 2) * W),
              yScale: Math.max(2, ((swapAxes ? item.w : item.h) / 2) * H),
              borderColor: color,
              borderWidth,
              opacity: 0,
              borderOpacity: 0.9,
            });
          } else if (item.shape === "triangle" && item.points?.length === 3) {
            const pts = item.points;
            for (let k = 0; k < 3; k++) {
              const a = pts[k];
              const b = pts[(k + 1) % 3];
              pdfPage.drawLine({
                start: toPdfPoint(a.x, a.y),
                end: toPdfPoint(b.x, b.y),
                thickness: borderWidth,
                color,
                opacity: 0.9,
              });
            }
          } else if (item.shape === "line" || item.shape === "arrow") {
            const pStart = toPdfPoint(item.x1, item.y1);
            const pEnd = toPdfPoint(item.x2, item.y2);
            pdfPage.drawLine({
              start: pStart,
              end: pEnd,
              thickness: borderWidth,
              color,
              opacity: 0.9,
            });
            if (item.shape === "arrow") {
              const vsx = item.x1 * visW;
              const vsy = item.y1 * visH;
              const vex = item.x2 * visW;
              const vey = item.y2 * visH;
              const angle = Math.atan2(vey - vsy, vex - vsx);
              const headLen = Math.max(10, visW * 0.02);
              for (const offset of [2.62, -2.62]) {
                const hx = (vex + Math.cos(angle + offset) * headLen) / visW;
                const hy = (vey + Math.sin(angle + offset) * headLen) / visH;
                pdfPage.drawLine({
                  start: pEnd,
                  end: toPdfPoint(hx, hy),
                  thickness: borderWidth,
                  color,
                  opacity: 0.9,
                });
              }
            }
          }
          if (threadText) {
            noteSeq++;
            notesSummary.push({
              num: noteSeq,
              page: item.sourcePage || p,
              kind: "Forma",
              quote: "",
              comment: threadText,
            });
          }
        } else if (item.type === "glyph") {
          const size = Math.max(12, Math.min(72, (item.h || 0.04) * visH * 0.9));
          const pt = toPdfPoint(item.x, item.y + (item.h || 0.03) * 0.85);
          pdfPage.drawText(toWinAnsi(item.text || ""), {
            x: pt.x,
            y: pt.y,
            size,
            font: bold,
            color,
            ...(rot ? { rotate: degrees(rot) } : {}),
          });
          if (threadText) {
            noteSeq++;
            notesSummary.push({
              num: noteSeq,
              page: item.sourcePage || p,
              kind: `Texto (${item.text})`,
              quote: "",
              comment: threadText,
            });
          }
        } else if (item.type === "note") {
          noteSeq++;
          const pt = toPdfPoint(item.x, item.y);
          const cx = clampCoord(pt.x, 14, W - 14);
          const cy = clampCoord(pt.y, 14, H - 14);
          pdfPage.drawCircle({ x: cx, y: cy, size: 9, color, opacity: 0.92 });
          const label = String(noteSeq);
          const off = label.length > 1 ? 4.5 : 2.5;
          const labelPos =
            rot === 90
              ? { x: cx + 3, y: cy - off }
              : rot === 180
              ? { x: cx + off, y: cy + 3 }
              : rot === 270
              ? { x: cx - 3, y: cy + off }
              : { x: cx - off, y: cy - 3 };
          pdfPage.drawText(label, {
            x: labelPos.x,
            y: labelPos.y,
            size: 8,
            font: bold,
            color: rgb(1, 1, 1),
            ...(rot ? { rotate: degrees(rot) } : {}),
          });
          notesSummary.push({
            num: noteSeq,
            page: item.sourcePage || p,
            kind: "Comentário",
            quote: "",
            comment: threadText || "(Sem texto)",
          });
        }
      }
      onProgress?.(p, pages.length + 1, `Gravando anotações na pág. ${p}`);
    }

    if (notesSummary.length) {
      appendNotesSummaryPages(doc, notesSummary, font, bold, rgb);
    }

    onProgress?.(pages.length + 1, pages.length + 1, "Finalizando PDF anotado");
    return {
      bytes: await doc.save(),
      name: pdfFilename(filename, `${fileStem(this.name)}_anotado`),
      pages: doc.getPageCount(),
    };
  }

  async extractPages(pages, filename, onProgress, { rotations = null } = {}) {
    const rotMap = rotations instanceof Map ? Object.fromEntries(rotations) : (rotations || {});
    if ((this.size || 0) >= getDeviceMemoryProfile().pdfLibEditMaxBytes && this.file) {
      return extractPagesHeavy(this.file, pages, {
        outline: this.outline,
        filename,
        rotations: rotMap,
        onProgress,
      });
    }
    const { PDFDocument, degrees } = await ensurePdfLib();
    const source = await PDFDocument.load(await this.readBytes());
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      source,
      pages.map((page) => page - 1)
    );
    copied.forEach((page, index) => {
      const extra = Number(rotMap[pages[index]] || 0);
      if (extra) {
        const cur = (((page.getRotation?.()?.angle || 0) % 360) + 360) % 360;
        page.setRotation(degrees((cur + extra) % 360));
      }
      out.addPage(page);
    });

    const positions = new Map(pages.map((page, index) => [page, index + 1]));
    const toc = this.outline
      .filter((entry) => positions.has(entry.page))
      .map((entry) => ({
        level: entry.level,
        title: entry.title,
        page: positions.get(entry.page),
      }));
    addOutlines(out, toc);
    onProgress?.(1, 1, "Preparando PDF extraído");
    return {
      bytes: await out.save(),
      name: pdfFilename(filename, `${fileStem(this.name)}_extraido`),
      pages: copied.length,
    };
  }

  async splitSegments(segs, template, onProgress) {
    if ((this.size || 0) >= getDeviceMemoryProfile().pdfLibEditMaxBytes && this.file) {
      return splitSegmentsHeavy(this.file, segs, template, {
        sourceName: this.name,
        outline: this.outline,
        onProgress,
      });
    }
    const { PDFDocument } = await ensurePdfLib();
    const source = await PDFDocument.load(await this.readBytes());
    const outputs = [];
    const tpl = template || "{stem} — {index} {name}";

    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const rawName = fillTemplate(tpl, seg, i + 1, segs.length, this.name);
      const name = pdfFilename(rawName, `${fileStem(this.name)} pp${seg.start}-${seg.end}`);

      const out = await PDFDocument.create();
      const indices = Array.from({ length: seg.end - seg.start + 1 }, (_, idx) => seg.start - 1 + idx);
      const copied = await out.copyPages(source, indices);
      copied.forEach((page) => out.addPage(page));

      const toc = this.outline
        .filter((entry) => entry.page >= seg.start && entry.page <= seg.end)
        .map((entry) => ({
          level: entry.level,
          title: entry.title,
          page: entry.page - seg.start + 1,
        }));
      addOutlines(out, toc);

      outputs.push({
        bytes: await out.save(),
        name,
        pages: copied.length,
      });
      onProgress?.(i + 1, segs.length, `Preparando ${name}`);
      await new Promise((r) => setTimeout(r, 0));
    }

    return outputs;
  }

  static async mergeDocuments(adapters, filename, onProgress) {
    const totalBytes = (adapters || []).reduce((acc, it) => acc + Number(it?.size || it?.file?.size || 0), 0);
    if (totalBytes > 450 * 1024 * 1024) {
      throw new Error(
        "Os PDFs somam mais de 450 MB, acima do limite seguro de junção no navegador. Divida ou extraia os trechos necessários antes de juntar."
      );
    }
    const { PDFDocument } = await ensurePdfLib();
    const out = await PDFDocument.create();
    const toc = [];
    let offset = 0;

    for (let i = 0; i < adapters.length; i++) {
      const item = adapters[i];
      const rawBytes = item.file ? new Uint8Array(await item.file.arrayBuffer()) : await item.readBytes();
      const doc = await PDFDocument.load(rawBytes);
      toc.push({ level: 1, title: fileStem(item.name), page: offset + 1 });
      for (const entry of item.outline || []) {
        toc.push({
          level: entry.level + 1,
          title: entry.title,
          page: offset + entry.page,
        });
      }
      const copied = await out.copyPages(doc, doc.getPageIndices());
      copied.forEach((page) => out.addPage(page));
      offset += copied.length;
      onProgress?.(i + 1, adapters.length, `Adicionando ${item.name}`);
      await new Promise((r) => setTimeout(r, 0));
    }

    addOutlines(out, toc);
    return {
      bytes: await out.save(),
      name: pdfFilename(filename, "arquivos-juntos"),
      pages: out.getPageCount(),
    };
  }
}
