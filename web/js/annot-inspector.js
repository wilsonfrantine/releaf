/** Right-inspector annotation list, filters, counters, and document note panel. */

import { cloneAnnot, createIconSvg, formatCommentTime, getCommentEntries, normAnnotText } from "./annot-geometry.js";
import { SHAPE_NAMES } from "./exporters.js";
import { S, getSlotColorLabel, resolveAnnotStyle } from "./state.js";
import { docKey, idbRecordTombstone, idbSaveDocNote } from "./storage.js";
import { $, debounce, el, toast } from "./utils.js";

export function syncAnnotFilterLabel(ctrl) {
  const toggleBtn = $("annotFilterToggleBtn");
  const labelEl = $("annotFilterBtnLabel");
  if (!toggleBtn || !labelEl) return;
  const hasType = Boolean(S.annotFilter && S.annotFilter !== "all");
  const hasColor = Boolean(S.annotColorFilter && S.annotColorFilter !== "all");
  const activeChip = hasType ? document.querySelector(`[data-annot-filter="${S.annotFilter}"]`) : null;
  const colorLabel = hasColor ? getSlotColorLabel(S.annotColorFilter) || "Cor" : "";
  if (hasType && hasColor) {
    labelEl.textContent = `${activeChip?.textContent || "Filtro"} · ${colorLabel}`;
  } else if (hasType) {
    labelEl.textContent = activeChip?.textContent || "Filtro";
  } else if (hasColor) {
    labelEl.textContent = `Filtro · ${colorLabel}`;
  } else {
    labelEl.textContent = "Filtros";
  }
  toggleBtn.classList.toggle("has-active-filter", hasType || hasColor);
}

export function syncDocNoteUI(ctrl, statusText = "") {
  const input = $("docNoteInput");
  const indicator = $("docNoteIndicator");
  const status = $("docNoteStatus");
  const hasNote = Boolean(String(S.docNote || "").trim());
  if (input && document.activeElement !== input && input.value !== (S.docNote || "")) {
    input.value = S.docNote || "";
  }
  if (indicator) indicator.hidden = !hasNote;
  if (status && statusText !== null) {
    status.textContent = statusText;
  }
}

export async function saveDocNoteNow(ctrl, rawText) {
  if (!S.doc) return;
  const next = String(rawText ?? "");
  if (next === (S.docNote || "") && S.docNoteUpdatedAt > 0) return;
  S.docNote = next;
  syncDocNoteUI(ctrl, "Salvando…");
  syncCounters(ctrl);
  const saved = await idbSaveDocNote(S.doc, next);
  S.docNote = saved.text;
  S.docNoteUpdatedAt = saved.updatedAt;
  syncDocNoteUI(ctrl, saved.text.trim() ? "Salvo" : "");
  syncCounters(ctrl);
  ctrl.onDocNoteSaved?.(S.doc, saved.text, saved.updatedAt);
}

export function setAnnotFilterPanelOpen(ctrl, open) {
  const panel = $("annotFilterPanel");
  const btn = $("annotFilterToggleBtn");
  const next = Boolean(open);
  if (next) setAnnotActionsMenuOpen(ctrl, false);
  if (panel) panel.hidden = !next;
  if (btn) {
    btn.classList.toggle("is-active", next);
    btn.setAttribute("aria-expanded", String(next));
  }
}

export function setAnnotActionsMenuOpen(ctrl, open) {
  const menu = $("annotActionsMenu");
  const btn = $("annotActionsToggleBtn");
  const next = Boolean(open);
  if (next) setAnnotFilterPanelOpen(ctrl, false);
  if (menu) menu.hidden = !next;
  if (btn) {
    btn.classList.toggle("is-active", next);
    btn.setAttribute("aria-expanded", String(next));
  }
}

