# Releaf Reader

Suíte de documentos no navegador para **ler** (**PDF**, **EPUB**, **Markdown** e **TXT**), **extrair páginas**, **dividir** e **juntar PDFs** com interface limpa inspirada no Linear. Todo o processamento ocorre localmente no dispositivo, sem envio de arquivos a servidores e sem etapa de build.

## Recursos

- **Estante Local, Ponteiros sem Duplicação e Nuvem Opcional**:
  - Tela inicial dedicada (`Estante`) com saudação autoral, pílula discreta de retomada para leituras em andamento, **guia rápido interativo** na primeira visita, capa automática (1ª página do PDF ou capa do EPUB), classificação leve (`Leitura` / `Artigo` / `Rápido`, ajustável pelo usuário), **importação de múltiplos arquivos em fila**, botão **Nova nota (`.md`/`.txt`)**, 3 modos de visualização (**Capas**, **Capas reduzidas** e **Lista em detalhes**), busca, filtro por formato e tipo, filtros rápidos (`Offline`, `Com notas`, `Editáveis`), ordenação (`Recentes`, `Título`, `Progresso`), barra de progresso, selo discreto `Lido ✓`, menu de contexto flutuante por item (`⋮` / botão direito), gaveta lateral de Configurações da Estante e modal seguro de **limpeza total de dados locais** (com atalho para backup antes).
  - **Leitura de PDFs muito grandes (> 1 GB – 4+ GB) sem travar**: motor **PDF.js 4.10.38** com cache esparso LRU de trechos (`SparseChunkedStream`), virtualização de DOM em janela, orçamento dinâmico de pixels de canvas adaptado ao dispositivo (desktop vs. smartphone), detecção de PDF escaneado e busca (`⌘F`) com progresso e botão de parada.
  - **Paridade desktop & mobile**: links clicáveis no PDF com botão **Voltar**, exibição de notas nativas do PDF, preenchimento de formulários **AcroForm**, abertura de PDFs protegidos por senha via modal em memória, rotação visual (`R`) e permanente no organizador (`90°/180°/270°`), impressão direta (`⌘P`), abertura em **múltiplas janelas** no desktop (`Abrir em nova janela` / associação de arquivos) e alternância rápida entre recentes no menu `⋮`.
  - **Proteção proativa de espaço e nuvem**: confirmação explícita antes de copiar arquivos grandes ou despejar itens antigos do cache local/nuvem, mostrando exatamente quantos arquivos e MB/GB serão liberados.
  - **Backup & Sincronização**: exportação/restauração portátil em `.json` (com mesclagem por `id` e `updatedAt`), sincronização em pasta local (`showDirectoryPicker` → `releaf-sync.json`), conectores opcionais para **Google Drive** (`drive.file` + Google Picker) e **Microsoft OneDrive** (OAuth 2.0 PKCE + Microsoft Graph `Files.Read` / `Files.ReadWrite.AppFolder`), além de **Biblioteca Compartilhada na Nuvem** (*Shared Cloud Library* com tombstones e upload retomável), com atualização automática em segundo plano enquanto conectado.
