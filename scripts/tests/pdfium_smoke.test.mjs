/** Zero-dependency Node regression test for @embedpdf/pdfium streaming read/import/save. */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OPT_DIR = path.resolve(__dirname, "../../web/vendor/optional");

const { init } = await import(pathToFileURL(path.join(OPT_DIR, "pdfium.js")).href);
const wasmBinary = fs.readFileSync(path.join(OPT_DIR, "pdfium.wasm"));
const mod = await init({ wasmBinary });
mod.PDFiumExt_Init();
const p = mod.pdfium;

// Build a 3-page PDF in memory
const srcInit = mod.FPDF_CreateNewDocument();
assert.ok(srcInit, "FPDF_CreateNewDocument must succeed");
p._FPDFPage_New(srcInit, 0, 595, 842);
p._FPDFPage_New(srcInit, 1, 612, 792);
p._FPDFPage_New(srcInit, 2, 842, 595);

const srcChunks = [];
const srcWriteCb = p.addFunction((_pThis, pData, size) => {
  srcChunks.push(p.HEAPU8.slice(pData >>> 0, (pData >>> 0) + (size >>> 0)));
  return 1;
}, "iiii");
const srcFw = p.wasmExports.malloc(8);
p.HEAPU32[srcFw >> 2] = 1;
p.HEAPU32[(srcFw + 4) >> 2] = srcWriteCb;
assert.equal(p._FPDF_SaveAsCopy(srcInit, srcFw, 0), 1);
p.wasmExports.free(srcFw);
p.removeFunction(srcWriteCb);
mod.FPDF_CloseDocument(srcInit);
const samplePdf = Buffer.concat(srcChunks);

// Re-open via FPDF_LoadCustomDocument streaming callback (param, pos, bufPtr, size)
const readCb = p.addFunction((_param, pos, bufPtr, size) => {
  const start = pos >>> 0;
  const len = size >>> 0;
  if (start + len > samplePdf.length) return 0;
  p.HEAPU8.set(samplePdf.subarray(start, start + len), bufPtr >>> 0);
  return 1;
}, "iiiii");
const faPtr = p.wasmExports.malloc(12);
p.HEAPU32[faPtr >> 2] = samplePdf.length >>> 0;
p.HEAPU32[(faPtr + 4) >> 2] = readCb;
p.HEAPU32[(faPtr + 8) >> 2] = 0;

let loaded = 0;
let outDoc = 0;
let reopenedOut = 0;
let outFaPtr = 0;
let outReadCb = 0;
try {
  loaded = p._FPDF_LoadCustomDocument(faPtr, 0);
  assert.ok(loaded, "FPDF_LoadCustomDocument must open custom byte stream");
  assert.equal(p._FPDF_GetPageCount(loaded), 3);

  outDoc = mod.FPDF_CreateNewDocument();
  const idxPtr = p.wasmExports.malloc(8);
  // Import out-of-order: original page 3 (index 2) then original page 1 (index 0)
  p.HEAPU32[idxPtr >> 2] = 2;
  p.HEAPU32[(idxPtr >> 2) + 1] = 0;
  try {
    assert.equal(p._FPDF_ImportPagesByIndex(outDoc, loaded, idxPtr, 2, 0), 1);
  } finally {
    p.wasmExports.free(idxPtr);
  }
  assert.equal(p._FPDF_GetPageCount(outDoc), 2);

  // Rotate output page 0 by +90° (quarter-turn 1)
  const outPg0 = p._FPDF_LoadPage(outDoc, 0);
  assert.ok(outPg0, "FPDF_LoadPage(outDoc, 0) must succeed");
  try {
    const curRot = p._FPDFPage_GetRotation(outPg0) & 3;
    p._FPDFPage_SetRotation(outPg0, (curRot + 1) & 3);
  } finally {
    p._FPDF_ClosePage(outPg0);
  }

  const outChunks = [];
  const outWriteCb = p.addFunction((_pThis, pData, size) => {
    outChunks.push(p.HEAPU8.slice(pData >>> 0, (pData >>> 0) + (size >>> 0)));
    return 1;
  }, "iiii");
  const outFw = p.wasmExports.malloc(8);
  p.HEAPU32[outFw >> 2] = 1;
  p.HEAPU32[(outFw + 4) >> 2] = outWriteCb;
  try {
    assert.equal(p._FPDF_SaveAsCopy(outDoc, outFw, 0), 1);
  } finally {
    p.wasmExports.free(outFw);
    p.removeFunction(outWriteCb);
  }
  const outBytes = Buffer.concat(outChunks);
  assert.ok(outBytes.subarray(0, 5).toString() === "%PDF-");

  // Re-open saved PDF and verify persisted rotation and page count
  outReadCb = p.addFunction((_param, pos, bufPtr, size) => {
    const start = pos >>> 0;
    const len = size >>> 0;
    if (start + len > outBytes.length) return 0;
    p.HEAPU8.set(outBytes.subarray(start, start + len), bufPtr >>> 0);
    return 1;
  }, "iiiii");
  outFaPtr = p.wasmExports.malloc(12);
  p.HEAPU32[outFaPtr >> 2] = outBytes.length >>> 0;
  p.HEAPU32[(outFaPtr + 4) >> 2] = outReadCb;
  p.HEAPU32[(outFaPtr + 8) >> 2] = 0;

  reopenedOut = p._FPDF_LoadCustomDocument(outFaPtr, 0);
  assert.ok(reopenedOut, "Re-opened output PDF must load cleanly");
  assert.equal(p._FPDF_GetPageCount(reopenedOut), 2);

  const pg0 = p._FPDF_LoadPage(reopenedOut, 0);
  const pg1 = p._FPDF_LoadPage(reopenedOut, 1);
  try {
    assert.equal(p._FPDFPage_GetRotation(pg0), 1, "Page 0 must keep 90° rotation");
    assert.equal(p._FPDFPage_GetRotation(pg1), 0, "Page 1 must remain unrotated");
  } finally {
    if (pg0) p._FPDF_ClosePage(pg0);
    if (pg1) p._FPDF_ClosePage(pg1);
  }
} finally {
  if (reopenedOut) mod.FPDF_CloseDocument(reopenedOut);
  if (outFaPtr) p.wasmExports.free(outFaPtr);
  if (outReadCb) p.removeFunction(outReadCb);
  if (outDoc) mod.FPDF_CloseDocument(outDoc);
  if (loaded) mod.FPDF_CloseDocument(loaded);
  p.wasmExports.free(faPtr);
  p.removeFunction(readCb);
}

console.log("pdfium_smoke.test.mjs: all assertions passed");
