/** Markdown-specific rendering helpers (KaTeX, heading folds, Mermaid, Vault embeds, heading spy). */

import { getMermaidThemeConfig, polishMermaidSvg, renderMarkdownEmbed } from "./markdown-engine.js";
import {
  getNotesFolderStatus,
  isImageFilePath,
  parseEmbedSizeSpec,
  parseTargetRef,
  readVaultNoteText,
  resolveCurrentDocVaultPath,
  resolveVaultImageUrl,
} from "./markdown-vault.js";
import { supportsDirectoryPicker } from "./sources.js";
import { S } from "./state.js";
import { ensureKaTeX, ensureMermaid } from "./vendor-loader.js";

export async function renderMarkdownMath(ctrl) {
  if (!ctrl.content) return;
  const nodes = [...ctrl.content.querySelectorAll("[data-math-tex]")];
  if (!nodes.length) return;
  try {
    const katex = await ensureKaTeX();
    if (!katex?.render) return;
    for (const node of nodes) {
      const tex = node.getAttribute("data-math-tex") || "";
      const displayMode = node.getAttribute("data-math-display") === "1";
      if (!tex) continue;
      try {
        katex.render(tex, node, {
          displayMode,
          throwOnError: false,
          strict: "ignore",
          trust: false,
        });
        node.classList.add("is-katex-ready");
      } catch {
        // keep readable raw fallback
      }
    }
  } catch {
    // KaTeX unavailable offline before first load — keep readable raw fallback
  }
}

export function isManualIndexDoc() {
  return S.doc?.name === "Manual-do-Releaf.md";
}

