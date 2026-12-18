(() => {
  try {
    const theme = localStorage.getItem("releaf-theme") ?? localStorage.getItem("folio-theme");
    const resolved = ["light", "dark", "sepia", "auto"].includes(theme) ? theme : "auto";
    document.documentElement.dataset.theme = resolved;
    const accent = localStorage.getItem("releaf-accent");
    document.documentElement.dataset.accent = accent === "indigo" ? "indigo" : "green";
    let isFastSplash = false;
    try {
      const booted = sessionStorage.getItem("releaf-booted") === "1";
      const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
      const hasDirectTarget = /[?&](openKey|share-target)(=|&|$)/.test(window.location.search || "");
      let hasSibling = false;
      const winRaw = localStorage.getItem("releaf-open-windows");
      if (winRaw) {
        const reg = JSON.parse(winRaw);
        const now = Date.now();
        if (reg && typeof reg === "object") {
          hasSibling = Object.values(reg).some((ts) => {
            const n = Number(ts);
            return Number.isFinite(n) && now - n <= 14000 && n <= now + 5000;
          });
        }
      }
      isFastSplash = booted || reducedMotion || hasDirectTarget || hasSibling;
    } catch {
      isFastSplash = true;
    }
    document.documentElement.dataset.splashMode = isFastSplash ? "fast" : "cinematic";
    const isDark =
      resolved === "dark" ||
      (resolved === "auto" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    const meta = document.getElementById("themeColorMeta");
    if (meta) {
      meta.setAttribute("content", resolved === "sepia" ? "#efe8d8" : isDark ? "#141517" : "#f6f6f4");
    }
    const inkRaw = localStorage.getItem("releaf-paper-ink");
    const ink =
      inkRaw !== null && Number.isFinite(Number(inkRaw))
        ? Math.min(100, Math.max(45, Math.round(Number(inkRaw))))
        : 78;
    document.documentElement.style.setProperty("--paper-ink-pct", `${ink}%`);
    document.documentElement.style.setProperty("--paper-ink-level", (ink / 100).toFixed(2));
  } catch {
    document.documentElement.dataset.theme = "auto";
    document.documentElement.dataset.splashMode = "fast";
  }

  // Activate non-render-blocking Google Fonts stylesheet once loaded (CSP-safe, no inline onload).
  const activateFonts = () => {
    const link = document.getElementById("googleFontsLink");
    if (!link) return;
    const applyAll = () => {
      if (link.media !== "all") link.media = "all";
    };
    if (link.sheet) {
      applyAll();
    } else {
      link.addEventListener("load", applyAll, { once: true });
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", activateFonts, { once: true });
  } else {
    activateFonts();
  }
})();
