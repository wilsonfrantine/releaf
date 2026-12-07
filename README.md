# pydf

Uma ferramenta estática para dividir, extrair páginas e juntar PDFs. Os arquivos são lidos e processados no próprio navegador; o app não envia PDFs a um servidor.

## Executar localmente

Como PDF.js usa um Web Worker, sirva a pasta por HTTP em vez de abrir `index.html` com `file://`:

```bash
python3 -m http.server 8000 --directory web
```

Acesse <http://localhost:8000>. O Python serve apenas os arquivos estáticos e não é dependência de execução do app; qualquer servidor HTTP estático serve.

## Usar

- Escolha **Extract pages**, **Split a PDF** ou **Join PDFs** antes de selecionar os arquivos. Arraste um PDF para a área inicial ou use o seletor.
- Use **Extract a range** para selecionar páginas na faixa, digitar o intervalo ou escolher um marcador.
- Use **Cut into parts** para definir cortes manualmente, por quantidade de páginas ou por nível de marcadores.
- Use **Join PDFs** para selecionar vários arquivos, adicionar o PDF aberto, reordenar e baixar a junção. Para juntar partes recém-divididas, baixe-as e selecione esses arquivos na etapa de junção.
- Os resultados são baixados pelo navegador. O local de destino é controlado pelas configurações de download do navegador.

O seletor permite múltiplos arquivos no modo de junção. Nos modos de extração e divisão, abre o primeiro PDF selecionado.

## Publicar no GitHub Pages

1. Envie o conteúdo deste repositório ao GitHub.
2. No repositório, acesse **Settings → Pages**.
3. Em **Build and deployment**, selecione **Deploy from a branch**, escolha a branch e a pasta `/ (root)` e salve.
4. O Pages publicará `index.html` na raiz do site. As dependências PDF.js e pdf-lib são carregadas de CDNs, então o visitante precisa de conexão para carregar a página e essas bibliotecas; os PDFs continuam locais.

Os caminhos dos recursos são relativos, então a página também funciona em URLs de projeto do GitHub Pages (`usuario.github.io/repositorio/`).

## Limitações

- Não há acesso ao navegador de pastas do sistema nem abertura por caminho. O usuário escolhe cada arquivo explicitamente.
- Documentos inteiros são mantidos em memória durante a edição e a geração. PDFs grandes, muitas páginas ou várias entradas na junção podem consumir bastante RAM e levar mais tempo; limites variam por navegador e dispositivo.
- PDFs de 700 MiB ou mais exibem um aviso antes de serem lidos. O navegador não fornece uma medida confiável da RAM livre, então o aviso é preventivo, não uma garantia de que o arquivo será processado com sucesso.
- Pré-visualizações são renderizadas conforme as páginas entram na área visível.
- Marcadores PDF são lidos para selecionar e dividir por capítulos e são recriados nos resultados com seus títulos e páginas. Os níveis hierárquicos dos marcadores são achatados, devido à API de escrita do pdf-lib.
- PDFs protegidos por senha ou com recursos não suportados pelas bibliotecas podem falhar ao abrir ou salvar.

## Bibliotecas

- [PDF.js](https://mozilla.github.io/pdf.js/) para leitura, marcadores e renderização.
- [pdf-lib](https://pdf-lib.js.org/) para copiar páginas e produzir os PDFs.

Ambas são carregadas via CDN, sem etapa de build e sem dependência Python no processamento.
