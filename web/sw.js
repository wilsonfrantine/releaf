/*
 * Política de versionamento de cache (SemVer: releaf-shell-vMAJOR.MINOR.PATCH):
 * - PATCH (0.1.x): correções de bug, ajustes de CSS, textos ou ícones sem novo fluxo.
 * - MINOR (0.x.0): novas funcionalidades, controles, redesenhos de UI ou alteração em SHELL_ASSETS.
 * - MAJOR (x.0.0): lançamento público (1.0.0) ou mudança incompatível de storage/SW.
 * - Incrementar no máximo 1 vez por entrega que altere arquivos em web/ (nunca por docs/scripts).
 * - Atualizar VENDOR_CACHE apenas quando arquivos em web/vendor/ forem alterados.
 */
const CACHE_PREFIX = "releaf-";
const SHELL_CACHE = "releaf-shell-v0.35.1";
const VENDOR_CACHE = "releaf-vendor-v2";
const OPTIONAL_VENDOR_CACHE = "releaf-vendor-opt-v2";
const FONT_CACHE = "releaf-fonts-v1";
const SHARE_CACHE = "releaf-share-v1";
const VALID_CACHES = new Set([SHELL_CACHE, VENDOR_CACHE, OPTIONAL_VENDOR_CACHE, FONT_CACHE, SHARE_CACHE]);

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./privacy.html",
  "./terms.html",
  "./onedrive-callback.html",
  "./css/tokens.css",
  "./css/controls.css",
  "./css/home.css",
  "./css/workspace.css",
  "./css/reader-pdf.css",
  "./css/annotations.css",
  "./css/focus-responsive.css",
  "./css/reader-reflow.css",
  "./css/shelf.css",
  "./css/reader-tools.css",
  "./css/home-extras.css",
  "./css/reader-markdown.css",
  "./css/editor.css",
  "./theme-boot.js",
  "./app.js",
  "./manifest.webmanifest",
  "./docs/manual.md",
  "./docs/primeiros-passos.md",
  "./docs/estante-e-organizacao.md",
  "./docs/leitura-e-aparencia.md",
  "./docs/anotacoes-e-estudo.md",
  "./docs/markdown-e-notas.md",
  "./docs/pasta-de-notas.md",
  "./docs/exemplo-nota-conectada.md",
  "./docs/ferramentas-pdf.md",
  "./docs/nuvem-e-drive.md",
  "./docs/arquivos-backup-privacidade.md",
  "./docs/atalhos-e-duvidas.md",
  "./icons/icon.svg",
  "./icons/icon-32.png",
  "./icons/icon-192.png",
  "./icons/icon-256.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./js/annot-drawing.js",
  "./js/annot-geometry.js",
  "./js/annot-inspector.js",
  "./js/annot-popovers.js",
  "./js/annot-renderer.js",
  "./js/annot-selection.js",
  "./js/annotations.js",
  "./js/app-appearance.js",
  "./js/app-chrome.js",
  "./js/app-commands.js",
  "./js/app-events.js",
  "./js/app-guides.js",
  "./js/app-modals.js",
  "./js/app-print-export.js",
  "./js/bookmarks.js",
  "./js/boot-splash.js",
  "./js/cloud-sync.js",
  "./js/cloud-ui.js",
  "./js/command-palette.js",
  "./js/editor-reanchor.js",
  "./js/exporters.js",
  "./js/gdrive-source.js",
  "./js/ink-recognizer.js",
  "./js/joiner.js",
  "./js/library-query.js",
  "./js/library-render.js",
  "./js/library-storage.js",
  "./js/library.js",
  "./js/main.js",
  "./js/markdown-engine.js",
  "./js/markdown-highlight.js",
  "./js/markdown-live-preview.js",
  "./js/markdown-vault.js",
  "./js/onedrive-source.js",
  "./js/organizer.js",
  "./js/pdf-touch-select.js",
  "./js/pdf-text-layout.js",
  "./js/pdfium-editor.js",
  "./js/pdfium-worker.js",
  "./js/pwa-lifecycle.js",
  "./js/read-context-menu.js",
  "./js/reader.js",
  "./js/reflow-annotations.js",
  "./js/reflow-events.js",
  "./js/reflow-markdown.js",
  "./js/reflow-metrics.js",
  "./js/reflow-reader.js",
  "./js/search.js",
  "./js/selection-lookup.js",
  "./js/shelf-policy.js",
  "./js/sidebar-nav.js",
  "./js/sources.js",
  "./js/state.js",
  "./js/storage-backup.js",
  "./js/storage-db.js",
  "./js/storage-zip.js",
  "./js/storage.js",
  "./js/text-editor.js",
  "./js/tooltip.js",
  "./js/tts-reader.js",
  "./js/utils.js",
  "./js/vendor-loader.js",
  "./js/adapters/ebook-adapter.js",
  "./js/adapters/markdown-adapter.js",
  "./js/adapters/pdf-adapter.js",
];

const VENDOR_ASSETS = [
  "./vendor/pdf.min.mjs",
  "./vendor/pdf.worker.min.mjs",
  "./vendor/pdf-lib.min.js",
  "./vendor/jszip.min.js",
];

