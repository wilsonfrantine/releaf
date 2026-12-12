# Releaf Reader

Suíte de documentos no navegador para **ler** (**PDF**, **EPUB**, **Markdown** e **TXT**), **extrair páginas**, **dividir** e **juntar PDFs** com interface limpa inspirada no Linear. Todo o processamento ocorre localmente no dispositivo, sem envio de arquivos a servidores e sem etapa de build.

## Recursos

- **Biblioteca Local ("Retomar")**:
  - Página dedicada (`Biblioteca`) acessível pelo menu ou tela inicial (com seção *Retomar* colapsável e persistência), capa automática (da 1ª página do PDF ou capa do EPUB) e barra de progresso.
  - Salvamento automático offline no **IndexedDB** para ebooks (`EPUB`, `MD`, `TXT`) e PDFs até **10 MB** (limite configurável: Manual, `5`, `10`, `25`, `50` ou `100 MB`) dentro do teto agregado de `250 MB` automáticos, além de opção manual *"Guardar na biblioteca offline"* para PDFs maiores e botão de limpeza com confirmação e preservação das anotações.
- **Leitor de Ebooks & Texto Refluxível (`EPUB`, `MD`, `TXT`)**:
  - Leitura nativa em DOM integrado com suporte a **EPUB** (descompactado localmente via **JSZip**, com imagens em Blob URLs, sumário EPUB3 `nav`/EPUB2 `toc.ncx` e links internos entre capítulos), **Markdown (`.md`/`.markdown`)** e **Texto Puro (`.txt`)**.
  - Tipografia editorial limpa com seleção de fonte (**Literata**, **Inter**, **Atkinson Hyperlegible**, **IBM Plex Mono**), tamanho (`14–28px`, inclusive no Modo Foco), entrelinha (`1.3–2.2`), largura de coluna, alinhamento e temas **Original**, **Sépia** e **Noturno**.
  - Dois modos de leitura: **Rolagem vertical por capítulo** (com quebras virtuais de página configuráveis) e **Paginação horizontal em colunas** com folha de abertura centralizada, clique nas laterais, swipe no toque e scroll do mouse virando páginas.
  - **Fluidez de estudo**: barra de progresso global (`% do livro`) + tempo estimado restante no capítulo, notas de rodapé em popover flutuante, aba dedicada de **Favoritos (`B`)** persistidos no IndexedDB, destaques/comentários em thread com data/hora ancorados por offsets, notas na margem (`>= 1280px`), busca (`⌘F`) e exportação em **Markdown (`.md`)**.
- **Leitor de PDF adaptativo (`Ler`)**:
  - Layouts **Contínuo**, **Páginas conectadas (sem margens)**, **Página única** e **2 Páginas lado a lado** (ícones monocromáticos; recolhe para coluna única em telas estreitas), com corte vertical configurável de margens superior/inferior.
  - **Busca de texto (`⌘F` / `Ctrl+F`)**: pesquisa progressiva sem diferenciação de acentos em todo o PDF, com contagem e destaque direto na página.
  - Controles de paginação em **overlay flutuante** (`Automático`, `Sempre visível` ou `Oculto`), ajuste rápido por **Largura** ou **Página inteira**, zoom até **400%** (incluindo `Ctrl + Scroll` e pinça no toque) com adaptação por página para PDFs de tamanhos mistos e troca rápida de cor do papel (**Original**, **Sépia**, **Noturno**).
  - **Retomada automática**: lembra a última página lida de cada PDF no **IndexedDB**.
  - Barra lateral de navegação inicia recolhida (em desktop fora do Modo Foco, acionada por uma alça singela próxima ao topo; no smartphone e no Modo Foco, direto pela pill inferior), dedicada a **Sumário**, **Páginas** (miniaturas com contador de anotações) e **Favoritos**.
  - Em telas largas (`>= 1280px`), comentários aparecem também na margem lateral da página.
  - Interface unificada em 2 níveis (desktop e smartphone): barra superior limpa com auto-recolhimento na leitura e acesso rápido à busca, **Visualização** (ícone de olho com **Aparência da página** Original/Sépia/Noturno em primeiro plano, seguida por disposição/zoom no PDF ou paginação/fonte em livros), **Anotar** e menu `⋮` **Opções** (Modo foco, Favoritar posição e Configurações); no mobile e no Modo Foco, os controles se concentram na **pill única inferior**, que ao ser ocultada exibe uma barra translúcida discreta de 3px.
  - Painel de opções enxuto sem duplicatas, organizado por contexto (*Tipografia* para livros, *Caneta & Cores*, *Ajustes avançados* com tema da interface/corte/reconhecimento e *Atalhos*).
