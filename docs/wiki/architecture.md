# Architecture

The add-on follows a Clean Architecture-inspired layered design. Each layer has well-defined responsibilities, and dependencies point inward — domain logic knows nothing about infrastructure.

```
┌──────────────────────────────────────────────────┐
│              background/background.ts            │
│          (entry point — triggers the use case)   │
├──────────────────────────────────────────────────┤
│              application/                         │
│  (orchestrates flow: read → classify →          │
│   validate → apply tags → notify)                │
├──────────────────────────────────────────────────┤
│              domain/                              │
│  (pure entities, business rules,                 │
│   allowed values lists)                           │
├──────────────────────────────────────────────────┤
│              infrastructure/                      │
│  ├── ollama/     (local AI communication)         │
│  ├── prompts/    (safe prompts)                   │
│  └── thunderbird/ (Thunderbird API)               │
├──────────────────────────────────────────────────┤
│              shared/                              │
│  (Result, errors, logger — cross-cutting)         │
└──────────────────────────────────────────────────┘
```

## Layers

### 1. Shared (`src/shared/`)

Cross-cutting utilities used by all layers:

- [`Result<T>`](../src/shared/result.ts) — functional pattern for fallible operations (`ok` / `fail`)
- [`errors.ts`](../src/shared/errors.ts) — application-specific errors with user-friendly messages
- [`logger.ts`](../src/shared/logger.ts) — safe logger that never logs email bodies

### 2. Domain (`src/domain/`)

The innermost layer — **zero external dependencies**. Contains:

- Entities: [EmailMessage](domain/email-message.md), [EmailClassification](domain/email-classification.md)
- Business rules: [AllowedCategories](domain/allowed-categories.md)
- Security logic: [PromptInjectionDetector](domain/prompt-injection-detector.md)

### 3. Application (`src/application/`)

Orchestrates the classification flow. Contains a single use case:

- [ClassifySelectedEmailUseCase](application/classify-use-case.md) — coordinates reading, injection detection, Ollama calls, validation, tag application, and notification

Depends on domain and infrastructure interfaces — but not on implementation details.

### 4. Infrastructure (`src/infrastructure/`)

Concrete implementations that communicate with the outside world:

- **Ollama**: [OllamaClient](infrastructure/ollama-client.md) (HTTP) and [OllamaHistory](infrastructure/ollama-history.md) (local storage)
- **Prompts**: [ClassificationPrompt](infrastructure/classification-prompt.md) (safe prompt engineering)
- **Thunderbird**: [EmailReader](infrastructure/email-reader.md), [TagService](infrastructure/tag-service.md), [NotificationService](infrastructure/notification-service.md)

### 5. Background (`src/background/`)

[Background script](extension/background.md) — entry point that registers events (toolbar click, context menu) and triggers the use case.

### 6. UI (`src/ui/popup/`)

[History popup](ui/popup.md) — communicates with the background via runtime messages.

## Dependency Direction

```
UI (popup) ──messages──▶ Background ──▶ Application ──▶ Domain
                                                    ▲
Infrastructure ──────────────────────────────────────┘
```

- **Domain** depends on nothing external
- **Application** depends on domain and interfaces
- **Infrastructure** implements interfaces used by the application
- **Background** wires everything together and exposes functionality to the user

## Result Pattern

Every fallible operation returns a [`Result<T>`](../src/shared/result.ts) type:

```typescript
type Result<T, E = Error> =
  | { success: true; value: T }
  | { success: false; error: E };
```

This eliminates nested try/catch blocks and makes error handling explicit at every step. The use case checks the result of each step before proceeding, ensuring **no partial tags** are applied on failure.
