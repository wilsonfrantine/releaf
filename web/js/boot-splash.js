/**
 * Cinematic cold-boot splash controller, multi-window presence tracker,
 * and non-blocking background vendor warm-up.
 */

const SESSION_BOOT_KEY = "releaf-booted";
const WINDOWS_STORAGE_KEY = "releaf-open-windows";
const PRESENCE_CHANNEL = "releaf-app-presence";
const WINDOW_TTL_MS = 14000;
const HEARTBEAT_MS = 5000;

/**
 * Remove expired entries from the open-windows registry.
 * @param {Record<string, number>} registry
 * @param {number} now
 * @param {number} ttlMs
 * @returns {Record<string, number>}
 */
export function pruneWindowRegistry(registry, now = Date.now(), ttlMs = WINDOW_TTL_MS) {
  const clean = {};
  if (!registry || typeof registry !== "object") return clean;
  for (const [id, ts] of Object.entries(registry)) {
    const num = Number(ts);
    if (Number.isFinite(num) && now - num <= ttlMs && num <= now + 5000) {
      clean[id] = num;
    }
  }
  return clean;
}

/**
 * Determine whether another Releaf window/tab is currently active.
 * @param {Record<string, number>} registry
 * @param {string} selfId
 * @param {number} now
 * @param {number} ttlMs
 */
export function hasSiblingWindow(registry, selfId = "", now = Date.now(), ttlMs = WINDOW_TTL_MS) {
  const active = pruneWindowRegistry(registry, now, ttlMs);
  return Object.keys(active).some((id) => id !== selfId);
}

/**
 * Pure decision function for choosing between the full cinematic intro and fast boot.
 * @param {{
 *   search?: string,
 *   hasSessionBooted?: boolean,
 *   hasActiveSibling?: boolean,
 *   prefersReducedMotion?: boolean,
 * }} opts
 * @returns {"cinematic" | "fast"}
 */
export function decideSplashMode({
  search = "",
  hasSessionBooted = false,
  hasActiveSibling = false,
  prefersReducedMotion = false,
} = {}) {
  if (prefersReducedMotion) return "fast";
  if (hasSessionBooted) return "fast";
  if (hasActiveSibling) return "fast";
  const qs = String(search || "");
  if (/[?&](openKey|share-target)(=|&|$)/.test(qs)) return "fast";
  return "cinematic";
}

function readRegistry() {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(WINDOWS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

function writeRegistry(reg) {
  try {
    if (typeof localStorage === "undefined") return;
    const keys = Object.keys(reg);
    if (!keys.length) {
      localStorage.removeItem(WINDOWS_STORAGE_KEY);
    } else {
      localStorage.setItem(WINDOWS_STORAGE_KEY, JSON.stringify(reg));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

/**
 * Register this tab in the cross-tab presence registry and BroadcastChannel
 * so subsequent Releaf windows know an instance is already open.
 */
export function startWindowPresence() {
  const tabId = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const hadSibling = hasSiblingWindow(readRegistry(), tabId);

  const touch = () => {
    const reg = pruneWindowRegistry(readRegistry());
    reg[tabId] = Date.now();
    writeRegistry(reg);
  };

  const leave = () => {
    const reg = pruneWindowRegistry(readRegistry());
    delete reg[tabId];
    writeRegistry(reg);
  };

  touch();

  let timer = null;
  if (typeof window !== "undefined") {
    timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") {
        touch();
      }
    }, HEARTBEAT_MS);
    window.addEventListener?.("focus", touch);
    window.addEventListener?.("pagehide", leave);
    window.addEventListener?.("beforeunload", leave);
  }

  let channel = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(PRESENCE_CHANNEL);
      channel.onmessage = (ev) => {
        if (ev?.data?.type === "ping" && ev.data.from !== tabId) {
          channel.postMessage({ type: "pong", from: tabId });
        }
      };
    } catch {
      channel = null;
    }
  }

  return {
    tabId,
    hadSibling,
    /**
     * Ping any open sibling tab via BroadcastChannel (catches tabs in background
     * whose heartbeat might be throttled by the browser).
     * @param {number} timeoutMs
     * @returns {Promise<boolean>}
     */
    probeSibling(timeoutMs = 70) {
      if (hadSibling) return Promise.resolve(true);
      if (!channel) return Promise.resolve(false);
      return new Promise((resolve) => {
        let settled = false;
        const finish = (found) => {
          if (settled) return;
          settled = true;
          clearTimeout(t);
          channel.removeEventListener?.("message", onMsg);
          resolve(found);
        };
        const onMsg = (ev) => {
          if (ev?.data?.type === "pong" && ev.data.from !== tabId) {
            finish(true);
          }
        };
        channel.addEventListener?.("message", onMsg);
        const t = setTimeout(() => finish(false), timeoutMs);
        try {
          channel.postMessage({ type: "ping", from: tabId });
        } catch {
          finish(false);
        }
      });
    },
    dispose() {
      if (timer) clearInterval(timer);
      if (typeof window !== "undefined") {
        window.removeEventListener?.("focus", touch);
        window.removeEventListener?.("pagehide", leave);
        window.removeEventListener?.("beforeunload", leave);
      }
      leave();
      try {
        channel?.close();
      } catch {
        // Ignore close errors.
      }
    },
  };
}

