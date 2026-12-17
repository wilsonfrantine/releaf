/** Lazy PDFium WASM worker bridge for heavy PDF editing (>= 250 MB) and optional offline precaching. */

import { downloadBytes, fileStem, fillTemplate, pdfFilename } from "./utils.js";
import { ensurePdfLib } from "./vendor-loader.js";

const WORKER_IDLE_TERMINATE_MS = 45_000;
const OUTLINE_REATTACH_MAX_BYTES = 150 * 1024 * 1024;
const STREAM_SAVE_THRESHOLD_BYTES = 100 * 1024 * 1024;

let workerInstance = null;
let idleTimer = null;
let nextTaskId = 1;
const pendingTasks = new Map();

function resetIdleTimer() {
  clearTimeout(idleTimer);
  if (pendingTasks.size > 0 || !workerInstance) return;
  idleTimer = setTimeout(() => {
    if (pendingTasks.size === 0 && workerInstance) {
      workerInstance.terminate();
      workerInstance = null;
    }
  }, WORKER_IDLE_TERMINATE_MS);
}

function getWorker() {
  if (!workerInstance) {
    workerInstance = new Worker(new URL("./pdfium-worker.js", import.meta.url), {
      type: "module",
    });
    workerInstance.onmessage = (event) => {
      const msg = event.data || {};
      const task = pendingTasks.get(msg.id);
      if (!task) return;
      if (msg.type === "progress") {
        task.onProgress?.(msg.done, msg.total, msg.label);
        return;
      }
      pendingTasks.delete(msg.id);
      resetIdleTimer();
      if (msg.type === "error") {
        task.reject(new Error(msg.message || "Falha no motor pesado de PDF."));
      } else {
        task.resolve(msg);
      }
    };
    workerInstance.onerror = (err) => {
      const failure = new Error(err?.message || "Worker PDFium interrompido.");
      for (const task of pendingTasks.values()) {
        task.reject(failure);
      }
      pendingTasks.clear();
      workerInstance?.terminate();
      workerInstance = null;
    };
  }
  clearTimeout(idleTimer);
  return workerInstance;
}

function runWorkerTask(payload, onProgress = null) {
  const worker = getWorker();
  const id = nextTaskId++;
  return new Promise((resolve, reject) => {
    pendingTasks.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, ...payload });
  });
}

async function attachOutlinesIfSmall(blob, tocEntries) {
  if (!blob || !tocEntries?.length || blob.size > OUTLINE_REATTACH_MAX_BYTES) {
    return blob;
  }
  try {
    const { PDFDocument, PDFName, PDFString } = await ensurePdfLib();
    const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
    const ctx = doc.context;
    const root = ctx.obj({ Type: "Outlines" });
    const rootRef = ctx.register(root);
    const nodes = [];
    for (const entry of tocEntries) {
      const page = Math.max(1, Math.min(entry.page, doc.getPageCount()));
      const dict = ctx.obj({
        Title: PDFString.of(entry.title || "Sem título"),
        Parent: rootRef,
        Dest: ctx.obj([doc.getPage(page - 1).ref, PDFName.of("Fit")]),
      });
      nodes.push({ dict, ref: ctx.register(dict) });
    }
    if (nodes.length) {
      root.set(PDFName.of("First"), nodes[0].ref);
      root.set(PDFName.of("Last"), nodes[nodes.length - 1].ref);
      root.set(PDFName.of("Count"), ctx.obj(nodes.length));
      nodes.forEach((node, i) => {
        if (i) node.dict.set(PDFName.of("Prev"), nodes[i - 1].ref);
        if (i + 1 < nodes.length) node.dict.set(PDFName.of("Next"), nodes[i + 1].ref);
      });
      doc.catalog.set(PDFName.of("Outlines"), rootRef);
    }
    const saved = await doc.save();
    return new Blob([saved], { type: "application/pdf" });
  } catch {
    return blob;
  }
}

export async function extractPagesHeavy(
  file,
  pages,
  { outline = [], filename = "", rotations = null, onProgress = null } = {}
) {
  onProgress?.(0, 1, "Carregando motor para PDFs grandes…");
  const rotObj = rotations instanceof Map ? Object.fromEntries(rotations) : (rotations || null);
  const res = await runWorkerTask(
    { action: "extractPages", file, pages, rotations: rotObj },
    onProgress
  );
  const positions = new Map(pages.map((p, idx) => [p, idx + 1]));
  const toc = (outline || [])
    .filter((entry) => positions.has(entry.page))
    .map((entry) => ({
      level: entry.level,
      title: entry.title,
      page: positions.get(entry.page),
    }));
  onProgress?.(1, 1, "Finalizando PDF extraído");
  const finalBlob = await attachOutlinesIfSmall(res.blob, toc);
  return {
    blob: finalBlob,
    name: pdfFilename(filename, `${fileStem(file.name)}_extraido`),
    pages: res.pages || pages.length,
  };
}

