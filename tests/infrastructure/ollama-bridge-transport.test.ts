import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Transport contract of `experiment/implementation.js`: bounded body reads,
 * timeout that covers body consumption, cancellation, and error results that
 * carry fixed messages and numeric status only. Runs the real file in a VM
 * with a synthetic `fetch`. No network is used.
 */

const CANARY = 'SYNTHETIC-CANARY-BRIDGE-2A8F';
const REQUEST_TIMEOUT_MS = 300_000;
const MAX_RESPONSE_BYTES = 262_144;

interface BridgeResult {
  ok: boolean;
  content?: string;
  error?: { code: string; message: string; status?: number };
}

interface BridgeApi {
  chat(request: { model: string; prompt: string }): Promise<BridgeResult>;
}

type FakeFetch = (input: string, init: { signal: AbortSignal }) => Promise<Response>;

let closeHandlers: Array<{ close(): void }>;

beforeEach(() => {
  closeHandlers = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function loadBridge(fakeFetch: FakeFetch): BridgeApi {
  const context: Record<string, unknown> = {
    Components: { utils: { importGlobalProperties: () => undefined } },
    ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
    ExtensionCommon: { ExtensionAPI: class {} },
    AbortController,
    TextDecoder,
    fetch: fakeFetch,
  };
  const implementation = readFileSync(
    new URL('../../experiment/implementation.js', import.meta.url),
    'utf8'
  );
  runInNewContext(implementation, context);
  const BridgeClass = context.ollamaBridge as new () => {
    getAPI(ctx: { callOnClose: (handler: { close(): void }) => void }): { ollamaBridge: BridgeApi };
  };
  const api = new BridgeClass().getAPI({
    callOnClose: (handler) => {
      closeHandlers.push(handler);
    },
  });
  return api.ollamaBridge;
}

function chatRequest() {
  return { model: 'synthetic-model', prompt: 'synthetic prompt' };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('bridge: success and status handling', () => {
  it('returns the message content for a valid envelope', async () => {
    const bridge = loadBridge(async () =>
      jsonResponse({ message: { content: '{"ok":true}' } })
    );
    expect(await bridge.chat(chatRequest())).toEqual({ ok: true, content: '{"ok":true}' });
  });

  it('maps HTTP 404 to model_not_found', async () => {
    const bridge = loadBridge(async () => new Response('not here', { status: 404 }));
    expect(await bridge.chat(chatRequest())).toMatchObject({
      ok: false,
      error: { code: 'model_not_found' },
    });
  });

  it('reports other HTTP errors with numeric status and without reading the body', async () => {
    const bridge = loadBridge(async () => new Response(`server said ${CANARY}`, { status: 500 }));
    const result = await bridge.chat(chatRequest());
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'http_error',
        message: 'Ollama returned an HTTP error.',
        status: 500,
      },
    });
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });
});

describe('bridge: response bodies never reach errors', () => {
  it('reports a non-JSON body without echoing it', async () => {
    const bridge = loadBridge(async () => new Response(`not json ${CANARY}`, { status: 200 }));
    const result = await bridge.chat(chatRequest());
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid_response' } });
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  it('reports an envelope without message content without echoing it', async () => {
    const bridge = loadBridge(async () => jsonResponse({ error: CANARY }));
    const result = await bridge.chat(chatRequest());
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid_response' } });
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });
});

describe('bridge: response size limits', () => {
  it('accepts a body just under the limit', async () => {
    const padding = 'x'.repeat(MAX_RESPONSE_BYTES - 200);
    const bridge = loadBridge(async () =>
      jsonResponse({ message: { content: padding } })
    );
    const result = await bridge.chat(chatRequest());
    expect(result.ok).toBe(true);
  });

  it('rejects a declared Content-Length above the limit before reading the body', async () => {
    let served: Response | undefined;
    const bridge = loadBridge(async () => {
      served = new Response('x'.repeat(16), {
        status: 200,
        headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) },
      });
      return served;
    });
    const result = await bridge.chat(chatRequest());
    expect(result).toMatchObject({ ok: false, error: { code: 'response_too_large' } });
    expect(served?.bodyUsed).toBe(false);
  });

  it('stops streaming an oversized body without Content-Length, before buffering it all', async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    let pulls = 0;
    const bridge = loadBridge(async () => {
      const body = new ReadableStream({
        pull(controller) {
          pulls++;
          if (pulls > 100) {
            controller.close();
            return;
          }
          controller.enqueue(chunk);
        },
      });
      return new Response(body, { status: 200 });
    });
    const result = await bridge.chat(chatRequest());
    expect(result).toMatchObject({ ok: false, error: { code: 'response_too_large' } });
    expect(pulls).toBeLessThanOrEqual(Math.ceil(MAX_RESPONSE_BYTES / chunk.byteLength) + 2);
  });
});

describe('bridge: timeout and cancellation cover body consumption', () => {
  function stalledBody(init: { signal: AbortSignal }): Response {
    const body = new ReadableStream({
      start(controller) {
        init.signal.addEventListener('abort', () => {
          controller.error(new DOMException('aborted', 'AbortError'));
        });
      },
    });
    return new Response(body, { status: 200 });
  }

  it('times out when the body stalls after the headers arrive', async () => {
    vi.useFakeTimers();
    const bridge = loadBridge(async (_input, init) => stalledBody(init));
    const pending = bridge.chat(chatRequest());
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    const result = await pending;
    expect(result).toMatchObject({ ok: false, error: { code: 'timeout' } });
  });

  it('reports context_closed when the extension context closes during the body read', async () => {
    const bridge = loadBridge(async (_input, init) => stalledBody(init));
    const pending = bridge.chat(chatRequest());
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const handler of closeHandlers) {
      handler.close();
    }
    const result = await pending;
    expect(result).toMatchObject({ ok: false, error: { code: 'context_closed' } });
  });

  it('reports a fetch-level connection failure without echoing the exception text', async () => {
    const bridge = loadBridge(async () => {
      throw new TypeError(`network ${CANARY}`);
    });
    const result = await bridge.chat(chatRequest());
    expect(result).toMatchObject({ ok: false, error: { code: 'connection_error' } });
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });
});
