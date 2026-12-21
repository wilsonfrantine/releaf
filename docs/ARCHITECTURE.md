# Arquitetura e Decisões Técnicas — Releaf Reader

> **Escopo deste documento:** como o Releaf é construído hoje, decisões de engenharia consolidadas (estilo ADR resumido) e pendências técnicas conscientes.
> Para o que vem a seguir, veja [ROADMAP.md](ROADMAP.md). Para diretrizes de UX e linguagem, veja [UX_PHILOSOPHY.md](UX_PHILOSOPHY.md).

---

## 1. Princípios Arquiteturais

- **Zero build step**: ES Modules nativos em `web/`, publicados estaticamente (GitHub Pages), sem bundler nem backend próprio.
- **Local-first & Offline-first**: todo processamento ocorre no dispositivo do usuário; nuvem (OneDrive / Google Drive) e pasta local são estritamente opcionais.
- **Carregamento sob demanda**: dependências pesadas (`PDF.js`, `pdf-lib`, `JSZip`, `PDFium WASM`) são carregadas sob demanda via [`web/js/vendor-loader.js`](../web/js/vendor-loader.js), mantendo o boot inicial leve e 100% cacheável offline.

---

## 2. Arquitetura Consolidada

### 2.1. Pipeline de PDF em Larga Escala (`> 1 GB – 4+ GB`)
- **Engine**: `PDF.js 4.10.38` ESM (`web/vendor/pdf.min.mjs` e `pdf.worker.min.mjs`) com patch esparso em [`scripts/patch_pdfjs_sparse.py`](../scripts/patch_pdfjs_sparse.py) — LRU de chunks que fixa cabeçalho e últimos 2 chunks de trailer/XRef, evitando alocação contígua em RAM e operações bitwise 32-bit em offsets `> 2 GiB`.
- **Leitura adaptativa**: arquivos `> 8 MiB` usam `FileRangeTransport` com tamanho de chunk ajustado por `getDeviceMemoryProfile()` (`web/js/state.js`: `128 KB`/`24 MB` no mobile vs. `256 KB`/`64 MB` no desktop) e sem fallback para `file.arrayBuffer()` acima de `32 MiB`.
- **Virtualização & Memória**: janela virtualizada no DOM para PDFs contínuos (`> 40` páginas), teto de 60 miniaturas decodificadas simultaneamente, orçamento dinâmico de pixels de canvas (`~56 MB` mobile / `~160 MB` desktop), `page.cleanup()` e `textCache`/`foldedCache` em LRU.
- **Paridade interativa**: `AnnotationLayer` nativa (links internos com pilha `jumpHistory`, links externos validados, notas nativas em popover e formulários `AcroForm` persistidos), rotação visual, impressão direta e detector `detectScannedPdf()`.
- **Edição pesada sob demanda**: abaixo de `pdfLibEditMaxBytes` (`180 MB` mobile / `250 MB` desktop) usa `pdf-lib`; acima desse limiar, `extractPages`, `splitSegments` e *Exportar páginas anotadas* escalam para `@embedpdf/pdfium` WASM em Web Worker (`web/js/pdfium-worker.js`) com `FileReaderSync`, terminação por inatividade e escrita direta em disco via `showSaveFilePicker` quando disponível.
- **Extração de texto limpo**: [`web/js/pdf-text-layout.js`](../web/js/pdf-text-layout.js) reconstrói títulos, parágrafos entre páginas, listas e legendas em `.md` (padrão) ou `.txt`, sem imagens.

### 2.2. Leitor Refluxível (EPUB / Markdown / TXT) & Segurança
- **EPUB sob demanda** (`web/js/adapters/ebook-adapter.js`): abertura lê apenas metadados, capa e sumário; descompressão e sanitização HTML/DOM ocorrem por capítulo (cache LRU de até 8 capítulos), com contagem de referências para revogar `Blob URLs` de imagens.
- **Endurecimento de segurança**: Content Security Policy (CSP) em [`web/index.html`](../web/index.html), sanitizador endurecido para EPUB/Markdown (remoção de scripts, handlers inline e URIs inseguros), proteção contra OOM na descompressão ZIP e `theme-boot.js` anti-flash.
- **Markdown dedicado (OFM / Obsidian Reading View)**: [`web/js/markdown-engine.js`](../web/js/markdown-engine.js), [`web/js/markdown-highlight.js`](../web/js/markdown-highlight.js), [`web/js/markdown-vault.js`](../web/js/markdown-vault.js) e [`web/js/adapters/markdown-adapter.js`](../web/js/adapters/markdown-adapter.js) desacoplam `.md` do molde de EPUB com documento contínuo único, `outline` `H1–H6`, frontmatter YAML estilizado, callouts dobráveis, notas de rodapé, folding de seções, wikilinks/embeds internos e entre arquivos (Estante ou pasta de notas local somente leitura via `showDirectoryPicker`), block IDs, syntax highlighting offline, **KaTeX** e **Mermaid** locais sob demanda (`web/vendor/optional/katex/` e `web/vendor/optional/mermaid/`) e preferências próprias (`markdownPrefs` em `state.js`).