export function attachMarkdownHeadingFolds(ctrl) {
  if (!ctrl.content) return;
  const isManualIndex = isManualIndexDoc();
  ctrl.reflowView?.classList.toggle("md-accordion-mode", isManualIndex);
  const chevronSvg = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6l3.5 3.5L11.5 6"/></svg>';
  for (const heading of ctrl.content.querySelectorAll(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6")) {
    if (heading.querySelector(":scope > .md-fold-btn")) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "md-fold-btn";
    btn.setAttribute("aria-label", "Recolher ou expandir seção");
    btn.setAttribute("aria-expanded", "true");
    btn.innerHTML = chevronSvg;
    heading.insertBefore(btn, heading.firstChild);
  }
  if (isManualIndex && S.markdownPrefs?.foldHeadings !== false) {
    for (const h2 of ctrl.content.querySelectorAll(":scope > h2")) {
      h2.classList.add("is-folded");
      const btn = h2.querySelector(":scope > .md-fold-btn");
      if (btn) btn.setAttribute("aria-expanded", "false");
    }
    applyMarkdownFoldState(ctrl);
  }
}

export function applyMarkdownFoldState(ctrl) {
  if (!ctrl.content) return;
  const children = [...ctrl.content.children];
  const isManualIndex = isManualIndexDoc();
  const lastHr = isManualIndex ? children.filter((c) => c.tagName === "HR").pop() : null;
  let seenH2 = false;
  const foldStack = []; // stack of folded heading levels
  for (const child of children) {
    if (child.classList.contains("md-footnotes") || (isManualIndex && seenH2 && child === lastHr)) {
      foldStack.length = 0;
      child.classList.remove("md-is-folded-item");
      continue;
    }
    const levelMatch = child.tagName?.match(/^H([1-6])$/i);
    const level = levelMatch ? Number(levelMatch[1]) : 0;
    if (level > 0) {
      if (level === 2) seenH2 = true;
      while (foldStack.length && foldStack[foldStack.length - 1] >= level) {
        foldStack.pop();
      }
      const hiddenByParent = foldStack.length > 0;
      child.classList.toggle("md-is-folded-item", hiddenByParent);
      if (child.classList.contains("is-folded")) {
        foldStack.push(level);
      }
    } else {
      child.classList.toggle("md-is-folded-item", foldStack.length > 0);
    }
  }
}

export function toggleHeadingFold(ctrl, headingEl, { accordion = false } = {}) {
  if (!headingEl || !ctrl.content) return;
  const nowFolded = !headingEl.classList.contains("is-folded");
  if (accordion && !nowFolded) {
    const levelTag = headingEl.tagName;
    for (const sibling of ctrl.content.querySelectorAll(`:scope > ${levelTag}`)) {
      if (sibling === headingEl) continue;
      sibling.classList.add("is-folded");
      const sBtn = sibling.querySelector(":scope > .md-fold-btn");
      if (sBtn) sBtn.setAttribute("aria-expanded", "false");
    }
  }
  headingEl.classList.toggle("is-folded", nowFolded);
  const btn = headingEl.querySelector(":scope > .md-fold-btn");
  if (btn) btn.setAttribute("aria-expanded", String(!nowFolded));
  applyMarkdownFoldState(ctrl);
  if (ctrl.isPaged()) {
    ctrl.measurePagedColumns({ keepIndex: true });
  }
  ctrl.updateMetricsUI();
}

export function setAllMarkdownSectionsFolded(ctrl, folded) {
  if (!ctrl.content) return;
  for (const h of ctrl.content.querySelectorAll(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6")) {
    h.classList.toggle("is-folded", Boolean(folded));
    const btn = h.querySelector(":scope > .md-fold-btn");
    if (btn) btn.setAttribute("aria-expanded", String(!folded));
  }
  applyMarkdownFoldState(ctrl);
  if (ctrl.isPaged()) {
    ctrl.measurePagedColumns({ keepIndex: true });
  }
  ctrl.updateMetricsUI();
}

export function revealElementIfFolded(ctrl, targetEl) {
  _revealElementIfFolded(ctrl, targetEl);
}

function _revealElementIfFolded(ctrl, targetEl) {
  if (!targetEl || !ctrl.content) return;
  // Open any ancestor <details> (collapsible callouts, properties, HTML details)
  let cur = targetEl.parentElement;
  while (cur && cur !== ctrl.content) {
    if (cur.tagName?.toLowerCase() === "details" && !cur.open) {
      cur.open = true;
    }
    cur = cur.parentElement;
  }
  if (S.doc?.kind !== "md") return;
  // Locate top-level block in #reflowContent and unfold any preceding folded heading covering it
  let topBlock = targetEl;
  while (topBlock && topBlock.parentElement !== ctrl.content) {
    topBlock = topBlock.parentElement;
  }
  if (!topBlock) return;
  let changed = false;
  const isH = topBlock.tagName?.match(/^H([1-6])$/i);
  let maxLvl = isH ? Number(isH[1]) : 7;
  let prev = topBlock.previousElementSibling;
  while (prev) {
    const m = prev.tagName?.match(/^H([1-6])$/i);
    if (m) {
      const lvl = Number(m[1]);
      if (lvl < maxLvl) {
        maxLvl = lvl;
        if (prev.classList.contains("is-folded")) {
          prev.classList.remove("is-folded");
          const btn = prev.querySelector(":scope > .md-fold-btn");
          if (btn) btn.setAttribute("aria-expanded", "true");
          changed = true;
        }
      }
    }
    prev = prev.previousElementSibling;
  }
  if (changed) {
    applyMarkdownFoldState(ctrl);
  }
}

function ensureMermaidHeadButtons(block) {
  const head = block?.querySelector(".md-code-head");
  if (!head) return;
  let actions = head.querySelector(".md-code-head-actions");
  if (!actions) {
    actions = document.createElement("div");
    actions.className = "md-code-head-actions";
    const copyBtn = head.querySelector("[data-md-copy-code]");
    if (copyBtn) actions.appendChild(copyBtn);
    head.appendChild(actions);
  }
  if (!actions.querySelector("[data-md-mermaid-toggle]")) {
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "md-code-copy-btn";
    toggleBtn.setAttribute("data-md-mermaid-toggle", "1");
    toggleBtn.setAttribute("aria-label", "Alternar entre diagrama e código Mermaid");
    toggleBtn.textContent = block.classList.contains("is-mermaid-source") ? "Diagrama" : "Código";
    actions.insertBefore(toggleBtn, actions.firstChild);
  }
  if (!actions.querySelector("[data-md-mermaid-zoom]")) {
    const zoomBtn = document.createElement("button");
    zoomBtn.type = "button";
    zoomBtn.className = "md-code-copy-btn";
    zoomBtn.setAttribute("data-md-mermaid-zoom", "1");
    zoomBtn.setAttribute("aria-label", "Ampliar diagrama");
    zoomBtn.textContent = "Ampliar";
    actions.insertBefore(zoomBtn, actions.children[1] || actions.firstChild);
  }
}

function removeMermaidHeadButtons(block) {
  block?.querySelector("[data-md-mermaid-toggle]")?.remove();
  block?.querySelector("[data-md-mermaid-zoom]")?.remove();
}

export async function renderMarkdownMermaid(ctrl, seq = ctrl._renderSeq) {
  if (!ctrl.content) return;
  const blocks = [...ctrl.content.querySelectorAll('.md-code-block[data-md-mermaid="1"]')];
  if (!blocks.length) return;

  let mermaid;
  try {
    mermaid = await ensureMermaid();
  } catch {
    return;
  }
  if (seq !== ctrl._renderSeq || !ctrl.content) return;

  const themeCfg = getMermaidThemeConfig(S.paper || "original");
  try {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      ...themeCfg,
    });
  } catch {
    return;
  }

  for (const block of blocks) {
    if (seq !== ctrl._renderSeq) return;
    const codeEl = block.querySelector("pre code");
    if (!block._mermaidSrc) {
      block._mermaidSrc = (codeEl?.textContent || "").trim();
    }
    const src = block._mermaidSrc;
    if (!src) continue;

    const renderId = `releaf-mmd-${++ctrl._mermaidSeq}`;
    const langBadge = block.querySelector(".md-code-lang");
    try {
      const result = await mermaid.render(renderId, src);
      if (seq !== ctrl._renderSeq) return;
      const svg = typeof result === "string" ? result : result?.svg || "";
      if (!svg) throw new Error("Empty SVG");

      let canvas = block.querySelector(":scope > .md-mermaid-canvas");
      if (!canvas) {
        canvas = document.createElement("div");
        canvas.className = "md-mermaid-canvas rf-scroll-wrap";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", "Diagrama");
        const head = block.querySelector(".md-code-head");
        if (head && head.nextSibling) {
          block.insertBefore(canvas, head.nextSibling);
        } else {
          block.appendChild(canvas);
        }
      }
      canvas.innerHTML = svg;
      polishMermaidSvg(canvas);
      block.querySelector(":scope > .md-mermaid-error-note")?.remove();
      block.classList.add("is-mermaid-rendered");
      block.classList.remove("is-mermaid-error");
      if (langBadge) langBadge.textContent = "Diagrama";
      ensureMermaidHeadButtons(block);
    } catch {
      // Mermaid sometimes leaves orphan error elements on document.body
      document.getElementById(`d${renderId}`)?.remove();
      document.getElementById(renderId)?.remove();
      block.classList.add("is-mermaid-error");
      block.classList.remove("is-mermaid-rendered");
      block.classList.remove("is-mermaid-source");
      removeMermaidHeadButtons(block);
      if (langBadge) langBadge.textContent = "mermaid · erro de sintaxe";
      let note = block.querySelector(":scope > .md-mermaid-error-note");
      if (!note) {
        note = document.createElement("div");
        note.className = "md-mermaid-error-note";
        note.setAttribute("role", "note");
        const head = block.querySelector(".md-code-head");
        if (head && head.nextSibling) block.insertBefore(note, head.nextSibling);
        else block.appendChild(note);
      }
      note.textContent = "Não conseguimos desenhar este diagrama. Verifique a sintaxe do bloco abaixo.";
    }
  }
}

