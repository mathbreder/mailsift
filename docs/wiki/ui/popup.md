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

The visual system lives in two stylesheets, loaded in this order by `popup.html`:

- `design-system.css`: design tokens (`:root`, colors, spacing, typography, radius, target size, focus ring) and base components (`.btn`, `.field`, `.card`, `.state`, global `:focus-visible`). Copied to `dist/` by `copy-assets` in `vite.config.ts`.
- `popup.css`: layout and variants only. It consumes tokens and must not contain literal colors (enforced by `tests/ui/popup/design-tokens.test.ts`).

Theme: dark by default (Catppuccin Mocha-inspired). With `prefers-color-scheme: light`, the same token names are redefined for a light palette (Catppuccin Latte-inspired).

| Token | Dark | Light | Usage |
|-------|------|-------|-------|
| `--bg` | `#1e1e2e` | `#eff1f5` | Page background |
| `--surface` | `#2a2a3e` | `#e6e9ef` | Card & button surfaces |
| `--text` | `#cdd6f4` | `#4c4f69` | Primary text |
| `--text-muted` | `#9ca0b8` | `#5f6279` | Hints, placeholders |
| `--primary` | `#89b4fa` | `#1a56d6` | Accent, active tab |
| `--focus-ring` | `#89b4fa` | `#1a56d6` | Keyboard focus outline |
| `--danger` | `#f38ba8` | `#bf0d36` | Error/danger |
| `--success` | `#a6e3a1` | `#2d6e1f` | Success |

Contrast: text pairs meet WCAG AA 4.5:1 and control borders and focus rings meet 3:1 in both themes (checked by the token test over the composed tint backgrounds too).

Layout:

- Narrow popup (up to 480px): the header wraps, the tab bar scrolls horizontally, and the "Motivo" column of the history table is hidden (the full reason stays in the expanded row).
- Full window (720px and wider): the body scrolls natively instead of the 700px cap, and content is capped at `--content-max-width` (960px).
- Touch targets: interactive controls use `min-height: var(--target-min)` (32px).

## Relationships

- Communicates with: [Background script](../extension/background.md) via runtime messages
- Displays data from: [OllamaHistory](../infrastructure/ollama-history.md)
- Built with: Vite popup config (`vite.popup.config.ts`)