/**
 * Create the splash screen orchestrator.
 *
 * @param {{
 *   element: HTMLElement | null,
 *   mode?: "cinematic" | "fast",
 *   minCinematicMs?: number,
 *   exitDurationMs?: number,
 *   fastExitDurationMs?: number,
 *   maxWaitMs?: number,
 *   onWarmup?: () => void,
 * }} opts
 */
export function createBootSplash({
  element = null,
  mode = "cinematic",
  minCinematicMs = 1320,
  exitDurationMs = 340,
  fastExitDurationMs = 180,
  maxWaitMs = 2600,
  onWarmup = null,
} = {}) {
  const startedAt = Date.now();
  let activeMode = mode === "cinematic" ? "cinematic" : "fast";
  let dismissed = false;
  let readyDone = false;
  let minTimer = null;
  let safetyTimer = null;
  let hideTimer = null;
  let warmupTimer = null;
  let skipBound = false;

  const markSessionBooted = () => {
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(SESSION_BOOT_KEY, "1");
      }
    } catch {
      // Ignore sessionStorage restrictions.
    }
  };

  const cleanupListeners = () => {
    if (!skipBound) return;
    skipBound = false;
    element?.removeEventListener?.("click", onSkip);
    if (typeof window !== "undefined") {
      window.removeEventListener?.("keydown", onKeySkip);
    }
  };

  const performDismiss = (immediate = false) => {
    if (dismissed) return;
    dismissed = true;
    clearTimeout(minTimer);
    clearTimeout(safetyTimer);
    cleanupListeners();
    markSessionBooted();
    if (!element) return;

    const fadeMs = immediate ? 140 : activeMode === "cinematic" ? exitDurationMs : fastExitDurationMs;
    if (immediate) {
      element.classList?.add("is-fast-exit");
    }
    element.classList?.add("is-hidden");
    hideTimer = setTimeout(() => {
      element.hidden = true;
      element.classList?.remove("is-fast-exit");
    }, fadeMs);
  };

  const onSkip = () => {
    if (readyDone) {
      performDismiss(true);
    } else {
      activeMode = "fast";
      if (element?.dataset) element.dataset.splashMode = "fast";
      if (typeof document !== "undefined" && document.documentElement?.dataset) {
        document.documentElement.dataset.splashMode = "fast";
      }
    }
  };

  const onKeySkip = (e) => {
    if (e?.key === "Escape" || e?.key === " " || e?.key === "Enter") {
      onSkip();
    }
  };

  if (element) {
    if (element.dataset) element.dataset.splashMode = activeMode;
    if (typeof document !== "undefined" && document.documentElement?.dataset) {
      document.documentElement.dataset.splashMode = activeMode;
    }
    skipBound = true;
    element.addEventListener?.("click", onSkip);
    if (typeof window !== "undefined") {
      window.addEventListener?.("keydown", onKeySkip);
    }
  }

  // Trigger non-blocking warm-up slightly after paint so first animation frames stay 60fps.
  if (typeof onWarmup === "function") {
    const warmupDelay = activeMode === "cinematic" ? 180 : 600;
    warmupTimer = setTimeout(() => {
      try {
        onWarmup();
      } catch {
        // Warm-up must never affect app boot.
      }
    }, warmupDelay);
  }

  safetyTimer = setTimeout(() => performDismiss(false), maxWaitMs);

  return {
    get mode() {
      return activeMode;
    },
    get dismissed() {
      return dismissed;
    },
    /** Downgrade from cinematic to fast (e.g. if a sibling tab responds to probe). */
    downgradeToFast() {
      if (dismissed || activeMode === "fast") return;
      activeMode = "fast";
      if (element?.dataset) element.dataset.splashMode = "fast";
      if (typeof document !== "undefined" && document.documentElement?.dataset) {
        document.documentElement.dataset.splashMode = "fast";
      }
      if (readyDone) {
        performDismiss(false);
      }
    },
    /** Dismiss immediately (e.g. direct file open via launchQueue or share target). */
    dismissImmediate() {
      activeMode = "fast";
      performDismiss(true);
    },
    /**
     * Wait for the app's readiness promise plus the minimum cinematic window,
     * then smoothly reveal the UI.
     * @param {Promise<unknown>} readyPromise
     */
    async waitAndDismiss(readyPromise) {
      try {
        await readyPromise;
      } finally {
        readyDone = true;
      }
      if (dismissed) return;
      if (activeMode !== "cinematic") {
        performDismiss(false);
        return;
      }
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, minCinematicMs - elapsed);
      if (remaining <= 16) {
        performDismiss(false);
        return;
      }
      await new Promise((resolve) => {
        minTimer = setTimeout(() => {
          performDismiss(false);
          resolve();
        }, remaining);
      });
    },
    dispose() {
      clearTimeout(minTimer);
      clearTimeout(safetyTimer);
      clearTimeout(hideTimer);
      clearTimeout(warmupTimer);
      cleanupListeners();
    },
  };
}
