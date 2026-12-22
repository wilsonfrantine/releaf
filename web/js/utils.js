/** DOM and formatting helpers for Releaf. */

export const $ = (id) => document.getElementById(id);

export const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

export const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));

export function fmtSize(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${idx && value < 10 ? value.toFixed(1) : Math.round(value)} ${units[idx]}`;
}

export function cleanName(str, fallback = "documento") {
  return (
    (str || "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "")
      .slice(0, 100) || fallback
  );
}

export function pdfFilename(name, fallback = "documento") {
  const cleaned = cleanName(name, fallback);
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
}

export function fileStem(name) {
  return (name || "documento").replace(/\.(pdf|epub|md|markdown|txt)$/i, "");
}

export function fillTemplate(template, seg, index, total, bookName) {
  const pad = String(index).padStart(Math.max(2, String(total).length), "0");
  return template.replace(
    /\{(stem|index|name|start|end|pages)\}/g,
    (_, key) =>
      ({
        stem: fileStem(bookName),
        index: pad,
        name: seg.name,
        start: seg.start,
        end: seg.end,
        pages: seg.end - seg.start + 1,
      }[key])
  );
}

export function downloadBytes(bytesOrBlob, name) {
  const blob = bytesOrBlob instanceof Blob ? bytesOrBlob : new Blob([bytesOrBlob], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function downloadText(text, filename, mime = "text/markdown;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function uid() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const WINANSI_MAP = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u2013": "-",
  "\u2014": "--",
  "\u2212": "-",
  "\u2026": "...",
  "\u2022": "*",
  "\u00A0": " ",
  "\u2192": "->",
  "\u2190": "<-",
  "\u2194": "<->",
  "\u21D2": "=>",
  "\u21D0": "<=",
  "\u2191": "^",
  "\u2193": "v",
  "\u2264": "<=",
  "\u2265": ">=",
  "\u2260": "!=",
  "\u2248": "~",
  "\u221E": "inf",
  "\u2211": "sum",
  "\u221A": "sqrt",
  "\u2206": "Delta",
  "\u0394": "Delta",
  "\u03B1": "alpha",
  "\u03B2": "beta",
  "\u03B3": "gamma",
  "\u03BC": "u",
  "\u00B5": "u",
  "\u03C0": "pi",
  "\u03C3": "sigma",
  "\u03BB": "lambda",
  "\u03B8": "theta",
  "\u03A9": "Omega",
  "\u2713": "[x]",
  "\u2714": "[x]",
  "\u2717": "[ ]",
  "\u2715": "[ ]",
};

export function toWinAnsi(str) {
  return String(str || "")
    .replace(
      /[\u2018\u2019\u201C\u201D\u2013\u2014\u2212\u2026\u2022\u00A0\u2192\u2190\u2194\u21D2\u21D0\u2191\u2193\u2264\u2265\u2260\u2248\u221E\u2211\u221A\u2206\u0394\u03B1\u03B2\u03B3\u03BC\u00B5\u03C0\u03C3\u03BB\u03B8\u03A9\u2713\u2714\u2717\u2715]/g,
      (ch) => WINANSI_MAP[ch] || " "
    )
    .replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, " ");
}

let toastTimer = null;

export function toast(msg, duration = 4800, opts = null) {
  const node = $("toast");
  if (!node) return;
  if (opts?.actionLabel && typeof opts.onAction === "function") {
    node.replaceChildren();
    node.appendChild(el("span", "toast-msg", msg));
    const btn = el("button", "toast-action", opts.actionLabel);
    btn.type = "button";
    btn.onclick = () => {
      hideToast();
      opts.onAction();
    };
    node.appendChild(btn);
    node.classList.add("has-action");
  } else {
    node.classList.remove("has-action");
    node.textContent = msg;
  }
  node.hidden = false;
  clearTimeout(toastTimer);
  if (duration > 0) {
    toastTimer = setTimeout(() => {
      node.hidden = true;
      node.classList.remove("has-action");
    }, duration);
  }
}

export function hideToast() {
  const node = $("toast");
  if (!node) return;
  clearTimeout(toastTimer);
  node.hidden = true;
  node.classList.remove("has-action");
}

export function debounce(fn, wait = 120) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

let loaderDepth = 0;
let loaderTimer = null;

export function showAppLoader(label = "Carregando…", delayMs = 120) {
  loaderDepth++;
  const textNode = $("appLoaderText");
  if (textNode) textNode.textContent = label;
  const node = $("appLoader");
  if (!node || !node.hidden) return;
  clearTimeout(loaderTimer);
  const reveal = () => {
    if (loaderDepth <= 0) return;
    node.hidden = false;
    requestAnimationFrame(() => node.classList.add("is-visible"));
  };
  if (delayMs <= 0) {
    reveal();
  } else {
    loaderTimer = setTimeout(reveal, delayMs);
  }
}

export function hideAppLoader(force = false) {
  loaderDepth = force ? 0 : Math.max(0, loaderDepth - 1);
  if (loaderDepth > 0) return;
  clearTimeout(loaderTimer);
  const node = $("appLoader");
  if (!node) return;
  node.classList.remove("is-visible");
  node.hidden = true;
}

export function cleanPdfText(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/\u00AD/g, "")
    .replace(/\n[ \t]*\n+/g, "\u0000PARA\u0000")
    .replace(/([\p{L}])[\u2010-][ \t]*\n[ \t]*([\p{Ll}])/gu, "$1$2")
    .replace(/\n([ \t]*(?:[-•*]|\d+[.)])[ \t]+)/g, "\u0000LIST\u0000$1")
    .replace(/[ \t]*\n[ \t]*/g, " ")
    .replace(/\u0000LIST\u0000/g, "\n")
    .replace(/\u0000PARA\u0000/g, "\n\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .trim();
}

const FRIENDLY_ERROR_DEFAULTS = {
  open: "Não conseguimos abrir este arquivo. Ele pode estar danificado ou em um formato que ainda não suportamos.",
  export: "Não conseguimos gerar o arquivo agora. Tente novamente em instantes.",
  "process-pdf": "Não conseguimos concluir a edição deste PDF agora. Tente novamente em instantes.",
  "backup-export": "Não conseguimos gerar o backup agora. Tente novamente em instantes.",
  "backup-import": "Não conseguimos ler este backup. Verifique se o arquivo .json ou .zip está íntegro.",
  "cloud-download": "Não conseguimos baixar este arquivo da nuvem agora. Tente novamente em instantes.",
  "engine-download": "Não conseguimos baixar o recurso de edição offline agora. Verifique sua conexão e tente novamente.",
  translate: "Não conseguimos traduzir este trecho agora. Verifique sua conexão e tente novamente.",
  define: "Não conseguimos consultar a definição agora. Verifique sua conexão e tente novamente.",
  generic: "Algo não saiu como esperado. Tente novamente em instantes.",
};

/** Translate raw technical errors into calm, human-friendly Portuguese copy. */
export function friendlyErrorMessage(err, context = "generic") {
  const name = String(err?.name || "");
  const raw = String(err?.message || err || "");
  const lower = `${name} ${raw}`.toLowerCase();

  if (err?.isUserFriendly && raw.trim()) {
    return raw.trim();
  }
  if (/quotaexceeded|out of memory|memory access out of bounds|insufficient|espaço insuficiente/.test(lower)) {
    return "Faltou espaço ou memória neste aparelho para concluir a ação. Tente liberar espaço nas configurações.";
  }
  if (/notallowederror|permission|permissão/.test(lower)) {
    return "O navegador não liberou acesso ao arquivo. Tente novamente e confirme a permissão.";
  }
  if (/password|senha/.test(lower) && context === "open") {
    return "Este arquivo está protegido por senha. Informe a senha para abri-lo.";
  }
  if (/failed to fetch|networkerror|load failed|err_internet|offline|network/.test(lower)) {
    if (context === "translate") return "Parece que você está sem internet para traduzir agora.";
    if (context === "define") return "Parece que você está sem internet para consultar definições agora.";
    if (context === "engine-download") return "Sem conexão com a internet para baixar o recurso offline agora.";
    return "Parece que você está sem conexão no momento. Tente novamente quando voltar online.";
  }
  if (/timeout|timed out|aborterror/.test(lower)) {
    return "A operação demorou mais do que o esperado. Tente novamente em instantes.";
  }
  if (
    context === "open" &&
    /invalidpdf|corrupt|not a valid|end of data|bad zip|central directory|unexpected|missing pdf/.test(lower)
  ) {
    return "Não conseguimos ler este arquivo — ele parece estar incompleto ou danificado.";
  }
  if (context === "backup-import" && /json|zip|corrupt|invalid|inválid|unexpected token/.test(lower)) {
    return "Este arquivo não parece ser um backup válido do Releaf.";
  }
  return FRIENDLY_ERROR_DEFAULTS[context] || FRIENDLY_ERROR_DEFAULTS.generic;
}

/** Log the full technical error to console and return a calm user-facing message. */
export function reportFriendlyError(context, err) {
  console.error(`[Releaf:${context}]`, err);
  return friendlyErrorMessage(err, context);
}

const UTILITY_DOC_RE =
  /\b(boleto|fatura|nota[_\s-]?fiscal|nf-?e|nfs-?e|danfe|holerite|contracheque|recibo|comprovante|extrato|darf|guia|protocolo|declaracao|declara[cç][aã]o|certidao|certid[aã]o|procuracao|procura[cç][aã]o|rg|cpf|cnh|passaporte|passagem|voucher|embarque|ingresso|atestado|laudo|exame|receita)\b/i;

const ARTICLE_DOC_RE =
  /\b(artigo|article|paper|preprint|arxiv|doi|estudo|study|ensaio|essay|apostila|resumo|summary|notas?|notes?|relatorio|report|whitepaper|revisao|review|monografia|tcc|dissertacao|tese|aula|curso|guia|tutorial|manual|documentacao|docs|readme|spec|especificacao)\b/i;

export const VALID_DOC_CATEGORIES = ["reading", "article", "document"];

/**
 * Lightweight 100% local heuristic to distinguish long-form reading ("reading"),
 * articles/study notes ("article"), and short everyday/utility documents ("document").
 */
export function classifyDocumentProfile({
  kind = "pdf",
  name = "",
  title = "",
  pageCount = 1,
  hasOutline = false,
} = {}) {
  const k = String(kind || "pdf").toLowerCase();
  const label = `${title || ""} ${name || ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\-.]+/g, " ")
    .toLowerCase();

  if (k === "epub") return "reading";
  const pages = Number(pageCount) || 1;
  if (UTILITY_DOC_RE.test(label) && pages < 20) {
    return "document";
  }
  if (k === "md") return "article";
  if (k === "txt") {
    if (pages >= 20) return "reading";
    if (pages >= 2) return "article";
    return "document";
  }
  if (pages >= 40) return "reading";
  if (ARTICLE_DOC_RE.test(label) && pages >= 2) return "article";
  if (hasOutline && pages >= 20) return "reading";
  if (pages >= 4) return "article";
  return "document";
}

