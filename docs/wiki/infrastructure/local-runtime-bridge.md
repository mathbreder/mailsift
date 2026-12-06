# Local runtime bridge

`experiment/implementation.js` (namespace `ollamaBridge`) is the only code that makes the local AI HTTP call. It runs in the privileged process, so it is built as a fixed-route bridge and not as a fetch proxy (MV-17, issue #68).

## Fixed routes

Every request is built from a route table keyed by runtime and route id. Callers never supply a URL, path, method or header.

| Runtime | Route id | Method | Path | Carries email content |
| --- | --- | --- | --- | --- |
| `ollama` | `chat` | POST | `/api/chat` | yes (prompt) |
| `ollama` | `health`, `models` | GET | `/api/tags` | no |
| `llamacpp` | `chat` | POST | `/v1/chat/completions` | yes (prompt) |
| `llamacpp` | `health` | GET | `/health` | no |
| `llamacpp` | `models` | GET | `/v1/models` | no |

## API operations

| Function | Runtime | Route | Input | Result |
| --- | --- | --- | --- | --- |
| `chat` | `ollama` | `chat` | `{ model, prompt, baseUrl? }` | `{ ok, content }` |
| `healthCheck` | `ollama` | `health` | none | `{ reachable }` |
| `listModels` | `ollama` | `models` | none | `{ ok, models }` |
| `llamacppChat` | `llamacpp` | `chat` | `{ model, prompt, baseUrl?, timeoutMs?, requestId? }` | `{ ok, text }` (bounded raw response text) |
| `llamacppHealthCheck` | `llamacpp` | `health` | `{ baseUrl?, requestId? }?` | `{ reachable, error? }` |
| `llamacppListModels` | `llamacpp` | `models` | `{ baseUrl?, requestId? }?` | `{ ok, text }` |
| `cancelRequest` | both | none | `requestId` | `{ ok }` |

The llama.cpp functions return the bounded response text and do not parse it: the envelope is mapped by the adapter (`src/infrastructure/llamacpp/`). The llama.cpp chat body is built in the bridge from `{ model, prompt }` only: `stream: false`, `temperature: 0.1`, `cache_prompt: false`, `response_format: { type: "json_object" }`. `timeoutMs` must be an integer from 1000 to 300000. `requestId` must match `[A-Za-z0-9_-]{8,64}` and be unused by another in-flight request; `cancelRequest` aborts that request (the result is `context_closed`) and ignores unknown ids.

## Trusted endpoint

Each runtime has its own default endpoint (`ollama`: `127.0.0.1:11434`, `llamacpp`: `127.0.0.1:8080`) and its own route allowlist. Every chat and probe operation accepts an optional `baseUrl`; omitted, the runtime default applies (Ollama 11434, llama.cpp 8080), so existing configuration keeps working. `ExperimentOllamaClient` forwards `AiSettings.baseUrl` when it is set (an empty value means the default); a value the bridge refuses becomes a fixed `TRANSPORT_INVALID` error and nothing reaches the network. Accepted form: `http://127.0.0.1[:port]` or `http://localhost[:port]`, optional trailing `/`, port 1024 to 65535.

Rejected: other hosts (including `127.0.0.2`, IPv6, decimal IPs, uppercase or trailing-dot `localhost`), `https`, credentials, any path, query or fragment, non-numeric or out-of-range ports, empty or non-string values. A rejection happens before any network call and returns `endpoint_rejected`.

## Limits

| Constant | Value |
| --- | --- |
| `MAX_REQUEST_BYTES` | 262144 (UTF-8 bytes of the serialized body) |
| `MAX_RESPONSE_BYTES` | 262144 (checked by `Content-Length` and while streaming) |
| `MAX_MODEL_NAME_LENGTH` | 200 |
| `REQUEST_TIMEOUT_MS` | 300000 (chat) |
| `HEALTH_TIMEOUT_MS` / `MODELS_TIMEOUT_MS` | 5000 / 10000 |

The timeout timer stays armed until the body has been fully read, so a stalled body cannot outlive it.

## Lifecycle and redirects

- All fetches use `redirect: 'error'`, `credentials: 'omit'` and `cache: 'no-store'`.
- Every in-flight request, including probes, is tracked and aborted by `context.callOnClose`. An already-aborted context never starts a request.
- Error results carry fixed messages and a numeric status only. The HTTP body is never copied into an error.

## Media

`chat` accepts exactly `{ model, prompt, baseUrl? }`; `llamacppChat` adds only `timeoutMs` and `requestId`. Any other key is refused; keys that look like media (`images`, `url`, `path`, `file`, `attachment`, ...) return `media_rejected`. No URL or file path is accepted, and this delivery generates no data URI either.

## What is tested in Node

`tests/infrastructure/local-runtime-bridge.test.ts` loads the real `implementation.js` in a `node:vm` context with stubbed Thunderbird globals and a fake `fetch`. It covers allowed routes, host, port and credential rejection, malformed endpoints, allowlist and prototype-key refusals, media keys, request and response limits, redirect options, body-read timeout and cancellation on context close.

## Not verified without Thunderbird

- That the real privileged `fetch` honours `redirect: 'error'`, the abort signals and `credentials: 'omit'`.
- That the Experiment schema accepts the optional `baseUrl` property and strips undeclared fields.
- `Components.utils.importGlobalProperties` and `Timer.sys.mjs` behaviour.

## Limitations

- There is no proof of absence of external egress. The tests show the bridge never builds a non-loopback request; they cannot show what the Thunderbird process, the runtime or the OS do. Verifying that a runtime itself makes no outbound connection during inference needs a network capture or firewall rule on a real machine.
- `localhost` is resolved by the OS. A hosts-file change could point it elsewhere; `127.0.0.1` is the literal default.
- Authentication for local runtimes (for example a llama.cpp API key) is not implemented.
- The llama.cpp operations are tested in Node only (fake `fetch`); see [llama.cpp text adapter](llamacpp-text-adapter.md) for what remains unverified.
