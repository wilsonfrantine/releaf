# Filosofia de Experiência do Usuário e Linguagem — Releaf Reader

> **Documento normativo de UX, tom de voz e humanização do Releaf.**
> Todo novo recurso, fluxo, modal, estado vazio, aviso ou texto de interface deve seguir estas diretrizes antes de ser implementado.

---

## 1. Visão e Identidade

O **Releaf** existe para tornar a leitura em qualquer tela mais **calma, próxima, clara e humana** — sem distrações, sem burocracia e sem expor a complexidade técnica dos bastidores.

### A dupla natureza do Releaf
O app precisa acolher dois usos igualmente legítimos com naturalidade:
1. **Leitura imersiva e estudo** — livros, ensaios, artigos longos, apostilas, papers e cadernos em EPUB, PDF, Markdown ou TXT.
2. **Leitura rápida e documentos do dia a dia** — arquivos curtos, recibos, boletos, notas fiscais, holerites, contratos, formulários e rascunhos.

**Regra de ouro:** aproximar o usuário de uma experiência editorial acolhedora em qualquer tela é um dos nossos objetivos centrais, **mas sem restringir o app apenas a livros ou estudo**. Rituais próprios de leitura longa (como celebrações de conclusão, metas ou destaque de retomada) **nunca** devem soar artificiais, infantis ou fora de lugar diante de um documento utilitário de 1 página.

---

## 2. Pilares da Experiência

### 2.1. Clareza radical, zero "tecniquês"
Fale como uma pessoa atenciosa e direta — nunca como um navegador, sistema de arquivos ou log de erro.
- Prefira **benefício e intenção do usuário** a nomes internos de tecnologia (`cache`, `orçamento`, `OAuth`, `IndexedDB`, `WASM`, `blob`, `token`, `err.message`).
- Frases curtas, ativas, em português natural do Brasil.
- Botões devem descrever exatamente o que acontece ao tocar neles (ex.: **"Salvar nota"** em vez de *"Postar"*; **"Limpar filtros"** em vez de *"Resetar"*).

| Evitar (técnico / frio) | Preferir (humano / claro) |
|---|---|
| *Motor p/ PDFs grandes (~4,8 MB)* | **Preparar edição offline de PDFs grandes (4,8 MB)** |
| *Arquivo excede o limite de cache local disponível (500 MB). Ajuste o orçamento nas configurações.* | **Esse arquivo é maior que o espaço reservado (500 MB). Quer aumentar esse limite agora?** |
| *Menu seleção: On* | **Ações ao selecionar: Ativadas** |
| *Postar* (em anotação pessoal) | **Salvar nota** |
| *Não foi possível abrir o arquivo: `InvalidPDFException...`* | **Não conseguimos abrir este arquivo. Ele pode estar danificado ou em um formato não suportado.** |
| *O .json salva estante e notas; o .zip inclui os arquivos offline.* | **Backup leve (.json) salva suas notas e a lista de arquivos; o completo (.zip) leva também as cópias offline.** |
| *Sessão do OneDrive expirada (até 24h).* | **Por segurança, o OneDrive pede para confirmar seu acesso novamente. Suas notas neste aparelho continuam seguras.** |

### 2.2. Acolhimento proporcional ao contexto
- Receba bem quem volta ao app (saudação leve ou acesso imediato à leitura em andamento), sem jamais obrigar cadastro, login ou configuração inicial.
- **Zero gamificação forçada:** nunca trate um boleto, holerite ou formulário como um "livro concluído". Quando houver rituais de leitura (retomada em destaque, resumo de notas ao concluir), eles devem ser **discretos, opcionais e proporcionais ao tipo de documento**.
- Valorize o silêncio visual: a interface deve recuar quando o usuário está lendo.

### 2.3. Transparência gentil e zero ansiedade
- **Nunca usar diálogos nativos do navegador** (`window.alert`, `window.confirm`, `window.prompt`): toda confirmação ou aviso deve usar os componentes do próprio Releaf, com linguagem clara e serena.
- **Ações reversíveis antes de perguntas:** sempre que possível, execute a ação com feedback imediato e opção **"Desfazer"** no toast, em vez de interromper com *"Tem certeza?"*.
- **Ações destrutivas com rede de segurança:** quando a ação for irreversível (ex.: apagar todos os dados do app), informe objetivamente o impacto (*"Isso remove X arquivos e Y anotações deste aparelho"*) e ofereça um atalho seguro ao lado (**"Fazer backup antes"**).
- **Erros acionáveis:** nunca mostre apenas um código ou `err.message` cru. Diga o que aconteceu em linguagem simples, tranquilize sobre os dados do usuário e ofereça o próximo passo.