### 2.3. Identidade, Armazenamento & Nuvem Opcional
- **Fingerprint resistente a renomeação** (`web/js/storage.js`): `docKey(doc)` usa `fp:<sha256>` (primeiros 64 KB + últimos 64 KB + tamanho), com fallback SHA-256 em JS puro para contextos HTTP sem `crypto.subtle`.
- **Estante x Recentes** (`web/js/shelf-policy.js`, integrado em `library.js`, `storage.js`, `cloud-sync.js`): funções puras e testadas. `inShelf !== false` = na estante (legado conta como guardado); `inShelfUpdatedAt` resolve conflitos na sincronização (vence o mais recente; empate = guardado). Fora da estante: sem envio automático à nuvem, despejo de cópia offline prioritário, expiração em 30 itens/60 dias (sem tombstone) e promoção automática quando há notas, fichamento ou fixação offline.
- **Governança de cache local e nuvem** (`web/js/library.js`, `web/js/cloud-sync.js`): limite configurável (`250 MB – 2 GB`, padrão `500 MB`, ou `65%` da cota do navegador), simuladores puros (`simulateLocalCacheImpact` / `simulateCloudCacheImpact`) com confirmação explícita antes de evicção de itens não fixados (`!pinned`), preservando anotações, favoritos e progresso.
- **Ponteiros locais**: `FileSystemFileHandle` pré-carregados em memória para reabertura com pedido direto de permissão sem duplicar arquivos no disco.
- **Sincronização**: tombstones e upload retomável para OneDrive / Google Drive, pasta local (`releaf-sync.json`) e backup completo `.json` / `.zip`.

### 2.4. PWA, Service Worker & Versionamento
- **Caches separados** (`web/sw.js`): `SHELL_CACHE` (`releaf-shell-vMAJOR.MINOR.PATCH`), `VENDOR_CACHE` (`releaf-vendor-v2`) e `OPTIONAL_VENDOR_CACHE` (`releaf-vendor-opt-v1`, sob demanda).
- **Política SemVer do `SHELL_CACHE`**:
  - `PATCH`: correções, CSS, copy, ícones.
  - `MINOR`: novos recursos, redesenhos de fluxo ou mudanças em `SHELL_ASSETS`.
  - `MAJOR`: lançamento `v1.0.0` ou quebra de compatibilidade de cache.
  - **Sem bump**: alterações restritas a `README.md`, `docs/` ou `scripts/`.
- **Ciclo de vida controlado** (`web/js/pwa-lifecycle.js`): sem `skipWaiting` automático no `install`; consulta `GET_VERSION` via `MessageChannel`, exibe toast com versão + botão *Atualizar* (ou ativa quando ocioso), além de prompt de instalação PWA e dica para iOS Safari.
- **Share Target & File Handling**: `storeSharePayload` grava arquivos por streaming (`Response(file)`) sem cópia em RAM; ícones dedicados por formato (`.pdf`, `.epub`, `.md`, `.txt`).

### 2.5. Modularização da Base JS
Módulos principais em `web/js/`:
- **Núcleo**: `main.js`, `state.js`, `storage.js`, `utils.js`, `vendor-loader.js`, `boot-splash.js`, `pwa-lifecycle.js`.
- **Leitura & Navegação**: `reader.js`, `reflow-reader.js`, `sidebar-nav.js`, `search.js`, `bookmarks.js`, `command-palette.js`, `read-context-menu.js`, `selection-lookup.js`, `pdf-touch-select.js`, `tooltip.js`.
- **Anotações & Exportação**: `annotations.js`, `annot-geometry.js`, `annot-renderer.js`, `ink-recognizer.js`, `exporters.js`, `pdf-text-layout.js`.
- **Utilitários PDF**: `organizer.js`, `joiner.js`, `pdfium-editor.js`, `pdfium-worker.js`, `adapters/pdf-adapter.js`, `adapters/ebook-adapter.js`.
- **Estante & Nuvem**: `library.js`, `cloud-ui.js`, `cloud-sync.js`, `sources.js`, `gdrive-source.js`, `onedrive-source.js`.

---

## 3. Pendências Técnicas Conscientes (Dívida Controlada)

Itens adiados deliberadamente, com gatilho claro para revisitar:

| Item | Situação Atual | Gatilho para Revisitar |
|---|---|---|
| **Validação em dispositivos físicos (PC + Smartphone)** | Pendente bateria manual com PDFs de `1–2,5 GB`, busca cancelada, edição PDFium WASM, AcroForm, links internos, modal de senha, impressão editorial, consulta inline e `Share Target` Android/iOS. | Antes de qualquer release `v1.0` ou mudança grande no leitor. |
| **Cobertura de testes unitários adicionais** | [`scripts/verify.py`](../scripts/verify.py) + 22 suítes JS cobrem o núcleo (incluindo motor Markdown OFM e resolução de pasta de notas). Ainda sem cobertura automatizada para operações `pdf-lib` `< 250 MB` e helpers de `state.js`. *(E2E Playwright permanece adiado até estabilizar a UI.)* | Ao mexer em `pdf-adapter.js` ou após estabilizar o ciclo de humanização de UI. |
| **Validação de schema no IndexedDB** | Preferências em `localStorage` são validadas/clamped em `state.js`, mas registros lidos/gravados no IndexedDB ainda não passam por validador formal de schema. | Antes de adicionar migrações estruturais novas (ex.: categorização de documentos). |
