/** DOM rendering, book context menu, and remove confirmation modal for LibraryController. */

import { getDeviceInfo, loadCloudPrefs } from "./cloud-sync.js";
import { filterAndSortLibraryItems, relativeTimeLabel } from "./library-query.js";
import { isInShelf, partitionShelfAndRecents, pickShelfSuggestionCandidate } from "./shelf-policy.js";
import { LIB_VIEW_MODES, S } from "./state.js";
import { docKey } from "./storage.js";
import { $, clamp, el, fmtSize, pickHomeGreeting, resolveDocumentProfile } from "./utils.js";

export function describeItemLocation(item) {
  const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
  const cloudProvider =
    item.cloudAppFile?.provider === "onedrive" || (!item.cloudAppFile && item.onedriveItemId)
      ? "OneDrive"
      : "Google Drive";
  const curDevice = getDeviceInfo();
  const isRemoteOnly =
    !hasCloud &&
    !item.hasFile &&
    !item.hasHandle &&
    Boolean(item.originDeviceId && item.originDeviceId !== curDevice.id);

  const parts = [];
  if (item.hasFile) {
    parts.push(
      item.pinned
        ? `Fixado offline neste dispositivo (${fmtSize(item.size)})`
        : `Em cache neste dispositivo (${fmtSize(item.size)})`,
    );
  } else if (item.hasHandle) {
    parts.push("Aberto direto da pasta neste dispositivo");
  }
  if (hasCloud) {
    parts.push(item.cloudAppFile ? `Na biblioteca da nuvem (${cloudProvider})` : `Na nuvem (${cloudProvider})`);
  }
  if (!parts.length) {
    parts.push(
      isRemoteOnly
        ? "Arquivo em outro dispositivo · apenas notas sincronizadas"
        : "Apenas notas e progresso salvos neste dispositivo",
    );
  }
  return parts.join(" · ");
}

