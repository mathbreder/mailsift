import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

type FetchCall = { url: string; init: Record<string, unknown> };
type FetchImpl = (url: string, init: Record<string, unknown>) => Promise<unknown>;

interface Bridge {
  chat(request: unknown): Promise<any>;
  healthCheck(): Promise<any>;
  listModels(): Promise<any>;
}

interface Harness {
  sandbox: Record<string, any>;
  calls: FetchCall[];
  api: Bridge;
  closeContext(): void;
}

const SOURCE = readFileSync(resolve(__dirname, '../../experiment/implementation.js'), 'utf-8');

function textResponse(body: string, init: { status?: number; contentLength?: string } = {}) {
  const status = init.status ?? 200;
  const bytes = new TextEncoder().encode(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-length' ? init.contentLength ?? null : null) },
    body: {
      getReader() {
        let sent = false;
        return {
          async read() {
            if (sent) {
              return { done: true, value: undefined };
            }
            sent = true;
            return { done: false, value: bytes };
          },
          async cancel() {},
        };
      },
    },
  };
}

function chatBody(content = 'ok') {
  return JSON.stringify({ message: { content } });
}

function load(fetchImpl: FetchImpl): Harness {
  const calls: FetchCall[] = [];
  const closers: Array<{ close(): void }> = [];
  const sandbox: Record<string, any> = {
    Components: { utils: { importGlobalProperties() {} } },
    ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
    ExtensionCommon: { ExtensionAPI: class {} },
    fetch: (url: string, init: Record<string, unknown>) => {
      calls.push({ url, init });
      return fetchImpl(url, init);
    },
    AbortController,
    TextDecoder,
    JSON,
    Object,
    Number,
    Error,
    Set,
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  const instance = new sandbox.ollamaBridge();
  const api = instance.getAPI({ callOnClose: (closer: { close(): void }) => closers.push(closer) }).ollamaBridge;
  return { sandbox, calls, api, closeContext: () => closers.forEach((c) => c.close()) };
}

function okFetch() {
  return async () => textResponse(chatBody());
}

describe('local runtime bridge: allowed routes', () => {
  it('sends ollama chat to the fixed route on the default loopback endpoint', async () => {
    const h = load(okFetch());
    const result = await h.api.chat({ model: 'synthetic-model', prompt: 'hello example.com' });
    expect(result).toEqual({ ok: true, content: 'ok' });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].url).toBe('http://127.0.0.1:11434/api/chat');
    expect(h.calls[0].init.method).toBe('POST');
  });

  it('uses redirect error, omitted credentials and no cache on every request', async () => {
    const h = load(async () => textResponse(JSON.stringify({ models: [] })));
    await h.api.chat({ model: 'm', prompt: 'p' }).catch(() => undefined);
    await h.api.healthCheck();
    await h.api.listModels();
    expect(h.calls).toHaveLength(3);
    for (const call of h.calls) {
      expect(call.init.redirect).toBe('error');
      expect(call.init.credentials).toBe('omit');
      expect(call.init.cache).toBe('no-store');
    }
  });

  it('accepts an explicit literal loopback baseUrl with numeric port', async () => {
    for (const baseUrl of ['http://127.0.0.1:12000', 'http://localhost:12000', 'http://localhost:12000/']) {
      const h = load(okFetch());
      const result = await h.api.chat({ model: 'm', prompt: 'p', baseUrl });
      expect(result.ok).toBe(true);
      expect(h.calls[0].url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):12000\/api\/chat$/);
    }
  });

  it('health and models probes use fixed GET routes without a body', async () => {
    const h = load(async () => textResponse(JSON.stringify({ models: [{ name: 'a' }] })));
    expect(await h.api.healthCheck()).toEqual({ reachable: true });
    expect(await h.api.listModels()).toEqual({ ok: true, models: [{ name: 'a' }] });
    for (const call of h.calls) {
      expect(call.url).toBe('http://127.0.0.1:11434/api/tags');
      expect(call.init.method).toBe('GET');
      expect(call.init.body).toBeUndefined();
    }
  });

  it('keeps distinct route allowlists and default ports per runtime', async () => {
    const h = load(async () => textResponse('{}'));
    const run = (runtime: string, routeId: string) =>
      h.sandbox.executeRoute({ runtime, routeId, body: { a: 1 }, timeoutMs: 1000 });
    await run('llamacpp', 'chat');
    await run('llamacpp', 'health');
    await run('llamacpp', 'models');
    await run('ollama', 'chat');
    expect(h.calls.map((c) => c.url)).toEqual([
      'http://127.0.0.1:8080/v1/chat/completions',
      'http://127.0.0.1:8080/health',
      'http://127.0.0.1:8080/v1/models',
      'http://127.0.0.1:11434/api/chat',
    ]);
  });
});

