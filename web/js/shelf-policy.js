/**
 * Política pura (sem DOM/IndexedDB) da Estante x Recentes.
 *
 * Modelo:
 * - Estante = itens com `inShelf !== false` (registros antigos, sem o campo, contam como guardados).
 * - Recentes = memória dos últimos trabalhos (por `lastOpenedAt`); um item pode estar nos dois lugares.
 * - Itens fora da estante expiram (30 itens e 60 dias), exceto os que o usuário "engajou".
 */

export const RECENTS_MAX_ITEMS = 30;
export const RECENTS_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

/** Registros legados (sem `inShelf`) pertencem à estante. */
export function isInShelf(item) {
  return !item || item.inShelf !== false;
}

/** O usuário produziu algo neste item (notas, destaques ou fichamento)? */
export function hasUserContent(item) {
  if (!item) return false;
  return Number(item.annotCount || 0) > 0 || Boolean(String(item.docNote || "").trim());
}

/** Fora da estante, mas engajado (notas/fichamento ou fixado offline) → deve ser guardado. */
export function shouldAutoPromote(item) {
  if (!item || isInShelf(item) || item.shelfPromoteDeclined) return false;
  return hasUserContent(item) || Boolean(item.hasFile && item.pinned);
}

/** Devolve o item promovido para a estante (ou null se não for o caso). */
export function applyAutoPromotion(item, now = Date.now()) {
  if (!shouldAutoPromote(item)) return null;
  return { ...item, inShelf: true, inShelfUpdatedAt: now };
}

/** Define explicitamente o estado de estante (ação do usuário), carimbando a data. */
export function withShelfState(item, inShelf, now = Date.now()) {
  return { ...item, inShelf: Boolean(inShelf), inShelfUpdatedAt: now };
}

/** Estado de estante para um registro novo, conforme a preferência de Recentes. */
export function initialShelfState({ showRecents = false, now = Date.now() } = {}) {
  return { inShelf: !showRecents, inShelfUpdatedAt: now };
}

/** Despejo de cópias offline: primeiro fora da estante, depois estante; mais antigos primeiro. */
export function sortEvictionCandidates(items = []) {
  return [...items].sort((a, b) => {
    const shelfDiff = Number(isInShelf(a)) - Number(isInShelf(b));
    if (shelfDiff !== 0) return shelfDiff;
    return (a.lastOpenedAt || 0) - (b.lastOpenedAt || 0);
  });
}

/** Só itens da estante entram no envio automático para a nuvem. */
export function allowsAutoCloudUpload(item) {
  return isInShelf(item);
}

/**
 * Decide o que fazer com itens fora da estante:
 * - `expire`: sair dos Recentes (apagar registro + cópia local, sem tombstone de sincronização).
 * - `promote`: engajados que seriam expirados → vão para a estante.
 */
export function selectRecentsMaintenance(
  items = [],
  {
    now = Date.now(),
    maxItems = RECENTS_MAX_ITEMS,
    maxAgeMs = RECENTS_MAX_AGE_MS,
    protectKey = null,
  } = {},
) {
  const expire = [];
  const promote = [];
  const outside = (Array.isArray(items) ? items : [])
    .filter((it) => it?.key && !isInShelf(it))
    .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));

  outside.forEach((item, idx) => {
    if (protectKey && item.key === protectKey) return;
    if (shouldAutoPromote(item)) {
      promote.push(applyAutoPromotion(item, now));
      return;
    }
    // Engajado, mas o usuário recusou a promoção: não promove, porém nunca expira.
    if (hasUserContent(item) || (item.hasFile && item.pinned)) return;
    const tooMany = idx >= maxItems;
    const tooOld = now - Number(item.lastOpenedAt || 0) > maxAgeMs;
    if (tooMany || tooOld) expire.push(item);
  });
  return { expire, promote };
}

/**
 * Mescla o estado de estante entre local e remoto: vence a mudança mais recente.
 * Empate → fica na estante (mais seguro: nada some). Lado sem o campo não interfere.
 */
export function mergeShelfState(cur, inc) {
  const curHas = cur && typeof cur.inShelf === "boolean";
  const incHas = inc && typeof inc.inShelf === "boolean";
  if (!curHas && !incHas) return {};
  if (!incHas) return pickShelf(cur);
  if (!curHas) return pickShelf(inc);
  const curTs = Number(cur.inShelfUpdatedAt || 0);
  const incTs = Number(inc.inShelfUpdatedAt || 0);
  if (incTs > curTs) return pickShelf(inc);
  if (curTs > incTs) return pickShelf(cur);
  return { inShelf: cur.inShelf || inc.inShelf, inShelfUpdatedAt: curTs };
}

function pickShelf(src) {
  return { inShelf: Boolean(src.inShelf), inShelfUpdatedAt: Number(src.inShelfUpdatedAt || 0) };
}

/** Mescla a categoria escolhida manualmente (`docCategory`): vence a escolha de usuário mais recente. */
export function mergeUserCategory(cur, inc) {
  const isUser = (x) =>
    x?.docCategorySource === "user" &&
    (x.docCategory === "reading" || x.docCategory === "article" || x.docCategory === "document");
  const curUser = isUser(cur);
  const incUser = isUser(inc);
  if (!incUser) return {};
  if (!curUser) return pickCategory(inc);
  return Number(inc.docCategoryUpdatedAt || 0) > Number(cur.docCategoryUpdatedAt || 0)
    ? pickCategory(inc)
    : {};
}

