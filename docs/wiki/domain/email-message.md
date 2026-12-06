# EmailMessage

> Domain entity representing an email for processing.

**File:** `src/domain/email-message.ts`

---

## Purpose

Provides a clean, normalized representation of an email containing only the data relevant for classification — regardless of how it was obtained (Thunderbird API, file, etc.).

## Interface

```typescript
interface EmailMessage {
  readonly id: number;
  readonly subject: string;
  readonly sender: string;
  readonly recipients: readonly string[];
  readonly date: Date;
  readonly textBody: string;
}
```

### Fields

| Field | Type | Description |
|-------|------|-------------|
| `id` | `number` | Thunderbird unique identifier |
| `subject` | `string` | Email subject line |
| `sender` | `string` | Sender (author) |
| `recipients` | `string[]` | List of recipients |
| `date` | `Date` | Date received/sent |
| `textBody` | `string` | Plain text body (max 6,000 chars) |

## Constants

```typescript
const CHARACTER_LIMIT = 6_000;
```

The body is limited to **6,000 characters** before being sent to the AI model. This:

- Prevents excessive token consumption
- Reduces the risk of processing malicious content
- Keeps response times predictable

## Helper function

```typescript
function truncateBody(body: string): string;
```

Truncates the body preserving the beginning:

- If ≤ 6,000 chars → returned as-is
- If > 6,000 chars → cut at 5,997 chars with `...` appended

## Text status

`textStatus?: 'available' | 'absent' | 'truncated' | 'malformed'` is set by the reader on successful reads. `resolveTextStatus` derives it from the text, the HTML input truncation, and the MIME validity. See [ThunderbirdEmailReader](../infrastructure/email-reader.md#status-da-extração-de-texto-textstatus).

## Relationships

- Created by: [ThunderbirdEmailReader](../infrastructure/email-reader.md)
- Consumed by: [ClassifySelectedEmailUseCase](../application/classify-use-case.md) (extracts subject, sender, and textBody for Ollama)
- `textBody` analyzed by: [PromptInjectionDetector](../domain/prompt-injection-detector.md) before the AI call

## Security

- Attachments are **not** included in `textBody`
- HTML is converted to plain text (scripts and styles removed)
- Full body is **never** logged to the console
- Full body is **never** saved to persistent storage
