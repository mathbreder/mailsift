import {
  NO_LOCAL_AI_CAPABILITIES,
  cancelledIfAborted,
  probeLocalAiCapabilities,
  unsupportedVisionOutcome,
  type LocalAiCapabilities,
  type LocalAiOutcome,
  type LocalAiProvider,
  type LocalAiTextRequest,
  type LocalAiVisionOutcome,
  type LocalAiVisionRequest,
} from '../../domain/local-ai/index.js';
import { logger } from '../../shared/logger.js';
import { parseLlamaCppChatEnvelope, parseLlamaCppModelsEnvelope } from './llamacpp-envelope.js';
import type { LlamaCppBridgeError, LlamaCppTransport } from './llamacpp-transport.js';

const log = logger.scoped('llamacpp');

export type LlamaCppUnavailableCause = 'connection' | 'timeout' | 'http' | 'endpoint';

export interface LlamaCppUnavailable {
  readonly status: 'unavailable';
  readonly runtime: 'llamacpp';
  readonly cause: LlamaCppUnavailableCause;
}

export type LlamaCppOutcome<T> = LocalAiOutcome<T> | LlamaCppUnavailable;

export interface LlamaCppProviderOptions {
  readonly transport: LlamaCppTransport;
  readonly model: string;
  readonly timeoutMs: number;
}

const CANCELLED = { status: 'cancelled' } as const;

function unavailable(cause: LlamaCppUnavailableCause): LlamaCppUnavailable {
  return { status: 'unavailable', runtime: 'llamacpp', cause };
}

function failureOutcome(error: LlamaCppBridgeError): LlamaCppOutcome<never> {
  switch (error.code) {
    case 'context_closed':
      return CANCELLED;
    case 'timeout':
      return unavailable('timeout');
    case 'endpoint_rejected':
      return unavailable('endpoint');
    case 'http_error':
      return unavailable('http');
    case 'response_too_large':
    case 'request_too_large':
      return { status: 'invalid', code: 'TOO_LARGE' };
    case 'invalid_response':
    case 'invalid_request':
    case 'media_rejected':
    case 'route_rejected':
      return { status: 'invalid', code: 'MALFORMED' };
    default:
      return unavailable('connection');
  }
}

/**
 * llama.cpp implementation of the provider-neutral local AI contract. Text
 * only: vision is always `unsupported`. The runtime is chosen explicitly by
 * configuration; this class never falls back to another runtime, and a model
 * that `/v1/models` does not list is `unsupported`, never replaced.
 */
export class LlamaCppProvider implements LocalAiProvider {
  readonly runtime = 'llamacpp' as const;
  private known: LocalAiCapabilities = NO_LOCAL_AI_CAPABILITIES;
  private probed = false;

  constructor(private readonly options: LlamaCppProviderOptions) {}

  capabilities(): LocalAiCapabilities {
    return this.known;
  }

  async probe(signal: AbortSignal): Promise<LlamaCppOutcome<LocalAiCapabilities>> {
    const early = cancelledIfAborted(signal);
    if (early !== null) return early;
    const listed = await this.options.transport.listModels(signal);
    const late = cancelledIfAborted(signal);
    if (late !== null) return late;
    if (!listed.ok) return failureOutcome(listed.error);
    const envelope = parseLlamaCppModelsEnvelope(listed.text);
    if (envelope.status !== 'ok') return { status: 'invalid', code: 'MALFORMED' };
    const probe = probeLocalAiCapabilities(envelope.listing, this.options.model);
    if (probe.status !== 'ok') return { status: 'invalid', code: 'MALFORMED' };
    this.known = { ...probe.capabilities, vision: false };
    this.probed = true;
    return { status: 'ok', value: this.known };
  }

  async checkHealth(signal: AbortSignal): Promise<LlamaCppOutcome<true>> {
    const early = cancelledIfAborted(signal);
    if (early !== null) return early;
    const health = await this.options.transport.health(signal);
    const late = cancelledIfAborted(signal);
    if (late !== null) return late;
    if (!health.reachable) {
      return health.error === undefined ? unavailable('connection') : failureOutcome(health.error);
    }
    return { status: 'ok', value: true };
  }

  async generateText(
    request: LocalAiTextRequest,
    signal: AbortSignal
  ): Promise<LlamaCppOutcome<string>> {
    const early = cancelledIfAborted(signal);
    if (early !== null) return early;

    if (!this.probed) {
      const probed = await this.probe(signal);
      if (probed.status !== 'ok') return probed;
    }
    if (!this.known.text) {
      return { status: 'unsupported', reason: 'text' };
    }

    log.info(
      `Sending request to llama.cpp (schema: ${request.schemaId}, prompt size: ${request.prompt.length} chars)`
    );
    const reply = await this.options.transport.chat(
      { model: this.options.model, prompt: request.prompt, timeoutMs: this.options.timeoutMs },
      signal
    );
    const late = cancelledIfAborted(signal);
    if (late !== null) return late;
    if (!reply.ok) return failureOutcome(reply.error);

    const envelope = parseLlamaCppChatEnvelope(reply.text);
    if (envelope.status !== 'ok') return { status: 'invalid', code: envelope.code };
    return { status: 'ok', value: envelope.content };
  }

  async observeVision(
    _request: LocalAiVisionRequest,
    signal: AbortSignal
  ): Promise<LocalAiVisionOutcome> {
    return unsupportedVisionOutcome(signal);
  }
}
