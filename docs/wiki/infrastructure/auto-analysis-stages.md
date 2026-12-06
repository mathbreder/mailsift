# Automatic analysis: independent stages (MS-18, #19)

The automatic queue (`src/infrastructure/scheduling/`) tracks two stages per message, each with its own state, attempt counter and retries:

- **organizational**: the AI classification (`ClassifySelectedEmailUseCase`). Stored in the top-level fields `state`, `attempts`, `updatedAt` of the record in `auto_analysis_state`.
- **security**: the security analysis (`AnalyzeEmailSecurityUseCase`). Stored in the optional `security` sub-record (`state`, `attempts`, `updatedAt`).

Records are keyed by `headerMessageId`, never by Thunderbird's numeric id, which is resolved again on every run. Only identifiers, states, counters and timestamps are stored: no body, prompt or raw response.

## Scheduling rules

- A queue item runs only the stages still pending. A message is skipped (and never re-enqueued by discovery) only when both stages are terminal (`analyzed`, `failed`, `ignored`).
- Order: organizational first (so the security stage can still reconcile the organizational suggested action), then security. The security stage runs regardless of the organizational result.
- Organizational connection error: no attempt is burned, the item goes back to the front of the queue, and the security stage has already run. The retry runs only the organizational stage.
- Organizational content error: one attempt; the item goes to the back; 3 attempts end in `failed`.
- Security content error (read, tag, unexpected): same budget of 3 attempts, counted separately from the organizational one.
- Security blocked by the prompt-injection gate: `failed` immediately, no retry. Gate thresholds are unchanged.
- The security AI complement never fails the stage. With Ollama or llama.cpp down, or in offline mode, the deterministic verdict is applied and the stage is `analyzed`.
- Offline mode (AI not allowed): the organizational stage is set to `ignored` (as before, those messages are not classified later) and only security runs.
- The scheduler never reads the provider or runtime and never switches runtime. Both runtimes share the same path.

## Manual and automatic concurrency

- `AnalyzeEmailSecurityUseCase.execute` serializes runs on the same numeric message id in process (`analysis-stage-lock.ts`); different messages run in parallel.
- The scheduler passes `shouldRun`, evaluated after any in-flight run finished: if a manual run already completed the stage, the automatic run returns `skipped` and does nothing. A manual run always executes.
- A successful security run (manual or automatic) marks the security stage `analyzed`; a successful manual classification marks the organizational stage.
- Writes to `auto_analysis_state` are serialized, so concurrent writers do not overwrite each other.

## Migration

Records written before this change have no `security` field. On read it is derived (reads never write):

| legacy `state` | security stage |
| --- | --- |
| `analyzed` | `analyzed` (backlog is not reprocessed) |
| `ignored` | `ignored` |
| `failed`, `in_progress`, `not_analyzed` | `not_analyzed`, 0 attempts |

The derived value is written on the next write of the record, so it does not drift. Malformed records or fields (unknown state, negative attempts, non-object entries) are normalized to `not_analyzed` / 0 attempts or ignored. A stage left `in_progress` by a restart is not terminal and is resumed.

## Limitations

- The popup shows one state per message (`openStateOf`: `in_progress` if any stage runs, otherwise the pending stage); it does not show the stages separately.
- The in-process lock does not protect against two extension contexts; the background page is the only writer.
- Legacy `failed` messages get a security analysis once (the organizational result stays `failed`).
