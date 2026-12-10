# ThunderbirdEmailReader

> Lê a mensagem selecionada pela API do Thunderbird e converte os metadados e os campos de análise para o modelo de domínio.

**Arquivo:** `src/infrastructure/thunderbird/thunderbird-email-reader.ts`

---

## Finalidade

Extrai uma mensagem do Thunderbird e cria uma entidade [EmailMessage](../domain/email-message.md). A leitura pode receber um `messageId` explícito; quando ele não é fornecido, usa a mensagem selecionada na aba de e-mail ativa.

## Extração do corpo

O leitor percorre recursivamente a árvore MIME, sem entrar em partes de anexo. Prefere a primeira parte `text/plain` encontrada. Se não houver texto simples, usa a parte `text/html` e extrai o texto visível com o parser `parse5` em modo inerte.

O HTML é analisado como uma árvore de dados. O leitor não executa scripts, não carrega recursos, não renderiza conteúdo e não segue links ou ações de formulário. Elementos `script`, `style`, `template` e `title` não entram no texto visível; entidades são decodificadas pelo parser.

| Campo em `EmailMessage` | Limite | Uso |
| --- | ---: | --- |
| `textBody` | 6.000 caracteres (`CHARACTER_LIMIT`) | Texto usado pelo classificador organizacional e por prompts que precisam do corpo limitado para IA. |
| `securityBodyText` | 20.000 caracteres (`SECURITY_BODY_LIMIT`) | Texto usado pelo caso de uso de análise de segurança, separado do limite de IA. |

Ambos preservam o início do conteúdo e acrescentam `...` quando truncados. Linhas decorativas são removidas do texto simples antes dos limites serem aplicados.

## Status da extração de texto (`textStatus`)

Cada leitura bem-sucedida preenche `textStatus` em `EmailMessage`, com um dos valores:

| Valor | Quando ocorre |
| --- | --- |
| `available` | Há texto e ele cabe nos limites. |
| `absent` | Não há texto a extrair, por exemplo corpo só com imagem HTML, mensagem só com anexo ou corpo em branco. |
| `truncated` | Há texto, mas ele foi cortado no `SECURITY_BODY_LIMIT` (20.000 caracteres) ou a entrada HTML passou de `MAX_HTML_INPUT_LENGTH` (200.000) antes do parse. |
| `malformed` | A árvore MIME é inválida (por exemplo `multipart/*` sem `parts`, nó que não é objeto, ou `getFull` sem objeto) e nenhum texto foi recuperado. |

A regra é definida por `resolveTextStatus` no domínio: texto recuperado de uma árvore malformada é reportado como `available` ou `truncated`. `malformed` só aparece quando não há texto. A leitura também preenche `contentCoverage`: estados separados de texto, HTML e MIME, incluindo truncamento do walker MIME e dos extratores de HTML. Esses estados seguem com o veredito como metadados sanitizados; não afetam sinais nem score.

O leitor aceita a opção `getSelectedEmail(messageId, { allowMissingText: true })`. Com ela, `absent` e `malformed` devolvem sucesso com `textBody` e `securityBodyText` vazios, e os metadados, cabeçalhos, `attachmentNames` e a extração HTML limitada (`links`, `formActions`, senha) continuam preenchidos. Sem a opção (padrão), esses dois estados falham com `EmptyMessageError`, como antes. Isso mantém o comportamento de quem já consome o leitor: classificação organizacional, verificação de threat intel e análise de segurança.

Anexos continuam não lidos. A extração nunca acessa `body` de uma parte de anexo nem de partes aninhadas abaixo dela, e nenhuma API de bytes de anexo é chamada. Imagens remotas não são carregadas, e nenhuma requisição de rede é feita.

**Limitações**

- `textStatus` descreve o `securityBodyText` (20.000). O corte do `textBody` do classificador em 6.000 caracteres não muda o status; ele continua indicado apenas pelo `...` final do texto.
- Um `multipart/*` sem `parts` em um nó que tem texto recuperável é reportado como `available`. O status `malformed` não descreve, portanto, toda estrutura inválida, só a ausência de texto.
- Imagens só HTML ainda não geram sinal de análise. O leitor registra `absent`, mas o caso de uso de segurança usa a opção padrão e retorna `EmptyMessageError` antes de persistir cobertura. A passagem de mensagem sem texto para o pipeline segue pendente de decisão de produto/política.
- A busca de corpo em `findBodyByType` segue recursiva e sem limite de profundidade, como antes. Ela é protegida por `try/catch` no leitor, mas não é limitada como o walker MIME (`MIME_MAX_DEPTH`).

## Extração inerte de HTML e URLs

Do HTML, o leitor também extrai âncoras como `links` (`text` e `href`), destinos `action` de `<form>` e `formaction` de `<button>` e `<input>`, além da presença e quantidade de `<input type="password">` (sem diferenciar maiúsculas de minúsculas no valor de `type`).

O parser limita cada entrada HTML a 200.000 caracteres. As extrações de âncoras e ações de formulário retornam até 500 itens cada. Entradas que excedem o limite são truncadas antes da análise; os extratores sinalizam o truncamento em seus resultados.

URLs HTTP(S) são extraídas do `securityBodyText` limitado, com pontuação terminal removida e no máximo 200 URLs distintas. A extração valida apenas a sintaxe local da URL; não resolve DNS, não expande encurtadores e não faz requisições.

Os campos `formActions`, `hasPasswordField`, `passwordFieldCount` e `plainTextUrls` já são incluídos em `EmailMessage`, mas ainda não são consumidos pelo detector de segurança. Portanto, por enquanto, esses campos não afetam os sinais nem o veredito. Essa ligação fica para issues posteriores.

Os novos campos são opcionais na interface `EmailMessage`, preservando compatibilidade com consumidores e construções de mensagens que não usam o leitor do Thunderbird. O `ThunderbirdEmailReader` sempre os popula: coleções vazias, `false` e `0` quando não encontrar ocorrências.

Os valores permanecem em memória para análise. Nenhum corpo, endereço ou URL completa é escrito em logs ou persistido pelo leitor; links e ações nunca são visitados, enviados ou renderizados.

## Erros

| Condição | Erro |
| --- | --- |
| Não há aba de e-mail | `NoMailTabError` |
| Não há mensagem selecionada | `NoMessageSelectedError` |
| Corpo vazio ou MIME malformado, sem `allowMissingText` | `EmptyMessageError` |

## Relações

- Cria: [EmailMessage](../domain/email-message.md)
- Chamado por: [ClassifySelectedEmailUseCase](../application/classify-use-case.md), pelo caso de uso de análise de segurança e pelo de threat intel
- Usa: APIs `mailTabs` e `messages` do Thunderbird e o parser inerte `parse5`