export async function refreshMarkdownMermaidTheme(ctrl) {
  if (S.doc?.kind !== "md" || !ctrl.content) return;
  if (!ctrl.content.querySelector('.md-code-block[data-md-mermaid="1"]')) return;
  await renderMarkdownMermaid(ctrl, ctrl._renderSeq);
  if (ctrl.isPaged()) {
    ctrl.measurePagedColumns({ keepIndex: true });
  }
}

function markNeedsFolderHint(elNode, labelText, folderStatus) {
  if (!elNode || !folderStatus?.supported) return;
  elNode.setAttribute("data-md-needs-folder", "1");
  elNode.setAttribute("role", "button");
  elNode.setAttribute("tabindex", "0");
  const suffix = folderStatus.linked && !folderStatus.authorized ? " · Autorizar pasta…" : " · Vincular pasta…";
  elNode.textContent = `${labelText}${suffix}`;
}

async function resolveImagesWithin(ctrl, container, docRelPath, folderStatus, seq) {
  if (!container) return;
  const placeholders = [...container.querySelectorAll(".md-rel-image-ph[data-md-rel-src]")];
  for (const ph of placeholders) {
    if (seq !== ctrl._renderSeq) return;
    const relSrc = ph.getAttribute("data-md-rel-src") || "";
    const alt = ph.getAttribute("data-md-img-alt") || relSrc;
    const width = ph.getAttribute("data-md-img-width") || "";
    const height = ph.getAttribute("data-md-img-height") || "";
    if (folderStatus.authorized) {
      const url = await resolveVaultImageUrl(relSrc, docRelPath);
      if (seq !== ctrl._renderSeq) return;
      if (url) {
        const img = document.createElement("img");
        img.src = url;
        img.alt = alt;
        img.loading = "lazy";
        if (width) img.width = Number(width);
        if (height) img.height = Number(height);
        ph.replaceWith(img);
        continue;
      }
    } else if (!folderStatus.authorized && folderStatus.supported) {
      markNeedsFolderHint(ph, `Imagem local: ${alt}`, folderStatus);
    }
  }
}

