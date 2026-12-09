/** Format-agnostic PDF adapter wrapping PDF.js (reading/rendering) and pdf-lib (editing). */

import { sampleSmoothCurve } from "../ink-recognizer.js";
import { resolveAnnotStyle } from "../state.js";
import { computeFileFingerprint } from "../storage.js";
import { fileStem, fillTemplate, pdfFilename, toWinAnsi } from "../utils.js";
import { ensurePdfJs, ensurePdfLib } from "../vendor-loader.js";

export const LARGE_FILE_BYTES = 700 * 1024 * 1024;
const RANGE_THRESHOLD_BYTES = 8 * 1024 * 1024;
const MAX_THUMB_CACHE = 160;

async function openPdfJsDocument(file, pdfjsLib) {
  if (file.size > RANGE_THRESHOLD_BYTES && pdfjsLib.PDFDataRangeTransport) {
    class FileRangeTransport extends pdfjsLib.PDFDataRangeTransport {
      constructor(targetFile) {
        super(targetFile.size, null, false);
        this.file = targetFile;
        this._aborted = false;
      }

      requestDataRange(begin, end) {
        this.file
          .slice(begin, end)
          .arrayBuffer()
          .then((buf) => {
            if (!this._aborted) {
              this.onDataRange(begin, new Uint8Array(buf));
            }
          })
          .catch(() => {
            // Range read failure triggers fallback below if initial open fails.
          });
      }

      abort() {
        this._aborted = true;
      }
    }

    const transport = new FileRangeTransport(file);
    const task = pdfjsLib.getDocument({
      range: transport,
      length: file.size,
      rangeChunkSize: 65536,
      disableAutoFetch: true,
      disableStream: true,
    });
    try {
      const pdf = await task.promise;
      return { task, pdf };
    } catch (err) {
      if (err?.name === "PasswordException") {
        await task.destroy().catch(() => {});
        throw err;
      }
      await task.destroy().catch(() => {});
    }
  }

  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjsLib.getDocument({ data });
  const pdf = await task.promise;
  return { task, pdf };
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
  constructor({ file, contentId, task, pdf, name, title, pageCount, outline }) {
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
    this.thumbCache = new Map();
    this.ratioCache = new Map();
    this.sizeCache = new Map();
    this.textCache = new Map();
    this._pageRefs = new Map();
    this._disposed = false;
  }

  async readBytes() {
    return new Uint8Array(await this.file.arrayBuffer());
  }

  static async open(file) {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      throw new Error(`${file.name} não é um arquivo PDF.`);
    }
    const pdfjsLib = await ensurePdfJs();
    const [{ task, pdf }, contentId] = await Promise.all([
      openPdfJsDocument(file, pdfjsLib),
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
    });
  }

  static async inspectForJoin(file) {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      throw new Error(`${file.name} não é um arquivo PDF.`);
    }
    const pdfjsLib = await ensurePdfJs();
    const { task, pdf } = await openPdfJsDocument(file, pdfjsLib);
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
    const base = page.getViewport({ scale: 1 });
    this.ratioCache.set(pageNo, base.height / base.width);
    this.sizeCache.set(pageNo, { width: base.width, height: base.height });
    const viewport = scale === 1 ? base : page.getViewport({ scale });
    return { page, viewport };
  }

  async renderPageToCanvas(pageNo, canvas, targetCssWidth, dpr = 1, activeTaskRef = null) {
    const page = await this.pdf.getPage(pageNo);
    this._pageRefs.set(pageNo, page);
    const base = page.getViewport({ scale: 1 });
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
    const viewport = page.getViewport({ scale: renderScale });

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

  async renderThumbnail(pageNo, maxWidth = 220) {
    const cacheKey = `${pageNo}@${maxWidth}`;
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
    const url = canvas.toDataURL("image/jpeg", 0.78);
    canvas.width = 0;
    canvas.height = 0;
    if (this.thumbCache.size >= MAX_THUMB_CACHE) {
      const oldestKey = this.thumbCache.keys().next().value;
      if (oldestKey !== undefined) this.thumbCache.delete(oldestKey);
    }
    this.thumbCache.set(cacheKey, url);
    return url;
  }

  async getPageText(pageNo) {
    if (this.textCache.has(pageNo)) {
      return this.textCache.get(pageNo);
    }
    try {
      const page = await this.pdf.getPage(pageNo);
      const tc = await page.getTextContent();
      const text = (tc.items || []).map((it) => it.str || "").join(" ");
      this.textCache.set(pageNo, text);
      return text;
    } catch {
      this.textCache.set(pageNo, "");
      return "";
    }
  }

  async renderTextLayer(pageNo, container, targetCssWidth) {
    if (!container) return;
    try {
      const page = await this.pdf.getPage(pageNo);
      const base = page.getViewport({ scale: 1 });
      const cssScale = targetCssWidth / base.width;
      const viewport = page.getViewport({ scale: cssScale });
      const textContent = await page.getTextContent();
      const staging = document.createElement("div");
      staging.style.setProperty("--scale-factor", String(cssScale));
      const renderTask = globalThis.pdfjsLib.renderTextLayer({
        textContentSource: textContent,
        container: staging,
        viewport,
        textDivs: [],
      });
      await (renderTask?.promise || renderTask);
      container.style.setProperty("--scale-factor", String(cssScale));
      container.replaceChildren(...staging.childNodes);
    } catch {
      // Scanned PDFs or unsupported text encodings fail silently without blocking canvas.
    }
  }

  async exportWithAnnotations(annotations, filename, onProgress) {
    const { PDFDocument, StandardFonts, rgb } = await ensurePdfLib();
    const doc = await PDFDocument.load(await this.readBytes());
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

      for (const item of pageAnnots) {
        const style = resolveAnnotStyle(item);
        const color = rgb(...style.pdfRgb);

        if (item.type === "highlight") {
          for (const rect of item.rects || []) {
            pdfPage.drawRectangle({
              x: rect.x * W,
              y: H - (rect.y + rect.h) * H,
              width: Math.max(1, rect.w * W),
              height: Math.max(1, rect.h * H),
              color,
              opacity: style.alpha,
            });
          }
          if (item.comment || item.quote) {
            noteSeq++;
            const first = item.rects?.[0];
            if (item.comment && first) {
              pdfPage.drawCircle({
                x: Math.min(W - 12, (first.x + first.w) * W + 6),
                y: Math.max(12, H - first.y * H),
                size: 7,
                color,
                opacity: 0.9,
              });
            }
            notesSummary.push({
              num: noteSeq,
              page: p,
              kind: "Destaque",
              quote: item.quote || "",
              comment: item.comment || "",
            });
          }
        } else if (item.type === "ink") {
          const pts = sampleSmoothCurve(item.points || [], item.smoothed !== false);
          const thickness = Math.max(1, (item.strokeWidth || 0.004) * W);
          for (let i = 1; i < pts.length; i++) {
            pdfPage.drawLine({
              start: { x: pts[i - 1].x * W, y: H - pts[i - 1].y * H },
              end: { x: pts[i].x * W, y: H - pts[i].y * H },
              thickness,
              color,
              opacity: 0.88,
            });
          }
          if (item.comment) {
            noteSeq++;
            notesSummary.push({
              num: noteSeq,
              page: p,
              kind: "Traço",
              quote: "",
              comment: item.comment,
            });
          }
        } else if (item.type === "shape") {
          const borderWidth = Math.max(1.2, (item.strokeWidth || 0.004) * W);
          if (item.shape === "rect") {
            pdfPage.drawRectangle({
              x: item.x * W,
              y: H - (item.y + item.h) * H,
              width: Math.max(2, item.w * W),
              height: Math.max(2, item.h * H),
              borderColor: color,
              borderWidth,
              opacity: 0,
              borderOpacity: 0.9,
            });
          } else if (item.shape === "ellipse") {
            pdfPage.drawEllipse({
              x: (item.x + item.w / 2) * W,
              y: H - (item.y + item.h / 2) * H,
              xScale: Math.max(2, (item.w / 2) * W),
              yScale: Math.max(2, (item.h / 2) * H),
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
                start: { x: a.x * W, y: H - a.y * H },
                end: { x: b.x * W, y: H - b.y * H },
                thickness: borderWidth,
                color,
                opacity: 0.9,
              });
            }
          } else if (item.shape === "line" || item.shape === "arrow") {
            const sx = item.x1 * W;
            const sy = H - item.y1 * H;
            const ex = item.x2 * W;
            const ey = H - item.y2 * H;
            pdfPage.drawLine({
              start: { x: sx, y: sy },
              end: { x: ex, y: ey },
              thickness: borderWidth,
              color,
              opacity: 0.9,
            });
            if (item.shape === "arrow") {
              const angle = Math.atan2(ey - sy, ex - sx);
              const headLen = Math.max(10, W * 0.02);
              for (const offset of [2.6, -2.6]) {
                pdfPage.drawLine({
                  start: { x: ex, y: ey },
                  end: {
                    x: ex + Math.cos(angle + offset) * headLen,
                    y: ey + Math.sin(angle + offset) * headLen,
                  },
                  thickness: borderWidth,
                  color,
                  opacity: 0.9,
                });
              }
            }
          }
          if (item.comment) {
            noteSeq++;
            notesSummary.push({
              num: noteSeq,
              page: p,
              kind: "Forma",
              quote: "",
              comment: item.comment,
            });
          }
        } else if (item.type === "glyph") {
          const size = Math.max(12, Math.min(72, (item.h || 0.04) * H * 0.9));
          pdfPage.drawText(toWinAnsi(item.text || ""), {
            x: item.x * W,
            y: H - (item.y + (item.h || 0.03) * 0.85) * H,
            size,
            font: bold,
            color,
          });
          if (item.comment) {
            noteSeq++;
            notesSummary.push({
              num: noteSeq,
              page: p,
              kind: `Texto (${item.text})`,
              quote: "",
              comment: item.comment,
            });
          }
        } else if (item.type === "note") {
          noteSeq++;
          const cx = clampCoord(item.x * W, 14, W - 14);
          const cy = clampCoord(H - item.y * H, 14, H - 14);
          pdfPage.drawCircle({ x: cx, y: cy, size: 9, color, opacity: 0.92 });
          const label = String(noteSeq);
          pdfPage.drawText(label, {
            x: cx - (label.length > 1 ? 4.5 : 2.5),
            y: cy - 3,
            size: 8,
            font: bold,
            color: rgb(1, 1, 1),
          });
          notesSummary.push({
            num: noteSeq,
            page: p,
            kind: "Comentário",
            quote: "",
            comment: item.comment || "(Sem texto)",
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

  async extractPages(pages, filename, onProgress) {
    const { PDFDocument } = await ensurePdfLib();
    const source = await PDFDocument.load(await this.readBytes());
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      source,
      pages.map((page) => page - 1)
    );
    copied.forEach((page) => out.addPage(page));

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
