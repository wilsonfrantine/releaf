/** Dedicated document adapter for Obsidian-Flavored Markdown (.md / .markdown). */

import { renderMarkdownDocument } from "../markdown-engine.js";
import { computeFileFingerprint } from "../storage.js";
import { fileStem, readBlobAsText } from "../utils.js";

const MD_EXTS = new Set(["md", "markdown"]);
const MD_MIMES = new Set(["text/markdown", "text/x-markdown"]);

function extractPlainText(html) {
  if (!html) return "";
  if (typeof DOMParser === "function") {
    try {
      const parsed = new DOMParser().parseFromString(String(html), "text/html");
      return parsed.body?.textContent || "";
    } catch {
      // fall through to regex strip
    }
  }
  return String(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanHeadingOutlineTitle(raw) {
  return String(raw || "")
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~=]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export class MarkdownDocumentAdapter {
  static resolveExt(file) {
    const rawName = String(file?.name || "");
    if (rawName.includes(".")) {
      const ext = rawName.split(".").pop()?.toLowerCase() || "";
      if (MD_EXTS.has(ext)) return ext;
    }
    const mime = String(file?.type || "").split(";")[0].trim().toLowerCase();
    return MD_MIMES.has(mime) ? "md" : "";
  }

  static canHandle(file) {
    return Boolean(MarkdownDocumentAdapter.resolveExt(file));
  }

  async open(file) {
    const contentIdPromise = computeFileFingerprint(file).catch(() => null);
    const raw = await readBlobAsText(file);
    const rendered = renderMarkdownDocument(raw, {
      highlight: true,
      wrapTables: true,
      includeProperties: true,
    });

    const fallbackTitle = fileStem(file.name);
    const title = rendered.meta?.title || rendered.headings?.[0]?.title || fallbackTitle;
    const text = extractPlainText(rendered.html);
    const wordCount = text ? (text.trim().match(/\S+/g) || []).length : 0;

    const chapters = [
      {
        index: 0,
        title,
        html: rendered.html,
        text,
        wordCount,
        wordStart: 0,
      },
    ];

    const outline = (rendered.headings || []).map((h) => ({
      level: h.level,
      title: cleanHeadingOutlineTitle(h.title),
      page: 1,
      chapterIndex: 0,
      anchorId: h.anchorId,
    }));

    const contentId = (await contentIdPromise) || null;

    return {
      isReflow: true,
      isMarkdown: true,
      kind: "md",
      formatLabel: "MD",
      file,
      name: file.name,
      title,
      author: rendered.meta?.author || "",
      language: rendered.meta?.language || "",
      description: rendered.meta?.description || "",
      publisher: "",
      pubDate: rendered.meta?.pubDate || "",
      tags: rendered.tags || [],
      properties: rendered.properties || [],
      hasMath: Boolean(rendered.hasMath),
      hasMermaid: Boolean(rendered.hasMermaid),
      footnotesCount: rendered.footnotesCount || 0,
      coverUrl: null,
      size: file.size,
      rawText: raw,
      fileLastModified: Number(file?.lastModified || 0),
      pageCount: 1,
      totalWords: wordCount,
      chapters,
      outline,
      contentId,
      async loadChapter(idx) {
        return Number(idx) === 0 ? chapters[0] : null;
      },
      async getPageText(pageNo) {
        return Number(pageNo) === 1 ? chapters[0].text : "";
      },
      dispose() {},
    };
  }
}
