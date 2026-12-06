import type { OllamaClient } from './ollama-client.js';
import { FALLBACK_MODEL } from './ollama-client.js';
import { ExperimentOllamaClient } from './experiment-ollama-client.js';
import { GenericOpenAIClient } from './generic-openai-client.js';
import { createLlamaCppClient } from '../llamacpp/llamacpp-client.js';
import { DEFAULT_LOCAL_AI_RUNTIME, isLocalAiRuntime } from '../../domain/local-ai/index.js';
import { resolveAiPolicy } from '../../domain/privacy-mode.js';
import { AiTransportError } from '../../shared/errors.js';
import { fail } from '../../shared/result.js';
import type { AiSettings } from '../settings/settings.js';

/**
 * Local Ollama always goes through the `ollamaBridge` Experiment API, the
 * only supported transport. OpenAI-compatible providers use their own client.
 */
export function createOllamaClient(settings: AiSettings): OllamaClient {
  const policy = resolveAiPolicy(settings);
  if (!policy.allowed) {
    return {
      chat: async () =>
        fail(
          new AiTransportError(
            'TRANSPORT_INVALID',
            `AI is blocked by the privacy mode (${policy.blockReason}).`
          )
        ),
    };
  }
  switch (settings.provider) {
    case 'ollama':
      return createLocalRuntimeClient(settings);

    case 'openrouter':
    case 'deepseek': {
      const apiKey = settings.apiKey ?? '';
      return new GenericOpenAIClient(settings.baseUrl, apiKey, settings.timeout);
    }
  }
}

/**
 * The local runtime is the explicit `runtime` setting (default `ollama`). An
 * unknown value yields a client that always fails; it never falls back to
 * another runtime.
 */
function createLocalRuntimeClient(settings: AiSettings): OllamaClient {
  const runtime = settings.runtime === undefined ? DEFAULT_LOCAL_AI_RUNTIME : settings.runtime;
  if (!isLocalAiRuntime(runtime)) {
    return {
      chat: async () =>
        fail(
          new AiTransportError('TRANSPORT_INVALID', 'The configured local AI runtime is not supported.')
        ),
    };
  }
  if (runtime === 'llamacpp') {
    return createLlamaCppClient({
      baseUrl: settings.llamacppBaseUrl,
      model: settings.model.trim(),
      timeoutSeconds: settings.timeout,
    });
  }
  return new ExperimentOllamaClient(settings.baseUrl);
}

/**
 * Resolves the effective model from settings, falling back to FALLBACK_MODEL.
 */
export function resolveModel(settings: AiSettings): string {
  return settings.model.trim() || FALLBACK_MODEL;
}