- **Leitor de Ebooks & Texto Refluxível (`EPUB`, `MD`, `TXT`)**:
  - **Leitura nativa em DOM integrado** com suporte a **EPUB** (descompactado localmente via **JSZip**, com imagens em Blob URLs, sumário EPUB3 `nav`/EPUB2 `toc.ncx` colapsável com tempo estimado por capítulo, metadados/`<dc:language>` para hifenização correta, modal **"Sobre o livro"**, MathML nativo, preservação segura de CSS editorial — alinhamentos, itálico, negrito, versalete, recuos, poemas/canções, epígrafes/cartas, capitular controlada em rolagem, listas `<dl>`, `sup`/`sub` sem quebrar entrelinha, `figure`/`figcaption` e quebras de cena ornamentais — e links internos entre capítulos), **motor dedicado de Markdown (`.md`/`.markdown`) com paridade ao Obsidian Reading View** (leitura contínua única com `outline` `H1–H6` e *scroll spy*, painel de **Propriedades** para frontmatter YAML, **13 tipos de Callouts** dobráveis/aninhados, **notas de rodapé** `[^1]` e inline `^[...]` em popover, **recolher/expandir seções** por título, destaques `==texto==`, comentários ocultos `%%...%%`, `#tags` clicáveis que filtram na busca, `[[Wikilinks]]` internos/entre notas da Estante ou de uma **pasta de notas local opcional somente leitura**, `![[Embeds]]` de transclusão interna e entre arquivos, Block IDs `^id`, tarefas estendidas `[ ]`/`[x]`/`[/]`/`[-]`/`[>]`/`[!]`/`[?]`, **syntax highlighting offline**, **matemática LaTeX via KaTeX local sob demanda**, **diagramas Mermaid locais sob demanda** com alternância Diagrama/Código e ampliação em lightbox, e blocos de código com badge + botão **Copiar**) e **Texto Puro (`.txt`)**.
  - Tipografia editorial limpa com **3 perfis rápidos** (**Romance** com formatação de diálogos por travessão/hífen/aspas, **Estudo** e **Noite**), seleção de fonte (**Literata**, **Inter**, **Atkinson Hyperlegible**, **IBM Plex Mono**), tamanho (`14–28px`), entrelinha (`1.3–2.2`), largura de coluna, espaçamento entre parágrafos, recuo de primeira linha, hifenização, guia de foco (régua de leitura), zonas de toque (`Padrão` / `Canhoto` / `Off`), rotação de página e temas de papel **Original**, **Sépia**, **Escuro** e **Noturno** (com ajuste fino de **Intensidade da letra**, atenuação e inversão opcional de diagramas claros no modo escuro).
  - Dois modos de leitura com **âncora estável de posição** (preservando o trecho ao mudar fonte, layout ou tamanho de tela): **Rolagem vertical por capítulo** (com pré-carregamento do próximo capítulo e separador editorial limpo) e **Paginação horizontal discreta em colunas** (1 gesto de trackpad = 1 página, sem cortes no meio da coluna, `Space`/`Shift+Space`, clique nas laterais, swipe no toque, cabeçalho editorial discreto *running header* e botão **`Rolagem ↕`** ao selecionar texto).
  - **Fluidez de estudo e acessibilidade**: barra de progresso global (`% do livro`) com **preview de trecho** ao arrastar (quando o capítulo já está carregado), **histórico de saltos (`Voltar` / `Alt+←`)**, tempo estimado restante **no capítulo e no livro inteiro** (compacto com toque para alternar no mobile), **Lightbox de imagens** em tela cheia (zoom por botões/scroll/duplo clique/pinça 2 dedos, pan e inversão P&B), **leitura em voz alta (TTS nativo via Web Speech API)** com mini-player, velocidade (`0.8×–2.0×`), seletor de voz, destaque de parágrafo e avanço automático de capítulo, **Tela cheia nativa (`F`)**, notas de rodapé em popover flutuante, pílula discreta de **"notas nesta pág."** no modo paginado/estreito, aba dedicada de **Favoritos (`B`)** persistidos no IndexedDB com posição exata e trecho, destaques/comentários em thread ancorados por offsets, notas na margem (`>= 1280px`), busca (`⌘F`), **impressão editorial (`⌘P`)** e exportação em **Markdown (`.md`)**.
