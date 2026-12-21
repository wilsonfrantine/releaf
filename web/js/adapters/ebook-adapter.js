import { computeFileFingerprint } from "../storage.js";
import { fileStem } from "../utils.js";
import { ensureJsZip } from "../vendor-loader.js";

const MAX_LOADED_CHAPTERS = 8;

const FORMAT_META = {
  epub: { kind: "epub", formatLabel: "EPUB" },
  md: { kind: "md", formatLabel: "MD" },
  markdown: { kind: "md", formatLabel: "MD" },
  txt: { kind: "txt", formatLabel: "TXT" },
};

const MIME_TO_EXT = {
  "application/epub+zip": "epub",
  "application/epub": "epub",
  "text/markdown": "md",
  "text/x-markdown": "md",
  "text/plain": "txt",
};

const STRIP_TAGS = new Set([
  "script",
  "style",
  "link",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "meta",
  "base",
  "noscript",
  "template",
  "audio",
  "video",
  "source",
  "track",
  "canvas",
  "dialog",
  "marquee",
  "foreignobject",
  "animate",
  "set",
  "animatemotion",
  "animatetransform",
  "use",
]);

const SAFE_MATHML_TAGS = new Set([
  "math",
  "mrow",
  "mi",
  "mo",
  "mn",
  "msup",
  "msub",
  "msubsup",
  "mfrac",
  "msqrt",
  "mroot",
  "mtext",
  "mtable",
  "mtr",
  "mtd",
  "mover",
  "munder",
  "munderover",
  "mspace",
  "mpadded",
  "mstyle",
  "mfenced",
  "semantics",
  "annotation",
]);

export function isSafeMathTag(tag) {
  return SAFE_MATHML_TAGS.has(String(tag || "").toLowerCase());
}

