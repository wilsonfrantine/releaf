# Roadmap & Backlog — Releaf Reader

> **Único ponto de verdade para o futuro do projeto.**
> Para o estado técnico atual e decisões consolidadas, veja [ARCHITECTURE.md](ARCHITECTURE.md). Para diretrizes de UX e linguagem, veja [UX_PHILOSOPHY.md](UX_PHILOSOPHY.md).

---

## Princípios de Evolução

1. **Confiabilidade antes de expansão**: polir o núcleo antes de abrir novos módulos.
2. **Necessidade real antes de especulação**: recursos nascem do uso cotidiano.
3. **Respeito ao formato e ao contexto**: PDF, EPUB, Markdown e TXT — bem como livros longos vs. documentos utilitários — têm naturezas distintas.
4. **Local-first e interoperável**: sem conta obrigatória, preferindo formatos abertos (`.md`, `.csv`, `.json`, `.pdf`).
5. **Complexidade progressiva**: recursos avançados nunca podem atrapalhar a leitura simples.

---

## 1. Próximos Ciclos (Priorizados)

### Ciclo A — Humanização da Experiência (`v0.20.2`–`v0.21.0`, concluído)
- [x] **Revisão de microcopy e erros**: `friendlyErrorMessage` / `reportFriendlyError` em `utils.js`, eliminação de jargões técnicos e `err.message` cru.
- [x] **Modal próprio de reset total**: substituição de `window.confirm` por modal com resumo real de impacto + botão *"Fazer backup antes"*.
- [x] **Estados vazios acionáveis**: botão *"Limpar filtros"* (Estante e Anotações), convites acolhedores e **Guia rápido interativo** na primeira visita.
- [x] **Continuidade, transparência e enxugamento de menus**: banner de status na Nuvem, barra da Estante limpa, card *"Continuar lendo"* com saudação, modal **"Exportar e compartilhar…"**, cartão/banner discreto de conclusão (100%) e selo *"Lido ✓"*.

### Ciclo B — Sondagem e Categorização Leve de Documentos (`v0.21.0`–`v0.32.0`, concluído)
- [x] **Classificação 100% local e editável (`reading` / `document`)**: heurística `classifyDocumentProfile` + override manual no menu do card na Estante (`docCategory` / `docCategorySource`), protegendo boletos, recibos e PDFs curtos de rituais de leitura longa.
- [x] **Evolução (`v0.32.0`)**: categoria `article` (Artigo/Estudo), seletor segmentado `Leitura / Artigo / Rápido` no menu do card e filtro por tipo (`Todos / Leituras / Artigos / Rápidos`) na barra da Estante.

### Ciclo F — Estante Ativa, Recentes e Sugestão (`v0.23.0`–`v0.25.0`)
Recentes é uma lista de memória (por `lastOpenedAt`); a Estante guarda só o que o usuário escolheu (`inShelf`). Um item pode estar nos dois lugares.
- [x] **Etapa 1 — Dados (`v0.23.0`)**: política pura em `web/js/shelf-policy.js` (`inShelf` + `inShelfUpdatedAt`, registros legados = guardados), sincronização pela mudança mais recente (inclui `docCategory` escolhida pelo usuário), envio automático à nuvem só para a estante, despejo de cópias offline priorizando itens fora da estante (com aviso), promoção automática ao anotar/fichar/fixar offline (com *Desfazer*) e expiração de Recentes (30 itens / 60 dias, sem tombstone). Preferência `showRecents` **desligada por padrão** até a Etapa 2.
- [x] **Etapa 2 — Interface (`v0.24.0`)**: botão `Recentes` na barra da estante abrindo lista compacta (~10 miniaturas com ação *Guardar*), preservando o silêncio visual e a pílula *Continuar*; Estante só com itens guardados; busca em duas seções; *Tirar da estante* devolve aos Recentes (apagar é ação separada); opção nas configurações para voltar ao modo clássico; `showRecents` ligado por padrão.
- [x] **Etapa 3 — Sugestão Camada 1 (`v0.25.0`)**: `scoreShelfCandidate` (nome, tamanho, páginas, sumário, formato) com nota e motivos; aviso de um item por vez na home (*Guardar* / *Agora não*) e ação fixa no menu `⋮` do leitor.
- [x] **Etapa 4 — Abas Expansíveis e Continuidade Implícita (`v0.31.0`)**: transição do popover de Recentes para o trilho cápsula de abas expansíveis (`Estante` | `Recentes`, preparado para futura aba `Descobrir` via `LIB_TABS`), alinhado na barra de busca/filtros com expansão suave no hover/foco (rótulos visíveis em touch). A aba `Recentes` compartilha busca, filtros e visualização com a `Estante`, com botão *Guardar* inline nos itens fora da estante. Remoção da pílula redundante *Continuar* em favor da continuidade implícita com destaque sutil e selo *Lendo* no livro em andamento mais recente.
- [ ] **Futuro — Camada 2**: inspeção local de trechos do texto (~4 mil caracteres, em ociosidade, uma vez por item, ignorando EPUB e PDF escaneado). A Camada 3 (online/micro-LLM) foi **descartada** por ora.