describe('local runtime bridge: rejected endpoints', () => {
  const rejected = [
    'http://example.com:11434',
    'http://example.net',
    'https://example.org:11434',
    'http://127.0.0.1.example.com:11434',
    'http://localhost@example.com:11434',
    'http://user:pass@localhost:11434',
    'http://user@127.0.0.1:11434',
    'http://127.0.0.2:11434',
    'http://[::1]:11434',
    'http://0.0.0.0:11434',
    'http://2130706433:11434',
    'http://LOCALHOST:11434',
    'http://localhost.:11434',
    'http://127.0.0.1:11434/api/chat',
    'http://127.0.0.1:11434/?x=1',
    'http://127.0.0.1:11434/#frag',
    'http://127.0.0.1:abc',
    'http://127.0.0.1:0',
    'http://127.0.0.1:80',
    'http://127.0.0.1:65536',
    'http://127.0.0.1:-1',
    'http://127.0.0.1:11434 ',
    'http://127.0.0.1:11434\n.example.com',
    'http://127.0.0.1:11434\\@example.com',
    'http://127.0.0.1:',
    'file:///C:/secret',
    '//127.0.0.1:11434',
    '',
  ];

  it.each(rejected)('refuses %j without any network call', async (baseUrl) => {
    const h = load(okFetch());
    const result = await h.api.chat({ model: 'm', prompt: 'p', baseUrl });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('endpoint_rejected');
    expect(h.calls).toHaveLength(0);
  });

  it('refuses non-string baseUrl values', async () => {
    for (const baseUrl of [42, {}, ['http://127.0.0.1:11434'], true]) {
      const h = load(okFetch());
      const result = await h.api.chat({ model: 'm', prompt: 'p', baseUrl });
      expect(result.ok).toBe(false);
      expect(h.calls).toHaveLength(0);
    }
  });
});

describe('local runtime bridge: route allowlist and no generic fetch', () => {
  it('refuses routes and runtimes outside the table', async () => {
    const h = load(okFetch());
    for (const [runtime, routeId] of [
      ['ollama', '/api/delete'],
      ['ollama', 'pull'],
      ['ollama', '__proto__'],
      ['ollama', 'constructor'],
      ['openai', 'chat'],
      ['__proto__', 'chat'],
      ['llamacpp', 'http://example.com/'],
    ]) {
      const result = await h.sandbox.executeRoute({ runtime, routeId, body: {}, timeoutMs: 1000 });
      expect(result.ok).toBe(false);
      expect(['route_rejected', 'invalid_request']).toContain(result.error.code);
    }
    expect(h.calls).toHaveLength(0);
  });

  it('exposes only fixed-route operations, none taking a URL or path', async () => {
    const h = load(okFetch());
    expect(Object.keys(h.api).sort()).toEqual([
      'cancelRequest',
      'chat',
      'healthCheck',
      'listModels',
      'llamacppChat',
      'llamacppHealthCheck',
      'llamacppListModels',
    ]);
    expect(h.api.healthCheck.length).toBe(0);
    expect(h.api.listModels.length).toBe(0);
    await h.api.healthCheck.call(null, 'http://example.com/x', { method: 'DELETE' });
    await h.api.listModels.call(null, 'http://example.com/x');
    for (const call of h.calls) {
      expect(call.url).toBe('http://127.0.0.1:11434/api/tags');
    }
  });

  it('never forwards caller-supplied path, headers or method', async () => {
    const h = load(okFetch());
    const result = await h.api.chat({ model: 'm', prompt: 'p', path: '/api/delete', headers: { a: 'b' }, method: 'DELETE' });
    expect(result.ok).toBe(false);
    expect(h.calls).toHaveLength(0);
  });

  it('keeps every route path fixed and relative to the origin', () => {
    const h = load(okFetch());
    const paths = vm.runInContext(
      'Object.values(RUNTIMES).flatMap((r) => Object.values(r.routes).map((x) => x.path))',
      h.sandbox
    ) as string[];
    expect(paths.sort()).toEqual(
      ['/api/chat', '/api/tags', '/api/tags', '/health', '/v1/chat/completions', '/v1/models'].sort()
    );
  });
});

