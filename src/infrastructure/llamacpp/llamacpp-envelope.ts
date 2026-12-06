import type { LocalAiInvalidCode, LocalAiModelListing } from '../../domain/local-ai/index.js';

export type LlamaCppChatEnvelope =
  | { readonly status: 'ok'; readonly content: string }
  | { readonly status: 'invalid'; readonly code: LocalAiInvalidCode };

export type LlamaCppModelsEnvelope =
  | { readonly status: 'ok'; readonly listing: LocalAiModelListing }
  | { readonly status: 'invalid' };

const MAX_LISTED_MODELS = 1000;
const NORMAL_FINISH_REASON = 'stop';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function hasToolCalls(message: Record<string, unknown>): boolean {
  const calls = message.tool_calls;
  return calls !== undefined && calls !== null && !(Array.isArray(calls) && calls.length === 0);
}

/**
 * Maps a llama-server `/v1/chat/completions` response to the model text.
 * Only a normal completion (`finish_reason: "stop"`) with non-empty string
 * content is accepted. Tool calls, truncation, other finish reasons, empty
 * content and any shape outside the contract are invalid; the failure carries
 * a fixed code and never the response content.
 */
export function parseLlamaCppChatEnvelope(text: string): LlamaCppChatEnvelope {
  const data = parseJson(text);
  if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) {
    return { status: 'invalid', code: 'MALFORMED' };
  }
  const choice: unknown = data.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) {
    return { status: 'invalid', code: 'MALFORMED' };
  }
  const message = choice.message;
  if (hasToolCalls(message) || choice.finish_reason === 'tool_calls') {
    return { status: 'invalid', code: 'MALFORMED' };
  }
  if (choice.finish_reason === 'length') {
    return { status: 'invalid', code: 'TOO_LARGE' };
  }
  if (choice.finish_reason !== NORMAL_FINISH_REASON) {
    return { status: 'invalid', code: 'MALFORMED' };
  }
  if (message.role !== undefined && message.role !== 'assistant') {
    return { status: 'invalid', code: 'MALFORMED' };
  }
  if (typeof message.content !== 'string') {
    return { status: 'invalid', code: 'MALFORMED' };
  }
  if (message.content.trim().length === 0) {
    return { status: 'invalid', code: 'EMPTY' };
  }
  return { status: 'ok', content: message.content };
}

/**
 * Maps a llama-server `/v1/models` response to the neutral model listing used
 * by the capability probe. The server declares no capabilities in this
 * envelope, so none are forwarded.
 */
export function parseLlamaCppModelsEnvelope(text: string): LlamaCppModelsEnvelope {
  const data = parseJson(text);
  if (!isRecord(data) || !Array.isArray(data.data) || data.data.length > MAX_LISTED_MODELS) {
    return { status: 'invalid' };
  }
  const models: { id: string }[] = [];
  for (const entry of data.data as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.length === 0) {
      return { status: 'invalid' };
    }
    models.push({ id: entry.id });
  }
  return { status: 'ok', listing: { models } };
}
