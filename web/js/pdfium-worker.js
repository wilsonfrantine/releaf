/** Dedicated Web Worker for streaming heavy PDF page extraction/splitting via lazy-loaded PDFium WASM. */

import { init } from "../vendor/optional/pdfium.js";

const BLOCK_SIZE = 262144; // 256 KB
const MAX_CACHED_BLOCKS = 8; // 2 MB read-ahead cache
const MAX_WASM32_FILE_BYTES = 0xffffffff;

let pdfiumPromise = null;

async function getPdfium() {
  if (!pdfiumPromise) {
    pdfiumPromise = init({
      locateFile: (file) => new URL(`../vendor/optional/${file}`, import.meta.url).href,
    }).then((mod) => {
      mod.PDFiumExt_Init();
      return mod;
    }).catch((err) => {
      pdfiumPromise = null;
      throw err;
    });
  }
  return pdfiumPromise;
}

function createBlockReader(file) {
  const readerSync = new FileReaderSync();
  const blocks = new Map();
  const total = file.size;

  const getBlockSlice = (blockIdx) => {
    if (blocks.has(blockIdx)) {
      const hit = blocks.get(blockIdx);
      blocks.delete(blockIdx);
      blocks.set(blockIdx, hit);
      return hit;
    }
    const start = blockIdx * BLOCK_SIZE;
    const end = Math.min(total, start + BLOCK_SIZE);
    const buf = readerSync.readAsArrayBuffer(file.slice(start, end));
    const arr = new Uint8Array(buf);
    if (blocks.size >= MAX_CACHED_BLOCKS) {
      const oldest = blocks.keys().next().value;
      if (oldest !== undefined) blocks.delete(oldest);
    }
    blocks.set(blockIdx, arr);
    return arr;
  };

  return (pos, len, heapU8, destPtr) => {
    if (pos + len > total) return false;
    let remaining = len;
    let srcOff = pos;
    let dstOff = destPtr;
    while (remaining > 0) {
      const bIdx = Math.floor(srcOff / BLOCK_SIZE);
      const bStart = bIdx * BLOCK_SIZE;
      const within = srcOff - bStart;
      const block = getBlockSlice(bIdx);
      const take = Math.min(remaining, block.length - within);
      if (take <= 0) return false;
      heapU8.set(block.subarray(within, within + take), dstOff);
      srcOff += take;
      dstOff += take;
      remaining -= take;
    }
    return true;
  };
}

async function withCustomSourceDocument(file, fn) {
  if (!file || typeof file.slice !== "function") {
    throw new Error("Arquivo inválido para processamento pesado.");
  }
  if (file.size > MAX_WASM32_FILE_BYTES) {
    throw new Error("Arquivos acima de 4 GB excedem o limite do motor WASM 32-bit no navegador.");
  }
  const mod = await getPdfium();
  const p = mod.pdfium;
  const readBytesIntoHeap = createBlockReader(file);

  const readCb = p.addFunction((_param, pos, bufPtr, size) => {
    try {
      const ok = readBytesIntoHeap(pos >>> 0, size >>> 0, p.HEAPU8, bufPtr >>> 0);
      return ok ? 1 : 0;
    } catch {
      return 0;
    }
  }, "iiiii");

  const faPtr = p.wasmExports.malloc(12);
  let srcDoc = 0;
  try {
    p.HEAPU32[faPtr >> 2] = file.size >>> 0;
    p.HEAPU32[(faPtr + 4) >> 2] = readCb;
    p.HEAPU32[(faPtr + 8) >> 2] = 0;
    srcDoc = p._FPDF_LoadCustomDocument(faPtr, 0);
    if (!srcDoc) {
      const errCode = p._FPDF_GetLastError?.() ?? 0;
      throw new Error(
        errCode === 4
          ? "PDF protegido por senha não pode ser editado no modo pesado."
          : `Falha ao abrir PDF no motor pesado (código ${errCode}).`
      );
    }
    return await fn(mod, srcDoc);
  } finally {
    if (srcDoc) {
      mod.FPDF_CloseDocument(srcDoc);
    }
    p.wasmExports.free(faPtr);
    p.removeFunction(readCb);
  }
}

