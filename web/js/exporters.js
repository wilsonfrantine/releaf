/** Document & annotation exporters (Markdown with Obsidian/Logseq frontmatter, Anki CSV, Annotated PDF). */

import { exportAnnotatedPagesOnly } from "./pdfium-editor.js";
import { renderStructuredBlocks, stitchStructuredPages } from "./pdf-text-layout.js";
import { S, getDeviceMemoryProfile, getSlotColorLabel } from "./state.js";
import { cleanPdfText, downloadBytes, downloadText, fileStem, fmtSize, toast } from "./utils.js";

export const SHAPE_NAMES = {
  rect: "Retângulo",
  ellipse: "Círculo/Elipse",
  line: "Linha reta",
  arrow: "Seta",
  triangle: "Triângulo",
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

function getAnnotationComments(item) {
  if (Array.isArray(item?.comments) && item.comments.length) {
    return item.comments.filter((c) => c && String(c.text || "").trim());
  }
  if (item?.comment && String(item.comment).trim()) {
    return [{ text: String(item.comment).trim(), updatedAt: item.updatedAt, createdAt: item.createdAt }];
  }
  return [];
}

function normalizeTagSlug(text) {
  return (
    String(text || "documento")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "documento"
  );
}

function csvCell(value) {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildAnnotationsMarkdown(doc, annotations, { docNote = "", colorNames = null } = {}) {
  const list = Array.isArray(annotations) ? annotations : [];
  const cleanNote = String(docNote || "").trim();
  const title = doc?.title || doc?.name || "Documento";
  const format = doc?.isReflow ? doc.kind || "ebook" : "pdf";
  const lines = [
    "---",
    `title: ${JSON.stringify(title)}`,
    ...(doc?.author ? [`author: ${JSON.stringify(String(doc.author))}`] : []),
    ...(doc?.name ? [`source: ${JSON.stringify(String(doc.name))}`] : []),
    `format: ${format}`,
    `exported_at: ${new Date().toISOString()}`,
    `annotations: ${list.length}`,
    "tags:",
    "  - releaf",
    "---",
    "",
    `# ${title}`,
    "",
  ];

  if (cleanNote) {
    lines.push("## Nota geral / Fichamento", "", cleanNote, "");
  }

  const sorted = [...list].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
  let currentPage = null;
  for (const item of sorted) {
    if (item.page !== currentPage) {
      currentPage = item.page;
      if (doc?.isReflow || typeof item.chapterIndex === "number") {
        const chTitle =
          item.chapterTitle || doc?.chapters?.[currentPage - 1]?.title || `Capítulo ${currentPage}`;
        lines.push(`## ${chTitle}`, "");
      } else {
        lines.push(`## Página ${currentPage}`, "");
      }
    }

    const resolvedColor = item.color
      ? getSlotColorLabel(item.color, colorNames ?? S.annotPrefs?.colorNames)
      : "";
    const colorTag = resolvedColor ? `[${resolvedColor}] ` : "";
    if (item.quote) {
      lines.push(`> ${colorTag}${item.quote}`, "");
    }

    const entries = getAnnotationComments(item);
    if (entries.length) {
      for (const c of entries) {
        const stamp = formatExportTimestamp(c.updatedAt || c.createdAt);
        const prefix = stamp ? ` (${stamp})` : "";
        lines.push(`- **Comentário${prefix}:** ${c.text}`, "");
      }
    } else if (item.type === "glyph") {
      lines.push(`- **Texto desenhado:** ${colorTag}\`${item.text}\``, "");
    } else if (item.type === "shape") {
      lines.push(`- **Forma:** ${colorTag}${SHAPE_NAMES[item.shape] || item.shape}`, "");
    } else if (!item.quote) {
      const label = item.type === "ink" ? "Traço livre" : "Destaque de área";
      lines.push(`- **${label}:** ${colorTag.trim() || "—"}`, "");
    }
  }

  return lines.join("\n");
}

export function exportAnnotationsMarkdown(doc, annotations, { docNote = "" } = {}) {
  const hasAnnots = Array.isArray(annotations) && annotations.length > 0;
  const hasNote = Boolean(String(docNote || "").trim());
  if (!doc || (!hasAnnots && !hasNote)) return false;
  const md = buildAnnotationsMarkdown(doc, annotations, { docNote });
  downloadText(md, `${fileStem(doc.name)}_anotacoes.md`);
  toast("Notas exportadas em Markdown (.md).");
  return true;
}

export function buildAnkiCsv(doc, annotations, { colorNames = null } = {}) {
  const list = Array.isArray(annotations) ? annotations : [];
  const docTitle = doc?.title || doc?.name || "Documento";
  const docTag = `releaf ${normalizeTagSlug(fileStem(doc?.name || docTitle))}`;
  const activeNames = Array.isArray(colorNames) ? colorNames : S.annotPrefs?.colorNames;
  const sorted = [...list].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);

  const rows = [];
  for (const item of sorted) {
    const quote = String(item?.quote || "").trim();
    const comments = getAnnotationComments(item);
    if (!quote || !comments.length) continue;

    const loc =
      doc?.isReflow || typeof item.chapterIndex === "number"
        ? item.chapterTitle || doc?.chapters?.[item.page - 1]?.title || `Capítulo ${item.page}`
        : `Pág. ${item.page}`;
    const front = `${quote}\n\n— ${docTitle} (${loc})`;
    const back = comments.map((c) => String(c.text).trim()).join("\n\n");
    const colorLabel = item.color ? getSlotColorLabel(item.color, activeNames) : "";
    const tags = colorLabel ? `${docTag} ${normalizeTagSlug(colorLabel)}` : docTag;
    rows.push([csvCell(front), csvCell(back), csvCell(tags)].join(","));
  }

  if (!rows.length) return { csv: "", count: 0 };
  const header = "Frente,Verso,Tags";
  return {
    csv: `\uFEFF${header}\n${rows.join("\n")}\n`,
    count: rows.length,
  };
}

export function exportAnnotationsAnkiCsv(doc, annotations) {
  if (!doc) return false;
  const { csv, count } = buildAnkiCsv(doc, annotations);
  if (!count) {
    toast("Nenhum par destaque + comentário encontrado para exportar ao Anki.", 3600);
    return false;
  }
  downloadText(csv, `${fileStem(doc.name)}_anki.csv`, "text/csv;charset=utf-8");
  toast(`${count} ${count === 1 ? "flashcard exportado" : "flashcards exportados"} para Anki (.csv).`);
  return true;
}

export function parsePageRangeSpec(spec, maxPage) {
  const max = Math.max(0, Math.floor(Number(maxPage) || 0));
  if (max <= 0) return { pages: [], error: "Documento sem páginas." };
  const raw = String(spec ?? "").trim();
  if (!raw) {
    return {
      pages: Array.from({ length: max }, (_, i) => i + 1),
      error: null,
    };
  }
  const set = new Set();
  const tokens = raw.split(/[,;]+/).map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) {
    return {
      pages: Array.from({ length: max }, (_, i) => i + 1),
      error: null,
    };
  }
  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (rangeMatch) {
      let a = Number(rangeMatch[1]);
      let b = Number(rangeMatch[2]);
      if (a < 1 || b < 1 || a > max || b > max) {
        return { pages: [], error: `Intervalo "${tok}" fora de 1–${max}.` };
      }
      if (a > b) [a, b] = [b, a];
      for (let p = a; p <= b; p++) set.add(p);
      continue;
    }
    if (/^\d+$/.test(tok)) {
      const p = Number(tok);
      if (p < 1 || p > max) {
        return { pages: [], error: `Página "${tok}" fora de 1–${max}.` };
      }
      set.add(p);
      continue;
    }
    return { pages: [], error: `Trecho inválido: "${tok}". Use ex.: 1-5, 8.` };
  }
  return {
    pages: [...set].sort((a, b) => a - b),
    error: null,
  };
}

