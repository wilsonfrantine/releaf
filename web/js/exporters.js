/** Document & annotation exporters (Markdown, Annotated PDF). */

import { exportAnnotatedPagesOnly } from "./pdfium-editor.js";
import { getDeviceMemoryProfile } from "./state.js";
import { downloadBytes, downloadText, fileStem, fmtSize, toast } from "./utils.js";

export const SHAPE_NAMES = {
  rect: "Retângulo",
  ellipse: "Círculo/Elipse",
  line: "Linha reta",
  arrow: "Seta",
  triangle: "Triângulo",
};

const COLOR_LABELS = {
  yellow: "Amarelo",
  green: "Verde",
  blue: "Azul",
  rose: "Rosa",
  sepia: "Sépia",
};

function formatExportTimestamp(ts) {
  if (!ts) return "";
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

export function exportAnnotationsMarkdown(doc, annotations) {
  if (!doc || !annotations?.length) return;
  const sorted = [...annotations].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
  const lines = [`# Anotações — ${doc.title}`, ""];

  let currentPage = null;
  for (const item of sorted) {
    if (item.page !== currentPage) {
      currentPage = item.page;
      if (doc.isReflow || typeof item.chapterIndex === "number") {
        const chTitle =
          item.chapterTitle || doc.chapters?.[currentPage - 1]?.title || `Capítulo ${currentPage}`;
        lines.push(`## ${chTitle}`, "");
      } else {
        lines.push(`## Página ${currentPage}`, "");
      }
    }

    const colorTag = COLOR_LABELS[item.color] ? `[${COLOR_LABELS[item.color]}] ` : "";
    if (item.quote) {
      lines.push(`> ${colorTag}${item.quote}`, "");
    }

    const entries = Array.isArray(item.comments) && item.comments.length ? item.comments : null;
    if (entries) {
      for (const c of entries) {
        const stamp = formatExportTimestamp(c.updatedAt || c.createdAt);
        const prefix = stamp ? ` (${stamp})` : "";
        lines.push(`- **Comentário${prefix}:** ${c.text}`, "");
      }
    } else if (item.comment) {
      lines.push(`- **Comentário:** ${item.comment}`, "");
    } else if (item.type === "glyph") {
      lines.push(`- **Texto desenhado:** ${colorTag}\`${item.text}\``, "");
    } else if (item.type === "shape") {
      lines.push(`- **Forma:** ${colorTag}${SHAPE_NAMES[item.shape] || item.shape}`, "");
    } else if (!item.quote) {
      const label = item.type === "ink" ? "Traço livre" : "Destaque de área";
      lines.push(`- **${label}:** ${colorTag.trim() || "—"}`, "");
    }
  }

  downloadText(lines.join("\n"), `${fileStem(doc.name)}_anotacoes.md`);
  toast("Notas exportadas em Markdown (.md).");
}

export async function exportAnnotatedPdf(doc, annotations, { confirmAnnotatedPagesOnly = null } = {}) {
  if (!doc || !annotations?.length) return;
  const maxBytes = getDeviceMemoryProfile().pdfLibEditMaxBytes;
  if ((doc.size || 0) >= maxBytes) {
    const pageCountAnnotated = new Set(
      annotations.filter((a) => !a?._isDraft && Number.isInteger(a?.page)).map((a) => a.page)
    ).size;
    if (!doc.file || !confirmAnnotatedPagesOnly) {
      toast(
        `Este PDF (${fmtSize(doc.size)}) excede o limite de regravação completa (${fmtSize(maxBytes)}). Use "Exportar notas (.md)".`,
        4200
      );
      return;
    }
    const ok = await confirmAnnotatedPagesOnly({
      doc,
      annotatedPageCount: pageCountAnnotated,
    });
    if (!ok) return;
    try {
      toast("Extraindo apenas páginas anotadas…", 0);
      const result = await exportAnnotatedPagesOnly(
        doc,
        annotations,
        `${fileStem(doc.name)}_paginas_anotadas.pdf`
      );
      downloadBytes(result.bytes, result.name);
      toast(`PDF leve com páginas anotadas salvo (${result.pages} págs.).`);
    } catch (err) {
      toast(`Erro ao exportar páginas anotadas: ${err.message}`);
    }
    return;
  }
  try {
    toast("Gerando PDF com anotações…", 0);
    const result = await doc.exportWithAnnotations(
      annotations,
      `${fileStem(doc.name)}_anotado.pdf`
    );
    downloadBytes(result.bytes, result.name);
    toast(`PDF anotado salvo (${result.pages} págs.).`);
  } catch (err) {
    toast(`Erro ao exportar PDF anotado: ${err.message}`);
  }
}
