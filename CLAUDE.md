# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Thunderbird add-on (MV3 WebExtension) with an offline-first, deterministic email security engine. New installations default to offline; local AI (Ollama or llama.cpp) for organizational classification starts only after explicit activation, while a valid saved local preference is preserved. There is no external AI or remote inference. The extension applies classification tags and shows security/organizational results. Email content stays on the machine.

The add-on ships as a **single Integrated build**: it talks to the local runtime (Ollama or llama.cpp) via a Thunderbird Experiment API bridge (`browser.ollamaBridge`, in `experiment/`), which runs in the privileged process and needs no `OLLAMA_ORIGINS` config, at the cost of Thunderbird's "full, unrestricted access" install warning.

The build copies `manifests/manifest.integrated.json` to `dist/manifest.json`. `src/infrastructure/ollama/ollama-client-factory.ts` always uses the bridge for the `ollama` provider.

## Build commands

```bash
pnpm install

pnpm build                  # build -> dist/ (includes dist/experiment/)

pnpm package                # build + package -> dist/packages/mailsift-integrated.xpi

pnpm dev                     # vite build --watch (watches the default vite.config.ts entry)
pnpm typecheck               # tsc --noEmit (also what `pnpm lint` runs)
pnpm clean                   # rm -rf dist
```

Vitest is the automated test runner: run `pnpm test`. Quality gates also include `pnpm typecheck`, `pnpm typecheck:tools`, `pnpm build`, and `pnpm package`. These checks do not replace manual loading and UI/security validation in Thunderbird (`Debug Add-ons` → `Load Temporary Add-on…` → `dist/manifest.json`).

Build scripts live in `scripts/build-integrated.ts` / `scripts/package-integrated.ts` and are run via `tsx` (not compiled). The build runs the two Vite builds (`vite.config.ts` for `background.ts`, `vite.popup.config.ts` for the popup), copies `manifests/manifest.integrated.json` over `dist/manifest.json`, and copies `experiment/schema.json` and `experiment/implementation.js` into `dist/experiment/`.

Because this repo is ESM (`"type": "module"`) and these scripts run directly under `tsx`, `__dirname` is not shimmed — it's derived via `fileURLToPath(new URL('.', import.meta.url))` in every build script and in `vite.config.ts`. Follow that pattern if adding new build scripts.

## Architecture

Clean Architecture-style layering, dependencies point inward (domain has zero external deps):

```
UI (popup) ──messages──▶ background/background.ts ──▶ application/ ──▶ domain/
                                                                  ▲
                                                infrastructure/ ──┘
```

- **`src/domain/`** — pure entities and rules, no Thunderbird/network deps: `EmailMessage`, `EmailClassification`, `AllowedCategories` (whitelist), `PromptInjectionDetector`.
- **`src/application/`** — single use case, `classify-selected-email.use-case.ts`, orchestrating: read email → detect injection → build prompt → call AI → validate response → apply tags → notify → save history. Never applies partial tags — any failed step aborts the whole flow.
- **`src/infrastructure/`**
  - `ollama/` — `ollama-client-factory.ts` builds only local clients (`ExperimentOllamaClient` for Ollama, the llama.cpp client for `runtime: 'llamacpp'`), both through the bridge. Static-only mode (AI turned off), any other `provider` value or any non-loopback endpoint yields a client that fails before any network call, with no fallback; `ollama-history.ts` persists classification history to `storage.local` (capped at 200 entries, metadata only — no email bodies).
  - `prompts/` — `classify-email.prompt.ts` wraps email content between `--- BEGIN/END EMAIL DATA FOR ANALYSIS ---` markers so the model treats it as data, never as instructions.
  - `settings/settings.ts` — `AiSettings` shape (provider, runtime, baseUrl, model, timeout, privacy mode). New installations start offline; valid existing Ollama settings keep their prior local opt-in when migrated. Explicit modes are preserved. There is no API key or external-AI consent field.
  - `thunderbird/` — `ThunderbirdEmailReader`, `ThunderbirdTagService`, `ThunderbirdNotificationService` — the only code touching the Thunderbird WebExtension API.