export function formatExtractedPdfText(
  entries,
  { format = "md", title = "", source = "", clean = true, alreadyStructured = false } = {}
) {
  const list = Array.isArray(entries) ? entries : [];
  const isMd = format === "md";
  const hasBlocks = list.some((e) => Array.isArray(e?.blocks));
  const prepared = hasBlocks && clean ? stitchStructuredPages(list) : list;
  const sections = [];
  let nonEmptyPages = 0;

  for (const entry of prepared) {
    let body = "";
    if (Array.isArray(entry?.blocks)) {
      body = renderStructuredBlocks(entry.blocks, { format }).trim();
    } else {
      const raw = String(entry?.text || "");
      body = (clean && !alreadyStructured ? cleanPdfText(raw) : raw).trim();
    }
    if (!body) continue;
    nonEmptyPages++;
    if (isMd) {
      sections.push(`<!-- Página ${entry.page} -->\n\n${body}`);
    } else if (prepared.length > 1) {
      sections.push(`--- Página ${entry.page} ---\n\n${body}`);
    } else {
      sections.push(body);
    }
  }

  if (!sections.length) return { text: "", nonEmptyPages: 0 };
  if (isMd) {
    const cleanTitle = String(title || "Documento").trim();
    const fm = [
      "---",
      `title: ${JSON.stringify(cleanTitle)}`,
      ...(source ? [`source: ${JSON.stringify(String(source))}`] : []),
      `pages: ${nonEmptyPages}`,
      "images: false",
      `extracted_at: ${new Date().toISOString()}`,
      "---",
      "",
      `# ${cleanTitle}`,
      "",
    ].join("\n");
    return {
      text: `${fm}\n${sections.join("\n\n")}\n`,
      nonEmptyPages,
    };
  }
  return {
    text: `${sections.join("\n\n")}\n`,
    nonEmptyPages,
  };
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