export function openBookContextMenu(ctrl, item, { anchorEl = null, clientX = null, clientY = null } = {}) {
  const menu = $("bookContextMenu");
  if (!menu || !item) return;

  ctrl._contextMenuItem = item;
  const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
  const activeProvider = loadCloudPrefs().activeProvider;
  const canCloudUpload =
    (activeProvider === "onedrive" || activeProvider === "gdrive") &&
    !hasCloud &&
    (item.hasFile || item.hasHandle);
  const canPinOffline = !(item.hasFile && item.pinned) && (item.hasFile || item.hasHandle || hasCloud);

  if ($("bookCtxTitle")) $("bookCtxTitle").textContent = item.title || item.name || "";
  if ($("bookCtxStatus")) $("bookCtxStatus").textContent = describeItemLocation(item);
  if ($("bookCtxOpenLabel")) {
    $("bookCtxOpenLabel").textContent = !item.hasFile && !item.hasHandle && hasCloud ? "Baixar e abrir" : "Abrir";
  }
  if ($("bookCtxToggleShelfBtn")) {
    const showRecents = Boolean(S.libraryPrefs.showRecents);
    const inShelf = isInShelf(item);
    $("bookCtxToggleShelfBtn").hidden = !showRecents;
    if ($("bookCtxToggleShelfLabel")) {
      $("bookCtxToggleShelfLabel").textContent = inShelf ? "Tirar da estante" : "Guardar na estante";
    }
  }
  if ($("bookCtxDeleteLabel")) {
    $("bookCtxDeleteLabel").textContent = S.libraryPrefs.showRecents
      ? "Apagar dos registros"
      : "Tirar da estante";
  }
  const profile = resolveDocumentProfile(item);
  document.querySelectorAll("[data-book-ctx-cat]").forEach((btn) => {
    const active = btn.dataset.bookCtxCat === profile;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const pinBtn = $("bookCtxPinBtn");
  if (pinBtn) {
    pinBtn.hidden = !canPinOffline;
    if ($("bookCtxPinLabel")) {
      $("bookCtxPinLabel").textContent = item.hasFile
        ? "Manter sempre offline"
        : hasCloud
          ? `Baixar e fixar offline (${fmtSize(item.size)})`
          : `Salvar cópia offline (${fmtSize(item.size)})`;
    }
  }
  const upBtn = $("bookCtxUploadCloudBtn");
  if (upBtn) {
    upBtn.hidden = !canCloudUpload;
    if ($("bookCtxUploadCloudLabel")) {
      $("bookCtxUploadCloudLabel").textContent = `Enviar para a nuvem (${fmtSize(item.size)})`;
    }
  }
  const rmCloudBtn = $("bookCtxRemoveCloudBtn");
  if (rmCloudBtn) rmCloudBtn.hidden = !item.cloudAppFile;
  const freeBtn = $("bookCtxFreeSpaceBtn");
  if (freeBtn) {
    freeBtn.hidden = !item.hasFile;
    if ($("bookCtxFreeSpaceLabel")) {
      $("bookCtxFreeSpaceLabel").textContent = `Liberar espaço (${fmtSize(item.size)})`;
    }
  }
  const isPdf = (item.kind || "pdf") === "pdf";
  const hasAnnots = Number(item.annotCount || 0) > 0;
  const hasDocNote = Boolean(String(item.docNote || "").trim());
  const expMdBtn = $("bookCtxExportMdBtn");
  if (expMdBtn) expMdBtn.hidden = !(hasAnnots || hasDocNote);
  const expPdfBtn = $("bookCtxExportPdfBtn");
  if (expPdfBtn) expPdfBtn.hidden = !(isPdf && hasAnnots);
  const pdfTools = $("bookCtxPdfTools");
  if (pdfTools) {
    pdfTools.hidden = !isPdf;
    pdfTools.open = false;
  }

  menu.hidden = false;
  menu.scrollTop = 0;
  const mw = menu.offsetWidth || 248;
  const mh = menu.offsetHeight || 220;
  const vw = globalThis.window?.innerWidth || 1024;
  const vh = globalThis.window?.innerHeight || 768;

  let x = 12;
  let y = 12;
  if (typeof clientX === "number" && typeof clientY === "number") {
    x = clientX;
    y = clientY;
  } else if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
    const rect = anchorEl.getBoundingClientRect();
    x = rect.right - mw;
    y = rect.bottom + 6;
    if (y + mh > vh - 12) {
      y = rect.top - mh - 6;
    }
  }
  x = clamp(x, 10, Math.max(10, vw - mw - 10));
  y = clamp(y, 10, Math.max(10, vh - mh - 10));
  menu.style.left = `${Math.round(x)}px`;
  menu.style.top = `${Math.round(y)}px`;
}

export function closeBookContextMenu(ctrl) {
  ctrl._contextMenuItem = null;
  const menu = $("bookContextMenu");
  if (menu) menu.hidden = true;
}

export function openRemoveBookModal(ctrl, item, { freeOnly = false, deleteOnly = false } = {}) {
  const modal = $("recentRemoveModal");
  if (!modal || !item) return;
  closeBookContextMenu(ctrl);
  ctrl._pendingRemoveItem = item;
  ctrl._confirmMode = freeOnly ? "free" : deleteOnly ? "delete" : "both";

  const titleEl = $("recentRemoveTitle");
  const docEl = $("recentRemoveDocName");
  const hintEl = $("recentRemoveHint");
  const freeBtn = $("recentFreeSpaceBtn");
  const delBtn = $("recentDeleteBtn");
  const cancelBtn = $("recentRemoveCancelBtn");

  if (docEl) docEl.textContent = item.title || item.name || "";
  if (cancelBtn) cancelBtn.textContent = "Cancelar";

  if (freeOnly) {
    if (titleEl) titleEl.textContent = "Liberar espaço neste dispositivo?";
    if (hintEl) {
      hintEl.textContent =
        "O arquivo sairá do armazenamento do navegador e será necessário selecioná-lo novamente para ler. Suas notas, favoritos e progresso continuam salvos.";
    }
    if (freeBtn) {
      freeBtn.textContent = `Liberar espaço (${fmtSize(item.size)})`;
      freeBtn.hidden = !item.hasFile;
    }
    if (delBtn) delBtn.hidden = true;
  } else if (deleteOnly) {
    if (titleEl) titleEl.textContent = "Tirar livro da estante?";
    if (hintEl) {
      hintEl.textContent =
        "O livro sairá da estante neste dispositivo e na nuvem sincronizada. Suas anotações salvas continuam preservadas.";
    }
    if (freeBtn) freeBtn.hidden = true;
    if (delBtn) {
      delBtn.textContent = "Tirar da estante";
      delBtn.hidden = false;
    }
  } else {
    if (titleEl) titleEl.textContent = "Liberar ou remover";
    if (hintEl) {
      hintEl.textContent = item.hasFile
        ? "Você pode liberar espaço mantendo suas notas, ou tirar o livro da estante."
        : "Deseja tirar este livro da estante?";
    }
    if (freeBtn) {
      freeBtn.textContent = `Liberar espaço (${fmtSize(item.size)})`;
      freeBtn.hidden = !item.hasFile;
    }
    if (delBtn) {
      delBtn.textContent = "Tirar da estante";
      delBtn.hidden = false;
    }
  }

  modal.hidden = false;
  requestAnimationFrame(() => $("recentRemoveCancelBtn")?.focus());
}

export function closeRemoveBookModal(ctrl) {
  ctrl._pendingRemoveItem = null;
  ctrl._confirmMode = null;
  const modal = $("recentRemoveModal");
  if (modal) modal.hidden = true;
}


function buildAvailabilityIcon(avail) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  if (avail === "pinned") {
    svg.innerHTML =
      `<circle cx="10" cy="10" r="7.6" fill="currentColor" stroke="none"/>` +
      `<path d="M6.8 10.2 9 12.4 13.4 7.8" fill="none" stroke="var(--bg-surface)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    return svg;
  }
  if (avail === "available") {
    svg.innerHTML =
      `<circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
      `<path d="M6.9 10.2 9 12.3 13.2 7.9" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`;
    return svg;
  }
  if (avail === "cloud") {
    svg.innerHTML =
      `<path d="M5.6 15.2h8.9a3.1 3.1 0 0 0 .5-6.16A4.5 4.5 0 0 0 6 7.6 3.3 3.3 0 0 0 5.6 15.2Z" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>` +
      `<path d="M10 9.4v3.8M8.3 11.7 10 13.4l1.7-1.7" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>`;
    return svg;
  }
  svg.innerHTML =
    `<path d="M5.5 3.6h6.4l3.1 3.1v9.7a1.2 1.2 0 0 1-1.2 1.2H5.5a1.2 1.2 0 0 1-1.2-1.2V4.8a1.2 1.2 0 0 1 1.2-1.2Z" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>` +
    `<path d="M7.4 10.2h5.2M7.4 13h3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`;
  return svg;
}

function buildMoreDotsIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML =
    `<circle cx="10" cy="4.6" r="1.5" fill="currentColor" stroke="none"/>` +
    `<circle cx="10" cy="10" r="1.5" fill="currentColor" stroke="none"/>` +
    `<circle cx="10" cy="15.4" r="1.5" fill="currentColor" stroke="none"/>`;
  return svg;
}

function buildBrandGlyphSvg(className = "brand-glyph cover-ph-brand") {
  const svgNs = "http://www.w3.org/2000/svg";
  const brandSvg = document.createElementNS(svgNs, "svg");
  brandSvg.setAttribute("class", className);
  brandSvg.setAttribute("viewBox", "24 82 143 143");
  brandSvg.setAttribute("aria-hidden", "true");
  const pFront = document.createElementNS(svgNs, "path");
  pFront.setAttribute("class", "logo-plane-front");
  pFront.setAttribute("d", "M 162.15151,87.384024 43.798318,205.73722 l 48.311349,-0.007 c 40.553123,0 69.927573,-29.94601 69.927643,-70.47572 z");
  const pBack = document.createElementNS(svgNs, "path");
  pBack.setAttribute("class", "logo-plane-back");
  pBack.setAttribute("d", "M 43.798728,205.73722 162.15192,87.384024 l -48.31135,0.0067 c -40.553122,1.5e-5 -69.927569,29.946036 -69.927549,70.475826 z");
  const pVein = document.createElementNS(svgNs, "path");
  pVein.setAttribute("class", "logo-vein-nib");
  pVein.setAttribute("d", "m 145.38787,104.14766 -88.70468,80.77574 -12.8842,17.83999 -11.398151,6.44236 -3.468692,11.39764 c 0,0 7.974849,-2.35545 11.397635,-3.46869 l 6.442627,-11.39789 17.839724,-12.88447 z");
  brandSvg.append(pFront, pBack, pVein);
  return brandSvg;
}

