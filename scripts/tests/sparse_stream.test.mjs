/** Zero-dependency Node unit tests for the patched SparseChunkedStream in pdf.worker.min.mjs. */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(__dirname, "../../web/vendor/pdf.worker.min.mjs");

const workerSrc = fs.readFileSync(WORKER_PATH, "utf8");
const marker = "/*RELEAF_SPARSE_CHUNKED_STREAM*/";
const start = workerSrc.indexOf(marker);
const end = workerSrc.indexOf("class ChunkedStreamManager{", start);
assert.ok(start !== -1 && end > start, "Patched SparseChunkedStream must exist in pdf.worker.min.mjs");

const classSrc = workerSrc.slice(start + marker.length, end);

class MissingDataException extends Error {
  constructor(begin, endOffset) {
    super(`Missing data [${begin}, ${endOffset})`);
    this.name = "MissingDataException";
    this.begin = begin;
    this.end = endOffset;
  }
}

class Stream {
  constructor(arrayBuffer, startOffset, length, dict) {
    this.bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    this.start = startOffset || 0;
    this.pos = this.start;
    this.end = (startOffset || 0) + (length || 0) || this.bytes.length;
    this.dict = dict;
  }
  get length() {
    return this.end - this.start;
  }
  get isEmpty() {
    return this.length === 0;
  }
  reset() {
    this.pos = this.start;
  }
  moveStart() {
    this.start = this.pos;
  }
}

const buildChunkedStream = new Function(
  "Stream",
  "MissingDataException",
  `${classSrc}; return ChunkedStream;`
);
const ChunkedStream = buildChunkedStream(Stream, MissingDataException);

// 1. Multi-GB virtual file (> 3 GiB) does NOT allocate fileSize bytes
{
  const THREE_GIB = 3 * 1024 * 1024 * 1024 + 512;
  const chunkSize = 262144;
  const stream = new ChunkedStream(THREE_GIB, chunkSize, null);
  assert.equal(stream.length, THREE_GIB);
  assert.equal(stream.bytes, null);

  // Write chunk 0 (header) and a chunk above 2.5 GiB (not pinned)
  const chunk0 = new Uint8Array(chunkSize);
  chunk0.set([0x25, 0x50, 0x44, 0x46]); // %PDF
  stream.onReceiveData(0, chunk0);

  const highChunkIdx = Math.floor(2_700_000_000 / chunkSize);
  const highOffset = highChunkIdx * chunkSize;
  const highChunk = new Uint8Array(chunkSize);
  highChunk[17] = 0xab;
  highChunk[18] = 0xcd;
  stream.onReceiveData(highOffset, highChunk);

  assert.deepEqual([...stream.getByteRange(0, 4)], [0x25, 0x50, 0x44, 0x46]);
  assert.deepEqual([...stream.getByteRange(highOffset + 17, highOffset + 19)], [0xab, 0xcd]);

  // Substream at > 2.5 GiB offset
  const sub = stream.makeSubStream(highOffset + 17, 2);
  assert.equal(sub.getByte(), 0xab);
  assert.equal(sub.getByte(), 0xcd);
  assert.equal(sub.getByte(), -1);
}

// 2. Cross-chunk getBytes & getByteRange
{
  const chunkSize = 1024;
  const stream = new ChunkedStream(4096, chunkSize, null);
  const c0 = new Uint8Array(chunkSize).fill(1);
  const c1 = new Uint8Array(chunkSize).fill(2);
  c0[1022] = 10;
  c0[1023] = 20;
  c1[0] = 30;
  c1[1] = 40;
  stream.onReceiveData(0, c0);
  stream.onReceiveData(chunkSize, c1);

  stream.pos = 1022;
  const cross = stream.getBytes(4);
  assert.deepEqual([...cross], [10, 20, 30, 40]);
  assert.equal(stream.pos, 1026);
  assert.deepEqual([...stream.getByteRange(1022, 1026)], [10, 20, 30, 40]);
}

// 3. Default _maxChunks bounds (~24 MB for <=128KB chunks, ~64 MB for 256KB chunks)
{
  const sMobile = new ChunkedStream(1024 * 1024 * 1024, 131072, null);
  const sDesktop = new ChunkedStream(1024 * 1024 * 1024, 262144, null);
  assert.equal(sMobile._maxChunks, 192);
  assert.equal(sDesktop._maxChunks, 256);
}

// 4. LRU eviction keeps header (0) and last 2 chunks pinned, evicts oldest middle chunk,
//    and MissingDataException is thrown on evicted chunk access until reloaded.
{
  const chunkSize = 1024;
  const totalChunks = 60;
  const stream = new ChunkedStream(totalChunks * chunkSize, chunkSize, null);
  stream._maxChunks = 24;

  // Load header (0) and trailer (58, 59)
  stream.onReceiveData(0, new Uint8Array(chunkSize).fill(0x01));
  stream.onReceiveData(58 * chunkSize, new Uint8Array(chunkSize).fill(0xfe));
  stream.onReceiveData(59 * chunkSize, new Uint8Array(chunkSize).fill(0xff));

  // Load middle chunks 1..40 (exceeds _maxChunks=24)
  for (let c = 1; c <= 40; c++) {
    const buf = new Uint8Array(chunkSize).fill(c);
    stream.onReceiveData(c * chunkSize, buf);
  }

  assert.equal(stream.hasChunk(0), true, "Chunk 0 must remain pinned");
  assert.equal(stream.hasChunk(58), true, "Trailer chunk numChunks-2 must remain pinned");
  assert.equal(stream.hasChunk(59), true, "Trailer chunk numChunks-1 must remain pinned");
  assert.equal(stream.hasChunk(1), false, "Old middle chunk 1 should have been evicted");
  assert.equal(stream.hasChunk(40), true, "Recent chunk 40 should stay cached");
  assert.ok(stream._chunks.size <= stream._maxChunks, "Cache size must stay bounded");

  assert.throws(
    () => stream.getByteRange(1 * chunkSize, 1 * chunkSize + 10),
    (err) => err instanceof MissingDataException
  );

  // Re-loading chunk 1 succeeds transparently
  stream.onReceiveData(1 * chunkSize, new Uint8Array(chunkSize).fill(0x77));
  assert.equal(stream.hasChunk(1), true);
  assert.equal(stream.getByteRange(1 * chunkSize, 1 * chunkSize + 1)[0], 0x77);
}

console.log("sparse_stream.test.mjs: all assertions passed");
