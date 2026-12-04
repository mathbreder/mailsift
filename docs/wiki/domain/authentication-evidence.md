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

- **Trusted identifier discovery is not implemented.** The caller must supply the `authserv-id` of the receiving server for the account. How the add-on learns it (for example from account or server configuration) is a future integration task. With no identifier, every result is `unknown`.
- **DMARC policy is not read.** The MS-05 parser strips RFC 5322 comments before parsing, so `(p=reject)` and similar tags are not available. `unknown` covers this case, and the policy never changes the outcome.
- **DMARC alignment modes are assumed relaxed.** The record's `adkim` and `aspf` tags are not visible here.
- **Receiver-reported results are not re-verified.** The module does not recompute SPF or DKIM. It trusts the topmost header from a trusted server, as RFC 8601 intends. A trusted server that writes a forged header above its own is outside this module's reach, and it depends on the receiving server stripping pre-existing headers with its own `authserv-id`.
- **Header ordering must be preserved** by the caller: topmost first.
- **ARC chain validation and `Received`-chain forwarding detection** are not implemented. ARC is only counted as present or absent.

## Migration

This is additive. Nothing in the existing detector changed.

- `parseAuthenticationResults` (MS-05) is unchanged, and all of its public behavior, limits and tests remain as they were.
- `trustedDmarcResult` in `src/domain/security-signal-detector.ts` is still the path that feeds the `auth_dmarc_fail` signal. It is not modified and not yet replaced. The new module has no callers yet.
- Behavior differences a future migration will introduce:
  - The legacy function splits on `;` without the MS-05 parser's comment and quote handling.
  - The legacy function does not check `header.from`. The new module reports `dmarc_header_from_mismatch` where the legacy path would report the result.
  - The legacy function returns `undefined` for a missing or untrusted result, which is the same signal absence the detector treats as "no signal". The new module distinguishes `unknown` from `not_detected` in the evidence, so a consumer that needs the difference must use `assessAuthentication`.
- Code that reads `auth_dmarc_fail` from `DetectedSignal` keeps working. Code that wants the new states should call `assessAuthentication` with the trusted identifier list and the parsed From domain.
