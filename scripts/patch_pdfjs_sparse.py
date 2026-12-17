#!/usr/bin/env python3
"""Patch web/vendor/pdf.worker.min.mjs to use a sparse LRU ChunkedStream.

Replaces PDF.js's monolithic `new Uint8Array(fileSize)` allocation inside
`ChunkedStream` with a bounded LRU map of fixed-size chunks so multi-GB PDFs
open and stream with flat RAM usage. Idempotent across repeated runs.
"""

from __future__ import annotations

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORKER_PATH = ROOT / "web" / "vendor" / "pdf.worker.min.mjs"
MARKER = "/*RELEAF_SPARSE_CHUNKED_STREAM*/"

SPARSE_CHUNKED_STREAM = (
    MARKER
    + "class ChunkedStream extends Stream{"
    "constructor(e,t,i){"
    "super(new Uint8Array(0),0,0,null);"
    "this.end=e;"
    "this.totalLength=e;"
    "this.bytes=null;"
    "this.chunkSize=t;"
    "this._loadedChunks=new Set;"
    "this._chunks=new Map;"
    "this.numChunks=Math.ceil(e/t);"
    "this._maxChunks=Math.max(24,Math.floor((t<=131072?25165824:67108864)/t));"
    "this.manager=i;"
    "this.progressiveDataLength=0;"
    "this.lastSuccessfulEnsureByteChunk=-1"
    "}"
    "_isPinnedChunk(e){return 0===e||e>=this.numChunks-2}"
    "_touchChunk(e){const t=this._chunks.get(e);if(void 0!==t){this._chunks.delete(e);this._chunks.set(e,t)}return t}"
    "_storeChunk(e,t,i){"
    "this._chunks.has(e)&&this._chunks.delete(e);"
    "this._chunks.set(e,t);"
    "this._loadedChunks.add(e);"
    "while(this._chunks.size>this._maxChunks){"
    "let a=null;"
    "for(const r of this._chunks.keys()){if(!this._isPinnedChunk(r)&&(!i||!i.has(r))){a=r;break}}"
    "if(null===a)break;"
    "this._chunks.delete(a);"
    "this._loadedChunks.delete(a);"
    "this.lastSuccessfulEnsureByteChunk=-1"
    "}"
    "}"
    "getMissingChunks(){const e=[];for(let t=0,i=this.numChunks;t<i;++t)this._loadedChunks.has(t)||e.push(t);return e}"
    "get numChunksLoaded(){return this._loadedChunks.size}"
    "get isDataLoaded(){return this.numChunksLoaded===this.numChunks}"
    "onReceiveData(e,t){"
    "const i=this.chunkSize;"
    "if(e%i!=0)throw new Error(`Bad begin offset: ${e}`);"
    "const a=e+t.byteLength;"
    "if(a%i!=0&&a!==this.totalLength)throw new Error(`Bad end offset: ${a}`);"
    "const r=Math.floor(e/i),s=Math.floor((a-1)/i)+1;"
    "const n=t instanceof Uint8Array?t:new Uint8Array(t);"
    "const o=new Set;for(let e=r;e<s;++e)o.add(e);"
    "for(let t=r;t<s;++t){"
    "const a=(t-r)*i,l=Math.min(a+i,n.byteLength);"
    "this._storeChunk(t,n.slice(a,l),o)"
    "}"
    "}"
    "onReceiveProgressiveData(e){"
    "const t=e instanceof Uint8Array?e:new Uint8Array(e);"
    "let i=this.progressiveDataLength,a=0;"
    "while(a<t.byteLength){"
    "const r=Math.floor(i/this.chunkSize),s=i-r*this.chunkSize,n=Math.min(this.chunkSize-s,t.byteLength-a);"
    "let o=this._touchChunk(r);"
    "if(!o){o=new Uint8Array(Math.min(this.chunkSize,this.totalLength-r*this.chunkSize))}"
    "o.set(t.subarray(a,a+n),s);"
    "this._storeChunk(r,o,null);"
    "i+=n;a+=n"
    "}"
    "this.progressiveDataLength=i"
    "}"
    "ensureByte(e){if(e<this.progressiveDataLength)return;const t=Math.floor(e/this.chunkSize);if(!(t>this.numChunks)&&t!==this.lastSuccessfulEnsureByteChunk){if(!this._loadedChunks.has(t)||!this._chunks.has(t))throw new MissingDataException(e,e+1);this.lastSuccessfulEnsureByteChunk=t}}"
    "ensureRange(e,t){if(e>=t)return;if(t<=this.progressiveDataLength)return;const i=Math.floor(e/this.chunkSize);if(i>this.numChunks)return;const a=Math.min(Math.floor((t-1)/this.chunkSize)+1,this.numChunks);for(let r=i;r<a;++r)if(!this._loadedChunks.has(r)||!this._chunks.has(r))throw new MissingDataException(e,t)}"
    "nextEmptyChunk(e){const t=this.numChunks;for(let i=0;i<t;++i){const a=(e+i)%t;if(!this._loadedChunks.has(a))return a}return null}"
    "hasChunk(e){return this._loadedChunks.has(e)&&this._chunks.has(e)}"
    "getByte(){"
    "const e=this.pos;if(e>=this.end)return-1;"
    "e>=this.progressiveDataLength&&this.ensureByte(e);"
    "const t=this.chunkSize,i=Math.floor(e/t),a=e-i*t,r=this._touchChunk(i);"
    "if(!r)throw new MissingDataException(e,e+1);"
    "this.pos++;return r[a]"
    "}"
    "getBytes(e){"
    "const t=this.pos,i=this.end;"
    "if(!e){i>this.progressiveDataLength&&this.ensureRange(t,i);return this.getByteRange(t,i)}"
    "let a=t+e;a>i&&(a=i);"
    "a>this.progressiveDataLength&&this.ensureRange(t,a);"
    "const r=this.getByteRange(t,a);this.pos=a;return r"
    "}"
    "getByteRange(e,t){"
    "e<0&&(e=0);t>this.end&&(t=this.end);"
    "if(e>=t)return new Uint8Array(0);"
    "t>this.progressiveDataLength&&this.ensureRange(e,t);"
    "const i=this.chunkSize,a=Math.floor(e/i),r=Math.floor((t-1)/i);"
    "if(a===r){const s=this._touchChunk(a);if(!s)throw new MissingDataException(e,t);const n=e-a*i;return s.subarray(n,n+(t-e))}"
    "const s=new Uint8Array(t-e);let n=0;"
    "for(let o=a;o<=r;++o){const aChunk=this._touchChunk(o);if(!aChunk)throw new MissingDataException(e,t);const l=o===a?e-o*i:0,c=o===r?t-o*i:aChunk.length,h=aChunk.subarray(l,c);s.set(h,n);n+=h.length}"
    "return s"
    "}"
    "makeSubStream(e,t,i=null){"
    "t?e+t>this.progressiveDataLength&&this.ensureRange(e,e+t):e>=this.progressiveDataLength&&this.ensureByte(e);"
    "function ChunkedStreamSubstream(){}"
    "ChunkedStreamSubstream.prototype=Object.create(this);"
    "ChunkedStreamSubstream.prototype.getMissingChunks=function(){const e=this.chunkSize,t=Math.floor(this.start/e),i=Math.floor((this.end-1)/e)+1,a=[];for(let e=t;e<i;++e)this.hasChunk(e)||a.push(e);return a};"
    "Object.defineProperty(ChunkedStreamSubstream.prototype,\"isDataLoaded\",{get(){return this.numChunksLoaded===this.numChunks||0===this.getMissingChunks().length},configurable:!0});"
    "const a=new ChunkedStreamSubstream;a.pos=a.start=e;a.end=e+t||this.end;a.dict=i;return a"
    "}"
    "getBaseStreams(){return[this]}"
    "}"
)


