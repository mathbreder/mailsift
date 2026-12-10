import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseLlamaCppChatEnvelope,
  parseLlamaCppModelsEnvelope,
} from '../../src/infrastructure/llamacpp/llamacpp-envelope';
import { LlamaCppProvider } from '../../src/infrastructure/llamacpp/llamacpp-provider';
import { LlamaCppClient, createLlamaCppClient } from '../../src/infrastructure/llamacpp/llamacpp-client';
import {
  ExperimentLlamaCppTransport,
  type LlamaCppTextResult,
  type LlamaCppTransport,
} from '../../src/infrastructure/llamacpp/llamacpp-transport';
import { createOllamaClient } from '../../src/infrastructure/ollama/ollama-client-factory';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import { DEFAULT_SETTINGS } from '../../src/infrastructure/settings/settings';
import { selectLocalAiProvider } from '../../src/domain/local-ai/index';
import { loadBridge, textResponse } from '../support/bridge-harness';

const MODEL = 'synthetic-model';
const REQUEST = { schemaId: 'organizational-v1', prompt: 'classify example.com' } as const;

function chatBody(overrides: Record<string, unknown> = {}, message: Record<string, unknown> = {}) {
  return JSON.stringify({
    choices: [
      {
        finish_reason: 'stop',
        message: { role: 'assistant', content: '{"a":1}', ...message },
        ...overrides,
      },
    ],
  });
}

function modelsBody(ids: string[] = [MODEL]) {
  return JSON.stringify({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) });
}

interface FakeOptions {
  models?: LlamaCppTextResult;
  chat?: LlamaCppTextResult | ((signal: AbortSignal) => Promise<LlamaCppTextResult>);
  health?: { reachable: boolean; error?: { code: string } };
}

function fakeTransport(options: FakeOptions = {}) {
  const chat = vi.fn(async (_call: unknown, signal: AbortSignal) => {
    const spec = options.chat ?? { ok: true as const, text: chatBody() };
    return typeof spec === 'function' ? spec(signal) : spec;
  });
  const listModels = vi.fn(async () => options.models ?? { ok: true as const, text: modelsBody() });
  const health = vi.fn(async () => options.health ?? { reachable: true });
  const transport: LlamaCppTransport = { chat, listModels, health };
  return { transport, chat, listModels, health };
}

function provider(options: FakeOptions = {}, model = MODEL) {
  const fake = fakeTransport(options);
  return { ...fake, provider: new LlamaCppProvider({ transport: fake.transport, model, timeoutMs: 5000 }) };
}

const live = () => new AbortController().signal;

describe('llama.cpp chat envelope', () => {
  it('accepts a normal stop completion', () => {
    expect(parseLlamaCppChatEnvelope(chatBody())).toEqual({ status: 'ok', content: '{"a":1}' });
  });

  it('rejects tool_calls by finish reason and by message field', () => {
    expect(parseLlamaCppChatEnvelope(chatBody({ finish_reason: 'tool_calls' }))).toEqual({
      status: 'invalid',
      code: 'MALFORMED',
    });
    expect(
      parseLlamaCppChatEnvelope(chatBody({}, { tool_calls: [{ id: 'x', function: { name: 'f' } }] }))
    ).toEqual({ status: 'invalid', code: 'MALFORMED' });
  });

  it('rejects truncated content', () => {
    expect(parseLlamaCppChatEnvelope(chatBody({ finish_reason: 'length' }))).toEqual({
      status: 'invalid',
      code: 'TOO_LARGE',
    });
  });

  it('rejects empty and whitespace content', () => {
    for (const content of ['', '   \n']) {
      expect(parseLlamaCppChatEnvelope(chatBody({}, { content }))).toEqual({ status: 'invalid', code: 'EMPTY' });
    }
  });

  it('rejects other finish reasons and malformed shapes', () => {
    for (const reason of ['content_filter', null, undefined, 'STOP']) {
      expect(parseLlamaCppChatEnvelope(chatBody({ finish_reason: reason })).status).toBe('invalid');
    }
    for (const text of [
      '',
      'not json',
      'null',
      '[]',
      '{}',
      '{"choices":[]}',
      '{"choices":"x"}',
      '{"choices":[null]}',
      '{"choices":[{"finish_reason":"stop"}]}',
      chatBody({}, { content: 42 }),
      chatBody({}, { content: null }),
      chatBody({}, { role: 'user' }),
    ]) {
      expect(parseLlamaCppChatEnvelope(text)).toMatchObject({ status: 'invalid' });
    }
  });

  it('does not echo content in a failure', () => {
    const canary = 'SYNTHETIC-CANARY-LLAMA-77C1';
    const result = parseLlamaCppChatEnvelope(chatBody({ finish_reason: 'length' }, { content: canary }));
    expect(JSON.stringify(result)).not.toContain(canary);
  });

  it('parses the models envelope and rejects malformed ones', () => {
    expect(parseLlamaCppModelsEnvelope(modelsBody(['a', 'b']))).toEqual({
      status: 'ok',
      listing: { models: [{ id: 'a' }, { id: 'b' }] },
    });
    for (const text of ['', '{}', '{"data":"x"}', '{"data":[{}]}', '{"data":[{"id":""}]}', '{"data":[1]}']) {
      expect(parseLlamaCppModelsEnvelope(text)).toEqual({ status: 'invalid' });
    }
  });
});

