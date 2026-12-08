# Releaf PDF

Suíte de documentos no navegador para **ler**, **extrair páginas**, **dividir** e **juntar PDFs** com interface limpa inspirada no Linear. Todo o processamento ocorre localmente no dispositivo, sem envio de arquivos a servidores e sem etapa de build.

## Recursos

- **Leitor de PDF adaptativo (`Ler`)**:
  - Layouts **Contínuo**, **Páginas conectadas (sem margens)**, **Página única** e **2 Páginas lado a lado** (ícones monocromáticos; recolhe para coluna única em telas estreitas), com corte vertical configurável de margens superior/inferior.
  - **Busca de texto (`⌘F` / `Ctrl+F`)**: pesquisa progressiva sem diferenciação de acentos em todo o PDF, com contagem e destaque direto na página.
  - Controles de paginação em **overlay flutuante** (`Automático`, `Sempre visível` ou `Oculto`), ajuste rápido por **Largura** ou **Página inteira**, zoom até **400%** (incluindo `Ctrl + Scroll` e pinça no toque) com adaptação por página para PDFs de tamanhos mistos e troca rápida de cor do papel (**Original**, **Sépia**, **Noturno**).
  - **Retomada automática**: lembra a última página lida de cada PDF no **IndexedDB**.
  - Navegação lateral limpa dedicada a **Marcadores** (apenas entradas válidas) e **Páginas** (miniaturas com contador de anotações).
  - Em telas largas (`>= 1280px`), comentários aparecem também na margem lateral da página.
  - Em smartphones (`<= 768px`), abre por padrão em **Modo Foco** com dica rápida na 1ª abertura; toques nas bordas superior/esquerda/direita revelam painéis simplificados sob demanda.
  - Opções organizadas em seções recolhíveis (*Visualização*, *Navegação & Foco*, *Caneta & Cores*, *Reconhecimento experimental* e *Atalhos*).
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

- `web/index.html` e `web/style.css` — shell responsivo (`100dvh`) para desktop wide, tablet e smartphone.
- `web/app.js` e `web/js/` — ES Modules puros:
  - `js/state.js` e `js/utils.js`
  - `js/adapters/pdf-adapter.js` — abstração de leitura e manipulação via PDF.js e pdf-lib (pronta para futuros adaptadores como EPUB).
  - `js/reader.js`, `js/search.js`, `js/annotations.js`, `js/ink-recognizer.js`, `js/storage.js`, `js/organizer.js`, `js/joiner.js`, `js/command-palette.js`, `js/main.js`.

## Executar localmente

Como PDF.js usa um Web Worker e o app utiliza ES Modules nativos, sirva a pasta por HTTP em vez de abrir `index.html` com `file://`:

```bash
python3 -m http.server 8000 --directory web
```

Acesse <http://localhost:8000>.

## Publicar no GitHub Pages

1. Envie o repositório ao GitHub (`master` ou `main`).
2. Em **Settings → Pages**, em **Build and deployment**, selecione **GitHub Actions** — o workflow [.github/workflows/pages.yml](.github/workflows/pages.yml) publica automaticamente a pasta `web/`.
3. As bibliotecas PDF.js e pdf-lib são carregadas via CDN; os documentos permanecem exclusivamente locais no navegador do usuário.

## Limitações

- Documentos inteiros são mantidos em memória durante leitura e edição. Arquivos com 700 MiB ou mais exibem um aviso preventivo antes de abrir.
- Os níveis hierárquicos dos marcadores são achatados nos PDFs exportados devido à API de escrita do `pdf-lib`.
- PDFs protegidos por senha podem falhar ao abrir ou salvar.
