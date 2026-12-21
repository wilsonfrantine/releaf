/** Lightweight zero-dependency offline syntax highlighter for Markdown code blocks. */

const MAX_HIGHLIGHT_CHARS = 40_000;

const LANG_ALIASES = {
  js: "js",
  javascript: "js",
  mjs: "js",
  cjs: "js",
  jsx: "js",
  ts: "ts",
  typescript: "ts",
  tsx: "ts",
  py: "python",
  python: "python",
  py3: "python",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  shell: "bash",
  console: "bash",
  yml: "yaml",
  yaml: "yaml",
  htm: "html",
  html: "html",
  xml: "html",
  svg: "html",
  css: "css",
  scss: "css",
  sass: "css",
  less: "css",
  json: "json",
  jsonc: "json",
  sql: "sql",
  c: "clike",
  cpp: "clike",
  cc: "clike",
  cxx: "clike",
  h: "clike",
  hpp: "clike",
  java: "clike",
  cs: "clike",
  csharp: "clike",
  go: "clike",
  golang: "clike",
  rs: "clike",
  rust: "clike",
  kt: "clike",
  kotlin: "clike",
  swift: "clike",
  php: "clike",
  md: "markdown",
  markdown: "markdown",
  diff: "diff",
  patch: "diff",
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function tok(kind, text) {
  return `<span class="md-tok-${kind}">${escapeHtml(text)}</span>`;
}

export function normalizeCodeLang(lang) {
  const clean = String(lang || "")
    .trim()
    .toLowerCase()
    .replace(/^\./, "");
  return LANG_ALIASES[clean] || "";
}

const JS_KW = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "default", "delete", "do", "else", "enum", "export", "extends",
  "false", "finally", "for", "from", "function", "get", "if", "implements",
  "import", "in", "instanceof", "interface", "let", "new", "null", "of",
  "package", "private", "protected", "public", "readonly", "return", "set",
  "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof",
  "undefined", "var", "void", "while", "with", "yield", "declare", "namespace",
]);

const PY_KW = new Set([
  "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
  "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
  "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
  "raise", "return", "True", "try", "while", "with", "yield", "match", "case",
]);

const BASH_KW = new Set([
  "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
  "until", "case", "esac", "function", "return", "exit", "export", "local",
  "readonly", "unset", "source", "echo", "cd", "pwd", "true", "false",
]);

const SQL_KW = new Set([
  "select", "from", "where", "insert", "into", "values", "update", "set",
  "delete", "create", "table", "alter", "drop", "index", "view", "join",
  "inner", "left", "right", "full", "outer", "on", "group", "by", "order",
  "having", "limit", "offset", "as", "and", "or", "not", "null", "is", "in",
  "like", "between", "distinct", "union", "all", "exists", "case", "when",
  "then", "else", "end", "primary", "key", "foreign", "references", "default",
  "true", "false", "count", "sum", "avg", "min", "max", "asc", "desc",
]);

const CLIKE_KW = new Set([
  "auto", "bool", "boolean", "break", "byte", "case", "catch", "char", "class",
  "const", "constexpr", "continue", "default", "defer", "delete", "do", "double",
  "else", "enum", "extern", "false", "final", "float", "fn", "for", "func",
  "go", "goto", "if", "impl", "import", "in", "int", "interface", "let", "long",
  "loop", "match", "mod", "mut", "namespace", "new", "nil", "null", "nullptr",
  "package", "private", "protected", "pub", "public", "ref", "return", "self",
  "short", "signed", "sizeof", "static", "string", "struct", "super", "switch",
  "template", "this", "throw", "trait", "true", "try", "type", "typedef",
  "typename", "uint", "unsigned", "use", "using", "var", "virtual", "void",
  "volatile", "while", "where",
]);

function highlightWithPattern(code, pattern, classify) {
  let out = "";
  let lastIdx = 0;
  pattern.lastIndex = 0;
  let m;
  while ((m = pattern.exec(code)) !== null) {
    if (m.index > lastIdx) {
      out += escapeHtml(code.slice(lastIdx, m.index));
    }
    const text = m[0];
    if (!text.length) {
      pattern.lastIndex += 1;
      continue;
    }
    const kind = classify(m, code);
    out += kind ? tok(kind, text) : escapeHtml(text);
    lastIdx = pattern.lastIndex;
  }
  if (lastIdx < code.length) {
    out += escapeHtml(code.slice(lastIdx));
  }
  return out;
}