describe('LlamaCppProvider outcomes', () => {
  it('ok: probes the model, then returns the content', async () => {
    const p = provider();
    expect(await p.provider.generateText(REQUEST, live())).toEqual({ status: 'ok', value: '{"a":1}' });
    expect(p.listModels).toHaveBeenCalledTimes(1);
    expect(p.chat).toHaveBeenCalledWith({ model: MODEL, prompt: REQUEST.prompt, timeoutMs: 5000 }, expect.anything());
    expect(p.provider.capabilities()).toMatchObject({ text: true, vision: false });
  });

  it('unsupported: a model not listed by /v1/models is never chatted with', async () => {
    const p = provider({ models: { ok: true, text: modelsBody(['other']) } });
    expect(await p.provider.generateText(REQUEST, live())).toEqual({ status: 'unsupported', reason: 'text' });
    expect(p.chat).not.toHaveBeenCalled();
    expect(p.provider.capabilities().text).toBe(false);
  });

  it('unsupported: an empty configured model is not replaced by another', async () => {
    const p = provider({}, '');
    expect(await p.provider.generateText(REQUEST, live())).toEqual({ status: 'unsupported', reason: 'text' });
    expect(p.chat).not.toHaveBeenCalled();
  });

  it('unavailable: connection, http and endpoint failures keep a cause', async () => {
    for (const [code, cause] of [
      ['connection_error', 'connection'],
      ['bridge_unavailable', 'connection'],
      ['http_error', 'http'],
      ['endpoint_rejected', 'endpoint'],
    ] as const) {
      const p = provider({ models: { ok: false, error: { code } } });
      expect(await p.provider.generateText(REQUEST, live())).toEqual({
        status: 'unavailable',
        runtime: 'llamacpp',
        cause,
      });
      expect(p.chat).not.toHaveBeenCalled();
    }
  });

  it('timeout: a bridge timeout is unavailable with cause timeout', async () => {
    const p = provider({ chat: { ok: false, error: { code: 'timeout' } } });
    expect(await p.provider.generateText(REQUEST, live())).toEqual({
      status: 'unavailable',
      runtime: 'llamacpp',
      cause: 'timeout',
    });
  });

  it('cancelled: an already aborted signal does no work', async () => {
    const p = provider();
    const controller = new AbortController();
    controller.abort();
    expect(await p.provider.generateText(REQUEST, controller.signal)).toEqual({ status: 'cancelled' });
    expect(p.listModels).not.toHaveBeenCalled();
    expect(p.chat).not.toHaveBeenCalled();
  });

  it('cancelled: aborting in flight and a closed bridge context both cancel', async () => {
    const controller = new AbortController();
    const p = provider({
      chat: async () => {
        controller.abort();
        return { ok: true, text: chatBody() };
      },
    });
    expect(await p.provider.generateText(REQUEST, controller.signal)).toEqual({ status: 'cancelled' });
    const closed = provider({ chat: { ok: false, error: { code: 'context_closed' } } });
    expect(await closed.provider.generateText(REQUEST, live())).toEqual({ status: 'cancelled' });
  });

  it('invalid: malformed, tool_calls, truncated and empty responses yield no content', async () => {
    const cases: Array<[string, unknown]> = [
      ['not json', { status: 'invalid', code: 'MALFORMED' }],
      [chatBody({ finish_reason: 'tool_calls' }), { status: 'invalid', code: 'MALFORMED' }],
      [chatBody({ finish_reason: 'length' }), { status: 'invalid', code: 'TOO_LARGE' }],
      [chatBody({}, { content: '' }), { status: 'invalid', code: 'EMPTY' }],
    ];
    for (const [text, expected] of cases) {
      const p = provider({ chat: { ok: true, text } });
      expect(await p.provider.generateText(REQUEST, live())).toEqual(expected);
    }
  });

  it('invalid: a malformed models listing is invalid and nothing is sent', async () => {
    const p = provider({ models: { ok: true, text: '{"data":[{"id":7}]}' } });
    expect(await p.provider.generateText(REQUEST, live())).toEqual({ status: 'invalid', code: 'MALFORMED' });
    expect(p.chat).not.toHaveBeenCalled();
  });

  it('invalid: an oversized bridge response is TOO_LARGE', async () => {
    const p = provider({ chat: { ok: false, error: { code: 'response_too_large' } } });
    expect(await p.provider.generateText(REQUEST, live())).toEqual({ status: 'invalid', code: 'TOO_LARGE' });
  });

  it('health check reports ok or unavailable', async () => {
    expect(await provider().provider.checkHealth(live())).toEqual({ status: 'ok', value: true });
    const down = provider({ health: { reachable: false, error: { code: 'connection_error' } } });
    expect(await down.provider.checkHealth(live())).toMatchObject({ status: 'unavailable', runtime: 'llamacpp' });
  });
});

