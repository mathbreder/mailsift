import { ok, fail, Result } from '../../shared/result.js';
import { AiTransportError, OllamaModelNotFoundError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { redactUrl } from '../../shared/redaction.js';
import type {
  OllamaClient,
  OllamaChatRequest,
  OllamaChatResult,
} from './ollama-client.js';
import { ResponseBodyTooLargeError, readBoundedText } from './bounded-response.js';

const log = logger.scoped('ai');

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
 *
 * Error responses are never interpolated: the HTTP body, the endpoint URL
 * and the key stay out of messages, logs and history. The body is read with
 * a size cap, and the request timeout covers body consumption.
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

    log.info(
      `[openai] Sending request (model: ${request.model}, prompt size: ${request.prompt.length} chars, endpoint: ${redactUrl(this.baseUrl)})`
    );

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`,
            // OpenRouter uses these headers for rankings
            'HTTP-Referer': 'https://github.com/mathbreder/mailsift',
            'X-OpenRouter-Title': 'Mailsift',
          },
          body: JSON.stringify({
            model: request.model,
            messages: [{ role: 'user', content: request.prompt }],
            temperature: 0.1,
          }),
          signal: controller.signal,
        });
      } catch (error) {
        return fail(this.transportFailure(error));
      }

      if (!response.ok) {
        if (response.status === 404) {
          return fail(new OllamaModelNotFoundError(request.model));
        }
        return fail(
          new AiTransportError(
            'HTTP_ERROR',
            `The AI API returned HTTP ${response.status}.`,
            response.status
          )
        );
      }

      let text: string;
      try {
        text = await readBoundedText(response);
      } catch (error) {
        if (error instanceof ResponseBodyTooLargeError) {
          return fail(
            new AiTransportError('RESPONSE_TOO_LARGE', 'The AI API response exceeds the size limit.')
          );
        }
        return fail(this.transportFailure(error));
      }

      return this.extractContent(text);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private extractContent(text: string): Result<string> {
    let data: OpenAIChatResponse;
    try {
      data = JSON.parse(text) as OpenAIChatResponse;
    } catch {
      return fail(new AiTransportError('TRANSPORT_INVALID', 'The AI API response was not valid JSON.'));
    }

    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      return fail(new AiTransportError('TRANSPORT_INVALID', 'The AI API response contains no message content.'));
    }

    log.info(
      `[openai] Response received — ${data.usage?.completion_tokens ?? '?'} tokens generated`
    );

    return ok(content);
  }

  private transportFailure(error: unknown): AiTransportError {
    if (error instanceof Error && error.name === 'AbortError') {
      return new AiTransportError(
        'TIMEOUT',
        `The AI API did not respond within ${this.timeout / 1000} seconds.`
      );
    }
    return new AiTransportError('CONNECTION', 'The AI API could not be reached.');
  }
}
