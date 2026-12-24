/** Pure helpers for the Markdown/TXT editor: editability checks, stats, formatting, and annotation re-anchoring. */

export function isEditableKind(kind) {
  return kind === "md" || kind === "txt";
}

export function isEditableDoc(doc) {
  return Boolean(doc && isEditableKind(doc.kind) && !doc.isBuiltInGuide);
}

function normalizeFuzzyText(str) {
  return String(str ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function fuzzySubsequenceScore(text, query) {
  if (!query) return 0;
  let ti = 0;
  let qi = 0;
  let first = -1;
  let prev = -2;
  let consec = 0;
  while (ti < text.length && qi < query.length) {
    if (text[ti] === query[qi]) {
      if (first === -1) first = ti;
      if (ti === prev + 1) consec += 1;
      prev = ti;
      qi += 1;
    }
    ti += 1;
  }
  if (qi < query.length) return -1;
  const spread = prev - first + 1;
  return 120 + consec * 18 - Math.min(80, spread - query.length) - Math.min(30, first);
}

/**
 * Deduplicate and rank wikilink candidates (Vault + Estante) using lightweight fuzzy matching.
 */
export function rankWikilinkCandidates(candidates = [], query = "", { limit = 12 } = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const seen = new Map();
  for (const item of list) {
    const target = String(item?.target || item?.stem || item?.title || "").trim();
    if (!target) continue;
    const isQuote = Boolean(item?.insertText);
    const key = isQuote
      ? `quote:${normalizeFuzzyText(item.insertText).slice(0, 120)}`
      : normalizeFuzzyText(target);
    if (!key) continue;
    const prev = seen.get(key);
    if (!prev || (prev.source !== "vault" && item.source === "vault")) {
      seen.set(key, {
        target,
        label: String(item?.label || target).trim(),
        source: item?.source === "vault" ? "vault" : isQuote ? "annot" : "shelf",
        badge: String(item?.badge || (item?.source === "vault" ? "Vault" : isQuote ? "Citação" : "Estante")),
        path: String(item?.path || "").trim(),
        ...(isQuote ? { insertText: String(item.insertText) } : {}),
      });
    }
  }

  const deduped = [...seen.values()];
  const q = normalizeFuzzyText(query);
  if (!q) {
    return deduped
      .sort((a, b) => (a.source === b.source ? a.label.localeCompare(b.label, "pt-BR") : a.source === "vault" ? -1 : 1))
      .slice(0, limit);
  }

  const scored = [];
  for (const item of deduped) {
    const hayTarget = normalizeFuzzyText(item.target);
    const hayLabel = normalizeFuzzyText(item.label);
    const hayPath = normalizeFuzzyText(item.path);
    let score = -1;

    if (hayTarget === q || hayLabel === q) {
      score = 1000;
    } else if (hayTarget.startsWith(q) || hayLabel.startsWith(q)) {
      score = 700 - Math.min(100, hayTarget.length - q.length);
    } else {
      const idx = hayTarget.indexOf(q);
      const labelIdx = hayLabel.indexOf(q);
      const bestIdx = idx >= 0 ? idx : labelIdx;
      if (bestIdx >= 0) {
        const atWord = bestIdx === 0 || /[\s\-_/.]/.test((idx >= 0 ? hayTarget : hayLabel)[bestIdx - 1]);
        score = (atWord ? 560 : 420) - Math.min(80, bestIdx);
      } else {
        const sub = Math.max(
          fuzzySubsequenceScore(hayTarget, q),
          fuzzySubsequenceScore(hayLabel, q),
          hayPath ? fuzzySubsequenceScore(hayPath, q) - 40 : -1
        );
        if (sub >= 0) score = sub;
      }
    }

    if (score >= 0) {
      scored.push({ ...item, score: score + (item.source === "vault" ? 5 : 0) });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, "pt-BR"))
    .slice(0, limit);
}

export function extractEditorStats(text) {
  const src = String(text ?? "");
  const trimmed = src.trim();
  const words = trimmed ? (trimmed.match(/\S+/g) || []).length : 0;
  const chars = src.length;
  const lines = src.length ? src.replace(/\r\n?/g, "\n").split("\n").length : 1;
  return { words, chars, lines };
}

function findAllOccurrences(haystack, needle) {
  const matches = [];
  if (!needle) return matches;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) break;
    matches.push(idx);
    from = idx + 1;
  }
  return matches;
}

