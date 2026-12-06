# Image References (MV-05)

Extração de referências de imagem a partir do HTML já parseado de forma inerte (MS-06). O código fica em `src/infrastructure/html/`, e não em `src/domain/`, porque usa `parse5` e a invariante de domínio proíbe essa dependência. As funções de sintaxe puras (srcset, `url()` de CSS, esquema) estão em `src/infrastructure/html/image-reference-syntax.ts`.

## Regra central

Parsear é só leitura. O extrator não busca nada, não resolve URLs relativas, não segue redirecionamentos, não faz DNS, não renderiza HTML e não decodifica o conteúdo de `data:`. Ele registra o que o documento diz.

## Entrada e saída

```ts
extractImageReferences(html: string): ImageReferenceExtraction
```

- `ImageReferenceExtraction`: `references`, `truncated` e `partial`.
- Cada `ImageReference`:
  - `kind`: `img` (`<img src>`), `srcset` (`srcset` de `<img>` ou `<source>`, uma entrada por candidato), `background` (atributo em `table`, `thead`, `tbody`, `tfoot`, `tr`, `td`, `th`) ou `css-url` (`url(...)` estático em `style` inline).
  - `scheme`: `cid`, `data`, `http` (http e https), `other` (outro esquema) ou `relative` (sem esquema, incluindo `//host/path`).
  - `url`: texto armazenado, sem resolução. Serve só para comparação em memória; não deve ser persistido ou logado.
  - `displayUrl`: forma redigida para exibição (ver abaixo).
  - `ordinal`: posição na ordem do documento, começando em 0.
  - `urlTruncated`: a URL foi cortada no limite.

## Tratamento por esquema

| Esquema | `url` guardado | `displayUrl` |
|---|---|---|
| `cid:` | texto completo, limitado | texto com e-mails redigidos (`redactText`), limitado a 200 caracteres |
| `data:` | somente o cabeçalho (até a primeira vírgula); o payload nunca é guardado | o próprio cabeçalho |
| `http(s):` | URL completa, limitada | `scheme//host` (`redactUrl`): caminho, query e fragmento saem |
| outro esquema | texto completo, limitado | `redactText`, limitado a 200 caracteres |
| relativo | texto completo, limitado | sem query e fragmento, redigido, limitado a 200 caracteres; `//host` vira `https://host` |

Assim, tokens em query string não aparecem na saída de exibição.

## Limites

| Constante | Valor | Motivo |
|---|---|---|
| `MAX_HTML_INPUT_LENGTH` (existente) | 200.000 | limite de entrada do parser inerte, herdado |
| `MAX_IMAGE_REFERENCES` | 200 | cada referência ocupa memória e alimenta uma análise futura; 200 cobre e-mails comuns com folga |
| `MAX_REFERENCE_URL_LENGTH` | 2048 | limite prático de URL em navegadores; acima disso a URL é cortada |

Ao atingir um limite, a extração não falha: devolve as referências até o limite e marca `truncated`. Com exatamente 200 referências, `truncated` continua `false`.

## Syntax parcial (`partial`)

`partial: true` indica que parte da sintaxe não foi modelada, então a lista pode estar incompleta:

- `style` com função dinâmica (`var()`, `env()`, `attr()`, `expression()`, `image-set()`, etc.). Esses casos não geram referência.
- `url(` cujo argumento não é um literal estático (por exemplo `url(var(--x))` ou string sem fechamento).
- candidato de `srcset` com descritor inválido ou parênteses desbalanceados. As URLs continuam sendo extraídas.

## Parsing de srcset e CSS

- `srcset` segue a gramática de candidatos do WHATWG: URL é uma sequência de caracteres sem espaço; uma URL que termina em vírgula não tem descritor. Assim `data:image/png;base64,AAA 1x` permanece íntegra. Sem espaço entre URLs, a vírgula faz parte da URL, como no navegador.
- `url()` aceita forma com aspas e sem aspas. Escapes CSS são decodificados (`\hex` com até 6 dígitos e espaço opcional, ou caractere escapado).
- Entidades HTML são decodificadas pelo próprio parser. Tabs e quebras de linha são removidos da URL.

