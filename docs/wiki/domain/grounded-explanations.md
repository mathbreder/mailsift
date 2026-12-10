# Grounded explanations

> Contract that lets the AI complement point at verified evidence without writing the text the user reads (#92).

**Files:** `src/domain/grounded-explanations.ts`, `src/domain/ai-contracts/security-v2.ts`, `src/infrastructure/prompts/security-verdict.prompt.ts`, `src/application/analyze-email-security.use-case.ts`

## Contract (`security-v2`)

| Field | Required | Meaning |
|-------|----------|---------|
| `classification` | yes | Proposal, still merged by `mergeAiProposal` (can only raise, bounded by the deterministic evidence). |
| `confidence` | yes | `low`, `medium` or `high`, as before. |
| `observations` | no | Up to 8 items `{ reasonCode, evidenceIds }`. `reasonCode` is an enum from the catalog; `evidenceIds` has at most 4 ids of at most 64 characters. |
| `summary`, `reasons` | no | Accepted only so a model answering in the `security-v1` shape does not fail. Validated, then dropped by `project`. Never read, shown, persisted or logged. |

`security-v1` is unchanged and kept for reference. The use case uses `security-v2`.

## Evidence ids

The registry rule id of each detected signal (for example `history.first_contact`) plus `coverage.authentication`, `coverage.links` and `coverage.attachments`. The list is computed from the deterministic result and sent in the prompt.

## Reason codes

Each code needs exactly one evidence id and has a fixed Portuguese template:
`AUTH_DMARC_FAIL`, `PUNYCODE_DOMAIN`, `BRAND_LOOKALIKE`, `REPLY_TO_MISMATCH`, `LINK_SHORTENER`, `IP_LITERAL_LINK`, `LINK_TEXT_MISMATCH`, `DANGEROUS_ATTACHMENT`, `URGENT_ACCOUNT_THREAT`, `CREDENTIAL_REQUEST`, `UNEXPECTED_BILLING`, `ARTIFICIAL_URGENCY`, `FIRST_CONTACT`, `KNOWN_BLOCKED_SENDER`, `KNOWN_TRUSTED_SENDER`, `UNUSUAL_LINK_DOMAIN`, `UNUSUAL_ATTACHMENT_TYPE`, `CREDENTIAL_IMPERSONATION`, `AUTHENTICATION_UNVERIFIED`, `LINKS_PARTIALLY_ANALYZED`, `ATTACHMENTS_NAME_ONLY`.

The last three are semantic: the coverage must really be unverified, partial or have attachments. There is no code for domain age, reputation, SPF, DKIM, link verification or attachment content. `FIRST_CONTACT` means no earlier local observation of the sender; its text says it does not indicate domain age.

## Grounding rules

An observation is accepted only if the code is in the catalog, it cites exactly the code's evidence id, that id exists in this analysis, the evidence value is compatible, and the code is not repeated. One rejected observation rejects the list. No second model and no regex over free text are used, and no external lookup is made.

## Failure behavior

- Invalid shape or unknown `reasonCode`: schema failure, one retry, then `ai_contract_error`.
- Schema-valid but unsupported: no retry; status `unavailable` with reason `ai_unsupported_explanation`. The classification, score, tags and automatic-action decision are the deterministic ones. A fixed note is added to the reasons.
- Valid: status `applied`. `summary` is the fixed summary of the final classification; `reasons` are the deterministic labels, the rendered templates and the existing adjustment notes.

Scores, thresholds, the injection gate and automatic-action authority are untouched. Under the injection gate no AI call happens.

## History and migration

New entries carry `explanationsVersion: 2` and `observations` (codes and ids only). Older entries have no `explanationsVersion`: their text is kept, not certified, and the popup shows "Texto de versão anterior, não verificado contra as evidências". There is no rewrite of stored history. Raw model output, prompts and email text are not stored or logged.

## Limitations

- A free-text claim cannot be checked, so free text is discarded rather than judged.
- The popup table does not render the legacy preview line (`reasonOf`). Expanded details mark free-text explanations from entries without grounded-explanation v2 provenance as legacy/unverified. Notifications are generated from the current validated verdict, not from historical entries.
- The `model` free text of a legacy entry is not removed.
- Benchmark cases for #87 and the real Thunderbird check for #90 are pending.