function highlightJsLike(code, keywords, allowBacktick = true, allowHashCom = false) {
  const src = allowBacktick
    ? String.raw`(\/\/[^\n]*|\/\*[\s\S]*?\*\/${allowHashCom ? "|#[^\\n]*" : ""})|(\`(?:\\[\s\S]|[^\`])*\`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?n?\b)|(\b[A-Za-z_$][\w$]*\b)(?=\s*\()|(\b[A-Za-z_$][\w$]*\b)|([+\-*/%=&|!<>?:~^]+)|([{}()[\];,.])`
    : String.raw`(\/\/[^\n]*|\/\*[\s\S]*?\*\/${allowHashCom ? "|#[^\\n]*" : ""})|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b[A-Za-z_$][\w$]*\b)(?=\s*\()|(\b[A-Za-z_$][\w$]*\b)|([+\-*/%=&|!<>?:~^]+)|([{}()[\];,.])`;
  const rx = new RegExp(src, "g");
  return highlightWithPattern(code, rx, (m) => {
    if (m[1]) return "com";
    if (m[2]) return "str";
    if (m[3]) return "num";
    if (m[4]) return keywords.has(m[4]) ? "kw" : "fn";
    if (m[5]) {
      if (keywords.has(m[5])) return "kw";
      if (/^[A-Z][A-Za-z0-9_]*$/.test(m[5]) && m[5].length > 1) return "type";
      return "";
    }
    if (m[6]) return "op";
    if (m[7]) return "punct";
    return "";
  });
}

function highlightPython(code) {
  const rx =
    /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(@[A-Za-z_][\w.]*)|(\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b[A-Za-z_]\w*\b)(?=\s*\()|(\b[A-Za-z_]\w*\b)|([+\-*/%=&|!<>:~^]+)|([{}()[\];,.])/g;
  return highlightWithPattern(code, rx, (m) => {
    if (m[1]) return "com";
    if (m[2]) return "str";
    if (m[3]) return "prop";
    if (m[4]) return "num";
    if (m[5]) return PY_KW.has(m[5]) ? "kw" : "fn";
    if (m[6]) {
      if (PY_KW.has(m[6])) return "kw";
      if (/^[A-Z][A-Za-z0-9_]*$/.test(m[6]) && m[6].length > 1) return "type";
      return "";
    }
    if (m[7]) return "op";
    if (m[8]) return "punct";
    return "";
  });
}

function highlightBash(code) {
  const rx =
    /(#[^\n]*)|("(?:\\.|[^"\\])*"|'[^']*')|(\$\{[^}]+\}|\$[A-Za-z_]\w*|\$[0-9?#@*!-])|((?:^|(?<=\s))--?[A-Za-z][\w-]*)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][\w-]*\b)|([|&;><]+)/gm;
  return highlightWithPattern(code, rx, (m) => {
    if (m[1]) return "com";
    if (m[2]) return "str";
    if (m[3]) return "prop";
    if (m[4]) return "prop";
    if (m[5]) return "num";
    if (m[6]) return BASH_KW.has(m[6]) ? "kw" : "";
    if (m[7]) return "op";
    return "";
  });
}

function highlightJson(code) {
  const rx =
    /("(?:\\.|[^"\\\n])*")(?=\s*:)|("(?:\\.|[^"\\\n])*")|(\b(?:true|false|null)\b)|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|([{}[\]:,])/g;
  return highlightWithPattern(code, rx, (m) => {
    if (m[1]) return "prop";
    if (m[2]) return "str";
    if (m[3]) return "kw";
    if (m[4]) return "num";
    if (m[5]) return "punct";
    return "";
  });
}

function highlightYaml(code) {
  return code
    .split("\n")
    .map((line) => {
      if (/^\s*#/.test(line)) return tok("com", line);
      const kv = line.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.\-/]+)(\s*:)([\s\S]*)$/);
      if (kv) {
        const [, lead, key, colon, rest] = kv;
        const safeRest = highlightWithPattern(
          rest,
          /("(?:\\.|[^"\\])*"|'[^']*')|(\s+#.*$)|(\b(?:true|false|null|yes|no)\b)|(-?\b\d+(?:\.\d+)?\b)/gi,
          (m) => {
            if (m[1]) return "str";
            if (m[2]) return "com";
            if (m[3]) return "kw";
            if (m[4]) return "num";
            return "";
          }
        );
        return `${escapeHtml(lead)}${tok("prop", key)}${tok("punct", colon)}${safeRest}`;
      }
      return highlightWithPattern(
        line,
        /(#[^\n]*)|("(?:\\.|[^"\\])*"|'[^']*')|(\b(?:true|false|null)\b)|(-?\b\d+(?:\.\d+)?\b)/gi,
        (m) => {
          if (m[1]) return "com";
          if (m[2]) return "str";
          if (m[3]) return "kw";
          if (m[4]) return "num";
          return "";
        }
      );
    })
    .join("\n");
}

