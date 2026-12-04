import { afterAll, beforeAll } from 'vitest';

/**
 * Thrown by the denied `fetch` replacement. Tests that must stay offline
 * assert on this class to prove a code path attempted a network request.
 */
export class NetworkDeniedError extends Error {
  constructor(target: unknown) {
    super(`Network access is denied in tests (attempted: ${String(target)}).`);
    this.name = 'NetworkDeniedError';
  }
}

function deniedFetch(input: unknown): never {
  throw new NetworkDeniedError(input);
}

/**
 * Registers suite-level hooks that replace `globalThis.fetch` with a function
 * that throws `NetworkDeniedError`, and restore the original afterwards.
 * Call once at the top level of a test file.
 */
export function denyNetwork(): void {
  let original: typeof globalThis.fetch | undefined;

  beforeAll(() => {
    original = globalThis.fetch;
    globalThis.fetch = deniedFetch as unknown as typeof globalThis.fetch;
  });

  afterAll(() => {
    if (original !== undefined) {
      globalThis.fetch = original;
    }
  });
}
