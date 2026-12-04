# Background Script

> Entry point of the add-on — registers all event listeners and triggers the classification flow.

**File:** `src/background/background.ts`

---

## Responsibilities

1. Initialize the add-on when Thunderbird loads the script
2. Register the toolbar button click handler
3. Register context menu items
4. Handle messages from the popup page
5. Coordinate history CRUD operations

## Initialization

```typescript
function initialize(): void {
  useCase = new ClassifySelectedEmailUseCase();
  browser.action.onClicked.addListener(handleToolbarClick);
  browser.menus.create(...);
  browser.menus.onClicked.addListener(handleMenuClick);
  browser.runtime.onMessage.addListener(handleMessage);
}
```

On load, the script:

1. Instantiates the [use case](../application/classify-use-case.md)
2. Registers the toolbar button listener
3. Creates context menu items
4. Sets up the message listener for popup communication

## Context menu items

Two items are registered:

| ID | Title | Context | Action |
|----|-------|---------|--------|
| `classify-email` | "Classify with Ollama" (`Classificar com Ollama`) | `message_list` | Runs classification |
| `view-history` | "View classification history" (`Ver histórico de classificações`) | `action` | Opens history popup |

## Message protocol

The background script acts as a **bridge** between the popup and the history storage. The popup cannot access `storage.local` directly in Thunderbird, so it sends runtime messages.

### Messages

| Type | Action |
|------|--------|
| `history:getAll` | Returns all history entries (newest first) |
| `history:delete` | Deletes a specific entry by ID |
| `history:clear` | Clears all history |

### Response format

```typescript
type HistoryResponse =
  | { ok: true; entries?: HistoryEntry[] }
  | { ok: false; error: string };
```

## Opening the history page

```typescript
async function openHistoryPage(): Promise<void> {
  const url = browser.runtime.getURL('popup.html');
  await browser.tabs.create({ url, active: true });
}
```

The history viewer is opened as a new tab using the popup HTML page. This is triggered by the "View history" context menu option.

## Relationships

- Instantiates: [ClassifySelectedEmailUseCase](../application/classify-use-case.md)
- Communicates with: [History Popup](../ui/popup.md) via messages
- Uses: [OllamaHistory](../infrastructure/ollama-history.md) for storage operations
