import type { AiSchemaId } from '../ai-contracts/index.js';
import type { LocalAiRuntime } from './runtime.js';

export interface LocalAiCapabilities {
  readonly text: boolean;
  readonly vision: boolean;
  readonly structuredOutput: boolean;
}

export const NO_LOCAL_AI_CAPABILITIES: LocalAiCapabilities = Object.freeze({
  text: false,
  vision: false,
  structuredOutput: false,
});

export type LocalAiUnsupportedReason = 'text' | 'vision' | 'structured_output';

export type LocalAiInvalidCode = 'EMPTY' | 'TOO_LARGE' | 'MALFORMED';

export type LocalAiOutcome<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'unsupported'; readonly reason: LocalAiUnsupportedReason }
  | { readonly status: 'unavailable'; readonly runtime: LocalAiRuntime }
  | { readonly status: 'cancelled' }
  | { readonly status: 'invalid'; readonly code: LocalAiInvalidCode };

export interface LocalAiTextRequest {
  readonly schemaId: AiSchemaId;
  readonly prompt: string;
}

export interface LocalAiVisionRequest {
  readonly schemaId: AiSchemaId;
  readonly prompt: string;
}

export type LocalAiTextOutcome = LocalAiOutcome<string>;

export type LocalAiVisionOutcome = LocalAiOutcome<string>;

export interface LocalAiProvider {
  readonly runtime: LocalAiRuntime;
  capabilities(): LocalAiCapabilities;
  generateText(request: LocalAiTextRequest, signal: AbortSignal): Promise<LocalAiTextOutcome>;
  observeVision(request: LocalAiVisionRequest, signal: AbortSignal): Promise<LocalAiVisionOutcome>;
}

export function cancelledIfAborted(signal: AbortSignal): { readonly status: 'cancelled' } | null {
  return signal.aborted ? { status: 'cancelled' } : null;
}

export function unsupportedVisionOutcome(signal: AbortSignal): LocalAiVisionOutcome {
  return cancelledIfAborted(signal) ?? { status: 'unsupported', reason: 'vision' };
}
