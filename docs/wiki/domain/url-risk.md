# URL Risk (estático)

`src/domain/url-risk/` analisa **strings de URL** e produz sinais explícitos por link. É um módulo puro: não faz rede, DNS, `fetch`, não abre URLs e não resolve redirecionamentos. Não emite veredito.

## Regra central

Sinal estático não é veredito. Uma divergência entre texto visível e destino pode ser legítima (marcação de e-mail, rastreamento, reescrita de Safe Links). Por isso:

- Cada sinal diz **o que foi observado** e tem uma `claim`:
  - `observed`: fato estático sobre a string da URL.
  - `expected_pattern`: padrão com origem comum e legítima (rastreador, reescritor). Não verificado.
  - `not_verified`: a análise não conseguiu decodificar o destino. **Não é um resultado negativo.**
- Nenhum sinal afirma que um redirecionamento foi seguido, verificado ou resolvido.
- Todo link devolve `redirectResolution: 'not_attempted'`.

## Entrada e saída

```ts
assessUrlRisk(links: readonly { href: string; visibleText?: string | null }[], lookup: PublicSuffixLookup): UrlRiskBatch
```

- O módulo não recebe corpo, cabeçalhos nem `EmailMessage`. Quem chama extrai os `href`s e o texto visível antes (o texto de URLs puras pode vir de `extractPlainTextUrls`, MS-06).
- `lookup` é a porta de PSL (`PublicSuffixLookup`), implementada na infraestrutura (`lookupPublicSuffix`).
- A saída contém **somente hosts** (ASCII) em `destinationHost`, `visibleHost` e nos campos `host`/`relatedHost` dos sinais. Caminho, query e fragmento não são devolvidos.

### Sinais

| Código | Claim | Quando |
|---|---|---|
| `VISIBLE_DESTINATION_MISMATCH` | observed | Domínio registrável do texto visível difere do destino |
| `LOOKALIKE_DESTINATION` | observed | Domínio do destino parece com o visível (substituição `1`→`l` etc. ou distância de edição ≤ 2) |
| `IP_LITERAL_HOST` | observed | Host é IPv4 ou IPv6 literal (inclui formas decimais/hex normalizadas pelo parser) |
| `URL_SHORTENER` | observed | Domínio registrável está na lista de encurtadores |
| `EMBEDDED_REDIRECT_TARGET` | observed | Parâmetro de redirecionamento contém uma URL http(s) (até 2 níveis, até 10 por link) |
| `EMBEDDED_TARGET_DIFFERENT_DOMAIN` | observed | Destino embutido tem domínio diferente do destino externo |
| `KNOWN_REWRITE_WRAPPER` | expected_pattern | Host casa com uma regra de reescrita conhecida |
| `REWRITE_TARGET_MATCHES_VISIBLE` | observed | Destino decodificado de uma reescrita tem o mesmo site do texto visível |
| `REWRITE_TARGET_NOT_DECODED` | not_verified | Reescrita conhecida cujo destino não pode ser extraído estaticamente |
| `TRACKING_HOST_EXPECTED` | expected_pattern | Divergência visível→destino aponta para rastreador de e-mail marketing (não é contada como mismatch) |
| `MIXED_SCRIPT_HOST` | observed | Rótulo mistura letras latinas com cirílicas ou gregas |
| `PUNYCODE_HOST` | observed | Algum rótulo ASCII começa com `xn--` |
| `USERINFO_IN_URL` | observed | URL contém usuário ou senha |

`scope` indica se o sinal vem do destino do `href` (`destination`) ou de um destino embutido/decodificado (`embedded`).

### Exceções explícitas

