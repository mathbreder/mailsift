import { describe, expect, it } from 'vitest';
import { createOllamaAdapter } from '../../../tools/benchmarks/local-models/adapters/ollama-adapter';
import { createLlamaCppAdapter } from '../../../tools/benchmarks/local-models/adapters/llamacpp-adapter';
import { NonLoopbackEndpointError } from '../../../tools/benchmarks/local-models/network';
import { MAX_OUTPUT_TOKENS } from '../../../tools/benchmarks/local-models/adapters/runtime-adapter';

type Call = { url: string; init?: RequestInit };

function stubFetch(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return handler({ url: String(url), init });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const req = { model: 'm', prompt: 'p', contextTokens: 4096, seed: 1, timeoutMs: 1000 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('ollama adapter', () => {
  it('rejects non-loopback endpoints at construction', () => {
    const { fn } = stubFetch(() => json({}));
    expect(() => createOllamaAdapter({ baseUrl: 'http://10.1.1.1:11434', fetchFn: fn })).toThrow(NonLoopbackEndpointError);
  });

  it('probes version', async () => {
    const { fn, calls } = stubFetch(() => json({ version: '0.9.9' }));
    const a = createOllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: fn });
    expect(await a.probe(new AbortController().signal)).toEqual({ reachable: true, version: '0.9.9' });
    expect(calls[0].url).toBe('http://127.0.0.1:11434/api/version');
  });

  it('reports unreachable runtime', async () => {
    const { fn } = stubFetch(() => { throw new TypeError('fetch failed'); });
    const a = createOllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: fn });
    const r = await a.probe(new AbortController().signal);
    expect(r.reachable).toBe(false);
    expect(r.version).toBeNull();
  });

  it('generates with fixed options and temperature 0', async () => {
    const { fn, calls } = stubFetch(() => json({ response: '{"a":1}' }));
    let t = 0;
    const a = createOllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: fn, now: () => (t += 10) });
    const out = await a.generate(req, new AbortController().signal);
    expect(out).toMatchObject({ ok: true, text: '{"a":1}', latencyMs: 10 });
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toMatchObject({ model: 'm', stream: false, format: 'json', options: { num_ctx: 4096, num_predict: MAX_OUTPUT_TOKENS, seed: 1, temperature: 0 } });
  });

  it('treats empty and length-truncated Ollama replies as failures, not successes', async () => {
    const sig = new AbortController().signal;
    const empty = stubFetch(() => json({ response: '  ', done_reason: 'stop' }));
    const cut = stubFetch(() => json({ response: '', done_reason: 'length' }));
    expect(await createOllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: empty.fn }).generate(req, sig)).toMatchObject({ ok: false, code: 'empty_output' });
    expect(await createOllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: cut.fn }).generate(req, sig)).toMatchObject({ ok: false, code: 'truncated_output' });
  });

  it('treats empty and length-truncated llama.cpp replies as failures, not successes', async () => {
    const sig = new AbortController().signal;
    const empty = stubFetch(() => json({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }));
    const cut = stubFetch(() => json({ choices: [{ message: { content: '{"category":' }, finish_reason: 'length' }] }));
    expect(await createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: empty.fn }).generate(req, sig)).toMatchObject({ ok: false, code: 'empty_output' });
    expect(await createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: cut.fn }).generate(req, sig)).toMatchObject({ ok: false, code: 'truncated_output' });
  });

  it('maps host and gpu OOM messages to codes without keeping text', async () => {
    const host = stubFetch(() => json({ error: 'model requires more system memory (9.0 GiB) than is available' }, 500));
    const gpu = stubFetch(() => json({ error: 'CUDA error: out of memory' }, 500));
    const other = stubFetch(() => json({ error: 'boom' }, 500));
    const sig = new AbortController().signal;
    const o1 = await createOllamaAdapter({ baseUrl: 'http://127.0.0.1:1', fetchFn: host.fn }).generate(req, sig);
    const o2 = await createOllamaAdapter({ baseUrl: 'http://127.0.0.1:1', fetchFn: gpu.fn }).generate(req, sig);
    const o3 = await createOllamaAdapter({ baseUrl: 'http://127.0.0.1:1', fetchFn: other.fn }).generate(req, sig);
    expect(o1).toMatchObject({ ok: false, code: 'runtime_oom' });
    expect(o2).toMatchObject({ ok: false, code: 'gpu_oom' });
    expect(o3).toMatchObject({ ok: false, code: 'http_error', httpStatus: 500 });
    expect(JSON.stringify([o1, o2, o3])).not.toContain('boom');
  });

  it('maps abort to cancelled and invalid payload to invalid_response', async () => {
    const ac = new AbortController();
    const slow = stubFetch((c) => new Promise((_r, rej) => c.init?.signal?.addEventListener('abort', () => rej(new DOMException('x', 'AbortError')))));
    const a = createOllamaAdapter({ baseUrl: 'http://127.0.0.1:1', fetchFn: slow.fn });
    const p = a.generate(req, ac.signal);
    ac.abort();
    expect(await p).toMatchObject({ ok: false, code: 'cancelled' });
    const bad = stubFetch(() => json({ nope: true }));
    expect(await createOllamaAdapter({ baseUrl: 'http://127.0.0.1:1', fetchFn: bad.fn }).generate(req, new AbortController().signal)).toMatchObject({ ok: false, code: 'invalid_response' });
  });

  it('unload sends keep_alive 0 only to /api/generate', async () => {
    const { fn, calls } = stubFetch(() => json({}));
    const a = createOllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: fn });
    expect(await a.unload?.('m', new AbortController().signal)).toBe(true);
    expect(calls[0].url).toBe('http://127.0.0.1:11434/api/generate');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ model: 'm', keep_alive: 0 });
  });
});

