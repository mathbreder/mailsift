# Authentication Evidence

> How SPF, DKIM and DMARC results from the receiving server become trusted, typed evidence, and when they stay `unknown`.

**Files:** `src/domain/authentication/authentication-assessment.ts` (`assessAuthentication`), `src/domain/authentication/authentication-outcome.ts` (`normalizeAuthOutcome`), `src/domain/authentication/alignment.ts` (`resolveAlignmentDomain`, `domainOfMailbox`, `checkAlignment`), `src/domain/mime/authentication-results.ts` (MS-05 parser, reused unchanged)

---

## Core rule

Authentication being present is **not** proof of malicious intent, and `unknown` is **not** `not_detected`.

- `detected`: the trusted receiving server recorded `dmarc=fail` for this message.
- `not_detected`: the trusted server recorded `dmarc=pass` or `dmarc=none`.
- `unknown`: anything else, including no trusted server, no trusted header, no DMARC result, an evaluation error, an unrecognized keyword, or a result bound to a different From domain.

## Trust rules

The input is `Authentication-Results` values (topmost first), the account's trusted `authserv-id` list, and the visible From domain.

1. Only the **topmost** header whose `authserv-id` is trusted is used. Lower headers from the same server are older hops and are ignored. Headers from other servers are ignored, so a header injected above the real one by a non-trusted hop cannot set the result.
2. No configured trusted identifier gives `unknown` with reason `no_trusted_authserv_configured`.
3. Configured identifiers are trimmed and lowercased. Blank entries are dropped. Only the first 10 entries are read (`MAX_TRUSTED_AUTHSERV_IDS`).
4. No trusted header gives `unknown` with reason `no_trusted_header`.
5. The trusted header is parsed by the MS-05 parser, which caps input at 20 headers and 4,096 characters per header. Malformed headers are dropped by that parser and count as "no trusted header".

## Results and outcomes

Each mechanism gets one `outcome` (`pass`, `fail`, `softfail`, `none`, `unknown`) and, when it is `unknown`, an `unknownReason`. The rule is strict: `unknownReason` is set exactly when the mechanism is `unknown`.

| Method | Keyword | Outcome |
|---|---|---|
| spf | `pass` / `fail` / `softfail` | `pass` / `fail` / `softfail` |
| spf | `neutral`, `none` | `none` |
| dkim | `pass` / `fail` / `none` | same |
| dmarc | `pass` / `fail` / `none` | same |
| dmarc | `bestguesspass` | `none` (no policy asserted) |
| any | `temperror`, `permerror` | `unknown`, reason `evaluation_error` |
| any | any other keyword (for example `dkim=policy`, `dmarc=softfail`) | `unknown`, reason `unrecognized_result` |
| any | method absent from the trusted header | `unknown`, reason `method_missing` |

Keywords are matched case-insensitively. Keywords are checked against the method they appear under: `softfail` is not a valid DMARC result, so it is `unknown` there.

## DMARC binding

The DMARC result only applies to the message if it describes its From domain:

- The visible From domain must be valid. Otherwise the result is `unknown` with reason `invalid_from_domain`.
- If the DMARC result carries `header.from` and it does not match the visible From domain exactly (ASCII form, after normalization), the result is `unknown` with reason `dmarc_header_from_mismatch`. A malformed `header.from` is handled the same way.
- A DMARC result without `header.from` is accepted. The result came from the same message the add-on is reading.

## Alignment

Alignment is reported for information and does not decide DMARC by itself. It uses **relaxed** alignment (RFC 7489): two domains align when they are equal or share a registrable domain, computed with the caller's `PublicSuffixLookup`.

- SPF identity: the domain of `smtp.mailfrom`. For the null sender (`<>`), the domain of `smtp.helo`.
- DKIM identity: `header.d` of each signature.
- `alignedPass` is true when SPF passes and is aligned, or when any DKIM signature passes and is aligned.
- A missing identity or missing From domain gives alignment `unknown`, never `misaligned`.

Only domains are ever returned in the output (`identityDomain`). Local parts are discarded.

## Forwarding

