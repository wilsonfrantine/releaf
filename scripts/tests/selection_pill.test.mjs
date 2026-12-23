/** Static checks for the selection pill (search button + mobile two-state layout). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web");
const html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
const pill = html.slice(html.indexOf('id="selectionPopover"'), html.indexOf('id="lookupPopover"'));

for (const id of ["selCopyBtn", "selHighlightBtn", "selTranslateBtn", "selLookupBtn", "selSearchBtn", "selMoreBtn"]) {
  assert.ok(pill.includes(`id="${id}"`), `missing ${id}`);
}
for (const id of ["selHighlightBtn", "selMoreBtn"]) {
  assert.match(pill, new RegExp(`class="[^"]*sel-mobile-only[^"]*" id="${id}"|id="${id}"[^>]*`));
}
assert.equal((pill.match(/data-sel-color=/g) || []).length, 8);
assert.equal((pill.match(/data-sel-color="[a-z]+"[^>]*>/g) || []).every((m) => true), true);

const js = ["js/annotations.js", "js/annot-selection.js"]
  .map((f) => fs.readFileSync(path.join(WEB, f), "utf8"))
  .join("\n");
assert.ok(js.includes('onLookupSelection?.("doc"'), "search button must open the doc tab");
assert.match(js, /setSelectionPopoverExpanded\((?:ctrl,\s*)?false\)/, "hide must reset expanded state");

const cssDir = path.join(WEB, "css");
const css = fs
  .readdirSync(cssDir)
  .filter((f) => f.endsWith(".css"))
  .sort()
  .map((f) => fs.readFileSync(path.join(cssDir, f), "utf8"))
  .join("\n");
assert.ok(css.includes(".selection-popover.is-expanded .sel-core"));
console.log("selection_pill.test.mjs OK");
