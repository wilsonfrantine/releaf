/** Service Worker lifecycle, Share Target ingestion, File Handling API & file type sniffing. */

import { attachFileSource } from "./sources.js";
import { S } from "./state.js";
import { showAppLoader, toast } from "./utils.js";

export function isPdfFile(file) {
  const name = String(file?.name || "").toLowerCase();
  if (name.endsWith(".pdf")) return true;
  const mime = String(file?.type || "").split(";")[0].trim().toLowerCase();
  return mime === "application/pdf" || mime === "application/x-pdf";
}

export function normalizeSharedFileName(rawName, mimeType) {
  const base = String(rawName || "documento").trim() || "documento";
  if (/\.(pdf|epub|md|markdown|txt)$/i.test(base)) return base;
  const mime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  if (mime === "application/pdf" || mime === "application/x-pdf") return `${base}.pdf`;
  if (mime === "application/epub+zip" || mime === "application/epub") return `${base}.epub`;
  if (mime === "text/markdown" || mime === "text/x-markdown") return `${base}.md`;
  if (mime === "text/plain") return `${base}.txt`;
  return base;
}

export async function sniffSharedFileType(blob, rawName, rawMime) {
  let mime = String(rawMime || blob?.type || "").split(";")[0].trim().toLowerCase();
  const base = String(rawName || "documento").trim() || "documento";
  if (/\.(pdf|epub|md|markdown|txt)$/i.test(base)) {
    return { name: base, type: mime };
  }
  if (!mime || mime === "application/octet-stream") {
    try {
      const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      if (head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) {
        mime = "application/pdf";
      } else if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
        mime = "application/epub+zip";
      }
    } catch {
      // Ignore header read error.
    }
  }
  return { name: normalizeSharedFileName(base, mime), type: mime };
}

export function isRunningStandalone({
  matchMediaFn = typeof window !== "undefined" ? window.matchMedia?.bind(window) : null,
  nav = typeof navigator !== "undefined" ? navigator : null,
} = {}) {
  try {
    if (matchMediaFn?.("(display-mode: standalone)")?.matches) return true;
    if (matchMediaFn?.("(display-mode: window-controls-overlay)")?.matches) return true;
    if (nav?.standalone === true) return true;
  } catch {
    // Ignore restricted media query environments.
  }
  return false;
}

export function isIosSafariInstallable({
  nav = typeof navigator !== "undefined" ? navigator : null,
  standalone = isRunningStandalone({ nav }),
} = {}) {
  if (standalone || !nav) return false;
  const ua = String(nav.userAgent || "");
  const isIosDevice = /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(nav.maxTouchPoints || 0) > 1);
  if (!isIosDevice) return false;
  const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(ua);
  return !isOtherBrowser && /Safari/i.test(ua);
}

