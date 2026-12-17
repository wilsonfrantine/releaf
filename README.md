# Releaf Reader

Suíte de documentos no navegador para **ler** (**PDF**, **EPUB**, **Markdown** e **TXT**), **extrair páginas**, **dividir** e **juntar PDFs** com interface limpa inspirada no Linear. Todo o processamento ocorre localmente no dispositivo, sem envio de arquivos a servidores e sem etapa de build.

## Recursos

- **Estante Local, Ponteiros sem Duplicação e Nuvem Opcional**:
  - Tela inicial dedicada (`Estante`) com capa automática (1ª página do PDF ou capa do EPUB), busca, filtro por formato, barra de progresso, menu de contexto flutuante por livro (`⋮` / botão direito) e gaveta lateral de Configurações da Estante.
  - **Leitura de PDFs muito grandes (> 1 GB – 4+ GB) sem travar**: motor **PDF.js 4.10.38** com cache esparso LRU de trechos (`SparseChunkedStream`), virtualização de DOM em janela, orçamento dinâmico de pixels de canvas adaptado ao dispositivo (desktop vs. smartphone), detecção de PDF escaneado e busca (`⌘F`) com progresso e botão de parada.
  - **Paridade desktop & mobile**: links clicáveis no PDF com botão **Voltar**, exibição de notas nativas do PDF, preenchimento de formulários **AcroForm**, rotação visual (`R`), impressão direta (`⌘P`), abertura em **múltiplas janelas** no desktop (`Abrir em nova janela` / associação de arquivos) e alternância rápida entre recentes no menu `⋮`.
  - **Proteção proativa de espaço e nuvem**: confirmação explícita antes de copiar arquivos grandes ou despejar itens antigos do cache local/nuvem, mostrando exatamente quantos arquivos e MB/GB serão liberados.
  - **Backup & Sincronização**: exportação/restauração portátil em `.json` (com mesclagem por `id` e `updatedAt`), sincronização em pasta local (`showDirectoryPicker` → `releaf-sync.json`), conectores opcionais para **Google Drive** (`drive.file` + Google Picker) e **Microsoft OneDrive** (OAuth 2.0 PKCE + Microsoft Graph `Files.Read` / `Files.ReadWrite.AppFolder`), além de **Biblioteca Compartilhada na Nuvem** (*Shared Cloud Library* com tombstones e upload retomável), com atualização automática em segundo plano enquanto conectado.
- **Leitor de Ebooks & Texto Refluxível (`EPUB`, `MD`, `TXT`)**:
  - Leitura nativa em DOM integrado com suporte a **EPUB** (descompactado localmente via **JSZip**, com imagens em Blob URLs, sumário EPUB3 `nav`/EPUB2 `toc.ncx` e links internos entre capítulos), **Markdown (`.md`/`.markdown`)** e **Texto Puro (`.txt`)**.
  - Tipografia editorial limpa com seleção de fonte (**Literata**, **Inter**, **Atkinson Hyperlegible**, **IBM Plex Mono**), tamanho (`14–28px`), entrelinha (`1.3–2.2`), largura de coluna, alinhamento, rotação de página e temas de papel **Original**, **Sépia**, **Escuro** e **Noturno** (com ajuste fino de **Intensidade da letra**).
  - Dois modos de leitura: **Rolagem vertical por capítulo** (com quebras virtuais de página configuráveis) e **Paginação horizontal em colunas** com folha de abertura centralizada, clique nas laterais, swipe no toque e scroll do mouse virando páginas.
  - **Fluidez de estudo**: barra de progresso global (`% do livro`) + tempo estimado restante no capítulo, notas de rodapé em popover flutuante, aba dedicada de **Favoritos (`B`)** persistidos no IndexedDB, destaques/comentários em thread com data/hora ancorados por offsets, notas na margem (`>= 1280px`), busca (`⌘F`) e exportação em **Markdown (`.md`)**.
