# EmailClassification

> The AI's email classification result, already validated.

**File:** `src/domain/email-classification.ts`

---

## Purpose

Defines the expected structure of the AI's output after classifying an email. All fields are validated against [allowed value lists](allowed-categories.md) before being applied to the email.

## Types

### Priority

```typescript
type Priority = 'high' | 'medium' | 'low';
```

Defines the email's urgency level.

### Risk

```typescript
type Risk = 'normal' | 'suspicious' | 'possible_phishing';
```

Perceived risk level. Only `possible_phishing` generates a special tag (`AI/Possible_Phishing`).

### SuggestedAction

```typescript
type SuggestedAction =
  | 'reply'
  | 'review'
  | 'archive'
  | 'pay'
  | 'schedule'
  | 'ignore'
  | 'none';
```

The most suitable action for the email.

## Interface

```typescript
interface EmailClassification {
  readonly categories: readonly string[];
  readonly priority: Priority;
  readonly summary: string;
  readonly suggested_action: SuggestedAction;
  readonly risk: Risk;
}
```

### Fields

| Field | Type | Description |
|-------|------|-------------|
| `categories` | `string[]` | Detected categories (from [ALLOWED_CATEGORIES](allowed-categories.md)) |
| `priority` | `Priority` | Priority level |
| `summary` | `string` | One-sentence email summary |
| `suggested_action` | `SuggestedAction` | Suggested action |
| `risk` | `Risk` | Perceived risk level |

## Flow

1. The AI returns raw JSON
2. The [use case](../application/classify-use-case.md) validates each field against the allowed lists
3. If valid, the `EmailClassification` is passed to [TagService](../infrastructure/tag-service.md) to apply tags
4. And to [NotificationService](../infrastructure/notification-service.md) to display the result

## Relationships

- Allowed values defined in: [AllowedCategories](allowed-categories.md)
- Parser and validation in: [ClassifySelectedEmailUseCase](../application/classify-use-case.md)
- Tag mapping in: [ThunderbirdTagService](../infrastructure/tag-service.md)
- Display in: [ThunderbirdNotificationService](../infrastructure/notification-service.md)
- Stored in: [OllamaHistory](../infrastructure/ollama-history.md)
