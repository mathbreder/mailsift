# Evidence Correlation

> How repeated security signals are grouped by correlation key, counted once per key, and combined into the credential + impersonation composite rule (MS-15, issue #16).

**Files:** `src/domain/security-evidence/correlation.ts` (`senderCorrelationKey`, `linkCorrelationKey`, `correlateSignals`, `composeCredentialImpersonation`), `src/domain/security-signal-detector.ts` (`detectSecuritySignals`, which now routes every signal through the correlation step), `src/domain/security-verdict.ts` (`DetectedSignal.occurrences`), `src/domain/security-evidence/rule-registry.ts` (`composite.credential_impersonation`)

---

## Core rule

A signal's score is counted **once per correlation key**, not once per occurrence. Every occurrence is still recorded, as a count and a bounded sample of positions. Occurrences never carry text from the email.

- Two occurrences of the same code under the same key: one `scoreImpact`, `occurrences.count = 2`.
- The same code under two keys: two contributions, one per key.
- Different codes under the same key: separate contributions. Correlation never merges rules.

## Correlation keys

The key is the **registrable domain (eTLD+1)** from the Public Suffix List (`registrableDomain`, via the `lookup` port), lowercased. The registrable domain is the boundary used by brand and sender checks, so a key matches what the rest of the detector already compares.

| Key | Built from | Signals grouped under it |
|---|---|---|
| `sender:<rd>` | registrable domain of the From address | `auth_dmarc_fail`, `punycode_domain`, `brand_lookalike`, `dangerous_attachment` |
| `link:<rd>` | registrable domain of the `href` host | `link_shortener`, `ip_literal_link`, `link_text_mismatch` |
| `message` | none (message-wide) | `credential_request`, `urgent_account_threat`, `unexpected_billing`, `artificial_urgency` |
| none (passthrough) | not correlated | `reply_to_mismatch`, `first_contact`, `known_blocked_sender`, `known_trusted_sender`, `unusual_link_domain`, `unusual_attachment_type` |

Why this key:

- The registrable domain is already the identity boundary in the detector (`checkDomainLookalike`, `assessAuthentication` alignment, `SHORTENER_REGISTRABLE_DOMAINS`) and in the sender profile. No new normalization is introduced.
- Attachments have no domain of their own, so they are owned by the sender. This is the only key that attachments can be correlated to without reading attachment bytes.
- Empty or malformed domains map to `sender:unknown` or `link:unknown`, so malformed input forms one group instead of many.

## Occurrences

`DetectedSignal.occurrences` is present on every correlated signal:

```ts
occurrences?: { count: number; sample: { source: 'sender' | 'link' | 'attachment' | 'message'; index: number }[] }
```

- `count`: all occurrences under the key, with no cap.
- `sample`: the first `CORRELATION_SAMPLE_LIMIT` (5) occurrences in input order.
- `index`: position in the caller's `links` or `attachmentNames` array. It is never the text, the href, or the file name.

## Composite rule: `credential_impersonation`

The rule fires when a **credential request** and an **impersonation signal** are both present in the message:

- Credential evidence: the legacy `credential_request` signal, or a non-suppressed `credential_request` group from `detectSocialEngineering`. Credential evidence is message-level, so it joins every group that carries an impersonation signal.
- Impersonation signals: `brand_lookalike`, `punycode_domain` (sender group), and `link_text_mismatch` (link group).

Behavior:

- Emitted at most **once per message**, with `severity: 'high'`, `scoreImpact: 20`.
- `occurrences.count` is the number of distinct impersonation groups (sender or link keys). `sample` holds the impersonation occurrences.
- Registered as rule `composite.credential_impersonation` (version 1, category `composite`, legacy code `credential_impersonation`).
- Its severity is `high`, so it is never removed by the sender trust flags (`applyTrustFlags` only suppresses non-critical codes). Address trust therefore cannot silence it.

## Score effects

The total stays `min(100, sum of scoreImpact)`. The changes against the pre-MS-15 behavior are:

| Message | Before | After |
|---|---|---|
| Two links with a text mismatch to the same destination | 30 + 30 + 5 = 65 | 30 + 5 = 35 |
| Two dangerous attachments from the same sender | 30 + 30 + 5 = 65 | 30 + 5 = 35 |
| Two links to two different mismatched destinations | 65 | 65 (unchanged) |
| Credential request + Unicode sender (`punycode_domain`) | 30 + 30 + 5 = 65 | 30 + 30 + 20 + 5 = 85 |
| Credential request + link text mismatch | 65 | 85 |
| Credential request alone, or impersonation alone | unchanged | unchanged |

A message that reaches the composite rule can change classification through `constrainClassification`, because the floor is `ESCALATION_SCORE_FLOOR` (20) and the score moves up.

## Classification constraints (`constrainClassification`)

The AI verdict is passed through `constrainClassification` (`src/domain/security-signal-detector.ts`) before it is stored. The full rule order, including the MS-16 rules for blocked senders, critical evidence and unknown coverage, is in [verdict-policy.md](verdict-policy.md). The rules that concern the evidence correlation are:

| AI classification | Condition | Result | `reason` |
|---|---|---|---|
| `trusted` | `known_trusted_sender` is in the signals and no `known_blocked_sender` or `critical` signal is present | kept | none |
| `trusted` | `known_blocked_sender` or any `critical` signal present | `needs_manual_review`, `adjusted: true` | `blocked_overrides_trust` or `critical_evidence_overrides_trust` |
| `trusted` | no `known_trusted_sender` (including score 0 and no signals) | `probably_safe`, `adjusted: true` | `trust_requires_user_mark` |
| `suspicious` or `possible_phishing` | score below `ESCALATION_SCORE_FLOOR` (20) | `probably_safe`, `adjusted: true` | `escalation_unsupported` |
| `suspicious` or `possible_phishing` | score at or above 20 | kept | none |
| any other value | - | unchanged | none |

- The signals argument is optional and defaults to none. A caller that omits it gets the fail-closed result: `trusted` is always downgraded.
- The use case (`AnalyzeEmailSecurityUseCase.buildVerdict`) appends a Portuguese reason to the verdict for each adjustment. For `trust_requires_user_mark` the text is "Classificação ajustada: confiança exige marca do usuário."
- Authentication results (SPF, DKIM, DMARC) are **not** trust evidence. `assessAuthentication` exposes `alignedPass`, but an aligned pass only shows that the sender domain controls the signing keys. An attacker can register a domain and pass aligned DKIM for it, so that pass does not establish that the sender is safe. Only the user's explicit mark grants `trusted`.
- The only way to get `trusted` is the user's mark, which is stored by the sender profile (`known_trusted_sender`, domain level, `-40` score impact). Address-level trust does not add `known_trusted_sender`, so it does not grant `trusted` by itself.

## Phishing action reconciliation

`reconcileSuggestedAction` (`src/domain/suggested-action.ts`) returns `review` when the security classification is `possible_phishing` or `suspicious` and the organizational `suggested_action` is `ignore`. Otherwise it returns the original action. `review` is used instead of a new `junk` or `delete` action because `ALLOWED_ACTIONS` is the validation whitelist of the organizational contract. It is applied by `AnalyzeEmailSecurityUseCase` to the organizational history entry of the same message, after the security verdict is recorded. See [verdict-policy.md](verdict-policy.md) for the wiring point and its reason.

## Contract

- `SecurityEvidence` (`evidence.ts`) and `validateSecurityEvidence` are **unchanged**. Every signal produced by `detectSecuritySignals`, including the composite, maps to a registered rule through its legacy code, and `adaptLegacySignals` plus `validateSecurityEvidence` accept the result.
- `SECURITY_RULE_REGISTRY_VERSION` stays `1`. The change is additive: one new rule id, and `SECURITY_RULE_IDS` grows by one entry.
- Occurrence counts are not part of `SecurityEvidence` v1. They live on `DetectedSignal.occurrences`, which is part of the verdict output.

## Limitations

- **The verdict consumes only the legacy signals.** `brand`, `url-risk`, `attachment-metadata` and `social-engineering` modules are not connected to the verdict pipeline (`src/application/passive-analysis-pipeline.ts`). Their correlation key is not applied to their own outputs. Connecting them would change `src/application/`, which MS-15 did not touch.
- **Subdomains share a key.** `a.example.net` and `b.example.net` map to `example.net`. This is intended, because the registrable domain is the identity boundary. It also means two unrelated services on one registrable domain count as one group.
- **Keys are not exposed on the signal.** `DetectedSignal` carries `occurrences` but not the key string. The key is an internal grouping of the detector.
- **The composite weight (20) is hand-calibrated**, like the other legacy weights. It is not measured.
- **Only the first occurrences are sampled.** Later occurrences are counted but not listed.
- **Reply-To and history signals are not correlated.** They are single per message already.
- **Attachments are sender-owned.** A dangerous attachment that the sender did not actually send is still attributed to the From domain. The detector cannot tell which attachments belong to which sender.

## Migration

- `DetectedSignal.occurrences` is optional. Verdicts stored before MS-15 have no `occurrences` and remain valid. Nothing is rewritten on read.
- `riskScore` values for messages with repeated links or attachments go **down** (see the table above). Stored history scores are not recomputed.
- Code that filters signals by code gets one new code, `credential_impersonation`, on messages where it fires.
- No Standard-build code or CI path is involved. The Integrated build picks this up through the usual `pnpm build:integrated`.
