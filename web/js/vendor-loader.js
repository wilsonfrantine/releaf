/** Lazy script loader for offline vendor libraries (PDF.js, pdf-lib, JSZip). */

const pendingLoads = new Map();

function loadClassicScript(src) {
  if (pendingLoads.has(src)) {
    return pendingLoads.get(src);
  }
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      pendingLoads.delete(src);
      script.remove();
      reject(new Error(`Falha ao carregar biblioteca local: ${src}`));
    };
    document.head.appendChild(script);
  });
  pendingLoads.set(src, promise);
  return promise;
}

export async function ensurePdfJs() {
  if (!globalThis.pdfjsLib) {
    if (!pendingLoads.has("pdfjs")) {
      pendingLoads.set(
        "pdfjs",
        import("../vendor/pdf.min.mjs").then((mod) => {
          const lib = mod?.default && mod.getDocument ? mod.default : mod;
          globalThis.pdfjsLib = lib;
          return lib;
        }).catch((err) => {
          pendingLoads.delete("pdfjs");
          throw err;
        })
      );
    }
    await pendingLoads.get("pdfjs");
  }
  if (!globalThis.pdfjsLib) {
    throw new Error("PDF.js não foi inicializado corretamente.");
  }
  if (!globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      "../vendor/pdf.worker.min.mjs",
      import.meta.url
    ).href;
  }
  return globalThis.pdfjsLib;
}

export async function ensurePdfLib() {
  if (!globalThis.PDFLib) {
    await loadClassicScript("./vendor/pdf-lib.min.js");
  }
  if (!globalThis.PDFLib) {
    throw new Error("pdf-lib não foi inicializado corretamente.");
  }
  return globalThis.PDFLib;
}

export async function ensureJsZip() {
  if (!globalThis.JSZip) {
    await loadClassicScript("./vendor/jszip.min.js");
  }
  if (!globalThis.JSZip) {
    throw new Error("JSZip não foi inicializado corretamente.");
  }
  return globalThis.JSZip;
}
