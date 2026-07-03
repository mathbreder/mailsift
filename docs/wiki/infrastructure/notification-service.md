# ThunderbirdNotificationService

> Displays classification results and error messages as Thunderbird notifications.

**File:** `src/infrastructure/thunderbird/thunderbird-notification-service.ts`

---

## Purpose

Shows the classification result to the user after processing, or a friendly error message in case of failure. Notifications are displayed via Thunderbird's notification API.

## API

```typescript
class ThunderbirdNotificationService {
  async showClassificationResult(
    classification: EmailClassification,
    injectionWarning?: InjectionSuspicion
  ): Promise<void>;

  async showError(error: Error): Promise<void>;
}
```

### `showClassificationResult()`

Shows a notification with:

```
✅ Email classified with AI
Categories: work, client
Priority: high
Risk: normal ✅
Action: reply

📝 Web development project budget proposal
```

If there's a low-severity injection warning, it adds a caution section and changes the title to `⚠️ Email classified (with caveats)`.

### `showError(error)`

Shows a notification with the error's message:

```
❌ Classification error
Could not connect to Ollama.
Make sure Ollama is running:
  ollama serve
```

## Risk emoji mapping

| Risk | Emoji |
|------|-------|
| `normal` | ✅ |
| `suspicious` | ⚠️ |
| `possible_phishing` | 🚨 |

## Relationships

- Called by: [ClassifySelectedEmailUseCase](../application/classify-use-case.md)
- Displays: [EmailClassification](../domain/email-classification.md) results
- Displays: [InjectionSuspicion](../domain/prompt-injection-detector.md) warnings
- Uses: Thunderbird MailExtensions API (`notifications`)
