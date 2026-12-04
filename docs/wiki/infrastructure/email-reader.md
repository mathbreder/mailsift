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
| Corpo vazio | `EmptyMessageError` |

## Relações

- Cria: [EmailMessage](../domain/email-message.md)
- Chamado por: [ClassifySelectedEmailUseCase](../application/classify-use-case.md) e pelo caso de uso de análise de segurança
- Usa: APIs `mailTabs` e `messages` do Thunderbird e o parser inerte `parse5`
