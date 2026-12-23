---
title: Lendo notas Markdown (.md)
tags:
  - manual
  - markdown
  - notas
---

[[manual|← Índice do Manual]]

# Lendo notas Markdown (`.md`)

Arquivos `.md` são textos leves e abertos que ficam lindos de ler no Releaf — e, se você usa anotações ricas (como no Obsidian), o leitor entende quase tudo automaticamente sem exigir configuração.

---

## O que o Releaf entende na hora

- **Sumário automático:** cada título (`#`, `##`, `###`…) entra no painel lateral e destaca onde você está enquanto lê.
- **Propriedades da nota:** informações do topo do arquivo (como título, data e tags) aparecem em um cartão discreto — você pode mostrar ou ocultar em *Preferências → Mostrar propriedades da nota*.
- **Seções dobráveis:** clique na setinha ao lado de qualquer título para recolher ou expandir aquela parte. Também dá para recolher ou expandir tudo pela busca rápida (`⌘K`).
- **Caixas de destaque:** avisos como dicas, notas e alertas aparecem coloridos e organizados (inclusive caixas dobráveis e uma dentro da outra).
- **Notas de rodapé:** clique no número para abrir o texto da nota em um balão flutuante, sem perder o lugar.
- **Destaques e tarefas:** trechos marcados como `==assim==` ficam grifados, comentários ocultos somem da leitura e listas de tarefas exibem ícones claros (feita, em andamento, cancelada, adiada, dúvida, importante).
- **Tags clicáveis:** tocar em uma `#tag` abre a busca na hora para encontrar todas as menções dentro da nota.
- **Código com botão Copiar:** blocos de código ganham cores para facilitar a leitura e um botão para copiar com 1 toque.
- **Fórmulas matemáticas e diagramas:** equações escritas em LaTeX e diagramas Mermaid são desenhados automaticamente acompanhando a cor da página (*Original*, *Sépia*, *Escuro* ou *Noturno*). Nos diagramas, você ainda pode alternar entre **Diagrama** e **Código** ou **Ampliar** em tela cheia.

> [!info] Seus arquivos não são alterados durante a leitura
> Ao apenas ler, o Releaf exibe o texto e os elementos visuais sem mexer no arquivo original. Se você editar, decide explicitamente quando salvar na estante, no arquivo original ou baixar uma cópia.

---

## Editar notas (`.md` e `.txt`)

Todo arquivo Markdown ou texto sempre abre em **Leitura**. Quando quiser escrever ou ajustar algo, toque no ícone de documento com lápis no topo (ou pressione `E` / `⌘E`):

- **Modos de visualização:** em `.md`, o modo padrão **Editar** funciona com **prévia ao vivo estilo Obsidian** — o texto já aparece formatado em uma única coluna (ideal também para telas estreitas) e, ao clicar em uma linha ou bloco (tabelas, caixas de destaque, código, fórmulas ou diagramas), o código daquela parte se revela para edição. Se preferir, você também pode alternar para **Código** (texto puro), **Dividido** (duas telas lado a lado no computador, opcional) ou **Leitura**. Em `.txt`, alterne entre **Editar** e **Leitura**.
- **Opções ligáveis/desligáveis:** no botão de ajustes da barra do editor (e também em *Preferências → Editor*), ligue ou desligue **Números de linha**, **Quebra de linha**, **Realce de sintaxe**, **Barra de formatação** e **Sincronizar rolagem**.
- **Salvamento seguro:** salve com `⌘S` ou pelo botão **Salvar**. Enquanto você digita, um rascunho automático fica guardado em segundo plano caso a aba feche. Pela seta ao lado de **Salvar**, você pode **Baixar cópia** ou — se o arquivo veio de uma pasta local — **Salvar no arquivo original** (com aviso se ele tiver sido alterado em outro app).
- **Suas anotações ficam protegidas:** ao salvar uma versão editada, o Releaf reencontra automaticamente seus destaques pelo texto. Se algum trecho foi reescrito ou apagado, a nota continua salva com o selo **Trecho alterado na edição**.

---

## Quer ver imagens e links entre várias notas?

Um arquivo `.md` solto não guarda fotos dentro dele nem sabe onde estão outras notas. Se você tem uma pasta com várias notas e imagens ao lado (por exemplo, um **Vault** do Obsidian ou seus resumos de estudo), conecte a pasta para liberar:

- Exibição automática de imagens salvas junto dos textos.
- Cliques em `[[links entre notas]]` e trechos reaproveitados `![[assim]]`.
- Busca rápida por qualquer nota da pasta com `⌘K`.

[[pasta-de-notas|Ver guia completo: Pasta de notas e Obsidian →]]

---

[[pasta-de-notas|Próximo: Pasta de notas e Obsidian →]]

[[ferramentas-pdf|Ver também: Ferramentas de PDF]]

[[manual|← Voltar ao índice do Manual]]

[Voltar para a Estante](#releaf-action-home)