- **Editor Leve de Markdown e Texto (`.md` / `.txt`)**:
  - **CodeMirror 6 sob demanda** (`web/vendor/optional/codemirror/codemirror.min.mjs`, zero impacto no boot) com abertura sempre em **Leitura** e alternância por `E` / `⌘E` ou ícone de documento com lápis.
  - **Live Preview estilo Obsidian (`Visual`, padrão em `.md`)** em coluna única alinhada à folha editorial do leitor (clicar na linha ou bloco revela o código Markdown; tabelas, callouts, código/Mermaid, KaTeX e frontmatter renderizam via `markdown-engine.js`), além dos modos opcionais **Código** e **Dividido** (duas telas com divisor ajustável).
  - **Amenidades ligáveis/desligáveis** (números de linha, quebra de linha, realce de sintaxe, barra flutuante de formatação e sincronizar rolagem) consolidadas no menu `⋮`, toggle unificado **Editar / Editando** (só ícone em `<= 480px`, com indicador compacto de modo edição), botão cíclico único de visualização (**Visual → Código → Dividido** com fallback em `⋮`), cursor fino de alto contraste por papel, seleção visível no Live Preview e busca/substituição (`Ctrl+F`/`Ctrl+H`).
  - **Inserção rápida (`+`) e pill flutuante em 2 estados**: menu `+` em grade **3×2** (*Formatar*, *Estrutura*, *Blocos*: negrito, itálico, tachado, destaque `==`, código, link, título, lista, numerada, tarefas, citação, divisória, bloco de código, callout, recolhível `<details>`, fórmula KaTeX, rodapé `[^n]` e wikilink `[[…]]`), adaptado ao `visualViewport` no celular; pill flutuante opt-in no padrão `.annot-dock` com estado compacto (`H`, `B`, `I`, `S`, `⋮`, `×`).
  - **Wikilinks e citações cruzadas com busca fuzzy**: digitar `[[` ou tocar em *Wikilink* abre um seletor com abas **Arquivos | Anotações** — busca fuzzy sem acentos sobre o Vault local (`.md`, `.pdf`, `.epub`, `.txt`) e Estante, e inserção de citações com link direto para a **página e destaque exatos** (`[[Doc#pN~ID|Doc, pág. N]]`, com flash visual e fallback para a página ou abertura local).
  - **Salvamento seguro (`⌘S`)**: Estante (IndexedDB), rascunho automático recuperável, **Baixar cópia**, **Salvar no arquivo original** sob demanda via `FileSystemFileHandle` (com detecção de conflito por `lastModified`), migração automática de `docKey` e re-ancoragem de anotações sem jamais apagar notas do usuário.
- **Leitor de PDF adaptativo (`Ler`)**:
  - Layouts **Contínuo**, **Páginas conectadas (sem margens)**, **Página única** e **2 Páginas lado a lado** (ícones monocromáticos; recolhe para coluna única em telas estreitas), com corte vertical configurável de margens superior/inferior.
  - **Busca de texto (`⌘F` / `Ctrl+F`)**: pesquisa progressiva sem diferenciação de acentos em todo o PDF, com contagem e destaque direto na página.
  - Controles de paginação em **overlay flutuante** (`Automático`, `Sempre visível` ou `Oculto`) com seletor de página editável, ajuste rápido por **Largura** ou **Página inteira**, zoom até **400%** (incluindo `Ctrl + Scroll` e pinça no toque) com adaptação por página para PDFs de tamanhos mistos e troca rápida de cor do papel (**Original**, **Sépia**, **Escuro** e **Noturno** com controle de intensidade da letra).
  - **Retomada automática**: lembra a última página lida de cada PDF no **IndexedDB**.
  - Barra lateral de navegação inicia recolhida (em desktop, acionada pelo botão da barra superior ou `[`; no smartphone, pela pill inferior), dedicada a **Sumário**, **Páginas** (miniaturas com contador de anotações) e **Favoritos**.
  - Em telas largas (`>= 1280px`), comentários aparecem também na margem lateral da página.
  - Interface unificada e minimalista (desktop e smartphone): barra superior customizável com auto-recolhimento suave na leitura e botão **Fixar (`Pin`)** direto na barra, busca (`⌘F`), menu **`Aa` (Aparência e leitura)** com **Aparência da página** e **Interface** (*Auto*, *Escuro*, *Claro Papel Fosco* e *Sépia*) em primeiro plano seguidos por disposição/zoom (PDF) ou paginação/fonte (livros), **Anotar** (`A`) e menu `⋮` agrupado por intenção (**Documento**, **Estante e saída**, **Utilitários PDF**, **Recentes**, **Janela e ajustes** — ocultando atalhos redundantes já visíveis na barra superior no desktop); em telas estreitas, os controles se concentram na **pill única inferior**.
  - Painel de **Preferências** unificado em 5 sanfonas equilibradas (*Tipografia e página*, *Leitura e conforto*, *Anotações e caneta* com *Desenho inteligente beta*, *Notas Markdown (.md)* contextual e *Interface e atalhos*), e drawer de **Configurações** da Estante em 4 sanfonas (*Estante e nuvem*, *Aparência*, *Armazenamento e backup*, *Notas Markdown (.md)*) com bloco de **Ajuda e referência** no rodapé.
