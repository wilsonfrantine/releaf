import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, "../..");

function extractBlock(html, marker, endMarker) {
  const start = html.indexOf(marker);
  assert.ok(start >= 0, `Could not find start marker: ${marker}`);
  const end = endMarker ? html.indexOf(endMarker, start + marker.length) : html.length;
  assert.ok(end > start, `Could not find end marker after: ${marker}`);
  return html.slice(start, end);
}

test("Home settings button uses gear icon and drawer follows 4-accordion + footer help structure", () => {
  const html = fs.readFileSync(path.join(rootDir, "web/index.html"), "utf8");
  const cloudUi = fs.readFileSync(path.join(rootDir, "web/js/cloud-ui.js"), "utf8");
  const mainJs = [
    "web/js/main.js",
    "web/js/app-appearance.js",
    "web/js/app-chrome.js",
    "web/js/app-commands.js",
    "web/js/app-events.js",
    "web/js/app-guides.js",
    "web/js/app-modals.js",
    "web/js/app-print-export.js",
  ]
    .map((p) => fs.readFileSync(path.join(rootDir, p), "utf8"))
    .join("\n");

  const settingsBtnBlock = extractBlock(html, 'id="libSettingsBtn"', "</button>");
  assert.ok(settingsBtnBlock.includes('<circle cx="12" cy="12" r="3"/>'), "#libSettingsBtn should use gear SVG");
  assert.ok(!settingsBtnBlock.includes('<circle cx="12" cy="5" r="1.75"'), "#libSettingsBtn must not use 3-dot icon");

  const drawerBlock = extractBlock(html, 'id="libSettingsPanel"', "</aside>");
  for (const id of [
    "libShelfCloudDetails",
    "libAppearanceDetails",
    "libStorageDetails",
    "libBackupSubgroup",
    "libMarkdownDetails",
    "libIconsLegendDetails",
    "settingsManualBtn",
    "settingsStorageGuideBtn",
    "settingsInstallBtn",
  ]) {
    assert.ok(drawerBlock.includes(`id="${id}"`), `Home drawer must contain #${id}`);
  }
  assert.ok(!drawerBlock.includes('id="settingsCmdkBtn"'), "Home drawer must not contain #settingsCmdkBtn");
  assert.ok(!drawerBlock.includes('id="libBackupDetails"'), "Home drawer must not contain old #libBackupDetails");
  assert.ok(drawerBlock.includes("Armazenamento e backup"));
  assert.ok(drawerBlock.includes("BACKUP E RESTAURAÇÃO"));
  assert.ok(drawerBlock.includes("AJUDA E REFERÊNCIA"));
  assert.ok(drawerBlock.indexOf('id="libBackupSubgroup"') > drawerBlock.indexOf('id="libStorageDetails"'));

  assert.ok(cloudUi.includes('$("libShelfCloudDetails")'), "cloudBooksShortcutBtn must open #libShelfCloudDetails");
  assert.ok(mainJs.includes('$("libBackupSubgroup")'), "backup action must scroll to #libBackupSubgroup");
  assert.ok(!mainJs.includes('$("settingsCmdkBtn")'), "main.js must not keep orphan #settingsCmdkBtn handler");
  assert.ok(!mainJs.includes('$("libBackupDetails")'), "main.js must not reference removed #libBackupDetails");
});

test("Book context menu has semantic section headings and removes generic storage guide", () => {
  const html = fs.readFileSync(path.join(rootDir, "web/index.html"), "utf8");
  const libraryJs = ["web/js/library.js", "web/js/library-render.js", "web/js/library-storage.js"]
    .map((p) => fs.readFileSync(path.join(rootDir, p), "utf8"))
    .join("\n");

  const menuBlock = extractBlock(html, 'id="bookContextMenu"', "<!-- ── Read Context Menu");
  for (const heading of ["ABRIR", "ESTANTE E OFFLINE", "EXPORTAR E PDF"]) {
    assert.ok(menuBlock.includes(`<p class="pill-menu-heading">${heading}</p>`), `bookContextMenu must include ${heading} heading`);
  }
  assert.ok(!menuBlock.includes('id="bookCtxGuideBtn"'), "bookContextMenu must not include #bookCtxGuideBtn");
  assert.ok(!libraryJs.includes('$("bookCtxGuideBtn")'), "library.js must not keep orphan #bookCtxGuideBtn handler");
});

