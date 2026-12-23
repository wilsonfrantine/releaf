/** Command Palette (⌘K) command list builder. */

import { isEditableDoc } from "./editor-reanchor.js";
import { getNotesFolderStatus, listVaultNotes, resolveVaultNoteFile } from "./markdown-vault.js";
import { supportsDirectoryPicker } from "./sources.js";
import { S, getActiveReflowPrefs } from "./state.js";
import { $, clamp, toast } from "./utils.js";

export function createCommandListBuilder(deps) {
  function buildCommandList() {
    const isReflow = Boolean(S.doc?.isReflow);
    const cmds = [
      { group: "Navegação", label: "Nova nota (.md / .txt)", keywords: "nova nota criar escrever markdown txt", run: () => deps.openNewNoteModal() },
      ...(isEditableDoc(S.doc)
        ? [{
            group: "Editor",
            label: deps.textEditor.isEditing() ? "Voltar à leitura" : "Editar documento",
            shortcut: "E",
            keywords: "editar escrever codigo preview markdown txt",
            requiresDoc: true,
            run: () => deps.textEditor.toggleEditMode(),
          }]
        : []),
      { group: "Navegação", label: "Buscar texto no PDF…", shortcut: "⌘F", requiresDoc: true, run: () => { deps.setMode("read"); deps.search.open(); } },
      ...(S.doc ? [{ group: "Navegação", label: deps.isFullscreenMode() ? "Sair da tela cheia" : "Tela cheia", shortcut: "F", requiresDoc: true, run: () => deps.toggleFullscreenMode() }] : []),
      ...(S.doc && isReflow ? [{ group: "Leitor", label: "Ouvir em voz alta (TTS)", keywords: "tts voz audio ler ouvir", requiresDoc: true, run: () => deps.ttsReader.open() }] : []),
      ...(S.doc && ((isReflow && deps.reflowReader.jumpHistory?.length) || (!isReflow && deps.reader.jumpHistory?.length))
        ? [{
            group: "Navegação",
            label: isReflow ? "Voltar à posição anterior do salto" : "Voltar à página anterior do salto",
            shortcut: "Alt+←",
            requiresDoc: true,
            run: () => (isReflow ? deps.reflowReader.jumpBack() : deps.reader.jumpBack()),
          }]
        : []),
      ...(S.doc ? [{ group: "Navegação", label: "Imprimir documento", shortcut: "⌘P", requiresDoc: true, run: () => deps.printCurrentDocument() }] : []),
      ...(S.doc && !isReflow ? [{ group: "Utilitários PDF", label: "Extrair texto limpo do PDF (.txt / .md)…", keywords: "extrair texto txt markdown pdf copiar", requiresDoc: true, run: () => deps.openExtractTextModal() }] : []),
      { group: "Navegação", label: "Abrir arquivo (PDF, EPUB, MD, TXT)...", shortcut: "O", keywords: "open file", run: () => deps.openFilePicker("default") },
      { group: "Navegação", label: "Abrir biblioteca local (Retomar)", keywords: "library biblioteca estante livros retomar", run: () => deps.library.openModal() },
      ...(S.doc ? [{ group: "Navegação", label: "Marcar página / posição atual", shortcut: "B", requiresDoc: true, run: () => deps.bookmarks.toggleCurrent() }] : []),
      ...(S.doc ? [{ group: "Navegação", label: "Alternar salvamento offline deste documento", keywords: "offline biblioteca estante fixar", run: () => deps.library.togglePinCurrentDoc() }] : []),
      ...(deps.pwa.getInstallState().canInstall ? [{ group: "Navegação", label: "Instalar aplicativo neste dispositivo", keywords: "instalar pwa app atalho desktop", run: () => deps.pwa.promptInstall() }] : []),
      { group: "Navegação", label: "Ir para tela inicial", keywords: "home inicio", run: () => deps.showHome() },
      { group: "Navegação", label: "Sidebar: Sumário / Marcadores", requiresDoc: true, run: () => deps.toggleSidebarTab("outline") },
      { group: "Navegação", label: "Sidebar: Páginas marcadas", requiresDoc: true, run: () => deps.toggleSidebarTab("bookmarks") },
      ...(!isReflow ? [{ group: "Navegação", label: "Sidebar: Miniaturas das páginas", requiresDoc: true, run: () => deps.toggleSidebarTab("pages") }] : []),
      { group: "Modo", label: "Ler documento", shortcut: "1", requiresDoc: true, run: () => deps.setMode("read") },
      ...(!isReflow
        ? [
            { group: "Modo", label: "Extrair páginas", shortcut: "2", requiresDoc: true, run: () => deps.setMode("extract") },
            { group: "Modo", label: "Dividir PDF", shortcut: "3", requiresDoc: true, run: () => deps.setMode("ranges") },
          ]
        : []),
      { group: "Modo", label: "Juntar PDFs", shortcut: "4", run: () => deps.setMode("join") },
      {
        group: "Anotar",
        label: isReflow
          ? S.annotPrefs.selectionPopover
            ? "Desativar anotação ao selecionar"
            : "Ativar anotação ao selecionar"
          : S.annotBarOpen
            ? "Ocultar barra de anotações"
            : "Abrir barra de anotações",
        shortcut: "A",
        requiresDoc: true,
        run: () => deps.toggleAnnotDock(),
      },
      ...(!isReflow
        ? [
            { group: "Anotar", label: "Ferramenta: Selecionar texto", shortcut: "V", requiresDoc: true, run: () => deps.ensureReadAnnotTool("select") },
            { group: "Anotar", label: "Ferramenta: Mão (arrastar página)", shortcut: "M", requiresDoc: true, run: () => deps.ensureReadAnnotTool("pan") },
            { group: "Anotar", label: "Ferramenta: Marca-texto (área)", shortcut: "H", requiresDoc: true, run: () => deps.ensureReadAnnotTool("highlight") },
            { group: "Anotar", label: "Ferramenta: Caneta livre", shortcut: "P", requiresDoc: true, run: () => deps.ensureReadAnnotTool("ink") },
            { group: "Anotar", label: "Ferramenta: Formas geométricas", shortcut: "S", requiresDoc: true, run: () => deps.ensureReadAnnotTool("shape") },
            { group: "Anotar", label: "Ferramenta: Comentário na página", shortcut: "N", requiresDoc: true, run: () => deps.ensureReadAnnotTool("note") },
            { group: "Anotar", label: "Ferramenta: Borracha (apagar)", shortcut: "E", requiresDoc: true, run: () => deps.ensureReadAnnotTool("eraser") },
          ]
        : []),
      ...(!isReflow
        ? [
            { group: "Anotar", label: "Alternar menu rápido ao selecionar texto", requiresDoc: true, run: () => deps.annotations.setSelectionPopoverEnabled(!S.annotPrefs.selectionPopover) },
          ]
        : []),
      { group: "Anotar", label: "Alternar balões de comentários", requiresDoc: true, run: () => deps.annotations.setShowCommentBalloons(!deps.annotations.areCommentBalloonsVisible()) },
      { group: "Anotar", label: isReflow ? "Personalizar cores e transparência" : "Personalizar cores, caneta e transparência", requiresDoc: true, run: () => { deps.setMode("read"); deps.setInspectorOpen(true); $("annotPrefsSection")?.scrollIntoView({ behavior: "smooth" }); } },
      { group: "Anotar", label: S.sidebarOpen && S.sidebarTab === "annotations" ? "Fechar anotações do livro" : "Abrir anotações do livro", requiresDoc: true, run: () => { deps.setMode("read"); deps.toggleSidebarTab("annotations"); } },
      ...(!isReflow ? [{ group: "Anotar", label: "Exportar PDF com anotações", requiresDoc: true, run: () => deps.annotations.exportAnnotatedPdf() }] : []),
      { group: "Anotar", label: "Exportar notas em Markdown (.md)", requiresDoc: true, run: () => deps.annotations.exportMarkdown() },
      { group: "Anotar", label: "Exportar flashcards Anki (.csv)", requiresDoc: true, run: () => deps.annotations.exportAnkiCsv() },
      { group: "Visualização", label: S.topbarPinned ? "Desafixar barra superior" : "Fixar barra superior", requiresDoc: true, run: () => deps.setTopbarPinned(!S.topbarPinned) },
      { group: "Visualização", label: S.sidebarOpen ? "Recolher barra lateral" : "Abrir barra lateral", shortcut: "[", run: () => deps.setSidebarOpen(!S.sidebarOpen) },
      { group: "Visualização", label: S.inspectorOpen ? "Fechar opções / inspetor" : "Abrir opções / inspetor", shortcut: "]", run: () => deps.setInspectorOpen(!S.inspectorOpen) },
      ...(isReflow
        ? [
            ...(S.doc?.kind === "md"
              ? [
                  { group: "Markdown", label: "Markdown: Recolher todas as seções", requiresDoc: true, run: () => deps.reflowReader.setAllMarkdownSectionsFolded(true) },
                  { group: "Markdown", label: "Markdown: Expandir todas as seções", requiresDoc: true, run: () => deps.reflowReader.setAllMarkdownSectionsFolded(false) },
                  { group: "Markdown", label: S.markdownPrefs.showProperties === false ? "Markdown: Mostrar propriedades" : "Markdown: Ocultar propriedades", requiresDoc: true, run: () => deps.updateEbookPref("showProperties", S.markdownPrefs.showProperties === false) },
                  ...(supportsDirectoryPicker()
                    ? (() => {
                        const fs = getNotesFolderStatus();
                        const folderCmds = [
                          {
                            group: "Pasta de notas",
                            label: fs.linked ? "Pasta de notas: Trocar pasta…" : "Pasta de notas: Escolher pasta…",
                            run: () => deps.handlePickNotesFolder(),
                          },
                        ];
                        if (fs.linked && !fs.authorized) {
                          folderCmds.push({
                            group: "Pasta de notas",
                            label: "Pasta de notas: Autorizar acesso",
                            run: () => deps.handleReauthNotesFolder(),
                          });
                        }
                        if (fs.linked) {
                          folderCmds.push({
                            group: "Pasta de notas",
                            label: "Pasta de notas: Desvincular",
                            run: () => deps.handleClearNotesFolder(),
                          });
                        }
                        return folderCmds;
                      })()
                    : []),
                ]
              : []),
            { group: "Leitor", label: "Ebook: Rolagem contínua", requiresDoc: true, run: () => deps.updateEbookPref("layout", "scroll") },
            { group: "Leitor", label: "Ebook: Página única", requiresDoc: true, run: () => deps.updateEbookPref("layout", "paged") },
            { group: "Leitor", label: "Ebook: Duas páginas (lado a lado)", requiresDoc: true, run: () => deps.updateEbookPref("layout", "spread") },
            { group: "Leitor", label: "Ebook: Girar página 90°", requiresDoc: true, run: () => deps.setEbookRotation((S.ebookRotation + 90) % 360) },
            { group: "Leitor", label: "Ebook: Restaurar rotação (0°)", requiresDoc: true, run: () => deps.setEbookRotation(0) },
            { group: "Leitor", label: "Aumentar tamanho da fonte", requiresDoc: true, run: () => deps.updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize + 2, 14, 28)) },
            { group: "Leitor", label: "Diminuir tamanho da fonte", requiresDoc: true, run: () => deps.updateEbookPref("fontSize", clamp(getActiveReflowPrefs().fontSize - 2, 14, 28)) },
            { group: "Leitor", label: "Fonte: Literata (Serif)", requiresDoc: true, run: () => deps.updateEbookPref("font", "serif") },
            { group: "Leitor", label: "Fonte: Inter (Sans)", requiresDoc: true, run: () => deps.updateEbookPref("font", "sans") },
            { group: "Leitor", label: "Fonte: Atkinson Hyperlegible", requiresDoc: true, run: () => deps.updateEbookPref("font", "dyslexic") },
            { group: "Leitor", label: "Fonte: IBM Plex Mono", requiresDoc: true, run: () => deps.updateEbookPref("font", "mono") },
          ]
        : [
            { group: "Leitor", label: "Layout contínuo", requiresDoc: true, run: () => { deps.setMode("read"); deps.setReadLayout("continuous"); } },
            { group: "Leitor", label: "Layout conectado (sem margens)", requiresDoc: true, run: () => { deps.setMode("read"); deps.setReadLayout("seamless"); } },
            { group: "Leitor", label: "Layout página única", requiresDoc: true, run: () => { deps.setMode("read"); deps.setReadLayout("single"); } },
            { group: "Leitor", label: "Layout 2 páginas (lado a lado)", requiresDoc: true, run: () => { deps.setMode("read"); deps.setReadLayout("spread"); } },
            { group: "Leitor", label: "PDF: Girar página 90°", shortcut: "R", requiresDoc: true, run: () => deps.setPdfRotation((S.pdfRotation + 90) % 360) },
            { group: "Leitor", label: "PDF: Restaurar rotação (0°)", requiresDoc: true, run: () => deps.setPdfRotation(0) },
          ]),
      { group: "Leitor", label: "Papel: Original", requiresDoc: true, run: () => deps.setPaper("original") },
      { group: "Leitor", label: "Papel: Sépia confortável", requiresDoc: true, run: () => deps.setPaper("sepia") },
      { group: "Leitor", label: "Papel: Escuro (grafite suave)", requiresDoc: true, run: () => deps.setPaper("dark") },
      { group: "Leitor", label: "Papel: Noturno (AMOLED preto puro)", requiresDoc: true, run: () => deps.setPaper("night") },
      { group: "Tema", label: "Tema: Automático (sistema)", run: () => deps.syncTheme("auto") },
      { group: "Tema", label: "Tema: Escuro (Linear)", run: () => deps.syncTheme("dark") },
      { group: "Tema", label: "Tema: Claro", run: () => deps.syncTheme("light") },
      { group: "Tema", label: "Tema: Sépia editorial", run: () => deps.syncTheme("sepia") },
      { group: "Ajuda", label: "Abrir Manual de ajuda do Releaf", keywords: "ajuda manual guia documentacao help duvidas", run: () => deps.openAppDocGuide("manual") },
      { group: "Ajuda", label: "Abrir Primeiros passos (Guia rápido)", keywords: "ajuda guia rapido inicio bem-vindo tour", run: () => deps.openAppDocGuide("primeiros-passos") },
    ];

    if (S.doc?.outline?.length) {
      for (const entry of S.doc.outline) {
        cmds.push({
          group: "Marcador",
          label: isReflow ? entry.title : `${entry.title} (p. ${entry.page})`,
          keywords: "capitulo chapter bookmark",
          run: () => deps.jumpToOutlineEntry(entry),
        });
      }
    }

    const vaultNotes = listVaultNotes();
    if (vaultNotes.length) {
      const limit = Math.min(200, vaultNotes.length);
      for (let i = 0; i < limit; i++) {
        const note = vaultNotes[i];
        cmds.push({
          group: "Pasta de notas",
          label: note.stem,
          keywords: `nota markdown vault ${note.path}`,
          run: async () => {
            const res = await resolveVaultNoteFile(note.path, "");
            if (res.ok && res.file) {
              await deps.openPrimaryFile(res.file, { forceRead: true });
            } else {
              toast(`Não conseguimos abrir “${note.stem}” agora.`, 3200);
            }
          },
        });
      }
    }
    return cmds;
  }


  return buildCommandList;
}