- **Marketing e rastreamento:** host de rastreador conhecido gera `TRACKING_HOST_EXPECTED` em vez de mismatch. Destinos embutidos em um rastreador não geram `EMBEDDED_TARGET_DIFFERENT_DOMAIN`.
- **Safe Links e outras reescritas:** o host do reescritor não é comparado com o texto visível. Quando o destino decodificado tem o mesmo site do texto visível, o sinal `REWRITE_TARGET_MATCHES_VISIBLE` é emitido. Quando não pode ser decodificado, emite-se `REWRITE_TARGET_NOT_DECODED` (não verificado).
- **Mesmo site:** `www.example.org` e `example.org` são o mesmo site; subdomínios do mesmo domínio registrável não geram mismatch.

## Malformados e limites

| Motivo (`malformedReason`) | Caso |
|---|---|
| `invalid_href` | não é string |
| `empty_href` | vazio ou só espaços |
| `href_too_long` | mais de 2048 caracteres |
| `missing_scheme` | sem esquema (`example.org/x`) |
| `unsupported_scheme` | esquema diferente de http/https |
| `invalid_url` | rejeitado pelo parser WHATWG |
| `invalid_host` | host sem forma ASCII válida |

Limites (`limits.ts`): 200 links por chamada (excedente em `omitted`/`truncated`), texto visível até 300 caracteres (acima disso é ignorado), 50 parâmetros por URL inspecionados, profundidade 2 de embutidos, 10 destinos embutidos por link. Entrada que não é array devolve lote vazio.

## Listas de referência

`reference-lists.ts` contém decisões de produto, não um feed autoritativo:

- **Encurtadores:** lista pequena de serviços públicos conhecidos, por domínio registrável.
- **Rastreadores de marketing:** lista pequena de provedores de envio de e-mail conhecidos.
- **Parâmetros de redirecionamento:** nomes comuns (`url`, `u`, `q`, `target`, `next`, `redirect`…).
- **Regras de reescrita:** Microsoft Safe Links, Proofpoint URL Defense (v2 e v3), redirecionamento do Google (`/url`), Barracuda Link Protect e Mimecast (somente reconhecido, destino não decodificado).

Os formatos das reescritas seguem a documentação pública de cada fornecedor e **não foram validados contra os serviços reais**. Proofpoint v2 usa `-` para `%` e `_` para `/` no parâmetro `u`, aplicado antes da decodificação percentual.

## Limitações

- **Sem resolução de redirecionamento.** O módulo nunca segue um link. Um encurtador ou reescritor cujo destino não está na string fica sem destino conhecido, e isso não significa que o destino seja seguro.
- **Sem reputação.** Não há consulta a listas de bloqueio, WHOIS, idade de domínio ou inteligência de ameaça (essas consultas são externas e manuais, em outros módulos).
- **Sem marca.** Lookalike compara o texto visível com o destino, não com um catálogo de marcas. Um link sem texto visível não gera lookalike.
- **Sem avaliação de risco combinada.** Não há pontuação nem veredito. Decidir o que fazer com os sinais é papel de camadas superiores (`security-evidence`, MS-16/MS-21b).
- **Listas são aproximadas e não exaustivas.** Novos encurtadores, rastreadores ou formatos de reescrita exigem revisão manual.
- **Visível como domínio ou URL.** Só texto que é inteiramente uma URL http(s) ou um domínio com caminho opcional é interpretado. Frases com domínio embutido são ignoradas.

## Migração

- Nenhum consumidor atual. O módulo é novo e não altera `security-signal-detector.ts` nem `src/domain/security-evidence/`.
- Integração futura (fora deste módulo): quem extrai links do e-mail (infraestrutura/aplicação) deve passar apenas `href` e texto visível, e persistir somente os códigos de sinal e hosts, nunca as URLs completas.
- Ao adicionar um sinal: incluir o código em `URL_RISK_SIGNAL_CODES`, a `claim` em `CLAIM_BY_CODE` (`assess-links.ts`) e um teste positivo. O teste de invariantes falha se um código fora da enumeração for emitido.
- Ao alterar listas ou regras de reescrita: revisar a fonte documentada em `reference-lists.ts` e ajustar os testes de negativos (`tests/domain/url-risk/assess-links.test.ts`).