test("Reader more menu groups items semantically and deduplicates topbar shortcuts", () => {
  const html = fs.readFileSync(path.join(rootDir, "web/index.html"), "utf8");
  const mainJs = [
    "web/js/main.js",
    "web/js/app-appearance.js",
    "web/js/app-chrome.js",
    "web/js/app-commands.js",
    "web/js/app-events.js",
    "web/js/app-guides.js",
    "web/js/app-modals.js",
    "web/js/app-print-export.js",
  ]
    .map((p) => fs.readFileSync(path.join(rootDir, p), "utf8"))
    .join("\n");

  const moreBlock = extractBlock(html, 'id="pillMorePopover"', 'id="pillJumpPopover"');
  for (const heading of ["DOCUMENTO", "ESTANTE E SAÍDA", "UTILITÁRIOS PDF", "RECENTES", "JANELA E AJUSTES"]) {
    assert.ok(moreBlock.includes(`<p class="pill-menu-heading">${heading}</p>`), `pillMorePopover must include ${heading} heading`);
  }
  assert.ok(mainJs.includes("function syncPillMoreRedundancy()"));
  assert.ok(mainJs.includes("syncPillMoreRedundancy();"));
});

test("Reader preferences inspector uses unified Preferências title and 5 balanced accordions", () => {
  const html = fs.readFileSync(path.join(rootDir, "web/index.html"), "utf8");
  const mainJs = [
    "web/js/main.js",
    "web/js/app-appearance.js",
    "web/js/app-chrome.js",
    "web/js/app-commands.js",
    "web/js/app-events.js",
    "web/js/app-guides.js",
    "web/js/app-modals.js",
    "web/js/app-print-export.js",
  ]
    .map((p) => fs.readFileSync(path.join(rootDir, p), "utf8"))
    .join("\n");

  assert.ok(html.includes('<h2 id="inspectorTitle">Preferências</h2>'));
  assert.ok(mainJs.includes('titleMap[mode] || "Preferências"'));

  const paneBlock = extractBlock(html, 'id="paneReadSettings"', 'id="paneExtract"');
  for (const id of [
    "optSectionTypography",
    "optSectionComfort",
    "optSectionPen",
    "optSectionRec",
    "optSectionMarkdown",
    "optSectionInterface",
    "optSectionShortcuts",
  ]) {
    assert.ok(paneBlock.includes(`id="${id}"`), `#paneReadSettings must contain #${id}`);
  }
  assert.ok(!paneBlock.includes('id="optSectionAdvanced"'), "Old #optSectionAdvanced must be replaced");
  assert.ok(!paneBlock.includes('id="markdownOnlyPrefsGroup"'), "Old #markdownOnlyPrefsGroup must be replaced by #optSectionMarkdown");

  const penIdx = paneBlock.indexOf('id="optSectionPen"');
  const recIdx = paneBlock.indexOf('id="optSectionRec"');
  const mdIdx = paneBlock.indexOf('id="optSectionMarkdown"');
  assert.ok(penIdx < recIdx && recIdx < mdIdx, "#optSectionRec must live inside #optSectionPen");

  const ifaceBlock = extractBlock(paneBlock, 'id="optSectionInterface"', "</section>");
  assert.ok(ifaceBlock.includes('<button type="button" class="seg-btn is-active" data-theme-pick="auto">Auto</button>'));
  assert.ok(!ifaceBlock.includes("icon-choice-row"), "Theme picker in Interface must use textual seg-group");
  assert.ok(ifaceBlock.includes('id="optSectionShortcuts"'), "Shortcuts disclosure must be nested inside #optSectionInterface");
});
