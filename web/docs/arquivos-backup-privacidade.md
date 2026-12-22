---
title: Onde ficam seus arquivos, backup e privacidade
tags:
  - manual
  - privacidade
  - backup
---

[[manual|← Índice do Manual]]

# Onde ficam seus arquivos, backup e privacidade

No Releaf, a regra é simples: **o que é seu continua com você**. Não existe conta obrigatória, não temos servidor próprio e seus documentos não são enviados para lugar nenhum sem você pedir.

---

## Os 3 caminhos para cuidar das suas notas

```mermaid
flowchart LR
    A["Este aparelho (sempre local)"] --> B["Backup manual (.json ou .zip)"]
    A <--> C["Sua nuvem opcional (OneDrive ou Google Drive)"]
```

---

## Onde tudo fica salvo no dia a dia

- **Suas anotações, favoritos e progresso** ficam salvos na memória do próprio navegador — pesa quase nada.
- **Arquivos grandes do computador:** quando o navegador permite, o Releaf guarda só um atalho para o arquivo original, sem duplicar gigabytes.
- **Espaço reservado:** em **Configurações → Armazenamento**, você escolhe quanto espaço o app pode usar para guardar cópias offline (de **250 MB** a **2 GB**). Se um arquivo passar desse limite, o Releaf avisa antes de copiar e oferece opções claras.

> [!warning] Atenção ao limpar os dados do navegador
> Se você restaurar o navegador, apagar os dados do site ou usar uma janela anônima, as informações salvas apenas nesse aparelho podem se perder. Para ficar tranquilo, faça um backup de tempos em tempos ou conecte sua nuvem.

---

## Backup leve (`.json`) × completo (`.zip`)

Em **Configurações → Backup**, você escolhe o que precisa:

| Formato | O que inclui | Quando usar |
|---|---|---|
| **Notas (`.json`)** | Lista da estante, destaques, comentários, favoritos, progresso e suas cores personalizadas | Levíssimo; ideal para guardar toda semana ou levar para outro aparelho. |
| **Biblioteca (`.zip`)** | Tudo do backup leve **mais** as cópias offline dos arquivos | Quando quiser levar livros e notas juntos de uma só vez. |

Ao restaurar, escolha **Mesclar (recomendado)** — o Releaf une tudo o que for mais recente sem apagar o que já estava no aparelho. Use **Substituir tudo** apenas se quiser recomeçar exatamente como está no arquivo de backup.

[Abrir Backup nas Configurações](#releaf-action-backup)

---

## Pasta local de sincronização (opcional)

Prefere sincronizar sem conectar OneDrive nem Google Drive? Em navegadores que permitem escolher pastas no computador, a opção **Pasta local** (dentro do ícone da nuvem) salva um arquivo leve chamado `releaf-sync.json` na pasta que você escolher — se ela já sincroniza na nuvem do seu sistema, suas notas acompanham automaticamente.

Para levar notas e até livros entre celular e computador com mais facilidade:

[[nuvem-e-drive|Veja como conectar o OneDrive ou Google Drive →]]

[Abrir opções de nuvem](#releaf-action-cloud)

---

## Usar sem internet e instalar como aplicativo

Depois da primeira visita, o Releaf funciona normalmente **mesmo sem internet**. Se o seu navegador mostrar o botão **Instalar** (no topo ou em **Configurações → Ajuda e referência**), vale instalar: o Releaf abre em janela própria, direto no celular ou computador, como um aplicativo de leitura dedicado.

---

## Limpar ou apagar dados com segurança

Você tem controle separado sobre cada nível de limpeza (em **Configurações → Armazenamento e backup**):

- **Tirar da estante** (no menu do livro): apenas devolve o item para **Recentes**, mantendo suas notas.
- **Liberar recentes:** limpa só cópias temporárias de arquivos antigos.
- **Limpar estante:** remove os itens da lista local.
- **Apagar todos os dados do app:** apaga tudo deste aparelho. Antes de confirmar, o Releaf mostra exatamente quantos arquivos e anotações serão removidos e oferece o botão **Fazer backup antes**.

---

[[atalhos-e-duvidas|Próximo: Atalhos de teclado e perguntas frequentes →]]

[[manual|← Voltar ao índice do Manual]]

[Voltar para a Estante](#releaf-action-home)