function pickCategory(src) {
  return {
    docCategory: src.docCategory,
    docCategorySource: "user",
    docCategoryUpdatedAt: Number(src.docCategoryUpdatedAt || 0),
  };
}

/**
 * Seleciona os itens para a faixa compacta de Recentes (ordenada por `lastOpenedAt`).
 * Inclui tanto itens da estante quanto itens fora dela (memória dos últimos trabalhos).
 */
export function selectRecentsStripItems(items = [], { limit = 10 } = {}) {
  const list = Array.isArray(items) ? items : [];
  return [...list]
    .filter((it) => it?.key)
    .sort((a, b) => Number(b.lastOpenedAt || 0) - Number(a.lastOpenedAt || 0))
    .slice(0, Math.max(0, limit));
}

/**
 * Separa itens em Estante vs. Recentes fora da estante.
 * Quando `showRecents` está desligado, toda a lista vai para a Estante (comportamento clássico).
 */
export function partitionShelfAndRecents(items = [], { showRecents = true } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!showRecents) {
    return { shelfItems: list, recentsOnly: [] };
  }
  const shelfItems = [];
  const recentsOnly = [];
  for (const item of list) {
    if (!item) continue;
    if (isInShelf(item)) shelfItems.push(item);
    else recentsOnly.push(item);
  }
  return { shelfItems, recentsOnly };
}

const SHELF_UTILITY_NAME_RE =
  /\b(boleto|fatura|nota[_\s-]?fiscal|nf-?e|nfs-?e|danfe|holerite|contracheque|recibo|comprovante|extrato|darf|guia|protocolo|declaracao|certidao|procuracao|rg|cpf|cnh|passaporte|passagem|voucher|embarque|ingresso|atestado|laudo|exame|receita)\b/i;

const SHELF_READING_NAME_RE =
  /\b(livro|book|manual|apostila|artigo|paper|tese|dissertacao|thesis|dissertation|capitulo|chapter|handbook|ensaio|essay|revista|edicao|edition|isbn|doi|monografia|romance)\b/i;

export const SHELF_SUGGEST_THRESHOLD = 0.55;

/**
 * Pontuação leve 100% local (Camada 1) para sugerir se um arquivo recente
 * merece ser guardado na estante. Não lê o conteúdo do documento.
 */
export function scoreShelfCandidate(item) {
  if (!item) return { suggest: false, confidence: 0, reasons: [] };

  const kind = String(item.kind || "pdf").toLowerCase();
  const pages = Math.max(1, Number(item.pageCount || 1));
  const size = Math.max(0, Number(item.size || 0));
  const hasOutline = Boolean(item.hasOutline);
  const label = `${item.title || ""} ${item.name || ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\-.]+/g, " ")
    .toLowerCase();

  let score = 0;
  const reasons = [];

  if (kind === "epub") {
    score += 0.6;
    reasons.push("formato de livro (EPUB)");
  } else if ((kind === "md" || kind === "txt") && pages >= 2) {
    score += 0.35;
    reasons.push("texto estruturado com várias páginas");
  }

  if (pages >= 30) {
    score += 0.48;
    reasons.push("leitura longa (30+ páginas)");
  } else if (pages >= 12) {
    score += 0.35;
    reasons.push("múltiplas páginas (12+)");
  } else if (pages >= 8) {
    score += 0.25;
    reasons.push("8+ páginas");
  } else if (pages >= 4) {
    score += 0.1;
  } else if (kind === "pdf" && pages === 1) {
    score -= 0.25;
    reasons.push("PDF de 1 página");
  }

  if (hasOutline) {
    score += 0.25;
    reasons.push("possui sumário");
  }

  if (size >= 2 * 1024 * 1024) {
    score += 0.1;
  } else if (kind === "pdf" && size > 0 && size < 80 * 1024 && pages <= 2) {
    score -= 0.1;
  }

  if (SHELF_UTILITY_NAME_RE.test(label) && pages < 20) {
    score -= 0.65;
    reasons.push("parece documento utilitário");
  } else if (SHELF_READING_NAME_RE.test(label)) {
    score += 0.25;
    reasons.push("título sugere leitura ou estudo");
  }

  const confidence = Math.max(0, Math.min(1, Number(score.toFixed(2))));
  return {
    suggest: confidence >= SHELF_SUGGEST_THRESHOLD,
    confidence,
    reasons,
  };
}

/**
 * Escolhe no máximo UM item recente fora da estante para sugerir discretamente na Home.
 * Prioriza o último arquivo aberto (`preferredKey`) quando ele também for elegível.
 */
export function pickShelfSuggestionCandidate(items = [], { preferredKey = null } = {}) {
  const list = Array.isArray(items) ? items : [];
  const eligible = [];
  for (const item of list) {
    if (!item?.key || isInShelf(item) || item.shelfSuggestionDismissed) continue;
    const score = scoreShelfCandidate(item);
    if (score.suggest) {
      eligible.push({ item, score });
    }
  }
  if (!eligible.length) return null;
  if (preferredKey) {
    const match = eligible.find((entry) => entry.item.key === preferredKey);
    if (match) return match;
  }
  eligible.sort((a, b) => Number(b.item.lastOpenedAt || 0) - Number(a.item.lastOpenedAt || 0));
  return eligible[0];
}