## Limitações (registradas)

- `<base href>` é ignorado de propósito: nada é resolvido, então valores relativos permanecem como texto.
- Imagens ocultas (`display:none`, `hidden`, tamanho zero) não são marcadas. A extração é só sintática.
- `<style>` (bloco) e `@import` não são lidos; apenas o atributo `style` inline.
- `<image href>` de SVG, `<video poster>` e outros atributos de mídia fora da lista não são lidos.
- Conteúdo de `<template>` é incluído, como em `extractAnchors`.

## Características estáticas de imagem remota (MV-07)

`src/domain/images/remote-image-signals.ts` lê as referências já extraídas e marca características estáticas. Não é prova de rastreamento nem de phishing: são indicadores contextuais com peso pequeno. O módulo só lê strings. Não busca imagens, não faz HEAD, não resolve redirecionamentos e não faz DNS.

`detectRemoteImageSignals(references, senderDomain, lookup)` recebe dados estruturais (`StaticImageReference`), para que o domínio não importe a infraestrutura. Consome o extrator da seção acima, que agora também devolve `declaredWidth` e `declaredHeight` (valores brutos dos atributos de `<img>`, presentes só quando o atributo existe).

Apenas referências `http`/`https` são consideradas. `cid:`, `data:`, outros esquemas e URLs relativas (incluindo `//host`) não geram sinal. URLs repetidas contam uma vez.

| Id | Severidade | Peso (constante) | Condição |
|---|---|---|---|
| `remote_image.third_party_domain` | low | `THIRD_PARTY_IMAGE_SCORE` = 3 | eTLD+1 do host da imagem diferente do eTLD+1 do remetente (PSL via `normalizeHostname`) |
| `remote_image.tracking_indicator` | medium | `TRACKING_INDICATOR_SCORE` = 6 | nome do arquivo com token `pixel`, `beacon`, `track`, `tracking`, `tracker` ou `1x1`; `open.gif`; ou nome de parâmetro de query com um desses tokens; ou `width`/`height` igual a 1 em `<img>` |
| `remote_image.declared_1x1` | medium | `DECLARED_1X1_SCORE` = 6 | `width` e `height` de `<img>` iguais a 1 |
| `remote_image.many_remote_images` | low | `MANY_REMOTE_IMAGES_SCORE` = 4 | mais de `MANY_REMOTE_IMAGES_THRESHOLD` = 30 URLs remotas distintas |

Dimensões aceitam inteiro, sufixo `px` e parte decimal (`1.0` vale 1). Valores vazios, `50%`, `auto` ou não numéricos são tratados como não declarados.

O limite de excesso (30) é alto de propósito: newsletters legítimas têm dezenas de imagens. Por isso o sinal é `low`.

Invariante: a soma máxima das quatro características (`REMOTE_IMAGE_SIGNAL_MAX_SCORE` = 19) e a soma máxima só das de rastreamento (`TRACKING_ONLY_MAX_SCORE` = 12) ficam abaixo de `ESCALATION_SCORE_FLOOR` (20). Assim, um sinal de rastreamento sozinho não produz `suspicious` nem `possible_phishing` em `constrainClassification`. Ele só reforça um veredito que já tenha outras evidências.

Privacidade: o resultado guarda somente `id`, `severity`, `scoreImpact` e `count`. Nenhuma URL, host ou nome do arquivo aparece no resultado, nos logs ou no storage.

Limitações:
- Não há verificação de imagens ocultas por CSS (`display:none`, tamanho via `style`). Só os atributos `width` e `height` de `<img>` são lidos.
- `//host/x.gif` (URL protocol-relative) não é considerado remoto, pela regra de `http`/`https`. Isso é uma lacuna conhecida.
- A integração ao pipeline (`analyze-email-security.use-case.ts` e `passive-analysis-pipeline.ts`) não foi feita. Ela fica para outra issue, para não conflitar com a #18.
- Não há entrada no registro de regras (`rule-registry.ts`): os ids são próprios deste módulo até a integração.

