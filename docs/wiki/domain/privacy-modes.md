# Security and privacy modes (MS-20, #22)

Source: `src/domain/privacy-mode.ts`. Enforced in `createOllamaClient` (`src/infrastructure/ollama/ollama-client-factory.ts`), in the AI complement step of the security use case and in the automatic-analysis scheduler. Edited in Configurações ("Modo de segurança e privacidade").

External AI support was removed completely. There are exactly two modes and no consent flow. Email content never goes to a remote AI provider, with or without consent.

## Modes

| Mode | AI calls | What it does | What it does not do |
|---|---|---|---|
| `offline` (default) | none | The deterministic analysis runs alone. The AI complement is reported as skipped; manual classification fails with an "AI is turned off in Offline mode" error; the automatic scheduler runs only the deterministic security analysis. | Does not disable manual threat intelligence (separate policy, own keys) and does not change automatic move/junk rules. |
| `local` | local runtime only | AI through Ollama or llama.cpp, selected by the explicit `runtime` setting, on literal loopback endpoints. | No fallback between Ollama and llama.cpp, and none to any other provider. |

A blocked policy never degrades to another runtime. No mode adds a network call: the modes only decide whether the local call is made.

## Defaults

- A clean install has no stored settings: `DEFAULT_SETTINGS.privacyMode` is `offline`, so no AI call is made until the user selects Local AI.
- `resolveAiPolicy` allows AI only for an explicit `privacyMode: 'local'`. Any other value (missing, `external`, corrupted, wrong type) is `offline`. It never throws.

## Migration of saved settings

`normalizeAiSettings` (`src/infrastructure/settings/settings.ts`) runs on every `settingsRepo.get()` (also at add-on startup) and on every `save()`. It is pure and idempotent; the write-back is a single `storage.local.set`, so an interrupted run is simply repeated.

| Stored settings | Result |
|---|---|
| `provider: 'ollama'`, no `privacyMode` | `local`, preserving the prior valid local configuration; model, endpoint, runtime, `llamacppBaseUrl`, timeout and the other fields are kept. |
| `provider: 'ollama'` with `privacyMode` `offline` or `local` | Kept as is. |
| Any other `provider` (the retired OpenRouter and DeepSeek values, unknown, malformed) | `offline`; `baseUrl` and `model` reset to the local defaults (cloud values are never converted to local ones). |
| `privacyMode` anything but `offline`/`local` | `offline`. |
| Fields `apiKey`, `externalAiConsent`, `transportMode` | Always removed. |
| Not an object, or storage read failure | Offline defaults, no exception. |

Always preserved when valid: `timeout`, `myEmails`, `securityAiEnabled`, `runtime`, `llamacppBaseUrl`. History, tags and every other storage key are untouched. Example (fictitious values): `{ provider: 'openrouter', baseUrl: 'https://remote.example/api/v1', model: 'cloud-model', apiKey: '<removed>', timeout: 120 }` becomes `{ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: '', timeout: 120, privacyMode: 'offline', ... }`.

Imported settings files go through the same normalization on save.

## Loopback enforcement at the transport

- Factory: `createOllamaClient` returns a failing client, without any request, for offline mode, for any `provider` other than `ollama`, for an unknown runtime, and for any endpoint that is not `http://127.0.0.1[:port]` or `http://localhost[:port]` (`isLoopbackEndpoint`, `src/domain/local-ai/endpoint.ts`).
- Bridge: `experiment/implementation.js` (`resolveEndpoint`) re-validates every request against the same pattern and fixed routes, with redirects disabled.

## Known gaps in the issue

Per-account authentication trust, language, retention and catalog controls, and a runtime/port selector in the Settings UI are not part of this change: `runtime` and `llamacppBaseUrl` exist in storage and the factory but have no Settings control yet. The user-facing notice about the removal of external AI is not implemented. Thunderbird smoke tests are pending.
