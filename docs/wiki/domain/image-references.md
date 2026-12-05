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

## Integração

Esta página descreve só o extrator. A integração ao pipeline de análise passiva fica para outra issue (MV-03 ou MV-04). Até lá, nenhum módulo de classificação, veredito, transporte ou UI consome estas referências.

## Testes

`tests/infrastructure/html/image-references.test.ts` cobre casos positivos, negativos, malformados, limites, ordem do documento, fidelidade do parser e um invariante que verifica a ausência de `fetch`, `XMLHttpRequest`, `console`, `browser.storage`, `localStorage`, `Image(` e `new URL(` nos dois módulos. Os fixtures usam apenas `example.com`, `example.net`, `example.org` e IPs de documentação.