describe('LlamaCppProvider vision is always unsupported', () => {
  it('returns unsupported vision even when the model is listed and text works', async () => {
    const p = provider();
    await p.provider.probe(live());
    expect(p.provider.capabilities().vision).toBe(false);
    expect(await p.provider.observeVision(REQUEST, live())).toEqual({ status: 'unsupported', reason: 'vision' });
    expect(p.chat).not.toHaveBeenCalled();
  });

  it('returns cancelled when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await provider().provider.observeVision(REQUEST, controller.signal)).toEqual({ status: 'cancelled' });
  });
});

describe('explicit runtime selection without failover', () => {
  it('selects llamacpp only when configured and never falls back to ollama', () => {
    const llama = provider().provider;
    expect(selectLocalAiProvider({ runtime: 'llamacpp' }, { llamacpp: llama })).toEqual({
      status: 'selected',
      provider: llama,
    });
    expect(selectLocalAiProvider({ runtime: 'llamacpp' }, {})).toEqual({ status: 'unavailable', runtime: 'llamacpp' });
    expect(selectLocalAiProvider({ runtime: 'ollama' }, { llamacpp: llama })).toEqual({
      status: 'unavailable',
      runtime: 'ollama',
    });
  });

  it('factory defaults to Ollama and picks llama.cpp only on explicit runtime', () => {
    expect(createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'local' })).toBeInstanceOf(ExperimentOllamaClient);
    expect(createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'local', runtime: undefined })).toBeInstanceOf(ExperimentOllamaClient);
    expect(createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'local', runtime: 'llamacpp' })).toBeInstanceOf(LlamaCppClient);
  });

  it('a failed llama.cpp call never reaches the Ollama bridge function', async () => {
    const chat = vi.fn();
    vi.stubGlobal('browser', { ollamaBridge: { chat } });
    const client = createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'local', runtime: 'llamacpp', model: MODEL });
    const result = await client.chat({ model: MODEL, prompt: 'p' });
    expect(result.success).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('an unknown runtime value yields a failing client, not a fallback', async () => {
    const chat = vi.fn();
    vi.stubGlobal('browser', { ollamaBridge: { chat } });
    const client = createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'local', runtime: 'vllm' as never });
    const result = await client.chat({ model: MODEL, prompt: 'p' });
    expect(result.success).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('LlamaCppClient maps outcomes to fixed transport errors', () => {
  async function codeFor(options: FakeOptions, model = MODEL) {
    const p = provider(options, model);
    const result = await new LlamaCppClient(p.provider).chat({ model, prompt: 'p' });
    return result.success ? 'ok' : (result.error as { code: string }).code;
  }

  it('maps every outcome', async () => {
    expect(await codeFor({})).toBe('ok');
    expect(await codeFor({ models: { ok: true, text: modelsBody(['x']) } })).toBe('MODEL_NOT_FOUND');
    expect(await codeFor({ models: { ok: false, error: { code: 'connection_error' } } })).toBe('CONNECTION');
    expect(await codeFor({ chat: { ok: false, error: { code: 'timeout' } } })).toBe('TIMEOUT');
    expect(await codeFor({ chat: { ok: false, error: { code: 'context_closed' } } })).toBe('CANCELLED');
    expect(await codeFor({ chat: { ok: false, error: { code: 'endpoint_rejected' } } })).toBe('TRANSPORT_INVALID');
    expect(await codeFor({ chat: { ok: true, text: chatBody({ finish_reason: 'length' }) } })).toBe(
      'RESPONSE_TOO_LARGE'
    );
    expect(await codeFor({ chat: { ok: true, text: chatBody({ finish_reason: 'tool_calls' }) } })).toBe(
      'TRANSPORT_INVALID'
    );
  });

  it('never leaks a canary from a response into the error', async () => {
    const canary = 'SYNTHETIC-CANARY-LLAMA-42B9';
    const p = provider({ chat: { ok: true, text: chatBody({ finish_reason: 'tool_calls' }, { content: canary }) } });
    const result = await new LlamaCppClient(p.provider).chat({ model: MODEL, prompt: 'p' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.message).not.toContain(canary);
  });

  it('propagates a security-policy abort to the active runtime request', async () => {
    let providerSignal: AbortSignal | undefined;
    let release!: (value: { status: 'cancelled' }) => void;
    const fakeProvider = {
      generateText: vi.fn((_request: unknown, signal: AbortSignal) => {
        providerSignal = signal;
        return new Promise<{ status: 'cancelled' }>((resolve) => { release = resolve; });
      }),
    } as unknown as LlamaCppProvider;
    const controller = new AbortController();
    const pending = new LlamaCppClient(fakeProvider).chat({ model: MODEL, prompt: 'synthetic', signal: controller.signal });

    controller.abort();

    expect(providerSignal?.aborted).toBe(true);
    release({ status: 'cancelled' });
    const result = await pending;
    expect(result.success).toBe(false);
    if (!result.success) expect((result.error as { code: string }).code).toBe('CANCELLED');
  });
});

describe('llama.cpp through the real bridge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function wire(fetchImpl: Parameters<typeof loadBridge>[0]) {
    const harness = loadBridge(fetchImpl);
    vi.stubGlobal('browser', { ollamaBridge: harness.api });
    return harness;
  }

  const routed = async (url: string) =>
    textResponse(url.endsWith('/v1/models') ? modelsBody() : url.endsWith('/health') ? '{"status":"ok"}' : chatBody());

  it('classifies end to end on fixed llama.cpp routes at the default port', async () => {
    const harness = wire(routed);
    const client = createLlamaCppClient({ baseUrl: undefined, model: MODEL, timeoutSeconds: 30 });
    const result = await client.chat({ model: MODEL, prompt: 'p' });
    expect(result).toEqual({ success: true, value: '{"a":1}' });
    expect(harness.calls.map((c) => c.url)).toEqual([
      'http://127.0.0.1:8080/v1/models',
      'http://127.0.0.1:8080/v1/chat/completions',
    ]);
    const body = JSON.parse(harness.calls[1].init.body);
    expect(body).toMatchObject({ model: MODEL, stream: false, cache_prompt: false });
    expect(body.messages).toEqual([{ role: 'user', content: 'p' }]);
  });

  it('uses a configured loopback baseUrl and refuses an external one before any network call', async () => {
    const ok = wire(routed);
    await createLlamaCppClient({ baseUrl: 'http://localhost:9090', model: MODEL, timeoutSeconds: 30 }).chat({
      model: MODEL,
      prompt: 'p',
    });
    expect(ok.calls[0].url).toBe('http://localhost:9090/v1/models');

    for (const baseUrl of ['http://example.com:8080', 'https://127.0.0.1:8080', 'http://u:p@127.0.0.1:8080']) {
      const refused = wire(routed);
      const result = await createLlamaCppClient({ baseUrl, model: MODEL, timeoutSeconds: 30 }).chat({
        model: MODEL,
        prompt: 'p',
      });
      expect(result.success).toBe(false);
      expect(refused.calls).toHaveLength(0);
    }
  });

  it('propagates an abort signal to the bridge fetch', async () => {
    let seen: AbortSignal | undefined;
    const harness = wire(
      (url, init) =>
        new Promise((resolveFetch, reject) => {
          if (url.endsWith('/v1/models')) {
            resolveFetch(textResponse(modelsBody()));
            return;
          }
          seen = init.signal as AbortSignal;
          seen.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' })));
        })
    );
    const llama = new LlamaCppProvider({
      transport: new ExperimentLlamaCppTransport(),
      model: MODEL,
      timeoutMs: 5000,
    });
    const controller = new AbortController();
    const pending = llama.generateText(REQUEST, controller.signal);
    await new Promise((r) => setTimeout(r, 10));
    controller.abort();
    expect(await pending).toEqual({ status: 'cancelled' });
    expect(seen?.aborted).toBe(true);
    expect(harness.calls).toHaveLength(2);
  });

  it('passes the timeout to the bridge and reports it as unavailable timeout', async () => {
    wire(
      (url, init) =>
        new Promise((resolveFetch, reject) => {
          if (url.endsWith('/v1/models')) {
            resolveFetch(textResponse(modelsBody()));
            return;
          }
          (init.signal as AbortSignal).addEventListener('abort', () =>
            reject(Object.assign(new Error('a'), { name: 'AbortError' }))
          );
        })
    );
    const llama = new LlamaCppProvider({
      transport: new ExperimentLlamaCppTransport(),
      model: MODEL,
      timeoutMs: 1000,
    });
    expect(await llama.generateText(REQUEST, live())).toEqual({
      status: 'unavailable',
      runtime: 'llamacpp',
      cause: 'timeout',
    });
  });

  it('is unavailable, not a throw, when the bridge lacks llama.cpp functions', async () => {
    vi.stubGlobal('browser', { ollamaBridge: {} });
    const llama = new LlamaCppProvider({ transport: new ExperimentLlamaCppTransport(), model: MODEL, timeoutMs: 1000 });
    expect(await llama.generateText(REQUEST, live())).toMatchObject({ status: 'unavailable', cause: 'connection' });
  });
});

