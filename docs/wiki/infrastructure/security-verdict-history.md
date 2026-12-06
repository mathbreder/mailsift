# SecurityVerdictHistory

> History service for security verdicts (metadata only).

**File:** `src/infrastructure/ollama/security-verdict-history.ts`

---

## Purpose

Stores one entry per security analysis in `storage.local` (key `security_verdict_history`, capped at 200 entries). It is separate from the organizational classification history (`ollama-history.ts`). Every write goes through `stripLegacyContent`, and every read migrates records saved before redaction existed.

## Evidence fields (MS-19, #76)

Two optional fields were added so the expanded history row can show signals by category and the authentication failure state. They are written only on successful analyses.

| Field | Type | Meaning |
|-------|------|---------|
| `signals` | `{ code, category, severity }[]` | One item per detected signal. `code` is the detector's signal code, `category` comes from the rule registry (`auth`, `domain`, `sender`, `link`, `attachment`, `content`, `history`, `composite`), `severity` is `info`, `low`, `medium`, `high` or `critical`. |
| `authenticationFailure` | `failed`, `not_detected`, `unknown` | `failed`: a trusted receiving server recorded `dmarc=fail`. `not_detected`: authentication was verifiable and no failure was found. `unknown`: authentication was not verifiable, so the absence of a failure proves nothing. |

The reduction lives in `src/domain/security-history-evidence.ts`.

### What is recorded

- Signal codes that exist in the rule registry, their registry category and their severity.
- The authentication failure state, derived from the signals and the coverage.

### What is not recorded by these fields

- Signal `label`, `explanation`, `scoreImpact` and `occurrences` (including samples and indexes).
- Message body, links, attachment names, header values, `Authentication-Results` text or `authserv-id`.
- Prompts and raw model output.
- A signal whose code is not in the rule registry is dropped instead of stored, so free text cannot reach the history through this path.

The entry still carries `emailSubject`, `emailFrom`, `summary` and `reasons` as before this change. Those are pre-existing fields, redacted by `stripLegacyContent`, and are not part of the evidence fields.

## Compatibility

Entries saved before #76 have neither field. They are read without error and without migration. The history row shows "Não registrado no histórico" for both, which is different from "Nenhum sinal detectado" (the field is present and the list is empty) and from "Desconhecido: autenticação não verificável".

The popup validates stored values on read (`readHistorySignals`, `readAuthenticationFailure`): items with an unregistered code, a category that does not match the code, an unknown severity or an unknown state are skipped, and the row is rendered with `textContent` only.

## Limitations

- Only `dmarc=fail` from a trusted server produces `failed` today, because it is the only authentication signal the detector emits. SPF or DKIM failures alone are reported as `not_detected` when authentication was verifiable.
- Image and social-engineering groups are shown only through the categories the registry defines. No signal of those kinds exists in the registry yet.
