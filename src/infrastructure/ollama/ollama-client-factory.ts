import type { OllamaClient } from './ollama-client.js';
import { FALLBACK_MODEL } from './ollama-client.js';
import { DirectOllamaClient } from './direct-ollama-client.js';
import { ExperimentOllamaClient } from './experiment-ollama-client.js';
import { GenericOpenAIClient } from './generic-openai-client.js';
import type { AiSettings } from '../settings/settings.js';

/**
 * Picks the right client based on settings.
 *
 * For Ollama:
 *   - Standard mode -> DirectOllamaClient
 *   - Integrated mode -> ExperimentOllamaClient
 *
 * For OpenRouter/DeepSeek:
 *   - GenericOpenAIClient (OpenAI-compatible API)
 */
export function createOllamaClient(settings: AiSettings): OllamaClient {
  const baseUrl = settings.baseUrl;
  const timeout = settings.timeout;

  switch (settings.provider) {
    case 'ollama': {
      if (settings.transportMode === 'integrated') {
        return new ExperimentOllamaClient();
      }
      return new DirectOllamaClient(baseUrl, timeout);
    }

    case 'openrouter':
    case 'deepseek': {
      const apiKey = settings.apiKey ?? '';
      return new GenericOpenAIClient(baseUrl, apiKey, timeout);
    }
  }
}

/**
 * Resolves the effective model from settings, falling back to FALLBACK_MODEL.
 */
export function resolveModel(settings: AiSettings): string {
  return settings.model.trim() || FALLBACK_MODEL;
}
