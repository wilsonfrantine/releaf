import assert from "node:assert/strict";
import test from "node:test";

import {
  createBootSplash,
  decideSplashMode,
  hasSiblingWindow,
  pruneWindowRegistry,
} from "../../web/js/boot-splash.js";
import {
  isIosSafariInstallable,
  isRunningStandalone,
} from "../../web/js/pwa-lifecycle.js";

function makeFakeElement() {
  const classes = new Set();
  const listeners = new Map();
  return {
    hidden: false,
    dataset: {},
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
    trigger(type) {
      listeners.get(type)?.();
    },
  };
}

test("pruneWindowRegistry keeps fresh timestamps and removes stale or invalid ones", () => {
  const now = 1_000_000;
  const reg = {
    fresh: now - 3000,
    boundary: now - 14000,
    stale: now - 14001,
    futureBad: now + 6000,
    nan: "invalid",
  };
  assert.deepEqual(pruneWindowRegistry(reg, now, 14000), {
    fresh: now - 3000,
    boundary: now - 14000,
  });
  assert.deepEqual(pruneWindowRegistry(null, now), {});
});

test("hasSiblingWindow distinguishes self tab, active sibling tab, and stale sibling tab", () => {
  const now = 1_000_000;
  assert.equal(hasSiblingWindow({ self: now - 100 }, "self", now), false);
  assert.equal(hasSiblingWindow({ self: now - 100, other: now - 2000 }, "self", now), true);
  assert.equal(hasSiblingWindow({ self: now - 100, old: now - 20000 }, "self", now), false);
});

test("decideSplashMode returns cinematic only for clean cold boot", () => {
  assert.equal(decideSplashMode({}), "cinematic");
  assert.equal(decideSplashMode({ search: "?utm=1" }), "cinematic");
  assert.equal(decideSplashMode({ prefersReducedMotion: true }), "fast");
  assert.equal(decideSplashMode({ hasSessionBooted: true }), "fast");
  assert.equal(decideSplashMode({ hasActiveSibling: true }), "fast");
  assert.equal(decideSplashMode({ search: "?openKey=doc1" }), "fast");
  assert.equal(decideSplashMode({ search: "?share-target=1" }), "fast");
});

test("createBootSplash honors minCinematicMs, triggers onWarmup, marks sessionStorage, and hides element", async () => {
  const ss = new Map();
  const prevSS = globalThis.sessionStorage;
  globalThis.sessionStorage = {
    getItem: (k) => (ss.has(k) ? ss.get(k) : null),
    setItem: (k, v) => ss.set(k, String(v)),
  };

  let warmupCalled = 0;
  const el = makeFakeElement();
  let ctrl = null;
  try {
    ctrl = createBootSplash({
      element: el,
      mode: "cinematic",
      minCinematicMs: 80,
      exitDurationMs: 25,
      maxWaitMs: 1000,
      onWarmup: () => {
        warmupCalled += 1;
      },
    });
    assert.equal(ctrl.mode, "cinematic");
    assert.equal(el.dataset.splashMode, "cinematic");

    const t0 = Date.now();
    await ctrl.waitAndDismiss(Promise.resolve());
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 55, `Expected splash to hold at least ~80ms, got ${elapsed}ms`);
    assert.equal(ctrl.dismissed, true);
    assert.equal(el.classList.contains("is-hidden"), true);
    assert.equal(ss.get("releaf-booted"), "1");

    await new Promise((r) => setTimeout(r, 45));
    assert.equal(el.hidden, true);
    await new Promise((r) => setTimeout(r, 170));
    assert.equal(warmupCalled, 1);
  } finally {
    ctrl?.dispose();
    if (prevSS === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = prevSS;
  }
});

test("createBootSplash supports dismissImmediate and downgradeToFast", async () => {
  const el1 = makeFakeElement();
  const c1 = createBootSplash({
    element: el1,
    mode: "cinematic",
    minCinematicMs: 2000,
    maxWaitMs: 3000,
  });
  c1.dismissImmediate();
  assert.equal(c1.mode, "fast");
  assert.equal(c1.dismissed, true);
  assert.equal(el1.classList.contains("is-fast-exit"), true);
  assert.equal(el1.classList.contains("is-hidden"), true);
  c1.dispose();

  const el2 = makeFakeElement();
  const c2 = createBootSplash({
    element: el2,
    mode: "cinematic",
    minCinematicMs: 2000,
    fastExitDurationMs: 20,
    maxWaitMs: 3000,
  });
  c2.downgradeToFast();
  assert.equal(c2.mode, "fast");
  assert.equal(el2.dataset.splashMode, "fast");
  const t0 = Date.now();
  await c2.waitAndDismiss(Promise.resolve());
  assert.ok(Date.now() - t0 < 200, "Downgraded splash should dismiss immediately after readyPromise");
  assert.equal(c2.dismissed, true);
  c2.dispose();
});

test("isRunningStandalone and isIosSafariInstallable detect standalone vs Safari iOS", () => {
  assert.equal(
    isRunningStandalone({
      matchMediaFn: (q) => ({ matches: q === "(display-mode: standalone)" }),
      nav: {},
    }),
    true
  );
  assert.equal(
    isRunningStandalone({
      matchMediaFn: () => ({ matches: false }),
      nav: { standalone: true },
    }),
    true
  );
  assert.equal(
    isRunningStandalone({
      matchMediaFn: () => ({ matches: false }),
      nav: { standalone: false },
    }),
    false
  );

  assert.equal(
    isIosSafariInstallable({
      standalone: false,
      nav: {
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      },
    }),
    true
  );
  assert.equal(
    isIosSafariInstallable({
      standalone: true,
      nav: {
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      },
    }),
    false
  );
  assert.equal(
    isIosSafariInstallable({
      standalone: false,
      nav: {
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) CriOS/120.0 Mobile/15E148 Safari/604.1",
      },
    }),
    false
  );
});