export async function splitSegmentsHeavy(
  file,
  segs,
  template,
  { sourceName = file?.name || "documento.pdf", outline = [], onProgress = null } = {}
) {
  onProgress?.(0, Math.max(1, segs.length), "Carregando motor para PDFs grandes…");
  const res = await runWorkerTask(
    {
      action: "splitSegments",
      file,
      segments: segs.map((s) => ({ start: s.start, end: s.end, name: s.name || "" })),
    },
    onProgress
  );
  const tpl = template || "{stem} — {index} {name}";
  const outputs = [];
  for (let i = 0; i < (res.outputs || []).length; i++) {
    const out = res.outputs[i];
    const seg = segs[i] || { start: out.start, end: out.end, name: out.name || "" };
    const rawName = fillTemplate(tpl, seg, i + 1, segs.length, sourceName);
    const name = pdfFilename(rawName, `${fileStem(sourceName)} pp${seg.start}-${seg.end}`);
    const toc = (outline || [])
      .filter((entry) => entry.page >= seg.start && entry.page <= seg.end)
      .map((entry) => ({
        level: entry.level,
        title: entry.title,
        page: entry.page - seg.start + 1,
      }));
    const finalBlob = await attachOutlinesIfSmall(out.blob, toc);
    outputs.push({
      blob: finalBlob,
      name,
      pages: out.pages,
    });
  }
  return outputs;
}

export async function exportAnnotatedPagesOnly(adapter, annotations, filename, onProgress = null) {
  const validAnnots = (annotations || []).filter((a) => !a?._isDraft && Number.isInteger(a?.page));
  if (!validAnnots.length) {
    throw new Error("Não há anotações para exportar.");
  }
  const uniquePages = [...new Set(validAnnots.map((a) => a.page))].sort((a, b) => a - b);
  onProgress?.(0, 2, `Extraindo ${uniquePages.length} páginas anotadas…`);
  const extracted = await extractPagesHeavy(adapter.file, uniquePages, {
    outline: adapter.outline || [],
    filename,
    onProgress,
  });

  if (extracted.blob.size >= OUTLINE_REATTACH_MAX_BYTES) {
    throw new Error(
      "As páginas anotadas juntas excedem 150 MB; exporte em Markdown (.md) ou divida o PDF em partes menores."
    );
  }

  const pageMap = new Map(uniquePages.map((orig, idx) => [orig, idx + 1]));
  const remapped = validAnnots.map((item) => ({
    ...item,
    sourcePage: item.page,
    page: pageMap.get(item.page) || 1,
  }));

  const extractedFile = new File([extracted.blob], extracted.name, { type: "application/pdf" });
  const { PdfDocumentAdapter } = await import("./adapters/pdf-adapter.js");
  const tempAdapter = await PdfDocumentAdapter.open(extractedFile);
  try {
    onProgress?.(1, 2, "Aplicando destaques e notas…");
    return await tempAdapter.exportWithAnnotations(
      remapped,
      pdfFilename(filename, `${fileStem(adapter.name)}_paginas_anotadas`),
      onProgress
    );
  } finally {
    tempAdapter.dispose();
  }
}

export async function saveOutputFile(output) {
  const data = output?.blob || output?.bytes;
  if (!data) return;
  const size = data instanceof Blob ? data.size : data.byteLength;
  if (
    data instanceof Blob &&
    size > STREAM_SAVE_THRESHOLD_BYTES &&
    typeof globalThis.showSaveFilePicker === "function"
  ) {
    try {
      const handle = await globalThis.showSaveFilePicker({
        suggestedName: output.name,
        types: [{ description: "Documento PDF", accept: { "application/pdf": [".pdf"] } }],
      });
      const writable = await handle.createWritable();
      await data.stream().pipeTo(writable);
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
      // Fallback to regular blob download below.
    }
  }
  downloadBytes(data, output.name);
}

export async function precacheHeavyEditorAssets() {
  const urls = ["./vendor/optional/pdfium.js", "./vendor/optional/pdfium.wasm"];
  for (const url of urls) {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Falha ao baixar componente (${res.status}).`);
    }
    await res.arrayBuffer();
  }
  return true;
}
