export type WatchdogResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'error' };

export interface WatchdogOptions {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

/**
 * Runs a task under a hard deadline and an external cancel signal. The task
 * receives an AbortSignal, but the watchdog resolves on its own even when the
 * task ignores it. Error details are dropped so nothing sensitive is kept.
 */
export function runWithWatchdog<T>(task: (signal: AbortSignal) => Promise<T>, options: WatchdogOptions): Promise<WatchdogResult<T>> {
  return new Promise((resolve) => {
    const controller = new AbortController();
    let settled = false;
    const finish = (result: WatchdogResult<T>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onExternalAbort);
      if (result.kind !== 'ok') controller.abort();
      resolve(result);
    };
    const onExternalAbort = (): void => finish({ kind: 'cancelled' });
    const timer = setTimeout(() => finish({ kind: 'timeout' }), options.timeoutMs);
    if (options.signal?.aborted) {
      finish({ kind: 'cancelled' });
      return;
    }
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });
    task(controller.signal).then(
      (value) => finish(options.signal?.aborted ? { kind: 'cancelled' } : { kind: 'ok', value }),
      () => finish({ kind: 'error' })
    );
  });
}