Forwarding breaks SPF (the forwarder is not in the original domain's SPF record) and often DKIM (body or headers are modified). Therefore:

- A misaligned SPF pass or fail, on its own, is never evidence. It appears only in `spf.alignment`.
- A DMARC fail still reports `detected` when the trusted server recorded it, because the server did evaluate it. With `forwarded: true`, the evidence is adjusted to `phishingConfidence: 'low'` and `falsePositiveRisk: 'high'`.
- The caller supplies `forwarded`. This module does not infer forwarding from headers, because `Authentication-Results` alone cannot show it.

## ARC

`arcPresent` is reported in `arc.present` for context only. It never changes `trust`, any outcome, or the evidence status. An ARC chain is not proof of authenticity.

## Evidence output

`assessAuthentication` returns `evidence: SecurityEvidence` for rule `auth.dmarc_fail`, using the v1 contract in `src/domain/security-evidence/evidence.ts`. It passes `validateSecurityEvidence`.

| Status | `detectionConfidence` | `phishingConfidence` | `falsePositiveRisk` |
|---|---|---|---|
| `detected` | `high` | `medium` (`low` if forwarded) | `medium` (`high` if forwarded) |
| `not_detected` | `high` | `medium` (`low` if forwarded) | `medium` (`high` if forwarded) |
| `unknown` | `unknown` | `unknown` | `medium` |

The phishing and false-positive values are the calibration in `LEGACY_EVIDENCE_CALIBRATION`, so the evidence matches the legacy signal. The `not_detected` row uses the same values, because they describe the rule, not the observation. These are hand-set judgments, not measured rates.

## Limitations

- **Trusted identifier discovery is not implemented.** The `authserv-id` comes only from the user's configuration (see "Fonte de authserv-id e encaminhamento"). Automatic discovery is not done. With no identifier, every result is `unknown`.
- **DMARC policy is not read.** The MS-05 parser strips RFC 5322 comments before parsing, so `(p=reject)` and similar tags are not available. `unknown` covers this case, and the policy never changes the outcome.
- **DMARC alignment modes are assumed relaxed.** The record's `adkim` and `aspf` tags are not visible here.
- **Receiver-reported results are not re-verified.** The module does not recompute SPF or DKIM. It trusts the topmost header from a trusted server, as RFC 8601 intends. A trusted server that writes a forged header above its own is outside this module's reach, and it depends on the receiving server stripping pre-existing headers with its own `authserv-id`.
- **Header ordering must be preserved** by the caller: topmost first.
- **ARC chain validation and `Received`-chain forwarding detection** are not implemented. ARC is only counted as present or absent.

## Migração de auth_dmarc_fail

O sinal `auth_dmarc_fail` (em `src/domain/security-signal-detector.ts`) agora é calculado por `assessAuthentication`. A função antiga `trustedDmarcResult`, que só lia o campo `dmarc=` do primeiro cabeçalho de um authserv-id confiável, foi removida. Ela não tinha outros consumidores.

- **(a) Vínculo com o From.** O sinal exige que o resultado DMARC descreva o domínio do From. Se o `header.from` do resultado for divergente, o resultado vira `unknown` (`dmarc_header_from_mismatch`) e o sinal não é emitido. Antes, um `dmarc=fail` de outro domínio podia gerar o sinal.
- **(b) Mesmo parser e mesma seleção.** O sinal usa o parser MS-05 (`parseAuthenticationResults`) e a mesma seleção de authserv-id do módulo novo. Só o cabeçalho confiável mais alto é lido. Cabeçalhos de outros servidores são ignorados.
- **(c) Severidade e pontuação inalteradas.** Código `auth_dmarc_fail`, rótulo, severidade `high`, `scoreImpact` 25 e explicação continuam iguais.

Efeitos observáveis, além do vínculo com o From:

- Um resultado DMARC sem `header.from` continua valendo, como antes.
- Sem authserv-id configurado, ou sem cabeçalho confiável, não há sinal.
- Comentários e aspas no cabeçalho são tratados pelo parser MS-05, e não pelo `split(';')` simples de antes.

## Fonte de authserv-id e encaminhamento

Decisões tomadas para esta etapa:

- **(i) Authserv-id vem só da configuração do usuário.** Os valores vêm de `trustedAuthServIds`, em `src/infrastructure/settings/auth-verification-settings.ts`. Não há derivação automática. Cabeçalhos observados podem ser forjados, e o hostname do servidor IMAP nem sempre coincide com o authserv-id. Por exemplo, o Gmail usa `mx.google.com`. Lista vazia significa que nenhum resultado é confiável, então todo mecanismo fica `unknown`, e o sinal `auth_dmarc_fail` não é emitido.
- **(ii) `forwarded` não é inferido nesta etapa.** O detector não passa `forwarded` para `assessAuthentication`. O sinal `auth_dmarc_fail` não depende dele. Encaminhamento só reduz a confiança de phishing na evidência (`LEGACY_EVIDENCE_CALIBRATION`, ver a seção Evidence output), e essa redução não se aplica ao sinal legado.