function buildWhitespaceNormalizedMap(text) {
  let norm = "";
  const indexMap = []; // norm index -> original index
  let inSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!inSpace) {
        norm += " ";
        indexMap.push(i);
        inSpace = true;
      }
    } else {
      norm += ch;
      indexMap.push(i);
      inSpace = false;
    }
  }
  return { norm, indexMap };
}

function findNormalizedMatch(haystack, needle, expectedPos) {
  const normNeedle = String(needle || "").replace(/\s+/g, " ").trim();
  if (!normNeedle) return null;
  const { norm, indexMap } = buildWhitespaceNormalizedMap(haystack);
  const candidates = findAllOccurrences(norm, normNeedle);
  if (!candidates.length) return null;

  let bestNormStart = candidates[0];
  let bestDist = Math.abs((indexMap[bestNormStart] ?? 0) - expectedPos);
  for (let i = 1; i < candidates.length; i++) {
    const s = candidates[i];
    const d = Math.abs((indexMap[s] ?? 0) - expectedPos);
    if (d < bestDist) {
      bestDist = d;
      bestNormStart = s;
    }
  }

  const start = indexMap[bestNormStart];
  const lastNormIdx = bestNormStart + normNeedle.length - 1;
  const end = (indexMap[lastNormIdx] ?? start) + 1;
  if (typeof start === "number" && end > start) {
    return { start, end };
  }
  return null;
}

function findFuzzyEdgeMatch(haystack, needle, expectedPos) {
  const raw = String(needle || "").trim();
  if (raw.length < 28) return null;
  const prefix = raw.slice(0, 20);
  const suffix = raw.slice(-20);
  const maxSpan = Math.max(Math.round(raw.length * 1.6), raw.length + 80);

  const starts = findAllOccurrences(haystack, prefix);
  if (!starts.length) return null;

  let best = null;
  let bestDist = Infinity;
  for (const s of starts) {
    const searchFrom = s + prefix.length;
    const searchLimit = Math.min(haystack.length, s + maxSpan);
    if (searchLimit <= searchFrom) continue;
    const windowStr = haystack.slice(searchFrom, searchLimit);
    const relEnd = windowStr.indexOf(suffix);
    if (relEnd === -1) continue;
    const end = searchFrom + relEnd + suffix.length;
    const d = Math.abs(s - expectedPos);
    if (d < bestDist) {
      bestDist = d;
      best = { start: s, end };
    }
  }
  return best;
}

/**
 * Re-anchor text highlights after a document edit without ever deleting user notes.
 * Returns updated annotations and summary stats.
 */
