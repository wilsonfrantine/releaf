/** Secondary modals, popovers, image lightbox, new-note dialog, PDF text extraction, and Notes Folder UI. */

import { formatExtractedPdfText, parsePageRangeSpec } from "./exporters.js";
import {
  clearNotesFolder,
  getNotesFolderStatus,
  pickNotesFolder,
  reauthorizeNotesFolder,
} from "./markdown-vault.js";
import { formatReadingDuration } from "./reflow-reader.js";
import { S, getActiveReflowPrefs } from "./state.js";
import { docKey } from "./storage.js";
import { $, clamp, downloadText, el, fileStem, hideAppLoader, showAppLoader, toast } from "./utils.js";

export function createAppModals(deps) {
  function closeNativePdfNotePopover() {
    const pop = $("pdfNativeNotePopover");
    if (pop) pop.hidden = true;
  }

  function showNativePdfNotePopover({ pageNo, author, text, anchorEl } = {}) {
    const pop = $("pdfNativeNotePopover");
    if (!pop || !text) return;
    if ($("pdfNativeNoteAuthor")) {
      $("pdfNativeNoteAuthor").textContent = author ? `${author} · Pág. ${pageNo}` : `Nota do PDF · Pág. ${pageNo}`;
    }
    if ($("pdfNativeNoteBody")) $("pdfNativeNoteBody").textContent = text;
    pop.hidden = false;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const pw = pop.offsetWidth || 280;
    const ph = pop.offsetHeight || 140;
    let left = Math.round((vw - pw) / 2);
    let top = Math.round((vh - ph) / 2);
    if (anchorEl?.getBoundingClientRect) {
      const r = anchorEl.getBoundingClientRect();
      left = clamp(Math.round(r.left), 12, Math.max(12, vw - pw - 12));
      top = clamp(Math.round(r.bottom + 8), 12, Math.max(12, vh - ph - 12));
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }


  function requestPdfPassword({ fileName = "", incorrect = false } = {}) {
    const modal = $("pdfPasswordModal");
    const form = $("pdfPasswordForm");
    const input = $("pdfPasswordInput");
    const errEl = $("pdfPasswordError");
    const toggleBtn = $("pdfPasswordToggleBtn");
    const cancelBtn = $("pdfPasswordCancelBtn");
    if (!modal || !form || !input) return Promise.resolve(null);

    hideAppLoader();
    if ($("pdfPasswordFileName")) $("pdfPasswordFileName").textContent = fileName || "Documento PDF";
    input.value = "";
    input.type = "password";
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-pressed", "false");
      toggleBtn.setAttribute("aria-label", "Mostrar senha");
      toggleBtn.title = "Mostrar senha";
    }
    if (errEl) {
      errEl.hidden = !incorrect;
      errEl.textContent = incorrect ? "Senha incorreta. Tente novamente." : "";
    }
    modal.hidden = false;

    return new Promise((resolve) => {
      const finish = (password) => {
        modal.hidden = true;
        input.value = "";
        input.type = "password";
        form.removeEventListener("submit", onSubmit);
        cancelBtn?.removeEventListener("click", onCancel);
        toggleBtn?.removeEventListener("click", onToggle);
        modal.removeEventListener("click", onBackdrop);
        document.removeEventListener("keydown", onKey, true);
        if (password != null) {
          showAppLoader("Desbloqueando PDF…", 0);
        }
        resolve(password);
      };
      const onSubmit = (e) => {
        e.preventDefault();
        const val = input.value;
        if (!val) {
          if (errEl) {
            errEl.textContent = "Digite a senha para continuar.";
            errEl.hidden = false;
          }
          input.focus();
          return;
        }
        finish(val);
      };
      const onCancel = () => finish(null);
      const onToggle = () => {
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        const label = showing ? "Mostrar senha" : "Ocultar senha";
        toggleBtn?.setAttribute("aria-pressed", String(!showing));
        toggleBtn?.setAttribute("aria-label", label);
        if (toggleBtn) toggleBtn.title = label;
        input.focus();
      };
      const onBackdrop = (e) => {
        if (e.target === modal) finish(null);
      };
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }
      };
      form.addEventListener("submit", onSubmit);
      cancelBtn?.addEventListener("click", onCancel);
      toggleBtn?.addEventListener("click", onToggle);
      modal.addEventListener("click", onBackdrop);
      document.addEventListener("keydown", onKey, true);
      requestAnimationFrame(() => input.focus());
    });
  }


  function closeExportHubModal() {
    const modal = $("exportHubModal");
    if (modal) modal.hidden = true;
  }

  function openExportHubModal() {
    const modal = $("exportHubModal");
    if (!modal || !S.doc) return;
    const isReflow = Boolean(S.doc.isReflow);
    const annotCount = S.annotations.filter((a) => !a._isDraft).length;
    const hasDocNote = Boolean(String(S.docNote || "").trim());
    const hasAnyNotes = annotCount > 0 || hasDocNote;

    const expPdf = $("pillExportPdfBtn");
    if (expPdf) {
      expPdf.hidden = isReflow;
      expPdf.disabled = annotCount === 0;
    }
    const expText = $("pillExtractTextBtn");
    if (expText) {
      expText.hidden = isReflow;
    }
    const expMd = $("pillExportMdBtn");
    if (expMd) {
      expMd.disabled = !hasAnyNotes;
    }
    const expAnki = $("pillExportAnkiBtn");
    if (expAnki) {
      expAnki.disabled = annotCount === 0;
    }

    if ($("exportHubMdHint")) {
      $("exportHubMdHint").textContent = hasAnyNotes
        ? `${annotCount > 0 ? `${annotCount} ${annotCount === 1 ? "anotação pronta" : "anotações prontas"}` : "Fichamento pronto"} para Obsidian, Notion ou Logseq.`
        : "Nenhuma anotação neste documento ainda.";
    }
    if ($("exportHubAnkiHint")) {
      $("exportHubAnkiHint").textContent = annotCount > 0
        ? "Transforma trechos destacados + comentários em flashcards."
        : "Destaque e comente um trecho para gerar flashcards.";
    }
    if ($("exportHubPdfHint")) {
      $("exportHubPdfHint").textContent = annotCount > 0
        ? "Salva uma cópia do PDF mantendo destaques, traços e notas."
        : "Adicione pelo menos uma marcação no PDF para exportar.";
    }

    modal.hidden = false;
    requestAnimationFrame(() => $("exportHubCloseBtn")?.focus());
  }


  function closeBookInfoModal() {
    const m = $("bookInfoModal");
    if (m) m.hidden = true;
  }

  function openBookInfoModal() {
    const modal = $("bookInfoModal");
    if (!modal || !S.doc?.isReflow) return;
    deps.setPillPopover(null);
    const coverEl = $("bookInfoCover");
    if (coverEl) {
      coverEl.replaceChildren();
      const coverUrl = deps.library.getEntryCover(S.doc) || S.doc.coverUrl;
      if (coverUrl) {
        const img = document.createElement("img");
        img.src = coverUrl;
        img.alt = "";
        coverEl.appendChild(img);
      } else {
        coverEl.appendChild(el("span", "book-info-fmt", S.doc.formatLabel || "EPUB"));
      }
    }
    if ($("bookInfoTitle")) $("bookInfoTitle").textContent = S.doc.title || S.doc.name || "Livro";
    if ($("bookInfoAuthor")) {
      $("bookInfoAuthor").textContent = S.doc.author || "Autor não informado";
      $("bookInfoAuthor").hidden = !S.doc.author;
    }
    const facts = $("bookInfoFacts");
    if (facts) {
      facts.replaceChildren();
      const addFact = (label, value) => {
        if (!value) return;
        facts.append(el("dt", "", label), el("dd", "", value));
      };
      const words = Number(S.doc.totalWords) || 0;
      const estMins = words > 0 ? Math.max(1, Math.round(words / 220)) : 0;
      const fmtLang = (code) => {
        if (!code) return "";
        try {
          const dn = new Intl.DisplayNames(["pt-BR"], { type: "language" });
          return dn.of(code) || code;
        } catch {
          return code;
        }
      };
      addFact("Formato", S.doc.formatLabel || "EPUB");
      if (S.doc.kind === "md") {
        addFact("Seções", String(S.doc.outline?.length || 0));
      } else {
        addFact("Capítulos", String(S.doc.pageCount || S.doc.chapters?.length || 1));
      }
      if (words > 0) addFact("Palavras", words.toLocaleString("pt-BR"));
      if (estMins > 0) addFact("Tempo estimado", formatReadingDuration(estMins).replace(/^~/, ""));
      addFact("Idioma", fmtLang(S.doc.language));
      if (S.doc.kind === "md" && Array.isArray(S.doc.tags) && S.doc.tags.length) {
        addFact("Tags", S.doc.tags.map((t) => `#${t}`).join(" "));
      }
      addFact("Editora", S.doc.publisher);
      addFact("Publicação", S.doc.pubDate);
    }
    const descEl = $("bookInfoDesc");
    if (descEl) {
      const desc = String(S.doc.description || "").trim();
      descEl.textContent = desc;
      descEl.hidden = !desc;
    }
    modal.hidden = false;
  }

  const lightboxState = { zoom: 1, tx: 0, ty: 0, inverted: false, dragging: false, startX: 0, startY: 0, pinchStartDist: 0, pinchStartZoom: 1 };

  function updateLightboxTransform() {
    const img = $("lightboxImg");
    const label = $("lightboxZoomLabel");
    const invBtn = $("lightboxInvertBtn");
    if (img) {
      img.style.transform = `translate(${Math.round(lightboxState.tx)}px, ${Math.round(lightboxState.ty)}px) scale(${lightboxState.zoom.toFixed(2)})`;
      img.style.cursor = lightboxState.zoom > 1 ? (lightboxState.dragging ? "grabbing" : "grab") : "zoom-in";
      img.classList.toggle("is-inverted", lightboxState.inverted);
    }
    if (label) label.textContent = `${Math.round(lightboxState.zoom * 100)}%`;
    if (invBtn) {
      invBtn.classList.toggle("is-active", lightboxState.inverted);
      invBtn.setAttribute("aria-pressed", String(lightboxState.inverted));
    }
  }

  function closeImageLightbox() {
    const modal = $("imageLightboxModal");
    if (!modal) return;
    modal.hidden = true;
    if ($("lightboxImg")) $("lightboxImg").removeAttribute("src");
    lightboxState.zoom = 1;
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    lightboxState.inverted = false;
    lightboxState.dragging = false;
    lightboxState.pinchStartDist = 0;
  }

  function openImageLightbox({ src, alt = "", caption = "" } = {}) {
    const modal = $("imageLightboxModal");
    const img = $("lightboxImg");
    if (!modal || !img || !src) return;
    lightboxState.zoom = 1;
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    lightboxState.inverted = Boolean(getActiveReflowPrefs().invertImagesDark && (S.paper === "dark" || S.paper === "night"));
    lightboxState.dragging = false;
    lightboxState.pinchStartDist = 0;
    img.src = src;
    img.alt = alt || "";
    const capEl = $("lightboxCaption");
    const capText = (caption || alt || "").trim();
    if (capEl) {
      capEl.textContent = capText;
      capEl.hidden = !capText;
    }
    updateLightboxTransform();
    modal.hidden = false;
  }


  function applyNotesFolderStatusToNodes(status, { statusEl, pickBtn, reauthBtn, clearBtn }) {
    if (!status.supported) {
      if (statusEl) {
        statusEl.textContent = "Este navegador não conecta pastas. Sem problemas: tudo continua funcionando. Para exibir imagens e abrir menções entre notas .md numa mesma pasta, use Chrome ou Edge no computador.";
      }
      if (pickBtn) pickBtn.hidden = true;
      if (reauthBtn) reauthBtn.hidden = true;
      if (clearBtn) clearBtn.hidden = true;
      return;
    }
    if (pickBtn) pickBtn.hidden = false;

    if (!status.linked) {
      if (statusEl) {
        statusEl.textContent = "Conecte uma pasta para exibir imagens e abrir menções entre notas .md. Tudo o mais continua funcionando normalmente.";
      }
      if (pickBtn) pickBtn.textContent = "Escolher pasta…";
      if (reauthBtn) reauthBtn.hidden = true;
      if (clearBtn) clearBtn.hidden = true;
      return;
    }

    if (!status.authorized) {
      if (statusEl) {
        statusEl.textContent = `A pasta “${status.name}” está guardada, mas o navegador pede para confirmar o acesso novamente.`;
      }
      if (pickBtn) pickBtn.textContent = "Trocar pasta…";
      if (reauthBtn) reauthBtn.hidden = false;
      if (clearBtn) clearBtn.hidden = false;
      return;
    }

    const notesTxt = status.noteCount === 1 ? "1 nota" : `${status.noteCount} notas`;
    const imgsTxt = status.imageCount === 1 ? "1 imagem" : `${status.imageCount} imagens`;
    if (statusEl) {
      statusEl.textContent = `Pasta “${status.name}” conectada · ${notesTxt} e ${imgsTxt} prontos para leitura.`;
    }
    if (pickBtn) pickBtn.textContent = "Trocar pasta…";
    if (reauthBtn) reauthBtn.hidden = true;
    if (clearBtn) clearBtn.hidden = false;
  }

  function syncNotesFolderUI() {
    const status = getNotesFolderStatus();
    applyNotesFolderStatusToNodes(status, {
      statusEl: $("homeMdNotesFolderStatus"),
      pickBtn: $("homeMdPickNotesFolderBtn"),
      reauthBtn: $("homeMdReauthNotesFolderBtn"),
      clearBtn: $("homeMdClearNotesFolderBtn"),
    });

    const showGroup = S.doc?.kind === "md";
    if ($("mdFolderSectionDivider")) $("mdFolderSectionDivider").hidden = !showGroup;
    if ($("mdNotesFolderGroup")) $("mdNotesFolderGroup").hidden = !showGroup;
    if (!showGroup) return;

    applyNotesFolderStatusToNodes(status, {
      statusEl: $("mdNotesFolderStatus"),
      pickBtn: $("mdPickNotesFolderBtn"),
      reauthBtn: $("mdReauthNotesFolderBtn"),
      clearBtn: $("mdClearNotesFolderBtn"),
    });
  }

  async function rerenderActiveMarkdownPreservingPosition() {
    if (S.doc?.kind !== "md") return;
    const anchor = deps.reflowReader.captureReadingAnchor();
    await deps.reflowReader.renderChapter(S.chapterIndex, {
      textOffset: typeof anchor?.textOffset === "number" ? anchor.textOffset : null,
      scrollRatio: anchor?.scrollRatio || 0,
    });
  }

  async function handlePickNotesFolder() {
    const res = await pickNotesFolder();
    if (res.ok) {
      syncNotesFolderUI();
      await rerenderActiveMarkdownPreservingPosition();
      const notesTxt = res.noteCount === 1 ? "1 nota" : `${res.noteCount} notas`;
      toast(`Pasta “${res.name}” vinculada (${notesTxt}).`, 3200);
      return;
    }
    if (res.reason === "cancelled") return;
    if (res.reason === "unsupported") {
      toast("Este navegador não permite vincular pastas locais. Suas notas na estante continuam funcionando normalmente.", 4000);
      return;
    }
    if (res.reason === "permission-denied") {
      toast("Precisamos de permissão de leitura para acessar imagens e notas dessa pasta.", 3800);
      return;
    }
    toast("Não conseguimos abrir esta pasta agora. Tente escolher novamente.", 3600);
  }

  async function handleReauthNotesFolder() {
    const res = await reauthorizeNotesFolder();
    if (res.ok) {
      syncNotesFolderUI();
      await rerenderActiveMarkdownPreservingPosition();
      toast(`Acesso à pasta “${res.name}” confirmado.`, 2800);
      return;
    }
    if (res.reason === "no-folder") {
      await handlePickNotesFolder();
      return;
    }
    if (res.reason === "permission-denied") {
      toast("O acesso à pasta não foi liberado. Você pode tentar novamente quando quiser.", 3600);
      return;
    }
    toast("Não conseguimos reabrir a pasta vinculada. Tente escolher a pasta novamente.", 3600);
  }

  async function handleClearNotesFolder() {
    await clearNotesFolder();
    syncNotesFolderUI();
    await rerenderActiveMarkdownPreservingPosition();
    toast("Pasta de notas desvinculada. Nenhum arquivo seu foi alterado.", 3200);
  }


  let extractTextFormat = "md";
  let extractTextRunning = false;
  let extractTextAborted = false;

  let newNoteFormat = "md";

  function syncNewNoteFormatUI() {
    const mdBtn = $("newNoteFmtMdBtn");
    const txtBtn = $("newNoteFmtTxtBtn");
    if (mdBtn) {
      const active = newNoteFormat === "md";
      mdBtn.classList.toggle("is-active", active);
      mdBtn.setAttribute("aria-pressed", String(active));
    }
    if (txtBtn) {
      const active = newNoteFormat === "txt";
      txtBtn.classList.toggle("is-active", active);
      txtBtn.setAttribute("aria-pressed", String(active));
    }
  }

  function closeNewNoteModal() {
    const modal = $("newNoteModal");
    if (modal) modal.hidden = true;
  }

  function openNewNoteModal(defaultFmt = "md") {
    const modal = $("newNoteModal");
    if (!modal) return;
    newNoteFormat = defaultFmt === "txt" ? "txt" : "md";
    syncNewNoteFormatUI();
    const input = $("newNoteTitleInput");
    if (input) input.value = "";
    modal.hidden = false;
    requestAnimationFrame(() => input?.focus());
  }

  function sanitizeNoteFileName(rawTitle, ext) {
    const base = String(rawTitle || "")
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, " ")
      .replace(/\.(?:md|markdown|txt)$/i, "")
      .trim();
    const safe = base || "Nova nota";
    return `${safe}.${ext}`;
  }

  async function createAndOpenNewNote() {
    const input = $("newNoteTitleInput");
    const rawTitle = String(input?.value || "").trim() || "Nova nota";
    const ext = newNoteFormat === "txt" ? "txt" : "md";
    const fileName = sanitizeNoteFileName(rawTitle, ext);
    const initialContent = ext === "md" ? `# ${rawTitle}\n\n` : "";
    const mime = ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    const file = new File([initialContent], fileName, { type: mime, lastModified: Date.now() });

    closeNewNoteModal();
    const opened = await deps.openPrimaryFile(file, { forceRead: true });
    if (opened && S.doc) {
      const key = docKey(S.doc);
      if (key) {
        await deps.library.setInShelf(key, true, { silent: true }).catch(() => {});
      }
      await deps.textEditor.enterEdit();
    }
  }

  function wireNewNoteModal() {
    $("libNewNoteBtn")?.addEventListener("click", () => openNewNoteModal("md"));
    $("newNoteFmtMdBtn")?.addEventListener("click", () => {
      newNoteFormat = "md";
      syncNewNoteFormatUI();
    });
    $("newNoteFmtTxtBtn")?.addEventListener("click", () => {
      newNoteFormat = "txt";
      syncNewNoteFormatUI();
    });
    $("newNoteCancelBtn")?.addEventListener("click", () => closeNewNoteModal());
    $("newNoteCreateBtn")?.addEventListener("click", () => createAndOpenNewNote());
    $("newNoteTitleInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        createAndOpenNewNote();
      }
    });
    $("newNoteModal")?.addEventListener("click", (e) => {
      if (e.target === $("newNoteModal")) closeNewNoteModal();
    });
  }

  function closeExtractTextModal() {
    if (extractTextRunning) {
      extractTextAborted = true;
      return;
    }
    const modal = $("extractTextModal");
    if (modal) modal.hidden = true;
  }

  function openExtractTextModal() {
    if (!S.doc || S.doc.isReflow) return;
    const modal = $("extractTextModal");
    if (!modal) return;
    extractTextRunning = false;
    extractTextAborted = false;
    if ($("extractTextSummary")) {
      $("extractTextSummary").textContent = `${S.doc.name || "PDF"} · ${S.doc.pageCount} páginas`;
    }
    if ($("extractTextRangeInput")) $("extractTextRangeInput").value = "";
    if ($("extractTextError")) {
      $("extractTextError").textContent = "";
      $("extractTextError").hidden = true;
    }
    if ($("extractTextProgressWrap")) $("extractTextProgressWrap").hidden = true;
    if ($("extractTextRunBtn")) $("extractTextRunBtn").disabled = false;
    modal.hidden = false;
    requestAnimationFrame(() => $("extractTextRangeInput")?.focus());
  }

  async function runExtractPdfText() {
    if (!S.doc || S.doc.isReflow || extractTextRunning) return;
    const rangeStr = $("extractTextRangeInput")?.value || "";
    const { pages, error } = parsePageRangeSpec(rangeStr, S.doc.pageCount);
    const errEl = $("extractTextError");
    if (error) {
      if (errEl) {
        errEl.textContent = error;
        errEl.hidden = false;
      }
      return;
    }
    if (errEl) {
      errEl.textContent = "";
      errEl.hidden = true;
    }

    const clean = Boolean($("extractTextCleanCheck")?.checked);
    const fmt = extractTextFormat === "md" ? "md" : "txt";
    const progWrap = $("extractTextProgressWrap");
    const progFill = $("extractTextProgressFill");
    const progLbl = $("extractTextProgressLabel");
    const runBtn = $("extractTextRunBtn");

    extractTextRunning = true;
    extractTextAborted = false;
    if (runBtn) runBtn.disabled = true;
    if (progWrap) progWrap.hidden = false;

    const entries = [];
    const docRef = S.doc;
    try {
      for (let i = 0; i < pages.length; i++) {
        if (extractTextAborted || S.doc !== docRef) break;
        const p = pages[i];
        if (progFill) progFill.style.width = `${Math.round(((i + 1) / pages.length) * 100)}%`;
        if (progLbl) progLbl.textContent = `Extraindo página ${p} (${i + 1}/${pages.length})…`;
        if (clean && typeof docRef.getPageStructuredBlocks === "function") {
          const blocks = await docRef.getPageStructuredBlocks(p);
          entries.push({ page: p, blocks });
        } else {
          const text =
            typeof docRef.getPageStructuredText === "function"
              ? await docRef.getPageStructuredText(p, { format: fmt, clean })
              : await docRef.getPageText(p);
          entries.push({ page: p, text });
        }
        if ((i + 1) % 8 === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } finally {
      extractTextRunning = false;
      if (runBtn) runBtn.disabled = false;
      if (progWrap) progWrap.hidden = true;
    }

    if (extractTextAborted) {
      extractTextAborted = false;
      toast("Extração de texto cancelada.", 2400);
      return;
    }

    const { text, nonEmptyPages } = formatExtractedPdfText(entries, {
      format: fmt,
      title: docRef.title || fileStem(docRef.name),
      source: docRef.name || "",
      clean,
      alreadyStructured: typeof docRef.getPageStructuredText === "function",
    });
    if (!text) {
      if (errEl) {
        errEl.textContent = "Nenhuma camada de texto encontrada nas páginas selecionadas (PDF escaneado?).";
        errEl.hidden = false;
      }
      return;
    }

    const ext = fmt === "md" ? "md" : "txt";
    const mime = fmt === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    downloadText(text, `${fileStem(docRef.name)}_texto.${ext}`, mime);
    const modal = $("extractTextModal");
    if (modal) modal.hidden = true;
    toast(
      `Texto extraído de ${nonEmptyPages} ${nonEmptyPages === 1 ? "página" : "páginas"} (.${ext}).`,
      3000
    );
  }


  function setExtractTextFormat(fmt) {
    extractTextFormat = fmt === "md" ? "md" : "txt";
    document.querySelectorAll("[data-extract-fmt]").forEach((b) => {
      const active = (b.dataset.extractFmt || "txt") === extractTextFormat;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
  }

  return {
    closeNativePdfNotePopover,
    showNativePdfNotePopover,
    requestPdfPassword,
    closeExportHubModal,
    openExportHubModal,
    closeBookInfoModal,
    openBookInfoModal,
    lightboxState,
    updateLightboxTransform,
    closeImageLightbox,
    openImageLightbox,
    syncNewNoteFormatUI,
    closeNewNoteModal,
    openNewNoteModal,
    sanitizeNoteFileName,
    createAndOpenNewNote,
    wireNewNoteModal,
    closeExtractTextModal,
    openExtractTextModal,
    runExtractPdfText,
    setExtractTextFormat,
    applyNotesFolderStatusToNodes,
    syncNotesFolderUI,
    rerenderActiveMarkdownPreservingPosition,
    handlePickNotesFolder,
    handleReauthNotesFolder,
    handleClearNotesFolder,
  };
}