/** Resolve effective profile honoring user manual override when present. */
export function resolveDocumentProfile(item) {
  if (!item) return "document";
  if (VALID_DOC_CATEGORIES.includes(item.docCategory)) {
    return item.docCategory;
  }
  return classifyDocumentProfile({
    kind: item.kind,
    name: item.name,
    title: item.title,
    pageCount: item.pageCount,
    hasOutline: Boolean(item.hasOutline),
  });
}

/** Curated Releaf-voiced greetings for the Home screen. */
export const HOME_GREETINGS_SHELF = [
  "Que bom te ver de novo. Qual folha vamos virar hoje?",
  "Um respiro do barulho lá fora.",
  "Sua estante guardou o lugar.",
  "Entre uma coisa e outra, uma boa página.",
  "Menos telas gritando, mais tempo para ler.",
  "Seu ritmo, suas notas, sem pressa.",
  "De volta às suas páginas.",
  "Abra uma página e respire.",
];

export const HOME_GREETINGS_EMPTY = [
  "Um lugar mais calmo para ler na tela.",
  "Menos ruído, mais leitura.",
  "Sua primeira folha começa aqui.",
];

/** Pick an editorial greeting phrase for the Home screen. */
export function pickHomeGreeting({ hasItems = false, rng = Math.random } = {}) {
  const pool = hasItems ? HOME_GREETINGS_SHELF : HOME_GREETINGS_EMPTY;
  const r = Number(rng());
  const idx = Number.isFinite(r) ? Math.floor(clamp(r, 0, 0.999999) * pool.length) : 0;
  return pool[idx] || pool[0];
}

