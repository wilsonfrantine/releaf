/** Document & annotation exporters (Markdown, Annotated PDF). */

import { downloadBytes, downloadText, fileStem, toast } from "./utils.js";

export const SHAPE_NAMES = {
  rect: "Retângulo",
  ellipse: "Círculo/Elipse",
  line: "Linha reta",
  arrow: "Seta",
  triangle: "Triângulo",
};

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
    if (item.quote) {
      lines.push(`> ${item.quote}`, "");
    }
    if (item.comment) {
      lines.push(`- **Comentário:** ${item.comment}`, "");
    } else if (item.type === "glyph") {
      lines.push(`- **Texto desenhado:** \`${item.text}\``, "");
    } else if (item.type === "shape") {
      lines.push(`- **Forma:** ${SHAPE_NAMES[item.shape] || item.shape}`, "");
    } else if (!item.quote) {
      const label = item.type === "ink" ? "Traço livre" : "Destaque de área";
      lines.push(`- **${label}**`, "");
    }
  }

  downloadText(lines.join("\n"), `${fileStem(doc.name)}_anotacoes.md`);
  toast("Notas exportadas em Markdown (.md).");
}

export async function exportAnnotatedPdf(doc, annotations) {
  if (!doc || !annotations?.length) return;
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
