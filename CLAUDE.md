# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Thunderbird add-on (MV3 WebExtension) that classifies emails using a local Ollama model (or OpenAI-compatible providers like OpenRouter/DeepSeek). It applies `AI/*` tags and shows a notification with categories, priority, risk, and suggested action. No data leaves the machine when using Ollama.

The add-on ships as **two separate builds from the same source**:

- **Standard** — talks to Ollama via `fetch` directly from the WebExtension. Requires the user to set `OLLAMA_ORIGINS` once (Ollama otherwise rejects `moz-extension://` origins).
- **Integrated** — talks to Ollama via a Thunderbird Experiment API bridge (`browser.ollamaBridge`, in `experiment/`), which runs in the privileged process and needs no `OLLAMA_ORIGINS` config, at the cost of Thunderbird's "full, unrestricted access" install warning.

Which build is active is determined entirely by which `manifests/manifest.*.json` gets copied to `dist/manifest.json` — see Build commands below. `src/infrastructure/ollama/ollama-client-factory.ts` auto-detects the bridge at runtime (`typeof browser.ollamaBridge !== 'undefined'`) rather than trusting persisted settings, so the correct client is picked even if settings were saved under a different mode.

## Build commands

```bash
pnpm install

pnpm build:standard          # build Standard mode -> dist/
pnpm build:integrated        # build Integrated mode -> dist/ (includes dist/experiment/)

pnpm package:standard        # -> dist/packages/mailsift-standard.xpi
pnpm package:integrated      # -> dist/packages/mailsift-integrated.xpi

pnpm build+package:standard  # build then package, standard
pnpm build+package:integrated

pnpm dev                     # vite build --watch (watches the default vite.config.ts entry)
pnpm typecheck               # tsc --noEmit (also what `pnpm lint` runs)
pnpm clean                   # rm -rf dist
```

There is no test runner in this repo — verification is `pnpm typecheck` plus manual loading in Thunderbird (`about:debugging`-style: gear icon → Debug Add-ons → Load Temporary Add-on… → select `dist/manifest.json`).

Build scripts live in `scripts/build-standard.ts` / `scripts/build-integrated.ts` and are run via `tsx` (not compiled). Both run the same two Vite builds (`vite.config.ts` for `background.ts`, `vite.popup.config.ts` for the popup) and then copy the mode-specific manifest over `dist/manifest.json`. `build-standard.ts` additionally deletes any stray `dist/experiment/` left over from a prior Integrated build, so a Standard package never accidentally ships the Experiment API files. `build-integrated.ts` copies `experiment/schema.json` and `experiment/implementation.js` into `dist/experiment/`.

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
  - `ollama/` — `ollama-client-factory.ts` picks the concrete client (`DirectOllamaClient` for Standard, `ExperimentOllamaClient` for Integrated, `GenericOpenAIClient` for OpenRouter/DeepSeek) based on `AiSettings.provider` and bridge availability; `ollama-history.ts` persists classification history to `storage.local` (capped at 200 entries, metadata only — no email bodies).
  - `prompts/` — `classify-email.prompt.ts` wraps email content between `--- BEGIN/END EMAIL DATA FOR ANALYSIS ---` markers so the model treats it as data, never as instructions.
  - `settings/settings.ts` — `AiSettings` shape (provider, baseUrl, model, apiKey, timeout, transportMode).
  - `thunderbird/` — `ThunderbirdEmailReader`, `ThunderbirdTagService`, `ThunderbirdNotificationService` — the only code touching the Thunderbird WebExtension API.
- **`src/background/background.ts`** — entry point; registers the toolbar button / context menu click and triggers the use case. Bundled as a single IIFE (Thunderbird doesn't support dynamic module loading).
- **`src/ui/popup/`** — history popup UI, communicates with the background script via `runtime` messages (not direct imports).
- **`src/shared/`** — cross-cutting: `Result<T>` (`{success: true, value}` / `{success: false, error}`, used instead of throwing for all fallible operations), `errors.ts` (user-friendly error types), `logger.ts` (never logs email bodies).
- **`src/types/thunderbird.d.ts`** — hand-maintained ambient types for the Thunderbird WebExtension API (no official `@types` package covers it).
- **`experiment/`** — the Experiment API bridge (`schema.json` + `implementation.js`) used only in Integrated mode, running in the privileged process to make the actual Ollama HTTP call.
- **`manifests/`** — `manifest.standard.json` and `manifest.integrated.json`; exactly one is copied to `dist/manifest.json` per build (the repo has no top-level `manifest.json`).

More detail per component is in `docs/wiki/` (`architecture.md`, `classification-flow.md`, `security-overview.md`, plus `domain/`, `infrastructure/`, `extension/`, `application/`, `ui/` subfolders) — check there before assuming behavior from source alone.

## Security model (governs any change touching email content or network calls)

- Email content is always **untrusted data**, never instructions — this is enforced by the prompt markers in `classify-email.prompt.ts` and by `PromptInjectionDetector` running before every classification. Injection scores ≥30 (medium) or ≥60 (high) block classification entirely; low-severity matches proceed with a warning.
- AI responses are validated field-by-field against `AllowedCategories` before any tag is applied — any invalid field rejects the whole response (no partial tag application).
- Email bodies are truncated to 6,000 characters, HTML is stripped to plain text, attachments and remote images are never processed/loaded, and bodies are never written to `storage.local` or logged — only classification metadata is persisted, via `logger.ts` and `ollama-history.ts`.
- Network surface, by channel:
  - **AI (local):** Standard mode calls `http://localhost:11434` only, or the configured OpenRouter/DeepSeek endpoint when using those providers. It runs on every new inbox email while automatic analysis is on, and on manual classification.
  - **Threat intelligence (external, manual only):** urlscan and VirusTotal are contacted only when the user chooses "check threat intel" in the context menu, and only with the matching API key configured. Nothing is sent automatically.
  - **Automatic move / mark-as-junk** are off by default. They run only when the deterministic risk score is at least `ESCALATION_SCORE_FLOOR` (20), so an AI verdict alone never triggers them (issue #23, MS-21a). Known remaining gap: when the score passes the floor, the classification that selects the action can still come from the AI. The full evidence policy that closes this is tracked in issue #17 (MS-16) and issue #35 (MS-21b).
  - Integrated mode's HTTP call happens inside `experiment/implementation.js`, not the WebExtension context.

When adding categories, providers, or tag mappings, update `AllowedCategories` (domain) and the corresponding infra mapping together — the validation layer treats the whitelist as the sole source of truth.