## Integração

Esta página descreve só o extrator. A integração ao pipeline de análise passiva fica para outra issue (MV-03 ou MV-04). Até lá, nenhum módulo de classificação, veredito, transporte ou UI consome estas referências.

## Testes

`tests/infrastructure/html/image-references.test.ts` cobre casos positivos, negativos, malformados, limites, ordem do documento, fidelidade do parser e um invariante que verifica a ausência de `fetch`, `XMLHttpRequest`, `console`, `browser.storage`, `localStorage`, `Image(` e `new URL(` nos dois módulos. Os fixtures usam apenas `example.com`, `example.net`, `example.org` e IPs de documentação.

## Resolução CID/MIME (MV-06)

`src/domain/mime/cid-resolution.ts` resolve cada referência `cid:` contra as partes MIME da própria mensagem, pelo cabeçalho `Content-ID` (RFC 2392). A resolução usa só metadados: não lê o `body` de nenhuma parte, não decodifica conteúdo, não calcula hash e não guarda binário. Que uma parte de imagem exista no MIME não significa que os bytes estejam disponíveis localmente.

```ts
resolveImageRelations(root: MimePartNode | null | undefined, references: readonly ImageReferenceInput[], options: { referenceListComplete: boolean }): ImageRelationResolution
```

- `root` é a árvore `MessagePart`-like. `references` vem de `extractImageReferences` (MV-05), e `referenceListComplete` deve ser `!truncated` desse resultado.
- O percurso é `walkMimeTree` em `src/domain/mime/mime-entries.ts`, o mesmo parser de `extractMimeEntries` (MS-05). Ele foi extraído da função original e não lê `body`. `extractMimeEntries` mantém o comportamento anterior.

### Regras de casamento

- Comparação sem `<>` e sem diferença de caixa. A referência é percent-decodificada antes da comparação (`cid:logo%40example.com` casa com `<logo@example.com>`).
- A referência precisa ter um `@` e não pode conter espaço, controle, `<`, `>`, `?` ou `#`. Caso contrário, é `unsupported` com `malformed-reference`.
- Escopo: todas as partes da mensagem, em qualquer nível de `multipart`, inclusive ramos de `multipart/alternative`. Partes abaixo de um `message/*` (como `message/rfc822` anexada) pertencem a outra mensagem e não entram no escopo.
- Partes sem `Content-ID`, ou com `Content-ID` inutilizável, nunca casam.

### Estados

| Estado | Quando ocorre | Campos extras |
|---|---|---|
| `resolved` | exatamente uma parte no escopo com `Content-Type` `image/*`, `Content-Transfer-Encoding` suportado (ou ausente, que vale 7bit) e escopo completo | `partPath`, `contentType`, `declaredAttachment` |
| `resolved-non-image` | exatamente uma parte no escopo com outro tipo (ou sem `Content-Type`, que vale `text/plain` por RFC 2045) | `partPath`, `contentType`, `declaredAttachment` |
| `missing` | nenhuma parte no escopo com esse CID, com escopo completo | `candidateCount` = 0 |
| `ambiguous` | duas ou mais partes no escopo com o mesmo CID, mesmo que o escopo esteja incompleto | `candidateCount` |
| `unsupported` | `unsupportedReason` indica o motivo (ver abaixo) | `candidateCount` |
| `remote` (não é CID) | esquema `http`/`https`; não é resolvido nem buscado | |
| `other` (não é CID) | `data:`, relativo ou outro esquema; não é resolvido | |

Motivos de `unsupported`:

- `malformed-reference`: `cid:` vazio, sem `@`, com percent-encoding inválido ou com caractere proibido.
- `truncated-reference`: a URL foi cortada na extração (`urlTruncated`), então o identificador é desconhecido.
- `incomplete-scope`: o percurso foi cortado por limite ou encontrou estrutura malformada, e a parte pode estar fora do que foi lido.
- `malformed-content-type`: a parte casada tem `Content-Type` que não é `tipo/subtipo` (por exemplo, `image/` cortado).
- `external-body`: a parte casada é `message/external-body`, cujo conteúdo está fora da mensagem.
- `unknown-encoding`: a imagem casada usa `Content-Transfer-Encoding` diferente de `7bit`, `8bit`, `binary`, `base64` ou `quoted-printable`.

Precedência: `ambiguous` vence sobre o escopo incompleto. Com escopo incompleto, `resolved`, `resolved-non-image` e `missing` viram `unsupported`, porque uma duplicata ou a parte procurada pode estar além do limite.

### Imagens não referenciadas

`unreferenced` lista as partes de imagem do escopo que nenhuma referência `cid:` usou. Inclui anexos de imagem sem `Content-ID`, que são o caso comum. Logo, a contagem não é sinal por si só. O campo é `null` quando não dá para afirmar: escopo incompleto ou lista de referências incompleta.

### Limites

| Constante | Valor | Origem |
|---|---|---|
| `MIME_MAX_PARTS` | 200 | reaproveitado de `mime-entries.ts` (MS-05) |
| `MIME_MAX_DEPTH` | 20 | reaproveitado de `mime-entries.ts` (MS-05) |
| `CID_MAX_REFERENCES` | 200 | espelha `MAX_IMAGE_REFERENCES` (MV-05). O domínio não importa a infraestrutura, então um teste garante que os dois valores são iguais |
| `CID_DISPLAY_MAX_LENGTH` | 120 | tamanho máximo do identificador redigido no resultado |

Ao atingir um limite, a resolução não falha. Marca `scopeTruncated` ou `referencesTruncated`.

### Privacidade

O resultado guarda estados, caminhos estruturais (`0.2.1`), tipos declarados, contagens e identificadores redigidos por `redactText` (`src/shared/redaction.ts`). Em um `Content-ID` como `logo@example.com`, o redigido vira `[redacted-email]`. Query e fragmento de `cid:` são removidos antes da redação. Nenhum CID bruto, nenhum corpo e nenhuma URL aparecem no resultado. O módulo não usa `fetch`, `console`, `browser.storage` nem `localStorage`, e um teste verifica isso no código-fonte.

### Limitações

- Não é verificado se a parte está disponível localmente. `resolved` é só metadado.
- O tipo de imagem vem só do `Content-Type` declarado. Não há detecção por conteúdo. `image/svg+xml` conta como imagem. `application/octet-stream` com extensão `.png` não conta.
- `multipart/related` e ramos de `multipart/alternative` não são separados. Duplicata em qualquer ramo do escopo gera `ambiguous`.
- `declaredAttachment` não altera o estado: uma imagem anexada com CID ainda é `resolved`, e o campo sinaliza isso.
- Um `Content-ID` sem `@` não pode ser referenciado por `cid:`, porque a referência exige `@`.
- O redigido de CID quase sempre mostra `[redacted-email]`. Isso é intencional, mas reduz o valor de depuração.
- Não há integração ao pipeline de análise passiva. O leitor do Thunderbird (`thunderbird-email-reader.ts`) e os tipos (`thunderbird.d.ts`) não mudaram. A integração fica para #50 e #54.
- O formato real de `headers` do `messages.getFull` (caixa das chaves e presença de `Content-ID` em todas as partes) ainda precisa de verificação com e-mails reais.

### Testes

`tests/domain/mime/cid-resolution.test.ts` cobre os cinco estados, caixa e `<>`, percent-encoding, `multipart` aninhado, `message/rfc822` aninhada, partes sem CID, anexos declarados, `cid:` malformado, `external-body`, `Content-Type` cortado, CTE desconhecido, limites de partes, profundidade e referências, imagens não referenciadas, integração com o extrator, invariante de não leitura de `body` (corpos com getter que lança) e um invariante de código-fonte. Os fixtures usam apenas `example.com`, `example.net` e `example.org`.
