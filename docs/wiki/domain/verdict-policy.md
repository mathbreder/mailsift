# Verdict Policy

Scope of MS-16 (issue #17): the security verdict keeps four readings separate, and the policy decides how they combine. The code lives in `src/domain/analysis-coverage.ts` and `src/domain/security-signal-detector.ts` (`constrainClassification`, `detectSecuritySignals`), with the reconciliation in `src/domain/suggested-action.ts`. The use case that wires them together is `AnalyzeEmailSecurityUseCase`.

The module is pure: no network, no `console`, no `browser.storage`, no `localStorage`. `tests/domain/verdict-policy/invariants.test.ts` checks that by reading the source.

## The four readings

| Reading | Field | Meaning |
|---|---|---|
| Risk | `riskScore` (0-100) | Sum of the deterministic `scoreImpact` values, clamped. Unchanged by MS-16 except for the trust rule in section 3. |
| Classification | `classification` | What the verdict says. The AI proposes it, and `constrainClassification` limits it. |
| Coverage | `coverage` | How much of the analysis was possible. See section 2. |
| Confidence | `analysisConfidence` | Deterministic `high`, `medium` or `low`, read from the coverage level. |

The AI's own `confidence` field (`low`, `medium`, `high`) still exists and keeps its meaning. The policy does not read it.

Coverage has three parts:

- `authentication`: `verified` when the trusted `Authentication-Results` header gave at least one evaluable SPF, DKIM or DMARC result, `unverified` otherwise.
- `links`: `{ total, analyzed }`. A link is analyzed when its href is a parseable absolute URL.
- `attachments`: `{ total, inspected }`. Attachments are inspected by name only. Bytes are never read, so "inspected" does not mean the content was analyzed.

`level` is derived:

| Level | Rule | Confidence |
|---|---|---|
| `unknown` | authentication is `unverified` | `low` |
| `partial` | authentication is `verified`, and some link or attachment was not analyzed or inspected | `medium` |
| `complete` | authentication is `verified`, and every link and attachment was covered | `high` |

## Constraint order (`constrainClassification`)

The AI classification passes through these rules in order. The first rule that changes it sets the `reason`.

1. **`trusted` needs the user's mark, and blocking or critical evidence outranks it.**
   - `known_blocked_sender` present: `needs_manual_review` (`blocked_overrides_trust`).
   - Any signal with `severity: 'critical'`: `needs_manual_review` (`critical_evidence_overrides_trust`).
   - No `known_trusted_sender`: `probably_safe` (`trust_requires_user_mark`).
2. **Escalation floor.** `suspicious` or `possible_phishing` below `ESCALATION_SCORE_FLOOR` becomes `probably_safe` (`escalation_unsupported`).
3. **Unknown coverage.** `trusted` or `probably_safe` becomes `needs_manual_review` (`coverage_unknown`) when coverage is `unknown` and there is no `known_trusted_sender`. The user's mark is explicit evidence, so it is not overridden by coverage.

Other values pass through unchanged. A caller that omits `signals` gets the fail-closed result. A caller that omits `coverage` skips rule 3, which keeps older direct callers working. A `coverage` value that is `null` or malformed counts as `unknown`.

## Trust and critical evidence

The `known_trusted_sender` signal (`-40`) is the only trust reduction. When any signal in the message has `severity: 'critical'`, that reduction is set to `0`. The signal stays in `detectedSignals` with an explanation saying the mark has no effect, so the list remains honest. Critical impacts and the total are not reduced by trust.

`known_blocked_sender` outranks trust in rule 1 above. Both marks can be stored on one domain, and the verdict still cannot be `trusted`.

## Coverage and safety

Unknown coverage never produces `trusted` or `probably_safe` on its own. This matters because the absence of signals is not evidence of safety when the sender could not be authenticated. The probable result is `needs_manual_review`, not `probably_safe`. Escalations supported by the score are not affected, so a `possible_phishing` verdict with a credential request still stays `possible_phishing` with unknown coverage.

## Suggested action reconciliation

`reconcileSuggestedAction` turns the organizational `ignore` into `review` when the security classification is `possible_phishing` or `suspicious`. `review` is used because `ALLOWED_ACTIONS` is the organizational contract whitelist.

Wiring point: the organizational classification (`ClassifySelectedEmailUseCase`) runs first and saves its history entry. The security verdict is produced later, by `AnalyzeEmailSecurityUseCase`, which runs as a follow-up step. The verdict does not exist when the organizational entry is written, so the function is applied where the two results meet: after the security verdict is recorded, `AnalyzeEmailSecurityUseCase` updates the `suggestedAction` of the newest successful organizational entry for the same `messageId`. No other field changes. Entries of other messages, failed entries and entries with no `suggestedAction` are left alone.

The popup reads the organizational history directly, so it shows the reconciled action without any change to `src/ui/popup/`.

## Provisional thresholds

| Name | Value | Where | Role |
|---|---|---|---|
| `ESCALATION_SCORE_FLOOR` | 20 | `security-signal-detector.ts` | Minimum score for `suspicious` and `possible_phishing`, and for automatic move or junk (`decideAutomaticActions`). |
| `NOTIFICATION_RISK_THRESHOLD` | 61 | `analyze-email-security.use-case.ts` | Automatic analyses notify only at this score or above. Manual analyses always notify. |
| Score cap | 100 | `detectSecuritySignals` | Upper clamp of the sum. |
| `known_trusted_sender` impact | -40 | `detectSecuritySignals` | Domain-level trust reduction. Zeroed under critical evidence. |
| `known_blocked_sender` impact | 100 (critical) | `detectSecuritySignals` | Domain block. Address block adds a `high` signal with the same impact. |
| Critical severity | `severity: 'critical'` | signal `severity` | Rule 1 of the constraint order and the trust reduction rule. |
| Coverage levels | `complete`, `partial`, `unknown` | `analysis-coverage.ts` | Derived from facts, not from a numeric threshold. |

There are no score bands for the classification. The score only drives the two numeric thresholds above.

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

## Limitations

- The reconciliation depends on the organizational entry having a `messageId`. Entries saved before that field existed are not reconciled.
- `probably_safe` with a blocked sender is not demoted. Only `trusted` is, per rule 1. This is a known gap.
- The coverage level depends on one check. A verified header from a trusted server is required even when every link and attachment was analyzed.
- Attachments are counted by name. Their content is never inspected.

## Migration

- `analysisConfidence` and `coverage` are optional on `SecurityVerdict` and `SecurityHistoryEntry`. Entries saved before MS-16 have neither field, and they remain valid. Nothing is rewritten on read.
- `needs_manual_review` is an existing classification, so no whitelist or contract change is needed.
- `riskScore` changes only for messages with a trust mark and a critical signal, or a trust mark and a block. Stored scores are not recomputed.
- No Standard-build code or CI path is involved.