describe('local runtime bridge: media and malformed requests', () => {
  it.each(['images', 'image', 'imageUrl', 'mediaUrl', 'filePath', 'path', 'url', 'attachments', 'audio'])(
    'rejects media-like field %s',
    async (key) => {
      const h = load(okFetch());
      const result = await h.api.chat({ model: 'm', prompt: 'p', [key]: ['http://example.com/a.png', 'file:///C:/a.png'] });
      expect(result.ok).toBe(false);
      expect(result.error.code).toBe('media_rejected');
      expect(h.calls).toHaveLength(0);
    }
  );

  it('rejects unknown non-media fields and malformed shapes', async () => {
    const h = load(okFetch());
    expect((await h.api.chat({ model: 'm', prompt: 'p', stream: true })).error.code).toBe('invalid_request');
    for (const request of [null, undefined, 'x', 7, [], {}, { model: 'm' }, { prompt: 'p' }, { model: 1, prompt: 'p' }, { model: '', prompt: 'p' }]) {
      const result = await h.api.chat(request);
      expect(result.ok).toBe(false);
      expect(result.error.code).toBe('invalid_request');
    }
    const longModel = 'm'.repeat(201);
    expect((await h.api.chat({ model: longModel, prompt: 'p' })).error.code).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
  });

  it('cancels a tracked Ollama chat request by requestId', async () => {
    let seenSignal: AbortSignal | undefined;
    const h = load((_url, init) => new Promise((_resolve, reject) => {
      seenSignal = init.signal as AbortSignal;
      seenSignal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const pending = h.api.chat({ model: 'm', prompt: 'p', requestId: 'cancel-req-01' });
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(await h.api.cancelRequest('cancel-req-01')).toEqual({ ok: true });
    const result = await pending;
    expect(seenSignal?.aborted).toBe(true);
    expect(result.error.code).toBe('context_closed');
    expect(h.calls).toHaveLength(1);
  });

  it('rejects invalid chat cancellation request ids before starting network work', async () => {
    const h = load(okFetch());
    const result = await h.api.chat({ model: 'm', prompt: 'p', requestId: 'bad' });
    expect(result.error.code).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
  });
});

describe('local runtime bridge: limits', () => {
  it('rejects a request above the byte limit before the network', async () => {
    const h = load(okFetch());
    const limit = vm.runInContext('MAX_REQUEST_BYTES', h.sandbox) as number;
    const result = await h.api.chat({ model: 'm', prompt: 'a'.repeat(limit + 1) });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('request_too_large');
    expect(h.calls).toHaveLength(0);
  });

  it('counts bytes, not characters, for the request limit', async () => {
    const h = load(okFetch());
    const limit = vm.runInContext('MAX_REQUEST_BYTES', h.sandbox) as number;
    const result = await h.api.chat({ model: 'm', prompt: '\u00e9'.repeat(Math.ceil(limit / 2)) });
    expect(result.error.code).toBe('request_too_large');
  });

  it('rejects a response above the limit by content-length and by streamed size', async () => {
    const limit = 262144;
    const declared = load(async () => textResponse('{}', { contentLength: String(limit + 1) }));
    expect((await declared.api.chat({ model: 'm', prompt: 'p' })).error.code).toBe('response_too_large');
    const streamed = load(async () => textResponse('x'.repeat(limit + 1)));
    expect((await streamed.api.chat({ model: 'm', prompt: 'p' })).error.code).toBe('response_too_large');
  });

  it('maps a redirect refusal (fetch rejects) to a connection error without following', async () => {
    const h = load(async () => {
      throw new TypeError('redirect mode is set to error');
    });
    const result = await h.api.chat({ model: 'm', prompt: 'p' });
    expect(result.error.code).toBe('connection_error');
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].init.redirect).toBe('error');
  });

  it('never leaks the HTTP body in an error result', async () => {
    const canary = 'SYNTHETIC-CANARY-BRIDGE-91A2';
    const h = load(async () => textResponse(canary, { status: 500 }));
    const result = await h.api.chat({ model: 'm', prompt: 'p' });
    expect(JSON.stringify(result)).not.toContain(canary);
    expect(result.error).toMatchObject({ code: 'http_error', status: 500 });
  });

  it('times out while the body read is stalled', async () => {
    const stalled = async (_url: string, init: Record<string, any>) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: {
        getReader: () => ({
          read: () =>
            new Promise((_resolve, reject) => {
              init.signal.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' })));
            }),
          cancel: async () => {},
        }),
      },
    });
    const h = load(stalled);
    const result = await h.sandbox.executeRoute({ runtime: 'ollama', routeId: 'models', timeoutMs: 20 });
    expect(result.error.code).toBe('timeout');
  });
});

describe('local runtime bridge: context lifecycle', () => {
  it('aborts in-flight requests when the context is destroyed', async () => {
    let seenSignal: AbortSignal | undefined;
    const h = load(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          seenSignal = init.signal as AbortSignal;
          seenSignal.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' })));
        })
    );
    const pending = h.api.chat({ model: 'm', prompt: 'p' });
    await new Promise((r) => setTimeout(r, 5));
    h.closeContext();
    const result = await pending;
    expect(seenSignal?.aborted).toBe(true);
    expect(result.error.code).toBe('context_closed');
  });

  it('does not start a request when the context signal is already aborted', async () => {
    const h = load(okFetch());
    const controller = new AbortController();
    controller.abort();
    const result = await h.sandbox.executeRoute({
      runtime: 'ollama',
      routeId: 'health',
      timeoutMs: 1000,
      contextSignal: controller.signal,
    });
    expect(result.error.code).toBe('context_closed');
    expect(h.calls).toHaveLength(0);
  });
});
