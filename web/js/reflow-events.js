/** DOM, keyboard, wheel, touch, scroll, and resize event bindings for ReflowReaderController. */

import { findActiveMarkdownAnchor, isManualIndexDoc } from "./reflow-markdown.js";
import { tryOpenFootnote } from "./reflow-annotations.js";
import { mapRotatedAxis, mapRotatedSwipe, resolvePagedTapAction } from "./reflow-metrics.js";
import { trackVaultBlobUrl } from "./markdown-vault.js";
import { S, getActiveReflowPrefs, isMobileViewport } from "./state.js";
import { $, clamp, debounce } from "./utils.js";

export function bindReflowEvents(ctrl) {
  ctrl.content?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const folderTrigger = e.target.closest?.('[data-md-needs-folder="1"]');
    if (folderTrigger) {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent("releaf:request-notes-folder"));
    }
  });

  ctrl.content?.addEventListener("click", async (e) => {
    const folderTrigger = e.target.closest('[data-md-needs-folder="1"]');
    if (folderTrigger) {
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent("releaf:request-notes-folder"));
      return;
    }

    const embedOpenBtn = e.target.closest(".md-embed-open-btn[data-md-open-note]");
    if (embedOpenBtn) {
      e.preventDefault();
      e.stopPropagation();
      const target = embedOpenBtn.getAttribute("data-md-open-note") || "";
      const heading = embedOpenBtn.getAttribute("data-md-open-heading") || "";
      if (target) {
        window.dispatchEvent(new CustomEvent("releaf:open-wikilink", { detail: { target, heading } }));
      }
      return;
    }

    const mermaidToggleBtn = e.target.closest("[data-md-mermaid-toggle]");
    if (mermaidToggleBtn) {
      e.preventDefault();
      e.stopPropagation();
      const block = mermaidToggleBtn.closest(".md-code-block[data-md-mermaid]");
      if (block) {
        const showSrc = !block.classList.contains("is-mermaid-source");
        block.classList.toggle("is-mermaid-source", showSrc);
        mermaidToggleBtn.textContent = showSrc ? "Diagrama" : "Código";
        if (ctrl.isPaged()) ctrl.measurePagedColumns({ keepIndex: true });
        ctrl.updateMetricsUI();
      }
      return;
    }

    const mermaidZoomBtn = e.target.closest("[data-md-mermaid-zoom]");
    if (mermaidZoomBtn) {
      e.preventDefault();
      e.stopPropagation();
      const svg = mermaidZoomBtn.closest(".md-code-block[data-md-mermaid]")?.querySelector(".md-mermaid-canvas svg");
      if (!svg) return;
      try {
        const clone = svg.cloneNode(true);
        if (!clone.getAttribute("xmlns")) {
          clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        }
        const serialized = new XMLSerializer().serializeToString(clone);
        const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
        const url = trackVaultBlobUrl(URL.createObjectURL(blob));
        window.dispatchEvent(
          new CustomEvent("releaf:open-lightbox", {
            detail: { src: url, alt: "Diagrama", caption: "" },
          }),
        );
      } catch {
        // ignore serialization errors
      }
      return;
    }

    const foldBtn = e.target.closest(".md-fold-btn");
    if (foldBtn) {
      e.preventDefault();
      e.stopPropagation();
      const heading = foldBtn.closest("h1, h2, h3, h4, h5, h6");
      if (heading) {
        const isAccordion = isManualIndexDoc() && /^H2$/i.test(heading.tagName);
        ctrl.toggleHeadingFold(heading, { accordion: isAccordion });
      }
      return;
    }

    if (isManualIndexDoc() && S.markdownPrefs?.foldHeadings !== false) {
      const idxHeading = e.target.closest(".reflow-content > h2");
      if (idxHeading && !e.target.closest("a")) {
        e.preventDefault();
        ctrl.toggleHeadingFold(idxHeading, { accordion: true });
        return;
      }
    }

    const tagBtn = e.target.closest(".md-tag[data-md-tag]");
    if (tagBtn) {
      e.preventDefault();
      e.stopPropagation();
      const tag = tagBtn.getAttribute("data-md-tag") || "";
      if (tag) {
        window.dispatchEvent(new CustomEvent("releaf:md-tag-click", { detail: { tag } }));
      }
      return;
    }

    const wikiLink = e.target.closest("a.md-wikilink.is-external[data-md-wikilink]");
    if (wikiLink) {
      e.preventDefault();
      e.stopPropagation();
      const target = wikiLink.getAttribute("data-md-wikilink") || "";
      const heading = wikiLink.getAttribute("data-md-wikilink-heading") || "";
      if (target) {
        window.dispatchEvent(new CustomEvent("releaf:open-wikilink", { detail: { target, heading } }));
      }
      return;
    }

    const extEmbed = e.target.closest(".md-embed-external[data-md-embed-target]");
    if (extEmbed) {
      const target = extEmbed.getAttribute("data-md-embed-target") || "";
      if (target && !/\.(?:png|jpe?g|gif|webp|avif|svg|pdf)$/i.test(target)) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("releaf:open-wikilink", { detail: { target, heading: "" } }));
        return;
      }
    }

    const link = e.target.closest("a[data-rf-chapter], a[data-rf-anchor]");
    if (link) {
      e.preventDefault();
      const chAttr = link.getAttribute("data-rf-chapter");
      const anchorId = link.getAttribute("data-rf-anchor") || "";
      const GUIDE_DOC_NAMES = new Set([
        "Manual-do-Releaf.md",
        "Guia-Rapido-Releaf.md",
        "Estante-e-Organizacao.md",
        "Leitura-e-Aparencia.md",
        "Anotacoes-e-Estudo.md",
        "Markdown-e-Notas.md",
        "Guia-Pasta-de-Notas.md",
        "Exemplo-Nota-Conectada.md",
        "Ferramentas-PDF.md",
        "Guia-Nuvem-e-Drive.md",
        "Arquivos-Backup-e-Privacidade.md",
        "Atalhos-e-Duvidas.md",
      ]);
      if (anchorId.startsWith("releaf-action-") && (S.doc?.isBuiltInGuide || GUIDE_DOC_NAMES.has(S.doc?.name || ""))) {
        window.dispatchEvent(
          new CustomEvent("releaf:guide-action", {
            detail: { action: anchorId.slice("releaf-action-".length) },
          }),
        );
        return;
      }
      const targetCh = chAttr != null && chAttr !== "" ? Number(chAttr) : S.chapterIndex;
      if (Number.isFinite(targetCh)) {
        if (anchorId && (await tryOpenFootnote(ctrl, link, targetCh, anchorId))) {
          return;
        }
        ctrl.closeFootnotePopover();
  ctrl.closePageNotesPopover();
        ctrl.goToChapter(targetCh, anchorId, { recordJump: true });
      }
      return;
    }

    const copyBtn = e.target.closest("[data-md-copy-code]");
    if (copyBtn) {
      e.preventDefault();
      const codeEl = copyBtn.closest(".md-code-block")?.querySelector("pre code");
      const text = codeEl?.textContent || "";
      if (!text) return;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        copyBtn.textContent = "Copiado!";
        copyBtn.classList.add("is-copied");
        clearTimeout(copyBtn._copyTimer);
        copyBtn._copyTimer = setTimeout(() => {
          copyBtn.textContent = "Copiar";
          copyBtn.classList.remove("is-copied");
        }, 1600);
      } catch {
        // ignore clipboard errors
      }
      return;
    }

    const img = e.target.closest("img");
    if (img && img.src && !window.getSelection()?.toString().trim()) {
      e.preventDefault();
      e.stopPropagation();
      const fig = img.closest("figure");
      const caption = fig?.querySelector("figcaption")?.textContent?.replace(/\s+/g, " ").trim() || "";
      window.dispatchEvent(
        new CustomEvent("releaf:open-lightbox", {
          detail: { src: img.currentSrc || img.src, alt: img.alt || "", caption },
        }),
      );
      return;
    }

    const mark = e.target.closest("mark.rf-highlight");
    if (mark?.dataset.annotId && !window.getSelection()?.toString().trim()) {
      window.dispatchEvent(
        new CustomEvent("releaf:open-annot", { detail: { id: mark.dataset.annotId, rect: mark.getBoundingClientRect() } }),
      );
    }
  });

  ctrl.footnoteCloseBtn?.addEventListener("click", () => ctrl.closeFootnotePopover());
  ctrl.pageNotesBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    ctrl.togglePageNotesPopover();
  });
  ctrl.pageNotesCloseBtn?.addEventListener("click", () => ctrl.closePageNotesPopover());
  document.addEventListener("pointerdown", (e) => {
    if (
      ctrl.pageNotesPopover &&
      !ctrl.pageNotesPopover.hidden &&
      !ctrl.pageNotesPopover.contains(e.target) &&
      !e.target.closest("#reflowPageNotesBtn")
    ) {
      ctrl.closePageNotesPopover();
    }
  });
  ctrl.metricsBar?.addEventListener("click", () => {
    if (!isMobileViewport()) return;
    ctrl._metricsCompactMode = ctrl._metricsCompactMode === "book" ? "chapter" : "book";
    ctrl.updateMetricsUI();
  });
  ctrl.footnoteJumpBtn?.addEventListener("click", () => {
    const tgt = ctrl._pendingFootnoteTarget;
    ctrl.closeFootnotePopover();
  ctrl.closePageNotesPopover();
    if (tgt) ctrl.goToChapter(tgt.chapterIndex, tgt.anchorId, { recordJump: true });
  });
  document.addEventListener("pointerdown", (e) => {
    if (
      ctrl.footnotePopover &&
      !ctrl.footnotePopover.hidden &&
      !ctrl.footnotePopover.contains(e.target) &&
      !e.target.closest("a[data-rf-anchor]")
    ) {
      ctrl.closeFootnotePopover();
  ctrl.closePageNotesPopover();
    }
  });

  ctrl.prevBtn?.addEventListener("click", () => ctrl.prev());
  ctrl.nextBtn?.addEventListener("click", () => ctrl.next());
  ctrl.edgePrevBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    ctrl.prev();
  });
  ctrl.edgeNextBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    ctrl.next();
  });

  ctrl.content?.addEventListener(
    "load",
    (e) => {
      if (e.target?.tagName === "IMG" && S.doc?.isReflow) {
        if (ctrl.isPaged()) {
          const anchor = !ctrl._userScrolled && ctrl._pendingTextOffset != null
            ? { textOffset: ctrl._pendingTextOffset, scrollRatio: ctrl._pendingScrollRatio || 0 }
            : ctrl.captureReadingAnchor();
          ctrl.measurePagedColumns({ keepIndex: false });
          ctrl.restoreReadingAnchor(anchor);
          ctrl._syncEdgeButtons();
        } else {
          ctrl.renderMarginComments();
        }
        ctrl.updateMetricsUI();
      }
    },
    true,
  );

  // Mouse wheel / trackpad turns exactly 1 page per gesture in Paged mode
  ctrl.viewport?.addEventListener(
    "wheel",
    (e) => {
      ctrl._userScrolled = true;
      ctrl._pendingScrollRatio = null;
      ctrl._pendingTextOffset = null;
      if (!S.doc?.isReflow || !ctrl.isPaged() || e.ctrlKey || e.metaKey) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 1) return;
      e.preventDefault();
      const step = ctrl._wheelGate.push(delta, performance.now());
      if (step > 0) ctrl.next();
      else if (step < 0) ctrl.prev();
    },
    { passive: false },
  );

  // Desktop Ctrl/Cmd + Wheel adjusts ebook font size instead of browser page zoom
  window.addEventListener(
    "wheel",
    (e) => {
      const ws = $("viewWorkspace");
      if (
        !(e.ctrlKey || e.metaKey) ||
        !ws ||
        ws.hidden ||
        S.mode !== "read" ||
        !S.doc?.isReflow
      ) {
        return;
      }
      e.preventDefault();
      if (Math.abs(e.deltaY) >= 40) {
        ctrl._wheelZoomAccum = 0;
        ctrl.onFontSizeDelta?.(e.deltaY < 0 ? 1 : -1);
        return;
      }
      ctrl._wheelZoomAccum += e.deltaY;
      if (Math.abs(ctrl._wheelZoomAccum) >= 24) {
        const dir = ctrl._wheelZoomAccum < 0 ? 1 : -1;
        ctrl._wheelZoomAccum = 0;
        ctrl.onFontSizeDelta?.(dir);
      }
    },
    { passive: false },
  );

  // Mobile 2-finger pinch adjusts ebook font size smoothly (preview via CSS var, commit on touchend)
  ctrl.reflowView?.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 2 && S.mode === "read" && S.doc?.isReflow) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const activePrefs = getActiveReflowPrefs();
        ctrl._pinchZoom = {
          startDist: Math.max(10, startDist),
          startSize: activePrefs.fontSize,
          targetSize: activePrefs.fontSize,
          anchor: ctrl.captureReadingAnchor(),
        };
      }
    },
    { passive: false },
  );
  ctrl.reflowView?.addEventListener(
    "touchmove",
    (e) => {
      if (!ctrl._pinchZoom || e.touches.length !== 2) return;
      e.preventDefault();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const ratio = dist / ctrl._pinchZoom.startDist;
      const targetSize = clamp(Math.round(ctrl._pinchZoom.startSize * ratio), 14, 28);
      if (targetSize !== ctrl._pinchZoom.targetSize) {
        ctrl._pinchZoom.targetSize = targetSize;
        if (!ctrl._pinchRaf) {
          ctrl._pinchRaf = requestAnimationFrame(() => {
            ctrl._pinchRaf = 0;
            if (ctrl._pinchZoom && ctrl.reflowView) {
              ctrl.reflowView.style.setProperty("--rf-font-size", `${ctrl._pinchZoom.targetSize}px`);
            }
          });
        }
      }
    },
    { passive: false },
  );
  const endPinchZoom = (e) => {
    if (!ctrl._pinchZoom) return;
    if (e.touches && e.touches.length >= 2) return;
    if (ctrl._pinchRaf) {
      cancelAnimationFrame(ctrl._pinchRaf);
      ctrl._pinchRaf = 0;
    }
    const { targetSize, anchor } = ctrl._pinchZoom;
    ctrl._pinchZoom = null;
    const curFontSize = getActiveReflowPrefs().fontSize;
    if (targetSize !== curFontSize) {
      if (ctrl.onFontSizeCommit) {
        ctrl.onFontSizeCommit(targetSize, anchor);
      } else {
        ctrl.onFontSizeDelta?.(targetSize - curFontSize);
      }
    } else if (ctrl.reflowView) {
      ctrl.reflowView.style.setProperty("--rf-font-size", `${curFontSize}px`);
    }
  };
  ctrl.reflowView?.addEventListener("touchend", endPinchZoom, { passive: true });
  ctrl.reflowView?.addEventListener("touchcancel", endPinchZoom, { passive: true });
  for (const evt of ["gesturestart", "gesturechange", "gestureend"]) {
    ctrl.reflowView?.addEventListener(
      evt,
      (e) => {
        if (S.mode === "read" && S.doc?.isReflow) {
          e.preventDefault();
        }
      },
      { passive: false },
    );
  }

  // Track active text selection on pointerdown so clearing selection doesn't flip pages
  ctrl.viewport?.addEventListener(
    "pointerdown",
    () => {
      ctrl._hadSelectionOnDown = Boolean(window.getSelection()?.toString().trim());
    },
    { passive: true },
  );

  // Horizontal touch swipe turns pages in Paged mode (avoiding active selection gestures)
  ctrl.viewport?.addEventListener(
    "touchstart",
    (e) => {
      ctrl._userScrolled = true;
      ctrl._pendingScrollRatio = null;
      ctrl._pendingTextOffset = null;
      if (!S.doc?.isReflow || !ctrl.isPaged() || e.touches.length !== 1) {
        ctrl._touchStart = null;
        return;
      }
      if (window.getSelection()?.toString().trim()) {
        ctrl._touchStart = null;
        return;
      }
      const t = e.touches[0];
      ctrl._touchStart = { x: t.clientX, y: t.clientY, time: performance.now() };
    },
    { passive: true },
  );

  ctrl.viewport?.addEventListener(
    "touchend",
    (e) => {
      const st = ctrl._touchStart;
      ctrl._touchStart = null;
      if (!st || !S.doc?.isReflow || !ctrl.isPaged()) return;
      if (ctrl._hadSelectionOnDown || window.getSelection()?.toString().trim()) return;
      const t = e.changedTouches?.[0];
      if (!t) return;
      const { dx, dy } = mapRotatedSwipe(t.clientX - st.x, t.clientY - st.y, S.ebookRotation || 0);
      const elapsed = performance.now() - st.time;
      if (elapsed < 650 && Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) ctrl.next();
        else ctrl.prev();
      }
    },
    { passive: true },
  );

  ctrl.viewport?.addEventListener(
    "scroll",
    () => {
      if (!S.doc?.isReflow) return;
      if (ctrl.isPaged()) {
        const stride = Math.max(1, ctrl.viewport.clientWidth);
        if (ctrl._animatingPagedTarget !== null) {
          const targetLeft = ctrl._animatingPagedTarget * stride;
          const arrived = Math.abs(ctrl.viewport.scrollLeft - targetLeft) <= 3;
          const expired = performance.now() > ctrl._animatingUntil;
          if (!arrived && !expired) {
            return;
          }
          ctrl._animatingPagedTarget = null;
          ctrl._animatingUntil = 0;
        }
        ctrl.pagedIndex = Math.max(0, Math.round(ctrl.viewport.scrollLeft / stride));
        ctrl._syncEdgeButtons();
        ctrl._syncRunningHeader();
      } else {
        ctrl._maybePreloadNextChapter();
        if (S.doc?.kind === "md" && ctrl.onActiveHeadingChange && !ctrl._headingSpyRaf) {
          ctrl._headingSpyRaf = requestAnimationFrame(() => {
            ctrl._headingSpyRaf = 0;
            const nextId = findActiveMarkdownAnchor(ctrl);
            if (nextId !== ctrl._activeHeadingId) {
              ctrl._activeHeadingId = nextId;
              ctrl.onActiveHeadingChange?.(nextId);
            }
          });
        }
      }
      ctrl.updateMetricsUI();
      ctrl.onChapterChange?.(S.chapterIndex);
      clearTimeout(ctrl._scrollTimer);
      ctrl._scrollTimer = setTimeout(() => {
        ctrl.onProgressSave?.(ctrl.getProgressState());
      }, 250);
    },
    { passive: true },
  );

  ctrl.viewport?.addEventListener("click", (e) => {
    if (!S.doc?.isReflow) return;
    if (!ctrl.isPaged()) return;
    if (ctrl._hadSelectionOnDown) {
      ctrl._hadSelectionOnDown = false;
      return;
    }
    if (window.getSelection()?.toString().trim()) return;
    if (e.target.closest("a, button, img, mark.rf-highlight, .reflow-margin-card, .footnote-popover, input, select, .rf-scroll-wrap")) return;

    const rect = ctrl.viewport.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    const axisPos = mapRotatedAxis(relX, relY, S.ebookRotation || 0);
    const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
    const action = resolvePagedTapAction(axisPos, getActiveReflowPrefs().tapMode || "standard", isCoarse);
    if (action === "prev") ctrl.prev();
    else if (action === "next") ctrl.next();
  });

  // Reading ruler (optional focus band following pointer/touch)
  ctrl.reflowView?.addEventListener(
    "pointermove",
    (e) => {
      if (!getActiveReflowPrefs().readingRuler || !ctrl.readingRuler || ctrl.readingRuler.hidden) return;
      const rect = ctrl.reflowView.getBoundingClientRect();
      const y = clamp(e.clientY - rect.top, 20, Math.max(20, rect.height - 20));
      ctrl.readingRuler.style.setProperty("--ruler-y", `${Math.round(y)}px`);
    },
    { passive: true },
  );

  window.addEventListener(
    "resize",
    debounce(() => {
      if (!S.doc?.isReflow) return;
      const anchor = ctrl.captureReadingAnchor();
      ctrl.closeFootnotePopover();
  ctrl.closePageNotesPopover();
      ctrl._syncSpreadClass();
      if (ctrl.isPaged()) {
        ctrl.measurePagedColumns({ keepIndex: false });
        ctrl.restoreReadingAnchor(anchor);
        ctrl._syncEdgeButtons();
      }
      ctrl.updateMetricsUI();
      ctrl.renderMarginComments();
    }, 160),
  );
}

