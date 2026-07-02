import { Result } from '../../shared/result.js';

/**
 * Default model used for classification.
 * Can be changed in future versions via settings.
 */
export const DEFAULT_MODEL = 'qwen3.5:9b';

/**
 * Request payload shared by both Ollama transports
 * (direct fetch in Standard mode, Experiment API bridge in Integrated mode).
 */
export interface OllamaChatRequest {
  readonly model: string;
  readonly prompt: string;
}

/** Result of a chat call — success carries the raw response text. */
export type OllamaChatResult = Result<string>;

/**
 * Transport-agnostic contract for talking to Ollama.
 *
 * Two implementations exist:
 * - `DirectOllamaClient` — plain `fetch`, used in Standard mode.
 * - `ExperimentOllamaClient` — Thunderbird Experiment API bridge, used in Integrated mode.
 *
 * Selected at runtime by `createOllamaClient()` (see `ollama-client-factory.ts`).
 */
export interface OllamaClient {
  chat(request: OllamaChatRequest): Promise<OllamaChatResult>;
}
