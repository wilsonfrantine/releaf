/** Dedicated Obsidian-Flavored Markdown (OFM + GFM + CommonMark) rendering engine.
 *  Pure ES module — zero DOMParser dependency so it runs identically in browsers and Node.js tests.
 */

import { highlightCode } from "./markdown-highlight.js";

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp|avif);/i;

const DANGEROUS_BLOCK_TAGS = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet",
  "form", "input", "textarea", "select", "button", "svg", "link", "meta", "base",
  "noscript", "template", "audio", "video", "source", "track", "canvas", "dialog",
]);

const ALLOWED_HTML_TAGS = new Set([
  "details", "summary", "kbd", "sub", "sup", "mark", "br", "hr", "figure",
  "figcaption", "abbr", "cite", "small", "del", "ins", "dl", "dt", "dd",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "div", "span", "p",
  "blockquote", "pre", "code", "ul", "ol", "li", "a", "img", "strong", "em",
  "b", "i", "u", "s", "h1", "h2", "h3", "h4", "h5", "h6",
]);

const VOID_HTML_TAGS = new Set(["br", "hr", "img"]);

const BLOCK_HTML_TAG_NAMES = new Set([
  "details", "summary", "figure", "figcaption", "table", "thead", "tbody",
  "tfoot", "tr", "dl", "dt", "dd", "div", "blockquote", "pre", "ul", "ol",
  "hr", "p", "h1", "h2", "h3", "h4", "h5", "h6",
]);

const CALLOUT_ALIASES = {
  note: "note",
  abstract: "abstract",
  summary: "abstract",
  tldr: "abstract",
  info: "info",
  todo: "todo",
  tip: "tip",
  hint: "tip",
  important: "tip",
  success: "success",
  check: "success",
  done: "success",
  question: "question",
  help: "question",
  faq: "question",
  warning: "warning",
  caution: "warning",
  attention: "warning",
  failure: "failure",
  fail: "failure",
  missing: "failure",
  danger: "danger",
  error: "danger",
  bug: "bug",
  example: "example",
  quote: "quote",
  cite: "quote",
};

const CALLOUT_DEFAULT_TITLES = {
  note: "Nota",
  abstract: "Resumo",
  info: "Info",
  todo: "Tarefa",
  tip: "Dica",
  success: "Sucesso",
  question: "Pergunta",
  warning: "Atenção",
  failure: "Falha",
  danger: "Erro",
  bug: "Bug",
  example: "Exemplo",
  quote: "Citação",
};

const CALLOUT_ICONS = {
  note: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  abstract: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h6"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  todo: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
  tip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>',
  success: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  question: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>',
  warning: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4M12 17h.01"/></svg>',
  failure: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  danger: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  bug: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="8" height="14" x="8" y="6" rx="4"/><path d="m19 7-3 2M5 7l3 2M19 19l-3-2M5 19l3-2M20 13h-4M4 13h4M10 4l1 2M14 4l-1 2"/></svg>',
  example: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  quote: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.75-2-2-2H4c-1.25 0-2 .75-2 2v6c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.75-2-2-2h-4c-1.25 0-2 .75-2 2v6c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>',
};