- **Anotações e Comentários de estudo**:
  - Seleção direta de texto com **cópia rápida**, marca-texto e `+ Comentar`, além de botão na barra para ligar/desligar o menu automático de seleção durante a leitura.
  - Ferramentas dedicadas com cursores visuais próprios: **Texto (`V`)**, **Mão/Arrastar (`M`)**, **Destaque por área (`H`)**, **Caneta suave (`P`)**, **Formas (`S`: retângulo, elipse, linha, seta)** e **Comentário (`N`)**.
  - **Hold-to-Snap**: pause `~420ms` ao final de um traço com a caneta para ajustar automaticamente linhas, setas, retângulos, círculos ou triângulos (`⌘Z` restaura o traço original).
  - **Personalização com persistência**: escolha livre das 5 cores da paleta, opacidade (alfa) do destaque, espessura e suavização de curvas Bézier da caneta.
  - **Reconhecimento automático experimental (desativado por padrão; ligável por categoria nas opções)**: converte traços desenhados em formas geométricas, números (`0–9`) e letras (`A–Z`).
  - Salvamento automático por documento no **IndexedDB** (com migração automática do `localStorage`), lista filtrável no inspetor e exportação para **PDF anotado** ou **Markdown (`.md`)**.
  - Acesso rápido à barra de anotações mesmo dentro do **Modo Foco** pelo botão flutuante `Anotar` (`A`).
- **Extrair páginas**: grade responsiva de miniaturas (ou faixa horizontal opcional), seleção por clique/arraste, intervalos numéricos, seleção por capítulos ou salto direto para o leitor.
- **Dividir PDF**: cortes manuais na grade ou faixa, divisão automática a cada *N* páginas ou por nível de marcadores, com nomes editáveis por parte.
- **Juntar PDFs**: ordenação por arraste no desktop e botões ↑/↓ no mobile.
- **Modo Foco (`F`)** e **Paleta de Comandos (`⌘K` / `Ctrl+K`)**: atalhos `[` (barra lateral), `]` (inspetor), `←` / `→` (páginas no leitor) e `Esc`.

## Arquitetura (`web/`)

- `web/index.html`, `web/style.css`, `web/manifest.webmanifest` e `web/sw.js` — shell responsivo (`100dvh`) e PWA instalável com cache offline (*Service Worker*).
- `web/vendor/` — bibliotecas locais embutidas (`pdf.min.js`, `pdf.worker.min.js`, `pdf-lib.min.js` e `jszip.min.js`) para leitura e edição 100% offline.
- `web/icons/` — ícones SVG, PNG e `maskable` do Releaf Reader.
- `web/app.js` e `web/js/` — ES Modules puros:
  - `js/state.js` e `js/utils.js`
  - `js/adapters/pdf-adapter.js` e `js/adapters/ebook-adapter.js` — abstrações de leitura para PDF (PDF.js e pdf-lib) e livros refluxíveis (`EPUB` via JSZip, `MD` e `TXT`).
  - `js/reader.js`, `js/reflow-reader.js`, `js/library.js`, `js/search.js`, `js/annotations.js`, `js/bookmarks.js`, `js/exporters.js`, `js/ink-recognizer.js`, `js/storage.js`, `js/tooltip.js`, `js/organizer.js`, `js/joiner.js`, `js/command-palette.js`, `js/main.js`.

## Executar localmente

Como PDF.js usa um Web Worker e o app utiliza ES Modules nativos, sirva a pasta por HTTP em vez de abrir `index.html` com `file://`:

```bash
python3 -m http.server 8000 --directory web
```

Acesse <http://localhost:8000>.

### Verificação rápida

Antes de commitar alterações, execute a checagem automatizada (Service Worker, módulos ES, IDs DOM, CSS, manifesto PWA e smoke test HTTP):

```bash
python3 scripts/verify.py
```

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

- PDFs maiores que `8 MB` são lidos sob demanda por faixas de bytes (`FileRangeTransport`), e EPUBs descompactam capítulos e imagens sob demanda em cache LRU; operações de edição (`pdf-lib`) ainda processam o arquivo inteiro em memória e arquivos com `700 MiB` ou mais exibem um aviso preventivo antes de abrir.
- Os níveis hierárquicos dos marcadores são achatados nos PDFs exportados devido à API de escrita do `pdf-lib`.
- PDFs protegidos por senha podem falhar ao abrir ou salvar.