def patch_worker(path: pathlib.Path) -> str:
    txt = path.read_text(encoding="utf-8")
    if MARKER in txt:
        return "already-patched"

    start = txt.find("class ChunkedStream extends Stream{")
    end = txt.find("class ChunkedStreamManager{")
    if start == -1 or end == -1 or end <= start:
        raise RuntimeError("Could not locate ChunkedStream class boundaries in pdf.worker.min.mjs")

    txt = txt[:start] + SPARSE_CHUNKED_STREAM + txt[end:]

    replacements = [
        (
            'C.send("DataLoaded",{length:e.bytes.byteLength})',
            'C.send("DataLoaded",{length:e.length})',
        ),
        (
            "new Uint8Array(e.bytes.buffer,e.start,e.end-e.start)",
            "e.getByteRange(e.start,e.end)",
        ),
        (
            'C.on("GetData",(function(e){return i.requestLoadedStream().then((function(e){return e.bytes}))}))',
            'C.on("GetData",(function(e){return i.requestLoadedStream().then((function(e){return e.getByteRange(e.start,e.end)}))}))',
        ),
    ]
    for old, new in replacements:
        if old not in txt:
            raise RuntimeError(f"Expected worker snippet not found: {old}")
        txt = txt.replace(old, new)

    path.write_text(txt, encoding="utf-8")
    return "patched"


def main() -> int:
    if not WORKER_PATH.is_file():
        print(f"Worker file not found: {WORKER_PATH}", file=sys.stderr)
        return 1
    status = patch_worker(WORKER_PATH)
    print(f"patch_pdfjs_sparse: {status} ({WORKER_PATH.relative_to(ROOT)})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