- **Anotações, Consulta e Estudo**:
  - Seleção direta de texto com **cópia rápida** (com limpeza automática de quebras e hifenização em PDF), marca-texto, `+ Comentar`, menu contextual de leitura e **consulta inline** (tradução contextual, definição no Wiktionary e busca no documento com chips de idioma de origem por documento), além de botão na barra para ligar/desligar o menu automático de seleção.
  - Ferramentas dedicadas com cursores visuais próprios: **Texto (`V`)**, **Mão/Arrastar (`M`)**, **Destaque por área (`H`)**, **Caneta suave (`P`)**, **Formas (`S`: retângulo, elipse, linha, seta)** e **Comentário (`N`)**.
  - **Hold-to-Snap**: pause `~420ms` ao final de um traço com a caneta para ajustar automaticamente linhas, setas, retângulos, círculos ou triângulos (`⌘Z` restaura o traço original).
  - **Personalização com persistência**: paleta semântica de **5 cores padrão** (*Essencial*, *Conceito*, *Citação*, *Dúvida*, *Conexão*) expansível sob demanda até **8 cores** (`+ Adicionar cor`: *Na prática*, *Exemplo*, *Revisar*) com **cores e nomes personalizáveis** sincronizados no backup/nuvem, opacidade (alfa) do destaque, espessura e suavização de curvas Bézier da caneta.
  - **Reconhecimento automático experimental (desativado por padrão; ligável nas opções)**: converte traços desenhados em formas geométricas (retângulo, elipse, linha, seta e triângulo).
  - Salvamento automático por documento no **IndexedDB** (com migração automática do `localStorage`), **Nota geral / Fichamento** por documento, lista buscável e filtrável por tipo/cor no inspetor e exportação para **PDF anotado**, **Markdown (`.md` para Obsidian/Logseq com frontmatter YAML)** ou **Anki (`.csv`)**.
  - Acesso rápido à barra de anotações pelo botão `Anotar` (`A`) na barra superior ou na pill inferior.
- **Extrair páginas, Texto limpo e Organizador PDF**: grade responsiva de miniaturas (ou faixa horizontal opcional), seleção por clique/arraste, intervalos numéricos, seleção por capítulos, **rotação (`90°/180°/270°`)**, **reordenação (arraste/`‹`/`›`)** e **exclusão permanente de páginas** antes de exportar, **extração de texto estruturado em `.md` (com hierarquia de títulos, parágrafos costurados, listas, legendas e frontmatter YAML — sem imagens) ou `.txt`** por documento inteiro ou intervalo de páginas com barra de progresso/cancelamento, além de salto direto para o leitor.
- **Dividir PDF**: cortes manuais na grade ou faixa, divisão automática a cada *N* páginas ou por nível de marcadores, com nomes editáveis por parte.
- **Juntar PDFs**: ordenação por arraste no desktop e botões ↑/↓ no mobile.
- **Paleta de Comandos (`⌘K` / `Ctrl+K`)** e atalhos de produtividade: `F` (tela cheia), `[` (barra lateral), `]` (inspetor), `←` / `→` (páginas no leitor), `R` / `Shift+R` (rotação), `⌘P` (imprimir) e `Esc`.

## Arquitetura (`web/`)

