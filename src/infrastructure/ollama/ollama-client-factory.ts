import type { OllamaClient } from './ollama-client.js';
import { FALLBACK_MODEL } from './ollama-client.js';
import { ExperimentOllamaClient } from './experiment-ollama-client.js';
import { createLlamaCppClient } from '../llamacpp/llamacpp-client.js';
import {
  DEFAULT_LOCAL_AI_RUNTIME,
  isLocalAiRuntime,
  isLoopbackEndpoint,
} from '../../domain/local-ai/index.js';
import { resolveAiPolicy } from '../../domain/privacy-mode.js';
import { AiTransportError } from '../../shared/errors.js';
import { fail } from '../../shared/result.js';
import type { AiSettings } from '../settings/settings.js';

function failingClient(message: string): OllamaClient {
  return { chat: async () => fail(new AiTransportError('TRANSPORT_INVALID', message)) };
}

function isUnsetEndpoint(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

function isAcceptedEndpoint(value: unknown): boolean {
  return isUnsetEndpoint(value) || isLoopbackEndpoint(typeof value === 'string' ? value.trim() : value);
}

/**
 * Builds the only AI clients that exist: local Ollama and local llama.cpp,
 * both through the `ollamaBridge` Experiment API. Offline mode, any other
 * provider value and any endpoint that is not a literal loopback address
 * yield a client that fails before any network call. There is no fallback
 * to another runtime or provider.
 */
export function createOllamaClient(settings: AiSettings): OllamaClient {
  const policy = resolveAiPolicy(settings);
  if (!policy.allowed) {
    return failingClient(
      'IA local desligada: somente análise estática. Ative a IA local nas configurações para classificar com um modelo local.'
    );
  }
  if (settings.provider !== 'ollama') {
    return failingClient('The configured AI provider is not supported. Only local runtimes are available.');
  }
  return createLocalRuntimeClient(settings);
}

/**
 * The local runtime is the explicit `runtime` setting (default `ollama`). An
 * unknown value yields a client that always fails; it never falls back to
 * another runtime.
 */
function createLocalRuntimeClient(settings: AiSettings): OllamaClient {
  const runtime = settings.runtime === undefined ? DEFAULT_LOCAL_AI_RUNTIME : settings.runtime;
  if (!isLocalAiRuntime(runtime)) {
    return failingClient('The configured local AI runtime is not supported.');
  }
  const endpoint = runtime === 'llamacpp' ? settings.llamacppBaseUrl : settings.baseUrl;
  if (!isAcceptedEndpoint(endpoint)) {
    return failingClient('The configured AI endpoint is not a local loopback address (127.0.0.1 or localhost).');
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