- **Leitor de PDF adaptativo (`Ler`)**:
  - Layouts **Contínuo**, **Páginas conectadas (sem margens)**, **Página única** e **2 Páginas lado a lado** (ícones monocromáticos; recolhe para coluna única em telas estreitas), com corte vertical configurável de margens superior/inferior.
  - **Busca de texto (`⌘F` / `Ctrl+F`)**: pesquisa progressiva sem diferenciação de acentos em todo o PDF, com contagem e destaque direto na página.
  - Controles de paginação em **overlay flutuante** (`Automático`, `Sempre visível` ou `Oculto`) com seletor de página editável, ajuste rápido por **Largura** ou **Página inteira**, zoom até **400%** (incluindo `Ctrl + Scroll` e pinça no toque) com adaptação por página para PDFs de tamanhos mistos e troca rápida de cor do papel (**Original**, **Sépia**, **Escuro** e **Noturno** com controle de intensidade da letra).
  - **Retomada automática**: lembra a última página lida de cada PDF no **IndexedDB**.
  - Barra lateral de navegação inicia recolhida (em desktop, acionada pelo botão da barra superior ou `[`; no smartphone, pela pill inferior), dedicada a **Sumário**, **Páginas** (miniaturas com contador de anotações) e **Favoritos**.
  - Em telas largas (`>= 1280px`), comentários aparecem também na margem lateral da página.
  - Interface unificada e minimalista (desktop e smartphone): barra superior com auto-recolhimento suave na leitura e botão **Fixar (`Pin`)** direto na barra, busca (`⌘F`), menu **`Aa` (Aparência e leitura)** com **Aparência da página** e **Interface** em primeiro plano seguidos por disposição/zoom (PDF) ou paginação/fonte (livros), **Anotar** (`A`) e menu `⋮` **Opções** (Favoritar posição, fixar barra, imprimir `⌘P`, **Exportar PDF com anotações**, **Exportar notas `.md`**, recentes, utilitários PDF e preferências avançadas); em telas estreitas, os controles se concentram na **pill única inferior**.
  - Painel de opções enxuto sem duplicatas, organizado por contexto (*Tipografia* para livros, *Caneta & Cores*, *Ajustes avançados* com tema da interface/corte/reconhecimento e *Atalhos*).
- **Anotações e Comentários de estudo**:
  - Seleção direta de texto com **cópia rápida**, marca-texto e `+ Comentar`, além de botão na barra para ligar/desligar o menu automático de seleção durante a leitura.
  - Ferramentas dedicadas com cursores visuais próprios: **Texto (`V`)**, **Mão/Arrastar (`M`)**, **Destaque por área (`H`)**, **Caneta suave (`P`)**, **Formas (`S`: retângulo, elipse, linha, seta)** e **Comentário (`N`)**.
  - **Hold-to-Snap**: pause `~420ms` ao final de um traço com a caneta para ajustar automaticamente linhas, setas, retângulos, círculos ou triângulos (`⌘Z` restaura o traço original).
  - **Personalização com persistência**: escolha livre das 5 cores da paleta, opacidade (alfa) do destaque, espessura e suavização de curvas Bézier da caneta.
  - **Reconhecimento automático experimental (desativado por padrão; ligável por categoria nas opções)**: converte traços desenhados em formas geométricas, números (`0–9`) e letras (`A–Z`).
  - Salvamento automático por documento no **IndexedDB** (com migração automática do `localStorage`), lista filtrável no inspetor e exportação para **PDF anotado** ou **Markdown (`.md`)**.
  - Acesso rápido à barra de anotações pelo botão `Anotar` (`A`) na barra superior ou na pill inferior.
- **Extrair páginas**: grade responsiva de miniaturas (ou faixa horizontal opcional), seleção por clique/arraste, intervalos numéricos, seleção por capítulos ou salto direto para o leitor.
- **Dividir PDF**: cortes manuais na grade ou faixa, divisão automática a cada *N* páginas ou por nível de marcadores, com nomes editáveis por parte.
- **Juntar PDFs**: ordenação por arraste no desktop e botões ↑/↓ no mobile.
- **Paleta de Comandos (`⌘K` / `Ctrl+K`)** e atalhos de produtividade: `[` (barra lateral), `]` (inspetor), `←` / `→` (páginas no leitor), `R` / `Shift+R` (rotação), `⌘P` (imprimir) e `Esc`.

