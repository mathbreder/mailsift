import type { FailureCode } from './runtime-adapter';

export type HttpResult =
  | { readonly kind: 'response'; readonly status: number; readonly text: string }
  | { readonly kind: 'failure'; readonly code: Extract<FailureCode, 'timeout' | 'cancelled' | 'connection_refused'> };

export async function requestText(
  fetchFn: typeof fetch,
  method: 'GET' | 'POST',
  url: string,
  body: unknown,
  signal: AbortSignal,
  timeoutMs: number
): Promise<HttpResult> {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = (): void => controller.abort();
  if (signal.aborted) return { kind: 'failure', code: 'cancelled' };
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetchFn(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      redirect: 'error',
    });
    return { kind: 'response', status: response.status, text: await response.text() };
  } catch {
    if (timedOut) return { kind: 'failure', code: 'timeout' };
    if (signal.aborted) return { kind: 'failure', code: 'cancelled' };
    return { kind: 'failure', code: 'connection_refused' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

const OOM_TEXT = /out of memory|requires more (system )?memory|failed to allocate|cannot allocate|insufficient memory|bad_alloc|cudamalloc/i;
const GPU_TEXT = /cuda|cublas|rocm|\bhip\b|metal|vulkan|vram|gpu|cudamalloc/i;

/**
 * Maps a runtime error body to a fixed failure code. Only the code leaves
 * this function; the message text is never stored.
 */
export function classifyErrorBody(status: number, bodyText: string): { code: FailureCode; httpStatus?: number } {
  if (OOM_TEXT.test(bodyText)) {
    return { code: GPU_TEXT.test(bodyText) ? 'gpu_oom' : 'runtime_oom' };
  }
  return { code: 'http_error', httpStatus: status };
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