function importPagesAndSaveBlob(mod, srcDoc, zeroBasedPages, extraRotationsByOutIndex = null) {
  const p = mod.pdfium;
  const outDoc = mod.FPDF_CreateNewDocument();
  if (!outDoc) {
    throw new Error("Não foi possível alocar documento PDF de saída.");
  }
  const count = zeroBasedPages.length;
  const idxPtr = p.wasmExports.malloc(Math.max(4, count * 4));
  const chunks = [];
  const writeCb = p.addFunction((_pThis, pData, size) => {
    const start = pData >>> 0;
    const len = size >>> 0;
    if (len > 0) {
      chunks.push(p.HEAPU8.slice(start, start + len));
    }
    return 1;
  }, "iiii");
  const fwPtr = p.wasmExports.malloc(8);

  try {
    for (let i = 0; i < count; i++) {
      p.HEAPU32[(idxPtr >> 2) + i] = zeroBasedPages[i] >>> 0;
    }
    const imported = p._FPDF_ImportPagesByIndex(outDoc, srcDoc, idxPtr, count, 0);
    if (!imported) {
      throw new Error("Falha ao importar páginas selecionadas.");
    }
    if (Array.isArray(extraRotationsByOutIndex)) {
      for (let i = 0; i < count; i++) {
        const deg = Number(extraRotationsByOutIndex[i] || 0);
        const steps = ((Math.round(deg / 90) % 4) + 4) % 4;
        if (!steps) continue;
        const pg = p._FPDF_LoadPage(outDoc, i);
        if (!pg) continue;
        try {
          const cur = p._FPDFPage_GetRotation(pg) & 3;
          p._FPDFPage_SetRotation(pg, (cur + steps) & 3);
        } finally {
          p._FPDF_ClosePage(pg);
        }
      }
    }
    p.HEAPU32[fwPtr >> 2] = 1;
    p.HEAPU32[(fwPtr + 4) >> 2] = writeCb;
    const saved = p._FPDF_SaveAsCopy(outDoc, fwPtr, 0);
    if (!saved) {
      throw new Error("Falha ao gravar arquivo PDF de saída.");
    }
    return new Blob(chunks, { type: "application/pdf" });
  } finally {
    p.wasmExports.free(fwPtr);
    p.removeFunction(writeCb);
    p.wasmExports.free(idxPtr);
    mod.FPDF_CloseDocument(outDoc);
  }
}

self.onmessage = async (event) => {
  const { id, action, file, pages, rotations, segments } = event.data || {};
  try {
    if (action === "extractPages") {
      const rotMap = rotations && typeof rotations === "object" ? rotations : {};
      const pageList = (pages || []).map((n) => Math.round(n));
      const blob = await withCustomSourceDocument(file, (mod, srcDoc) => {
        const pageTotal = mod.pdfium._FPDF_GetPageCount(srcDoc);
        const validIndices = [];
        const validRots = [];
        for (const pageNo of pageList) {
          const idx = pageNo - 1;
          if (idx >= 0 && idx < pageTotal) {
            validIndices.push(idx);
            validRots.push(Number(rotMap[pageNo] || 0));
          }
        }
        if (!validIndices.length) {
          throw new Error("Nenhuma página válida selecionada para extração.");
        }
        return importPagesAndSaveBlob(mod, srcDoc, validIndices, validRots);
      });
      self.postMessage({ id, type: "done", blob, pages: pageList.length });
      return;
    }

    if (action === "splitSegments") {
      const list = Array.isArray(segments) ? segments : [];
      const outputs = await withCustomSourceDocument(file, (mod, srcDoc) => {
        const pageTotal = mod.pdfium._FPDF_GetPageCount(srcDoc);
        const res = [];
        for (let i = 0; i < list.length; i++) {
          const seg = list[i];
          const start = Math.max(1, Math.min(pageTotal, Math.round(seg.start || 1)));
          const end = Math.max(start, Math.min(pageTotal, Math.round(seg.end || start)));
          const indices = [];
          for (let p = start; p <= end; p++) indices.push(p - 1);
          const blob = importPagesAndSaveBlob(mod, srcDoc, indices);
          res.push({
            blob,
            pages: indices.length,
            start,
            end,
            name: seg.name || "",
          });
          self.postMessage({
            id,
            type: "progress",
            done: i + 1,
            total: list.length,
            label: `Fatiando parte ${i + 1}/${list.length}`,
          });
        }
        return res;
      });
      self.postMessage({ id, type: "done", outputs });
      return;
    }

    throw new Error(`Ação desconhecida no worker PDFium: ${action}`);
  } catch (err) {
    self.postMessage({
      id,
      type: "error",
      message: err?.message || "Erro ao processar PDF pesado.",
    });
  }
};
