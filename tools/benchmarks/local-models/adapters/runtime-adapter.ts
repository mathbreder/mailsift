/**
 * Output budget for every runtime, so the same prompt gets the same room to
 * answer. Thinking models spend part of it on reasoning before the answer.
 */
export const MAX_OUTPUT_TOKENS = 1024;

export type FailureCode =
  | 'connection_refused'
  | 'timeout'
  | 'cancelled'
  | 'http_error'
  | 'runtime_oom'
  | 'gpu_oom'
  | 'invalid_response'
  | 'empty_output'
  | 'truncated_output'
  | 'process_terminated';

export interface ProbeResult {
  readonly reachable: boolean;
  readonly version: string | null;
}

export interface GenerateRequest {
  readonly model: string;
  readonly prompt: string;
  readonly contextTokens: number;
  readonly seed: number;
  readonly timeoutMs: number;
}

export type GenerateOutcome =
  | { readonly ok: true; readonly text: string; readonly latencyMs: number }
  | { readonly ok: false; readonly code: FailureCode; readonly httpStatus?: number; readonly latencyMs: number };

/**
 * Common contract for both local runtimes. Implementations talk to loopback
 * only, never start, stop or restart a process, and never download anything.
 * `unload` exists only where the runtime has a documented per-model unload.
 */
export interface RuntimeAdapter {
  readonly kind: 'ollama' | 'llamacpp';
  probe(signal: AbortSignal): Promise<ProbeResult>;
  generate(request: GenerateRequest, signal: AbortSignal): Promise<GenerateOutcome>;
  unload?(model: string, signal: AbortSignal): Promise<boolean>;
}

export interface AdapterOptions {
  readonly baseUrl: string;
  readonly fetchFn: typeof fetch;
  readonly now?: () => number;
}