// Lazy-loaded heavy runtime assets (not precached on initial install).
const OPTIONAL_VENDOR_ASSETS = [
  "./vendor/optional/pdfium.js",
  "./vendor/optional/pdfium.wasm",
  "./vendor/optional/katex/katex.min.css",
  "./vendor/optional/katex/katex.min.js",
  "./vendor/optional/katex/fonts/KaTeX_AMS-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Caligraphic-Bold.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Caligraphic-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Fraktur-Bold.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Fraktur-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Main-Bold.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Main-BoldItalic.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Main-Italic.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Main-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Math-BoldItalic.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Math-Italic.woff2",
  "./vendor/optional/katex/fonts/KaTeX_SansSerif-Bold.woff2",
  "./vendor/optional/katex/fonts/KaTeX_SansSerif-Italic.woff2",
  "./vendor/optional/katex/fonts/KaTeX_SansSerif-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Script-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Size1-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Size2-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Size3-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Size4-Regular.woff2",
  "./vendor/optional/katex/fonts/KaTeX_Typewriter-Regular.woff2",
  "./vendor/optional/mermaid/mermaid.min.js",
  "./vendor/optional/codemirror/codemirror.min.mjs",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .open(SHELL_CACHE)
        .then((cache) =>
          cache.addAll(SHELL_ASSETS.map((url) => new Request(url, { cache: "no-cache" }))),
        ),
      caches.open(VENDOR_CACHE).then((cache) => cache.addAll(VENDOR_ASSETS)),
    ]),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && !VALID_CACHES.has(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (event.data?.type === "GET_VERSION") {
    const version = SHELL_CACHE.replace(/^releaf-shell-/, "");
    event.ports?.[0]?.postMessage({ version, cacheName: SHELL_CACHE });
  }
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === "opaque")) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) return cached;
  const fresh = await networkPromise;
  return fresh || Response.error();
}

function getScopeUrl() {
  return new URL(self.registration?.scope || ".", self.location.href);
}

async function storeSharePayload({ files = [], title = "", text = "", url = "" }) {
  const scopeUrl = getScopeUrl();
  const cache = await caches.open(SHARE_CACHE);
  const existingKeys = await cache.keys();
  await Promise.all(existingKeys.map((k) => cache.delete(k)));

  const fileEntries = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (!file || (typeof file.size === "number" && file.size === 0)) continue;
    const key = new URL(`releaf-shared/file-${i}`, scopeUrl).href;
    await cache.put(
      key,
      new Response(file, {
        headers: {
          "Content-Type": file.type || "application/octet-stream",
        },
      }),
    );
    fileEntries.push({
      key,
      name: file.name || `shared-${i}`,
      type: file.type || "",
      lastModified: file.lastModified || Date.now(),
    });
  }

  const manifestKey = new URL("releaf-shared/manifest.json", scopeUrl).href;
  await cache.put(
    manifestKey,
    new Response(
      JSON.stringify({
        sharedAt: Date.now(),
        files: fileEntries,
        title,
        text,
        url,
      }),
      { headers: { "Content-Type": "application/json; charset=utf-8" } },
    ),
  );

  const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage({ type: "RELEAF_SHARE_READY" });
  }
}

async function handleShareTargetPost(request) {
  const scopeUrl = getScopeUrl();
  const redirectUrl = new URL("?share-target=1", scopeUrl).href;
  try {
    const formData = await request.formData();
    const rawFiles = formData
      .getAll("files")
      .filter((item) => item && typeof item.arrayBuffer === "function");
    const title = String(formData.get("title") || "").trim();
    const text = String(formData.get("text") || "").trim();
    const url = String(formData.get("url") || "").trim();
    await storeSharePayload({ files: rawFiles, title, text, url });
  } catch {
    // Redirect cleanly to the app shell even if formData parsing fails.
  }
  return Response.redirect(redirectUrl, 303);
}

async function handleShareTargetGet(url) {
  const scopeUrl = getScopeUrl();
  const redirectUrl = new URL("?share-target=1", scopeUrl).href;
  try {
    const title = String(url.searchParams.get("title") || "").trim();
    const text = String(url.searchParams.get("text") || "").trim();
    const sharedUrl = String(url.searchParams.get("url") || "").trim();
    if (title || text || sharedUrl) {
      await storeSharePayload({ files: [], title, text, url: sharedUrl });
    }
  } catch {
    // Ignore query share parsing failures.
  }
  return Response.redirect(redirectUrl, 303);
}

async function networkFirst(request, cacheName, isNavigation) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(new Request(request, { cache: "no-cache" }));
    const hasSearch = Boolean(new URL(request.url).search);
    if (response && response.status === 200 && !(isNavigation && hasSearch)) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached =
      (await cache.match(request)) ||
      (await cache.match(request, { ignoreSearch: true }));
    if (cached) return cached;
    if (isNavigation) {
      const indexFallback = (await cache.match("./index.html")) || (await cache.match("./"));
      if (indexFallback) return indexFallback;
    }
    return Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const scopeUrl = getScopeUrl();
  const shareTargetPath = new URL("share-target", scopeUrl).pathname;

  if (url.origin === self.location.origin && url.pathname === shareTargetPath) {
    if (request.method === "POST") {
      event.respondWith(handleShareTargetPost(request));
      return;
    }
    if (request.method === "GET") {
      event.respondWith(handleShareTargetGet(url));
      return;
    }
  }
  if (request.method !== "GET") return;
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(cacheFirst(request, FONT_CACHE));
    return;
  }

  if (url.origin !== self.location.origin) return;

  const basePath = scopeUrl.pathname;
  if (!url.pathname.startsWith(basePath)) return;
  const relPath = url.pathname.slice(basePath.length);

  if (relPath.startsWith("vendor/optional/")) {
    event.respondWith(cacheFirst(request, OPTIONAL_VENDOR_CACHE));
    return;
  }
  if (relPath.startsWith("vendor/")) {
    event.respondWith(cacheFirst(request, VENDOR_CACHE));
    return;
  }
  if (relPath.startsWith("icons/")) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }

  const isNavigation = request.mode === "navigate";
  event.respondWith(networkFirst(request, SHELL_CACHE, isNavigation));
});
