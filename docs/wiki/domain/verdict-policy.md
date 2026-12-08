# Verdict Policy

Scope of MS-16 (issue #17): the security verdict keeps four readings separate, and the policy decides how they combine. The code lives in `src/domain/analysis-coverage.ts` and `src/domain/security-signal-detector.ts` (`constrainClassification`, `detectSecuritySignals`), with the reconciliation in `src/domain/suggested-action.ts`. The use case that wires them together is `AnalyzeEmailSecurityUseCase`.

The module is pure: no network, no `console`, no `browser.storage`, no `localStorage`. `tests/domain/verdict-policy/invariants.test.ts` checks that by reading the source.

## The four readings

| Reading | Field | Meaning |
|---|---|---|
| Risk | `riskScore` (0-100) | Sum of the deterministic `scoreImpact` values, clamped. Unchanged by MS-16 except for the trust rule in section 3. |
| Classification | `classification` | What the verdict says. Computed first from the deterministic evidence (`deterministicClassification`). The AI can only raise it (section AI independence). |
| Coverage | `coverage` | How much of the analysis was possible. See section 2. |
| Confidence | `analysisConfidence` | Deterministic `high`, `medium` or `low`, read from the coverage level. |

The AI's own `confidence` field (`low`, `medium`, `high`) still exists and keeps its meaning. The policy does not read it.

Coverage records authentication, links, attachments and (when supplied by the reader) bounded content extraction:

- `authentication`: `verified` when the trusted `Authentication-Results` header gave at least one evaluable SPF, DKIM or DMARC result, `unverified` otherwise.
- `links`: `{ total, analyzed }`. A link is analyzed when its href is a parseable absolute URL.
- `attachments`: `{ total, inspected }`. Attachments are inspected by name only. Bytes are never read, so "inspected" does not mean the content was analyzed.
- `content`: text, HTML and MIME states (`analyzed`, `truncated`, `absent`, `malformed` or `unknown`). This records extraction only; it does not add risk signals or modify the score.

`level` is derived:

| Level | Rule | Confidence |
|---|---|---|
| `unknown` | authentication is `unverified` | `low` |
| `partial` | authentication is `verified`, and some link/attachment was not covered or content extraction is absent, truncated, malformed or unknown | `medium` |
| `complete` | authentication is `verified`, and every link and attachment was covered | `high` |

## Constraint order (`constrainClassification`)

The AI classification passes through these rules in order. The first rule that changes it sets the `reason`.

1. **`trusted` needs the user's mark, and blocking or critical evidence outranks it.**
   - `known_blocked_sender` present: `needs_manual_review` (`blocked_overrides_trust`).
   - Any signal with `severity: 'critical'`: `needs_manual_review` (`critical_evidence_overrides_trust`).
   - No `known_trusted_sender`: `probably_safe` (`trust_requires_user_mark`).
2. **Escalation floor.** `suspicious` or `possible_phishing` below `ESCALATION_SCORE_FLOOR` becomes `probably_safe` (`escalation_unsupported`).
3. **Unknown authentication coverage.** `trusted` or `probably_safe` becomes `needs_manual_review` (`coverage_unknown`) when coverage is `unknown` and there is no `known_trusted_sender`. The user's mark is explicit evidence for sender trust, so it is not overridden by unknown authentication alone.
4. **Incomplete primary content.** `trusted` or `probably_safe` becomes `needs_manual_review` (`primary_content_unavailable`) when the extracted text, HTML or MIME structure is absent, truncated, malformed or unknown. A user trust mark cannot establish that unseen message content is safe. This does not change the risk score or override a supported high-risk verdict.

Other values pass through unchanged. A caller that omits `signals` gets the fail-closed result. `coverage` remains optional for source compatibility, but omitting it cannot support a safety claim: the result becomes `needs_manual_review` because primary content was not proven analyzable. A `coverage` value that is `null` or malformed also fails closed.

## Trust and critical evidence

The `known_trusted_sender` signal (`-40`) is the only trust reduction. When any signal in the message has `severity: 'critical'`, that reduction is set to `0`. The signal stays in `detectedSignals` with an explanation saying the mark has no effect, so the list remains honest. Critical impacts and the total are not reduced by trust.

`known_blocked_sender` outranks trust in rule 1 above. Both marks can be stored on one domain, and the verdict still cannot be `trusted`.

## Coverage and safety

Unknown authentication coverage and incomplete primary content are separate gaps; neither is negative evidence. The absence of signals is not evidence of safety when the sender could not be authenticated or when the message body could not be fully analyzed. Such messages require `needs_manual_review`, including when authentication passed but the primary content is absent. Explicit user trust can address unknown sender authentication, but it cannot cover unseen content. Escalations supported by deterministic evidence are not affected.

## Suggested action reconciliation

`reconcileSuggestedAction` turns the organizational `ignore` into `review` when the security classification is `possible_phishing` or `suspicious`. `review` is used because `ALLOWED_ACTIONS` is the organizational contract whitelist.

Wiring point: the organizational classification (`ClassifySelectedEmailUseCase`) runs first and saves its history entry. The security verdict is produced later, by `AnalyzeEmailSecurityUseCase`, which runs as a follow-up step. The verdict does not exist when the organizational entry is written, so the function is applied where the two results meet: after the security verdict is recorded, `AnalyzeEmailSecurityUseCase` updates the `suggestedAction` of the newest successful organizational entry for the same `messageId`. No other field changes. Entries of other messages, failed entries and entries with no `suggestedAction` are left alone.

The popup reads the organizational history directly, so it shows the reconciled action without any change to `src/ui/popup/`.

## Provisional thresholds

| Name | Value | Where | Role |
|---|---|---|---|
| `ESCALATION_SCORE_FLOOR` | 20 | `security-signal-detector.ts` | Minimum score for `suspicious` and `possible_phishing`, and for automatic move or junk (`decideAutomaticActions`). |
| `NOTIFICATION_RISK_THRESHOLD` | 61 | `analyze-email-security.use-case.ts` | Automatic analyses notify only at this score or above. Manual analyses always notify. |
| `POSSIBLE_PHISHING_SCORE_FLOOR` | 61 | `deterministic-verdict.ts` | Score at which the deterministic verdict becomes `possible_phishing` (MS-17). Same value as the notification threshold, but a separate constant with a separate role. |
| Score cap | 100 | `detectSecuritySignals` | Upper clamp of the sum. |
| `known_trusted_sender` impact | -40 | `detectSecuritySignals` | Domain-level trust reduction. Zeroed under critical evidence. |
| `known_blocked_sender` impact | 100 (critical) | `detectSecuritySignals` | Domain block. Address block adds a `high` signal with the same impact. |
| Critical severity | `severity: 'critical'` | signal `severity` | Rule 1 of the constraint order and the trust reduction rule. |
| Coverage levels | `complete`, `partial`, `unknown` | `analysis-coverage.ts` | Derived from facts, not from a numeric threshold. |

`POSSIBLE_PHISHING_SCORE_FLOOR` (61, MS-17) is the only score band of the deterministic classification. It is described in the AI independence section. The other thresholds above keep their role.

### Why these are provisional

- Signal weights are hand-calibrated. No labelled corpus measures false positives or negatives, so the floor and the notification threshold are estimates.
- `ESCALATION_SCORE_FLOOR` was set so that a single weak signal cannot escalate. It was not derived from a measured distribution.
- `unknown` coverage depends on one check, the trusted `Authentication-Results` header. Many legitimate messages have no such header, so the `needs_manual_review` result for them may be frequent. That rate is not measured yet.
- The `critical` severity was assigned per signal by hand. Changing one signal's severity changes trust behavior.

## Effect on examples (before and after MS-16)

All addresses are synthetic (`example.com`, `example.net`, `example.org`). The AI classification is the one proposed by the model before constraint.

| Case | Before: score, classification | After: score, classification, coverage |
|---|---|---|
| Domain trust mark, no signals, no authentication; AI `trusted` | 0, `trusted` | 0, `trusted` (explicit mark), coverage `unknown` |
| Domain trust mark and block; AI `trusted` | 60, `trusted` | 100, `needs_manual_review` (`blocked_overrides_trust`) |
| Domain trust mark plus link text mismatch; AI `trusted` | 5, `trusted` | 45, `needs_manual_review` (`critical_evidence_overrides_trust`) |
| Domain trust mark plus dangerous attachment; AI `trusted` | 5, `trusted` | 45, `needs_manual_review` (`critical_evidence_overrides_trust`) |
| Domain trust mark, verified authentication; AI `trusted` | 0, `trusted` | 0, `trusted`, coverage `complete` |
| No mark, no authentication, no signals; AI `trusted` | 5, `probably_safe` (`trust_requires_user_mark`) | 5, `needs_manual_review` (`coverage_unknown`) |
| No mark, no authentication, no signals; AI `probably_safe` | 5, `probably_safe` | 5, `needs_manual_review` (`coverage_unknown`) |
| No mark, verified authentication, no signals; AI `probably_safe` | 5, `probably_safe` | 5, `probably_safe`, coverage `complete` |
| No mark, no authentication, score 5; AI `suspicious` | 5, `probably_safe` (`escalation_unsupported`) | 5, `needs_manual_review` (`coverage_unknown`) |
| No mark, no authentication, credential request (score 55); AI `possible_phishing` | 55, `possible_phishing` | 55, `possible_phishing`, coverage `unknown` (unchanged) |
| Address-level block, no profile; AI `trusted` | 100, `probably_safe` (`trust_requires_user_mark`) | 100, `needs_manual_review` (`blocked_overrides_trust`) |

Stored history is not recomputed. Only new analyses follow the new policy.

## How to test a new threshold

1. Name the constant in the domain module and document it with JSDoc that says it is provisional. Do not add a `//` comment.
2. Add boundary tests in the style of `tests/domain/security-trust-constraint.test.ts`: the value minus one, the value exactly, and the value plus one. Assert the classification on both sides.
3. Add a negative case: the signal present but below the threshold, which must not escalate or trust.
4. Add a malformed case: a `NaN`, a negative value, or a missing field. Assert the fail-closed result.
5. If the threshold feeds automatic actions, test `decideAutomaticActions` at the same boundaries.
6. Update the table in this page and the effect examples. Record the before and after values in the change description.
7. Keep the invariant test passing. The domain modules must not gain network, console, or storage calls.

## AI independence (MS-17)

Scope of MS-17 (issue #18): the security verdict is complete without the AI. The AI is an optional complement that can explain the verdict or raise its classification. It is never required to produce the base verdict. The domain code is in `src/domain/deterministic-verdict.ts`. The use case that wires it is `AnalyzeEmailSecurityUseCase`, and the deterministic readings come from `runPassiveAnalysis`.

### Two classifications

| Field | Meaning |
|---|---|
| `deterministicClassification` | Computed by `deterministicClassificationOf` from `riskScore`, `detectedSignals` and `coverage`. No AI input. |
| `classification` | The final value. Equals the deterministic one, or the AI proposal merged by `mergeAiProposal` when the proposal is higher. |
| `aiStatus` | `applied`, `skipped` (with `disabled`), or `unavailable` (with `ai_unavailable`, `ai_timeout` or `ai_contract_error`). |

### Prompt-injection gate

The gate is `injectionGate(score)` in `src/domain/injection-gate.ts`. It is pure and has no dependencies. The score is the `confidence` field of `InjectionSuspicion`, produced by `detectPromptInjection` in `src/domain/prompt-injection-detector.ts` (sum of the matched pattern weights, capped at 100). The bands follow the security model in `CLAUDE.md`: scores of 30 (medium) or 60 (high) block classification entirely, and low-severity matches proceed with a warning.

| Score | Decision | Effect |
|---|---|---|
| 0 | `normal` | Full analysis, AI allowed. |
| 1 to 29 | `warn` | Full analysis, AI allowed. A fixed warning note is added to `reasons` and a log line is written. Neither contains email content. |
| 30 to 59 | `block` | No signal collection, no AI call, no tags, no verdict. Only a failed history entry (metadata and the error text, no classification). |
| 60 or more | `block` | Same as 30 to 59. |
| Missing, negative, `NaN`, infinite or not a number | `block` | Fails closed, same as 30 to 59. |

The constants are `INJECTION_MEDIUM_SCORE` (30) and `INJECTION_HIGH_SCORE` (60). The gate runs in `runPassiveAnalysis` before any signal collection, so a blocked message returns `injection-detected` as on `main`, and `AnalyzeEmailSecurityUseCase` stops before the AI client is created. The block does not depend on whether the AI is enabled.

Blocking under injection also means that no deterministic evidence is collected for that message. Collecting evidence from a message that carries an injection attempt is a separate topic, handled in another issue.

### Scope of AI independence

AI independence covers only an AI that is disabled, unavailable, timed out or returning an invalid response. It does not relax the injection gate. The AI path maps failures by their typed class (`AiTransportError` with code `TIMEOUT`, `AiParseError`, `AiSchemaError`), whether the client returns them as a failure or throws them, so any provider that implements the same client interface behaves the same way.

### Deterministic classification

Rules, in order. The first match wins:

1. Malformed score (not finite, below 0 or above 100) or a signal list that is not a list: `needs_manual_review`.
2. `riskScore >= 61` (`POSSIBLE_PHISHING_SCORE_FLOOR`): `possible_phishing`.
3. `riskScore >= 20` (`ESCALATION_SCORE_FLOOR`), or any `critical` signal: `suspicious`. A critical signal is never reported as safe.
4. `known_trusted_sender` and no critical evidence: `trusted`.
5. Unknown coverage: `needs_manual_review`.
6. Otherwise: `probably_safe`.

Rule 3 is the only place where a critical signal changes the result, and it is not reduced by trust. The result is not passed through `constrainClassification` again, because the rules above already satisfy it.

### Merging the AI proposal (`mergeAiProposal`)

When the AI returns valid content, its proposal is merged like this:

- The proposal first goes through `constrainClassification`, with the same rules as before MS-17.
- The final value is the higher of the deterministic classification and the constrained proposal, by the order `trusted < probably_safe < needs_manual_review < spam < suspicious < possible_phishing`.
- The final value is constrained once more. Ties keep the deterministic value.
- A proposed `spam` is ignored when `riskScore` is below `ESCALATION_SCORE_FLOOR`.
- A proposal outside the closed set, or any proposal when the evidence is malformed, is ignored. The deterministic value stays.

So the AI cannot lower a verdict, cannot erase a critical signal, and cannot raise a verdict above what the signals support.

### Failure and skip paths

| Situation | Result | `aiStatus` | Stored |
|---|---|---|---|
| AI enabled, valid response | deterministic, raised by the merge when the AI is higher | `applied` | verdict with application-rendered grounded explanations; raw model free text is discarded |
| `securityAiEnabled: false` in settings | deterministic | `skipped`, `disabled` | verdict, no transport call |
| Injection score of 30 or more, or malformed | blocked, no verdict | not applicable | failed history entry only (see the injection gate) |
| Connection failure or HTTP error | deterministic | `unavailable`, `ai_unavailable` | verdict |
| Timeout | deterministic | `unavailable`, `ai_timeout` | verdict |
| Contract error after the retry (`security-v2`) | deterministic | `unavailable`, `ai_contract_error` | verdict with fixed, sanitized diagnostics |

No AI failure stops the flow. The verdict is saved, tags are applied, the sender profile is updated, and the notification runs. A failure when applying tags is not an AI failure and keeps its previous behavior: no history success and an error notification. Automatic actions use the final classification and the same score floor as before, so an AI failure cannot start them.

Each unavailable or skipped status adds a fixed, localized note to the presentation. Signal explanations are never copied from model text because that text can be unsupported or contain email content; only application-rendered grounded observations and fixed signal labels are presented.

### Settings

`AiSettings.securityAiEnabled` is optional. Absent or `true` means the AI is consulted. `false` runs the deterministic verdict only. The default is `true`. There is no popup control for it yet: the settings form is outside this change, so the flag can only be changed in storage until that control exists.

### Privacy and offline

The new domain module has no network, console, `browser.storage` or `localStorage` calls. `tests/domain/verdict-policy/invariants.test.ts` checks it. The application modules changed by MS-17 are checked by the same file. The history stores only `deterministicClassification`, `aiStatus` and the existing metadata. It never stores a prompt, a body, a raw AI response or the text of an AI error.

### Limitations of MS-17

- The thresholds of the deterministic classification (61, and the 20 floor) are provisional, like the others in this page.
- `trusted` is the only result the user can obtain without the AI that is a safety claim. It still requires the user's mark.
- An injection attempt is treated as `needs_manual_review`, not as a signal. It does not change the score.
- Stored records from before MS-17 have no `aiStatus` and no `deterministicClassification`. They stay valid, and nothing is rewritten on read.
- The timeout path (`ai_timeout`) maps `AiTransportError` with code `TIMEOUT` in `unavailableReasonOf`. No test in this change exercises it end to end, because a real timeout would wait for the configured limit.

## Limitations

- The reconciliation depends on the organizational entry having a `messageId`. Entries saved before that field existed are not reconciled.
- `probably_safe` with a blocked sender is not demoted. Only `trusted` is, per rule 1. This is a known gap.
- The coverage level depends on one check. A verified header from a trusted server is required even when every link and attachment was analyzed.
- Attachments are counted by name. Their content is never inspected.

## Migration

- `analysisConfidence` and `coverage` are optional on `SecurityVerdict` and `SecurityHistoryEntry`. Entries saved before MS-16 have neither field, and they remain valid. Nothing is rewritten on read.
- `needs_manual_review` is an existing classification, so no whitelist or contract change is needed.
- MS-17: `aiStatus` and `deterministicClassification` are optional on `SecurityHistoryEntry`. The active `security-v2` contract and `AllowedCategories` are used; `security-v1` is retained only as a compatibility shape whose free text is dropped.
- MS-17: an injection attempt no longer stops the security analysis. It produces a deterministic verdict with the AI skipped. Previously it stored only an error entry.
- MS-17: an AI failure that used to store `success: false` now stores `success: true` with `aiStatus.state: 'unavailable'`. Old `success: false` entries are not changed.
- `riskScore` changes only for messages with a trust mark and a critical signal, or a trust mark and a block. Stored scores are not recomputed.
- No Standard-build code or CI path is involved.
