import { ok, fail } from '../../shared/result.js';
import {
  OllamaCorsOrOfflineError,
  OllamaModelNotFoundError,
} from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import type {
  OllamaClient,
  OllamaChatRequest,
  OllamaChatResult,
} from './ollama-client.js';

/**
 * Base URL for the Ollama API.
 * Standard mode always talks to 127.0.0.1, never 0.0.0.0 or a LAN address.
 */
const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

/** Timeout for the Ollama request (5 minutes, matching the Integrated transport). */
const REQUEST_TIMEOUT = 300_000;

/** Expected response shape from the Ollama chat API. */
interface OllamaChatResponse {
  model: string;
  created_at: string;
  message: {
    role: string;
    content: string;
  };
  done: boolean;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
}

/**
 * Standard-mode Ollama transport: plain `fetch` from the WebExtension
 * background script, subject to normal browser CORS enforcement.
 *
 * Does NOT attempt to modify the `Origin` header or use `webRequest` —
 * both were tried and don't work in this Thunderbird environment (the
 * browser's internal CORS check for this request never surfaces to
 * `webRequest` listeners at all). The user configures `OLLAMA_ORIGINS`
 * on the Ollama side instead (see README "Standard Mode").
 */
export class DirectOllamaClient implements OllamaClient {
  async chat(request: OllamaChatRequest): Promise<OllamaChatResult> {
    const url = `${OLLAMA_BASE_URL}/api/chat`;

    logger.info(
      `[direct] Sending request to Ollama (model: ${request.model}, prompt size: ${request.prompt.length} chars)`
    );

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: request.model,
          messages: [{ role: 'user', content: request.prompt }],
          stream: false,
          options: {
            temperature: 0.1, // Low temperature for consistency
          },
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === 404) {
          return fail(new OllamaModelNotFoundError(request.model));
        }

        const errorText = await response.text().catch(() => 'no details');
        return fail(
          new Error(`Ollama returned HTTP ${response.status}: ${errorText}`)
        );
      }

      const data = (await response.json()) as OllamaChatResponse;

      if (!data.message?.content) {
        return fail(
          new Error('Ollama response contains no message content.')
        );
      }

      logger.info(
        `[direct] Response received from Ollama — ${data.eval_count ?? '?'} tokens generated`
      );

      return ok(data.message.content);
    } catch (error) {
      if (error instanceof Error) {
        // fetch() cannot distinguish "server offline" from "CORS block" —
        // both throw a generic TypeError. See OllamaCorsOrOfflineError.
        if (error instanceof TypeError) {
          return fail(new OllamaCorsOrOfflineError());
        }

        if (error.name === 'AbortError') {
          return fail(
            new Error(
              `Ollama did not respond within ${REQUEST_TIMEOUT / 1000} seconds.` +
                '\nThe model might be loading for the first time.'
            )
          );
        }

        return fail(error);
      }

      return fail(new Error('Unknown error while calling Ollama.'));
    }
  }
}
