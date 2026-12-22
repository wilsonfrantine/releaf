---
title: Pasta de notas — seus arquivos conectados
tags:
  - guia
  - pasta-de-notas
---

[[manual|← Índice do Manual]] · [[markdown-e-notas|Lendo notas Markdown]]

# Pasta de notas: seus textos e imagens no mesmo lugar

Quando você conecta uma pasta ao Releaf, ele passa a **mostrar imagens guardadas junto dos seus arquivos `.md`** e a **abrir menções entre uma nota e outra** — sem você precisar procurar nada manualmente.

Se você só quer abrir um arquivo solto de vez em quando, **não precisa conectar nada**. Tudo continua funcionando normalmente.

> [!tip] Já usa o Obsidian?
> Basta escolher a pasta do seu **Vault**. Suas notas, conexões e imagens aparecem na hora — e durante a leitura nada é alterado.
>
> Nunca ouviu falar de Obsidian ou Markdown? Sem problema nenhum: estamos falando apenas de uma pasta comum no seu computador com textos simples (`.md`) e fotos ou figuras salvas ao lado.

---

## Como funciona na prática

Este diagrama resume tudo o que acontece quando você escolhe uma pasta:

```mermaid
flowchart LR
    P[Sua pasta no computador] --> N[Notas .md]
    P --> I[Imagens ao lado]
    N --> R[Leitura conectada no Releaf]
    I --> R
```

---

## O que você ganha ao conectar

### 1. Pular entre ideias com 1 clique
Sabe quando uma nota cita outra (tipo *“ver resumo da reunião”*)? Com a pasta conectada, basta clicar no link para abrir o texto citado na hora.

Experimente agora abrindo outra nota real desta documentação (não se preocupe: lá dentro existe um aviso e um link para você voltar para cá):

- [[exemplo-nota-conectada|Abrir a nota de exemplo →]]

### 2. Trazer um trecho de outro arquivo sem copiar e colar
Uma nota pode exibir um pedaço de **outro arquivo** automaticamente, mantendo tudo organizado em um único lugar.

O bloco abaixo está vindo ao vivo de `exemplo-nota-conectada.md`:

![[exemplo-nota-conectada#^trecho-citado]]

### 3. Ver imagens salvas na pasta
Arquivos `.md` não guardam fotos dentro deles — só o endereço do arquivo (por exemplo, `anexos/foto.png`). Com a pasta conectada, o Releaf encontra e exibe essas imagens automaticamente durante a leitura.

### 4. Encontrar qualquer nota na hora
No computador, pressione `⌘K` (ou `Ctrl+K`) para buscar e abrir qualquer nota da pasta conectada sem sair do Releaf.

---

## Por que no navegador ainda há limites?

Enquanto você usa o Releaf online no navegador, **não conseguimos monitorar pastas locais automaticamente** por uma política de segurança dos próprios navegadores (em celulares, Firefox e Safari, escolher uma pasta nem sempre está disponível).

Por isso, salvamos suas notas e a lista da estante na **memória do navegador**. Não se preocupe: isso **não pesa quase nada**. Porém, se você restaurar o navegador ou limpar os dados do site, pode perder essas informações locais.

Quer deixar tudo protegido e sincronizado entre computador e celular?

- [[nuvem-e-drive|Veja como conectar o OneDrive ou Google Drive →]]

---

## Seus arquivos ficam seguros

- **Só mudam se você mandar:** durante a leitura, não alteramos, movemos nem apagamos nada na sua pasta.
- **Tudo fica no seu aparelho:** suas notas não são enviadas para nenhum servidor.
- **Você manda:** pode trocar ou desconectar a pasta quando quiser.

---

Pronto para testar?

[Escolher minha pasta agora](#releaf-action-notes-folder)

[[manual|← Voltar ao índice do Manual]]

[Voltar para a Estante](#releaf-action-home)
