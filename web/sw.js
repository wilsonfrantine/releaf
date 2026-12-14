/*
 * Política de versionamento de cache (SemVer: releaf-shell-vMAJOR.MINOR.PATCH):
 * - PATCH (0.1.x): correções de bug, ajustes de CSS, textos ou ícones sem novo fluxo.
 * - MINOR (0.x.0): novas funcionalidades, controles, redesenhos de UI ou alteração em SHELL_ASSETS.
 * - MAJOR (x.0.0): lançamento público (1.0.0) ou mudança incompatível de storage/SW.
 * - Incrementar no máximo 1 vez por entrega que altere arquivos em web/ (nunca por docs/scripts).
 * - Atualizar VENDOR_CACHE apenas quando arquivos em web/vendor/ forem alterados.
 */
const CACHE_PREFIX = "releaf-";
const SHELL_CACHE = "releaf-shell-v0.4.0";
const VENDOR_CACHE = "releaf-vendor-v1";
const FONT_CACHE = "releaf-fonts-v1";
const VALID_CACHES = new Set([SHELL_CACHE, VENDOR_CACHE, FONT_CACHE]);

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./js/annotations.js",
  "./js/bookmarks.js",
  "./js/command-palette.js",
  "./js/exporters.js",
  "./js/ink-recognizer.js",
  "./js/joiner.js",
  "./js/library.js",
  "./js/main.js",
  "./js/organizer.js",
  "./js/pdf-touch-select.js",
  "./js/reader.js",
  "./js/reflow-reader.js",
  "./js/search.js",
  "./js/state.js",
  "./js/storage.js",
  "./js/tooltip.js",
  "./js/utils.js",
  "./js/vendor-loader.js",
  "./js/adapters/ebook-adapter.js",
  "./js/adapters/pdf-adapter.js",
];

const VENDOR_ASSETS = [
  "./vendor/pdf.min.js",
  "./vendor/pdf.worker.min.js",
  "./vendor/pdf-lib.min.js",
  "./vendor/jszip.min.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)),
      caches.open(VENDOR_CACHE).then((cache) => cache.addAll(VENDOR_ASSETS)),
    ]).then(() => self.skipWaiting()),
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

async function networkFirst(request, cacheName, isNavigation) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && response.status === 200) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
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
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(cacheFirst(request, FONT_CACHE));
    return;
  }

  if (url.origin !== self.location.origin) return;

  const basePath = new URL("./", self.location.href).pathname;
  if (!url.pathname.startsWith(basePath)) return;
  const relPath = url.pathname.slice(basePath.length);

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
