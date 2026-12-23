import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, "../..");
const docsDir = path.join(rootDir, "web/docs");

const EXPECTED_GUIDES = [
  "manual.md",
  "primeiros-passos.md",
  "estante-e-organizacao.md",
  "leitura-e-aparencia.md",
  "anotacoes-e-estudo.md",
  "markdown-e-notas.md",
  "pasta-de-notas.md",
  "exemplo-nota-conectada.md",
  "ferramentas-pdf.md",
  "nuvem-e-drive.md",
  "arquivos-backup-privacidade.md",
  "atalhos-e-duvidas.md",
];

test("all manual markdown files exist with frontmatter, H1, SW cache and APP_DOC_GUIDES entry", () => {
  const swText = fs.readFileSync(path.join(rootDir, "web/sw.js"), "utf8");
  const mainText = ["web/js/main.js", "web/js/app-guides.js", "web/js/app-events.js"]
    .map((p) => fs.readFileSync(path.join(rootDir, p), "utf8"))
    .join("\n");

  const actualFiles = fs
    .readdirSync(docsDir)
    .filter((f) => f.endsWith(".md"))
    .sort();
  assert.deepEqual(actualFiles, [...EXPECTED_GUIDES].sort());

  for (const file of actualFiles) {
    const content = fs.readFileSync(path.join(docsDir, file), "utf8");
    assert.match(content, /^---\r?\n[\s\S]*?title:\s+.+\r?\n[\s\S]*?tags:\s*\r?\n/m, `${file} must have title/tags frontmatter`);
    assert.match(content, /^# .+$/m, `${file} must have an H1 heading`);
    assert.ok(swText.includes(`"./docs/${file}"`), `web/sw.js must cache ./docs/${file}`);
    assert.ok(mainText.includes(`path: "./docs/${file}"`), `APP_DOC_GUIDES must register ./docs/${file}`);
  }
});

test("all wikilinks, embeds and releaf-action links in web/docs resolve validly", () => {
  const validSlugs = new Set(EXPECTED_GUIDES.map((f) => f.replace(/\.md$/, "")));
  const mainText = ["web/js/main.js", "web/js/app-guides.js", "web/js/app-events.js"]
    .map((p) => fs.readFileSync(path.join(rootDir, p), "utf8"))
    .join("\n");
  const handledActions = new Set(
    [...mainText.matchAll(/action === "([a-z0-9-]+)"/g)].map((m) => m[1]),
  );

  for (const file of EXPECTED_GUIDES) {
    const content = fs.readFileSync(path.join(docsDir, file), "utf8");

    // Check wikilinks and embeds (ignore inline code examples like `[[links entre notas]]`? Strip inline code first!)
    const withoutCode = content.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
    for (const match of withoutCode.matchAll(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
      const target = match[1].trim();
      assert.ok(validSlugs.has(target), `${file} has broken wikilink/embed target: [[${target}]]`);
    }

    // Backlink check for chapters
    if (file !== "manual.md") {
      assert.ok(
        content.includes("[[manual") || content.includes("[[pasta-de-notas"),
        `${file} should link back to manual or pasta-de-notas`,
      );
    }

    // Check #releaf-action-* handlers
    for (const match of content.matchAll(/#releaf-action-([a-z0-9-]+)/g)) {
      const action = match[1];
      assert.ok(handledActions.has(action), `${file} references unhandled action #releaf-action-${action}`);
    }
  }
});

test("manual entry points exist in HTML and JS, and APP_VERSION matches SHELL_CACHE", () => {
  const htmlText = fs.readFileSync(path.join(rootDir, "web/index.html"), "utf8");
  const mainText = ["web/js/main.js", "web/js/app-guides.js", "web/js/app-events.js"]
    .map((p) => fs.readFileSync(path.join(rootDir, p), "utf8"))
    .join("\n");
  const stateText = fs.readFileSync(path.join(rootDir, "web/js/state.js"), "utf8");
  const swText = fs.readFileSync(path.join(rootDir, "web/sw.js"), "utf8");

  for (const id of ["homeFooterManualBtn", "settingsManualBtn", "pillManualBtn"]) {
    assert.ok(htmlText.includes(`id="${id}"`), `web/index.html must contain #${id}`);
    assert.ok(mainText.includes(`$("${id}")`), `web/js/main.js must wire #${id}`);
  }

  const appVer = stateText.match(/APP_VERSION\s*=\s*"([^"]+)"/)?.[1];
  const shellVer = swText.match(/SHELL_CACHE\s*=\s*"releaf-shell-v([^"]+)"/)?.[1];
  assert.ok(appVer, "APP_VERSION must be defined");
  assert.equal(shellVer, appVer);
});
