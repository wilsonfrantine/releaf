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

export async function ensureKaTeX() {
  if (typeof document !== "undefined" && !document.querySelector('link[data-katex-css="1"]')) {
    const link = document.createElement("link");
    link.dataset.katexCss = "1";
    link.rel = "stylesheet";
    link.href = "./vendor/optional/katex/katex.min.css";
    document.head.appendChild(link);
  }
  if (!globalThis.katex) {
    try {
      await loadClassicScript("./vendor/optional/katex/katex.min.js");
    } catch {
      throw new Error("Não foi possível carregar o renderizador de matemática local.");
    }
  }
  if (!globalThis.katex) {
    throw new Error("O renderizador de matemática não foi inicializado corretamente.");
  }
  return globalThis.katex;
}

export async function ensureMermaid() {
  if (!globalThis.mermaid) {
    try {
      await loadClassicScript("./vendor/optional/mermaid/mermaid.min.js?v=11.17.2");
    } catch {
      throw new Error("Não foi possível carregar o renderizador de diagramas local.");
    }
  }
  if (!globalThis.mermaid) {
    throw new Error("O renderizador de diagramas não foi inicializado corretamente.");
  }
  return globalThis.mermaid;
}

export async function ensureCodeMirror() {
  if (!pendingLoads.has("codemirror")) {
    pendingLoads.set(
      "codemirror",
      import("../vendor/optional/codemirror/codemirror.min.mjs").catch((err) => {
        pendingLoads.delete("codemirror");
        throw new Error(
          err?.message
            ? "Não foi possível carregar o editor de texto local."
            : "Não foi possível carregar o editor de texto local."
        );
      })
    );
  }
  const mod = await pendingLoads.get("codemirror");
  if (!mod?.EditorState || !mod?.EditorView) {
    pendingLoads.delete("codemirror");
    throw new Error("O editor de texto local não foi inicializado corretamente.");
  }
  return mod;
}
