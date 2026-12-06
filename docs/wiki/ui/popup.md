# History Popup

> Classification history viewer — displays past classification results.

**Files:** `src/ui/popup/injection-state.ts`, `src/ui/popup/popup.html`, `src/ui/popup/popup.css`, `src/ui/popup/popup.ts`, `src/ui/popup/analysis-groups.ts`, `src/ui/popup/history-table.ts`, `src/ui/popup/history-table-view.ts`, `src/ui/popup/history-table-render.ts`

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
| Configurações | `tabSettings` / `settingsSection` | Five sections: security and privacy, local model, automatic actions, external intelligence, data and diagnostics (see Settings tab) |
| Logs | `tabLogs` / `logsSection` | Log viewer |

The tab id `tabQueue` is kept from the earlier "Fila" tab; only the visible text and the `aria-label` changed.

The automatic-analysis status bar (`#autoAnalysisBar`, with the start/stop button) lives inside the Análise automática tab. The scheduling options (enabled, time window, active days, batch limit, interval and monitored folders) also live there, not in Configurações. Their form fields keep the same ids, so "Salvar tudo" in Configurações still saves them.

Listings of analyses (in progress, pending and past) are not part of this tab. They are in the History tab.

## Settings tab

The tab is a sequence of `fieldset` groups, each with a `legend`, in this order (which is also the tab order):

| Section | Fields (ids) |
|---------|--------------|
| Segurança e privacidade | `settingsPrivacyMode` (Offline or Local AI, status in `privacyModeStatus`), `authTrustedServers`, `settingsMyEmailInput` with `addMyEmailBtn` and `myEmailsList` |
| Modelo local | `settingsBaseUrl`, `settingsModel` (+ `modelStatus`), `settingsTimeout`, `testConnectionBtn` with `testResult` |
| Ações automáticas | `autoActionsMoveEnabled` and its classification group, `autoActionsMarkJunkEnabled` and its classification group |
| Inteligência externa | `threatIntelEnabled`, `threatIntelApiKey` |
| Dados e diagnósticos | `exportBtn`, `importBtn`, `exportLogsBtn` |

A sticky bar at the bottom holds `saveStatus` (`role="status"`) and `saveBtn` ("Salvar tudo"). While a debounced autosave is waiting, the status reads "Alterações não salvas…"; it changes to "Salvo ✓" or "Erro ao salvar ✗" when the write finishes.

No field id changed. The only element that moved is the connection test (now inside Modelo local, right after the endpoint, model and timeout fields), and the Meus e-mails and authentication fields moved into Segurança e privacidade. Saving and loading are unchanged: every field is read and written by the same code as before, and `tests/ui/popup/settings-roundtrip.test.ts` checks that `settingsRepo` returns what the form saved, including `runtime` and `llamacppBaseUrl`, which have no form control yet.

Checkbox groups (active days, monitored folders, classifications that trigger an action) are `fieldset` elements with a `legend`. In the Análise automática tab the monitored folders are shown as one `details` per account, open by default and collapsible with the keyboard through its `summary`.

Inline validation (`settings-validation.ts`) is advisory. It writes a message into the `<fieldId>Error` element, linked with `aria-describedby`, and sets `aria-invalid` on the field for: endpoint (http or https URL), timeout (30 to 600), batch limit (1 to 500), interval (1 to 3600) and the format of own emails. It never blocks a save or an add, and the stored values keep their previous fallbacks.

Known gaps: there is no runtime selector (Ollama or llama.cpp), no llama.cpp endpoint field and no port field; both runtime settings stay in storage only. There is no notice for migrated retired OpenRouter or DeepSeek settings, because the migration (MS-20) leaves no flag to read. Contrast, focus ring and narrow-popup layout still need a manual check in Thunderbird.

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

Anteriores is a **compact, searchable table** with one row per email. The queue groups (Em andamento and Pendentes) are not part of it and are unchanged.

**Columns.** The selection checkbox, date, subject and security status are always shown. Sender, account and organizational status are secondary: below 480 px (the narrow popup) they are hidden, and their full content is in the expanded row.

| Column | Source | Narrow popup |
|--------|--------|--------------|
| Checkbox | row selection | shown |
| Data | timestamp of the most recent analysis of the email (pt-BR, short) | shown |
| Assunto | subject of the most recent analysis; `(sem assunto)` when empty | shown |
| Status de segurança | security classification label and score (`· 80`); `Falhou` or `Sem análise` when there is no successful verdict; an address trust badge when the sender address is marked | shown |
| Remetente | sender of the most recent analysis | hidden, shown in the details |
| Conta | account. **Not stored in the history**, so the cell shows `—` and the details say "Não registrada no histórico" | hidden, shown in the details |
| Status organizacional | organizational categories (identifiers as stored, e.g. `billing`), or `Classificada`, `Falhou`, `Sem classificação` | hidden, shown in the details |

