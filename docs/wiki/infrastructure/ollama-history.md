# OllamaHistory

> History service for classification results (metadata only).

**File:** `src/infrastructure/ollama/ollama-history.ts`

---

## Purpose

Stores classification history entries in Thunderbird's `storage.local` with a cap to prevent unbounded storage growth. Entries hold the classification result only. Prompts, raw AI responses and URL query/fragment tokens are never persisted.

## Configuration

| Constant | Value | Description |
|----------|-------|-------------|
| `MAX_ENTRIES` | `200` | Maximum stored entries |
| `STORAGE_KEY` | `ollama_classification_history` | Storage key |

## Data model

```typescript
interface HistoryEntry {
  id: string;
  timestamp: string;          // ISO-8601
  model: string;
  emailSubject: string;
  emailFrom: string;
  success: boolean;
  error?: string;
  categories?: readonly string[];
  priority?: string;
  summary?: string;
  suggestedAction?: string;
  risk?: string;
}
```

## API

```typescript
const historyRepo = {
  getAll(): Promise<HistoryEntry[]>,
  getRecent(count: number): Promise<HistoryEntry[]>,
  add(entry: Omit<HistoryEntry, 'id' | 'timestamp'>): Promise<void>,
  delete(id: string): Promise<void>,
  clear(): Promise<void>,
  count(): Promise<number>,
};
```

| Method | Description |
|--------|-------------|
| `getAll()` | Returns all entries, newest first |
| `getRecent(n)` | Returns the most recent N entries |
| `add(entry)` | Appends a new entry, evicts oldest if over cap |
| `delete(id)` | Removes a specific entry by ID |
| `clear()` | Removes all entries |
| `count()` | Returns total entry count |

## Eviction policy

When `MAX_ENTRIES` (200) is exceeded, the oldest entry (by timestamp) is removed. This keeps storage size bounded.

## Security

- All data stays in Thunderbird's `storage.local` (user's local machine)
- Nothing is transmitted outside the extension
- Email bodies are not stored — only metadata and classification results
- Prompts and raw AI responses are not stored. `add()` and `update()` sanitize every entry through `stripLegacyContent` (`src/shared/redaction.ts`): URLs (including scheme-less `www.` hosts) are reduced to scheme and host, emails in free text are replaced, `Authorization: Bearer` headers and bare `Bearer` tokens are replaced by `[redacted-credential]` (the word `Bearer` is removed too), and API key assignments are replaced, and `error` is bounded to 300 characters
- Records saved before this rule are migrated on read: raw fields are removed and the cleaned list is written back once
- Model values echoed in validation errors pass through `describeModelValue` (redacted, at most 40 characters), so a long AI response cannot reach `error`
- The subject (`emailSubject`) is kept because the history popup displays it. `emailFrom` is kept because sender feedback needs it

## Relationships

- Used by: [Background script](../extension/background.md) (message handler for popup CRUD operations)
- Used by: [ClassifySelectedEmailUseCase](../application/classify-use-case.md) (saves classification results)
- Displayed in: [History Popup](../ui/popup.md)