describe('llama.cpp bridge operations', () => {
  const okFetch = async (url: string) =>
    textResponse(url.endsWith('/v1/models') ? modelsBody() : url.endsWith('/health') ? '{}' : chatBody());

  it('llamacppChat posts only to the fixed route and returns bounded text', async () => {
    const h = loadBridge(okFetch);
    const result = await h.api.llamacppChat({ model: MODEL, prompt: 'p', timeoutMs: 2000, requestId: 'req-12345678' });
    expect(result).toEqual({ ok: true, text: chatBody() });
    expect(h.calls[0].url).toBe('http://127.0.0.1:8080/v1/chat/completions');
    expect(h.calls[0].init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
  });

  it('health and models use their fixed GET routes', async () => {
    const h = loadBridge(okFetch);
    expect(await h.api.llamacppHealthCheck()).toEqual({ reachable: true });
    expect((await h.api.llamacppListModels()).ok).toBe(true);
    expect(h.calls.map((c) => [c.init.method, c.url])).toEqual([
      ['GET', 'http://127.0.0.1:8080/health'],
      ['GET', 'http://127.0.0.1:8080/v1/models'],
    ]);
  });

  it('refuses external endpoints, unknown fields, media keys and bad lifecycle fields without network', async () => {
    const h = loadBridge(okFetch);
    expect((await h.api.llamacppChat({ model: 'm', prompt: 'p', baseUrl: 'http://example.com:8080' })).error.code).toBe(
      'endpoint_rejected'
    );
    expect((await h.api.llamacppListModels({ baseUrl: 'http://example.com' })).error.code).toBe('endpoint_rejected');
    expect((await h.api.llamacppHealthCheck({ baseUrl: 'http://example.com' })).reachable).toBe(false);
    expect((await h.api.llamacppChat({ model: 'm', prompt: 'p', stream: true })).error.code).toBe('invalid_request');
    expect((await h.api.llamacppChat({ model: 'm', prompt: 'p', imageUrl: 'http://example.com/a.png' })).error.code).toBe(
      'media_rejected'
    );
    expect((await h.api.llamacppListModels({ url: 'http://example.com' })).error.code).toBe('media_rejected');
    expect((await h.api.llamacppChat({ model: 'm', prompt: 'p', timeoutMs: 10 })).error.code).toBe('invalid_request');
    expect((await h.api.llamacppChat({ model: 'm', prompt: 'p', timeoutMs: 999999999 })).error.code).toBe(
      'invalid_request'
    );
    expect((await h.api.llamacppChat({ model: 'm', prompt: 'p', requestId: '../x' })).error.code).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
  });

  it('ollama chat does not accept the llama.cpp lifecycle fields', async () => {
    const h = loadBridge(okFetch);
    expect((await h.api.chat({ model: 'm', prompt: 'p', timeoutMs: 2000 })).error.code).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
  });

  it('cancelRequest aborts the matching in-flight request only', async () => {
    let aborted = 0;
    const h = loadBridge(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          (init.signal as AbortSignal).addEventListener('abort', () => {
            aborted += 1;
            reject(Object.assign(new Error('a'), { name: 'AbortError' }));
          });
        })
    );
    const first = h.api.llamacppChat({ model: 'm', prompt: 'p', requestId: 'req-aaaaaaaa' });
    const second = h.api.llamacppChat({ model: 'm', prompt: 'p', requestId: 'req-bbbbbbbb' });
    await new Promise((r) => setTimeout(r, 5));
    expect(await h.api.cancelRequest('req-aaaaaaaa')).toEqual({ ok: true });
    expect((await first).error.code).toBe('context_closed');
    expect(aborted).toBe(1);
    expect((await h.api.cancelRequest('bad id')).ok).toBe(false);
    h.closeContext();
    expect((await second).error.code).toBe('context_closed');
  });

  it('rejects a duplicate in-flight requestId', async () => {
    const h = loadBridge(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          (init.signal as AbortSignal).addEventListener('abort', () =>
            reject(Object.assign(new Error('a'), { name: 'AbortError' }))
          );
        })
    );
    const first = h.api.llamacppListModels({ requestId: 'req-dup00001' });
    await new Promise((r) => setTimeout(r, 5));
    expect((await h.api.llamacppListModels({ requestId: 'req-dup00001' })).error.code).toBe('invalid_request');
    h.closeContext();
    await first;
  });

  it('never leaks an HTTP error body', async () => {
    const canary = 'SYNTHETIC-CANARY-LLAMA-BRIDGE-5D';
    const h = loadBridge(async () => textResponse(canary, { status: 503 }));
    const result = await h.api.llamacppChat({ model: 'm', prompt: 'p' });
    expect(JSON.stringify(result)).not.toContain(canary);
    expect(result.error).toMatchObject({ code: 'http_error', status: 503 });
  });
});

describe('llama.cpp modules stay off direct network and console', () => {
  const dir = resolve(__dirname, '../../src/infrastructure/llamacpp');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));

  it('has the expected modules', () => {
    expect(files.sort()).toEqual([
      'llamacpp-client.ts',
      'llamacpp-envelope.ts',
      'llamacpp-provider.ts',
      'llamacpp-transport.ts',
    ]);
  });

  it.each(files)('%s uses no fetch, XMLHttpRequest, WebSocket or console', (file) => {
    const source = readFileSync(join(dir, file), 'utf-8')
      .split(/\r?\n/)
      .filter((line) => {
        const t = line.trimStart();
        return !(t.startsWith('//') || t.startsWith('/*') || /^\*(\s|$)/.test(t));
      })
      .join('\n');
    expect(source).not.toMatch(/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bconsole\s*\./);
  });
});
