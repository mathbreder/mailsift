# Local AI contracts

Provider-neutral contracts for local AI runtimes in `src/domain/local-ai/` (MV-12, issue #61). Pure domain code: no I/O, no network, no logging, no storage.

## What is a contract

- `LocalAiRuntime`: literal union `'ollama' | 'llamacpp'`, the explicit runtime identity.
- `LocalAiProvider`: `runtime`, `capabilities()` returning `{ text, vision, structuredOutput }`, `generateText(request, signal)` and `observeVision(request, signal)`. Both calls take an `AbortSignal`.
- Typed outcomes (`LocalAiOutcome<T>`): `ok`, `unsupported` (with `reason`), `unavailable` (runtime does not answer), `cancelled`, `invalid` (fixed `code`, never raw response text).
- `probeLocalAiCapabilities(listing, modelId)`: pure function over an already-read model listing. Capabilities come only from declared capability strings (`completion`, `vision`, `structured_output`). Vision is never inferred from the model name. A malformed listing returns `invalid`; an unlisted model returns no capabilities.
- `selectLocalAiProvider(config, registry)`: pure, explicit selection. The runtime defaults to `ollama`. The chosen runtime is the only candidate: if it is missing from the registry, has a mismatched identity or is an unknown value, the result is `unavailable`. There is never automatic failover.

## What is not a contract

- No HTTP client, endpoint, port or serialization for llama.cpp (issue #75) or Ollama changes (the Ollama path is unchanged).
- No Experiment API changes (issue #68).
- No vision implementation: `vision` is `false` by default and `observeVision` returns `unsupported` with reason `vision`. There is no image type yet, and user-provided media URLs are not part of the contract.
- No settings field: the runtime is not yet persisted in `AiSettings`; `AiSettings.provider` is untouched.
- No persistence of prompts, responses or images.

## Notes for adapters (#75)

Adapters implement `LocalAiProvider`, map transport failures to `unavailable`/`cancelled`, map unparsable or oversize output to `invalid`, and keep endpoint rules and serialization on their side of the boundary. Schema validation reuses `organizational-v1` for organizational classification and `security-v2` for security analysis. `security-v1` is compatibility-only and its free-text fields are not presented or persisted.
