import type { OllamaClient } from './ollama-client.js';
import { FALLBACK_MODEL } from './ollama-client.js';
import { DirectOllamaClient } from './direct-ollama-client.js';
import { ExperimentOllamaClient } from './experiment-ollama-client.js';
import { GenericOpenAIClient } from './generic-openai-client.js';
import type { AiSettings } from '../settings/settings.js';

/**
 * Checks whether the `ollamaBridge` Experiment API is available at
 * runtime. When the add-on is built in Integrated mode, the manifest
 * registers `experiment_apis` and `browser.ollamaBridge` exists. In
 * Standard mode it does not.
 *
 * Auto-detection ensures the bridge is used even when settings were
 * saved under a different transport mode (e.g., a fresh install with
 * defaults) or when the add-on was rebuilt between Standard and
 * Integrated without clearing storage.
 */
function hasExperimentBridge(): boolean {
  return typeof (browser as unknown as { ollamaBridge?: unknown }).ollamaBridge !== 'undefined';
}

export function createOllamaClient(settings: AiSettings): OllamaClient {
  const baseUrl = settings.baseUrl;
  const timeout = settings.timeout;

  switch (settings.provider) {
    case 'ollama': {
      // Prefer the Experiment API bridge when available, regardless of
      // the persisted transportMode — the manifest layout (Integrated vs
      // Standard) is the source of truth, not stale settings.
      if (settings.transportMode === 'integrated' || hasExperimentBridge()) {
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
