import { ok, fail } from '../../shared/result.js';
import { OllamaModelNotFoundError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import type {
  OllamaClient,
  OllamaChatRequest,
  OllamaChatResult,
} from './ollama-client.js';

/** Expected response shape from OpenAI-compatible chat APIs. */
interface OpenAIChatResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/**
 * Client for OpenAI-compatible chat APIs (OpenRouter, DeepSeek).
 *
 * Uses the /chat/completions endpoint format.
 * Requires an API key passed via Authorization header.
 */
export class GenericOpenAIClient implements OllamaClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeout: number;

  constructor(baseUrl: string, apiKey: string, timeout: number = 300) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.timeout = timeout * 1000;
  }

  async chat(request: OllamaChatRequest): Promise<OllamaChatResult> {
    const url = `${this.baseUrl}/chat/completions`;

    logger.info(
      `[openai] Sending request (model: ${request.model}, prompt size: ${request.prompt.length} chars, endpoint: ${this.baseUrl})`
    );

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`,
          // OpenRouter uses these headers for rankings
          'HTTP-Referer': 'https://github.com/thunderbird-ai/thunderbird-ollama-organizer',
          'X-OpenRouter-Title': 'Thunderbird Ollama Organizer',
        },
        body: JSON.stringify({
          model: request.model,
          messages: [{ role: 'user', content: request.prompt }],
          temperature: 0.1,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === 404) {
          return fail(new OllamaModelNotFoundError(request.model));
        }
        const errorText = await response.text().catch(() => 'no details');
        return fail(new Error(`API returned HTTP ${response.status}: ${errorText}`));
      }

      const data = (await response.json()) as OpenAIChatResponse;

      if (!data.choices?.[0]?.message?.content) {
        return fail(new Error('API response contains no message content.'));
      }

      logger.info(
        `[openai] Response received — ${data.usage?.completion_tokens ?? '?'} tokens generated`
      );

      return ok(data.choices[0].message.content);
    } catch (error) {
      if (error instanceof Error) {
        if (error.name === 'AbortError') {
          return fail(new Error(`API did not respond within ${this.timeout / 1000} seconds.`));
        }
        return fail(error);
      }
      return fail(new Error('Unknown error while calling API.'));
    }
  }
}
