import { Result } from '../../shared/result.js';

/**
 * Fallback model used when no model is configured in settings.
 */
export const FALLBACK_MODEL = 'gemma4:e4b';

/**
 * Request payload sent to the Ollama transport.
 */
export interface OllamaChatRequest {
  readonly model: string;
  readonly prompt: string;
  /** Local cancellation signal; never serialized over the Experiment bridge. */
  readonly signal?: AbortSignal;
}

/** Result of a chat call — success carries the raw response text. */
export type OllamaChatResult = Result<string>;

/**
 * Transport-agnostic contract for talking to Ollama.
 *
 * Implemented by `ExperimentOllamaClient` (Thunderbird Experiment API bridge),
 * selected by `createOllamaClient()` (see `ollama-client-factory.ts`).
 */
export interface OllamaClient {
  chat(request: OllamaChatRequest): Promise<OllamaChatResult>;
}
