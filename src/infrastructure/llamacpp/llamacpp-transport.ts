export interface LlamaCppBridgeError {
  readonly code: string;
  readonly status?: unknown;
}

export type LlamaCppTextResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: LlamaCppBridgeError };

export interface LlamaCppHealthResult {
  readonly reachable: boolean;
  readonly error?: LlamaCppBridgeError;
}

export interface LlamaCppChatCall {
  readonly model: string;
  readonly prompt: string;
  readonly timeoutMs: number;
}

export interface LlamaCppTransport {
  chat(call: LlamaCppChatCall, signal: AbortSignal): Promise<LlamaCppTextResult>;
  listModels(signal: AbortSignal): Promise<LlamaCppTextResult>;
  health(signal: AbortSignal): Promise<LlamaCppHealthResult>;
}

interface LlamaCppBridgeApi {
  llamacppChat(request: Record<string, unknown>): Promise<unknown>;
  llamacppHealthCheck(options?: Record<string, unknown>): Promise<unknown>;
  llamacppListModels(options?: Record<string, unknown>): Promise<unknown>;
  cancelRequest(requestId: string): Promise<unknown>;
}

const BRIDGE_UNAVAILABLE: LlamaCppBridgeError = { code: 'bridge_unavailable' };
const BRIDGE_FAILED: LlamaCppBridgeError = { code: 'connection_error' };
const CANCELLED_ERROR: LlamaCppBridgeError = { code: 'context_closed' };
const INVALID_ERROR: LlamaCppBridgeError = { code: 'invalid_response' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBridge(): LlamaCppBridgeApi | null {
  const candidate = (browser as unknown as { ollamaBridge?: Partial<LlamaCppBridgeApi> }).ollamaBridge;
  if (
    candidate === undefined ||
    typeof candidate.llamacppChat !== 'function' ||
    typeof candidate.llamacppHealthCheck !== 'function' ||
    typeof candidate.llamacppListModels !== 'function' ||
    typeof candidate.cancelRequest !== 'function'
  ) {
    return null;
  }
  return candidate as LlamaCppBridgeApi;
}

function textFailure(error: LlamaCppBridgeError): LlamaCppTextResult {
  return { ok: false, error };
}

function newRequestId(): string {
  return crypto.randomUUID();
}

function toBridgeError(value: unknown): LlamaCppBridgeError {
  if (!isRecord(value) || typeof value.code !== 'string') return INVALID_ERROR;
  return { code: value.code, status: value.status };
}

function toTextResult(response: unknown): LlamaCppTextResult {
  if (!isRecord(response)) return { ok: false, error: INVALID_ERROR };
  if (response.ok === true) {
    return typeof response.text === 'string'
      ? { ok: true, text: response.text }
      : { ok: false, error: INVALID_ERROR };
  }
  return { ok: false, error: toBridgeError(response.error) };
}

/**
 * llama.cpp transport over the `ollamaBridge` Experiment API. The bridge only
 * runs fixed routes on a trusted loopback endpoint; this class never builds a
 * URL. Cancellation is propagated by id so the privileged side aborts the
 * in-flight request. Bridge error text is never forwarded, only fixed codes.
 */
export class ExperimentLlamaCppTransport implements LlamaCppTransport {
  private readonly baseUrl: string | undefined;

  constructor(baseUrl?: string) {
    const trimmed = typeof baseUrl === 'string' ? baseUrl.trim() : '';
    this.baseUrl = trimmed.length > 0 ? trimmed : undefined;
  }

  chat(call: LlamaCppChatCall, signal: AbortSignal): Promise<LlamaCppTextResult> {
    return this.run(signal, textFailure, async (bridge, requestId) =>
      toTextResult(
        await bridge.llamacppChat({
          model: call.model,
          prompt: call.prompt,
          timeoutMs: call.timeoutMs,
          requestId,
          ...this.endpoint(),
        })
      )
    );
  }

  listModels(signal: AbortSignal): Promise<LlamaCppTextResult> {
    return this.run(signal, textFailure, async (bridge, requestId) =>
      toTextResult(await bridge.llamacppListModels({ requestId, ...this.endpoint() }))
    );
  }

  async health(signal: AbortSignal): Promise<LlamaCppHealthResult> {
    return this.run<LlamaCppHealthResult>(
      signal,
      (error) => ({ reachable: false, error }),
      async (bridge, requestId) => {
        const response = await bridge.llamacppHealthCheck({ requestId, ...this.endpoint() });
        if (!isRecord(response) || typeof response.reachable !== 'boolean') {
          return { reachable: false, error: INVALID_ERROR };
        }
        return response.reachable
          ? { reachable: true }
          : { reachable: false, error: isRecord(response.error) ? toBridgeError(response.error) : BRIDGE_FAILED };
      }
    );
  }

  private endpoint(): { baseUrl?: string } {
    return this.baseUrl === undefined ? {} : { baseUrl: this.baseUrl };
  }

  private async run<T>(
    signal: AbortSignal,
    fail: (error: LlamaCppBridgeError) => T,
    call: (bridge: LlamaCppBridgeApi, requestId: string) => Promise<T>
  ): Promise<T> {
    if (signal.aborted) return fail(CANCELLED_ERROR);
    const bridge = readBridge();
    if (bridge === null) return fail(BRIDGE_UNAVAILABLE);
    const requestId = newRequestId();
    const onAbort = (): void => {
      void bridge.cancelRequest(requestId).catch(() => undefined);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await call(bridge, requestId);
    } catch {
      return fail(BRIDGE_FAILED);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