### Ciclo H — Sugestões de Leitura e Domínio Público (Aba Descobrir, futuro)
> Evolução natural do trilho expansível `.shelf-tabs` (`LIB_TABS`) criado em `v0.31.0`, mantendo a barra limpa com expansão no hover/seleção.

- [ ] **3ª aba expansível (`discover` / "Descobrir")**: integrada ao mesmo `role="tablist"` e navegação por teclado de `Estante` e `Recentes`, exibida sem poluir a linha principal.
- [ ] **Política 100% opt-in e sob demanda**: zero requisições externas automáticas; exige consentimento explícito do usuário (mesmo padrão do Dicionário/Tradução) e nunca exibe feeds algorítmicos, anúncios ou contas obrigatórias.
- [ ] **Fontes abertas planejadas**:
  - **Project Gutenberg** via API aberta **Gutendex** (filtros por idioma `pt`/`en`/`es` e tema).
  - **Standard Ebooks** (catálogo OPDS/Atom de edições cuidadas).
  - **Domínio Público em Português** (curadoria estática leve de clássicos lusófonos + acervos abertos).
  - **Open Library / Internet Archive** (consulta opcional por autor, título ou assunto).
- [ ] **Fluxo de abertura e salvamento**: download direto de `.epub` para o dispositivo (entrando em *Recentes* ou *Estante* conforme a preferência do usuário), com fallback seguro para link oficial quando a fonte não liberar CORS direto no navegador (mantendo arquitetura zero backend).

### Ciclo C — Leitor Dedicado de Markdown (Obsidian Reading View)
- [x] **Fase 1 (`v0.29.0`) — Motor dedicado OFM + KaTeX local sob demanda**:
  - `web/js/markdown-engine.js`, `web/js/markdown-highlight.js` e `web/js/adapters/markdown-adapter.js` com leitura contínua única, `outline` `H1–H6` e *scroll spy*.
  - Frontmatter YAML (*Propriedades*), 13 tipos de Callouts (dobráveis `+`/`-` e aninhados), notas de rodapé `[^1]` e inline `^[...]` em popover, folding de seções por título (com auto-expansão em busca/âncora/anotação), highlights `==...==`, comentários `%%...%%`, `#tags` clicáveis, `[[Wikilinks]]` internos/entre notas da Estante, `![[Embeds]]` internos e Block IDs `^id`, tarefas estendidas, syntax highlighting offline, matemática LaTeX via **KaTeX** em `web/vendor/optional/katex/` e preferências isoladas (`markdownPrefs`).
