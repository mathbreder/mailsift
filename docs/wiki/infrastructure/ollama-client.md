# OllamaClient

> HTTP client for communicating with a local Ollama instance.

**File:** `src/infrastructure/ollama/ollama-client.ts`

---

## Purpose

Sends prompts to the local Ollama API and returns the response text. Contains no classification or validation logic — its sole responsibility is communication.

## Configuration

| Constant | Value | Description |
|----------|-------|-------------|
| `FALLBACK_MODEL` | `gemma4:e4b` | Default AI model, used when settings have no model |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama API base URL |
| `REQUEST_TIMEOUT` | `30,000` ms | Request timeout |

## API

```typescript
class OllamaClient {
  constructor(model: string = DEFAULT_MODEL);
  async chat(prompt: string): Promise<Result<string>>;
}
```

### `chat(prompt)`

Sends a complete prompt to the Ollama `/api/chat` endpoint.

**Request:**

```json
{
  "model": "gemma4:e4b",
  "messages": [{ "role": "user", "content": "<prompt>" }],
  "stream": false,
  "options": { "temperature": 0.1 }
}
```

**Temperature:** Set to `0.1` — very low for consistent, deterministic classification output.

## Error handling

| Condition | Error Type | User Message |
|-----------|------------|-------------|
| HTTP 404 | `OllamaModelNotFoundError` | Model not found — `ollama pull <model>` |
| Network failure | `OllamaConnectionError` | Ollama not running — `ollama serve` |
| Timeout (30s, covers body reading) | `AiTransportError` `TIMEOUT` | Model loading or too slow |
| Non-OK HTTP status | `AiTransportError` `HTTP_ERROR` | Numeric status only; the response body is never read into the error |
| Body above 256 KiB | `AiTransportError` `RESPONSE_TOO_LARGE` | Reading stops at the limit, before parsing |
| Missing or malformed response content | `AiTransportError` `TRANSPORT_INVALID` | Empty or malformed response |
| Cancellation (context closed) | `AiTransportError` `CANCELLED` | Never retried |

## Relationships

- Called by: [ClassifySelectedEmailUseCase](../application/classify-use-case.md)
- Response validated against: [AllowedCategories](../domain/allowed-categories.md)
- Prompt built by: [ClassificationPrompt](classification-prompt.md)
