# ThunderbirdTagService

> Manages AI tags in Thunderbird — creates and applies them to emails.

**File:** `src/infrastructure/thunderbird/thunderbird-tag-service.ts`

---

## Purpose

Applies classification results to emails as Thunderbird tags. Creates tags if they don't exist yet, and preserves any existing tags on the email.

## Tag mapping

### Categories → Tags (all use `AI/` prefix)

| Category | Tag Key | Display Name | Color |
|----------|---------|-------------|-------|
| urgent | `AI_Urgent` | AI/Urgent | `#E53935` |
| work | `AI_Work` | AI/Work | `#1E88E5` |
| financial | `AI_Financial` | AI/Financial | `#43A047` |
| client | `AI_Client` | AI/Client | `#FB8C00` |
| personal | `AI_Personal` | AI/Personal | `#8E24AA` |
| newsletter | `AI_Newsletter` | AI/Newsletter | `#BDBDBD` |
| advertisement | `AI_Advertisement` | AI/Advertisement | `#757575` |
| billing | `AI_Billing` | AI/Billing | `#C62828` |
| invoice | `AI_Invoice` | AI/Invoice | `#2E7D32` |
| support | `AI_Support` | AI/Support | `#00ACC1` |
| schedule | `AI_Schedule` | AI/Schedule | `#FDD835` |
| needs_reply | `AI_Needs_Reply` | AI/Needs Reply | `#00897B` |
| low_priority | `AI_Low_Priority` | AI/Low Priority | `#E0E0E0` |
| suspicious | `AI_Suspicious` | AI/Suspicious | `#FF6D00` |

### Priority → Tags

| Priority | Tag Key | Color |
|----------|---------|-------|
| high | `AI_Priority_High` | `#D50000` |
| medium | `AI_Priority_Medium` | `#FFA000` |
| low | `AI_Priority_Low` | `#9E9E9E` |

### Risk → Tags

| Risk | Tag | Created? |
|------|-----|----------|
| `possible_phishing` | `AI_Possible_Phishing` | ✅ Yes (`#B71C1C`) |
| normal / suspicious | — | ❌ No |

## API

```typescript
class ThunderbirdTagService {
  async applyClassificationTags(
    messageId: number,
    classification: EmailClassification
  ): Promise<Result<void>>;
}
```

### `applyClassificationTags()`

1. **Builds tag list** from categories, priority, and risk
2. **Ensures tags exist** in Thunderbird (creates missing tags)
3. **Gets current tags** on the email
4. **Merges** new tags with existing ones (preserves all previous tags)
5. **Applies** the combined tag list

## Tag creation

Tags are created via `browser.tags.create(key, title, color)` only if they don't already exist. The service handles concurrent creation failures gracefully.

## Security

- Tags are purely metadata — they don't execute actions
- Tags use the `AI/` prefix for easy identification
- Previous tags are always preserved (never overwritten)

## Relationships

- Called by: [ClassifySelectedEmailUseCase](../application/classify-use-case.md)
- Input validated against: [AllowedCategories](../domain/allowed-categories.md) and [EmailClassification](../domain/email-classification.md)
- Uses: Thunderbird MailExtensions API (`messages`, `tags`)