The "Motivo" column of the earlier table is gone. The reasons and the summary are in the expanded row, in full.

Dates are the time of the analysis. The history does not store when the email was received.

**Prompt-injection states** (MS-26 and MS-20, #28 and #20): the summary row tells apart two states, both with text and not only color. The state is read from the latest stored entries (`src/ui/popup/injection-state.ts`); nothing is recalculated and the detector, rules and gate are untouched.

| State | When it is stored | Summary row | Details |
|-------|-------------------|-------------|---------|
| Analisada com ressalva | latest security analysis succeeded and its `reasons` contain `INJECTION_WARNING_NOTE` (score 1 to 29, analysis went on with a warning), at any position | badge `Analisada com ressalva` in the security cell (`badge--injection-caveat`, dashed warning border), `data-injection="caveat"` on the row and on the cell, row class `history-table__row--injection-caveat` (warning-colored left bar) | row "Prompt injection" with the badge and a fixed explanation |
| Bloqueada: prompt injection | latest security or organizational entry failed with the injection-gate error (score 30 or more, or malformed input) | badge `Bloqueada: prompt injection` (`badge--injection-blocked`, solid danger border, bold), `data-injection="blocked"`, row class `history-table__row--injection-blocked` (danger-colored left bar). The status text stays `Falhou` | same row, with the explanation that no classification was applied |

Rules:
- Blocked wins over caveat when the two latest entries disagree. A row with neither state has no badge and no `data-injection` attribute.
- The badge text and the explanations are fixed strings. Stored error text and reasons are never copied into them.
- `toHistoryTableRow().reason` (the summarized reason of the row model) returns the injection warning note when it is among the reasons, whatever its position, instead of only `reasons[0]`. The table itself has no reason column; the visible warning is the badge.
- Blocked entries are recognized by the fixed beginning of the stored error (`Prompt injection attempt detected`, from `PromptInjectionDetectedError`). History saved with another wording shows as an ordinary `Falhou`.

**Expanded row** (click the row, or press Enter/Space while it has focus): full sender, account, both statuses, the latest organizational and security analyses, the run history, and the actions (trust or block sender, reanalyze security, remove). Expanded rows collapse when the page, sort or filter changes.

**Structured security evidence** (MS-19, #20): inside the expanded row, under "Evidências de segurança", the latest successful security analysis shows one row per evidence kind:

| Linha | Origem no histórico | Valores |
|-------|---------------------|---------|
| Autenticação | `coverage.authentication` | `Verificada` / `Não verificada` |
| Links | `coverage.links` (`total`, `analyzed`) | "N links no total · M analisados" |
| Anexos | `coverage.attachments` (`total`, `inspected`) | "N anexos · M inspecionados só pelo nome" |
| Sinais detectados | — (not stored) | `Não registrado no histórico` |
| Cobertura da análise | `coverage.level` | `Completa` / `Parcial` / `Desconhecida` |
| Confiança da análise | `analysisConfidence` | `Alta` / `Média` / `Baixa` |

Rules:
- The values are read from the stored record only. The verdict is not recalculated when the row is shown.
- A missing or malformed field shows `Não registrado no histórico`. Each field falls back on its own, so a valid authentication value is still shown when the link counts are malformed. Counts must be non-negative integers and `analyzed`/`inspected` may not exceed `total`.
- Entries saved before MS-16 have no `coverage` or `analysisConfidence`, so every row shows `Não registrado no histórico`. The row does not break.
- A failed security analysis has no coverage, so the evidence block is not shown for it (only its error).
- Every value is written with `textContent`. Malformed values are never echoed: an enum value outside the known list is replaced by the not-recorded text.

Limitations:
- **Signals by category** (remetente, conteúdo, link, anexo, imagem, engenharia social) are not in the history record. The history stores only `reasons` and `summary` from the AI. Showing the deterministic signals needs the history writer in `src/application/analyze-email-security.use-case.ts` to persist redacted signal codes, categories and severities. That change is out of scope for MS-19 and is pending.
- **Authentication "falhou"** is not stored. The coverage has only `verified` and `unverified`, so a failed check appears as `Não verificada`.
- Attachment names are not stored in the history, so only counts are shown.
- The `Confiança` row in the security block is the AI self-report (`high`/`medium`/`low`, shown as stored). It is separate from `Confiança da análise`.

**Search** (`#historySearch`): keeps rows whose subject, sender or classification contains the typed text (case-insensitive, literal match). Reasons and timestamps are not searched.

**Filters**:
- Status de segurança (`#historySecurityFilter`): all, each security classification, `Falhou`, `Sem análise`.
- Status organizacional (`#historyOrgFilter`): all, `Classificada`, `Falhou`, `Sem classificação`.

Both filters combine with the search. Changing a filter or the search returns to page 1.

**Sorting**: click the Data, Assunto or Status de segurança header (sorts by risk score). The first click on a column sorts newest first for dates, highest first for risk and A to Z for the subject; another click reverses it. Records without a value for that column (unreadable date, no score) always go last. Ties keep a stable order by key.

**Pagination**: 25 rows per page, with Anterior and Próxima and the label "Página X de Y". Only the rows of the current page are built in the DOM. A page past the end shows the last page; an empty result shows the no-match message in the table.

**Selection**: each row has a checkbox. The header checkbox selects or clears every row of the current page; its state is "some" when only part of the page is selected. Selection is kept across pages and filters, and is limited to the analyses still in the history after a reload. The bulk bar shows the count (`N análises selecionadas`) and the button **Remover selecionados**.

**Removal** (every removal asks for confirmation, and each confirmation says it cannot be undone):
- **Remover** in an expanded row: asks "Remover esta análise do histórico?" and removes that email's organizational and security entries.
- **Remover selecionados**: asks with the count, e.g. "Remover 3 análises selecionadas do histórico?", then removes the selected emails one by one. If one removal fails, the error state is shown with a retry button and the rest is not removed.
- **Apagar** (in the header, all history): asks with the total, e.g. "Apagar todo o histórico (12 análises)?", and clears organizational and security history.

Cancelling a confirmation changes nothing. The pure logic lives in `src/ui/popup/history-table-view.ts` (status, filters, sorting, pagination, selection, confirmation text); the row rendering in `src/ui/popup/history-table-render.ts`, which writes all stored text with `textContent` only. The popup never shows a message body, prompt or raw AI response.

**Labels.** Security classifications use the Portuguese names already shown in Configurações: Confiável, Provavelmente seguro, Suspeito, Possível phishing, Spam, Precisa revisão manual. The status labels Falhou, Sem análise, Classificada and Sem classificação are new in MS-26. The organizational categories are not translated: the code has no Portuguese names for them, so they are shown as stored.

**Limitations:**
- The account column has no data until the history stores the account of each analysis.
- The received time is not stored; the table shows the analysis time.
- Pagination and filters work on the history already loaded in the popup; the popup does not page through the storage.
- Expansion is not kept when the page changes.
- The caveat comes only from the security history. The organizational flow does not store a caveat for scores 1 to 29, so it never shows one; blocked is read from both histories.
- Not yet validated in the real Thunderbird popup DOM (contrast of the two badges in the dark and light themes, keyboard focus on the row, narrow popup). Pending manual check.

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

Export ("Exportar" in the Logs tab, and "Exportar logs" in Settings): the whole buffer, not only the filtered rows, passes through `buildLogExport` (`src/shared/redaction.ts`) before the file is written. The file is `mailsift-logs-<timestamp>.txt`, one line per entry in the stored format above, newline-terminated. Redaction reduces every URL to scheme and host, replaces email addresses, replaces `Authorization: Bearer` headers (and bare Bearer tokens) with `[redacted-credential]`, so the word `Bearer` never appears in the file, and replaces API key assignments. No email body, prompt, raw AI response, or full URL is written. The export does not contain a summary header; counts are only in the UI.

Rendering: log text is untrusted (it can echo a server body). Every value is written with `textContent` through `createElement` (`src/ui/popup/logs-render.ts`). Markup such as `<script>` or `<img onerror>` is shown as text. Do not add `innerHTML` with log data.

Limitations:

- The buffer is capped at 1000 lines, so older entries disappear without notice. The summary reflects only what remains.
- Only ERROR groups are merged. Repeated WARN or INFO lines are listed one by one.
- Resolution is manual. Nothing resolves an error automatically, so an error that stops happening stays active for 15 minutes and then remains active until someone marks it resolved.
- Component names come from the call sites, so they are only as complete as the `logger.scoped` calls.
- The export removes the word `Bearer` together with the token, so it does not appear in the file in any letter case.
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
