import { ok, fail } from '../../shared/result.js';
import {
  OllamaConnectionError,
  OllamaModelNotFoundError,
} from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import type {
  OllamaClient,
  OllamaChatRequest,
  OllamaChatResult,
} from './ollama-client.js';

interface OllamaBridgeSuccess {
  ok: true;
  content: string;
}

interface OllamaBridgeFailure {
  ok: false;
  error: { code: string; message: string };
}

type OllamaBridgeResponse = OllamaBridgeSuccess | OllamaBridgeFailure;

/**
 * Integrated-mode Ollama transport: delegates to the `ollamaBridge`
 * Experiment API, which runs in the Thunderbird chrome/parent process
 * and is not subject to content-level CORS. No `OLLAMA_ORIGINS`
 * configuration is needed on the Ollama side for this mode.
 */
export class ExperimentOllamaClient implements OllamaClient {
  async chat(request: OllamaChatRequest): Promise<OllamaChatResult> {
    logger.info(
      `[experiment] Sending request to Ollama via bridge (model: ${request.model}, prompt size: ${request.prompt.length} chars)`
    );

    const bridge = (browser as unknown as {
      ollamaBridge: {
        chat(req: OllamaChatRequest): Promise<OllamaBridgeResponse>;
      };
    }).ollamaBridge;

    const response = await bridge.chat(request);

    if (response.ok) {
      logger.info('[experiment] Response received from Ollama bridge');
      return ok(response.content);
    }

    switch (response.error.code) {
      case 'connection_error':
        return fail(new OllamaConnectionError());
      case 'model_not_found':
        return fail(new OllamaModelNotFoundError(request.model));
      default:
        return fail(new Error(response.error.message));
    }
  }
}
