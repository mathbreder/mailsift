# AI contracts

> Versioned schemas for structured AI responses, and the error taxonomy that separates parse, schema and runtime failures.

**Files:** `src/domain/ai-contracts/` (schemas and validator), `src/application/ai-contract-request.ts` (retry policy), `src/shared/errors.ts` (error types)

---

## Schemas

| Schema ID | Version | Used by | Contract |
|-----------|---------|---------|----------|
| `organizational-v1` | 1 | `ClassifySelectedEmailUseCase` | `categories`, `priority`, `summary`, `suggested_action`, `risk` |
| `security-v1` | 1 | (superseded) | `classification`, `confidence`, `summary`, `reasons` |
| `security-v2` | 2 | `AnalyzeEmailSecurityUseCase` | `classification`, `confidence`, optional `observations`; see [grounded-explanations](grounded-explanations.md) |

The schema is selected in code by its constant. Neither the model output nor the email content chooses it.

Each schema is one descriptor (`AiContract`). The runtime validator (`parseAiContract`) reads that descriptor, so there is no second copy of the rules to drift from.

## Rules

- The root must be a JSON object. Arrays, strings, numbers and `null` are rejected.
- Fields required by the selected schema are required; optional fields may be omitted. When a field is supplied, `null` is rejected unless that schema explicitly allows it.
- Unknown keys are rejected. The key name is not reported back, because it comes from the model.
- Enums come from the domain allow-lists (`ALLOWED_CATEGORIES`, `ALLOWED_PRIORITIES`, `ALLOWED_ACTIONS`, `ALLOWED_RISKS`, `ALLOWED_SECURITY_CLASSIFICATIONS`, `confidence: low | medium | high`).
- Text fields must be non-empty after trimming, and bounded: `summary` at 500 characters, each `reasons` item at 300 characters.
- Lists are bounded: `categories` at most 14 items and without duplicates; `reasons` at most 8 items.
- Model text longer than 16,384 characters is rejected before `JSON.parse`.
- Compatibility: a `low_priority` echo in `priority` is normalized to `low` before the enum check. It is the only normalization.

## Failure taxonomy

| Class | Code | Retried | Produced by |
|-------|------|---------|-------------|
| `AiParseError` | `JSON_INVALID`, `RESPONSE_TOO_LARGE` (text) | Yes, once | `parseAiContract` |
| `AiSchemaError` | `SCHEMA_INVALID` (with `schemaId`, `field`, `reason`) | Yes, once | `parseAiContract` |
| `AiTransportError` | `CONNECTION`, `TIMEOUT`, `HTTP_ERROR`, `MODEL_NOT_FOUND`, `RESPONSE_TOO_LARGE`, `CANCELLED`, `TRANSPORT_INVALID` | No | Transport clients |

`OllamaConnectionError` and `OllamaModelNotFoundError` extend `AiTransportError`.

Messages and properties hold only fixed text, schema field names, reason codes and numeric status. They never hold the model text, an invalid value, a key, a URL path or an HTTP body.

## Retry budget

`requestContractResponse` allows `AI_CONTRACT_MAX_ATTEMPTS = 2` total transport calls: the initial call plus one retry, and only after a parse or schema failure. Transport failures, cancellation and an exhausted budget return immediately. No tag is applied on any failure.

## Limitations

- Ollama receives JSON mode (`format: 'json'`), not the schema itself. Schema enforcement happens in the application after the response arrives.
- `organizational-v1` serves organizational classification. `security-v2` is the active security contract; `security-v1` remains only as a legacy compatibility shape and its free-text fields are discarded. Visual analysis schemas are out of scope for this version.
- Size and length limits were chosen for the current prompts. They must be checked against real models (see the opt-in live tests in `tests/live/`).
- The llama.cpp adapter (`response_format`) is not implemented. The contract is provider-neutral, so an adapter can reuse it.