describe('llama.cpp adapter', () => {
  it('rejects non-loopback endpoints', () => {
    const { fn } = stubFetch(() => json({}));
    expect(() => createLlamaCppAdapter({ baseUrl: 'http://example.com:8080', fetchFn: fn })).toThrow(NonLoopbackEndpointError);
  });

  it('probes health and build info, tolerating missing version', async () => {
    const ok = stubFetch((c) => (c.url.endsWith('/health') ? json({ status: 'ok' }) : json({ build_info: 'b1234-abc' })));
    expect(await createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: ok.fn }).probe(new AbortController().signal)).toEqual({ reachable: true, version: 'b1234-abc' });
    const noVer = stubFetch((c) => (c.url.endsWith('/health') ? json({ status: 'ok' }) : json({}, 404)));
    expect((await createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: noVer.fn }).probe(new AbortController().signal)).version).toBeNull();
    const loading = stubFetch(() => json({ error: 'loading' }, 503));
    expect((await createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: loading.fn }).probe(new AbortController().signal)).reachable).toBe(false);
  });

  it('generates through chat completions with json mode', async () => {
    const { fn, calls } = stubFetch(() => json({ choices: [{ message: { content: '{"x":1}' } }] }));
    const a = createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: fn });
    expect(await a.generate(req, new AbortController().signal)).toMatchObject({ ok: true, text: '{"x":1}' });
    expect(calls[0].url).toBe('http://127.0.0.1:8080/v1/chat/completions');
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toMatchObject({ temperature: 0, seed: 1, stream: false, max_tokens: MAX_OUTPUT_TOKENS, response_format: { type: 'json_object' } });
  });

  it('maps OOM and errors, has no unload', async () => {
    const oom = stubFetch(() => json({ error: { message: 'cudaMalloc failed: out of memory' } }, 500));
    const a = createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: oom.fn });
    expect(await a.generate(req, new AbortController().signal)).toMatchObject({ ok: false, code: 'gpu_oom' });
    expect(a.unload).toBeUndefined();
    const down = stubFetch(() => { throw new TypeError('fetch failed'); });
    expect(await createLlamaCppAdapter({ baseUrl: 'http://127.0.0.1:8080', fetchFn: down.fn }).generate(req, new AbortController().signal)).toMatchObject({ ok: false, code: 'connection_refused' });
  });
});
