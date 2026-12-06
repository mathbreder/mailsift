# Security and privacy modes (MS-20, #22)

Source: `src/domain/privacy-mode.ts`. Enforced in `createOllamaClient` (`src/infrastructure/ollama/ollama-client-factory.ts`) and in the AI complement step of the security use case. Edited in Configurações ("Modo de segurança e privacidade").

## Modes

| Mode | AI calls | What it does | What it does not do |
|---|---|---|---|
| `offline` | none | The deterministic analysis runs alone. The AI complement is reported as skipped; manual classification fails with a "blocked by privacy mode" error. | Does not disable threat intelligence (which stays manual, with its own keys) and does not change automatic move/junk rules. |
| `local` | local runtime only | Allows the `ollama` provider (Ollama or llama.cpp, per the `runtime` setting). Blocks `openrouter` and `deepseek`. | Does not switch runtime on failure. There is no fallback between Ollama and llama.cpp, nor to an external provider. |
| `external` | local or external | Allows `openrouter`/`deepseek` only when `externalAiConsent` is `true`. Without consent the AI is blocked. | Consent is never inferred for a new selection; the UI clears it when leaving `external`. |

A blocked policy never degrades to another provider. No mode adds a network call: the modes only decide whether the existing call is made.

## Defaults and compatibility

- New fields are optional: `privacyMode` and `externalAiConsent` in `AiSettings`. They are absent from `DEFAULT_SETTINGS` on purpose, so settings saved before MS-20 keep working unchanged and `settingsRepo.get()` returns them untouched (no storage rewrite).
- Absent `privacyMode` (legacy): provider `ollama` is `local`; `openrouter`/`deepseek` is `external` with consent treated as already given, because the user had configured the provider and key before the consent existed. Behavior is identical to before.
- Present but unrecognized or corrupted `privacyMode` (wrong type, unknown string): read as `offline`, the safe mode. `resolveAiPolicy` never throws, including for `null` or non-object input.
- `externalAiConsent` counts only when it is exactly `true`.
- Always read the mode through `resolveAiPolicy(settings)`; do not read `settings.privacyMode` directly.
- The Settings form now also carries `securityAiEnabled`, `runtime` and `llamacppBaseUrl` through auto-save; before, saving from the form dropped them.

## Known gaps in the issue

Issue #22 also lists per-account authentication trust, language, retention and catalog controls, and llama.cpp runtime/port/connection-test/optional local authentication UI. Those are not defined precisely enough to implement here and are not part of this change. The `runtime` and `llamacppBaseUrl` settings already exist in storage and the factory but have no Settings UI yet. The default mode for a fresh install is `local` (today's behavior), not `offline`; changing it would alter current behavior and needs a product decision.
