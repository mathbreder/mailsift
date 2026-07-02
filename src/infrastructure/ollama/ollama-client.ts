import { Result, ok, fail } from '../../shared/result.js';
import {
  OllamaConnectionError,
  OllamaModelNotFoundError,
} from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';

/**
 * Default model used for classification.
 * Can be changed in future versions via settings.
 */
export const DEFAULT_MODEL = 'qwen3.5:9b';

/**
 * Base URL for the Ollama API.
 */
const OLLAMA_BASE_URL = 'http://localhost:11434';

/**
 * Timeout for the Ollama request (30 seconds).
 */
const REQUEST_TIMEOUT = 30_000;

/**
 * Expected response from the Ollama chat API.
 */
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
 * Client for communicating with the local Ollama instance.
 *
 * Sole responsibility: send messages to the API
 * and return the response text. Contains no
 * classification or validation logic.
 */
export class OllamaClient {
  private readonly baseUrl: string;
  private readonly model: string;

  constructor(model: string = DEFAULT_MODEL) {
    this.baseUrl = OLLAMA_BASE_URL;
    this.model = model;
  }

  /**
   * Sends a chat message to Ollama and returns the response text.
   *
   * @param prompt - Complete message for the model.
   * @returns Result with response text or error.
   */
  async chat(prompt: string): Promise<Result<string>> {
    const url = `${this.baseUrl}/api/chat`;

    logger.info(
      `Sending request to Ollama (model: ${this.model}, prompt size: ${prompt.length} chars)`
    );

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages: [{ role: 'user', content: prompt }],
          stream: false,
          options: {
            temperature: 0.1, // Low temperature for consistency
          },
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        // Ollama returns 404 when the model doesn't exist
        if (response.status === 404) {
          return fail(new OllamaModelNotFoundError(this.model));
        }

        const errorText = await response.text().catch(() => 'no details');
        return fail(
          new Error(
            `Ollama returned HTTP ${response.status}: ${errorText}`
          )
        );
      }

      const data = (await response.json()) as OllamaChatResponse;

      if (!data.message?.content) {
        return fail(
          new Error('Ollama response contains no message content.')
        );
      }

      logger.info(
        `Response received from Ollama — ${data.eval_count ?? '?'} tokens generated`
      );

      return ok(data.message.content);
    } catch (error) {
      if (error instanceof Error) {
        // Connection error (server offline)
        if (
          error instanceof TypeError &&
          error.message.includes('fetch')
        ) {
          return fail(new OllamaConnectionError());
        }

        // Timeout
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
