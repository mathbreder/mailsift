# ThunderbirdEmailReader

> Reads the selected email via the Thunderbird API and converts it to the domain model.

**File:** `src/infrastructure/thunderbird/thunderbird-email-reader.ts`

---

## Purpose

Extracts the currently selected email in Thunderbird and converts it to the [EmailMessage](../domain/email-message.md) domain entity.

## API

```typescript
class ThunderbirdEmailReader {
  async getSelectedEmail(): Promise<Result<EmailMessage>>;
}
```

### `getSelectedEmail()`

Returns a `Result` with either the parsed email or an error:

1. Queries active mail tab via `browser.mailTabs.query()`
2. Gets selected message via `browser.mailTabs.getSelectedMessages()`
3. Fetches full content via `browser.messages.getFull()`
4. Extracts text body recursively from message parts
5. Truncates body to `CHARACTER_LIMIT` (6,000 chars)

## Body extraction strategy

The reader performs a **depth-first search** through the message part tree:

| Content type | Priority | Handling |
|-------------|----------|----------|
| `text/plain` | Preferred | Used directly |
| `text/html` | Fallback | Strips tags, converts to plain text |
| Other | Ignored | Not processed |

## HTML to plain text conversion

- Removes `<script>` blocks entirely
- Removes `<style>` blocks entirely
- Converts block-level tags (`</p>`, `</div>`, `<br>`, etc.) to newlines
- Strips remaining HTML tags
- Decodes HTML entities (`&amp;`, `&lt;`, etc.)
- Collapses multiple newlines

## Error cases

| Condition | Error | Message |
|-----------|-------|---------|
| No mail tab open | `NoMailTabError` | Open a mail folder and try again |
| No email selected | `NoMessageSelectedError` | Select an email in your inbox |
| Empty body | `EmptyMessageError` | Content could not be read |

## Security

- Remote images are **not loaded** (Thunderbird API returns plain text)
- Attachments are **not processed**
- Body is truncated to 6,000 characters
- No data is saved to storage
- Full body is never logged (only metadata via safe logger)

## Relationships

- Creates: [EmailMessage](../domain/email-message.md) domain entity
- Called by: [ClassifySelectedEmailUseCase](../application/classify-use-case.md)
- Uses: Thunderbird MailExtensions API (`mailTabs`, `messages`)
