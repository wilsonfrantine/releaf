/** Print and library-level export flows (PDF printing, multi-chapter reflow print, annotated PDF & Markdown export). */

import { PdfDocumentAdapter, PdfPasswordCancelledError } from "./adapters/pdf-adapter.js";
import { exportAnnotatedPdf, exportAnnotationsMarkdown } from "./exporters.js";
import { isPdfFile } from "./pwa-lifecycle.js";
import { S, getDeviceMemoryProfile } from "./state.js";
import { idbLoadAnnotations } from "./storage.js";
import { $, fmtSize, hideAppLoader, reportFriendlyError, showAppLoader, toast } from "./utils.js";

export function createPrintExportController(deps) {
  async function printFileFromLibrary(file) {
    if (isPdfFile(file)) {
      const url = URL.createObjectURL(file);
      try {
        const frame = document.createElement("iframe");
        frame.style.position = "fixed";
        frame.style.width = "0";
        frame.style.height = "0";
        frame.style.border = "0";
        frame.style.visibility = "hidden";
        frame.src = url;
        frame.onload = () => {
          try {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          } catch {
            window.open(url, "_blank", "noopener");
          }
          setTimeout(() => {
            frame.remove();
            URL.revokeObjectURL(url);
          }, 60_000);
        };
        document.body.appendChild(frame);
      } catch {
        window.open(url, "_blank", "noopener");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      return;
    }
    const ok = await deps.openPrimaryFile(file, { forceRead: true });
    if (ok) {
      setTimeout(() => window.print(), 350);
    }
  }

  async function confirmAnnotatedPagesOnlyExport({ doc, annotatedPageCount }) {
    return deps.confirmStorageAction({
      title: "Exportar apenas páginas anotadas:",
      fileName: doc?.title || doc?.name || "",
      fileSizeText: fmtSize(doc?.size || 0),
      body: `Este PDF é grande demais para regravar inteiro no navegador. Deseja gerar um PDF leve contendo apenas as ${annotatedPageCount} ${annotatedPageCount === 1 ? "página anotada" : "páginas anotadas"} (recomendado)? Você também pode exportar as notas em Markdown.`,
      confirmLabel: "Exportar páginas anotadas",
      cancelLabel: "Cancelar",
    });
  }


  async function exportAnnotatedPdfFromLibrary(file, expectedMeta) {
    if (!isPdfFile(file)) return;
    showAppLoader("Preparando PDF anotado…", 90);
    let adapter = null;
    try {
      adapter = await PdfDocumentAdapter.open(file, { onPassword: deps.requestPdfPassword });
      const annots = await idbLoadAnnotations(adapter);
      if (!annots.length) {
        toast("Este documento não possui anotações para exportar.");
        return;
      }
      await exportAnnotatedPdf(adapter, annots, {
        confirmAnnotatedPagesOnly: confirmAnnotatedPagesOnlyExport,
      });
    } catch (err) {
      if (err instanceof PdfPasswordCancelledError || err?.name === "PdfPasswordCancelledError") {
        return;
      }
      toast(reportFriendlyError("export", err));
    } finally {
      adapter?.dispose?.();
      hideAppLoader();
    }
  }

  async function exportMarkdownFromLibrary(item) {
    if (!item?.key) return;
    const annots = await idbLoadAnnotations({
      contentId: item.key,
      name: item.name,
      size: item.size,
      pageCount: item.pageCount,
    });
    const docNote = item.docNote || "";
    if (!annots.length && !docNote.trim()) {
      toast("Este livro não possui anotações para exportar.");
      return;
    }
    exportAnnotationsMarkdown(
      {
        title: item.title || item.name,
        author: item.author || "",
        name: item.name,
        isReflow: item.kind !== "pdf",
        kind: item.kind,
      },
      annots,
      { docNote },
    );
  }


  function askPrintReflowScope(doc) {
    const modal = $("printReflowModal");
    if (!modal) return Promise.resolve("current");
    const summary = $("printReflowSummary");
    if (summary) {
      const total = doc?.chapters?.length || 1;
      summary.textContent = `${doc?.title || doc?.name || "Documento"} · ${total} capítulos`;
    }
    modal.hidden = false;
    return new Promise((resolve) => {
      const finish = (choice) => {
        modal.hidden = true;
        $("printReflowCurrentBtn")?.removeEventListener("click", onCurrent);
        $("printReflowAllBtn")?.removeEventListener("click", onAll);
        $("printReflowCancelBtn")?.removeEventListener("click", onCancel);
        modal.removeEventListener("click", onBackdrop);
        document.removeEventListener("keydown", onKey, true);
        resolve(choice);
      };
      const onCurrent = () => finish("current");
      const onAll = () => finish("all");
      const onCancel = () => finish(null);
      const onBackdrop = (e) => {
        if (e.target === modal) finish(null);
      };
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }
      };
      $("printReflowCurrentBtn")?.addEventListener("click", onCurrent);
      $("printReflowAllBtn")?.addEventListener("click", onAll);
      $("printReflowCancelBtn")?.addEventListener("click", onCancel);
      modal.addEventListener("click", onBackdrop);
      document.addEventListener("keydown", onKey, true);
      requestAnimationFrame(() => $("printReflowCurrentBtn")?.focus());
    });
  }

  async function printAllReflowChapters(doc) {
    const host = $("reflowPrintAll");
    if (!host || !doc?.chapters?.length) {
      window.print();
      return;
    }
    showAppLoader("Preparando livro para impressão…", 90);
    try {
      const reflowView = $("reflowView");
      for (const prop of ["--rf-font-family", "--rf-font-size", "--rf-line-height", "--rf-text-align"]) {
        const val = reflowView?.style.getPropertyValue(prop);
        if (val) host.style.setProperty(prop, val);
      }
      const frag = document.createDocumentFragment();
      for (let i = 0; i < doc.chapters.length; i++) {
        const loaded = await doc.loadChapter?.(i);
        const ch = loaded || doc.chapters[i];
        if (!ch?.html) continue;
        const section = document.createElement("section");
        section.className = "reflow-print-chapter reflow-content";
        section.innerHTML = ch.html;
        frag.appendChild(section);
      }
      host.replaceChildren(frag);
      host.hidden = false;
      document.body.classList.add("is-printing-full-book");
    } finally {
      hideAppLoader();
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener("afterprint", cleanup);
      document.body.classList.remove("is-printing-full-book");
      host.hidden = true;
      host.replaceChildren();
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1200);
    }, 60);
  }

  async function printCurrentDocument() {
    if (!S.doc) return;
    if (S.doc.isReflow) {
      if ((S.doc.chapters?.length || 0) > 1) {
        const scope = await askPrintReflowScope(S.doc);
        if (!scope) return;
        if (scope === "all") {
          await printAllReflowChapters(S.doc);
          return;
        }
      }
      window.print();
      return;
    }
    const hasFilledForm = Boolean(S.doc.formValues?.size);
    if (hasFilledForm && (S.doc.size || 0) < getDeviceMemoryProfile().pdfLibEditMaxBytes) {
      showAppLoader("Preparando formulário para impressão…", 90);
      try {
        const filledBytes = await S.doc.exportWithFormValues();
        const filledFile = new File([filledBytes], S.doc.name || "documento.pdf", {
          type: "application/pdf",
        });
        await printFileFromLibrary(filledFile);
        return;
      } catch {
        // Fallback to original file if AcroForm serialization fails.
      } finally {
        hideAppLoader();
      }
    }
    if (S.doc.file) {
      await printFileFromLibrary(S.doc.file);
    }
  }


  return {
    printFileFromLibrary,
    confirmAnnotatedPagesOnlyExport,
    exportAnnotatedPdfFromLibrary,
    exportMarkdownFromLibrary,
    askPrintReflowScope,
    printAllReflowChapters,
    printCurrentDocument,
  };
}
