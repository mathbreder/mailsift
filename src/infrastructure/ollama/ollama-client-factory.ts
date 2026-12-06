import type { OllamaClient } from './ollama-client.js';
import { FALLBACK_MODEL } from './ollama-client.js';
import { ExperimentOllamaClient } from './experiment-ollama-client.js';
import { GenericOpenAIClient } from './generic-openai-client.js';
import type { AiSettings } from '../settings/settings.js';

/**
 * Local Ollama always goes through the `ollamaBridge` Experiment API, the
 * only supported transport. OpenAI-compatible providers use their own client.
 */
export function createOllamaClient(settings: AiSettings): OllamaClient {
  switch (settings.provider) {
    case 'ollama':
      return new ExperimentOllamaClient(settings.baseUrl);

    case 'openrouter':
    case 'deepseek': {
      const apiKey = settings.apiKey ?? '';
      return new GenericOpenAIClient(settings.baseUrl, apiKey, settings.timeout);
    }
  }
}

/**
 * Resolves the effective model from settings, falling back to FALLBACK_MODEL.
 */
export function resolveModel(settings: AiSettings): string {
  return settings.model.trim() || FALLBACK_MODEL;
}