### 2.4. Simplicidade progressiva (Progressive Disclosure)
- Mostre apenas o essencial para o momento atual; mantenha controles avançados acessíveis, mas fora do caminho da leitura cotidiana.
- Agrupe menus pela **intenção do usuário** (ex.: *Ler*, *Anotar*, *Exportar e compartilhar*, *Organizar páginas*) em vez de listas longas e planas de opções técnicas.
- Oculte ou contextualize opções que não fazem sentido para o documento atual (ex.: não poluir a interface com ações de exportação de notas quando o documento ainda não tem anotações, ou explicar com suavidade).

### 2.5. Estados vazios que convidam e orientam
Um estado vazio nunca deve parecer um beco sem saída ou uma negativa seca (*"Nenhum item encontrado"*).
- **Estante vazia:** convite caloroso à leitura, com opção direta de abrir um arquivo (e, futuramente, um documento leve de boas-vindas para experimentar o leitor em segundos).
- **Filtros ou busca sem resultado:** explicar de forma gentil e oferecer ação em 1 toque (ex.: **"Limpar filtros"**).
- **Anotações ou favoritos vazios:** ensinar em uma linha curta como usar o recurso durante a leitura.

### 2.6. Privacidade e armazenamento como tranquilidade
A arquitetura local-first é um valor central do Releaf, mas deve ser comunicada como **paz de espírito**, não como aula de infraestrutura:
- Na estante principal, priorize o que importa ao leitor (seus documentos e progresso); deixe métricas de armazenamento e detalhes técnicos reservados à seção *Armazenamento*.
- Na sincronização em nuvem, priorize o estado legível (*"Tudo salvo neste aparelho"*, *"Sincronizado com o OneDrive há 2 min"*) sobre detalhes de protocolo ou expiração de token.

---

## 3. Sensibilidade ao Tipo de Documento (Diretriz Futura)

Para que a humanização seja sempre natural — tanto em um romance de 400 páginas quanto em um PDF de 1 página — o Releaf deverá evoluir para reconhecer (de forma leve, local e editável pelo usuário) o **perfil do documento**:
- **Livro / Leitura longa** (ex.: EPUB, PDFs longos com sumário/capítulos, Markdown extenso): habilita destaque de *"Continuar lendo"*, tempo restante estimado, cartão discreto de conclusão (100%) com resumo de notas e selo *"Lido"*.
- **Artigo / Estudo** (ex.: papers, apostilas, textos médios, Markdown técnico): valoriza anotações, fichamento e exportação de notas sem exigir rituais de livro completo.
- **Documento rápido / Utilitário** (ex.: PDFs de 1–3 páginas, comprovantes, boletos, holerites, formulários, contratos curtos): experiência direta, ágil e limpa, **sem** gamificação, sem cartão de celebração e sem poluir o destaque de leitura contínua.

> A especificação da heurística local está em [ROADMAP.md](ROADMAP.md).

---

## 4. Checklist Obrigatório para Novas Alterações de UI/UX

Antes de finalizar qualquer mudança visível ao usuário, valide:

1. **Tom de voz:** algum texto soa robótico, burocrático ou usa jargão técnico desnecessário?
2. **Proporcionalidade:** esta interação continua natural se o usuário estiver abrindo um PDF simples de 1 página?
3. **Erros e toasts:** falhas evitam `err.message` cru e oferecem orientação clara ou botão de ação?
4. **Diálogos:** há algum `alert`/`confirm`/`prompt` nativo? Ações destrutivas têm explicação clara e saída segura?
5. **Estados vazios:** há um convite útil ou botão de recuperação (como *"Limpar filtros"*)?
6. **Carga cognitiva:** o novo controle realmente precisa aparecer no primeiro nível, ou pertence a um agrupamento por intenção?