function highlightHtml(code) {
  const rx = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][A-Za-z0-9:-]*)|(\/?>)|(\s+[A-Za-z_:][\w:.-]*)(?=\s*=)|("(?:\\.|[^"\\])*"|'[^']*')/g;
  return highlightWithPattern(code, rx, (m) => {
    if (m[1]) return "com";
    if (m[2]) return "tag";
    if (m[3]) return "punct";
    if (m[4]) return "prop";
    if (m[5]) return "str";
    return "";
  });
}

function highlightCss(code) {
  const rx =
    /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|dvh|s|ms|deg|fr)?\b)|(--[A-Za-z0-9_-]+|[A-Za-z-]+)(?=\s*:)|(@[A-Za-z-]+)|([{}():;,])/g;
  return highlightWithPattern(code, rx, (m) => {
    if (m[1]) return "com";
    if (m[2]) return "str";
    if (m[3]) return "num";
    if (m[4]) return "num";
    if (m[5]) return "prop";
    if (m[6]) return "kw";
    if (m[7]) return "punct";
    return "";
  });
}

function highlightSql(code) {
  const rx =
    /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*'|"(?:""|[^"])*")|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)|([=<>!+\-*/]+)|([(),;.*])/g;
  return highlightWithPattern(code, rx, (m) => {
    if (m[1]) return "com";
    if (m[2]) return "str";
    if (m[3]) return "num";
    if (m[4]) return SQL_KW.has(m[4].toLowerCase()) ? "kw" : "";
    if (m[5]) return "op";
    if (m[6]) return "punct";
    return "";
  });
}

function highlightMarkdown(code) {
  return code
    .split("\n")
    .map((line) => {
      if (/^\s*#{1,6}\s/.test(line)) return tok("kw", line);
      if (/^\s*>\s?/.test(line)) return tok("com", line);
      return highlightWithPattern(
        line,
        /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[\[[^\]]+\]\])|(==[^=]+==)|(\[[^\]]+\]\([^)]+\))/g,
        (m) => {
          if (m[1]) return "str";
          if (m[2]) return "kw";
          if (m[3]) return "prop";
          if (m[4]) return "num";
          if (m[5]) return "fn";
          return "";
        }
      );
    })
    .join("\n");
}

function highlightDiff(code) {
  return code
    .split("\n")
    .map((line) => {
      if (line.startsWith("+++") || line.startsWith("---")) return tok("prop", line);
      if (line.startsWith("@@")) return tok("kw", line);
      if (line.startsWith("+")) return tok("str", line);
      if (line.startsWith("-")) return tok("op", line);
      return escapeHtml(line);
    })
    .join("\n");
}

export function highlightCode(rawCode, lang = "") {
  const code = String(rawCode ?? "");
  if (!code) return "";
  const norm = normalizeCodeLang(lang);
  if (!norm || code.length > MAX_HIGHLIGHT_CHARS) {
    return escapeHtml(code);
  }
  switch (norm) {
    case "js":
    case "ts":
      return highlightJsLike(code, JS_KW, true, false);
    case "python":
      return highlightPython(code);
    case "bash":
      return highlightBash(code);
    case "json":
      return highlightJson(code);
    case "yaml":
      return highlightYaml(code);
    case "html":
      return highlightHtml(code);
    case "css":
      return highlightCss(code);
    case "sql":
      return highlightSql(code);
    case "clike":
      return highlightJsLike(code, CLIKE_KW, false, true);
    case "markdown":
      return highlightMarkdown(code);
    case "diff":
      return highlightDiff(code);
    default:
      return escapeHtml(code);
  }
}