export function extractSafeStyleProps(declText) {
  const props = {};
  const raw = String(declText || "");
  if (!raw || /url\s*\(|expression\s*\(|javascript:/i.test(raw)) return props;
  for (const part of raw.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).replace(/!important/gi, "").trim().toLowerCase();
    if (!val) continue;
    if (key === "text-align") {
      if (["left", "center", "right", "justify"].includes(val)) props.align = val;
    } else if (key === "font-style") {
      if (val === "italic" || val === "oblique") props.italic = true;
    } else if (key === "font-weight") {
      if (val === "bold" || val === "bolder" || /^[6-9]00$/.test(val)) props.bold = true;
    } else if (key === "font-variant" || key === "font-variant-caps") {
      if (val.includes("small-caps")) props.smallcaps = true;
    } else if (key === "text-indent") {
      const m = val.match(/^(-?\d+(?:\.\d+)?)(em|rem|px|%|pt|ch)?$/);
      if (m) {
        const num = Number(m[1]);
        const unit = m[2] || "px";
        if (num === 0) props.indent = "0";
        else if ((unit === "em" || unit === "rem" || unit === "ch") && num >= 0.5) props.indent = "1";
        else if ((unit === "px" || unit === "pt") && num >= 8) props.indent = "1";
        else if (unit === "%" && num >= 1) props.indent = "1";
      }
    } else if (key === "page-break-before" || key === "break-before") {
      if (val === "always" || val === "page") props.breakBefore = true;
    } else if (key === "margin-left" || key === "padding-left") {
      const m = val.match(/^(\d+(?:\.\d+)?)(em|rem|px|%|pt|ch)?$/);
      if (m) {
        const num = Number(m[1]);
        const unit = m[2] || "px";
        if ((unit === "em" || unit === "rem" || unit === "ch") && num >= 1.2) props.blockIndent = true;
        else if ((unit === "px" || unit === "pt") && num >= 18) props.blockIndent = true;
        else if (unit === "%" && num >= 4) props.blockIndent = true;
      }
    } else if (key === "margin-right" || key === "padding-right") {
      const m = val.match(/^(\d+(?:\.\d+)?)(em|rem|px|%|pt|ch)?$/);
      if (m) {
        const num = Number(m[1]);
        const unit = m[2] || "px";
        if ((unit === "em" || unit === "rem" || unit === "ch") && num >= 1.2) props.blockEndIndent = true;
        else if ((unit === "px" || unit === "pt") && num >= 18) props.blockEndIndent = true;
        else if (unit === "%" && num >= 4) props.blockEndIndent = true;
      }
    } else if (key === "font-size") {
      const m = val.match(/^(\d+(?:\.\d+)?)(em|rem|%|px|pt)?$/);
      if (m) {
        const num = Number(m[1]);
        const unit = m[2] || "px";
        if ((unit === "em" || unit === "rem") && num > 0 && num <= 0.92) props.small = true;
        else if (unit === "%" && num > 0 && num <= 92) props.small = true;
        else if ((unit === "px" || unit === "pt") && num > 0 && num <= 14) props.small = true;
      }
    } else if (key === "text-decoration" || key === "text-decoration-line") {
      if (val.includes("underline")) props.decoration = "underline";
      else if (val.includes("line-through")) props.decoration = "line-through";
    } else if (key === "white-space") {
      if (val === "pre-line" || val === "pre-wrap") props.ws = "pre-line";
    }
  }
  return props;
}

export function parseSafeEditorialStylesheet(cssText) {
  const map = new Map(); // simple selector (e.g. ".center", "p.epigraph", ".italic") -> props
  if (!cssText) return map;
  // Strip comments and ignore @-rules (fonts, media, imports, etc.)
  let clean = String(cssText).replace(/\/\*[\s\S]*?\*\//g, "");
  clean = clean.replace(/@(?:font-face|keyframes|charset|namespace|import|supports|page)[^{;]*(?:\{[^{}]*\}|;)/gi, "");
  clean = clean.replace(/@media[^{]*\{([\s\S]*?\}\s*)\}/gi, "");

  const ruleRx = /([^{}]+)\{([^{}]+)\}/g;
  let match;
  let count = 0;
  while ((match = ruleRx.exec(clean)) !== null && count < 600) {
    count++;
    const props = extractSafeStyleProps(match[2]);
    if (!Object.keys(props).length) continue;
    for (const selRaw of match[1].split(",")) {
      const sel = selRaw.trim().toLowerCase();
      // Keep only simple class or tag.class selectors (fast & safe)
      if (!sel || !/^(?:[a-z][a-z0-9]*)?\.[a-z_-][a-z0-9_-]*$/.test(sel)) continue;
      const prev = map.get(sel) || {};
      map.set(sel, { ...prev, ...props });
    }
  }
  return map;
}

function applySafeEditorialAttributes(node, props) {
  if (!node || !props) return;
  if (props.align && !node.hasAttribute("data-rf-align")) {
    node.setAttribute("data-rf-align", props.align);
  }
  if (props.italic && !node.hasAttribute("data-rf-italic")) {
    node.setAttribute("data-rf-italic", "1");
  }
  if (props.bold && !node.hasAttribute("data-rf-bold")) {
    node.setAttribute("data-rf-bold", "1");
  }
  if (props.smallcaps && !node.hasAttribute("data-rf-smallcaps")) {
    node.setAttribute("data-rf-smallcaps", "1");
  }
  if (props.indent && !node.hasAttribute("data-rf-indent")) {
    node.setAttribute("data-rf-indent", props.indent);
  }
  if (props.breakBefore && !node.hasAttribute("data-rf-break-before")) {
    node.setAttribute("data-rf-break-before", "1");
  }
  if (props.blockIndent && !node.hasAttribute("data-rf-block-indent")) {
    node.setAttribute("data-rf-block-indent", "1");
  }
  if (props.blockEndIndent && !node.hasAttribute("data-rf-block-end-indent")) {
    node.setAttribute("data-rf-block-end-indent", "1");
  }
  if (props.small && !node.hasAttribute("data-rf-small")) {
    node.setAttribute("data-rf-small", "1");
  }
  if (props.decoration && !node.hasAttribute("data-rf-decoration")) {
    node.setAttribute("data-rf-decoration", props.decoration);
  }
  if (props.ws && !node.hasAttribute("data-rf-ws")) {
    node.setAttribute("data-rf-ws", props.ws);
  }
}

export function extractOpfMetadata(opfDoc, fallbackTitle = "") {
  const getText = (tag) => firstByTag(opfDoc, tag)?.textContent?.trim() || "";
  const rawDesc = getText("description");
  let description = "";
  if (rawDesc) {
    try {
      const parsed = new DOMParser().parseFromString(rawDesc, "text/html");
      description = (parsed.body?.textContent || rawDesc).replace(/\s+/g, " ").trim();
    } catch {
      description = rawDesc.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }
  }
  const rawLang = getText("language");
  const language = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(rawLang) ? rawLang : "";
  const rawDate = getText("date");
  const pubDate = rawDate ? rawDate.slice(0, 10) : "";
  return {
    title: getText("title") || fallbackTitle,
    author: getText("creator"),
    language,
    description,
    publisher: getText("publisher"),
    pubDate,
  };
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp|avif);/i;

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

const MIME_BY_EXT = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function normalizeZipPath(path) {
  const clean = String(path || "").replace(/\\/g, "/").split("#")[0].split("?")[0];
  const parts = [];
  for (const seg of clean.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

function resolveZipPath(baseFile, relativeHref) {
  const [rawPath, hashPart] = String(relativeHref || "").split("#");
  const decoded = (() => {
    try {
      return decodeURIComponent(rawPath);
    } catch {
      return rawPath;
    }
  })();
  let resolved;
  if (!decoded) {
    resolved = normalizeZipPath(baseFile);
  } else if (decoded.startsWith("/")) {
    resolved = normalizeZipPath(decoded);
  } else {
    const idx = baseFile.lastIndexOf("/");
    const dir = idx >= 0 ? baseFile.slice(0, idx + 1) : "";
    resolved = normalizeZipPath(dir + decoded);
  }
  return { path: resolved, anchorId: hashPart || "" };
}

function guessMime(path, declared = "") {
  if (declared && declared.includes("/")) return declared;
  const ext = String(path || "").split(".").pop()?.toLowerCase() || "";
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function extractBodyText(html) {
  const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
  return parsed.body?.textContent || "";
}

function sanitizeXmlLocalName(node, name) {
  return node.localName === name || node.nodeName?.toLowerCase().endsWith(`:${name}`);
}

function firstByTag(root, tag) {
  const direct = root.getElementsByTagName(tag);
  if (direct.length) return direct[0];
  const all = root.getElementsByTagName("*");
  for (const el of all) {
    if (sanitizeXmlLocalName(el, tag)) return el;
  }
  return null;
}

function allByTag(root, tag) {
  const out = [];
  const all = root.getElementsByTagName("*");
  for (const el of all) {
    if (sanitizeXmlLocalName(el, tag)) out.push(el);
  }
  return out;
}

function extractInlineMd(text) {
  let out = escapeHtml(text);
  // Inline code placeholders so formatting chars inside code are untouched
  const codeTokens = [];
  out = out.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  // Images ![alt](url)
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
    const safeUrl = /^(https?:|data:image\/(png|jpe?g|gif|webp|avif);)/i.test(url) ? url : "";
    return safeUrl ? `<img src="${escapeHtml(safeUrl)}" alt="${alt}" loading="lazy">` : alt;
  });
  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    if (/^(https?:|mailto:)/i.test(url)) {
      return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
    if (url.startsWith("#")) {
      return `<a href="${escapeHtml(url)}" data-rf-anchor="${escapeHtml(url.slice(1))}">${label}</a>`;
    }
    return label;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || "");
  return out;
}

export function parseMarkdownToHtml(mdText, usedIds = new Set()) {
  const lines = String(mdText || "").replace(/\r\n?/g, "\n").split("\n");
  const html = [];
  const headings = [];
  let i = 0;

  const uniqueId = (title) => {
    const base = slugify(title, "sec");
    let id = base;
    let n = 2;
    while (usedIds.has(id)) {
      id = `${base}-${n++}`;
    }
    usedIds.add(id);
    return id;
  };

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```([^\s`]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      const safeLang = lang.replace(/[^a-zA-Z0-9_+#.-]/g, "");
      const cls = safeLang ? ` class="language-${escapeHtml(safeLang)}"` : "";
      const badge = escapeHtml(safeLang || "código");
      html.push(
        `<div class="md-code-block"><div class="md-code-head"><span class="md-code-lang">${badge}</span><button type="button" class="md-code-copy-btn" data-md-copy-code="1" aria-label="Copiar código">Copiar</button></div><pre><code${cls}>${escapeHtml(codeLines.join("\n"))}</code></pre></div>`
      );
      continue;
    }

    // ATX heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawTitle = headingMatch[2].trim();
      const id = uniqueId(rawTitle);
      headings.push({ level, title: rawTitle, anchorId: id });
      html.push(`<h${level} id="${escapeHtml(id)}">${extractInlineMd(rawTitle)}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|===+|\*\*\*+|___+)\s*$/.test(line)) {
      html.push("<hr>");
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      html.push(`<blockquote>${parseMarkdownToHtml(quoteLines.join("\n"), usedIds).html}</blockquote>`);
      continue;
    }

    // Markdown table
    if (
      i + 1 < lines.length &&
      line.includes("|") &&
      /^\s*\|?\s*:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)*\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const splitRow = (row) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = splitRow(line);
      const alignments = splitRow(lines[i + 1]).map((cell) => {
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
        rows.push(splitRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h, idx) => `<th${alignAttr(idx)}>${extractInlineMd(h)}</th>`).join("")}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows
            .map((r) => `<tr>${headers.map((_, idx) => `<td${alignAttr(idx)}>${extractInlineMd(r[idx] || "")}</td>`).join("")}</tr>`)
            .join("")}</tbody>`
        : "";
      html.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Unordered / Ordered lists (supports nesting by indentation and GFM task lists)
    const listRx = /^([ \t]*)(?:([-*+])|(\d+[.)]))\s+(.+)$/;
    if (listRx.test(line)) {
      const stack = [];
      const out = [];
      const renderListItem = (tag, text) => {
        if (tag === "ul") {
          const taskMatch = text.match(/^\[([ xX])\]\s+(.+)$/);
          if (taskMatch) {
            const done = taskMatch[1].toLowerCase() === "x";
            return `<li class="md-task-item${done ? " is-done" : ""}"><span class="md-task-box" aria-hidden="true">${done ? "✓" : ""}</span><span class="md-task-text">${extractInlineMd(taskMatch[2])}</span>`;
          }
        }
        return `<li>${extractInlineMd(text)}`;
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

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|```|\s*>\s?|\s*[-*+]\s+|\s*\d+[.)]\s+|\s*(?:---+|===+|\*\*\*+|___+)\s*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length) {
      html.push(`<p>${extractInlineMd(paraLines.join(" "))}</p>`);
    } else {
      i++;
    }
  }

  return { html: html.join("\n"), headings };
}

export class EbookDocumentAdapter {
  static resolveExt(file) {
    const rawName = String(file?.name || "");
    if (rawName.includes(".")) {
      const ext = rawName.split(".").pop()?.toLowerCase() || "";
      if (FORMAT_META[ext]) return ext;
    }
    const mime = String(file?.type || "").split(";")[0].trim().toLowerCase();
    return MIME_TO_EXT[mime] || "";
  }

  static canHandle(file) {
    return Boolean(EbookDocumentAdapter.resolveExt(file));
  }

  async open(file) {
    const ext = EbookDocumentAdapter.resolveExt(file);
    const meta = FORMAT_META[ext];
    if (!meta) {
      throw new Error(`Formato não suportado: .${ext || "?"}`);
    }
    const contentIdPromise = computeFileFingerprint(file);
    let doc;
    if (meta.kind === "epub") {
      doc = await this.#openEpub(file, meta);
    } else if (meta.kind === "md") {
      doc = await this.#openMarkdown(file, meta);
    } else {
      doc = await this.#openText(file, meta);
    }
    doc.contentId = (await contentIdPromise) || null;
    return doc;
  }

  async #openEpub(file, meta) {
    const JSZip = await ensureJsZip();
    let zip = await JSZip.loadAsync(file);
    const blobCache = new Map(); // normPath -> { url, refs }
    const chapterBlobs = new Map(); // chIdx (-1 for cover) -> Set<normPath>
    const loadedOrder = [];

    const getZipEntry = (zipPath) => {
      if (!zip) return null;
      const direct = zip.file(zipPath);
      if (direct) return direct;
      const lower = zipPath.toLowerCase();
      for (const name of Object.keys(zip.files)) {
        if (!zip.files[name].dir && name.toLowerCase() === lower) {
          return zip.files[name];
        }
      }
      return null;
    };

    const getChapterBlobUrl = async (chKey, zipPath, mediaType = "") => {
      const norm = normalizeZipPath(zipPath);
      let usedSet = chapterBlobs.get(chKey);
      if (!usedSet) {
        usedSet = new Set();
        chapterBlobs.set(chKey, usedSet);
      }

      if (blobCache.has(norm)) {
        const rec = blobCache.get(norm);
        if (!usedSet.has(norm)) {
          usedSet.add(norm);
          rec.refs += 1;
        }
        return rec.url;
      }

      const entry = getZipEntry(norm);
      if (!entry) return "";
      const data = await entry.async("uint8array");
      const blob = new Blob([data], { type: guessMime(norm, mediaType) });
      const url = URL.createObjectURL(blob);
      blobCache.set(norm, { url, refs: 1 });
      usedSet.add(norm);
      return url;
    };

    const releaseChapterBlobs = (chKey) => {
      const usedSet = chapterBlobs.get(chKey);
      if (!usedSet) return;
      for (const norm of usedSet) {
        const rec = blobCache.get(norm);
        if (!rec) continue;
        rec.refs -= 1;
        if (rec.refs <= 0) {
          try {
            URL.revokeObjectURL(rec.url);
          } catch {
            // ignore
          }
          blobCache.delete(norm);
        }
      }
      chapterBlobs.delete(chKey);
    };

    const containerEntry = getZipEntry("META-INF/container.xml");
    if (!containerEntry) {
      throw new Error("EPUB inválido: META-INF/container.xml ausente.");
    }
    const parser = new DOMParser();
    const containerDoc = parser.parseFromString(await containerEntry.async("string"), "application/xml");
    const rootfileEl = firstByTag(containerDoc, "rootfile");
    const opfPath = normalizeZipPath(rootfileEl?.getAttribute("full-path") || "");
    const opfEntry = opfPath ? getZipEntry(opfPath) : null;
    if (!opfEntry) {
      throw new Error("EPUB inválido: arquivo OPF não encontrado.");
    }

    const opfDoc = parser.parseFromString(await opfEntry.async("string"), "application/xml");
    const opfMeta = extractOpfMetadata(opfDoc, fileStem(file.name));
    const bookTitle = opfMeta.title;
    const bookAuthor = opfMeta.author;
    const cssCache = new Map(); // normPath -> Map(selector -> safeProps)

    const loadSafeCss = async (zipPath) => {
      const norm = normalizeZipPath(zipPath);
      if (cssCache.has(norm)) return cssCache.get(norm);
      const entry = getZipEntry(norm);
      if (!entry) {
        const empty = new Map();
        cssCache.set(norm, empty);
        return empty;
      }
      try {
        const cssText = await entry.async("string");
        const parsed = parseSafeEditorialStylesheet(cssText);
        cssCache.set(norm, parsed);
        return parsed;
      } catch {
        const empty = new Map();
        cssCache.set(norm, empty);
        return empty;
      }
    };

    const manifest = new Map();
    const pathToManifest = new Map();
    for (const item of allByTag(opfDoc, "item")) {
      const id = item.getAttribute("id");
      const href = item.getAttribute("href");
      if (!id || !href) continue;
      const entryObj = {
        id,
        path: resolveZipPath(opfPath, href).path,
        mediaType: item.getAttribute("media-type") || "",
        properties: item.getAttribute("properties") || "",
      };
      manifest.set(id, entryObj);
      if (!pathToManifest.has(entryObj.path)) {
        pathToManifest.set(entryObj.path, entryObj);
      }
      const lowerPath = entryObj.path.toLowerCase();
      if (!pathToManifest.has(lowerPath)) {
        pathToManifest.set(lowerPath, entryObj);
      }
    }

    const spineEl = firstByTag(opfDoc, "spine");
    const spineIds = [];
    for (const ref of allByTag(opfDoc, "itemref")) {
      const idref = ref.getAttribute("idref");
      if (idref && manifest.has(idref)) spineIds.push(idref);
    }
    if (!spineIds.length) {
      throw new Error("EPUB sem capítulos legíveis no spine.");
    }

    const pathToChapterIndex = new Map();
    const spineItems = [];
    for (const idref of spineIds) {
      const item = manifest.get(idref);
      if (!item || !getZipEntry(item.path)) continue;
      const idx = spineItems.length;
      pathToChapterIndex.set(item.path, idx);
      pathToChapterIndex.set(item.path.toLowerCase(), idx);
      spineItems.push(item);
    }

    if (!spineItems.length) {
      throw new Error("Não foi possível extrair conteúdo deste EPUB.");
    }

    // Parse TOC (EPUB3 nav first, fallback to toc.ncx)
    const outline = await this.#parseEpubOutline({
      manifest,
      spineEl,
      getZipEntry,
      parser,
      pathToChapterIndex,
    });

    const outlineTitleByChapter = new Map();
    for (const o of outline) {
      if (!outlineTitleByChapter.has(o.chapterIndex) && o.title) {
        outlineTitleByChapter.set(o.chapterIndex, o.title);
      }
    }

    const chapters = spineItems.map((item, idx) => {
      const entry = getZipEntry(item.path);
      const rawSize = entry?._data?.uncompressedSize || 0;
      const estWords = rawSize > 0 ? Math.max(1, Math.round(rawSize / 9)) : 0;
      const outlineTitle = outlineTitleByChapter.get(idx);
      return {
        index: idx,
        path: item.path,
        title: outlineTitle || `Capítulo ${idx + 1}`,
        _hasOutlineTitle: Boolean(outlineTitle),
        html: null,
        text: null,
        wordCount: estWords,
        wordStart: 0,
        _exactWords: false,
      };
    });

    // Locate cover image (EPUB3 properties="cover-image", EPUB2 meta[name="cover"], or manifest id/path)
    let coverItem = [...manifest.values()].find((m) =>
      m.properties.split(/\s+/).includes("cover-image"),
    );
    if (!coverItem) {
      const metaEls = allByTag(opfDoc, "meta");
      const coverMeta = metaEls.find((m) => m.getAttribute("name")?.toLowerCase() === "cover");
      const coverId = coverMeta?.getAttribute("content");
      if (coverId && manifest.has(coverId)) {
        coverItem = manifest.get(coverId);
      }
    }
    if (!coverItem) {
      coverItem = [...manifest.values()].find(
        (m) =>
          m.mediaType.startsWith("image/") &&
          /(?:^|\/)cover/i.test(`${m.id}/${m.path}`),
      );
    }
    const coverUrl = coverItem ? await getChapterBlobUrl(-1, coverItem.path, coverItem.mediaType) : null;

    // Ensure the cover / opening pre-textual page (chapter 0) is always reachable from the outline
    const guideCoverRef = allByTag(opfDoc, "reference").find(
      (r) => (r.getAttribute("type") || "").toLowerCase() === "cover",
    );
    const guideCoverPath = guideCoverRef?.getAttribute("href")
      ? resolveZipPath(opfPath, guideCoverRef.getAttribute("href")).path
      : "";
    const firstSpine = spineItems[0];
    const firstLooksLikeCover =
      Boolean(coverUrl) ||
      Boolean(guideCoverPath && firstSpine && firstSpine.path.toLowerCase() === guideCoverPath.toLowerCase()) ||
      /(?:^|\/)(?:cover|capa|titlepage)/i.test(`${firstSpine?.id || ""}/${firstSpine?.path || ""}`);

    const finalOutline = outline.length
      ? [...outline]
      : chapters.map((ch, idx) => ({
          level: 1,
          title: ch.title,
          page: idx + 1,
          chapterIndex: idx,
          anchorId: "",
        }));

    const hasOpeningInOutline = finalOutline.some(
      (o) => (o.chapterIndex ?? o.page - 1) === 0 && !o.anchorId,
    );
    if (!hasOpeningInOutline && chapters.length > 0) {
      const coverLabel = firstLooksLikeCover ? "Capa" : "Início / Capa";
      if (!chapters[0]._hasOutlineTitle) {
        chapters[0].title = coverLabel;
      }
      finalOutline.unshift({
        level: 1,
        title: coverLabel,
        page: 1,
        chapterIndex: 0,
        anchorId: "",
      });
    } else if (chapters.length > 0 && !chapters[0]._hasOutlineTitle && firstLooksLikeCover) {
      chapters[0].title = "Capa";
      const firstEntry = finalOutline.find((o) => (o.chapterIndex ?? o.page - 1) === 0 && !o.anchorId);
      if (firstEntry && /^Capítulo 1$/i.test(firstEntry.title)) {
        firstEntry.title = "Capa";
      }
    }

    const recomputeWordTotals = (docRef) => {
      let running = 0;
      for (const ch of chapters) {
        ch.wordStart = running;
        running += ch.wordCount || 0;
      }
      if (docRef) docRef.totalWords = running;
      return running;
    };

    const docObj = this.#buildDocObject({
      meta,
      file,
      title: bookTitle,
      author: bookAuthor,
      language: opfMeta.language,
      description: opfMeta.description,
      publisher: opfMeta.publisher,
      pubDate: opfMeta.pubDate,
      coverUrl: coverUrl || null,
      chapters,
      outline: finalOutline,
      loadChapter: async (idx) => {
        const chIdx = Number(idx);
        const ch = chapters[chIdx];
        if (!ch || !zip) return null;

        const existingPos = loadedOrder.indexOf(chIdx);
        if (existingPos !== -1) loadedOrder.splice(existingPos, 1);
        loadedOrder.push(chIdx);

        if (ch.html !== null) {
          return ch;
        }

        const entry = getZipEntry(ch.path);
        if (!entry) {
          ch.html = "";
          ch.text = "";
          ch.wordCount = 0;
          ch._exactWords = true;
          recomputeWordTotals(docObj);
          return ch;
        }

        const raw = await entry.async("string");
        const { html, text, heading } = await this.#sanitizeEpubChapter({
          raw,
          chapterPath: ch.path,
          chapterIndex: chIdx,
          pathToManifest,
          getBlobUrl: (zipPath, mediaType) => getChapterBlobUrl(chIdx, zipPath, mediaType),
          loadSafeCss,
          pathToChapterIndex,
        });

        ch.html = html;
        ch.text = text;
        if (!ch._hasOutlineTitle && heading) {
          ch.title = heading;
        }
        ch.wordCount = text ? (text.trim().match(/\S+/g) || []).length : 0;
        ch._exactWords = true;
        recomputeWordTotals(docObj);

        while (loadedOrder.length > MAX_LOADED_CHAPTERS) {
          const evictIdx = loadedOrder.shift();
          if (evictIdx === chIdx) continue;
          const evicted = chapters[evictIdx];
          if (evicted) evicted.html = null;
          releaseChapterBlobs(evictIdx);
        }

        return ch;
      },
      getPageText: async (pageNo) => {
        const ch = chapters[Number(pageNo) - 1];
        if (!ch) return "";
        if (ch.text !== null) return ch.text;
        if (!zip) return "";
        const entry = getZipEntry(ch.path);
        if (!entry) {
          ch.text = "";
          return "";
        }
        const raw = await entry.async("string");
        const chParser = new DOMParser();
        const isXhtml = raw.includes("xmlns=") && raw.trimStart().startsWith("<");
        let parsed = chParser.parseFromString(raw, isXhtml ? "application/xhtml+xml" : "text/html");
        if (parsed.querySelector("parsererror")) {
          parsed = chParser.parseFromString(raw, "text/html");
        }
        const body = parsed.body || parsed.documentElement;
        if (!body) {
          ch.text = "";
          return "";
        }
        for (const el of body.querySelectorAll("script, style, noscript")) {
          el.remove();
        }
        ch.text = body.textContent || "";
        return ch.text;
      },
      dispose: () => {
        for (const rec of blobCache.values()) {
          try {
            URL.revokeObjectURL(rec.url);
          } catch {
            // ignore
          }
        }
        blobCache.clear();
        chapterBlobs.clear();
        loadedOrder.length = 0;
        for (const ch of chapters) {
          ch.html = null;
          ch.text = null;
        }
        zip = null;
      },
    });

    recomputeWordTotals(docObj);
    return docObj;
  }

  async #parseEpubOutline({ manifest, spineEl, getZipEntry, parser, pathToChapterIndex }) {
    const out = [];
    const lookupChapter = (resolvedPath) => {
      if (pathToChapterIndex.has(resolvedPath)) return pathToChapterIndex.get(resolvedPath);
      const lower = resolvedPath.toLowerCase();
      return pathToChapterIndex.has(lower) ? pathToChapterIndex.get(lower) : -1;
    };

    // 1. EPUB 3 nav document
    let navItem = null;
    for (const item of manifest.values()) {
      if (item.properties.split(/\s+/).includes("nav")) {
        navItem = item;
        break;
      }
    }
    if (navItem) {
      const navEntry = getZipEntry(navItem.path);
      if (navEntry) {
        const navDoc = parser.parseFromString(await navEntry.async("string"), "text/html");
        const navs = [...navDoc.querySelectorAll("nav")];
        const tocNav =
          navs.find((n) => (n.getAttribute("epub:type") || n.getAttribute("type") || "").includes("toc")) || navs[0];
        if (tocNav) {
          const walkList = (ol, level) => {
            if (!ol) return;
            for (const li of ol.children) {
              if (li.tagName?.toLowerCase() !== "li") continue;
              const link = [...li.children].find((c) => c.tagName?.toLowerCase() === "a") || li.querySelector("a");
              const title = link?.textContent?.trim();
              const href = link?.getAttribute("href") || "";
              if (title && href) {
                const { path, anchorId } = resolveZipPath(navItem.path, href);
                const chIdx = lookupChapter(path);
                if (chIdx >= 0) {
                  out.push({
                    level: Math.min(3, level),
                    title,
                    page: chIdx + 1,
                    chapterIndex: chIdx,
                    anchorId,
                  });
                }
              }
              const subList = [...li.children].find((c) => c.tagName?.toLowerCase() === "ol");
              if (subList) walkList(subList, level + 1);
            }
          };
          walkList(tocNav.querySelector("ol"), 1);
        }
      }
    }
    if (out.length) return out;

    // 2. EPUB 2 NCX fallback
    const tocId = spineEl?.getAttribute("toc");
    const ncxItem =
      (tocId && manifest.get(tocId)) ||
      [...manifest.values()].find((m) => m.mediaType.includes("ncx") || m.path.toLowerCase().endsWith(".ncx"));
    if (ncxItem) {
      const ncxEntry = getZipEntry(ncxItem.path);
      if (ncxEntry) {
        const ncxDoc = parser.parseFromString(await ncxEntry.async("string"), "application/xml");
        const navMap = firstByTag(ncxDoc, "navMap");
        const walkPoint = (parent, level) => {
          for (const child of parent.children) {
            if (!sanitizeXmlLocalName(child, "navPoint")) continue;
            const labelEl = firstByTag(child, "navLabel");
            const textEl = labelEl ? firstByTag(labelEl, "text") : null;
            const contentEl = firstByTag(child, "content");
            const title = textEl?.textContent?.trim();
            const src = contentEl?.getAttribute("src") || "";
            if (title && src) {
              const { path, anchorId } = resolveZipPath(ncxItem.path, src);
              const chIdx = lookupChapter(path);
              if (chIdx >= 0) {
                out.push({
                  level: Math.min(3, level),
                  title,
                  page: chIdx + 1,
                  chapterIndex: chIdx,
                  anchorId,
                });
              }
            }
            walkPoint(child, level + 1);
          }
        };
        if (navMap) walkPoint(navMap, 1);
      }
    }
    return out;
  }

  async #sanitizeEpubChapter({
    raw,
    chapterPath,
    chapterIndex,
    pathToManifest,
    getBlobUrl,
    loadSafeCss,
    pathToChapterIndex,
  }) {
    const parser = new DOMParser();
    const isXhtml = raw.includes("xmlns=") && raw.trimStart().startsWith("<");
    let doc = parser.parseFromString(raw, isXhtml ? "application/xhtml+xml" : "text/html");
    if (doc.querySelector("parsererror")) {
      doc = parser.parseFromString(raw, "text/html");
    }

    const body = doc.body || doc.documentElement;
    if (!body) return { html: "", text: "", heading: "" };

    // Merge safe editorial CSS rules from linked stylesheets and inline <style> tags
    const safeStyleRules = new Map();
    const mergeRuleMap = (ruleMap) => {
      if (!ruleMap) return;
      for (const [sel, props] of ruleMap.entries()) {
        const prev = safeStyleRules.get(sel) || {};
        safeStyleRules.set(sel, { ...prev, ...props });
      }
    };
    if (loadSafeCss) {
      for (const link of doc.querySelectorAll('link[rel~="stylesheet"][href]')) {
        const href = link.getAttribute("href") || "";
        if (!href || /^(https?:|data:|javascript:)/i.test(href)) continue;
        const { path } = resolveZipPath(chapterPath, href);
        mergeRuleMap(await loadSafeCss(path));
      }
    }
    for (const styleEl of doc.querySelectorAll("style")) {
      mergeRuleMap(parseSafeEditorialStylesheet(styleEl.textContent || ""));
    }

    // Remove dangerous or CSS-overriding elements (while preserving safe editorial attrs & MathML)
    const allEls = [...body.querySelectorAll("*")];
    for (const node of allEls) {
      const tag = node.tagName?.toLowerCase();
      if (STRIP_TAGS.has(tag)) {
        node.remove();
        continue;
      }
      if (tag === "annotation-xml") {
        node.remove();
        continue;
      }
      const inMath = Boolean(node.closest?.("math"));
      if (inMath && !isSafeMathTag(tag)) {
        node.remove();
        continue;
      }
      const semanticNote = `${node.getAttribute("epub:type") || ""} ${node.getAttribute("role") || ""}`.trim();
      if (/footnote|endnote|rearnote|noteref/i.test(semanticNote)) {
        node.setAttribute("data-rf-epub-type", semanticNote);
      }
      // Apply safe editorial attributes from inline style (highest priority) and class selectors
      if (!inMath) {
        const inlineStyle = node.getAttribute("style");
        if (inlineStyle) {
          applySafeEditorialAttributes(node, extractSafeStyleProps(inlineStyle));
        }
        const clsAttr = node.getAttribute("class") || "";
        if (clsAttr && safeStyleRules.size) {
          for (const cls of clsAttr.trim().split(/\s+/)) {
            const lc = cls.toLowerCase();
            if (!lc) continue;
            if (/^(?:poem|stanza|verse|song|poetry|musica|cancao|can[cç]ao|poesia|verso|estrofe)$/.test(lc)) {
              node.setAttribute("data-rf-verse", "1");
            } else if (/^(?:dropcap|drop-cap|capitular|inicial|first-letter|letra-capitular)$/.test(lc)) {
              node.setAttribute("data-rf-dropcap", "1");
            }
            const specific = safeStyleRules.get(`${tag}.${lc}`);
            const generic = safeStyleRules.get(`.${lc}`);
            if (specific) applySafeEditorialAttributes(node, specific);
            if (generic) applySafeEditorialAttributes(node, generic);
          }
        } else if (clsAttr) {
          for (const cls of clsAttr.trim().split(/\s+/)) {
            const lc = cls.toLowerCase();
            if (/^(?:poem|stanza|verse|song|poetry|musica|cancao|can[cç]ao|poesia|verso|estrofe)$/.test(lc)) {
              node.setAttribute("data-rf-verse", "1");
            } else if (/^(?:dropcap|drop-cap|capitular|inicial|first-letter|letra-capitular)$/.test(lc)) {
              node.setAttribute("data-rf-dropcap", "1");
            }
          }
        }
      }
      // Strip event handlers, unsafe URI attrs & inline style to enforce Releaf typography and prevent XSS
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        if (
          name.startsWith("on") ||
          name === "style" ||
          name === "srcdoc" ||
          name === "srcset" ||
          name === "poster" ||
          name === "background" ||
          name === "ping" ||
          name === "dynsrc" ||
          name === "lowsrc" ||
          name === "formaction" ||
          name === "action"
        ) {
          node.removeAttribute(attr.name);
        } else if (
          (name === "href" || name === "xlink:href" || name === "src" || name === "data") &&
          isUnsafeUri(attr.value)
        ) {
          node.removeAttribute(attr.name);
        }
      }
    }

    // Wrap wide tables and standalone <pre> blocks for safe containment in paged columns
    for (const tbl of [...body.querySelectorAll("table")]) {
      if (tbl.closest("math") || tbl.parentElement?.classList?.contains("rf-scroll-wrap")) continue;
      const wrap = doc.createElement("div");
      wrap.className = "rf-scroll-wrap";
      tbl.parentNode?.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
    }
    for (const pre of [...body.querySelectorAll("pre")]) {
      if (pre.parentElement?.classList?.contains("rf-scroll-wrap") || pre.closest(".md-code-block")) continue;
      const wrap = doc.createElement("div");
      wrap.className = "rf-scroll-wrap";
      pre.parentNode?.insertBefore(wrap, pre);
      wrap.appendChild(pre);
    }

    // Resolve images to Blob URLs
    const images = [...body.querySelectorAll("img")];
    for (const img of images) {
      const src = img.getAttribute("src");
      if (!src || isUnsafeUri(src)) {
        img.removeAttribute("src");
        continue;
      }
      if (/^(https?:|data:image\/(png|jpe?g|gif|webp|avif);)/i.test(src)) {
        img.setAttribute("loading", "lazy");
        continue;
      }
      const { path } = resolveZipPath(chapterPath, src);
      const manifestItem = pathToManifest.get(path) || pathToManifest.get(path.toLowerCase());
      const blobUrl = await getBlobUrl(path, manifestItem?.mediaType || "");
      if (blobUrl) {
        img.setAttribute("src", blobUrl);
        img.setAttribute("decoding", "async");
        img.removeAttribute("loading");
        img.removeAttribute("width");
        img.removeAttribute("height");
      } else {
        img.remove();
      }
    }

    // Resolve SVG <image> tags (e.g. cover wrappers)
    for (const svgImg of body.querySelectorAll("image")) {
      const href = svgImg.getAttribute("xlink:href") || svgImg.getAttribute("href");
      if (!href || isUnsafeUri(href)) {
        svgImg.removeAttribute("href");
        svgImg.removeAttribute("xlink:href");
        continue;
      }
      if (/^(https?:|data:image\/(png|jpe?g|gif|webp|avif);)/i.test(href)) {
        svgImg.setAttribute("href", href);
        svgImg.removeAttribute("xlink:href");
        continue;
      }
      const { path } = resolveZipPath(chapterPath, href);
      const manifestItem = pathToManifest.get(path) || pathToManifest.get(path.toLowerCase());
      const blobUrl = await getBlobUrl(path, manifestItem?.mediaType || "");
      if (blobUrl) {
        svgImg.setAttribute("href", blobUrl);
        svgImg.removeAttribute("xlink:href");
      } else {
        svgImg.removeAttribute("href");
        svgImg.removeAttribute("xlink:href");
      }
    }

    // Rewrite internal links and sanitize external links
    for (const a of body.querySelectorAll("a")) {
      a.removeAttribute("xlink:href");
      const href = (a.getAttribute("href") || "").trim();
      if (!href || isUnsafeUri(href)) {
        a.removeAttribute("href");
        continue;
      }
      if (/^(https?:|mailto:)/i.test(href)) {
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
        continue;
      }
      const isNoteRef =
        /noteref/i.test(a.getAttribute("data-rf-epub-type") || "") ||
        /footnote|endnote|noteref|fnref/i.test(a.getAttribute("class") || "") ||
        (a.parentElement?.tagName?.toLowerCase() === "sup" && a.textContent.trim().length <= 10);

      if (href.startsWith("#")) {
        a.setAttribute("data-rf-chapter", String(chapterIndex));
        a.setAttribute("data-rf-anchor", href.slice(1));
        if (isNoteRef) a.setAttribute("data-rf-noteref", "1");
        continue;
      }
      const { path, anchorId } = resolveZipPath(chapterPath, href);
      const targetChapter =
        pathToChapterIndex.get(path) ?? pathToChapterIndex.get(path.toLowerCase());
      if (typeof targetChapter === "number") {
        a.setAttribute("data-rf-chapter", String(targetChapter));
        if (anchorId) a.setAttribute("data-rf-anchor", anchorId);
        if (anchorId && isNoteRef) a.setAttribute("data-rf-noteref", "1");
        a.setAttribute("href", `#rf-ch-${targetChapter}${anchorId ? `-${anchorId}` : ""}`);
      } else {
        a.removeAttribute("href");
      }
    }

    const headingEl = body.querySelector("h1, h2, h3, title");
    const heading = headingEl?.textContent?.trim()?.slice(0, 80) || "";
    const text = body.textContent || "";
    const html = body.innerHTML.trim();
    return { html, text, heading };
  }

  async #openMarkdown(file, meta) {
    const raw = await file.text();
    const lines = raw.replace(/\r\n?/g, "\n").split("\n");
    const sections = [];
    let currentLines = [];
    let currentTitle = fileStem(file.name);
    let inFence = false;

    for (const line of lines) {
      if (/^```/.test(line)) inFence = !inFence;
      const h1 = !inFence && line.match(/^#\s+(.+?)\s*#*$/);
      if (h1 && currentLines.some((l) => l.trim())) {
        sections.push({ title: currentTitle, text: currentLines.join("\n") });
        currentTitle = h1[1].trim();
        currentLines = [line];
      } else {
        if (h1 && !currentLines.some((l) => l.trim())) {
          currentTitle = h1[1].trim();
        }
        currentLines.push(line);
      }
    }
    if (currentLines.some((l) => l.trim()) || !sections.length) {
      sections.push({ title: currentTitle, text: currentLines.join("\n") });
    }

    const usedIds = new Set();
    const outline = [];
    const chapters = sections.map((sec, idx) => {
      const parsed = parseMarkdownToHtml(sec.text, usedIds);
      for (const h of parsed.headings) {
        if (h.level <= 3) {
          outline.push({
            level: h.level,
            title: h.title,
            page: idx + 1,
            chapterIndex: idx,
            anchorId: h.anchorId,
          });
        }
      }
      return {
        index: idx,
        title: parsed.headings[0]?.title || sec.title || `Seção ${idx + 1}`,
        html: parsed.html,
        text: extractBodyText(parsed.html),
      };
    });

    const finalOutline = outline.length
      ? outline
      : chapters.map((ch, idx) => ({
          level: 1,
          title: ch.title,
          page: idx + 1,
          chapterIndex: idx,
          anchorId: "",
        }));

    return this.#buildDocObject({
      meta,
      file,
      title: fileStem(file.name),
      author: "",
      chapters,
      outline: finalOutline,
      dispose: () => {},
    });
  }

  async #openText(file, meta) {
    const raw = await file.text();
    const blocks = raw
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);

    const chapterHeadingRx = /^(?:cap[ií]tulo|chapter|parte|part|livro|book|se[cç][aã]o|section)\s+[\divxlc]+(?:\s*[:.\-—]\s*.+)?$/i;
    const groups = [];
    let curr = { title: fileStem(file.name), paras: [] };
    let currCharCount = 0;

    const pushCurrent = () => {
      if (curr.paras.length) groups.push(curr);
    };

    for (const block of blocks) {
      const singleLine = !block.includes("\n") && block.length <= 90;
      const isHeading = singleLine && (chapterHeadingRx.test(block) || (/^[A-ZÀ-Ú0-9\s\-—:]{4,60}$/.test(block) && /[A-ZÀ-Ú]{3}/.test(block)));
      if (isHeading && curr.paras.length) {
        pushCurrent();
        curr = { title: block, paras: [{ heading: true, text: block }] };
        currCharCount = block.length;
      } else if (isHeading && !curr.paras.length) {
        curr.title = block;
        curr.paras.push({ heading: true, text: block });
        currCharCount += block.length;
      } else {
        curr.paras.push({ heading: false, text: block });
        currCharCount += block.length;
        // Split very long plain text files into readable chunks if no explicit headings
        if (currCharCount > 14000 && curr.paras.length >= 12) {
          pushCurrent();
          curr = { title: `Parte ${groups.length + 1}`, paras: [] };
          currCharCount = 0;
        }
      }
    }
    pushCurrent();
    if (!groups.length) {
      groups.push({ title: fileStem(file.name), paras: [{ heading: false, text: "" }] });
    }

    const chapters = groups.map((g, idx) => {
      const html = g.paras
        .map((p) => {
          if (p.heading) {
            return `<h2 id="txt-ch-${idx}">${escapeHtml(p.text)}</h2>`;
          }
          return `<p>${escapeHtml(p.text).replace(/\n/g, "<br>")}</p>`;
        })
        .join("\n");
      return {
        index: idx,
        title: g.title || `Parte ${idx + 1}`,
        html,
        text: extractBodyText(html),
      };
    });

    const outline = chapters.map((ch, idx) => ({
      level: 1,
      title: ch.title,
      page: idx + 1,
      chapterIndex: idx,
      anchorId: `txt-ch-${idx}`,
    }));

    return this.#buildDocObject({
      meta,
      file,
      title: fileStem(file.name),
      author: "",
      chapters,
      outline,
      dispose: () => {},
    });
  }

  #buildDocObject({
    meta,
    file,
    title,
    author,
    language = "",
    description = "",
    publisher = "",
    pubDate = "",
    coverUrl = null,
    chapters,
    outline,
    loadChapter,
    getPageText,
    dispose,
  }) {
    let totalWords = 0;
    for (const ch of chapters) {
      const wc = ch.wordCount ?? (ch.text ? (ch.text.trim().match(/\S+/g) || []).length : 0);
      ch.wordCount = wc;
      ch.wordStart = totalWords;
      totalWords += wc;
    }
    return {
      isReflow: true,
      kind: meta.kind,
      formatLabel: meta.formatLabel,
      file,
      name: file.name,
      title: title || fileStem(file.name),
      author: author || "",
      language: language || "",
      description: description || "",
      publisher: publisher || "",
      pubDate: pubDate || "",
      coverUrl,
      size: file.size,
      pageCount: chapters.length,
      totalWords,
      chapters,
      outline,
      async loadChapter(idx) {
        if (loadChapter) return loadChapter(idx);
        return chapters[Number(idx)] || null;
      },
      async getPageText(pageNo) {
        if (getPageText) return getPageText(pageNo);
        const ch = chapters[Number(pageNo) - 1];
        return ch ? ch.text : "";
      },
      dispose,
    };
  }
}
