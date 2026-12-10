import { ok, fail } from '../../shared/result.js';
import {
  AiTransportError,
  OllamaConnectionError,
  OllamaModelNotFoundError,
} from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import type {
  OllamaClient,
  OllamaChatRequest,
  OllamaChatResult,
} from './ollama-client.js';

const log = logger.scoped('ollama');

interface OllamaBridgeSuccess {
  ok: true;
  content: string;
}

interface OllamaBridgeFailure {
  ok: false;
  error: { code: string; status?: unknown };
}

type OllamaBridgeResponse = OllamaBridgeSuccess | OllamaBridgeFailure;

interface OllamaBridgeApi {
  chat(req: { model: string; prompt: string; baseUrl?: string; requestId: string }): Promise<OllamaBridgeResponse>;
  cancelRequest?(requestId: string): Promise<unknown>;
}

/**
 * Ollama transport: delegates to the `ollamaBridge` Experiment API, which
 * runs in the Thunderbird chrome/parent process and is not subject to
 * content-level CORS.
 *
 * The bridge's free-text error message is never forwarded: failures map to
 * fixed messages keyed by the bridge's code, so no HTTP body or exception
 * text reaches the UI, history or logs.
 */
export class ExperimentOllamaClient implements OllamaClient {
  private readonly baseUrl: string | undefined;

  constructor(baseUrl?: string) {
    const trimmed = typeof baseUrl === 'string' ? baseUrl.trim() : '';
    this.baseUrl = trimmed.length > 0 ? trimmed : undefined;
  }

  async chat(request: OllamaChatRequest): Promise<OllamaChatResult> {
    log.info(
      `[experiment] Sending request to Ollama via bridge (model: ${request.model}, prompt size: ${request.prompt.length} chars)`
    );

    const bridge = (browser as unknown as { ollamaBridge: OllamaBridgeApi }).ollamaBridge;
    const signal = request.signal;
    if (signal?.aborted) return fail(this.cancelledError());

    const requestId = crypto.randomUUID();
    let rejectOnAbort: ((error: Error) => void) | undefined;
    const cancelled = new Promise<OllamaBridgeResponse>((_resolve, reject) => {
      rejectOnAbort = reject;
    });
    const onAbort = (): void => {
      if (typeof bridge.cancelRequest === 'function') {
        try {
          void Promise.resolve(bridge.cancelRequest(requestId)).catch(() => undefined);
        } catch {
          // Cancellation is best effort; the late bridge result is still fenced.
        }
      }
      rejectOnAbort?.(this.cancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (signal?.aborted) {
        onAbort();
        return fail(this.cancelledError());
      }
      const bridgeRequest = {
        model: request.model,
        prompt: request.prompt,
        requestId,
        ...(this.baseUrl === undefined ? {} : { baseUrl: this.baseUrl }),
      };
      const bridgeCall = bridge.chat(bridgeRequest);
      const response = signal === undefined ? await bridgeCall : await Promise.race([bridgeCall, cancelled]);
      // A runtime may return after cancellation; never expose its late result.
      if (signal?.aborted) return fail(this.cancelledError());

      if (response.ok) {
        log.info('[experiment] Response received from Ollama bridge');
        return ok(response.content);
      }

      return fail(this.errorFromBridgeCode(response.error, request.model));
    } catch {
      if (signal?.aborted) return fail(this.cancelledError());
      return fail(new AiTransportError('CONNECTION', 'Could not connect to the local runtime.'));
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private cancelledError(): AiTransportError {
    return new AiTransportError('CANCELLED', 'The request was cancelled by the current security policy.');
  }

  private errorFromBridgeCode(
    error: { code: string; status?: unknown },
    model: string
  ): Error {
    switch (error.code) {
      case 'connection_error':
        return new OllamaConnectionError();
      case 'model_not_found':
        return new OllamaModelNotFoundError(model);
      case 'http_error':
        return new AiTransportError(
          'HTTP_ERROR',
          this.describeStatus(error.status),
          typeof error.status === 'number' ? error.status : undefined
        );
      case 'endpoint_rejected':
        return new AiTransportError(
          'TRANSPORT_INVALID',
          'The configured Ollama address is not a trusted local address. Use http://127.0.0.1 or http://localhost with a numeric port.'
        );
      case 'timeout':
        return new AiTransportError('TIMEOUT', 'The AI did not respond within the time limit.');
      case 'context_closed':
        return new AiTransportError(
          'CANCELLED',
          'The request was cancelled because the extension context closed.'
        );
      case 'response_too_large':
        return new AiTransportError(
          'RESPONSE_TOO_LARGE',
          'The AI transport response exceeds the size limit.'
        );
      default:
        return new AiTransportError(
          'TRANSPORT_INVALID',
          'The AI transport returned an unexpected response.'
        );
    }
  }

  private describeStatus(status: unknown): string {
    return typeof status === 'number'
      ? `Ollama returned HTTP ${status}.`
      : 'Ollama returned an HTTP error.';
  }
}
