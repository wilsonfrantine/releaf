/** Styled Linear-style hover & focus-visible tooltip manager replacing native browser title popups. */

import { $, clamp, el } from "./utils.js";

export function initTooltips() {
  const tip = $("appTooltip");
  if (!tip) return;

  let activeTarget = null;
  let showTimer = null;
  let lastHideTime = 0;
  let lastPointerType = "mouse";
  const isTouchDevice = () => window.matchMedia("(hover: none) and (pointer: coarse)").matches;

  function syncTitleToTip(node) {
    if (!node || node.nodeType !== 1) return "";
    const titleVal = node.getAttribute("title");
    if (titleVal) {
      node.dataset.tip = titleVal;
      node.removeAttribute("title");
    }
    return node.dataset.tip || "";
  }

  function findTipTarget(node) {
    let cur = node;
    while (cur && cur !== document.body && cur.nodeType === 1) {
      if (cur.hasAttribute("title") || cur.dataset?.tip) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function renderTipContent(raw) {
    tip.replaceChildren();
    const match = raw.match(/^(.*?)\s*\(([^()]{1,14})\)\s*$/);
    if (match && match[1].trim()) {
      tip.appendChild(el("span", "tip-label", match[1].trim()));
      tip.appendChild(el("kbd", "tip-kbd", match[2].trim()));
    } else {
      tip.appendChild(el("span", "tip-label", raw));
    }
  }

  function positionTip(target) {
    tip.style.left = "0px";
    tip.style.top = "0px";
    const rect = target.getBoundingClientRect();
    const tipW = tip.offsetWidth || 120;
    const tipH = tip.offsetHeight || 28;

    const left = clamp(rect.left + rect.width / 2 - tipW / 2, 8, window.innerWidth - tipW - 8);
    let top = rect.bottom + 8;
    if (top + tipH > window.innerHeight - 8) {
      top = Math.max(8, rect.top - tipH - 8);
    }
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  function show(target) {
    const text = syncTitleToTip(target);
    if (!text) return;
    renderTipContent(text);
    tip.hidden = false;
    tip.classList.remove("is-open");
    positionTip(target);
    requestAnimationFrame(() => tip.classList.add("is-open"));
  }

  function hide() {
    clearTimeout(showTimer);
    if (!tip.hidden) {
      lastHideTime = Date.now();
    }
    tip.hidden = true;
    tip.classList.remove("is-open");
    activeTarget = null;
  }

  function scheduleShow(target, immediate = false) {
    clearTimeout(showTimer);
    activeTarget = target;
    const text = syncTitleToTip(target);
    if (!text) return;
    const fast = immediate || Date.now() - lastHideTime < 300;
    if (fast) {
      show(target);
    } else {
      showTimer = setTimeout(() => {
        if (activeTarget === target) show(target);
      }, 220);
    }
  }

  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    const target = findTipTarget(e.target);
    if (!target) {
      hide();
      return;
    }
    if (target === activeTarget) return;
    scheduleShow(target);
  });

  document.addEventListener("pointerout", (e) => {
    if (e.pointerType !== "mouse" || !activeTarget) return;
    if (activeTarget.contains(e.relatedTarget)) return;
    hide();
  });

  document.addEventListener("focusin", (e) => {
    if (isTouchDevice() || lastPointerType === "touch") return;
    const target = findTipTarget(e.target);
    if (target && target.matches(":focus-visible")) {
      scheduleShow(target, true);
    }
  });

  document.addEventListener("focusout", () => hide());
  document.addEventListener(
    "pointerdown",
    (e) => {
      lastPointerType = e.pointerType || "mouse";
      hide();
    },
    { passive: true },
  );
  document.addEventListener("scroll", () => hide(), { capture: true, passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });
}