const TASK_STATES = {
  " ": { cls: "", glyph: "" },
  x: { cls: "is-done", glyph: "✓" },
  X: { cls: "is-done", glyph: "✓" },
  "/": { cls: "is-progress", glyph: "◐" },
  "-": { cls: "is-cancelled", glyph: "−" },
  ">": { cls: "is-deferred", glyph: "›" },
  "!": { cls: "is-important", glyph: "!" },
  "?": { cls: "is-question", glyph: "?" },
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unescapeMd(str) {
  return String(str ?? "").replace(/\\([\\`*_{}[\]()#+\-.!~=|<>])/g, "$1");
}

function slugify(str, fallback = "sec") {
  const s = String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

function isUnsafeUri(raw) {
  const cleaned = String(raw || "").replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (
    cleaned.startsWith("javascript:") ||
    cleaned.startsWith("vbscript:") ||
    cleaned.startsWith("file:")
  ) {
    return true;
  }
  if (cleaned.startsWith("data:") && !SAFE_DATA_IMAGE_RE.test(cleaned)) {
    return true;
  }
  return false;
}

function isExternalUrl(url) {
  return /^(https?:|mailto:)/i.test(String(url || "").trim());
}

function isSafeImageSrc(url) {
  const u = String(url || "").trim();
  return /^(https?:|data:image\/(png|jpe?g|gif|webp|avif);)/i.test(u);
}

function isRelativeMarkdownLink(url) {
  const raw = String(url || "").trim();
  if (!raw || raw.startsWith("#")) return false;
  if (isUnsafeUri(raw) || isExternalUrl(raw)) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return false;
  const pathOnly = raw.split("#")[0].split("?")[0];
  return /\.(?:md|markdown)$/i.test(pathOnly);
}

function parseRelativeMarkdownLinkTarget(url) {
  const raw = String(url || "").trim();
  const hashIdx = raw.indexOf("#");
  const rawPath = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).split("?")[0].trim();
  const rawHeading = hashIdx >= 0 ? raw.slice(hashIdx + 1).trim() : "";
  const safeDecode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  return {
    notePath: safeDecode(rawPath),
    heading: safeDecode(rawHeading),
  };
}

function parseScalarYaml(raw) {
  const s = String(raw ?? "").trim();
  if (!s || s === "null" || s === "~") return { value: null, type: "null" };
  if (s === "true") return { value: true, type: "boolean" };
  if (s === "false") return { value: false, type: "boolean" };
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) {
    return { value: s, type: "date" };
  }
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return { value: s.slice(1, -1).replace(/\\(["'])/g, "$1"), type: "string" };
  }
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    return { value: Number(s), type: "number" };
  }
  if (s.startsWith("[") && s.endsWith("]") && !(s.startsWith("[[") && s.endsWith("]]"))) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return { value: [], type: "array" };
    const items = [];
    let cur = "";
    let quote = "";
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if ((ch === '"' || ch === "'") && !quote) {
        quote = ch;
      } else if (ch === quote) {
        quote = "";
      } else if (ch === "," && !quote) {
        const val = parseScalarYaml(cur).value;
        if (val !== null && val !== "") items.push(String(val));
        cur = "";
        continue;
      }
      cur += ch;
    }
    const last = parseScalarYaml(cur).value;
    if (last !== null && last !== "") items.push(String(last));
    return { value: items, type: "array" };
  }
  return { value: s, type: "string" };
}

function normalizeTag(raw) {
  return String(raw || "")
    .trim()
    .replace(/^#+/, "")
    .replace(/[\s,]+$/g, "");
}

/** Parse YAML frontmatter block from the start of a Markdown document. */
export function parseFrontmatter(rawText) {
  const normalized = String(rawText ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const emptyMeta = {
    title: "",
    author: "",
    language: "",
    description: "",
    pubDate: "",
    tags: [],
    aliases: [],
    cssclasses: [],
  };
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { properties: [], body: normalized, meta: emptyMeta };
  }

  const block = match[1];
  const lines = block.split("\n");
  const properties = [];
  let hasAnyKey = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) {
      i++;
      continue;
    }
    const kv = line.match(/^([A-Za-zÀ-ÿ_][\wÀ-ÿ.\-\s]{0,60}?):\s*(.*)$/);
    if (!kv) {
      // Non-YAML line without a valid key: value -> abort frontmatter if we haven't parsed keys
      if (!hasAnyKey) {
        return { properties: [], body: normalized, meta: emptyMeta };
      }
      i++;
      continue;
    }
    hasAnyKey = true;
    const key = kv[1].trim();
    const rest = kv[2].trim();

    if (!rest) {
      // Look ahead for multi-line list items (- value)
      const listItems = [];
      let j = i + 1;
      while (j < lines.length) {
        const sub = lines[j];
        if (!sub.trim()) {
          j++;
          continue;
        }
        const itemMatch = sub.match(/^[ \t]+-\s+(.*)$/) || sub.match(/^-\s+(.*)$/);
        if (itemMatch) {
          const parsedItem = parseScalarYaml(itemMatch[1]);
          if (parsedItem.value !== null && parsedItem.value !== "") {
            listItems.push(String(parsedItem.value));
          }
          j++;
        } else {
          break;
        }
      }
      if (listItems.length) {
        properties.push({ key, value: listItems, type: key.toLowerCase() === "tags" || key.toLowerCase() === "tag" ? "tags" : "array" });
        i = j;
        continue;
      }
      properties.push({ key, value: "", type: "string" });
      i++;
      continue;
    }

    const parsed = parseScalarYaml(rest);
    const lcKey = key.toLowerCase();
    if (lcKey === "tags" || lcKey === "tag") {
      let arr = [];
      if (Array.isArray(parsed.value)) {
        arr = parsed.value.map(normalizeTag).filter(Boolean);
      } else if (typeof parsed.value === "string") {
        arr = parsed.value
          .split(/[,\s]+/)
          .map(normalizeTag)
          .filter(Boolean);
      }
      properties.push({ key, value: [...new Set(arr)], type: "tags" });
    } else {
      properties.push({ key, value: parsed.value, type: parsed.type });
    }
    i++;
  }

  if (!hasAnyKey) {
    return { properties: [], body: normalized, meta: emptyMeta };
  }

  const body = normalized.slice(match[0].length);
  const meta = { ...emptyMeta };
  for (const prop of properties) {
    const lk = prop.key.toLowerCase();
    if ((lk === "title" || lk === "titulo" || lk === "título") && prop.value) {
      meta.title = String(prop.value);
    } else if ((lk === "author" || lk === "autor" || lk === "authors") && prop.value) {
      meta.author = Array.isArray(prop.value) ? prop.value.join(", ") : String(prop.value);
    } else if ((lk === "lang" || lk === "language" || lk === "idioma") && prop.value) {
      const code = String(prop.value).trim();
      if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(code)) meta.language = code;
    } else if ((lk === "description" || lk === "summary" || lk === "resumo") && prop.value) {
      meta.description = String(prop.value);
    } else if ((lk === "date" || lk === "created" || lk === "updated" || lk === "data") && prop.value && !meta.pubDate) {
      meta.pubDate = String(prop.value).slice(0, 10);
    } else if ((lk === "tags" || lk === "tag") && Array.isArray(prop.value)) {
      meta.tags = [...new Set([...meta.tags, ...prop.value.map(normalizeTag).filter(Boolean)])];
    } else if ((lk === "aliases" || lk === "alias") && prop.value) {
      meta.aliases = Array.isArray(prop.value) ? prop.value.map(String) : [String(prop.value)];
    } else if ((lk === "cssclasses" || lk === "cssclass") && prop.value) {
      meta.cssclasses = Array.isArray(prop.value) ? prop.value.map(String) : [String(prop.value)];
    }
  }

  return { properties, body, meta };
}

function renderPropertyValue(prop) {
  if (prop.type === "boolean") {
    return prop.value
      ? `<span class="md-prop-bool is-true" aria-label="Sim">✓ Sim</span>`
      : `<span class="md-prop-bool is-false" aria-label="Não">— Não</span>`;
  }
  if (prop.type === "tags" && Array.isArray(prop.value)) {
    return `<div class="md-prop-chips">${prop.value
      .map((t) => {
        const tag = normalizeTag(t);
        return `<button type="button" class="md-tag" data-md-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`;
      })
      .join("")}</div>`;
  }
  if (Array.isArray(prop.value)) {
    return `<div class="md-prop-chips">${prop.value
      .map((item) => {
        const s = String(item);
        const wl = s.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
        if (wl) {
          return renderWikilink(wl[1], wl[2] || "");
        }
        return `<span class="md-prop-chip">${escapeHtml(s)}</span>`;
      })
      .join("")}</div>`;
  }
  if (prop.value === null || prop.value === "") {
    return `<span class="md-prop-empty">—</span>`;
  }
  const s = String(prop.value);
  const wl = s.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  if (wl) return renderWikilink(wl[1], wl[2] || "");
  if (/^https?:\/\/\S+$/i.test(s)) {
    return `<a href="${escapeHtml(s)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s)}</a>`;
  }
  return `<span>${escapeHtml(s)}</span>`;
}

/** Render Obsidian-style YAML frontmatter properties panel. */
export function renderFrontmatterHtml(properties) {
  if (!Array.isArray(properties) || !properties.length) return "";
  const rows = properties
    .map(
      (p) =>
        `<div class="md-prop-row"><dt class="md-prop-key">${escapeHtml(p.key)}</dt><dd class="md-prop-val">${renderPropertyValue(p)}</dd></div>`
    )
    .join("");
  return `<details class="md-properties"><summary class="md-properties-head"><span class="md-properties-title">Propriedades</span><span class="md-properties-count">${properties.length}</span></summary><dl class="md-properties-grid">${rows}</dl></details>`;
}

/** Pure-JS HTML sanitizer for embedded HTML fragments inside Markdown. */
export function sanitizeMarkdownHtmlFragment(rawHtml) {
  let out = String(rawHtml || "");
  if (!out) return "";

  // Strip comments
  out = out.replace(/<!--[\s\S]*?-->/g, "");

  // Strip dangerous block elements together with their inner contents
  for (const tag of DANGEROUS_BLOCK_TAGS) {
    const pairRx = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    const selfRx = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    out = out.replace(pairRx, "").replace(selfRx, "");
  }

  // Filter every remaining tag
  return out.replace(/<(\/?)([A-Za-z][A-Za-z0-9:-]*)([^>]*)>/g, (full, slash, rawTag, rawAttrs) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_HTML_TAGS.has(tag)) return "";
    if (slash) {
      return VOID_HTML_TAGS.has(tag) ? "" : `</${tag}>`;
    }

    const attrs = [];
    let isExtLink = false;
    let hasHref = false;
    const attrRx = /([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let am;
    while ((am = attrRx.exec(rawAttrs)) !== null) {
      const name = am[1].toLowerCase();
      const val = am[2] ?? am[3] ?? am[4] ?? "";

      if (
        name.startsWith("on") ||
        name === "style" ||
        name === "srcdoc" ||
        name === "srcset" ||
        name === "formaction" ||
        name === "action" ||
        name === "poster" ||
        name === "background" ||
        name === "ping"
      ) {
        continue;
      }

      if (name === "href" || name === "src") {
        if (isUnsafeUri(val)) continue;
        if (tag === "a" && name === "href") {
          hasHref = true;
          if (isExternalUrl(val)) isExtLink = true;
          if (val.startsWith("#")) {
            attrs.push(`href="${escapeHtml(val)}"`);
            attrs.push(`data-rf-chapter="0"`);
            attrs.push(`data-rf-anchor="${escapeHtml(val.slice(1))}"`);
            continue;
          }
        }
        attrs.push(`${name}="${escapeHtml(val)}"`);
      } else if (
        ["title", "alt", "colspan", "rowspan", "width", "height", "align", "open", "id", "class", "lang", "dir", "start"].includes(name)
      ) {
        if (name === "open") {
          attrs.push("open");
        } else if ((name === "width" || name === "height" || name === "colspan" || name === "rowspan" || name === "start") && !/^\d{1,5}$/.test(val)) {
          continue;
        } else {
          attrs.push(`${name}="${escapeHtml(val)}"`);
        }
      }
    }

    if (tag === "a" && hasHref && isExtLink) {
      attrs.push('target="_blank"');
      attrs.push('rel="noopener noreferrer"');
    }
    if (tag === "img") {
      attrs.push('loading="lazy"');
    }

    const attrStr = attrs.length ? ` ${attrs.join(" ")}` : "";
    return VOID_HTML_TAGS.has(tag) ? `<${tag}${attrStr}>` : `<${tag}${attrStr}>`;
  });
}

function stripObsidianComments(text) {
  // Preserve fenced code blocks & inline code spans while removing %%...%% comments
  const lines = text.split("\n");
  const out = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inComment) {
      const fOpen = line.match(/^\s*(`{3,}|~{3,})/);
      if (fOpen) {
        const marker = fOpen[1];
        if (!inFence) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
        } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
          inFence = false;
        }
        out.push(line);
        continue;
      }
    }
    if (inFence) {
      out.push(line);
      continue;
    }

    let res = "";
    let pos = 0;
    while (pos < line.length) {
      if (inComment) {
        const end = line.indexOf("%%", pos);
        if (end === -1) {
          pos = line.length;
          break;
        }
        inComment = false;
        pos = end + 2;
        continue;
      }
      // Skip inline code spans so %% inside `code` stays untouched
      if (line[pos] === "`") {
        let ticks = 0;
        while (line[pos + ticks] === "`") ticks++;
        const closer = line.indexOf("`".repeat(ticks), pos + ticks);
        if (closer !== -1) {
          res += line.slice(pos, closer + ticks);
          pos = closer + ticks;
          continue;
        }
      }
      const start = line.indexOf("%%", pos);
      if (start === -1) {
        res += line.slice(pos);
        break;
      }
      // Respect escaped \%%
      if (start > 0 && line[start - 1] === "\\") {
        res += line.slice(pos, start + 2);
        pos = start + 2;
        continue;
      }
      res += line.slice(pos, start);
      const end = line.indexOf("%%", start + 2);
      if (end !== -1) {
        pos = end + 2;
      } else {
        inComment = true;
        break;
      }
    }
    out.push(res);
  }
  return out.join("\n");
}

function renderWikilink(rawTarget, rawAlias = "") {
  const target = String(rawTarget || "").trim();
  const alias = String(rawAlias || "").trim();
  if (!target) return "";

  // Internal link: [[#Heading]], [[#^block-id]]
  if (target.startsWith("#")) {
    const frag = target.slice(1).trim();
    const isBlock = frag.startsWith("^");
    const anchor = isBlock ? `md-blk-${slugify(frag.slice(1), "blk")}` : slugify(frag, "sec");
    const label = alias || (isBlock ? frag.slice(1) : frag);
    return `<a class="md-wikilink is-internal" href="#${escapeHtml(anchor)}" data-rf-chapter="0" data-rf-anchor="${escapeHtml(anchor)}">${escapeHtml(label)}</a>`;
  }

  const hashPos = target.indexOf("#");
  const noteName = (hashPos >= 0 ? target.slice(0, hashPos) : target).trim();
  const heading = hashPos >= 0 ? target.slice(hashPos + 1).trim() : "";
  const label = alias || (heading ? `${noteName} › ${heading.replace(/^\^/, "")}` : noteName);
  const slug = slugify(noteName, "nota");
  return `<a class="md-wikilink is-external" href="#md-wiki-${escapeHtml(slug)}" data-md-wikilink="${escapeHtml(noteName)}"${heading ? ` data-md-wikilink-heading="${escapeHtml(heading)}"` : ""}>${escapeHtml(label)}</a>`;
}

function parseImageSize(rawAlt) {
  const str = String(rawAlt || "");
  const m = str.match(/^(.*?)\|(\d{1,4})(?:x(\d{1,4}))?$/);
  if (!m) return { alt: str, width: "", height: "" };
  return { alt: m[1].trim(), width: m[2] || "", height: m[3] || "" };
}

function splitTableRow(row) {
  const trimmed = row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  const cells = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function extractBlockId(line) {
  const m = String(line || "").match(/\s+\^([A-Za-z0-9-]+)\s*$/);
  if (!m) return { text: line, blockId: "" };
  return { text: line.slice(0, m.index).trimEnd(), blockId: m[1] };
}

function parseBlockContent(text, ctx) {
  const lines = String(text || "").split("\n");
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~, 3+ chars)
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})([^\n]*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const fChar = marker[0];
      const fLen = marker.length;
      const info = (fenceMatch[2] || "").trim();
      const langToken = info.split(/[\s{]/)[0] || "";
      const metaMatch = info.match(/\{([0-9,\s-]+)\}/);
      const codeLines = [];
      i++;
      while (i < lines.length) {
        const closeRx = new RegExp(`^\\s*${fChar === "`" ? "`" : "~"}{${fLen},}\\s*$`);
        if (closeRx.test(lines[i])) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      const rawCode = codeLines.join("\n");
      const safeLang = langToken.replace(/[^a-zA-Z0-9_+#.-]/g, "");
      const isMermaid = safeLang.toLowerCase() === "mermaid";
      if (isMermaid) ctx.hasMermaid = true;
      const cls = safeLang ? ` class="language-${escapeHtml(safeLang)}"` : "";
      const badge = escapeHtml(safeLang || "código");
      const metaAttr = metaMatch ? ` data-md-highlight-lines="${escapeHtml(metaMatch[1].replace(/\s+/g, ""))}"` : "";
      const mermaidAttr = isMermaid ? ' data-md-mermaid="1"' : "";
      const renderedCode = ctx.highlight && !isMermaid ? highlightCode(rawCode, safeLang) : escapeHtml(rawCode);
      html.push(
        `<div class="md-code-block"${mermaidAttr}${metaAttr}><div class="md-code-head"><span class="md-code-lang">${badge}</span><button type="button" class="md-code-copy-btn" data-md-copy-code="1" aria-label="Copiar código">Copiar</button></div><pre><code${cls}>${renderedCode}</code></pre></div>`
      );
      continue;
    }

    // Display Math block: $$ ... $$ (single-line or multi-line)
    const mathSingle = line.match(/^\s*\$\$(.+?)\$\$\s*$/);
    if (mathSingle) {
      const tex = mathSingle[1].trim();
      ctx.hasMath = true;
      html.push(
        `<div class="md-math-block" data-math-tex="${escapeHtml(tex)}" data-math-display="1"><code class="md-math-fallback">${escapeHtml(tex)}</code></div>`
      );
      i++;
      continue;
    }
    if (/^\s*\$\$\s*$/.test(line)) {
      const mathLines = [];
      i++;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const tex = mathLines.join("\n").trim();
      ctx.hasMath = true;
      html.push(
        `<div class="md-math-block" data-math-tex="${escapeHtml(tex)}" data-math-display="1"><code class="md-math-fallback">${escapeHtml(tex)}</code></div>`
      );
      continue;
    }

    // ATX heading (# .. ######)
    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const { text: rawTitle, blockId } = extractBlockId(headingMatch[2].trim());
      const id = ctx.uniqueId(rawTitle);
      ctx.headings.push({ level, title: rawTitle, anchorId: id });
      const blkAttr = blockId ? ` data-md-block-id="${escapeHtml(blockId)}"` : "";
      const renderedTitle = renderInline(rawTitle, ctx);
      const tagHtml = `<h${level} id="${escapeHtml(id)}" data-md-heading-level="${level}"${blkAttr}>${renderedTitle}</h${level}>`;
      if (blockId) ctx.blocksById[blockId] = tagHtml;
      html.push(tagHtml);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|===+)\s*$/.test(line)) {
      html.push("<hr>");
      i++;
      continue;
    }

    // Blockquote / Obsidian Callout
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const firstLine = quoteLines[0] || "";
      const calloutMatch = firstLine.match(/^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:\s+(.*))?$/);
      if (calloutMatch) {
        const rawType = calloutMatch[1].toLowerCase();
        const canonical = CALLOUT_ALIASES[rawType] || "note";
        const foldChar = calloutMatch[2] || "";
        const customTitle = (calloutMatch[3] || "").trim();
        const fallbackTitle =
          CALLOUT_DEFAULT_TITLES[rawType] ||
          CALLOUT_DEFAULT_TITLES[canonical] ||
          rawType.charAt(0).toUpperCase() + rawType.slice(1);
        const titleHtml = customTitle ? renderInline(customTitle, ctx) : escapeHtml(fallbackTitle);
        const iconSvg = CALLOUT_ICONS[canonical] || CALLOUT_ICONS.note;
        const bodyText = quoteLines.slice(1).join("\n");
        const bodyHtml = bodyText.trim() ? parseBlockContent(bodyText, ctx) : "";

        if (foldChar === "+" || foldChar === "-") {
          const openAttr = foldChar === "+" ? " open" : "";
          const chev = '<span class="md-callout-fold" aria-hidden="true"></span>';
          html.push(
            `<details class="md-callout is-foldable" data-callout="${canonical}"${openAttr}><summary class="md-callout-title"><span class="md-callout-icon">${iconSvg}</span><span class="md-callout-title-text">${titleHtml}</span>${chev}</summary>${bodyHtml ? `<div class="md-callout-body">${bodyHtml}</div>` : ""}</details>`
          );
        } else {
          html.push(
            `<div class="md-callout" data-callout="${canonical}"><div class="md-callout-title"><span class="md-callout-icon">${iconSvg}</span><span class="md-callout-title-text">${titleHtml}</span></div>${bodyHtml ? `<div class="md-callout-body">${bodyHtml}</div>` : ""}</div>`
          );
        }
      } else {
        const inner = parseBlockContent(quoteLines.join("\n"), ctx);
        html.push(`<blockquote>${inner}</blockquote>`);
      }
      continue;
    }

    // GFM table
    if (
      i + 1 < lines.length &&
      line.includes("|") &&
      /^\s*\|?\s*:?-+:?(?:\s*\|\s*:?-+:?)*\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      const alignments = splitTableRow(lines[i + 1]).map((cell) => {
        const left = cell.startsWith(":");
        const right = cell.endsWith(":");
        if (left && right) return "center";
        if (right) return "right";
        if (left) return "left";
        return "";
      });
      const alignAttr = (idx) => (alignments[idx] ? ` data-align="${alignments[idx]}"` : "");
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h, idx) => `<th${alignAttr(idx)}>${renderInline(h, ctx)}</th>`).join("")}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows
            .map((r) => `<tr>${headers.map((_, idx) => `<td${alignAttr(idx)}>${renderInline(r[idx] || "", ctx)}</td>`).join("")}</tr>`)
            .join("")}</tbody>`
        : "";
      const tableHtml = `<table>${thead}${tbody}</table>`;
      html.push(ctx.wrapTables ? `<div class="rf-scroll-wrap">${tableHtml}</div>` : tableHtml);
      continue;
    }

    // Unordered / Ordered lists (nested + extended Obsidian task lists)
    const listRx = /^([ \t]*)(?:([-*+])|(\d+[.)]))\s+(.+)$/;
    if (listRx.test(line)) {
      const stack = [];
      const out = [];
      const renderListItem = (tag, text) => {
        if (tag === "ul") {
          const taskMatch = text.match(/^\[([ xX/\->!?])\]\s+(.+)$/);
          if (taskMatch) {
            const state = TASK_STATES[taskMatch[1]] || TASK_STATES[" "];
            const cls = state.cls ? `md-task-item ${state.cls}` : "md-task-item";
            return `<li class="${cls}"><span class="md-task-box" aria-hidden="true">${state.glyph}</span><span class="md-task-text">${renderInline(taskMatch[2], ctx)}</span>`;
          }
        }
        return `<li>${renderInline(text, ctx)}`;
      };
      const closeTop = () => {
        const top = stack.pop();
        if (!top) return;
        if (top.hasOpenLi) out.push("</li>");
        out.push(`</${top.tag}>`);
      };

      while (i < lines.length && listRx.test(lines[i])) {
        const m = lines[i].match(listRx);
        const indent = m[1].replace(/\t/g, "  ").length;
        const tag = m[2] ? "ul" : "ol";
        const body = m[4];

        if (!stack.length) {
          out.push(`<${tag}>`);
          stack.push({ tag, indent, hasOpenLi: false });
        } else {
          while (stack.length > 1 && indent < stack[stack.length - 1].indent) {
            closeTop();
          }
          const top = stack[stack.length - 1];
          if (indent > top.indent) {
            out.push(`<${tag}>`);
            stack.push({ tag, indent, hasOpenLi: false });
          } else if (tag !== top.tag) {
            closeTop();
            if (stack.length && stack[stack.length - 1].hasOpenLi && indent === stack[stack.length - 1].indent) {
              out.push("</li>");
              stack[stack.length - 1].hasOpenLi = false;
            }
            out.push(`<${tag}>`);
            stack.push({ tag, indent, hasOpenLi: false });
          } else if (top.hasOpenLi) {
            out.push("</li>");
            top.hasOpenLi = false;
          }
        }

        out.push(renderListItem(tag, body));
        stack[stack.length - 1].hasOpenLi = true;
        i++;
      }
      while (stack.length) closeTop();
      html.push(out.join(""));
      continue;
    }

    // Raw safe HTML block
    const htmlStart = line.match(/^\s*<(\/?)([A-Za-z][A-Za-z0-9]*)\b[^>]*>/);
    if (htmlStart && BLOCK_HTML_TAG_NAMES.has(htmlStart[2].toLowerCase())) {
      const tagName = htmlStart[2].toLowerCase();
      const rawLines = [line];
      i++;
      if (!VOID_HTML_TAGS.has(tagName) && !new RegExp(`</${tagName}\\s*>`, "i").test(line)) {
        let depth = htmlStart[1] ? 0 : 1;
        const openRx = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
        const closeRx = new RegExp(`</${tagName}\\s*>`, "gi");
        while (i < lines.length && depth > 0) {
          const cur = lines[i];
          rawLines.push(cur);
          const opens = (cur.match(openRx) || []).length;
          const closes = (cur.match(closeRx) || []).length;
          depth += opens - closes;
          i++;
        }
      }
      const cleaned = sanitizeMarkdownHtmlFragment(rawLines.join("\n"));
      if (cleaned.trim()) html.push(cleaned);
      continue;
    }

    // Setext heading (next line === or ---)
    if (
      i + 1 < lines.length &&
      line.trim() &&
      !/^\s*(?:```|~~~|>|[-*+]\s|\d+[.)]\s)/.test(line) &&
      /^\s*(?:={3,}|-{3,})\s*$/.test(lines[i + 1])
    ) {
      const level = lines[i + 1].trim().startsWith("=") ? 1 : 2;
      const { text: rawTitle, blockId } = extractBlockId(line.trim());
      const id = ctx.uniqueId(rawTitle);
      ctx.headings.push({ level, title: rawTitle, anchorId: id });
      const blkAttr = blockId ? ` data-md-block-id="${escapeHtml(blockId)}"` : "";
      const tagHtml = `<h${level} id="${escapeHtml(id)}" data-md-heading-level="${level}"${blkAttr}>${renderInline(rawTitle, ctx)}</h${level}>`;
      if (blockId) ctx.blocksById[blockId] = tagHtml;
      html.push(tagHtml);
      i += 2;
      continue;
    }

    // Paragraph (supports trailing ^block-id and hard line breaks)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:#{1,6}\s|`{3,}|~{3,}|>\s?|[-*+]\s+|\d+[.)]\s+|\$\$\s*$)/.test(lines[i]) &&
      !/^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|===+)\s*$/.test(lines[i])
    ) {
      const nextHtml = lines[i].match(/^\s*<([A-Za-z][A-Za-z0-9]*)\b[^>]*>/);
      if (paraLines.length && nextHtml && BLOCK_HTML_TAG_NAMES.has(nextHtml[1].toLowerCase())) break;
      paraLines.push(lines[i]);
      i++;
    }

    if (paraLines.length) {
      const lastIdx = paraLines.length - 1;
      const { text: trimmedLast, blockId } = extractBlockId(paraLines[lastIdx]);
      paraLines[lastIdx] = trimmedLast;

      // Preserve hard line breaks (`  \n` or `\\\n`)
      const parts = [];
      for (let p = 0; p < paraLines.length; p++) {
        const cur = paraLines[p].trimStart();
        if (p < paraLines.length - 1 && (/\s{2}$/.test(cur) || cur.endsWith("\\"))) {
          parts.push(cur.replace(/(?:\\|\s{2})$/, "") + "\u0000BR\u0000");
        } else {
          parts.push(cur.trimEnd() + (p < paraLines.length - 1 ? " " : ""));
        }
      }
      const joined = parts.join("");
      const rendered = renderInline(joined, ctx).replace(/\u0000BR\u0000/g, "<br>");
      const blkIdAttr = blockId
        ? ` id="md-blk-${escapeHtml(slugify(blockId, "blk"))}" data-md-block-id="${escapeHtml(blockId)}"`
        : "";
      const pHtml = `<p${blkIdAttr}>${rendered}</p>`;
      if (blockId) {
        ctx.blocksById[blockId] = pHtml;
        ctx.blocksById[slugify(blockId, "blk")] = pHtml;
      }
      html.push(pHtml);
    } else {
      i++;
    }
  }

  return html.join("\n");
}