export function reanchorAnnotationsAfterEdit(annotations = [], newPlainText = "", oldPlainText = "") {
  const list = Array.isArray(annotations) ? annotations : [];
  const nextText = String(newPlainText ?? "");
  const oldLen = String(oldPlainText ?? "").length;
  const newLen = nextText.length;

  let unchanged = 0;
  let reanchored = 0;
  let stale = 0;

  const updated = list.map((annot) => {
    if (!annot || typeof annot !== "object") return annot;
    const quote = typeof annot.quote === "string" ? annot.quote : "";
    const hasOffsetFields =
      typeof annot.startOffset === "number" || typeof annot.endOffset === "number";

    // Leave non-quote or non-offset annotations untouched (e.g. free notes / drawings).
    if (!quote || !hasOffsetFields) {
      return { ...annot };
    }

    const prevStart = typeof annot.startOffset === "number" ? annot.startOffset : -1;
    const prevEnd = typeof annot.endOffset === "number" ? annot.endOffset : -1;

    // 1. Exact match at existing offsets.
    if (prevStart >= 0 && prevEnd > prevStart && nextText.slice(prevStart, prevEnd) === quote) {
      unchanged += 1;
      if (annot.staleAnchor) {
        return { ...annot, staleAnchor: false };
      }
      return { ...annot };
    }

    const expectedPos =
      prevStart >= 0 && oldLen > 0
        ? Math.round((prevStart / oldLen) * newLen)
        : Math.max(0, prevStart);

    // 2. Gather best exact match and best whitespace-normalized match, choosing the closest to expectedPos.
    const exactMatches = findAllOccurrences(nextText, quote);
    let bestExact = null;
    if (exactMatches.length > 0) {
      let bestStart = exactMatches[0];
      let bestDist = Math.abs(bestStart - expectedPos);
      for (let i = 1; i < exactMatches.length; i++) {
        const s = exactMatches[i];
        const d = Math.abs(s - expectedPos);
        if (d < bestDist) {
          bestDist = d;
          bestStart = s;
        }
      }
      bestExact = { start: bestStart, end: bestStart + quote.length, dist: bestDist };
    }

    const normMatch = findNormalizedMatch(nextText, quote, expectedPos);
    const bestNorm = normMatch
      ? { start: normMatch.start, end: normMatch.end, dist: Math.abs(normMatch.start - expectedPos) }
      : null;

    if (bestExact || bestNorm) {
      const winner =
        bestExact && bestNorm
          ? bestNorm.dist + 20 < bestExact.dist
            ? bestNorm
            : bestExact
          : bestExact || bestNorm;
      reanchored += 1;
      return {
        ...annot,
        startOffset: winner.start,
        endOffset: winner.end,
        staleAnchor: false,
      };
    }

    // 4. Fuzzy prefix + suffix match for longer excerpts (>= 28 chars).
    const fuzzyMatch = findFuzzyEdgeMatch(nextText, quote, expectedPos);
    if (fuzzyMatch) {
      reanchored += 1;
      return {
        ...annot,
        startOffset: fuzzyMatch.start,
        endOffset: fuzzyMatch.end,
        staleAnchor: false,
      };
    }

    // 5. Preserve annotation safely and mark anchor as changed.
    stale += 1;
    return {
      ...annot,
      startOffset: -1,
      endOffset: -1,
      staleAnchor: true,
    };
  });

  return {
    annotations: updated,
    stats: {
      total: list.length,
      unchanged,
      reanchored,
      stale,
    },
  };
}

function prefixSelectedLines(text, from, to, prefix) {
  const lineStart = text.lastIndexOf("\n", Math.max(0, from - 1)) + 1;
  const lineEndRaw = text.indexOf("\n", to);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const nextLines = lines.map((line) => `${prefix}${line}`);
  const replacement = nextLines.join("\n");
  const nextText = text.slice(0, lineStart) + replacement + text.slice(lineEnd);
  return {
    text: nextText,
    selectionFrom: lineStart,
    selectionTo: lineStart + replacement.length,
  };
}

