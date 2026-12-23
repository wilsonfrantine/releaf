/** Obsidian-style Live Preview extension for CodeMirror 6 (.md documents). */

import { renderMarkdownDocument } from "./markdown-engine.js";
import { getNotesFolderStatus, resolveVaultImageUrl } from "./markdown-vault.js";
import { ensureKaTeX, ensureMermaid } from "./vendor-loader.js";

const FENCE_OPEN_RE = /^(`{3,}|~{3,})(.*)$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;
const CALLOUT_START_RE = /^\s*>\s*\[!([A-Za-z][\w-]*)\]/;
const FRONTMATTER_DELIM_RE = /^---\s*$/;
const HIGHLIGHT_RE = /==([^=\n]+?)==/g;
const WIKILINK_RE = /(!?)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;
const INLINE_IMG_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/**
 * Pure detector for multi-line Markdown blocks that render as rich widgets in Live Preview
 * when the cursor/selection is outside them.
 */
export function detectLivePreviewBlocks(text) {
  const src = String(text ?? "");
  if (!src) return [];

  const lines = src.split("\n");
  const lineStarts = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(offset);
    offset += lines[i].length + 1;
  }

  const lineEndOffset = (idx) => lineStarts[idx] + lines[idx].length;
  const blocks = [];
  let i = 0;

  // 1. YAML frontmatter at very top of document (line 1).
  if (FRONTMATTER_DELIM_RE.test(lines[0])) {
    for (let j = 1; j < lines.length; j++) {
      if (FRONTMATTER_DELIM_RE.test(lines[j]) || /^\.\.\.\s*$/.test(lines[j])) {
        if (j >= 2) {
          const from = lineStarts[0];
          const to = lineEndOffset(j);
          blocks.push({
            type: "frontmatter",
            from,
            to,
            startLine: 1,
            endLine: j + 1,
            raw: src.slice(from, to),
          });
          i = j + 1;
        }
        break;
      }
    }
  }

  while (i < lines.length) {
    const line = lines[i];

    // 2. Fenced code block (``` or ~~~, including Mermaid).
    const fenceMatch = line.match(FENCE_OPEN_RE);
    if (fenceMatch && /^\s*(`{3,}|~{3,})/.test(line)) {
      const marker = fenceMatch[1];
      const markerChar = marker[0];
      const minLen = marker.length;
      const closeRe = new RegExp(`^\\s*${markerChar}{${minLen},}\\s*$`);
      let endIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (closeRe.test(lines[j])) {
          endIdx = j;
          break;
        }
      }
      if (endIdx !== -1) {
        const from = lineStarts[i];
        const to = lineEndOffset(endIdx);
        blocks.push({
          type: "fenced-code",
          from,
          to,
          startLine: i + 1,
          endLine: endIdx + 1,
          raw: src.slice(from, to),
        });
        i = endIdx + 1;
        continue;
      }
    }

    // 3. Display math block ($$ ... $$).
    const trimmed = line.trim();
    if (trimmed === "$$") {
      let endIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === "$$") {
          endIdx = j;
          break;
        }
      }
      if (endIdx !== -1) {
        const from = lineStarts[i];
        const to = lineEndOffset(endIdx);
        blocks.push({
          type: "math-block",
          from,
          to,
          startLine: i + 1,
          endLine: endIdx + 1,
          raw: src.slice(from, to),
        });
        i = endIdx + 1;
        continue;
      }
    } else if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
      const from = lineStarts[i];
      const to = lineEndOffset(i);
      blocks.push({
        type: "math-block",
        from,
        to,
        startLine: i + 1,
        endLine: i + 1,
        raw: src.slice(from, to),
      });
      i += 1;
      continue;
    }

    // 4. Callout block (> [!type] ...).
    if (CALLOUT_START_RE.test(line)) {
      let endIdx = i;
      while (endIdx + 1 < lines.length && /^\s*>/.test(lines[endIdx + 1])) {
        endIdx += 1;
      }
      const from = lineStarts[i];
      const to = lineEndOffset(endIdx);
      blocks.push({
        type: "callout",
        from,
        to,
        startLine: i + 1,
        endLine: endIdx + 1,
        raw: src.slice(from, to),
      });
      i = endIdx + 1;
      continue;
    }

    // 5. GFM Table (header row with |, separator row | --- |, optional body rows with |).
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      let endIdx = i + 1;
      while (
        endIdx + 1 < lines.length &&
        lines[endIdx + 1].trim() !== "" &&
        lines[endIdx + 1].includes("|")
      ) {
        endIdx += 1;
      }
      const from = lineStarts[i];
      const to = lineEndOffset(endIdx);
      blocks.push({
        type: "table",
        from,
        to,
        startLine: i + 1,
        endLine: endIdx + 1,
        raw: src.slice(from, to),
      });
      i = endIdx + 1;
      continue;
    }

    i += 1;
  }

  return blocks;
}

/**
 * Return the set of 1-indexed line numbers touched by any selection range.
 */
export function getActiveLines(selectionRanges, doc) {
  const active = new Set();
  if (!selectionRanges || !doc) return active;
  for (const range of selectionRanges) {
    const startLine = doc.lineAt(range.from).number;
    const endLine = doc.lineAt(range.to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      active.add(ln);
    }
  }
  return active;
}

/**
 * Return true when any selection range intersects [from, to] or shares a line with it.
 */
export function isRangeTouchedBySelection(from, to, selectionRanges, doc) {
  if (!selectionRanges || !doc) return false;
  const blockStartLine = doc.lineAt(from).number;
  const blockEndLine = doc.lineAt(to).number;
  for (const range of selectionRanges) {
    if (range.to >= from && range.from <= to) return true;
    const rStart = doc.lineAt(range.from).number;
    const rEnd = doc.lineAt(range.to).number;
    if (rEnd >= blockStartLine && rStart <= blockEndLine) return true;
  }
  return false;
}

function getMermaidThemeConfig(paper) {
  if (paper === "dark" || paper === "night") {
    return {
      theme: "dark",
      themeVariables: {
        background: "transparent",
        primaryColor: paper === "night" ? "#1e2228" : "#252932",
        primaryTextColor: "#e6e8ec",
        primaryBorderColor: "#485263",
        lineColor: "#9aa5b5",
      },
    };
  }
  if (paper === "sepia") {
    return {
      theme: "base",
      themeVariables: {
        background: "transparent",
        primaryColor: "#ede4cc",
        primaryTextColor: "#2b2a24",
        primaryBorderColor: "#bcae87",
        lineColor: "#6d634a",
      },
    };
  }
  return {
    theme: "base",
    themeVariables: {
      background: "transparent",
      primaryColor: "#eef2f6",
      primaryTextColor: "#1f242c",
      primaryBorderColor: "#b7c2d0",
      lineColor: "#5b6675",
    },
  };
}

let mermaidWidgetSeq = 0;

/**
 * Build the CodeMirror 6 Obsidian-style Live Preview extension set.
 */
export function createMarkdownLivePreview(cm, options = {}) {
  const getShowProperties = options.getShowProperties || (() => true);
  const getPaper = options.getPaper || (() => "original");
  const getDocRelPath = options.getDocRelPath || (() => "");
  const getDocRevisionKey = () =>
    `${getShowProperties() ? 1 : 0}|${getPaper()}|${getNotesFolderStatus().authorized ? 1 : 0}`;

  class LiveBlockWidget extends cm.WidgetType {
    constructor(block, revKey) {
      super();
      this.block = block;
      this.revKey = revKey;
    }

    eq(other) {
      return (
        other instanceof LiveBlockWidget &&
        other.block.type === this.block.type &&
        other.block.from === this.block.from &&
        other.block.raw === this.block.raw &&
        other.revKey === this.revKey
      );
    }

    toDOM(view) {
      const wrap = document.createElement("div");
      wrap.className = `reflow-content cm-lp-block-widget cm-lp-block-${this.block.type}`;
      wrap.setAttribute("data-lp-from", String(this.block.from));
      wrap.title = "Clique para editar o código deste bloco";

      const rendered = renderMarkdownDocument(this.block.raw, {
        highlight: true,
        wrapTables: true,
        includeProperties: getShowProperties(),
      });
      wrap.innerHTML = rendered.html || "";

      if (this.block.type === "frontmatter" && !getShowProperties()) {
        wrap.innerHTML = '<div class="cm-lp-frontmatter-pill">Propriedades da nota (clique para editar)</div>';
      }

      if (rendered.hasMath) {
        ensureKaTeX()
          .then((katex) => {
            if (!wrap.isConnected || !katex?.render) return;
            wrap.querySelectorAll("[data-math-tex]").forEach((node) => {
              const tex = node.getAttribute("data-math-tex") || "";
              const displayMode = node.getAttribute("data-math-display") === "1";
              if (!tex) return;
              try {
                katex.render(tex, node, { displayMode, throwOnError: false, strict: "ignore" });
              } catch {
                // Keep raw TeX on error
              }
            });
          })
          .catch(() => {});
      }

      if (rendered.hasMermaid) {
        ensureMermaid()
          .then(async (mermaid) => {
            if (!wrap.isConnected || !mermaid) return;
            mermaid.initialize({
              startOnLoad: false,
              securityLevel: "strict",
              ...getMermaidThemeConfig(getPaper()),
            });
            const blocks = [...wrap.querySelectorAll(".md-mermaid-block")];
            for (const blk of blocks) {
              const code = blk.querySelector("code")?.textContent?.trim() || "";
              if (!code) continue;
              try {
                const { svg } = await mermaid.render(`lp-mmd-${++mermaidWidgetSeq}`, code);
                if (!wrap.isConnected) return;
                const out = document.createElement("div");
                out.className = "md-mermaid-canvas";
                out.innerHTML = svg;
                const pre = blk.querySelector("pre");
                if (pre) pre.replaceWith(out);
              } catch {
                // Leave readable code fallback
              }
            }
          })
          .catch(() => {});
      }

      wrap.addEventListener("mousedown", (e) => {
        if (e.target.closest("a[href], button, summary, .md-code-copy-btn")) return;
        e.preventDefault();
        const pos = Math.min(this.block.from, view.state.doc.length);
        view.dispatch({ selection: { anchor: pos } });
        view.focus();
      });

      return wrap;
    }

    ignoreEvent(e) {
      return Boolean(e.target?.closest?.("a[href], button, summary, .md-code-copy-btn"));
    }
  }

  class HrWidget extends cm.WidgetType {
    eq() {
      return true;
    }
    toDOM() {
      const hr = document.createElement("hr");
      hr.className = "cm-lp-hr";
      return hr;
    }
  }

  class BulletWidget extends cm.WidgetType {
    eq() {
      return true;
    }
    toDOM() {
      const span = document.createElement("span");
      span.className = "cm-lp-bullet";
      span.textContent = "•";
      span.setAttribute("aria-hidden", "true");
      return span;
    }
  }

  class CheckboxWidget extends cm.WidgetType {
    constructor(checked, from, to) {
      super();
      this.checked = checked;
      this.from = from;
      this.to = to;
    }
    eq(other) {
      return other instanceof CheckboxWidget && other.checked === this.checked && other.from === this.from;
    }
    toDOM(view) {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "cm-lp-checkbox";
      input.checked = this.checked;
      input.setAttribute("aria-label", this.checked ? "Tarefa concluída" : "Tarefa pendente");
      input.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const currentSlice = view.state.doc.sliceString(this.from, this.to);
        const isCheckedNow = /\[[xX]\]/.test(currentSlice);
        const nextSlice = isCheckedNow ? "[ ]" : "[x]";
        view.dispatch({
          changes: { from: this.from, to: this.to, insert: nextSlice },
        });
      });
      return input;
    }
    ignoreEvent() {
      return true;
    }
  }

  class ImagePreviewWidget extends cm.WidgetType {
    constructor(src, alt, from, revKey) {
      super();
      this.src = src;
      this.alt = alt;
      this.from = from;
      this.revKey = revKey;
    }
    eq(other) {
      return (
        other instanceof ImagePreviewWidget &&
        other.src === this.src &&
        other.alt === this.alt &&
        other.from === this.from &&
        other.revKey === this.revKey
      );
    }
    toDOM(view) {
      const wrap = document.createElement("span");
      wrap.className = "cm-lp-image-widget";
      const img = document.createElement("img");
      img.alt = this.alt || "";
      img.loading = "lazy";
      if (/^(?:https?:|data:|blob:)/i.test(this.src)) {
        img.src = this.src;
      } else if (getNotesFolderStatus().authorized) {
        resolveVaultImageUrl(this.src, getDocRelPath())
          .then((url) => {
            if (url && img.isConnected) img.src = url;
          })
          .catch(() => {});
      } else {
        img.src = this.src;
      }
      img.addEventListener("error", () => {
        wrap.textContent = `[imagem: ${this.alt || this.src}]`;
        wrap.classList.add("is-broken");
      });
      wrap.appendChild(img);
      wrap.title = "Clique para editar o código da imagem";
      wrap.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const pos = Math.min(this.from, view.state.doc.length);
        view.dispatch({ selection: { anchor: pos } });
        view.focus();
      });
      return wrap;
    }
    ignoreEvent() {
      return true;
    }
  }

  function buildBlockDecorations(state) {
    const text = state.doc.toString();
    const blocks = detectLivePreviewBlocks(text);
    const revKey = getDocRevisionKey();
    const builder = new cm.RangeSetBuilder();
    for (const block of blocks) {
      if (isRangeTouchedBySelection(block.from, block.to, state.selection.ranges, state.doc)) {
        continue;
      }
      builder.add(
        block.from,
        block.to,
        cm.Decoration.replace({
          block: true,
          widget: new LiveBlockWidget(block, revKey),
        })
      );
    }
    return builder.finish();
  }

  const livePreviewBlockField = cm.StateField.define({
    create(state) {
      return buildBlockDecorations(state);
    },
    update(deco, tr) {
      if (tr.docChanged || tr.selection) {
        return buildBlockDecorations(tr.state);
      }
      return deco;
    },
    provide(field) {
      return cm.EditorView.decorations.from(field);
    },
  });

  const livePreviewInlinePlugin = cm.ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = this.build(view);
      }

      update(update) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = this.build(update.view);
        }
      }

      build(view) {
        const doc = view.state.doc;
        const activeLines = getActiveLines(view.state.selection.ranges, doc);
        const blocks = detectLivePreviewBlocks(doc.toString());
        const hiddenLines = new Set();
        for (const blk of blocks) {
          if (!isRangeTouchedBySelection(blk.from, blk.to, view.state.selection.ranges, doc)) {
            for (let ln = blk.startLine; ln <= blk.endLine; ln++) {
              hiddenLines.add(ln);
            }
          }
        }

        const lineDecos = []; // { pos, deco }
        const markDecos = []; // { from, to, deco }
        const replaceDecos = []; // { from, to, deco }
        const revKey = getDocRevisionKey();
        const headingLines = new Set();
        const quoteLines = new Set();
        const taskLines = new Set();

        const isLineHidden = (lineNo) => hiddenLines.has(lineNo);

        const tree = cm.syntaxTree(view.state);
        for (const { from, to } of view.visibleRanges) {
          tree.iterate({
            from,
            to,
            enter: (node) => {
              const name = node.name;
              // Never short-circuit container nodes (e.g. Document starts at line 1, which may be frontmatter).
              if (
                name === "Document" ||
                name === "BulletList" ||
                name === "OrderedList" ||
                name === "ListItem" ||
                name === "Blockquote" ||
                name === "Paragraph"
              ) {
                return true;
              }

              // Skip inside fenced code / indented code blocks.
              if (name === "FencedCode" || name === "CodeBlock") {
                return false;
              }

              const startLineObj = doc.lineAt(node.from);
              const lineNo = startLineObj.number;
              if (isLineHidden(lineNo)) return false;

              const isActive = activeLines.has(lineNo);

              // Headings (ATXHeading1..ATXHeading6)
              if (name.startsWith("ATXHeading")) {
                const lvl = Number(name.slice(-1));
                if (lvl >= 1 && lvl <= 6 && !headingLines.has(lineNo)) {
                  headingLines.add(lineNo);
                  lineDecos.push({
                    pos: startLineObj.from,
                    deco: cm.Decoration.line({ class: `cm-lp-h cm-lp-h${lvl}` }),
                  });
                }
                return true;
              }

              if (name === "HeaderMark" && !isActive) {
                const after = doc.sliceString(node.to, Math.min(doc.length, node.to + 1));
                const endPos = after === " " ? node.to + 1 : node.to;
                replaceDecos.push({
                  from: node.from,
                  to: endPos,
                  deco: cm.Decoration.replace({}),
                });
                return false;
              }

              if (name === "HorizontalRule" && !isActive) {
                replaceDecos.push({
                  from: node.from,
                  to: node.to,
                  deco: cm.Decoration.replace({ widget: new HrWidget() }),
                });
                return false;
              }

              if (name === "QuoteMark") {
                if (!quoteLines.has(lineNo)) {
                  quoteLines.add(lineNo);
                  lineDecos.push({
                    pos: startLineObj.from,
                    deco: cm.Decoration.line({ class: "cm-lp-quote" }),
                  });
                }
                if (!isActive) {
                  const after = doc.sliceString(node.to, Math.min(doc.length, node.to + 1));
                  const endPos = after === " " ? node.to + 1 : node.to;
                  replaceDecos.push({
                    from: node.from,
                    to: endPos,
                    deco: cm.Decoration.replace({}),
                  });
                }
                return false;
              }

              if (name === "TaskMarker") {
                taskLines.add(lineNo);
                if (!isActive) {
                  const raw = doc.sliceString(node.from, node.to);
                  const checked = /\[[xX]\]/.test(raw);
                  replaceDecos.push({
                    from: node.from,
                    to: node.to,
                    deco: cm.Decoration.replace({
                      widget: new CheckboxWidget(checked, node.from, node.to),
                    }),
                  });
                }
                return false;
              }

              if (name === "ListMark" && !isActive) {
                const raw = doc.sliceString(node.from, node.to);
                if (/^[-*+]$/.test(raw)) {
                  const lineText = startLineObj.text;
                  const isTaskLine = /^\s*[-*+]\s+\[[ xX]\]/.test(lineText);
                  if (isTaskLine) {
                    const after = doc.sliceString(node.to, Math.min(doc.length, node.to + 1));
                    const endPos = after === " " ? node.to + 1 : node.to;
                    replaceDecos.push({
                      from: node.from,
                      to: endPos,
                      deco: cm.Decoration.replace({}),
                    });
                  } else {
                    replaceDecos.push({
                      from: node.from,
                      to: node.to,
                      deco: cm.Decoration.replace({ widget: new BulletWidget() }),
                    });
                  }
                }
                return false;
              }

              if (name === "StrongEmphasis") {
                markDecos.push({
                  from: node.from,
                  to: node.to,
                  deco: cm.Decoration.mark({ class: "cm-lp-strong" }),
                });
                return true;
              }

              if (name === "Emphasis") {
                markDecos.push({
                  from: node.from,
                  to: node.to,
                  deco: cm.Decoration.mark({ class: "cm-lp-em" }),
                });
                return true;
              }

              if (name === "Strikethrough") {
                markDecos.push({
                  from: node.from,
                  to: node.to,
                  deco: cm.Decoration.mark({ class: "cm-lp-strike" }),
                });
                return true;
              }

              if (name === "InlineCode") {
                markDecos.push({
                  from: node.from,
                  to: node.to,
                  deco: cm.Decoration.mark({ class: "cm-lp-code" }),
                });
                return true;
              }

              if ((name === "EmphasisMark" || name === "StrikethroughMark" || name === "CodeMark") && !isActive) {
                replaceDecos.push({
                  from: node.from,
                  to: node.to,
                  deco: cm.Decoration.replace({}),
                });
                return false;
              }

              if (name === "Link" && !isActive) {
                const raw = doc.sliceString(node.from, node.to);
                const linkMatch = raw.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
                if (linkMatch) {
                  const labelStart = node.from + 1;
                  const labelEnd = labelStart + linkMatch[1].length;
                  replaceDecos.push({
                    from: node.from,
                    to: labelStart,
                    deco: cm.Decoration.replace({}),
                  });
                  markDecos.push({
                    from: labelStart,
                    to: labelEnd,
                    deco: cm.Decoration.mark({ class: "cm-lp-link" }),
                  });
                  replaceDecos.push({
                    from: labelEnd,
                    to: node.to,
                    deco: cm.Decoration.replace({}),
                  });
                  return false;
                }
              }

              return true;
            },
          });

          // Obsidian-specific inline extras on inactive visible lines (==highlight==, [[wikilink]], ![img](src)).
          const startLineNo = doc.lineAt(from).number;
          const endLineNo = doc.lineAt(to).number;
          for (let ln = startLineNo; ln <= endLineNo; ln++) {
            if (activeLines.has(ln) || isLineHidden(ln)) continue;
            const lineObj = doc.line(ln);
            const lineText = lineObj.text;
            if (!lineText) continue;

            // Track backtick inline-code spans so extras inside `...` are ignored.
            const codeSpans = [];
            let btIdx = 0;
            while (btIdx < lineText.length) {
              const open = lineText.indexOf("`", btIdx);
              if (open === -1) break;
              const close = lineText.indexOf("`", open + 1);
              if (close === -1) break;
              codeSpans.push([open, close + 1]);
              btIdx = close + 1;
            }
            const inCodeSpan = (relStart, relEnd) =>
              codeSpans.some(([cs, ce]) => relStart >= cs && relEnd <= ce);

            HIGHLIGHT_RE.lastIndex = 0;
            let m;
            while ((m = HIGHLIGHT_RE.exec(lineText)) !== null) {
              const relStart = m.index;
              const relEnd = relStart + m[0].length;
              if (inCodeSpan(relStart, relEnd)) continue;
              const absStart = lineObj.from + relStart;
              const absEnd = lineObj.from + relEnd;
              replaceDecos.push({ from: absStart, to: absStart + 2, deco: cm.Decoration.replace({}) });
              markDecos.push({
                from: absStart + 2,
                to: absEnd - 2,
                deco: cm.Decoration.mark({ class: "cm-lp-highlight" }),
              });
              replaceDecos.push({ from: absEnd - 2, to: absEnd, deco: cm.Decoration.replace({}) });
            }

            WIKILINK_RE.lastIndex = 0;
            while ((m = WIKILINK_RE.exec(lineText)) !== null) {
              const relStart = m.index;
              const relEnd = relStart + m[0].length;
              if (inCodeSpan(relStart, relEnd)) continue;
              const isEmbed = Boolean(m[1]);
              const target = m[2];
              const alias = m[3];
              const absStart = lineObj.from + relStart;
              const absEnd = lineObj.from + relEnd;
              const openLen = isEmbed ? 3 : 2;
              const hideTo = alias ? absStart + openLen + target.length + 1 : absStart + openLen;
              replaceDecos.push({ from: absStart, to: hideTo, deco: cm.Decoration.replace({}) });
              markDecos.push({
                from: hideTo,
                to: absEnd - 2,
                deco: cm.Decoration.mark({ class: "cm-lp-wikilink" }),
              });
              replaceDecos.push({ from: absEnd - 2, to: absEnd, deco: cm.Decoration.replace({}) });
            }

            INLINE_IMG_RE.lastIndex = 0;
            while ((m = INLINE_IMG_RE.exec(lineText)) !== null) {
              const relStart = m.index;
              const relEnd = relStart + m[0].length;
              if (inCodeSpan(relStart, relEnd)) continue;
              const absStart = lineObj.from + relStart;
              const absEnd = lineObj.from + relEnd;
              replaceDecos.push({
                from: absStart,
                to: absEnd,
                deco: cm.Decoration.replace({
                  widget: new ImagePreviewWidget(m[2], m[1], absStart, revKey),
                }),
              });
            }
          }
        }

        // Deduplicate & sort strictly to prevent RangeSetBuilder overlap crashes.
        const seenLinePos = new Set();
        const safeItems = [];

        for (const item of lineDecos) {
          if (seenLinePos.has(item.pos)) continue;
          seenLinePos.add(item.pos);
          safeItems.push({ from: item.pos, to: item.pos, side: -10, kind: 0, deco: item.deco });
        }

        replaceDecos.sort((a, b) => a.from - b.from || a.to - b.to);
        const acceptedReplaces = [];
        let lastReplaceEnd = -1;
        for (const r of replaceDecos) {
          if (r.to <= r.from) continue;
          if (r.from < lastReplaceEnd) continue;
          acceptedReplaces.push(r);
          lastReplaceEnd = r.to;
          safeItems.push({ from: r.from, to: r.to, side: 0, kind: 1, deco: r.deco });
        }

        for (const mk of markDecos) {
          if (mk.to <= mk.from) continue;
          safeItems.push({ from: mk.from, to: mk.to, side: 1, kind: 2, deco: mk.deco });
        }

        safeItems.sort((a, b) => {
          if (a.from !== b.from) return a.from - b.from;
          const sideA = typeof a.deco?.startSide === "number" ? a.deco.startSide : a.side;
          const sideB = typeof b.deco?.startSide === "number" ? b.deco.startSide : b.side;
          if (sideA !== sideB) return sideA - sideB;
          if (a.kind !== b.kind) return a.kind - b.kind;
          return a.to - b.to;
        });

        const builder = new cm.RangeSetBuilder();
        for (const it of safeItems) {
          builder.add(it.from, it.to, it.deco);
        }
        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );

  return [livePreviewBlockField, livePreviewInlinePlugin];
}
