# History Popup

> Classification history viewer — displays past classification results.

**Files:** `src/ui/popup/popup.html`, `src/ui/popup/popup.css`, `src/ui/popup/popup.ts`

---

## Purpose

Allows the user to review past email classifications. Communicates with the background script via runtime messages because Thunderbird popup pages cannot access `storage.local` directly.

## Communication

Since the popup runs in a separate context from the background script, it uses `browser.runtime.sendMessage()` for all data operations:

| Message | Background handler | Description |
|---------|-------------------|-------------|
| `history:getAll` | Returns all entries | Load history on open or refresh |
| `history:delete` | Removes entry by ID | Delete individual entries |
| `history:clear` | Removes all entries | Clear the entire history |

## UI states

### Loading

Shown while the popup fetches history from the background script.

### Empty

Displayed when no classifications exist:

```
📭 No classifications found

Select an email in Thunderbird and click the "Classify with Ollama"
toolbar button. Results will appear here.
```

### Error

Displayed when the background script returns an error, with a retry button.

### History list

History is a **compact table** (one row per email) with a search box above it. Columns:

- Date (formatted in Brazilian locale)
- Subject
- Sender
- Classification (security verdict, or organizational categories when there is no verdict)
- Reason (first security reason or summary, one line, truncated)

The search box (`#historySearch`) keeps rows whose subject, sender or classification contains the typed text (case-insensitive, literal match). The filter logic lives in `src/ui/popup/history-table.ts`.

**Expanded (click a row or press Enter/Space to toggle):**
- Organizational and security details (model, summary, categories, priority, suggested action, risk, score, confidence, reasons)
- Run history for the email
- Actions: trust/block sender, reanalyze security, remove

## Design

The popup uses a dark theme (Catppuccin Mocha-inspired):

| Token | Value | Usage |
|-------|-------|-------|
| `--bg` | `#1e1e2e` | Page background |
| `--surface` | `#2a2a3e` | Card & button surfaces |
| `--text` | `#cdd6f4` | Primary text |
| `--primary` | `#89b4fa` | Accent blue |
| `--danger` | `#f38ba8` | Error/danger red |
| `--success` | `#a6e3a1` | Success green |

- Fixed width: 520px
- Max height: 600px with scroll

## Relationships

- Communicates with: [Background script](../extension/background.md) via runtime messages
- Displays data from: [OllamaHistory](../infrastructure/ollama-history.md)
- Built with: Vite popup config (`vite.popup.config.ts`)