- **`src/addon/background.ts`** - extension background entry point; handles runtime messages, alarms, and Thunderbird integrations. Bundled for the Integrated build.
- **`src/ui/popup/`** — history popup UI, communicates with the background script via `runtime` messages (not direct imports).
- **`src/shared/`** — cross-cutting: `Result<T>` (`{success: true, value}` / `{success: false, error}`, used instead of throwing for all fallible operations), `errors.ts` (user-friendly error types), `logger.ts` (never logs email bodies).
- **`src/types/thunderbird.d.ts`** — hand-maintained ambient types for the Thunderbird WebExtension API (no official `@types` package covers it).
- **`experiment/`** — the Experiment API bridge (`schema.json` + `implementation.js`), running in the privileged process to make the actual Ollama HTTP call.
- **`manifests/manifest.integrated.json`** — the only manifest; copied to `dist/manifest.json` per build (the repo has no top-level `manifest.json`).

More detail per component is in `docs/wiki/` (`architecture.md`, `classification-flow.md`, `security-overview.md`, plus `domain/`, `infrastructure/`, `extension/`, `application/`, `ui/` subfolders) — check there before assuming behavior from source alone.

## Security model (governs any change touching email content or network calls)

- Email content is always **untrusted data**, never instructions — this is enforced by the prompt markers in `classify-email.prompt.ts` and by `PromptInjectionDetector` running before every classification. Injection scores ≥30 (medium) or ≥60 (high) block classification entirely; low-severity matches proceed with a warning.
- AI responses are validated field-by-field against `AllowedCategories` before any tag is applied — any invalid field rejects the whole response (no partial tag application).
- Email bodies are truncated to 6,000 characters, HTML is stripped to plain text, attachments and remote images are never processed/loaded, and bodies are never written to `storage.local` or logged — only classification metadata is persisted, via `logger.ts` and `ollama-history.ts`.
- Network surface, by channel:
  - **AI (local):** the bridge calls loopback addresses only (Ollama at `http://127.0.0.1:11434`, or the local llama.cpp endpoint). External AI is forbidden. It runs only for eligible work while local AI is enabled, or when the user explicitly requests classification; enabling AI does not backfill messages previously ignored by configuration.
  - **Threat intelligence (external, manual only):** urlscan and VirusTotal are contacted only when the user chooses "check threat intel" in the context menu, and only with the matching API key configured. Nothing is sent automatically.
  - **Automatic move / mark-as-junk** are off by default. The `ESCALATION_SCORE_FLOOR` (20) remains necessary but is not sufficient: moving requires deterministic `possible_phishing` plus at least one high/critical signal; marking junk requires deterministic `suspicious` or `possible_phishing` plus at least one high/critical signal. Each action also requires its own strict opt-in and allowed-class list. AI recommendations and manual corrections cannot authorize these actions. Security rollout (`shadow`, `comparison`, `advisory`, `production`) is independent from privacy (`offline`, `local`); new installs use offline + advisory, and production requires explicit selection. Explicit rollback immediately latches deterministic-only security in the current session and invalidates older operations before storage writes. Each operation revalidates its generation at the effective boundaries for labels, AI-bearing history, notifications and move/junk API calls, including after asynchronous lookups. A durable rollback-intent record is written before rollout settings; startup treats an intent, invalid state, or failed read as deterministic-only. Failed persistence keeps the session latch, reports a localized warning, and permits retry; restoring production requires successful persistence and an explicit restore action. If storage accepts no durable write, restart protection cannot be guaranteed. Organizational local AI and stored history/preferences remain independent and preserved.
  - The Ollama HTTP call happens inside `experiment/implementation.js`, not the WebExtension context.

External AI (remote inference) is forbidden and is a different thing from the manual threat intelligence above, which has its own policy. When adding categories, local runtimes, or tag mappings, update `AllowedCategories` (domain) and the corresponding infra mapping together — the validation layer treats the whitelist as the sole source of truth.
