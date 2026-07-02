import type { OllamaClient } from './ollama-client.js';
import { DirectOllamaClient } from './direct-ollama-client.js';
import { ExperimentOllamaClient } from './experiment-ollama-client.js';

/**
 * Picks the Ollama transport at runtime.
 *
 * `ollamaBridge` only exists when the Integrated manifest (with
 * `experiment_apis`) is loaded — the Standard manifest never registers
 * it, so this check reliably tells the two builds apart without any
 * build-time flag.
 */
export function createOllamaClient(): OllamaClient {
  const hasExperimentBridge =
    typeof (browser as unknown as { ollamaBridge?: unknown }).ollamaBridge !==
    'undefined';

  return hasExperimentBridge
    ? new ExperimentOllamaClient()
    : new DirectOllamaClient();
}