function renderInline(rawText, ctx) {
  const tokens = [];
  const stash = (markup) => `\u0000T${tokens.push(markup) - 1}\u0000`;

  let s = String(rawText ?? "");

  // 1. Multi-backtick inline code spans
  s = s.replace(/(`+)([^`]|[\s\S]+?)\1(?!`)/g, (full, ticks, code) => {
    if (ticks.length > 1 && code.startsWith(" ") && code.endsWith(" ") && code.trim()) {
      return stash(`<code>${escapeHtml(code.slice(1, -1))}</code>`);
    }
    return stash(`<code>${escapeHtml(code)}</code>`);
  });

  // 2. Escaped special characters
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!~=|<>])/g, (_, ch) => stash(escapeHtml(ch)));
  s = s.replace(/\\\$/g, () => stash("$"));

  // 3. Inline safe HTML tags (e.g. <kbd>, <sub>, <sup>, <mark>, <br>)
  s = s.replace(/<(\/?)([A-Za-z][A-Za-z0-9:-]*)(?:\s[^<>]*)?>/g, (tag) => {
    const clean = sanitizeMarkdownHtmlFragment(tag);
    return clean ? stash(clean) : "";
  });

  // 4. Inline math $...$ (Obsidian/Pandoc rules: no space after opening $, no space before closing $, not followed by digit)
  s = s.replace(/(?<!\$)\$(?!\s)((?:[^$\n])+?)(?<!\s)\$(?!\d|\$)/g, (full, tex) => {
    // Extra guard against currency patterns like "$5 and $10"
    if (/^\d+(?:[.,]\d+)?\s+[a-zA-ZÀ-ÿ]/.test(tex)) return full;
    ctx.hasMath = true;
    return stash(
      `<span class="md-math-inline" data-math-tex="${escapeHtml(tex.trim())}"><code class="md-math-fallback">${escapeHtml(tex.trim())}</code></span>`
    );
  });

  // 5. Inline footnotes ^[text]
  s = s.replace(/\^\[([^\]]+)\]/g, (_, noteText) => {
    const fnId = `inline-${++ctx.inlineFnCounter}`;
    ctx.footnoteDefs.set(fnId, noteText.trim());
    const num = ctx.registerFootnoteRef(fnId);
    const slug = slugify(fnId, "fn");
    return stash(
      `<sup class="md-fnref"><a href="#md-fn-${slug}" id="md-fnref-${slug}" data-rf-chapter="0" data-rf-anchor="md-fn-${slug}" data-rf-noteref="1">${num}</a></sup>`
    );
  });

  // 6. Footnote references [^id]
  s = s.replace(/\[\^([^\s\]]+)\]/g, (full, id) => {
    if (!ctx.footnoteDefs.has(id)) return full;
    const num = ctx.registerFootnoteRef(id);
    const slug = slugify(id, "fn");
    return stash(
      `<sup class="md-fnref"><a href="#md-fn-${slug}" id="md-fnref-${slug}" data-rf-chapter="0" data-rf-anchor="md-fn-${slug}" data-rf-noteref="1">${num}</a></sup>`
    );
  });

  // 7. Embeds ![[target|size]]
  s = s.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, rawTarget, rawSize) => {
    const target = rawTarget.trim();
    const size = (rawSize || "").trim();
    if (target.startsWith("#")) {
      const ref = target.slice(1).trim();
      const idx = ctx.embedPlaceholders.push({ ref, size }) - 1;
      return stash(`\u0000EMBED${idx}\u0000`);
    }
    const sizeAttr = size ? ` data-md-embed-size="${escapeHtml(size)}"` : "";
    const label = size && !/^\d+(?:x\d+)?$/.test(size) ? size : target;
    return stash(
      `<div class="md-embed md-embed-external" data-md-embed-target="${escapeHtml(target)}"${sizeAttr}><span class="md-embed-badge">Anexo</span><span class="md-embed-title">${escapeHtml(label)}</span></div>`
    );
  });

  // 8. Wikilinks [[target|alias]]
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, rawTarget, rawAlias) =>
    stash(renderWikilink(rawTarget, rawAlias || ""))
  );

  // 9. Images ![alt](url "title")
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, rawAlt, url, title) => {
    const { alt, width, height } = parseImageSize(rawAlt);
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    const sizeAttrs = `${width ? ` width="${width}"` : ""}${height ? ` height="${height}"` : ""}`;
    if (isSafeImageSrc(url)) {
      return stash(`<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}"${titleAttr}${sizeAttrs} loading="lazy">`);
    }
    if (!isUnsafeUri(url) && url && !/^data:/i.test(url)) {
      const altMeta = alt ? ` data-md-img-alt="${escapeHtml(alt)}"` : "";
      const wMeta = width ? ` data-md-img-width="${width}"` : "";
      const hMeta = height ? ` data-md-img-height="${height}"` : "";
      return stash(
        `<span class="md-rel-image-ph" data-md-rel-src="${escapeHtml(url)}"${altMeta}${wMeta}${hMeta}>Imagem local: ${escapeHtml(alt || url)}</span>`
      );
    }
    return escapeHtml(alt);
  });

  // 10. Inline links [label](url "title")
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, url, title) => {
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    const innerLabel = renderInline(label, ctx);
    if (isExternalUrl(url)) {
      return stash(
        `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${innerLabel}</a>`
      );
    }
    if (url.startsWith("#")) {
      const anchor = url.slice(1);
      return stash(
        `<a href="${escapeHtml(url)}" data-rf-chapter="0" data-rf-anchor="${escapeHtml(anchor)}"${titleAttr}>${innerLabel}</a>`
      );
    }
    if (isRelativeMarkdownLink(url)) {
      const { notePath, heading } = parseRelativeMarkdownLinkTarget(url);
      const slug = slugify(notePath, "nota");
      const hAttr = heading ? ` data-md-wikilink-heading="${escapeHtml(heading)}"` : "";
      return stash(
        `<a class="md-wikilink is-external" href="#md-wiki-${escapeHtml(slug)}" data-md-wikilink="${escapeHtml(notePath)}"${hAttr}${titleAttr}>${innerLabel}</a>`
      );
    }
    return innerLabel;
  });

  // 11. Reference links [label][ref]
  s = s.replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (full, label, rawRef) => {
    const key = (rawRef || label).trim().toLowerCase();
    const def = ctx.linkDefs.get(key);
    if (!def) return full;
    const titleAttr = def.title ? ` title="${escapeHtml(def.title)}"` : "";
    const innerLabel = renderInline(label, ctx);
    if (isExternalUrl(def.url)) {
      return stash(
        `<a href="${escapeHtml(def.url)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${innerLabel}</a>`
      );
    }
    if (def.url.startsWith("#")) {
      return stash(
        `<a href="${escapeHtml(def.url)}" data-rf-chapter="0" data-rf-anchor="${escapeHtml(def.url.slice(1))}"${titleAttr}>${innerLabel}</a>`
      );
    }
    if (isRelativeMarkdownLink(def.url)) {
      const { notePath, heading } = parseRelativeMarkdownLinkTarget(def.url);
      const slug = slugify(notePath, "nota");
      const hAttr = heading ? ` data-md-wikilink-heading="${escapeHtml(heading)}"` : "";
      return stash(
        `<a class="md-wikilink is-external" href="#md-wiki-${escapeHtml(slug)}" data-md-wikilink="${escapeHtml(notePath)}"${hAttr}${titleAttr}>${innerLabel}</a>`
      );
    }
    return full;
  });

  // 12. Autolinks <https://...>
  s = s.replace(/<(https?:\/\/[^\s<>]+)>/gi, (_, url) =>
    stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`)
  );

  // 13. Bare URLs (before escapeHtml so query-string '&' isn't double-escaped)
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, lead, url) => {
    const cleaned = url.replace(/[.,;:!?)]+$/, "");
    const tail = url.slice(cleaned.length);
    return `${lead}${stash(`<a href="${escapeHtml(cleaned)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cleaned)}</a>`)}${tail}`;
  });

  // Escape remaining raw HTML text
  let out = escapeHtml(s);

  // 14. Highlights ==text==
  out = out.replace(/==([^=\n]+)==/g, '<mark class="md-hl">$1</mark>');

  // 15. Strong + emphasis
  out = out.replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  out = out.replace(/___([^_\n]+)___/g, "<strong><em>$1</em></strong>");
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  out = out.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");

  // 16. Inline #tags (must contain at least one letter so #123 and #fff aren't tagged)
  out = out.replace(/(^|[\s(>])#([a-zA-ZÀ-ÿ_][\wÀ-ÿ/-]*)/g, (full, lead, rawTag) => {
    if (!/[a-zA-ZÀ-ÿ]/.test(rawTag)) return full;
    if (/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(rawTag)) return full;
    ctx.tags.add(rawTag);
    return `${lead}<button type="button" class="md-tag" data-md-tag="${escapeHtml(rawTag)}">#${escapeHtml(rawTag)}</button>`;
  });

  // Restore stashed tokens iteratively (handles nested inline links/formatting)
  let guard = 0;
  while (out.includes("\u0000T") && guard++ < 8) {
    out = out.replace(/\u0000T(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
  }
  return out;
}

function extractSectionOrBlockFromRendered(renderedHtml, headings, blocksById, ref) {
  let inner = "";
  let label = ref;
  const cleanRef = String(ref || "").replace(/^#/, "").trim();
  if (!cleanRef) return { found: false, html: "", label: "" };
  if (cleanRef.startsWith("^")) {
    const blkKey = cleanRef.slice(1).trim();
    inner = blocksById[blkKey] || blocksById[slugify(blkKey, "blk")] || "";
    label = `Bloco ^${blkKey}`;
  } else {
    const targetSlug = slugify(cleanRef, "sec");
    const hIdx = headings.findIndex((h) => h.anchorId === targetSlug || slugify(h.title, "sec") === targetSlug);
    if (hIdx >= 0) {
      const h = headings[hIdx];
      label = h.title;
      const startRx = new RegExp(`<h${h.level}\\b[^>]*id="${h.anchorId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>[\\s\\S]*?</h${h.level}>`);
      const startMatch = startRx.exec(renderedHtml);
      if (startMatch) {
        const rest = renderedHtml.slice(startMatch.index + startMatch[0].length);
        const nextRx = new RegExp(`<h([1-${h.level}])\\b`, "i");
        const endMatch = nextRx.exec(rest);
        const sectionBody = endMatch ? rest.slice(0, endMatch.index) : rest;
        inner = `${startMatch[0]}${sectionBody}`.trim();
      }
    }
  }
  return { found: Boolean(inner), html: inner, label };
}

function resolveInternalEmbeds(html, ctx) {
  if (!ctx.embedPlaceholders.length) return html;
  const resolveRef = (ref, seen = new Set()) => {
    if (seen.has(ref)) return `<div class="md-embed md-embed-cycle">Referência circular: ${escapeHtml(ref)}</div>`;
    seen.add(ref);
    const extracted = extractSectionOrBlockFromRendered(html, ctx.headings, ctx.blocksById, ref);
    if (!extracted.found) {
      return `<div class="md-embed md-embed-missing">Seção não encontrada: ${escapeHtml(ref)}</div>`;
    }
    // Strip nested embed placeholders inside transclusion to avoid infinite expansion
    const inner = extracted.html.replace(/\u0000EMBED(\d+)\u0000/g, (_, idx) => {
      const sub = ctx.embedPlaceholders[Number(idx)];
      return sub ? resolveRef(sub.ref, new Set(seen)) : "";
    });
    return `<aside class="md-embed md-embed-internal"><div class="md-embed-head">${escapeHtml(extracted.label)}</div><div class="md-embed-body">${inner}</div></aside>`;
  };

  return html.replace(/\u0000EMBED(\d+)\u0000/g, (_, idx) => {
    const item = ctx.embedPlaceholders[Number(idx)];
    return item ? resolveRef(item.ref, new Set()) : "";
  });
}

function extractDefinitions(body) {
  const linkDefs = new Map();
  const footnoteDefs = new Map();
  const lines = body.split("\n");
  const out = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fMatch) {
      const marker = fMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false;
      }
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }

    // Footnote definition: [^id]: text (+ indented continuation lines)
    const fnMatch = line.match(/^\[\^([^\s\]]+)\]:\s*(.*)$/);
    if (fnMatch) {
      const id = fnMatch[1];
      const defLines = [fnMatch[2]];
      while (i + 1 < lines.length && (/^(?:[ ]{2,}|\t)/.test(lines[i + 1]) || !lines[i + 1].trim())) {
        if (!lines[i + 1].trim()) {
          if (i + 2 < lines.length && /^(?:[ ]{2,}|\t)/.test(lines[i + 2])) {
            defLines.push("");
            i++;
            continue;
          }
          break;
        }
        defLines.push(lines[i + 1].replace(/^(?:[ ]{2,4}|\t)/, ""));
        i++;
      }
      footnoteDefs.set(id, defLines.join("\n").trim());
      continue;
    }

    // Link reference definition: [ref]: url "title"
    const linkMatch = line.match(/^\[([^\]]+)\]:\s+(\S+)(?:\s+"([^"]*)")?\s*$/);
    if (linkMatch) {
      linkDefs.set(linkMatch[1].trim().toLowerCase(), {
        url: linkMatch[2].trim(),
        title: linkMatch[3] || "",
      });
      continue;
    }

    out.push(line);
  }

  return { cleanedBody: out.join("\n"), linkDefs, footnoteDefs };
}