export function applyMarkdownFormat(text, from, to, action) {
  const src = String(text ?? "");
  const start = Math.max(0, Math.min(src.length, Number(from) || 0));
  const end = Math.max(start, Math.min(src.length, Number(to) || 0));
  const selected = src.slice(start, end);

  const wrap = (open, close, placeholder) => {
    const inner = selected || placeholder;
    const inserted = `${open}${inner}${close}`;
    const nextText = src.slice(0, start) + inserted + src.slice(end);
    return {
      text: nextText,
      selectionFrom: start + open.length,
      selectionTo: start + open.length + inner.length,
    };
  };

  switch (action) {
    case "bold":
      return wrap("**", "**", "negrito");
    case "italic":
      return wrap("*", "*", "itálico");
    case "strike":
      return wrap("~~", "~~", "tachado");
    case "highlight":
      return wrap("==", "==", "destaque");
    case "inlinecode":
      return wrap("`", "`", "código");
    case "wikilink":
      return wrap("[[", "]]", "Nota");
    case "footnote": {
      let maxNum = 0;
      for (const m of src.matchAll(/\[\^(\d+)\]/g)) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
      const nextNum = maxNum + 1;
      const ref = `[^${nextNum}]`;
      const before = src.slice(0, start) + ref + src.slice(end);
      const defPrefix = before.length === 0 ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      const defHead = `${ref}: `;
      const defPlaceholder = "Nota de rodapé";
      const nextText = `${before}${defPrefix}${defHead}${defPlaceholder}`;
      const selFrom = before.length + defPrefix.length + defHead.length;
      return {
        text: nextText,
        selectionFrom: selFrom,
        selectionTo: selFrom + defPlaceholder.length,
      };
    }
    case "link": {
      const label = selected || "texto";
      const tail = "](https://)";
      const inserted = `[${label}${tail}`;
      const nextText = src.slice(0, start) + inserted + src.slice(end);
      if (selected) {
        const urlStart = start + label.length + 3;
        return {
          text: nextText,
          selectionFrom: urlStart,
          selectionTo: urlStart + 8,
        };
      }
      return {
        text: nextText,
        selectionFrom: start + 1,
        selectionTo: start + 1 + label.length,
      };
    }
    case "heading": {
      const lineStart = src.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const lineEndRaw = src.indexOf("\n", end);
      const lineEnd = lineEndRaw === -1 ? src.length : lineEndRaw;
      const line = src.slice(lineStart, lineEnd);
      const m = line.match(/^(#{1,6})\s+/);
      let nextLine;
      if (!m) {
        nextLine = `## ${line || "Título"}`;
      } else if (m[1].length < 4) {
        nextLine = `#${line}`;
      } else {
        nextLine = line.replace(/^#{1,6}\s+/, "");
      }
      const nextText = src.slice(0, lineStart) + nextLine + src.slice(lineEnd);
      return {
        text: nextText,
        selectionFrom: lineStart + nextLine.length,
        selectionTo: lineStart + nextLine.length,
      };
    }
    case "list":
      return prefixSelectedLines(src, start, end, "- ");
    case "ol": {
      const lineStart = src.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const lineEndRaw = src.indexOf("\n", end);
      const lineEnd = lineEndRaw === -1 ? src.length : lineEndRaw;
      const block = src.slice(lineStart, lineEnd);
      const numbered = block
        .split("\n")
        .map((line, idx) => `${idx + 1}. ${line}`)
        .join("\n");
      const nextText = src.slice(0, lineStart) + numbered + src.slice(lineEnd);
      return {
        text: nextText,
        selectionFrom: lineStart,
        selectionTo: lineStart + numbered.length,
      };
    }
    case "task":
      return prefixSelectedLines(src, start, end, "- [ ] ");
    case "quote":
      return prefixSelectedLines(src, start, end, "> ");
    case "hr": {
      const prefix = start > 0 && src[start - 1] !== "\n" ? "\n\n" : start > 0 ? "\n" : "";
      const suffix = end < src.length && src[end] !== "\n" ? "\n\n" : "\n";
      const inserted = `${prefix}---${suffix}`;
      const nextText = src.slice(0, start) + inserted + src.slice(end);
      const cursor = start + inserted.length;
      return {
        text: nextText,
        selectionFrom: cursor,
        selectionTo: cursor,
      };
    }
    case "callout": {
      const inner = selected || "Escreva aqui…";
      const prefix = start > 0 && src[start - 1] !== "\n" ? "\n" : "";
      const suffix = end < src.length && src[end] !== "\n" ? "\n" : "";
      const head = "> [!note] Nota\n> ";
      const body = inner.split("\n").join("\n> ");
      const inserted = `${prefix}${head}${body}${suffix}`;
      const nextText = src.slice(0, start) + inserted + src.slice(end);
      const selFrom = start + prefix.length + head.length;
      return {
        text: nextText,
        selectionFrom: selFrom,
        selectionTo: selFrom + body.length,
      };
    }
    case "details": {
      const inner = selected || "Conteúdo recolhido";
      const prefix = start > 0 && src[start - 1] !== "\n" ? "\n" : "";
      const suffix = end < src.length && src[end] !== "\n" ? "\n" : "";
      const open = "<details>\n<summary>Título</summary>\n\n";
      const close = "\n</details>";
      const inserted = `${prefix}${open}${inner}${close}${suffix}`;
      const nextText = src.slice(0, start) + inserted + src.slice(end);
      const selFrom = start + prefix.length + open.length;
      return {
        text: nextText,
        selectionFrom: selFrom,
        selectionTo: selFrom + inner.length,
      };
    }
    case "math": {
      const inner = selected || "E = mc^2";
      const prefix = start > 0 && src[start - 1] !== "\n" ? "\n" : "";
      const suffix = end < src.length && src[end] !== "\n" ? "\n" : "";
      const open = "$$\n";
      const close = "\n$$";
      const inserted = `${prefix}${open}${inner}${close}${suffix}`;
      const nextText = src.slice(0, start) + inserted + src.slice(end);
      const selFrom = start + prefix.length + open.length;
      return {
        text: nextText,
        selectionFrom: selFrom,
        selectionTo: selFrom + inner.length,
      };
    }
    case "codeblock": {
      const inner = selected || "código";
      const open = "```\n";
      const close = "\n```";
      const prefix = start > 0 && src[start - 1] !== "\n" ? "\n" : "";
      const suffix = end < src.length && src[end] !== "\n" ? "\n" : "";
      const inserted = `${prefix}${open}${inner}${close}${suffix}`;
      const nextText = src.slice(0, start) + inserted + src.slice(end);
      const selFrom = start + prefix.length + open.length;
      return {
        text: nextText,
        selectionFrom: selFrom,
        selectionTo: selFrom + inner.length,
      };
    }
    case "table":
      return insertMarkdownBlock(src, start, end, buildMarkdownTable(3, 3), { selectText: "Coluna 1" });
    case "mermaid":
      return insertMarkdownBlock(src, start, end, buildMermaidBlock("flowchart"));
    default:
      return { text: src, selectionFrom: start, selectionTo: end };
  }
}

export const MERMAID_TEMPLATES = [
  {
    id: "flowchart",
    label: "Fluxograma",
    description: "Etapas e decisões com cantos suaves",
    code: [
      "flowchart TD",
      "    A([Início]) --> B{Decisão?}",
      "    B -->|Sim| C(Resultado A)",
      "    B -->|Não| D(Resultado B)",
    ].join("\n"),
  },
  {
    id: "handdrawn",
    label: "Desenhado à mão",
    description: "Traço de caderno e rascunho leve",
    code: [
      "---",
      "config:",
      "  look: handDrawn",
      "  handDrawnSeed: 42",
      "---",
      "flowchart TD",
      "    A([Ideia]) --> B(Rascunho)",
      "    B --> C{Ficou bom?}",
      "    C -->|Sim| D([Publicar])",
      "    C -->|Ajustar| B",
    ].join("\n"),
  },
  {
    id: "semantic",
    label: "Fluxograma semântico",
    description: "Cores por significado (entrada, alerta, concluído)",
    code: [
      "flowchart LR",
      "    A([Entrada]):::inicio --> B(Em análise):::etapa",
      "    B --> C{Aprovado?}:::decisao",
      "    C -->|Sim| D([Concluído]):::ok",
      "    C -->|Revisar| B",
      "    classDef inicio fill:#eaf4ef,stroke:#1d865a,color:#173d2d,stroke-width:1.2px",
      "    classDef etapa fill:#f3f1eb,stroke:#9aa2b0,color:#2b3036,stroke-width:1.2px",
      "    classDef decisao fill:#f8f0df,stroke:#c78336,color:#4a3518,stroke-width:1.2px",
      "    classDef ok fill:#dff3ea,stroke:#1d865a,color:#123828,stroke-width:1.2px",
    ].join("\n"),
  },
  {
    id: "blueprint",
    label: "Blueprint técnico",
    description: "Visual esquemático para arquitetura e fluxos",
    code: [
      "flowchart LR",
      "    A([Cliente]):::bp --> B(API):::bp",
      "    B --> C[(Banco)]:::bpDb",
      "    B -.-> D(Cache):::bpSoft",
      "    classDef bp fill:#e8f0f7,stroke:#3c6e96,color:#1e3a52,stroke-width:1.2px",
      "    classDef bpDb fill:#dde9f4,stroke:#2f5c80,color:#183044,stroke-width:1.2px",
      "    classDef bpSoft fill:#f2f6fa,stroke:#769bb8,color:#2c4861,stroke-width:1.1px,stroke-dasharray:4 3",
    ].join("\n"),
  },
  {
    id: "sequence",
    label: "Sequência",
    description: "Troca de mensagens entre participantes",
    code: [
      "sequenceDiagram",
      "    participant A as Pessoa A",
      "    participant B as Pessoa B",
      "    A->>B: Pergunta",
      "    B-->>A: Resposta",
    ].join("\n"),
  },
  {
    id: "mindmap",
    label: "Mapa mental",
    description: "Ideia central com ramificações",
    code: [
      "mindmap",
      "  root((Tema central))",
      "    Ideia 1",
      "      Detalhe A",
      "      Detalhe B",
      "    Ideia 2",
      "      Detalhe C",
    ].join("\n"),
  },
  {
    id: "timeline",
    label: "Linha do tempo",
    description: "Eventos em ordem cronológica",
    code: [
      "timeline",
      "    title Linha do tempo",
      "    2024 : Etapa inicial",
      "    2025 : Desenvolvimento",
      "    2026 : Conclusão",
    ].join("\n"),
  },
  {
    id: "pie",
    label: "Gráfico de pizza",
    description: "Proporções e percentuais",
    code: [
      "pie showData",
      "    title Distribuição",
      '    "Categoria A" : 45',
      '    "Categoria B" : 35',
      '    "Categoria C" : 20',
    ].join("\n"),
  },
  {
    id: "state",
    label: "Estados",
    description: "Transições entre fases de um processo",
    code: [
      "stateDiagram-v2",
      "    [*] --> Rascunho",
      "    Rascunho --> Revisão",
      "    Revisão --> Publicado",
      "    Publicado --> [*]",
    ].join("\n"),
  },
  {
    id: "er",
    label: "Entidades e relações",
    description: "Estrutura de dados e vínculos",
    code: [
      "erDiagram",
      "    LEITOR ||--o{ NOTA : escreve",
      "    LIVRO ||--o{ NOTA : recebe",
    ].join("\n"),
  },
];

export function buildMarkdownTable(rows = 3, cols = 3) {
  const safeRows = Math.max(1, Math.min(20, Math.round(Number(rows) || 3)));
  const safeCols = Math.max(1, Math.min(10, Math.round(Number(cols) || 3)));
  const headers = Array.from({ length: safeCols }, (_, i) => `Coluna ${i + 1}`);
  const sep = Array.from({ length: safeCols }, () => "---");
  const emptyRow = Array.from({ length: safeCols }, () => " ");
  const lines = [
    `| ${headers.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...Array.from({ length: safeRows }, () => `| ${emptyRow.join(" | ")} |`),
  ];
  return lines.join("\n");
}

export function buildMermaidBlock(templateId = "flowchart") {
  const tpl = MERMAID_TEMPLATES.find((t) => t.id === templateId) || MERMAID_TEMPLATES[0];
  return `\`\`\`mermaid\n${tpl.code}\n\`\`\``;
}

export function insertMarkdownBlock(text, from, to, blockText, { selectText = "" } = {}) {
  const src = String(text ?? "");
  const start = Math.max(0, Math.min(src.length, Number(from) || 0));
  const end = Math.max(start, Math.min(src.length, Number(to) || 0));
  const block = String(blockText ?? "");

  const prefix =
    start === 0
      ? ""
      : src.slice(0, start).endsWith("\n\n")
        ? ""
        : src[start - 1] === "\n"
          ? "\n"
          : "\n\n";
  const suffix =
    end === src.length
      ? ""
      : src.slice(end).startsWith("\n\n")
        ? ""
        : src[end] === "\n"
          ? "\n"
          : "\n\n";

  const inserted = `${prefix}${block}${suffix}`;
  const nextText = src.slice(0, start) + inserted + src.slice(end);
  const blockStart = start + prefix.length;

  if (selectText) {
    const rel = block.indexOf(selectText);
    if (rel >= 0) {
      return {
        text: nextText,
        selectionFrom: blockStart + rel,
        selectionTo: blockStart + rel + selectText.length,
      };
    }
  }
  const cursor = blockStart + block.length;
  return {
    text: nextText,
    selectionFrom: cursor,
    selectionTo: cursor,
  };
}
