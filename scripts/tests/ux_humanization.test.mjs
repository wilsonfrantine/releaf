import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  HOME_GREETINGS_EMPTY,
  HOME_GREETINGS_SHELF,
  classifyDocumentProfile,
  pickHomeGreeting,
  resolveDocumentProfile,
} from "../../web/js/utils.js";

test("classifyDocumentProfile identifies books/long reading, articles/study notes, and utility documents", () => {
  assert.equal(classifyDocumentProfile({ kind: "epub", name: "Dom Casmurro.epub", pageCount: 1 }), "reading");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "clean-code.pdf", pageCount: 420 }), "reading");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "arquitetura-software.pdf", pageCount: 25, hasOutline: true }), "reading");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "manual-completo.pdf", pageCount: 25, hasOutline: true }), "article");

  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "artigo.pdf", pageCount: 5, hasOutline: true }), "article");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "paper-llm.pdf", pageCount: 12 }), "article");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "apostila-biologia.pdf", pageCount: 18 }), "article");
  assert.equal(classifyDocumentProfile({ kind: "md", name: "notas-reuniao.md", pageCount: 1 }), "article");
  assert.equal(classifyDocumentProfile({ kind: "txt", name: "rascunho-estudo.txt", pageCount: 4 }), "article");
  assert.equal(classifyDocumentProfile({ kind: "txt", name: "livro-longo.txt", pageCount: 30 }), "reading");
  assert.equal(classifyDocumentProfile({ kind: "txt", name: "lembrete.txt", pageCount: 1 }), "document");

  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "boleto-condominio-dez.pdf", pageCount: 1 }), "document");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "Nota Fiscal 2026.pdf", pageCount: 2 }), "document");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "Holerite_Novembro.pdf", pageCount: 1 }), "document");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "comprovante_pix.pdf", pageCount: 1 }), "document");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "fatura_cartao.pdf", pageCount: 12 }), "document");
  assert.equal(classifyDocumentProfile({ kind: "pdf", name: "formulario.pdf", pageCount: 3 }), "document");
});

test("resolveDocumentProfile honors manual user override over heuristic", () => {
  const forcedReading = {
    kind: "pdf",
    name: "recibo.pdf",
    pageCount: 1,
    docCategory: "reading",
    docCategorySource: "user",
  };
  assert.equal(resolveDocumentProfile(forcedReading), "reading");

  const forcedArticle = {
    kind: "pdf",
    name: "scan.pdf",
    pageCount: 2,
    docCategory: "article",
    docCategorySource: "user",
  };
  assert.equal(resolveDocumentProfile(forcedArticle), "article");

  const forcedDoc = {
    kind: "epub",
    name: "manual.epub",
    pageCount: 20,
    docCategory: "document",
    docCategorySource: "user",
  };
  assert.equal(resolveDocumentProfile(forcedDoc), "document");
});

test("pickHomeGreeting selects curated Releaf phrases for shelf and empty states", () => {
  assert.equal(HOME_GREETINGS_SHELF.length, 8);
  assert.equal(HOME_GREETINGS_EMPTY.length, 3);
  assert.equal(pickHomeGreeting({ hasItems: true, rng: () => 0 }), HOME_GREETINGS_SHELF[0]);
  assert.equal(pickHomeGreeting({ hasItems: true, rng: () => 0.99 }), HOME_GREETINGS_SHELF[7]);
  assert.equal(pickHomeGreeting({ hasItems: false, rng: () => 0 }), HOME_GREETINGS_EMPTY[0]);
  assert.equal(pickHomeGreeting({ hasItems: false, rng: () => 0.99 }), HOME_GREETINGS_EMPTY[2]);
});

test("primeiros-passos.md replaces inline welcome guide with interactive actions", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const guidePath = path.resolve(here, "../../web/docs/primeiros-passos.md");
  const guideText = fs.readFileSync(guidePath, "utf8");
  assert.ok(guideText.includes("# Bem-vindo ao Releaf"));
  assert.ok(guideText.includes("Essencial"));
  assert.ok(guideText.includes("#releaf-action-topbar"));
  assert.ok(guideText.includes("#releaf-action-sidebar"));
  assert.ok(guideText.includes("#releaf-action-appearance"));
  assert.ok(guideText.includes("#releaf-action-more"));
  assert.ok(guideText.includes("#releaf-action-home"));
});