export function bindInspector(ctrl) {
  $("annotFilterToggleBtn")?.addEventListener("click", () => {
    setAnnotFilterPanelOpen(ctrl, $("annotFilterPanel")?.hidden);
  });
  $("annotActionsToggleBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setAnnotActionsMenuOpen(ctrl, $("annotActionsMenu")?.hidden);
  });
  document.addEventListener("pointerdown", (e) => {
    const menu = $("annotActionsMenu");
    if (!menu || menu.hidden) return;
    if (e.target.closest("#annotActionsWrap")) return;
    setAnnotActionsMenuOpen(ctrl, false);
  });

  document.querySelectorAll("[data-annot-filter]").forEach((btn) => {
    btn.onclick = () => {
      S.annotFilter = btn.dataset.annotFilter;
      document.querySelectorAll("[data-annot-filter]").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.annotFilter === S.annotFilter);
      });
      syncAnnotFilterLabel(ctrl);
      renderInspectorList(ctrl);
    };
  });
  document.querySelectorAll("[data-annot-color-filter]").forEach((btn) => {
    btn.onclick = () => {
      const picked = btn.dataset.annotColorFilter || "all";
      S.annotColorFilter =
        picked !== "all" && S.annotColorFilter === picked ? "all" : picked;
      document.querySelectorAll("[data-annot-color-filter]").forEach((b) => {
        const active = (b.dataset.annotColorFilter || "all") === S.annotColorFilter;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      syncAnnotFilterLabel(ctrl);
      renderInspectorList(ctrl);
    };
  });
  $("annotSearchInput")?.addEventListener("input", (e) => {
    S.annotQuery = e.target.value || "";
    renderInspectorList(ctrl);
  });

  const docNoteInput = $("docNoteInput");
  if (docNoteInput) {
    const debouncedNoteSave = debounce(() => {
      saveDocNoteNow(ctrl, docNoteInput.value);
    }, 450);
    docNoteInput.addEventListener("input", () => {
      S.docNote = docNoteInput.value;
      syncDocNoteUI(ctrl, "Editando…");
      syncCounters(ctrl);
      debouncedNoteSave();
    });
    docNoteInput.addEventListener("blur", () => {
      saveDocNoteNow(ctrl, docNoteInput.value);
    });
  }
  syncAnnotFilterLabel(ctrl);

  $("exportAnnotatedPdfBtn").onclick = () => {
    setAnnotActionsMenuOpen(ctrl, false);
    ctrl.exportAnnotatedPdf();
  };
  $("exportMarkdownBtn").onclick = () => {
    setAnnotActionsMenuOpen(ctrl, false);
    ctrl.exportMarkdown();
  };
  if ($("exportAnkiBtn")) {
    $("exportAnkiBtn").onclick = () => {
      setAnnotActionsMenuOpen(ctrl, false);
      ctrl.exportAnkiCsv();
    };
  }
  const clearBtn = $("clearAllAnnotsBtn");
  if (clearBtn) {
    const setClearLabel = (text) => {
      const span = clearBtn.querySelector("span");
      if (span) span.textContent = text;
      else clearBtn.textContent = text;
    };
    clearBtn.onclick = () => {
      if (!S.annotations.length) return;
      if (!clearBtn.classList.contains("is-armed")) {
        clearBtn.classList.add("is-armed");
        setClearLabel("Confirmar?");
        clearTimeout(ctrl._clearArmTimer);
        ctrl._clearArmTimer = setTimeout(() => {
          clearBtn.classList.remove("is-armed");
          setClearLabel("Limpar tudo");
        }, 4000);
        return;
      }
      clearTimeout(ctrl._clearArmTimer);
      clearBtn.classList.remove("is-armed");
      setClearLabel("Limpar tudo");
      setAnnotActionsMenuOpen(ctrl, false);
      const snapshot = S.annotations.map(cloneAnnot);
      const key = docKey(S.doc);
      if (key) {
        const now = Date.now();
        for (const a of snapshot) {
          if (!a._isDraft && a.id) idbRecordTombstone("annot", [key, a.id], now);
        }
      }
      ctrl.pushUndo({ type: "clear", items: snapshot });
      S.annotations = [];
      ctrl.closeNotePopover({ autoSaveDraft: false });
      ctrl.persist();
      ctrl.renderAllMounted();
      toast("Anotações deste documento removidas.", 5000, {
        actionLabel: "Desfazer",
        onAction: () => ctrl.undoLast(),
      });
    };
  }
}


export function syncCounters(ctrl) {
  const count = S.annotations.filter((a) => !a._isDraft).length;
  if ($("annotCountBadge")) $("annotCountBadge").textContent = String(count);
  for (const id of ["readAnnotCount", "pillMoreAnnotCount"]) {
    const elCount = $(id);
    if (!elCount) continue;
    elCount.textContent = String(count);
    elCount.hidden = count === 0;
  }
  if ($("annotDockCount")) $("annotDockCount").textContent = String(count);
  if ($("annotUndoBtn")) $("annotUndoBtn").disabled = ctrl.undoStack.length === 0;
  const hasDocNote = Boolean(String(S.docNote || "").trim());
  const hasExportable = Boolean(S.doc) && (count > 0 || hasDocNote);
  if ($("annotActionsToggleBtn")) {
    $("annotActionsToggleBtn").disabled = !hasExportable;
    if (!hasExportable) setAnnotActionsMenuOpen(ctrl, false);
  }
  if ($("exportAnnotatedPdfBtn")) $("exportAnnotatedPdfBtn").disabled = !S.doc || S.doc.isReflow || count === 0;
  if ($("exportMarkdownBtn")) $("exportMarkdownBtn").disabled = !hasExportable;
  if ($("exportAnkiBtn")) $("exportAnkiBtn").disabled = !S.doc || count === 0;
  if ($("clearAllAnnotsBtn")) $("clearAllAnnotsBtn").disabled = count === 0;
  ctrl.syncCommentBalloonsUI();
}

export function renderInspectorList(ctrl) {
  const list = $("annotList");
  if (!list) return;
  list.replaceChildren();

  const persistedAnnots = S.annotations.filter((a) => !a._isDraft);
  const queryNorm = normAnnotText(S.annotQuery).trim();
  const searchWrap = $("annotSearchWrap");
  if (searchWrap) {
    searchWrap.hidden = persistedAnnots.length === 0 && !queryNorm;
  }

  const filtered = persistedAnnots
    .filter((item) => {
      if (S.annotFilter === "page" && item.page !== S.readPage) return false;
      if (S.annotFilter !== "all" && S.annotFilter !== "page" && item.type !== S.annotFilter) {
        return false;
      }
      if (S.annotColorFilter && S.annotColorFilter !== "all" && item.color !== S.annotColorFilter) {
        return false;
      }
      if (queryNorm) {
        const commentText = getCommentEntries(item).map((c) => c.text).join(" ");
        const pageHint =
          S.doc?.isReflow || typeof item.chapterIndex === "number"
            ? `cap ${item.page} ${item.chapterTitle || ""}`
            : `pag ${item.page}`;
        const hay = normAnnotText(
          `${item.quote || ""} ${commentText} ${item.text || ""} ${pageHint}`
        );
        if (!hay.includes(queryNorm)) return false;
      }
      return true;
    })
    .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);

  if (!filtered.length) {
    if (persistedAnnots.length) {
      const li = el("li", "empty-row");
      const wrap = el("div", "outline-empty-wrap");
      wrap.appendChild(el("span", "", "Não encontramos anotações com esses filtros."));
      const clearBtn = el("button", "btn btn-ghost sm", "Limpar filtros");
      clearBtn.type = "button";
      clearBtn.addEventListener("click", () => {
        S.annotFilter = "all";
        S.annotColorFilter = "all";
        S.annotQuery = "";
        const searchEl = $("annotSearchInput");
        if (searchEl) searchEl.value = "";
        document.querySelectorAll("[data-annot-filter]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.annotFilter === "all");
        });
        document.querySelectorAll("[data-annot-color-filter]").forEach((b) => {
          const active = (b.dataset.annotColorFilter || "all") === "all";
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        syncAnnotFilterLabel(ctrl);
        renderInspectorList(ctrl);
      });
      wrap.appendChild(clearBtn);
      li.appendChild(wrap);
      list.appendChild(li);
    } else {
      list.appendChild(
        el(
          "li",
          "empty-row",
          "Suas ideias ficam aqui. Selecione qualquer trecho durante a leitura para destacar, comentar ou guardar uma dúvida."
        )
      );
    }
    return;
  }

  const typeLabels = {
    highlight: "Destaque",
    note: "Comentário",
    ink: "Caneta",
    shape: "Forma",
    glyph: "Texto",
  };

  for (const item of filtered) {
    const style = resolveAnnotStyle(item);
    const li = el("li", "annot-card");
    li.style.setProperty("--annot-color", style.stroke);

    const head = el("div", "annot-card-head");
    const meta = el("div", "annot-card-meta");
    const dot = el("span", "annot-color-dot");
    dot.style.background = style.hex;
    const kindLabel =
      item.type === "shape"
        ? SHAPE_NAMES[item.shape] || "Forma"
        : item.type === "glyph"
        ? `Texto "${item.text}"`
        : typeLabels[item.type] || item.type;
    const pageLabel =
      S.doc?.isReflow || typeof item.chapterIndex === "number"
        ? `Cap. ${(item.chapterIndex ?? item.page - 1) + 1}`
        : `Pág. ${item.page}`;
    meta.append(dot, el("span", "annot-card-page", pageLabel), el("span", "annot-card-kind", kindLabel));
    if (item.staleAnchor) {
      meta.appendChild(el("span", "annot-stale-badge", "Trecho alterado na edição"));
    }

    const actions = el("div", "annot-card-actions");
    const editBtn = el("button", "icon-mini-btn");
    editBtn.type = "button";
    editBtn.title = "Editar";
    editBtn.setAttribute("aria-label", "Editar anotação");
    editBtn.appendChild(
      createIconSvg(
        `<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>`
      )
    );
    editBtn.onclick = (e) => {
      e.stopPropagation();
      ctrl.onJumpToAnnotation?.(item, { smooth: false });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => ctrl.openNotePopover(item.id));
      });
    };

    const delBtn = el("button", "icon-mini-btn");
    delBtn.type = "button";
    delBtn.title = "Remover anotação";
    delBtn.setAttribute("aria-label", "Remover anotação");
    delBtn.appendChild(
      createIconSvg(`<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>`)
    );
    delBtn.onclick = (e) => {
      e.stopPropagation();
      ctrl.deleteAnnotation(item.id);
    };

    actions.append(editBtn, delBtn);
    head.append(meta, actions);
    li.appendChild(head);

    if (item.quote) {
      li.appendChild(el("blockquote", "annot-card-quote", item.quote));
    }
    const entries = getCommentEntries(item);
    if (entries.length) {
      for (const c of entries) {
        li.appendChild(el("p", "annot-card-comment", c.text));
      }
      const latest = entries[entries.length - 1];
      const stamp = formatCommentTime(latest.updatedAt || latest.createdAt);
      if (stamp) {
        li.appendChild(el("span", "annot-card-time", stamp));
      }
    } else if (!item.quote && item.type === "note") {
      li.appendChild(el("p", "annot-card-comment muted", "(Sem texto — clique para comentar)"));
    }

    li.onclick = () => {
      if (item.staleAnchor) {
        ctrl.openNotePopover(item.id);
        return;
      }
      ctrl.onJumpToAnnotation?.(item);
    };
    list.appendChild(li);
  }
}

