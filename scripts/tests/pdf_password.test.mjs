import assert from "node:assert/strict";
import test from "node:test";
import { openPdfJsDocument, PdfPasswordCancelledError } from "../../web/js/adapters/pdf-adapter.js";

function makeFakeFile(name = "protegido.pdf", size = 128) {
  return {
    name,
    size,
    async arrayBuffer() {
      return new Uint8Array(size).buffer;
    },
  };
}

function makeFakePdfJs({ expectedPassword = "secret" } = {}) {
  let destroyCount = 0;
  const PasswordResponses = {
    NEED_PASSWORD: 1,
    INCORRECT_PASSWORD: 2,
  };
  const pdfjsLib = {
    PasswordResponses,
    getDocument() {
      let resolveDoc;
      let rejectDoc;
      const promise = new Promise((res, rej) => {
        resolveDoc = res;
        rejectDoc = rej;
      });
      const task = {
        promise,
        onPassword: null,
        async destroy() {
          destroyCount++;
          rejectDoc(new Error("Worker destroyed"));
        },
      };
      const attempt = (pwd) => {
        if (pwd === expectedPassword) {
          resolveDoc({ numPages: 3 });
        } else if (typeof task.onPassword === "function") {
          task.onPassword(attempt, PasswordResponses.INCORRECT_PASSWORD);
        } else {
          const err = new Error("Incorrect password");
          err.name = "PasswordException";
          rejectDoc(err);
        }
      };
      queueMicrotask(() => {
        if (typeof task.onPassword === "function") {
          task.onPassword(attempt, PasswordResponses.NEED_PASSWORD);
        } else {
          const err = new Error("Password required");
          err.name = "PasswordException";
          rejectDoc(err);
        }
      });
      return task;
    },
  };
  return { pdfjsLib, getDestroyCount: () => destroyCount };
}

test("openPdfJsDocument unlocks password-protected PDF on first try", async () => {
  const { pdfjsLib } = makeFakePdfJs({ expectedPassword: "open-sesame" });
  const calls = [];
  const res = await openPdfJsDocument(makeFakeFile("doc.pdf"), pdfjsLib, {
    onPassword(info) {
      calls.push(info);
      return "open-sesame";
    },
  });
  assert.equal(res.pdf.numPages, 3);
  assert.equal(res.passwordRequired, true);
  assert.deepEqual(calls, [{ fileName: "doc.pdf", incorrect: false }]);
});

test("openPdfJsDocument retries when password is incorrect and signals incorrect=true", async () => {
  const { pdfjsLib } = makeFakePdfJs({ expectedPassword: "right" });
  const calls = [];
  const replies = ["wrong", "right"];
  const res = await openPdfJsDocument(makeFakeFile("locked.pdf"), pdfjsLib, {
    onPassword(info) {
      calls.push(info);
      return replies.shift();
    },
  });
  assert.equal(res.pdf.numPages, 3);
  assert.equal(res.passwordRequired, true);
  assert.deepEqual(calls, [
    { fileName: "locked.pdf", incorrect: false },
    { fileName: "locked.pdf", incorrect: true },
  ]);
});

test("openPdfJsDocument throws PdfPasswordCancelledError and destroys task when user cancels", async () => {
  const { pdfjsLib, getDestroyCount } = makeFakePdfJs({ expectedPassword: "secret" });
  await assert.rejects(
    () =>
      openPdfJsDocument(makeFakeFile("cancel.pdf"), pdfjsLib, {
        onPassword() {
          return null;
        },
      }),
    (err) => err instanceof PdfPasswordCancelledError && err.name === "PdfPasswordCancelledError",
  );
  assert.ok(getDestroyCount() >= 1);
});
