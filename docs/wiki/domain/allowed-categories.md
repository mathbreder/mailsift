# AllowedCategories

> Whitelists of allowed values for AI response validation.

**File:** `src/domain/allowed-categories.ts`

---

## Purpose

Defines closed lists of values the AI is allowed to return. Every AI response is validated against these lists **before** being applied to the email. This prevents a compromised or misbehaving model from applying arbitrary tags.

## Lists

### ALLOWED_CATEGORIES

```typescript
const ALLOWED_CATEGORIES = [
  'urgent',
  'work',
  'financial',
  'client',
  'personal',
  'newsletter',
  'advertisement',
  'billing',
  'invoice',
  'support',
  'schedule',
  'needs_reply',
  'low_priority',
  'suspicious',
];
```

### ALLOWED_PRIORITIES

```typescript
const ALLOWED_PRIORITIES = ['high', 'medium', 'low'];
```

### ALLOWED_ACTIONS

```typescript
const ALLOWED_ACTIONS = [
  'reply',
  'review',
  'archive',
  'pay',
  'schedule',
  'ignore',
  'none',
];
```

### ALLOWED_RISKS

```typescript
const ALLOWED_RISKS = ['normal', 'suspicious', 'possible_phishing'];
```

## How validation works

In the `parseClassification` method of the [use case](../application/classify-use-case.md):

1. The AI's JSON is parsed
2. Each field is checked against its allowed list
3. If **any** value is outside the list, the entire classification is rejected
4. No partial tags are applied

```typescript
// Example validation:
const allowedSet = new Set(ALLOWED_CATEGORIES);
const invalid = categories.filter(c => !allowedSet.has(c));
if (invalid.length > 0) {
  return fail(new OllamaInvalidResponseError(`invalid categories: ${invalid}`));
}
```

## Relationships

- **Imported by:** [ClassifySelectedEmailUseCase](../application/classify-use-case.md) for AI response validation
- **Mapped to tags in:** [ThunderbirdTagService](../infrastructure/tag-service.md) — each category becomes an `AI/...` tag
- **Referenced in:** [ClassificationPrompt](../infrastructure/classification-prompt.md) — the prompt lists possible categories

## Security

- Lists are `readonly` (`as const`) — immutable at runtime
- Validation uses `Set` for O(1) performance
- Any unlisted value is rejected — no silent fallback
