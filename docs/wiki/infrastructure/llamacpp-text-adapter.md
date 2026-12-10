# llama.cpp text adapter

Optional local runtime for text classification and security enrichment (MS-75, issue #75). Vision is out of scope here and tracked in issue #78.

## Selection

The runtime is an explicit setting. `AiSettings.runtime` (`ollama` or `llamacpp`) applies when `provider` is `ollama`; absent means `ollama`, so existing settings behave as before. There is no failover: an unavailable or unsupported llama.cpp never calls Ollama, a cloud provider or another model, and an unknown `runtime` value yields a client that always fails. `AiSettings.llamacppBaseUrl` (default `http://127.0.0.1:8080`) is separate from `baseUrl`, so the Ollama address is never reused for llama.cpp. The popup has no control for these fields yet; they can only be set through stored settings.

## Layout

| File | Role |
| --- | --- |
| `llamacpp-transport.ts` | Calls the bridge functions, generates a `requestId`, forwards abort through `cancelRequest`; forwards fixed error codes only |
| `llamacpp-envelope.ts` | Parses `/v1/chat/completions` and `/v1/models` envelopes |
| `llamacpp-provider.ts` | `LocalAiProvider` implementation (domain contract from `src/domain/local-ai/`) |
| `llamacpp-client.ts` | `OllamaClient`-shaped wrapper for the existing classification and security flows; maps outcomes to fixed `AiTransportError` codes |

The `organizational-v1` and `security-v2` contracts are reused unchanged; the envelope is mapped in the adapter, never in the domain. `security-v1` is retained for compatibility, while its free-text fields are discarded.

## Supported

- Text generation through the fixed `/v1/chat/completions` route.
- Model discovery through `/v1/models`. The model comes from `settings.model` and must be listed; an empty or unlisted model is `unsupported` (`text`) and nothing is sent. The Ollama fallback model name is not used.
- Connection check through `/health` (`checkHealth`). Probes carry no email content.
- Timeout (from `settings.timeout`, clamped to 1 to 300 seconds) enforced by the bridge through the body read, and cancellation by `AbortSignal` that reaches the bridge fetch.

## Response acceptance

Accepted only when `choices[0].finish_reason` is `stop`, the message has no tool calls and `content` is a non-empty string. Everything else is `invalid` and yields no tags: tool calls and other finish reasons or shapes are `MALFORMED`, `length` (truncation) is `TOO_LARGE`, empty content is `EMPTY`. The result is then validated by the shared contract like any Ollama response.

## Outcomes

| Outcome | When |
| --- | --- |
| `ok` | listed model, normal completion |
| `unsupported` | `text`: model not listed; `vision`: always |
| `unavailable` (cause `connection`, `http`, `timeout`, `endpoint`) | server down, HTTP error, bridge timeout, endpoint refused |
| `cancelled` | signal aborted or bridge context closed |
| `invalid` | malformed models or chat response, tool calls, truncation, empty content, oversized response |

## Limits

- Vision is always `unsupported`; no image is read, encoded or sent.
- No local bearer key, no streaming, no schema-constrained decoding (`response_format` is `json_object`; the contract validates the result).
- `/health` is read as reachable or not; its body is not parsed.
- The capability probe infers only text from the model being listed. `structuredOutput` stays false.
- Failures are shown with fixed messages; a bridge timeout maps to `TIMEOUT`, an HTTP error to `HTTP_ERROR`.

## Not verified

- Behavior inside Thunderbird: the Experiment schema accepting the new functions and optional parameters, privileged `fetch` honoring `redirect: 'error'` and abort, `crypto.randomUUID` in the background context.
- Behavior against a real `llama-server`: no pinned version was validated. The request fields (`cache_prompt`, `response_format.json_object`), the `/v1/models` `data[].id` shape, the `/health` status codes and the `finish_reason` values are assumed from the llama.cpp server documentation and not exercised against a binary.
- Absence of external egress from the runtime during inference.
- All automated tests use a fake `fetch` inside a `node:vm` copy of `experiment/implementation.js`.