export const WELCOME_GUIDE_MARKDOWN = `# Bem-vindo ao Releaf

Um espaço calmo para ler no seu ritmo — **100% no seu aparelho**, offline e sem conta obrigatória.

Toque nos botões abaixo para ver onde cada painel mora.

---

## 1. Barra superior e painel lateral

- A **barra superior** some ao rolar para baixo e volta ao rolar um pouco para cima. Quer deixá-la fixa? Use \`Fixar barra\` no topo ou no menu \`⋮\`.
  - [Mostrar barra superior](#releaf-action-topbar)
- O **painel lateral** guarda **Sumário**, **Anotações** e **Favoritos**. Abra pelo ícone no canto superior esquerdo ou pela tecla \`[\`.
  - [Abrir painel lateral](#releaf-action-sidebar)

---

## 2. Aparência e conforto (\`Aa\`)

Em \`Aa\` você escolhe o tema da página (*Original*, *Sépia*, *Escuro*, *Noturno*) e o contraste da letra. Em **EPUB, MD e TXT** também ajusta fonte, tamanho e paginação; em **PDF**, zoom, disposição e rotação.

[Abrir painel Aa](#releaf-action-appearance)

---

## 3. Selecionar e destacar por cor

Experimente **selecionar esta frase agora**: a barra rápida de seleção aparece com as cores de destaque, comentário, tradução e busca.

🟡 **Essencial** · 🟢 **Conceito** · 🔵 **Citação** · 🔴 **Dúvida** · 🟣 **Conexão**

> Em **PDF**, o botão \`Anotar\` (\`A\`) libera ainda caneta livre e formas geométricas.

---

## 4. Mais ações no menu \`⋮\`

O menu \`⋮\` reúne \`Tela cheia\` (\`F\`), \`Marcar página\` (\`B\`), \`Imprimir\`, \`Exportar e compartilhar…\` e, quando você abre um **PDF**, ferramentas de páginas (*Extrair*, *Dividir* e *Juntar*). No computador, \`⌘K\` também abre qualquer comando na hora.

[Abrir menu ⋮](#releaf-action-more)

---

Pronto para seus próprios arquivos? Volte à **Estante** — e, se quiser sincronizar notas entre aparelhos, use o ícone da nuvem no topo.

[Voltar para a Estante](#releaf-action-home)
`;