export function createPwaLifecycle({
  appBaseUrl,
  shareCacheName = "releaf-share-v1",
  waitForLibraryReady,
  onHandleFiles,
  onImmediateLaunch,
  onInstallStateChange,
}) {
  let pendingSwReload = false;
  let pendingSwWorker = null;
  let swReloadTriggered = false;
  let consumingShare = false;
  let deferredInstallPrompt = null;
  let appInstalled = isRunningStandalone();

  function getInstallState() {
    const iosSafari = isIosSafariInstallable({ standalone: appInstalled });
    return {
      canInstall: !appInstalled && (Boolean(deferredInstallPrompt) || iosSafari),
      isIosSafari: iosSafari,
      isInstalled: appInstalled,
    };
  }

  function notifyInstallState() {
    onInstallStateChange?.(getInstallState());
  }

  async function promptInstall() {
    if (appInstalled) return { outcome: "already-installed" };
    if (deferredInstallPrompt) {
      const ev = deferredInstallPrompt;
      deferredInstallPrompt = null;
      try {
        await ev.prompt();
        const choice = await ev.userChoice;
        if (choice?.outcome === "accepted") {
          appInstalled = true;
        }
        notifyInstallState();
        return { outcome: choice?.outcome || "dismissed" };
      } catch {
        notifyInstallState();
        return { outcome: "error" };
      }
    }
    if (isIosSafariInstallable({ standalone: appInstalled })) {
      toast("No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”.", 5200);
      return { outcome: "ios-instructions" };
    }
    return { outcome: "unavailable" };
  }

  async function consumeSharedFiles() {
    if (location.search.includes("share-target")) {
      onImmediateLaunch?.();
      try {
        const url = new URL(location.href);
        url.searchParams.delete("share-target");
        history.replaceState(history.state || { releafView: "home" }, "", url.pathname + url.search + url.hash);
      } catch {
        // Ignore history API restrictions.
      }
    }
    if (consumingShare || !("caches" in window)) return;
    consumingShare = true;
    try {
      await waitForLibraryReady?.();
      const cache = await caches.open(shareCacheName);
      const manifestKey = new URL("releaf-shared/manifest.json", appBaseUrl).href;
      const manifestRes = await cache.match(manifestKey);
      if (!manifestRes) return;

      const payload = await manifestRes.json().catch(() => null);
      const files = [];
      if (payload?.files?.length) {
        for (const meta of payload.files) {
          const fileRes = meta?.key ? await cache.match(meta.key) : null;
          if (!fileRes) continue;
          const blob = await fileRes.blob();
          const { name, type } = await sniffSharedFileType(blob, meta.name, meta.type);
          files.push(
            new File([blob], name, {
              type,
              lastModified: meta.lastModified || Date.now(),
            })
          );
        }
      }

      const keys = await cache.keys();
      await Promise.all(keys.map((k) => cache.delete(k)));

      if (!files.length && (payload?.text || payload?.url || payload?.title)) {
        const content = [payload.title, payload.text, payload.url].filter(Boolean).join("\n\n");
        const rawTitle = (payload.title || "nota-compartilhada").slice(0, 48).replace(/[\\/:*?"<>|]+/g, "-");
        files.push(new File([content], `${rawTitle || "nota-compartilhada"}.txt`, { type: "text/plain" }));
      }

      if (files.length) {
        const allPdfs = files.length > 1 && files.every((f) => isPdfFile(f));
        await onHandleFiles?.(files, allPdfs ? "join" : "read");
      }
    } catch {
      // Ignore cache read errors on restricted contexts.
    } finally {
      consumingShare = false;
    }
  }

  function triggerSwAutoReload() {
    if (swReloadTriggered) return;
    try {
      const last = Number(sessionStorage.getItem("releaf-sw-reloaded-at") || 0);
      if (last && Date.now() - last < 15000) return;
      sessionStorage.setItem("releaf-sw-reloaded-at", String(Date.now()));
    } catch {
      // Ignore sessionStorage restrictions.
    }
    swReloadTriggered = true;
    pendingSwReload = false;
    showAppLoader("Atualizando Releaf…", 0);
    location.reload();
  }

  function activatePendingSw(worker = pendingSwWorker) {
    if (worker) {
      pendingSwWorker = null;
      pendingSwReload = true;
      try {
        worker.postMessage({ type: "SKIP_WAITING" });
        return;
      } catch {
        // Fallback to direct reload below.
      }
    }
    triggerSwAutoReload();
  }

  function querySwVersion(worker, timeoutMs = 450) {
    if (!worker || typeof MessageChannel !== "function") return Promise.resolve("");
    return new Promise((resolve) => {
      let settled = false;
      const done = (v = "") => {
        if (settled) return;
        settled = true;
        resolve(typeof v === "string" ? v : "");
      };
      const timer = setTimeout(() => done(""), timeoutMs);
      try {
        const channel = new MessageChannel();
        channel.port1.onmessage = (e) => {
          clearTimeout(timer);
          done(e.data?.version || "");
        };
        worker.postMessage({ type: "GET_VERSION" }, [channel.port2]);
      } catch {
        clearTimeout(timer);
        done("");
      }
    });
  }

  function showUpdateReadyToast(worker, onAction) {
    querySwVersion(worker).then((version) => {
      const msg = version ? `Nova versão ${version} pronta.` : "Nova versão pronta.";
      toast(msg, 6000, {
        actionLabel: "Atualizar",
        onAction,
      });
    });
  }

  function handleWaitingSw(worker) {
    if (!worker || !navigator.serviceWorker.controller) return;
    if (consumingShare || location.search.includes("share-target")) {
      pendingSwWorker = worker;
      pendingSwReload = true;
      return;
    }
    if (!S.doc && !S.join.length && !S.isRunning) {
      activatePendingSw(worker);
      return;
    }
    pendingSwWorker = worker;
    pendingSwReload = true;
    showUpdateReadyToast(worker, () => activatePendingSw(worker));
  }

  function registerPwaFeatures() {
    if ("serviceWorker" in navigator) {
      const isSecure =
        location.protocol === "https:" ||
        location.hostname === "localhost" ||
        location.hostname === "127.0.0.1";
      if (isSecure) {
        const hadController = Boolean(navigator.serviceWorker.controller);
        navigator.serviceWorker.addEventListener("message", (event) => {
          if (event.data?.type === "RELEAF_SHARE_READY") {
            consumeSharedFiles();
          }
        });
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          if (!hadController) return;
          if (consumingShare || location.search.includes("share-target")) return;
          if (pendingSwReload || (!S.doc && !S.join.length && !S.isRunning)) {
            triggerSwAutoReload();
          } else {
            pendingSwReload = true;
            showUpdateReadyToast(navigator.serviceWorker.controller, () => triggerSwAutoReload());
          }
        });

        navigator.serviceWorker
          .register("./sw.js")
          .then((reg) => {
            if (reg.waiting && navigator.serviceWorker.controller) {
              handleWaitingSw(reg.waiting);
            }
            reg.addEventListener("updatefound", () => {
              const next = reg.installing;
              if (!next) return;
              next.addEventListener("statechange", () => {
                if (next.state === "installed" && navigator.serviceWorker.controller) {
                  handleWaitingSw(next);
                }
              });
            });
            document.addEventListener("visibilitychange", () => {
              if (document.visibilityState === "visible") {
                reg.update().catch(() => {});
              }
            });
          })
          .catch(() => {
            // Service worker registration failed silently
          });
      }
    }

    if (typeof window !== "undefined") {
      window.addEventListener("beforeinstallprompt", (ev) => {
        ev.preventDefault();
        deferredInstallPrompt = ev;
        notifyInstallState();
      });
      window.addEventListener("appinstalled", () => {
        deferredInstallPrompt = null;
        appInstalled = true;
        notifyInstallState();
      });
      try {
        window.matchMedia?.("(display-mode: standalone)")?.addEventListener?.("change", (ev) => {
          if (ev.matches) {
            appInstalled = true;
            deferredInstallPrompt = null;
            notifyInstallState();
          }
        });
      } catch {
        // Ignore older browsers without MediaQueryList.addEventListener.
      }
      notifyInstallState();
    }

    if (window.launchQueue?.setConsumer) {
      window.launchQueue.setConsumer(async (launchParams) => {
        const handles = launchParams?.files || [];
        if (handles.length || launchParams?.targetURL?.includes("share-target")) {
          onImmediateLaunch?.();
        }
        await waitForLibraryReady?.();
        if (handles.length) {
          const files = [];
          for (const h of handles) {
            try {
              if (typeof h.getFile === "function") {
                const rawFile = await h.getFile();
                const { name, type } = await sniffSharedFileType(rawFile, rawFile.name, rawFile.type);
                const finalFile =
                  name !== rawFile.name || type !== rawFile.type
                    ? new File([rawFile], name, { type, lastModified: rawFile.lastModified || Date.now() })
                    : rawFile;
                attachFileSource(finalFile, { kind: "fs-file", handle: h, name: finalFile.name });
                files.push(finalFile);
              }
            } catch {
              // Ignore inaccessible file handles
            }
          }
          if (files.length) {
            const allPdfs = files.length > 1 && files.every((f) => isPdfFile(f));
            onHandleFiles?.(files, allPdfs ? "join" : "read");
          }
          return;
        }
        if (launchParams?.targetURL?.includes("share-target")) {
          consumeSharedFiles();
        }
      });
    }
  }

  return {
    consumeSharedFiles,
    registerPwaFeatures,
    getInstallState,
    promptInstall,
    applyPendingUpdateIfIdle() {
      if (pendingSwReload && !S.doc && !S.join.length && !S.isRunning) {
        activatePendingSw();
        return true;
      }
      return false;
    },
  };
}