- `web/index.html`, `web/css/` (13 folhas modulares de estilo), `web/theme-boot.js`, `web/manifest.webmanifest`, `web/sw.js`, `web/privacy.html`, `web/terms.html` e `web/onedrive-callback.html` — shell responsivo (`100dvh`) com CSP e anti-flash de tema, PWA instalável com ativação controlada do *Service Worker* e cache offline, páginas legais e callback OAuth PKCE.
- `web/vendor/` — bibliotecas locais essenciais embutidas (`pdf.min.mjs`, `pdf.worker.min.mjs`, `pdf-lib.min.js` e `jszip.min.js`) pré-cacheadas pelo `sw.js`, além de `web/vendor/optional/` (`@embedpdf/pdfium` WASM para edição de PDFs `>= 250 MB`, **KaTeX** + fontes `.woff2` para matemática LaTeX, **Mermaid** para diagramas em Markdown e **CodeMirror 6** para o editor `.md`/`.txt`), carregadas sob demanda.
- `web/icons/` — ícones SVG, PNG, `maskable` e pacotes `.ico` multi-resolução para Windows (app + associação de arquivos `.pdf`, `.epub`, `.md`, `.txt`) com a logo unificada de folha/pena.
- `web/docs/` — **Manual de Ajuda interativo offline** em Markdown (12 arquivos pré-cacheados pelo `sw.js`, com índice sanfona em [`manual.md`](web/docs/manual.md), guia rápido, guias de pasta de notas, nuvem e perguntas frequentes).
- `docs/` — documentação viva do projeto ([`UX_PHILOSOPHY.md`](docs/UX_PHILOSOPHY.md), [`ARCHITECTURE.md`](docs/ARCHITECTURE.md) e [`ROADMAP.md`](docs/ROADMAP.md)).
- `web/app.js` e `web/js/` — ES Modules puros:
  - `js/state.js`, `js/utils.js` e `js/vendor-loader.js`
  - `js/adapters/pdf-adapter.js`, `js/adapters/ebook-adapter.js` e `js/adapters/markdown-adapter.js` — abstrações de leitura para PDF (PDF.js 4.x, pdf-lib e escalonamento PDFium), livros refluxíveis (`EPUB` via JSZip e `TXT`) e Markdown dedicado (OFM/Obsidian).
  - `js/markdown-engine.js`, `js/markdown-highlight.js`, `js/markdown-live-preview.js`, `js/markdown-vault.js`, `js/text-editor.js` e `js/editor-reanchor.js` — motor puro Obsidian-Flavored Markdown, syntax highlighter offline, extensão Live Preview para CodeMirror 6, resolvedor opcional de pasta de notas local, controlador do editor `.md`/`.txt` e re-ancoragem de anotações.
  - `js/pdfium-editor.js` e `js/pdfium-worker.js` — extração, divisão e exportação leve de páginas anotadas em PDFs grandes (`>= 250 MB` até `4 GB`) via PDFium WASM.
  - `js/sources.js`, `js/gdrive-source.js`, `js/onedrive-source.js`, `js/cloud-sync.js` — ponteiros locais (`FileSystemFileHandle`), pasta sincronizada, Google Drive (`drive.file` + Picker), Microsoft OneDrive (PKCE + Graph) e sincronização da biblioteca na nuvem.
  - `js/storage.js` (`storage-db.js`, `storage-backup.js`, `storage-zip.js`) — fachada de persistência IndexedDB, motor de merge/backup/sync e pacotes ZIP.
  - `js/library.js` (`library-query.js`, `library-render.js`, `library-storage.js`) e `js/shelf-policy.js` — Estante local, filtros/simulação de cache, renderização de cards/menus e ciclos offline/nuvem.
  - `js/reader.js`, `js/reflow-reader.js` (`reflow-metrics.js`, `reflow-events.js`, `reflow-markdown.js`, `reflow-annotations.js`), `js/tts-reader.js`, `js/pdf-touch-select.js`, `js/pdf-text-layout.js`, `js/read-context-menu.js`, `js/selection-lookup.js` e `js/search.js` — leitores PDF e reflutáveis, TTS, seleção e busca.
  - `js/annotations.js` (`annot-drawing.js`, `annot-selection.js`, `annot-popovers.js`, `annot-inspector.js`), `js/annot-geometry.js`, `js/annot-renderer.js`, `js/bookmarks.js`, `js/exporters.js` e `js/ink-recognizer.js` — anotações, traços/formas, seleção, threads de comentários, inspetor e exportadores.
  - `js/main.js` (`app-appearance.js`, `app-chrome.js`, `app-commands.js`, `app-events.js`, `app-guides.js`, `app-modals.js`, `app-print-export.js`), `js/pwa-lifecycle.js`, `js/sidebar-nav.js`, `js/cloud-ui.js`, `js/tooltip.js`, `js/organizer.js`, `js/joiner.js` e `js/command-palette.js` — orquestrador modular, eventos globais, aparência, chrome de leitura, paleta `⌘K`, modais e impressão/exportação.