export async function resolveMarkdownVaultAndEmbeds(ctrl, seq) {
  if (!ctrl.content || S.doc?.kind !== "md") return;
  const folderStatus = getNotesFolderStatus();
  const currentDocRelPath = resolveCurrentDocVaultPath(S.doc);

  // 1. Resolve relative images in the main note
  await resolveImagesWithin(ctrl, ctrl.content, currentDocRelPath, folderStatus, seq);
  if (seq !== ctrl._renderSeq) return;

  // 2. Resolve external embeds ![[...]] (images or cross-file note transclusions)
  const embeds = [...ctrl.content.querySelectorAll(".md-embed-external[data-md-embed-target]")];
  for (const card of embeds) {
    if (seq !== ctrl._renderSeq) return;
    const rawTarget = card.getAttribute("data-md-embed-target") || "";
    const sizeSpec = card.getAttribute("data-md-embed-size") || "";
    if (!rawTarget) continue;

    if (isImageFilePath(rawTarget)) {
      if (folderStatus.authorized) {
        const url = await resolveVaultImageUrl(rawTarget, currentDocRelPath);
        if (seq !== ctrl._renderSeq) return;
        if (url) {
          const { width, height } = parseEmbedSizeSpec(sizeSpec);
          const fig = document.createElement("figure");
          fig.className = "md-embed-figure";
          const img = document.createElement("img");
          img.src = url;
          img.alt = rawTarget.split("/").pop() || rawTarget;
          img.loading = "lazy";
          if (width) img.width = Number(width);
          if (height) img.height = Number(height);
          fig.appendChild(img);
          card.replaceWith(fig);
          continue;
        }
      } else if (supportsDirectoryPicker()) {
        card.setAttribute("data-md-needs-folder", "1");
        card.setAttribute("role", "button");
        card.setAttribute("tabindex", "0");
        const badge = card.querySelector(".md-embed-badge");
        if (badge) {
          badge.textContent = folderStatus.linked && !folderStatus.authorized ? "Autorizar pasta" : "Vincular pasta";
        }
      }
      continue;
    }

    // Skip PDF embeds (handled as clickable card if needed)
    if (/\.pdf$/i.test(rawTarget)) continue;

    const parsedRef = parseTargetRef(rawTarget);
    let loadedNote = null;
    if (folderStatus.authorized) {
      loadedNote = await readVaultNoteText(rawTarget, currentDocRelPath);
      if (seq !== ctrl._renderSeq) return;
    }
    if (!loadedNote && ctrl.readShelfNoteText) {
      const shelfRes = await ctrl.readShelfNoteText(parsedRef.pathPart);
      if (seq !== ctrl._renderSeq) return;
      if (shelfRes?.text != null) {
        loadedNote = { text: shelfRes.text, entry: { path: shelfRes.path || "" }, ref: parsedRef };
      }
    }

    if (!loadedNote?.text) continue;

    const embedId = `md-emb-${++ctrl._embedSeq}-`;
    const embed = renderMarkdownEmbed(loadedNote.text, parsedRef.headingPart, {
      idPrefix: embedId,
    });
    if (!embed.found) continue;

    const aside = document.createElement("aside");
    aside.className = "md-embed md-embed-internal md-embed-transcluded";

    const head = document.createElement("div");
    head.className = "md-embed-head";

    const titleSpan = document.createElement("span");
    titleSpan.className = "md-embed-head-title";
    const displayLabel = embed.label || parsedRef.pathPart;
    titleSpan.textContent = parsedRef.headingPart
      ? `${parsedRef.pathPart} › ${displayLabel}`
      : displayLabel;

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "md-embed-open-btn";
    openBtn.setAttribute("data-md-open-note", parsedRef.pathPart);
    if (parsedRef.headingPart) {
      openBtn.setAttribute("data-md-open-heading", parsedRef.headingPart);
    }
    openBtn.textContent = "Abrir nota ↗";

    head.append(titleSpan, openBtn);

    const body = document.createElement("div");
    body.className = "md-embed-body";
    body.innerHTML = embed.html;

    aside.append(head, body);
    card.replaceWith(aside);

    // Resolve relative images inside the transcluded note (1 level deep, no recursion)
    await resolveImagesWithin(ctrl, body, loadedNote.entry?.path || "", folderStatus, seq);
    if (seq !== ctrl._renderSeq) return;
  }
}

export function findActiveMarkdownAnchor(ctrl) {
  if (!ctrl.content || !ctrl.viewport) return "";
  const headings = ctrl.content.querySelectorAll(":scope > h1[id], :scope > h2[id], :scope > h3[id], :scope > h4[id], :scope > h5[id], :scope > h6[id]");
  if (!headings.length) return "";
  const vpTop = ctrl.viewport.getBoundingClientRect().top + 80;
  let active = "";
  for (const h of headings) {
    if (h.classList.contains("md-is-folded-item")) continue;
    if (h.getBoundingClientRect().top <= vpTop) {
      active = h.id;
    } else {
      break;
    }
  }
  return active || headings[0].id || "";
}