function buildCoverNode(item) {
  const kind = item.kind || "pdf";
  const wrap = el("div", "lib-cover");
  wrap.dataset.kind = kind;
  if (item.coverDataUrl) {
    const img = document.createElement("img");
    img.src = item.coverDataUrl;
    img.alt = "";
    img.loading = "lazy";
    wrap.appendChild(img);
  } else {
    wrap.classList.add("has-placeholder");
    const iconFmt = ["pdf", "epub", "md", "txt"].includes(kind) ? kind : "txt";
    const ph = el("div", "cover-placeholder");
    ph.dataset.kind = iconFmt;
    const brandSvg = buildBrandGlyphSvg();

    const fmtTag = el("span", "cover-ph-tag", item.formatLabel || iconFmt.toUpperCase());
    fmtTag.dataset.kind = iconFmt;
    const lines = el("div", "cover-ph-lines");
    lines.setAttribute("aria-hidden", "true");
    lines.append(el("span"), el("span"), el("span"), el("span"));
    ph.append(lines, brandSvg, fmtTag);
    wrap.appendChild(ph);
  }
  const badge = el("span", "lib-fmt-badge", item.formatLabel || "PDF");
  badge.dataset.kind = kind;
  wrap.appendChild(badge);
  return wrap;
}

function buildEmptyShelfCards(ctrl) {
  // 1) Guia rápido (book cover styled identically to a shelf book)
  const guideCard = el("article", "lib-card lib-card-guide");
  const guideBtn = el("button", "lib-card-main");
  guideBtn.type = "button";
  guideBtn.id = "homeWelcomeGuideBtn";
  guideBtn.setAttribute("aria-label", "Abrir guia rápido: primeiros passos no Releaf");
  guideBtn.addEventListener("click", () => {
    ctrl.onOpenGuide?.("primeiros-passos");
  });

  const guideCover = el("div", "lib-cover has-placeholder lib-cover-guide");
  const guidePh = el("div", "cover-placeholder");
  const lines = el("div", "cover-ph-lines");
  lines.setAttribute("aria-hidden", "true");
  lines.append(el("span"), el("span"), el("span"), el("span"));
  const guideTag = el("span", "cover-ph-tag lib-guide-tag", "GUIA");
  guidePh.append(lines, buildBrandGlyphSvg("brand-glyph cover-ph-brand"), guideTag);
  guideCover.appendChild(guidePh);

  const guideBody = el("div", "lib-card-body");
  guideBody.append(
    el("h3", "lib-card-title", "Guia rápido"),
    el("p", "lib-card-author", "Primeiros passos no Releaf"),
  );
  guideBtn.append(guideCover, guideBody);
  guideCard.appendChild(guideBtn);

  // 2) Adicionar documento (book-sized + slot)
  const addCard = el("article", "lib-card lib-card-add");
  const addBtn = el("button", "lib-card-main");
  addBtn.type = "button";
  addBtn.id = "drop";
  addBtn.setAttribute("aria-label", "Adicionar livro ou documento (EPUB, PDF, MD ou TXT)");
  addBtn.addEventListener("click", () => {
    ctrl.onAddDocument?.();
  });

  const addCover = el("div", "lib-cover lib-cover-add");
  const plusWrap = el("span", "lib-add-plus");
  plusWrap.setAttribute("aria-hidden", "true");
  plusWrap.innerHTML =
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">` +
    `<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
  const dropHint = el("span", "lib-add-hint", "Solte aqui");
  dropHint.setAttribute("aria-hidden", "true");
  addCover.append(plusWrap, dropHint);

  const addBody = el("div", "lib-card-body");
  addBody.append(
    el("h3", "lib-card-title", "Adicionar documento"),
    el("p", "lib-card-author", "EPUB, PDF, MD ou TXT"),
  );
  addBtn.append(addCover, addBody);
  addCard.appendChild(addBtn);

  return [addCard, guideCard];
}


function renderHomeGreeting(ctrl, { hasItems = false } = {}) {
  const titleEl = $("homeGreeting");
  const subEl = $("homeGreetingSub");
  if (titleEl) {
    if (hasItems) {
      if (!ctrl._sessionGreetingShelf) {
        ctrl._sessionGreetingShelf = pickHomeGreeting({ hasItems: true });
      }
      titleEl.textContent = ctrl._sessionGreetingShelf;
    } else {
      if (!ctrl._sessionGreetingEmpty) {
        ctrl._sessionGreetingEmpty = pickHomeGreeting({ hasItems: false });
      }
      titleEl.textContent = ctrl._sessionGreetingEmpty;
    }
  }
  if (subEl) {
    subEl.textContent = hasItems
      ? "Seus arquivos e leituras, prontos neste aparelho."
      : "Traga um livro, artigo ou documento para ler com calma, sem distrações.";
    subEl.hidden = false;
  }
}

function renderShelfSuggestion(ctrl, items) {
  const banner = $("homeShelfSuggestBanner");
  const titleEl = $("homeShelfSuggestTitle");
  if (!banner) return;
  if (!items?.length) {
    ctrl._suggestedKey = null;
    banner.hidden = true;
    return;
  }
  const candidate = pickShelfSuggestionCandidate(items, {
    preferredKey: ctrl._lastOpenedKey || null,
  });
  if (!candidate) {
    ctrl._suggestedKey = null;
    banner.hidden = true;
    return;
  }
  ctrl._suggestedKey = candidate.item.key;
  if (titleEl) {
    titleEl.textContent = `“${candidate.item.title || candidate.item.name || ""}”`;
  }
  banner.hidden = false;
}

function buildLibraryCard(ctrl, item, viewMode, currentKey, { isOngoing = false, showSaveAction = false } = {}) {
    const isCurrent = Boolean(currentKey && currentKey === item.key);
    const isReadingDone = resolveDocumentProfile(item) === "reading" && (item.progressPct || 0) >= 100;
    const showOngoing = Boolean(isOngoing && !isReadingDone);
    const card = el(
      "article",
      `lib-card${isCurrent ? " is-current-doc" : ""}${showOngoing ? " is-ongoing-reading" : ""}${item.hasFile ? " is-offline" : ""}`,
    );
    const openBtn = el("button", "lib-card-main");
    openBtn.type = "button";
    const docTitle = item.title || item.name;

    let holdTimer = null;
    let holdTriggered = false;
    let downX = 0;
    let downY = 0;
    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    openBtn.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch") return;
      holdTriggered = false;
      downX = e.clientX;
      downY = e.clientY;
      clearHold();
      holdTimer = setTimeout(() => {
        holdTimer = null;
        holdTriggered = true;
        openBookContextMenu(ctrl, item, { clientX: downX, clientY: downY });
      }, 480);
    });
    openBtn.addEventListener("pointermove", (e) => {
      if (!holdTimer) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 10) clearHold();
    });
    openBtn.addEventListener("pointerup", clearHold);
    openBtn.addEventListener("pointercancel", clearHold);

    openBtn.addEventListener("click", (e) => {
      if (holdTriggered) {
        e.preventDefault();
        holdTriggered = false;
        return;
      }
      ctrl.openLibraryEntry(item.key);
    });

    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      clearHold();
      openBookContextMenu(ctrl, item, { clientX: e.clientX, clientY: e.clientY });
    });

    const cover = buildCoverNode(item);
    if (isReadingDone && viewMode !== "list") {
      cover.appendChild(el("span", "lib-done-badge", "Lido ✓"));
    } else if (showOngoing && viewMode !== "list") {
      cover.appendChild(el("span", "lib-reading-badge", "▸ Lendo"));
    }

    const body = el("div", "lib-card-body");
    if (viewMode === "list") {
      const primary = el("div", "lib-list-primary");
      primary.appendChild(el("h3", "lib-card-title", docTitle));
      const subText = item.author || (item.name && item.name !== docTitle ? item.name : "");
      if (subText) {
        primary.appendChild(el("p", "lib-card-author", subText));
      }

      const details = el("div", "lib-list-details");
      const fmtPill = el("span", "lib-list-fmt", item.formatLabel || "PDF");
      fmtPill.dataset.kind = item.kind || "pdf";
      details.appendChild(fmtPill);
      if (isReadingDone) {
        details.appendChild(el("span", "lib-list-done-badge", "Lido ✓"));
      } else if (showOngoing) {
        details.appendChild(el("span", "lib-list-reading-badge", "Lendo"));
      }

      const progWrap = el("div", "lib-list-progress");
      const prog = el("div", "recent-progress");
      const fill = el("span");
      const pct = clamp(item.progressPct || 0, 0, 100);
      fill.style.width = `${pct}%`;
      prog.appendChild(fill);
      const progText = item.progressLabel || `${Math.round(pct)}%`;
      progWrap.append(prog, el("span", "lib-list-prog-label", progText));
      details.appendChild(progWrap);

      details.appendChild(el("span", "lib-list-size", fmtSize(item.size)));

      const notesText =
        item.annotCount > 0
          ? `${item.annotCount} ${item.annotCount === 1 ? "nota" : "notas"}`
          : String(item.docNote || "").trim()
            ? "fichamento"
            : "";
      const notesEl = el("span", `lib-list-notes${notesText ? "" : " is-empty"}`, notesText);
      if (!notesText) notesEl.setAttribute("aria-hidden", "true");
      details.appendChild(notesEl);

      body.append(primary, details);
    } else {
      body.appendChild(el("h3", "lib-card-title", docTitle));
      if (item.author) {
        body.appendChild(el("p", "lib-card-author", item.author));
      }

      const stats = [];
      if (item.progressLabel) stats.push(item.progressLabel);
      stats.push(fmtSize(item.size));
      if (item.annotCount > 0) stats.push(`${item.annotCount} notas`);
      else if (String(item.docNote || "").trim()) stats.push("fichamento");
      body.appendChild(el("div", "lib-card-meta", stats.join(" · ")));

      const prog = el("div", "recent-progress");
      const fill = el("span");
      fill.style.width = `${clamp(item.progressPct || 0, 0, 100)}%`;
      prog.appendChild(fill);
      body.appendChild(prog);
    }

    const hasCloud = Boolean(item.cloudAppFile || item.onedriveItemId || item.driveFileId);
    const avail =
      item.hasFile && item.pinned
        ? "pinned"
        : item.hasFile || item.hasHandle
          ? "available"
          : hasCloud
            ? "cloud"
            : "notes";
    const badgeClass =
      avail === "pinned"
        ? "lib-status-badge is-pinned"
        : avail === "available"
          ? "lib-status-badge is-available"
          : avail === "cloud"
            ? "lib-status-badge is-cloud-ref"
            : "lib-status-badge is-notes-only";
    const statusSummary = describeItemLocation(item);

    openBtn.append(cover, body);
    openBtn.dataset.tip = `${docTitle} · ${fmtSize(item.size)} · ${statusSummary}`;

    const foot = el("div", "lib-card-foot");
    const leftFoot = el("div", "lib-card-meta-left");
    const statusEl = el("button", badgeClass);
    statusEl.type = "button";
    statusEl.dataset.tip = statusSummary;
    statusEl.setAttribute("aria-label", `${docTitle}: ${statusSummary}`);
    statusEl.appendChild(buildAvailabilityIcon(avail));
    statusEl.addEventListener("click", (e) => {
      e.stopPropagation();
      openBookContextMenu(ctrl, item, { anchorEl: statusEl });
    });
    leftFoot.append(statusEl, el("span", "lib-time", relativeTimeLabel(item.lastOpenedAt)));

    const rightFoot = el("div", "lib-card-foot-right");
    if (showSaveAction && !isInShelf(item)) {
      const saveBtn = el("button", "lib-card-save-btn", "Guardar");
      saveBtn.type = "button";
      saveBtn.setAttribute("aria-label", `Guardar ${docTitle} na estante`);
      saveBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await ctrl.setInShelf(item.key, true);
      });
      rightFoot.appendChild(saveBtn);
    }

    const moreBtn = el("button", "lib-card-more-btn");
    moreBtn.type = "button";
    moreBtn.dataset.tip = "Opções do livro";
    moreBtn.setAttribute("aria-label", `Opções de ${docTitle}`);
    moreBtn.appendChild(buildMoreDotsIcon());
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openBookContextMenu(ctrl, item, { anchorEl: moreBtn });
    });

    rightFoot.appendChild(moreBtn);
    foot.append(leftFoot, rightFoot);
    card.append(openBtn, foot);
    return card;
}

export function renderShelfView(ctrl) {
  const shelfSec = $("homeShelfSection");
  const shelfToolbar = $("shelfToolbar");
  const filterPanel = $("libFilterPanel");
  const homeCard = document.querySelector(".home-card");
  const grid = $("libGrid");
  const empty = $("libEmptyState");
  const clearFiltersBtn = $("libClearFiltersBtn");
  const openRecentsEmptyBtn = $("libOpenRecentsEmptyBtn");
  const recentsSearchSec = $("libRecentsSearchSection");
  const recentsSearchGrid = $("libRecentsSearchGrid");
  const clearBtn = $("libClearAllBtn");
  const clearRecentBtn = $("libClearRecentBtn");

  const showRecents = Boolean(S.libraryPrefs.showRecents);
  const activeTab = ctrl._getActiveTab();
  const hasItems = S.libraryItems.length > 0;
  const hasRecentCache = S.libraryItems.some((it) => it.hasFile && !it.pinned);
  if (shelfSec) shelfSec.hidden = false;
  if (shelfToolbar) shelfToolbar.hidden = !hasItems;
  if (!hasItems && filterPanel) filterPanel.hidden = true;
  homeCard?.classList.toggle("has-books", hasItems);
  if (clearBtn) clearBtn.disabled = !hasItems;
  if (clearRecentBtn) clearRecentBtn.disabled = !hasRecentCache;
  if (!grid) return;

  const viewMode = hasItems && LIB_VIEW_MODES.includes(ctrl.viewMode) ? ctrl.viewMode : "covers";
  grid.dataset.view = viewMode;
  grid.classList.toggle("is-empty-shelf", !hasItems);
  grid.replaceChildren();
  if (recentsSearchGrid) {
    recentsSearchGrid.dataset.view = viewMode;
    recentsSearchGrid.replaceChildren();
  }
  if (recentsSearchSec) recentsSearchSec.hidden = true;

  ctrl._syncTabsUI(S.libraryItems);

  if (!hasItems) {
    if (empty) empty.hidden = true;
    renderShelfSuggestion(ctrl, []);
    renderHomeGreeting(ctrl, { hasItems: false });
    ctrl._updateToolbarCount(0);
    grid.append(...buildEmptyShelfCards(ctrl));
    return;
  }

  const isFiltering = Boolean(
    ctrl.query ||
      ctrl.filter !== "all" ||
      ctrl.category !== "all" ||
      ctrl.onlyOffline ||
      ctrl.onlyWithNotes ||
      ctrl.onlyEditable,
  );
  const { shelfItems, recentsOnly } = partitionShelfAndRecents(S.libraryItems, { showRecents });
  const filterOpts = {
    format: ctrl.filter,
    category: ctrl.category,
    onlyOffline: ctrl.onlyOffline,
    onlyWithNotes: ctrl.onlyWithNotes,
    onlyEditable: ctrl.onlyEditable,
    query: ctrl.query,
    sortBy: ctrl.sortBy,
  };

  const isRecentsTab = activeTab === "recents";
  const primaryItems = isRecentsTab
    ? filterAndSortLibraryItems(S.libraryItems, filterOpts)
    : filterAndSortLibraryItems(shelfItems, filterOpts);
  const filteredRecents =
    !isRecentsTab && showRecents && ctrl.query
      ? filterAndSortLibraryItems(recentsOnly, { ...filterOpts, sortBy: "recent" })
      : [];

  const ongoingItem = !isFiltering
    ? [...S.libraryItems]
        .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))
        .find((it) => resolveDocumentProfile(it) === "reading" && (it.progressPct || 0) < 100)
    : null;
  const ongoingKey = ongoingItem?.key || null;

  renderHomeGreeting(ctrl, { hasItems: true });
  renderShelfSuggestion(ctrl, showRecents && !isFiltering ? S.libraryItems : []);
  ctrl._updateToolbarCount(isRecentsTab ? primaryItems.length : isFiltering ? primaryItems.length : shelfItems.length);

  if (empty) {
    const noPrimaryMatches = primaryItems.length === 0;
    const shelfReallyEmpty = !isRecentsTab && showRecents && shelfItems.length === 0 && !isFiltering;
    empty.hidden = !noPrimaryMatches || filteredRecents.length > 0;
    const msgEl = $("libEmptyMsg");
    if (msgEl) {
      msgEl.textContent = shelfReallyEmpty
        ? "Seus arquivos abertos recentemente estão em Recentes. Toque em “Guardar” para montar sua estante."
        : "Não encontramos nada com esses filtros.";
    }
    if (clearFiltersBtn) clearFiltersBtn.hidden = shelfReallyEmpty;
    if (openRecentsEmptyBtn) openRecentsEmptyBtn.hidden = !shelfReallyEmpty;
  }

  const currentKey = docKey(S.doc);
  for (const item of primaryItems) {
    grid.appendChild(
      buildLibraryCard(ctrl, item, viewMode, currentKey, {
        isOngoing: item.key === ongoingKey,
        showSaveAction: isRecentsTab,
      }),
    );
  }

  if (recentsSearchSec && recentsSearchGrid && filteredRecents.length > 0) {
    for (const item of filteredRecents) {
      recentsSearchGrid.appendChild(
        buildLibraryCard(ctrl, item, viewMode, currentKey, {
          isOngoing: item.key === ongoingKey,
          showSaveAction: true,
        }),
      );
    }
    recentsSearchSec.hidden = false;
  }
}