## Executar localmente

Como PDF.js usa um Web Worker e o app utiliza ES Modules nativos, sirva a pasta por HTTP em vez de abrir `index.html` com `file://`:

```bash
python3 -m http.server 8000 --directory web
```

Acesse <http://localhost:8000>.

### Verificação rápida

Antes de commitar alterações, execute a checagem automatizada (Service Worker, módulos ES, IDs DOM, CSS, manifesto PWA, smoke test HTTP e testes unitários JS em `scripts/tests/` quando o Node.js estiver disponível):

```bash
python3 scripts/verify.py --require-js-tests
```

*(Use `--no-js-tests` para rodar apenas as checagens em Python puro.)*

### Política de versionamento do cache (`web/sw.js`)

O cache da casca (`SHELL_CACHE`) segue numeração SemVer (`releaf-shell-vMAJOR.MINOR.PATCH`):

| Tipo de alteração | Incremento | Exemplos |
|---|---|---|
| Correção de bug, ajuste de estilo, texto ou ícone | `PATCH` (`v0.1.x`) | Correção de zoom, ajuste de rótulo ou layout |
| Nova funcionalidade, novo controle ou redesenho de fluxo | `MINOR` (`v0.x.0`) | Novo leitor, reorganização da UI mobile, alteração em `SHELL_ASSETS` |
| Lançamento ou quebra de compatibilidade de cache/storage | `MAJOR` (`vx.0.0`) | Release `v1.0.0` ou migração incompatível no `sw.js` |
| Apenas documentação, roadmap ou scripts de verificação | Sem bump | Edições somente em `README.md`, `docs/`, `scripts/` |

Incrementa-se `SHELL_CACHE` uma única vez por entrega que altere arquivos em `web/`, e `VENDOR_CACHE` somente quando houver alteração em `web/vendor/`.

## Publicar no GitHub Pages

1. Envie o repositório ao GitHub (`master` ou `main`).
2. Em **Settings → Pages**, em **Build and deployment**, selecione **GitHub Actions** — o workflow [.github/workflows/pages.yml](.github/workflows/pages.yml) publica automaticamente a pasta `web/`.
3. As bibliotecas PDF.js, pdf-lib e JSZip estão embutidas localmente em `web/vendor/` e em cache pelo `sw.js`, garantindo uso offline após o primeiro acesso; os documentos permanecem exclusivamente locais no navegador do usuário.

## Limitações

- PDFs `> 8 MB` são lidos sob demanda por faixas de bytes com cache LRU esparso (suportando leitura fluida de múltiplos gigabytes com RAM estável). Operações estruturais (`Extrair`, `Dividir`, `Exportar apenas páginas anotadas`) escalam automaticamente para o motor **PDFium WASM** em arquivos `>= 250 MB` (até `4 GB` devido ao endereçamento 32-bit do WASM); já **Juntar PDFs** e a regravação completa de PDFs anotados permanecem limitados a arquivos menores (`<= 450 MB` na junção / `< 250 MB` na regravação completa).
- EPUBs descompactam capítulos e imagens sob demanda em cache LRU.
- PDFs protegidos por senha podem ser abertos via modal de senha em memória; a regravação/edição estrutural de PDFs criptografados ainda pode ser limitada pelo navegador/`pdf-lib`.
