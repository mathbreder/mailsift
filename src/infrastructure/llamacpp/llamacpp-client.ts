import { ok, fail } from '../../shared/result.js';
import { AiTransportError } from '../../shared/errors.js';
import type { AiSchemaId } from '../../domain/ai-contracts/index.js';
import type { OllamaChatRequest, OllamaChatResult, OllamaClient } from '../ollama/ollama-client.js';
import { LlamaCppProvider, type LlamaCppOutcome } from './llamacpp-provider.js';
import { ExperimentLlamaCppTransport } from './llamacpp-transport.js';

export const DEFAULT_LLAMACPP_BASE_URL = 'http://127.0.0.1:8080';

const DEFAULT_SCHEMA_ID: AiSchemaId = 'organizational-v1';

const CONNECTION_MESSAGE =
  'Could not connect to the llama.cpp server.\n\n' +
  'Make sure llama-server is running with a loaded model on the configured local port (default 8080).';

/**
 * Application-facing client for the llama.cpp runtime. It keeps the
 * `OllamaClient` shape used by the classification flows and delegates to
 * `LlamaCppProvider`. Every non-ok outcome becomes a fixed-text transport
 * error, so no tag is ever applied from a failed call. There is no fallback
 * to Ollama or to any other runtime.
 */
export class LlamaCppClient implements OllamaClient {
  constructor(
    private readonly provider: LlamaCppProvider,
    private readonly schemaId: AiSchemaId = DEFAULT_SCHEMA_ID
  ) {}

  async chat(request: OllamaChatRequest): Promise<OllamaChatResult> {
    const controller = new AbortController();
    const abortFromPolicy = (): void => controller.abort();
    if (request.signal?.aborted) controller.abort();
    else request.signal?.addEventListener('abort', abortFromPolicy, { once: true });
    try {
      const outcome = await this.provider.generateText(
        { schemaId: this.schemaId, prompt: request.prompt },
        controller.signal
      );
      return this.toResult(outcome);
    } finally {
      request.signal?.removeEventListener('abort', abortFromPolicy);
    }
  }

  private toResult(outcome: LlamaCppOutcome<string>): OllamaChatResult {
    switch (outcome.status) {
      case 'ok':
        return ok(outcome.value);
      case 'cancelled':
        return fail(new AiTransportError('CANCELLED', 'The request to llama.cpp was cancelled.'));
      case 'unsupported':
        return fail(
          new AiTransportError(
            'MODEL_NOT_FOUND',
            'The configured model is not loaded in llama-server.\n\nStart llama-server with that model and select it in the settings.'
          )
        );
      case 'invalid':
        return fail(
          outcome.code === 'TOO_LARGE'
            ? new AiTransportError(
                'RESPONSE_TOO_LARGE',
                'The llama.cpp response was truncated or exceeds the size limit.'
              )
            : new AiTransportError('TRANSPORT_INVALID', 'The llama.cpp server returned an unexpected response.')
        );
      case 'unavailable':
        return fail(this.unavailableError('cause' in outcome ? outcome.cause : undefined));
    }
  }

  private unavailableError(cause: string | undefined): AiTransportError {
    switch (cause) {
      case 'timeout':
        return new AiTransportError('TIMEOUT', 'llama.cpp did not respond within the time limit.');
      case 'endpoint':
        return new AiTransportError(
          'TRANSPORT_INVALID',
          'The configured llama.cpp address is not a trusted local address. Use http://127.0.0.1 or http://localhost with a numeric port.'
        );
      case 'http':
        return new AiTransportError('HTTP_ERROR', 'llama.cpp returned an HTTP error.');
      default:
        return new AiTransportError('CONNECTION', CONNECTION_MESSAGE);
    }
  }
}

export function createLlamaCppClient(options: {
  readonly baseUrl: string | undefined;
  readonly model: string;
  readonly timeoutSeconds: number;
}): LlamaCppClient {
  const timeoutMs = Math.min(
    300_000,
    Math.max(1_000, Math.round((options.timeoutSeconds > 0 ? options.timeoutSeconds : 300) * 1000))
  );
  const provider = new LlamaCppProvider({
    transport: new ExperimentLlamaCppTransport(options.baseUrl),
    model: options.model,
    timeoutMs,
  });
  return new LlamaCppClient(provider);
}
