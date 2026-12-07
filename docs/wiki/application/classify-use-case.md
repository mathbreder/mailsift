# ClassifySelectedEmailUseCase

> The main use case orchestrating the full email classification flow.

**File:** `src/application/classify-selected-email.use-case.ts`

---

## Purpose

Coordinates the end-to-end classification pipeline: read email → detect injection → classify with AI → validate response → apply tags → notify → save history.

## Flow

```
execute()
  ├─ 1. emailReader.getSelectedEmail()
  ├─ 2. detectPromptInjection(subject, body, attachmentNames) + injectionGate(score)
  │     └─ if gate = block → block + saveHistory + notify → return
  ├─ 3. classifyWithOllama(email)
  │     ├─ buildClassificationPrompt(...)
  │     ├─ ollamaClient.chat(prompt)  (via requestContractResponse)
  │     └─ parseAiContract(ORGANIZATIONAL_CONTRACT_V1, rawResponse)
  │           └─ if invalid → fail + saveHistory + notify → return
  ├─ 4. tagService.applyClassificationTags(id, classification)
  │     └─ if fails → saveHistory + notify → return
  ├─ 5. saveHistory(success)
  └─ 6. notificationService.showClassificationResult(...)
```

## Architecture

### Constructor dependencies

| Dependency | Class | File |
|-----------|-------|------|
| `emailReader` | `ThunderbirdEmailReader` | `infrastructure/thunderbird/` |
| `tagService` | `ThunderbirdTagService` | `infrastructure/thunderbird/` |
| `notificationService` | `ThunderbirdNotificationService` | `infrastructure/thunderbird/` |
| `ollamaClient` | `OllamaClient` | `infrastructure/ollama/` |

### Model

The model is not hardcoded in the use case. It is resolved from the settings by `resolveModel(settings)` in `src/infrastructure/ollama/ollama-client-factory.ts`, which returns the configured model or `FALLBACK_MODEL` (`gemma4:e4b`) when the field is empty. Models are never selected or switched automatically.

## Prompt-injection gate

The block decision comes only from `injectionGate(confidence)` (`src/domain/injection-gate.ts`), the same single source of band policy used by the security analysis. The `detected` flag is not consulted.

| Score | Gate | Classification |
|-------|------|----------------|
| 0 | `normal` | proceeds, no warning |
| 1 to 29 | `warn` | proceeds, caution shown in the success notification |
| 30 or more | `block` | no AI call, no tags, failed history entry (metadata only), error notification |
| malformed (`NaN`, negative, infinite, missing) | `block` | fail closed, same as above |

In the 1 to 29 band the warning is visible only for `manual` triggers, in the success notification (`⚠️ Email classified (with caveats)`). For `auto` triggers the notification is silent and the warning is not stored in history, so the user sees nothing. Block errors are also silent for `auto` but are recorded in history.

## Key methods

### `execute(): Promise<void>`

The main entry point. Handles all error cases with appropriate notifications and history entries. Never throws — all errors are caught and displayed to the user.

### `classifyWithOllama(email): Promise<ClassifyResult>`

Internal method that:

1. Builds the safe prompt via [buildClassificationPrompt](../infrastructure/classification-prompt.md)
2. Sends it via [OllamaClient.chat()](../infrastructure/ollama-client.md)
3. Validates the response through `requestContractResponse()` (`src/application/ai-contract-request.ts`) against `ORGANIZATIONAL_CONTRACT_V1` (see [AI contracts](../domain/ai-contracts.md))

The request is retried once only when the response fails its contract (`AiParseError` or `AiSchemaError`). Transport failures (`AiTransportError`) are never retried. The total budget is `AI_CONTRACT_MAX_ATTEMPTS = 2`.

Validation covers JSON validity, the exact set of fields (no unknown keys), field types, [AllowedCategories](../domain/allowed-categories.md) enums, and length bounds. A failure carries a user-friendly message with no model values in it.

### `saveHistory(input)`

Persists the classification result (success or failure) via [historyRepo](../infrastructure/ollama-history.md). The prompt and raw AI response are kept in memory only and are never written to history or logs.

## Error handling

- No partial tags are ever applied
- Every error path shows a notification
- Failed attempts are saved to history for review
- Unexpected errors (bugs) are caught by the outer try/catch

## Relationships

- **Domain:** [EmailMessage](../domain/email-message.md), [EmailClassification](../domain/email-classification.md), [AllowedCategories](../domain/allowed-categories.md), [PromptInjectionDetector](../domain/prompt-injection-detector.md)
- **Infrastructure:** [ThunderbirdEmailReader](../infrastructure/email-reader.md), [ThunderbirdTagService](../infrastructure/tag-service.md), [ThunderbirdNotificationService](../infrastructure/notification-service.md), [OllamaClient](../infrastructure/ollama-client.md), [OllamaHistory](../infrastructure/ollama-history.md), [ClassificationPrompt](../infrastructure/classification-prompt.md)
- **Triggered by:** [Background script](../extension/background.md)