- [x] **Fase 2 (`v0.30.0`) — Mermaid local + Pasta de notas local opcional (somente leitura)**:
  - Mermaid autônomo sob demanda em `web/vendor/optional/mermaid/mermaid.min.js` renderizando blocos ` ```mermaid ` adaptados ao papel (`original`, `sepia`, `dark`, `night`), com alternância Diagrama/Código, ampliação no Lightbox e fallback seguro em caso de erro.
  - Módulo `web/js/markdown-vault.js` com vínculo opcional de pasta local (`showDirectoryPicker`, somente leitura) em *Preferências → Markdown*, resolvendo imagens relativas (`![]()` / `![[img.png]]`), `[[Wikilinks]]`, links relativos `.md`, transclusão `![[Nota#Seção]]` / `![[Nota#^bloco]]` (tanto da pasta quanto da Estante como fallback) e abertura rápida pela Paleta de Comandos (`⌘K`).

### Ciclo F — Editor Leve de Markdown e Texto (`.md` / `.txt`, `v0.35.0`, concluído)
> Diretriz: manter o Releaf como **leitor em primeiro lugar**, sem inflar o app para virar um clone do Obsidian/VS Code. Reaproveita `markdown-engine.js`, `markdown-vault.js`, `sources.js` e `storage.js`.

- [x] **Fase 1 (`v0.35.0`) — Escrita editorial + Live Preview estilo Obsidian + persistência na Estante / download**:
  - Alternância **Leitura ↔ Edição** (`E` / `⌘E`, ícone documento+lápis, selo **Modo edição** na barra superior fixa, botão dedicado **Leitura** e menu `⋮` contextual exclusivo para edição).
  - Modo padrão **Visual** (Live Preview estilo Obsidian em coluna única usando a mesma folha editorial `--rf-*`/`--md-*` do modo leitura: clicar na linha ou bloco revela o código Markdown; blocos multilinha como frontmatter, código/Mermaid, `$$` KaTeX, callouts e tabelas renderizam via `markdown-engine.js`), além dos modos opcionais **Código** e **Dividido** (duas telas com divisor ajustável e sincronização de rolagem).
  - Cursor largo estilo terminal, 5 opções ligáveis/desligáveis (números de linha, quebra de linha, realce de sintaxe, barra de formatação e sincronizar rolagem) espelhadas no popover do editor e em *Preferências → Editor (.md / .txt)*.
  - Criação de **Nova nota** (`.md` / `.txt`) na barra da Estante e via `⌘K`, além do filtro rápido **Editáveis** (`.md` + `.txt`) compartilhado entre Estante e Recentes.
  - Salvamento explícito (`⌘S`) na Estante (IndexedDB), autosave de rascunho recuperável (`editorDrafts` no IDB v6), modal próprio de alterações não salvas, migração automática de identidade (`idbMigrateDocumentKey`) e re-ancoragem de anotações (`editor-reanchor.js`, preservando trechos alterados com selo *"Trecho alterado na edição"*), + **Baixar cópia**.
- [x] **Fase 2 (`v0.35.0`) — Bundle sob demanda CodeMirror 6 + escrita direta opcional no disco / Vault**:
  - Bundle ESM sob demanda do **CodeMirror 6** em `web/vendor/optional/codemirror/codemirror.min.mjs` (`releaf-vendor-opt-v3`), carregado apenas ao entrar no modo edição via `ensureCodeMirror()`.
  - Gravação direta via `FileSystemFileHandle` (`createWritable()`), pedindo permissão `readwrite` **somente sob demanda** e detectando conflito externo via `file.lastModified` com modal próprio do Releaf.
  - Barra minimalista opcional de formatação no modo Editar (título, negrito, itálico, lista, tarefa `- [ ]`, citação, link, bloco de código, desfazer/refazer, busca/substituição), oculta no modo leitura.

### Ciclo I — Escrita Longa & Publicação (Markdown Editorial, futuro)
> Diretriz: usar **Markdown (`.md`) como formato-fonte único e interoperável** para posts, artigos e livros, adotando convenções abertas (Pandoc / Quarto / YAML frontmatter) sem inventar sintaxe proprietária — e mantendo saídas como PDF, EPUB e `.tex` como formatos de exportação.

- [ ] **Etapa 1 — Estrutura, paginação e preferências no YAML**:
  - Quebra de página explícita via `<!-- pagebreak -->` (invisível fora do Releaf; divisor discreto na edição/leitura e `break-after: page` no `@media print` / novo capítulo no EPUB).
  - Sumário automático (`[TOC]` ou `toc: true` no frontmatter) e numeração opcional de seções (`number-sections: true`).
  - Preferências de diagramação/exportação no frontmatter YAML (`lang`, `bibliography`, `export.pdf`, `export.epub`), com interface visual simples opcional para quem não quiser escrever YAML à mão.
- [ ] **Etapa 2 — Rótulos, referências cruzadas e interface de leitura**:
  - Legendas e rótulos no padrão Pandoc/Quarto (`{#fig-...}`, `{#tbl-...}`, `{#sec-...}`, `{#eq-...}`), referências clicáveis `@ref` com numeração automática e listas automáticas (`lof: true`, `lot: true`).
  - Inserção assistida no menu `+` do editor e autocomplete de `@ref` (reaproveitando o padrão já usado em `[[wikilink]]`).
  - **Design da interface de leitura**: definir como o Releaf aproveita esses rótulos e metadados na sidebar/sumário (ex.: abas ou seções colapsáveis de *Sumário*, *Figuras*, *Tabelas* e *Referências*) sem poluir a leitura simples.
- [ ] **Etapa 3 — Compilação, bibliografia e exportação local (zero backend)**:
  - Exportador **`.md → .epub`** via `JSZip` (a partir de um `.md` ou de capítulos `.md` ordenados, gerando `content.opf`, `nav.xhtml`/`toc.ncx`, CSS editorial e capa opcional).
  - Citações `[@chave]` + arquivo `.bib` local com geração automática de lista de referências.
  - Exportador opcional **`.md → .tex`** limpo para quem precisar finalizar a diagramação fora (LaTeX/Overleaf).

### Ciclo D — Conversor Assistido `PDF → MD / EPUB` (Human-in-the-Loop)
- [ ] **Evolução sobre [`web/js/pdf-text-layout.js`](../web/js/pdf-text-layout.js)**:
  - **Inferência cross-page**: amostrar páginas para detectar cabeçalhos/rodapés repetidos, margens espelhadas (par/ímpar), colunas (1 vs. 2), fonte de corpo e zona de notas de rodapé.
  - **Sinalização de páginas atípicas**: destacar apenas páginas fora do padrão (capas, tabelas, quadros, figuras) para reduzir fadiga de revisão (regra 80/20).
  - **GUI de demarcação assistida**: zonas globais + caixas pontuais (*Figura*, *Quadro*, *Tabela*, *Ignorar*); regiões complexas recortadas em PNG/WebP e inseridas na posição exata do fluxo.
  - **Empacotamento**: saída `.md` ou `.epub` via `JSZip` pronto para abrir no leitor refluxível.

### Ciclo G — Ergonomia e Fidelidade do Leitor de EPUB (`v0.26.0`–`v0.28.0`, concluído)
- [x] **Paginação e navegação (`v0.26.0`)**: âncora estável de posição ao redimensionar/alterar tipografia/alternar modo, paginação discreta (1 gesto = 1 página), fim do `scroll-behavior: smooth` em saltos instantâneos, histórico de saltos (`Alt+←`), scrubber exato com preview de trecho, bookmarks com posição/snippet, fim das race conditions em busca/anotações, TOC vivo colapsável com tempo por capítulo, *running header* discreto e pré-carregamento do próximo capítulo.
- [x] **Fidelidade editorial, presets e conforto (`v0.27.0`–`v0.27.6`)**: preservação segura de CSS editorial (`align`, `italic`, `bold`, `small-caps`, `indent`, `blockIndent`, `verse`, `breakBefore`), `<dc:language>` para hifenização correta, modal **"Sobre o livro"**, MathML nativo, contenção de tabelas/código (`.rf-scroll-wrap`), Lightbox de imagens, atenuação no modo escuro, popover `Aa` reorganizado com **3 perfis rápidos** (*Romance*, *Estudo*, *Noite*), guia de foco (régua de leitura), zonas de toque configuráveis, formatação editorial de diálogos (`emdash`/`hyphen`/`quote` com `padding-top` anti-colapso), `sup`/`sub` sem quebrar entrelinha, `figure`/`figcaption` e quebras de cena ornamentais.
- [x] **Polimento avançado e TTS (`v0.28.0`, no working tree — pronto para commit)**: atalho `Rolagem ↕` ao selecionar no paginado, pílula *"N notas nesta pág."* no paginado/estreito, **TTS nativo (`web/js/tts-reader.js`)** via Web Speech API com mini-player/velocidade/voz/destaque/auto-avanço, pinch-to-zoom no Lightbox mobile, inversão inteligente P&B (Lightbox + toggle global), acabamento editorial restante (`blockEndIndent`, `small`, `underline`/`line-through`, `pre-line`, capitular em Rolagem, `<dl>/<dt>/<dd>`), preview de trecho no scrubber e tabelas altas sem `break-inside: avoid` no wrapper.

### Ciclo E — Estudo & Acessibilidade
- [x] **Leitura em voz alta (TTS nativo via Web Speech API)**: entregue em `v0.28.0` (`web/js/tts-reader.js` — controle de velocidade `0.8×–2.0×`, seletor de voz priorizando idioma do livro/`pt-BR`, play/pause, destaque do parágrafo e avanço automático de capítulo).
- [ ] **Tema de alto contraste & auditoria WCAG**: focus-trap em modais/drawers, skip-links e anúncios contextuais para leitores de tela.

---

## 2. Backlog Exploratório (Ideias Futuras)

> Inclusão aqui não significa compromisso de implementação; serve como reservatório enxuto para necessidades futuras.

### Leitura & Formatos
- [ ] Importação de fontes customizadas (ajustes de espaçamento entre parágrafos/recuo já entregues em `v0.27.0`).
- [ ] Tempo restante estimado também para PDFs.
- [ ] Melhor leitura de artigos científicos em múltiplas colunas (no EPUB paginado, atalho `Rolagem ↕` para estender seleção entregue em `v0.28.0`).
- [x] Resolução de imagens locais relativas em `.md` (via pasta de notas local opcional em `v0.30.0`; Lightbox/zoom e pinça mobile desde `v0.27.0`/`v0.28.0`).
- [ ] Filtro diretamente no Sumário da sidebar (expandir/recolher seções já entregue em `v0.26.0`).

### Estudo & Estante
- [ ] Tags simples e status de leitura (`não lido` / `lendo` / `lido`).
- [ ] Edição de metadados do documento (título, autor, capa customizada) e extração de autor em PDFs.
- [ ] Reconhecimento opcional de **DOI** com busca de metadados acadêmicos (Crossref/OpenAlex, opt-in).
- [ ] Borracha parcial e sensibilidade à pressão/stylus na caneta livre em PDF.
- [ ] Documento interativo de boas-vindas embutido na primeira abertura (estante vazia).

### Confiabilidade & Transparência
- [ ] Diagnóstico de instalação/atualização e detalhamento transparente de uso (IndexedDB vs. Cache SW vs. `localStorage`).
- [ ] Documentação explícita de requisições de rede (Google Fonts, Wiktionary/tradução opt-in, nuvem opt-in).
- [ ] Recuperação graciosa de páginas isoladamente corrompidas em PDFs.

---

## 3. Fora de Escopo Consciente

Decisões estratégicas para manter o Releaf leve, focado e sustentável (sem backend nem build step):
- **Sem conta própria ou servidor de aplicação** — privacidade local-first sempre; nuvem apenas via conta do próprio usuário.
- **Sem replicar um PKM completo (grafo/backlinks)** — interoperar com Obsidian/Logseq/Anki via exportação rica.
- **Sem wrapper de IA ou OCR pesado embutido** — evita chaves de API, custos externos e payloads de dezenas de MB; usar avisos honestos (ex.: detector de PDF escaneado).
- **Sem lojas comerciais, DRM ou feeds algorítmicos** — o foco continua nos documentos do usuário; eventual descoberta de obras em domínio público (ex.: Project Gutenberg) é estritamente gratuita, opt-in e sob demanda.