## Arquitetura (`web/`)

- `web/index.html`, `web/style.css`, `web/manifest.webmanifest`, `web/sw.js`, `web/privacy.html`, `web/terms.html` e `web/onedrive-callback.html` — shell responsivo (`100dvh`), PWA instalável com cache offline (*Service Worker*), páginas legais e callback OAuth PKCE.
- `web/vendor/` — bibliotecas locais essenciais embutidas (`pdf.min.mjs`, `pdf.worker.min.mjs`, `pdf-lib.min.js` e `jszip.min.js`) pré-cacheadas pelo `sw.js`, além de `web/vendor/optional/` (`@embedpdf/pdfium` WASM) carregada sob demanda apenas para edição de PDFs `>= 250 MB`.
- `web/icons/` — ícones SVG, PNG e `maskable` do Releaf Reader.
- `web/app.js` e `web/js/` — ES Modules puros:
  - `js/state.js`, `js/utils.js` e `js/vendor-loader.js`
  - `js/adapters/pdf-adapter.js` e `js/adapters/ebook-adapter.js` — abstrações de leitura para PDF (PDF.js 4.x, pdf-lib e escalonamento PDFium) e livros refluxíveis (`EPUB` via JSZip, `MD` e `TXT`).
  - `js/pdfium-editor.js` e `js/pdfium-worker.js` — extração, divisão e exportação leve de páginas anotadas em PDFs grandes (`>= 250 MB` até `4 GB`) via PDFium WASM.
  - `js/sources.js`, `js/gdrive-source.js`, `js/onedrive-source.js`, `js/cloud-sync.js` — ponteiros locais (`FileSystemFileHandle`), pasta sincronizada, Google Drive (`drive.file` + Picker), Microsoft OneDrive (PKCE + Graph) e sincronização da biblioteca na nuvem.
  - `js/reader.js`, `js/reflow-reader.js`, `js/pdf-touch-select.js`, `js/library.js`, `js/search.js`, `js/annotations.js`, `js/bookmarks.js`, `js/exporters.js`, `js/ink-recognizer.js`, `js/storage.js`, `js/tooltip.js`, `js/organizer.js`, `js/joiner.js`, `js/command-palette.js`, `js/main.js`.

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
| Apenas documentação, roadmap ou scripts de verificação | Sem bump | Edições somente em `README.md`, `ROADMAP.md`, `scripts/` |

Incrementa-se `SHELL_CACHE` uma única vez por entrega que altere arquivos em `web/`, e `VENDOR_CACHE` somente quando houver alteração em `web/vendor/`.

## Publicar no GitHub Pages

1. Envie o repositório ao GitHub (`master` ou `main`).
2. Em **Settings → Pages**, em **Build and deployment**, selecione **GitHub Actions** — o workflow [.github/workflows/pages.yml](.github/workflows/pages.yml) publica automaticamente a pasta `web/`.
3. As bibliotecas PDF.js, pdf-lib e JSZip estão embutidas localmente em `web/vendor/` e em cache pelo `sw.js`, garantindo uso offline após o primeiro acesso; os documentos permanecem exclusivamente locais no navegador do usuário.

## Limitações

- PDFs `> 8 MB` são lidos sob demanda por faixas de bytes com cache LRU esparso (suportando leitura fluida de múltiplos gigabytes com RAM estável). Operações estruturais (`Extrair`, `Dividir`, `Exportar apenas páginas anotadas`) escalam automaticamente para o motor **PDFium WASM** em arquivos `>= 250 MB` (até `4 GB` devido ao endereçamento 32-bit do WASM); já **Juntar PDFs** e a regravação completa de PDFs anotados permanecem limitados a arquivos menores (`<= 450 MB` na junção / `< 250 MB` na regravação completa).
- EPUBs descompactam capítulos e imagens sob demanda em cache LRU.
- PDFs protegidos por senha podem falhar ao abrir ou salvar.
