# OllamaHistory

> History service for classification prompts and responses.

**File:** `src/infrastructure/ollama/ollama-history.ts`

---

## Purpose

Stores classification history entries in Thunderbird's `storage.local` with a cap to prevent unbounded storage growth. Each entry stores the full prompt and response so the user can review what was sent to and received from the AI.

## Configuration

| Constant | Value | Description |
|----------|-------|-------------|
| `MAX_ENTRIES` | `200` | Maximum stored entries |
| `STORAGE_KEY` | `ollama_classification_history` | Storage key |

## Data model

```typescript
interface RawAiExchange {
  prompt: string;
  response: string;
}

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
  raw?: RawAiExchange;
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

## Relationships

- Used by: [Background script](../extension/background.md) (message handler for popup CRUD operations)
- Used by: [ClassifySelectedEmailUseCase](../application/classify-use-case.md) (saves classification results)
- Displayed in: [History Popup](../ui/popup.md)