/** Render a complete Obsidian-Flavored Markdown document. */
export function renderMarkdownDocument(rawText, opts = {}) {
  const {
    usedIds = new Set(),
    highlight = true,
    wrapTables = true,
    includeProperties = true,
  } = opts;

  const { properties, body: rawBody, meta } = parseFrontmatter(rawText);
  const uncommented = stripObsidianComments(rawBody);
  const { cleanedBody, linkDefs, footnoteDefs } = extractDefinitions(uncommented);

  const fnOrder = [];
  const fnIndex = new Map();
  const ctx = {
    highlight,
    wrapTables,
    headings: [],
    tags: new Set(meta.tags || []),
    hasMath: false,
    hasMermaid: false,
    linkDefs,
    footnoteDefs,
    inlineFnCounter: 0,
    embedPlaceholders: [],
    blocksById: {},
    uniqueId(title) {
      const base = slugify(title, "sec");
      let id = base;
      let n = 2;
      while (usedIds.has(id)) {
        id = `${base}-${n++}`;
      }
      usedIds.add(id);
      return id;
    },
    registerFootnoteRef(id) {
      if (fnIndex.has(id)) return fnIndex.get(id);
      const num = fnOrder.push(id);
      fnIndex.set(id, num);
      return num;
    },
  };

  let bodyHtml = parseBlockContent(cleanedBody, ctx);
  bodyHtml = resolveInternalEmbeds(bodyHtml, ctx);

  // Render referenced footnotes section in citation order
  let footnotesHtml = "";
  if (fnOrder.length) {
    const items = fnOrder
      .map((id, idx) => {
        const slug = slugify(id, "fn");
        const rawDef = footnoteDefs.get(id) || "";
        const defHtml = renderInline(rawDef, ctx).replace(/\n+/g, "<br>");
        return `<li id="md-fn-${slug}" data-rf-epub-type="footnote"><span class="md-fn-num">${idx + 1}.</span> <span class="md-fn-text">${defHtml}</span> <a class="md-fn-back" href="#md-fnref-${slug}" data-rf-chapter="0" data-rf-anchor="md-fnref-${slug}" aria-label="Voltar ao texto">↩</a></li>`;
      })
      .join("\n");
    footnotesHtml = `\n<section class="md-footnotes" aria-label="Notas de rodapé"><hr class="md-footnotes-sep"><ol>${items}</ol></section>`;
  }

  const propsHtml = includeProperties ? renderFrontmatterHtml(properties) : "";
  const fullHtml = [propsHtml, bodyHtml + footnotesHtml].filter(Boolean).join("\n");

  return {
    html: fullHtml,
    headings: ctx.headings,
    properties,
    meta: { ...meta, tags: [...ctx.tags] },
    tags: [...ctx.tags],
    hasMath: ctx.hasMath,
    hasMermaid: ctx.hasMermaid,
    footnotesCount: fnOrder.length,
    blocksById: ctx.blocksById,
  };
}

