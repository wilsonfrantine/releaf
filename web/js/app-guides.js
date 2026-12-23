/** Built-in offline manual guides catalog, cached loader, and interactive guide action handler. */

import { normalizeNoteLookupKey } from "./markdown-vault.js";
import { $, reportFriendlyError, toast } from "./utils.js";

const APP_BASE_URL = new URL("../", import.meta.url);

export const APP_DOC_GUIDES = [
  {
    slug: "manual",
    fileName: "Manual-do-Releaf.md",
    path: "./docs/manual.md",
    aliases: ["manual", "manual-do-releaf", "ajuda", "indice", "índice"],
  },
  {
    slug: "primeiros-passos",
    fileName: "Guia-Rapido-Releaf.md",
    path: "./docs/primeiros-passos.md",
    aliases: ["primeiros-passos", "primeiros passos", "guia-rapido", "guia rapido", "guia-rapido-releaf", "bem-vindo"],
  },
  {
    slug: "estante-e-organizacao",
    fileName: "Estante-e-Organizacao.md",
    path: "./docs/estante-e-organizacao.md",
    aliases: ["estante-e-organizacao", "estante e organizacao", "estante e organização", "estante", "recentes"],
  },
  {
    slug: "leitura-e-aparencia",
    fileName: "Leitura-e-Aparencia.md",
    path: "./docs/leitura-e-aparencia.md",
    aliases: ["leitura-e-aparencia", "leitura e aparencia", "leitura e aparência", "aparencia", "aparência"],
  },
  {
    slug: "anotacoes-e-estudo",
    fileName: "Anotacoes-e-Estudo.md",
    path: "./docs/anotacoes-e-estudo.md",
    aliases: ["anotacoes-e-estudo", "anotacoes e estudo", "anotações e estudo", "anotacoes", "anotações"],
  },
  {
    slug: "markdown-e-notas",
    fileName: "Markdown-e-Notas.md",
    path: "./docs/markdown-e-notas.md",
    aliases: ["markdown-e-notas", "markdown e notas", "markdown"],
  },
  {
    slug: "pasta-de-notas",
    fileName: "Guia-Pasta-de-Notas.md",
    path: "./docs/pasta-de-notas.md",
    aliases: ["pasta-de-notas", "guia-pasta-de-notas", "pasta de notas"],
  },
  {
    slug: "exemplo-nota-conectada",
    fileName: "Exemplo-Nota-Conectada.md",
    path: "./docs/exemplo-nota-conectada.md",
    aliases: ["exemplo-nota-conectada", "exemplo nota conectada"],
  },
  {
    slug: "ferramentas-pdf",
    fileName: "Ferramentas-PDF.md",
    path: "./docs/ferramentas-pdf.md",
    aliases: ["ferramentas-pdf", "ferramentas pdf", "utilitarios pdf", "utilitários pdf"],
  },
  {
    slug: "nuvem-e-drive",
    fileName: "Guia-Nuvem-e-Drive.md",
    path: "./docs/nuvem-e-drive.md",
    aliases: ["nuvem-e-drive", "guia-nuvem-e-drive", "nuvem e drive"],
  },
  {
    slug: "arquivos-backup-privacidade",
    fileName: "Arquivos-Backup-e-Privacidade.md",
    path: "./docs/arquivos-backup-privacidade.md",
    aliases: ["arquivos-backup-privacidade", "arquivos backup privacidade", "backup", "privacidade"],
  },
  {
    slug: "atalhos-e-duvidas",
    fileName: "Atalhos-e-Duvidas.md",
    path: "./docs/atalhos-e-duvidas.md",
    aliases: ["atalhos-e-duvidas", "atalhos e duvidas", "atalhos e dúvidas", "atalhos", "duvidas", "dúvidas", "faq"],
  },
];

const appDocTextCache = new Map();

export function resolveAppDocGuide(target) {
  const key = normalizeNoteLookupKey(target);
  if (!key) return null;
  return (
    APP_DOC_GUIDES.find(
      (g) =>
        normalizeNoteLookupKey(g.slug) === key ||
        normalizeNoteLookupKey(g.fileName) === key ||
        g.aliases.some((a) => normalizeNoteLookupKey(a) === key),
    ) || null
  );
}

export async function readAppDocGuideText(guide) {
  if (!guide?.path) return null;
  if (appDocTextCache.has(guide.slug)) return appDocTextCache.get(guide.slug);
  const res = await fetch(new URL(guide.path, APP_BASE_URL));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  appDocTextCache.set(guide.slug, text);
  return text;
}

export function pulseGuideTarget(node) {
  if (!node) return;
  node.classList.remove("is-guide-pulse");
  void node.offsetWidth;
  node.classList.add("is-guide-pulse");
  clearTimeout(node._guidePulseTimer);
  node._guidePulseTimer = setTimeout(() => node.classList.remove("is-guide-pulse"), 1800);
}

export function createAppGuides(deps) {
  async function openAppDocGuide(slugOrTarget) {
    const guide = resolveAppDocGuide(slugOrTarget) || APP_DOC_GUIDES.find((g) => g.slug === slugOrTarget);
    if (!guide) return false;
    try {
      const text = await readAppDocGuideText(guide);
      if (text == null) return false;
      deps.library._setSettingsDrawerOpen?.(false);
      deps.setInspectorOpen(false);
      deps.setPillPopover(null);
      const cloudPop = $("homeCloudPopover");
      if (cloudPop && !cloudPop.hidden) {
        cloudPop.hidden = true;
        $("homeCloudBtn")?.setAttribute("aria-expanded", "false");
      }
      const file = new File([text], guide.fileName, { type: "text/markdown" });
      return await deps.openPrimaryFile(file, { forceRead: true, skipLibrary: true });
    } catch (err) {
      toast(reportFriendlyError("open", err), 3600);
      return false;
    }
  }

  function handleGuideAction(action) {
    if (!action) return;
    deps.setTopbarHidden(false);
    if (action === "topbar") {
      pulseGuideTarget($("workspaceTopbar"));
      pulseGuideTarget($("topbarPinBtn"));
      toast("Esta é a barra superior — toque no alfinete ou em ⋮ para fixá-la.", 3600);
    } else if (action === "sidebar") {
      deps.setSidebarOpen(true);
      pulseGuideTarget($("wsSidebarBtn"));
    } else if (action === "appearance") {
      deps.setPillPopover("view");
      pulseGuideTarget($("desktopViewBtn"));
    } else if (action === "more") {
      deps.setPillPopover("more");
      pulseGuideTarget($("desktopMoreBtn"));
    } else if (action === "bookmark") {
      deps.bookmarks.toggleCurrentPage();
    } else if (action === "cmdk") {
      deps.palette.open();
    } else if (action === "export") {
      deps.openExportHubModal();
    } else if (action === "notes-folder") {
      deps.handlePickNotesFolder();
    } else if (action === "cloud") {
      deps.showHome();
      $("homeCloudBtn")?.click();
    } else if (action === "backup") {
      deps.showHome();
      deps.library._setSettingsDrawerOpen?.(true);
      const d = $("libStorageDetails");
      if (d) d.open = true;
      requestAnimationFrame(() => {
        $("libBackupSubgroup")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    } else if (action === "join") {
      deps.setMode("join");
    } else if (action === "home") {
      deps.showHome();
    }
  }

  return { openAppDocGuide, handleGuideAction };
}
