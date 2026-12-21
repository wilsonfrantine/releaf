import assert from "node:assert/strict";
import test from "node:test";

import {
  extractSafeStyleProps,
  isSafeMathTag,
  parseSafeEditorialStylesheet,
} from "../../web/js/adapters/ebook-adapter.js";

test("extractSafeStyleProps keeps editorial styling and strips unsafe/layout properties", () => {
  const safe = extractSafeStyleProps(
    "text-align: center; font-style: italic; font-weight: 700; font-variant: small-caps; text-indent: 1.5em; margin-left: 2em; page-break-before: always; color: red; position: fixed; font-family: Comic Sans;"
  );
  assert.deepEqual(safe, {
    align: "center",
    italic: true,
    bold: true,
    smallcaps: true,
    indent: "1",
    blockIndent: true,
    breakBefore: true,
  });

  // Zero indent is explicitly preserved so EPUBs can suppress indent on first paragraph
  assert.deepEqual(extractSafeStyleProps("text-indent: 0;"), { indent: "0" });

  // Small margin-left does not trigger blockIndent
  assert.deepEqual(extractSafeStyleProps("margin-left: 0.4em;"), {});

  // Epigraphs/letters: blockEndIndent, small font-size, underline/line-through, pre-line
  assert.deepEqual(
    extractSafeStyleProps("margin-right: 2em; font-size: 0.85em; text-decoration: underline; white-space: pre-line;"),
    {
      blockEndIndent: true,
      small: true,
      decoration: "underline",
      ws: "pre-line",
    }
  );
  assert.deepEqual(extractSafeStyleProps("text-decoration-line: line-through;"), {
    decoration: "line-through",
  });

  // Any url(), expression(), or javascript: declaration is discarded
  assert.deepEqual(
    extractSafeStyleProps("background: url(javascript:alert(1)); text-align: center;"),
    {}
  );
});

test("parseSafeEditorialStylesheet extracts simple class/tag.class selectors and drops @-rules", () => {
  const css = `
    /* comment */
    @import url("https://evil.example/x.css");
    @font-face { font-family: Foo; src: url("foo.woff2"); }
    .epigraph, p.center { text-align: center; font-style: italic; color: #000; }
    .no-indent { text-indent: 0; }
    .complex > span.nested { font-weight: bold; }
    .ignored { color: blue; background: yellow; }
  `;
  const map = parseSafeEditorialStylesheet(css);
  assert.deepEqual(map.get(".epigraph"), { align: "center", italic: true });
  assert.deepEqual(map.get("p.center"), { align: "center", italic: true });
  assert.deepEqual(map.get(".no-indent"), { indent: "0" });
  assert.equal(map.has(".complex > span.nested"), false);
  assert.equal(map.has(".ignored"), false);
});

test("isSafeMathTag allows safe MathML elements and rejects dangerous tags", () => {
  for (const tag of ["math", "mrow", "mi", "mo", "mn", "msup", "mfrac", "msqrt", "mtable"]) {
    assert.equal(isSafeMathTag(tag), true, `${tag} should be allowed`);
  }
  for (const tag of ["script", "iframe", "foreignobject", "annotation-xml", "img", "a"]) {
    assert.equal(isSafeMathTag(tag), false, `${tag} should be blocked`);
  }
});