function prefixEmbedIds(html, idPrefix) {
  if (!idPrefix || !html) return html;
  const escapedPrefix = escapeHtml(idPrefix);
  return html
    .replace(/\bid="([^"]+)"/g, (_, id) => `id="${escapedPrefix}${id}"`)
    .replace(/\bdata-rf-anchor="([^"]+)"/g, (_, anchor) =>
      anchor.startsWith("releaf-action-") ? `data-rf-anchor="${anchor}"` : `data-rf-anchor="${escapedPrefix}${anchor}"`
    )
    .replace(/\bhref="#([^"]+)"/g, (_, frag) =>
      frag.startsWith("md-wiki-") || frag.startsWith("releaf-action-")
        ? `href="#${frag}"`
        : `href="#${escapedPrefix}${frag}"`
    );
}

/** Render a full note or a specific #section / #^block for cross-file transclusion. */
export function renderMarkdownEmbed(rawText, ref = "", opts = {}) {
  const rendered = renderMarkdownDocument(rawText, {
    usedIds: opts.usedIds || new Set(),
    highlight: true,
    wrapTables: true,
    includeProperties: false,
  });
  const cleanRef = String(ref || "").replace(/^#/, "").trim();
  const idPrefix = String(opts.idPrefix || "");

  if (!cleanRef) {
    return {
      found: true,
      html: prefixEmbedIds(rendered.html, idPrefix),
      label: rendered.meta?.title || rendered.headings?.[0]?.title || "",
      hasMath: Boolean(rendered.hasMath),
      hasMermaid: Boolean(rendered.hasMermaid),
    };
  }

  const extracted = extractSectionOrBlockFromRendered(
    rendered.html,
    rendered.headings,
    rendered.blocksById,
    cleanRef
  );
  if (!extracted.found) {
    return {
      found: false,
      html: "",
      label: cleanRef,
      hasMath: false,
      hasMermaid: false,
    };
  }

  return {
    found: true,
    html: prefixEmbedIds(extracted.html, idPrefix),
    label: extracted.label,
    hasMath: /data-math-tex="/.test(extracted.html),
    hasMermaid: /data-md-mermaid="1"/.test(extracted.html),
  };
}

/** Shared authorial Releaf Mermaid theme configuration for reading mode, Live Preview, and split preview. */
export function getMermaidThemeConfig(paper = "original") {
  const fontFamily = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  const sharedLayout = {
    flowchart: {
      useMaxWidth: true,
      htmlLabels: true,
      curve: "basis",
      padding: 18,
      wrappingWidth: 220,
      nodeSpacing: 48,
      rankSpacing: 56,
      diagramPadding: 16,
    },
    sequence: {
      useMaxWidth: true,
      actorMargin: 46,
      boxMargin: 12,
      noteMargin: 12,
      messageMargin: 38,
      mirrorActors: false,
    },
    pie: {
      textPosition: 0.72,
    },
    mindmap: {
      padding: 16,
    },
  };

  if (paper === "dark") {
    return {
      theme: "base",
      ...sharedLayout,
      themeVariables: {
        darkMode: true,
        background: "transparent",
        fontFamily,
        fontSize: "14px",
        primaryColor: "#1f2b27",
        primaryTextColor: "#e6efe9",
        primaryBorderColor: "#3f7d64",
        secondaryColor: "#23262e",
        secondaryTextColor: "#dbe2ec",
        secondaryBorderColor: "#465063",
        tertiaryColor: "#1a1e24",
        tertiaryTextColor: "#cbd4e2",
        tertiaryBorderColor: "#384152",
        lineColor: "#7ea194",
        edgeLabelBackground: "#1b1f24",
        clusterBkg: "#181d22",
        clusterBorder: "#32453e",
        actorBkg: "#1f2b27",
        actorBorder: "#3f7d64",
        actorTextColor: "#e6efe9",
        actorLineColor: "#506860",
        signalColor: "#89a89d",
        signalTextColor: "#e6efe9",
        labelBoxBkgColor: "#23262e",
        labelBoxBorderColor: "#465063",
        labelTextColor: "#dbe2ec",
        noteBkgColor: "#2d2820",
        noteTextColor: "#f0e3cf",
        noteBorderColor: "#8f6f42",
        pie1: "#5ea88a",
        pie2: "#7393ab",
        pie3: "#d4ab74",
        pie4: "#948cb5",
        pie5: "#6f9c92",
        pie6: "#c48a84",
        pieStrokeColor: "#1e2024",
        pieStrokeWidth: "1.5px",
        pieOuterStrokeColor: "#3a454f",
        pieOuterStrokeWidth: "1px",
        pieOpacity: "0.86",
        pieTitleTextColor: "#eceef2",
        pieSectionTextColor: "#141517",
        pieLegendTextColor: "#cfd5e0",
        cScale0: "#1f2b27",
        cScale1: "#242c36",
        cScale2: "#2c2820",
        cScale3: "#282433",
      },
    };
  }

  if (paper === "night") {
    return {
      theme: "base",
      ...sharedLayout,
      themeVariables: {
        darkMode: true,
        background: "transparent",
        fontFamily,
        fontSize: "14px",
        primaryColor: "#101916",
        primaryTextColor: "#e4ede8",
        primaryBorderColor: "#336b54",
        secondaryColor: "#12151a",
        secondaryTextColor: "#d9e0ea",
        secondaryBorderColor: "#3a4252",
        tertiaryColor: "#0a0c0f",
        tertiaryTextColor: "#c8d1df",
        tertiaryBorderColor: "#2c3442",
        lineColor: "#6d8f82",
        edgeLabelBackground: "#000000",
        clusterBkg: "#0a0d0c",
        clusterBorder: "#263630",
        actorBkg: "#101916",
        actorBorder: "#336b54",
        actorTextColor: "#e4ede8",
        actorLineColor: "#405950",
        signalColor: "#78998c",
        signalTextColor: "#e4ede8",
        labelBoxBkgColor: "#12151a",
        labelBoxBorderColor: "#3a4252",
        labelTextColor: "#d9e0ea",
        noteBkgColor: "#1c1812",
        noteTextColor: "#eadcc5",
        noteBorderColor: "#6e5633",
        pie1: "#4d9478",
        pie2: "#64849c",
        pie3: "#c49a64",
        pie4: "#847ca3",
        pie5: "#5e8a80",
        pie6: "#b37b75",
        pieStrokeColor: "#000000",
        pieStrokeWidth: "1.5px",
        pieOuterStrokeColor: "#1f262e",
        pieOuterStrokeWidth: "1px",
        pieOpacity: "0.86",
        pieTitleTextColor: "#e5eaf2",
        pieSectionTextColor: "#0b0d0e",
        pieLegendTextColor: "#c7cfdc",
        cScale0: "#101916",
        cScale1: "#121820",
        cScale2: "#1a1712",
        cScale3: "#18141f",
      },
    };
  }

  if (paper === "sepia") {
    return {
      theme: "base",
      ...sharedLayout,
      themeVariables: {
        darkMode: false,
        background: "transparent",
        fontFamily,
        fontSize: "14px",
        primaryColor: "#eee2cc",
        primaryTextColor: "#3b2e20",
        primaryBorderColor: "#b89672",
        secondaryColor: "#f3ead9",
        secondaryTextColor: "#4a3b2a",
        secondaryBorderColor: "#c9b092",
        tertiaryColor: "#faf4e8",
        tertiaryTextColor: "#3b2e20",
        tertiaryBorderColor: "#d6c2a8",
        lineColor: "#8c6d4d",
        edgeLabelBackground: "#f7f1e3",
        clusterBkg: "#f1e7d5",
        clusterBorder: "#cfb798",
        actorBkg: "#eee2cc",
        actorBorder: "#b89672",
        actorTextColor: "#3b2e20",
        actorLineColor: "#a88d6e",
        signalColor: "#8c6d4d",
        signalTextColor: "#3b2e20",
        labelBoxBkgColor: "#f3ead9",
        labelBoxBorderColor: "#c9b092",
        labelTextColor: "#3b2e20",
        noteBkgColor: "#f6ebd4",
        noteTextColor: "#3b2e20",
        noteBorderColor: "#c7a97e",
        pie1: "#b5916b",
        pie2: "#8fa694",
        pie3: "#cfa97c",
        pie4: "#b59995",
        pie5: "#c79e6c",
        pie6: "#9e9484",
        pieStrokeColor: "#f7f2e7",
        pieStrokeWidth: "1.5px",
        pieOuterStrokeColor: "#d6c2a8",
        pieOuterStrokeWidth: "1px",
        pieOpacity: "0.88",
        pieTitleTextColor: "#3b2e20",
        pieSectionTextColor: "#2f2418",
        pieLegendTextColor: "#5e503d",
        cScale0: "#dfd0b4",
        cScale1: "#c9d4cb",
        cScale2: "#d8c3ae",
        cScale3: "#c9bfb8",
      },
    };
  }

  return {
    theme: "base",
    ...sharedLayout,
    themeVariables: {
      darkMode: false,
      background: "transparent",
      fontFamily,
      fontSize: "14px",
      primaryColor: "#eaf4ef",
      primaryTextColor: "#1f332a",
      primaryBorderColor: "#7fb89d",
      secondaryColor: "#f3f1eb",
      secondaryTextColor: "#2f353d",
      secondaryBorderColor: "#bcc2ca",
      tertiaryColor: "#faf9f5",
      tertiaryTextColor: "#2f353d",
      tertiaryBorderColor: "#d2d6dc",
      lineColor: "#42594e",
      edgeLabelBackground: "#f7f6f2",
      clusterBkg: "#f1f0ea",
      clusterBorder: "#b9c4be",
      actorBkg: "#eaf4ef",
      actorBorder: "#6fa88d",
      actorTextColor: "#1f332a",
      actorLineColor: "#637a70",
      signalColor: "#42594e",
      signalTextColor: "#23292d",
      labelBoxBkgColor: "#f3f1eb",
      labelBoxBorderColor: "#b8c0c8",
      labelTextColor: "#2f353d",
      noteBkgColor: "#f8f0df",
      noteTextColor: "#42331f",
      noteBorderColor: "#d4b282",
      pie1: "#7fb89d",
      pie2: "#8fb0bc",
      pie3: "#dbb685",
      pie4: "#ada4c7",
      pie5: "#9ad4b8",
      pie6: "#d1a39d",
      pieStrokeColor: "#f7f6f2",
      pieStrokeWidth: "1.5px",
      pieOuterStrokeColor: "#d0d5d2",
      pieOuterStrokeWidth: "1px",
      pieOpacity: "0.92",
      pieTitleTextColor: "#232528",
      pieSectionTextColor: "#1f2b26",
      pieLegendTextColor: "#474c54",
      cScale0: "#cfe6da",
      cScale1: "#ccdde6",
      cScale2: "#e8d6b8",
      cScale3: "#d7d0e6",
    },
  };
}

/** Post-process rendered Mermaid SVGs (editorial timeline: clean horizontal line, accent dots, no dangling dashed arrows). */
export function polishMermaidSvg(container) {
  const svg = container?.querySelector?.("svg");
  if (!svg) return;
  const axisLine = svg.querySelector(".lineWrapper line");
  const timelineNodes = [...svg.querySelectorAll(".timeline-node")];
  if (!axisLine || !timelineNodes.length) return;

  const ns = "http://www.w3.org/2000/svg";
  const svgRect = svg.getBoundingClientRect?.();
  const ctm = svg.getScreenCTM?.();
  if (!svgRect || !svgRect.width || !ctm) return;
  const inv = ctm.inverse();

  const toSvgPt = (clientX, clientY) => {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    return pt.matrixTransform(inv);
  };

  // Pick the true horizontal axis by geometry (widest horizontal line in the SVG, not fragile class order).
  let axisEl = null;
  let bestSpan = 0;
  for (const ln of svg.querySelectorAll("line")) {
    const r = ln.getBoundingClientRect();
    if (r.width > bestSpan && r.width > r.height * 4) {
      bestSpan = r.width;
      axisEl = ln;
    }
  }
  if (!axisEl) return;
  const axisRect = axisEl.getBoundingClientRect();
  const axisY = toSvgPt(axisRect.left, axisRect.top + axisRect.height / 2).y;

  // Hide default arrowhead on the main horizontal axis line.
  axisEl.removeAttribute("marker-end");
  axisEl.setAttribute("marker-end", "none");
  axisEl.classList.add("releaf-tl-axis");

  // Hide Mermaid's default dangling vertical dashed lines; we draw clean editorial ticks below.
  for (const ln of svg.querySelectorAll("line[stroke-dasharray]")) {
    ln.style.display = "none";
  }

  // Classify upper (year/title) vs lower (event description) labels and collect exact dot positions.
  const xs = [];
  let topBottomY = axisY;
  let botTopY = axisY;
  for (const node of timelineNodes) {
    const textEl = node.querySelector("text");
    if (!textEl) continue;
    const r = textEl.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const center = toSvgPt(r.left + r.width / 2, r.top + r.height / 2);
    if (center.y < axisY) {
      textEl.classList.add("releaf-tl-year");
      xs.push(center.x);
      const bot = toSvgPt(r.left + r.width / 2, r.bottom).y;
      if (bot < axisY) topBottomY = Math.min(topBottomY, bot);
    } else {
      textEl.classList.add("releaf-tl-desc");
      const top = toSvgPt(r.left + r.width / 2, r.top).y;
      if (top > axisY) botTopY = Math.max(botTopY, top);
    }
  }

  // Deduplicate milestone x-coordinates (merge values within 4 SVG units).
  const uniqueXs = [];
  for (const x of xs.sort((a, b) => a - b)) {
    if (!uniqueXs.length || Math.abs(x - uniqueXs[uniqueXs.length - 1]) > 4) {
      uniqueXs.push(x);
    }
  }

  // Draw clean vertical ticks + accent milestone dots directly on the horizontal axis.
  svg.querySelector(".releaf-tl-dots")?.remove();
  const group = document.createElementNS(ns, "g");
  group.setAttribute("class", "releaf-tl-dots");
  const tickTop = Math.min(axisY - 12, topBottomY + 12);
  const tickBot = Math.max(axisY + 12, botTopY - 12);
  for (const x of uniqueXs) {
    const tick = document.createElementNS(ns, "line");
    tick.setAttribute("class", "releaf-tl-tick");
    tick.setAttribute("x1", String(x));
    tick.setAttribute("x2", String(x));
    tick.setAttribute("y1", String(tickTop));
    tick.setAttribute("y2", String(botTopY > axisY + 20 ? tickBot : axisY));
    group.appendChild(tick);

    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("class", "releaf-tl-dot");
    dot.setAttribute("cx", String(x));
    dot.setAttribute("cy", String(axisY));
    dot.setAttribute("r", "5");
    group.appendChild(dot);
  }
  svg.appendChild(group);
  svg.classList.add("releaf-tl-polished");
}

/** Legacy wrapper kept for backward compatibility (v019_tier1.test.mjs & ebook-adapter.js). */
export function parseMarkdownToHtml(mdText, usedIds = new Set(), opts = {}) {
  const res = renderMarkdownDocument(mdText, {
    usedIds,
    highlight: false,
    wrapTables: false,
    includeProperties: false,
    ...opts,
  });
  return { html: res.html, headings: res.headings };
}
