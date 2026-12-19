import assert from "node:assert/strict";
import test from "node:test";
import { friendlyErrorMessage } from "../../web/js/utils.js";

test("friendlyErrorMessage translates network errors per context", () => {
  const err = new TypeError("Failed to fetch");
  assert.match(friendlyErrorMessage(err, "translate"), /sem internet para traduzir/i);
  assert.match(friendlyErrorMessage(err, "define"), /sem internet para consultar definições/i);
  assert.match(friendlyErrorMessage(err, "engine-download"), /Sem conexão/i);
  assert.match(friendlyErrorMessage(err, "generic"), /sem conexão/i);
});

test("friendlyErrorMessage translates quota/memory and permission errors", () => {
  const quota = Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
  assert.match(friendlyErrorMessage(quota, "export"), /Faltou espaço ou memória/i);

  const perm = Object.assign(new Error("The request is not allowed"), { name: "NotAllowedError" });
  assert.match(friendlyErrorMessage(perm, "open"), /não liberou acesso/i);
});

test("friendlyErrorMessage translates corrupted files and invalid backups without exposing raw jargon", () => {
  const badPdf = new Error("InvalidPDFException: Unexpected end of data");
  const openMsg = friendlyErrorMessage(badPdf, "open");
  assert.match(openMsg, /incompleto ou danificado/i);
  assert.doesNotMatch(openMsg, /InvalidPDFException/i);

  const badJson = new SyntaxError("Unexpected token < in JSON at position 0");
  const backupMsg = friendlyErrorMessage(badJson, "backup-import");
  assert.match(backupMsg, /backup válido do Releaf/i);
  assert.doesNotMatch(backupMsg, /Unexpected token/i);
});

test("friendlyErrorMessage falls back calmly by context and respects isUserFriendly", () => {
  assert.match(friendlyErrorMessage(new Error("boom"), "export"), /Não conseguimos gerar o arquivo/i);
  assert.match(friendlyErrorMessage(new Error("boom"), "process-pdf"), /Não conseguimos concluir a edição/i);

  const custom = Object.assign(new Error("Mensagem já amigável."), { isUserFriendly: true });
  assert.equal(friendlyErrorMessage(custom, "generic"), "Mensagem já amigável.");
});
