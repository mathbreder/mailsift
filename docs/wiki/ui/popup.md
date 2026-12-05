# History Popup

> Classification history viewer — displays past classification results.

**Files:** `src/ui/popup/popup.html`, `src/ui/popup/popup.css`, `src/ui/popup/popup.ts`, `src/ui/popup/analysis-groups.ts`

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
| `queue:getStatus` | Returns the full automatic-analysis queue, the open (non-terminal) analysis state records, and the session progress | Load the History groups and the Análise automática tab |

## Tabs

The popup has four tabs, in this order:

| Tab (visible text and `aria-label`) | Element id | Content |
|-------------------------------------|------------|---------|
| Histórico | `tabHistory` / `historySection` | Three groups of analyses (see History list) |
| Análise automática | `tabQueue` / `queueSection` | Start/stop of automatic analysis, queue counters, session progress, and the automatic-analysis options |
| Configurações | `tabSettings` / `settingsSection` | AI provider, model, timeout, sender profile, automatic actions, threat intel, authentication |
| Logs | `tabLogs` / `logsSection` | Log viewer |

The tab id `tabQueue` is kept from the earlier "Fila" tab; only the visible text and the `aria-label` changed.

The automatic-analysis status bar (`#autoAnalysisBar`, with the start/stop button) lives inside the Análise automática tab. The scheduling options (enabled, time window, active days, batch limit, interval and monitored folders) also live there, not in Configurações. Their form fields keep the same ids, so "Salvar tudo" in Configurações still saves them.

Listings of analyses (in progress, pending and past) are not part of this tab. They are in the History tab.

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

The History tab shows three groups, each with its own heading and count, in this order:

- **Em andamento**: the analysis running now (state `in_progress`), newest change first. Each line shows the Message-ID, the folder and the state.
- **Pendentes**: emails in the automatic-analysis queue that have not started. Each line shows the Message-ID, the folder and the state "Pendente". Queue order is the processing order.
- **Anteriores**: concluded analyses, the compact table described below (classification and security verdict).

Pending and in-progress entries have no classification or security verdict yet, so those fields are not shown for them. They show only what the queue stores: Message-ID, folder, state and last change time. Subject and sender are not stored in the queue, so they are not shown for these two groups.

The grouping is a pure function, `groupAnalyses` in `src/ui/popup/analysis-groups.ts`. It takes the queue, the open state records and the grouped past history, and returns the three groups. A queued email whose state is terminal (`analyzed`, `failed` or `ignored`) is not listed as pending. A record with an unknown state that is not in the queue is not listed.

The groups are loaded when the popup opens and when the refresh button (`#refreshBtn`) is pressed, and after the actions on a row. They are not refreshed automatically while the tab is open. If the queue cannot be read, the two queue groups show the error and the Anteriores group still loads.

Anteriores is a **compact table** (one row per email) with a search box above it. Columns:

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

## Logs tab

The Logs tab reads the redacted buffer in `storage.local` (`debug_log_buffer`, at most 1000 lines) and refreshes every 3 seconds while the tab is open.

Stored line format (`src/shared/log-line.ts`): `<ISO time> <LEVEL> [<component>] <message>`. The component is set with `logger.scoped('<name>')` in each module (for example `ai`, `classify`, `trust`, `history`, `settings`, `threat-intel`, `thunderbird`, `auto-analysis`, `background`). Lines written before components existed are still read, with component `unknown`. A line that matches neither shape is shown as an `UNKNOWN` row and does not hide the others.

Filters (all combine with AND):

| Control | Element id | Behavior |
|---------|------------|----------|
| Text | `logsFilter` | Case-insensitive match against severity, component and message |
| Severity | `logsSeverity` | All, `ERROR`, `WARN` or `INFO` |
| Component | `logsComponent` | All, or one component present in the buffer. The list refreshes with the buffer; a selected component that disappears resets to All |
| Time range | `logsRange` | All period, last hour, or last 24 hours. Rows with an unreadable timestamp are hidden by a time range and shown under All period |

Grouping: repeated `ERROR` rows with the same component and the same message become one row showing the count (`×N`), the first occurrence, and the last occurrence as the row time. `WARN` and `INFO` rows are never grouped.

Diagnostic summary (above the table): total lines, counts by severity (INFO, WARN, ERROR, and rows without a readable format), counts by component, the active errors, and the historical errors (collapsed under a `<details>` element). The summary always covers the whole buffer; the table follows the filters.

Active error rule (`ACTIVE_ERROR_WINDOW_MS` and `isActiveError` in `src/shared/log-diagnostics.ts`): an error group is active when either
- its last occurrence is at most 15 minutes old, or
- it has not been resolved.

Otherwise it is historical. A resolution is a user action ("Marcar como resolvido" on an active error). It covers occurrences up to the time of the action, so an error that happens again afterwards is active again. Resolutions are stored under `debug_log_resolutions` (at most 200 marks) and are removed by "Limpar". No other setting is touched.

Export ("Exportar" in the Logs tab, and "Exportar logs" in Settings): the whole buffer, not only the filtered rows, passes through `buildLogExport` (`src/shared/redaction.ts`) before the file is written. The file is `mailsift-logs-<timestamp>.txt`, one line per entry in the stored format above, newline-terminated. Redaction reduces every URL to scheme and host, replaces email addresses, replaces Bearer tokens and API key assignments. No email body, prompt, raw AI response, or full URL is written. The export does not contain a summary header; counts are only in the UI.

Rendering: log text is untrusted (it can echo a server body). Every value is written with `textContent` through `createElement` (`src/ui/popup/logs-render.ts`). Markup such as `<script>` or `<img onerror>` is shown as text. Do not add `innerHTML` with log data.

Limitations:

- The buffer is capped at 1000 lines, so older entries disappear without notice. The summary reflects only what remains.
- Only ERROR groups are merged. Repeated WARN or INFO lines are listed one by one.
- Resolution is manual. Nothing resolves an error automatically, so an error that stops happening stays active for 15 minutes and then remains active until someone marks it resolved.
- Component names come from the call sites, so they are only as complete as the `logger.scoped` calls.
- The Bearer check in the export is about tokens: the word `Bearer` followed by the replacement marker remains in the file.
- A message is single-line in storage: control characters, newlines included, become spaces.
- Time ranges and "active" use the popup clock and the stored ISO timestamps, so a machine with a wrong clock sees different results.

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
