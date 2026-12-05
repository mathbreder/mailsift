import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GenericOpenAIClient } from '../../src/infrastructure/ollama/generic-openai-client';
import { MAX_HTTP_BODY_BYTES } from '../../src/infrastructure/ollama/bounded-response';
import {
  AiTransportError,
  OllamaModelNotFoundError,
} from '../../src/shared/errors';

/**
 * OpenAI-compatible transport (OpenRouter, DeepSeek). Synthetic endpoint and
 * key only (RFC 2606 host). `fetch` is replaced, so no request leaves the test.
 */

const CANARY = 'SYNTHETIC-CANARY-GEN-8D03';
const ENDPOINT = 'https://api.example.test/v1';
const KEY = `sk-${CANARY}`;

let consoleLines: string[];

beforeEach(() => {
  consoleLines = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((arg) => String(arg)).join(' '));
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function completion(content: string): Response {
  return new Response(
    JSON.stringify({
      id: 'synthetic',
      object: 'chat.completion',
      created: 0,
      model: 'synthetic-model',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    }),
    { status: 200 }
  );
}

function stubFetch(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function clientFor(endpoint = ENDPOINT, timeoutSeconds = 30) {
  return new GenericOpenAIClient(endpoint, KEY, timeoutSeconds);
}

const REQUEST = { model: 'synthetic-model', prompt: 'synthetic prompt' };

describe('GenericOpenAIClient: success', () => {
  it('returns the first choice content', async () => {
    stubFetch(async () => completion('{"ok":true}'));
    const result = await clientFor().chat(REQUEST);
    expect(result).toEqual({ success: true, value: '{"ok":true}' });
  });
});

describe('GenericOpenAIClient: error responses never echo the body, URL or key', () => {
  it('reports HTTP errors with numeric status and without the response body', async () => {
    stubFetch(async () => new Response(`upstream said ${CANARY}`, { status: 500 }));
    const result = await clientFor().chat(REQUEST);
    expect(result.success).toBe(false);
    if (result.success) throw new Error('expected failure');
    expect(result.error).toBeInstanceOf(AiTransportError);
    expect(result.error).toMatchObject({ code: 'HTTP_ERROR', status: 500 });
    expect(result.error.message).toBe('The AI API returned HTTP 500.');
    expect(result.error.message).not.toContain(CANARY);
  });

  it('maps HTTP 404 to OllamaModelNotFoundError', async () => {
    stubFetch(async () => new Response('missing', { status: 404 }));
    const result = await clientFor().chat(REQUEST);
    expect(!result.success && result.error).toBeInstanceOf(OllamaModelNotFoundError);
  });

  it('does not put the key or the response body into a thrown network error', async () => {
    stubFetch(async () => {
      throw new TypeError(`fetch failed for ${ENDPOINT}/chat/completions with ${KEY}`);
    });
    const result = await clientFor().chat(REQUEST);
    expect(!result.success && result.error).toMatchObject({ code: 'CONNECTION' });
    const message = !result.success ? result.error.message : '';
    expect(message).not.toContain(CANARY);
    expect(message).not.toContain('/chat/completions');
  });

  it('reports a non-JSON envelope without echoing it', async () => {
    stubFetch(async () => new Response(`<html>${CANARY}</html>`, { status: 200 }));
    const result = await clientFor().chat(REQUEST);
    expect(!result.success && result.error).toMatchObject({ code: 'TRANSPORT_INVALID' });
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  it('reports an envelope without content as TRANSPORT_INVALID', async () => {
    stubFetch(async () => new Response(JSON.stringify({ choices: [] }), { status: 200 }));
    const result = await clientFor().chat(REQUEST);
    expect(!result.success && result.error).toMatchObject({ code: 'TRANSPORT_INVALID' });
  });
});

describe('GenericOpenAIClient: response size limits', () => {
  it('rejects a declared oversized body before reading it', async () => {
    stubFetch(async () =>
      new Response(completion('x').body, {
        status: 200,
        headers: { 'content-length': String(MAX_HTTP_BODY_BYTES + 1) },
      })
    );
    const result = await clientFor().chat(REQUEST);
    expect(!result.success && result.error).toMatchObject({ code: 'RESPONSE_TOO_LARGE' });
  });

  it('stops an undeclared oversized stream once it passes the limit', async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    let pulls = 0;
    stubFetch(async () => {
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
    const result = await clientFor().chat(REQUEST);
    expect(!result.success && result.error).toMatchObject({ code: 'RESPONSE_TOO_LARGE' });
    expect(pulls).toBeLessThanOrEqual(Math.ceil(MAX_HTTP_BODY_BYTES / chunk.byteLength) + 2);
  });
});

describe('GenericOpenAIClient: timeout covers body consumption', () => {
  it('times out when the body stalls after the headers arrive', async () => {
    vi.useFakeTimers();
    stubFetch(async (_url, init) => {
      const signal = init.signal as AbortSignal;
      const body = new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => {
            controller.error(new DOMException('aborted', 'AbortError'));
          });
        },
      });
      return new Response(body, { status: 200 });
    });
    const pending = clientFor('https://api.example.test/v1', 5).chat(REQUEST);
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await pending;
    expect(!result.success && result.error).toMatchObject({ code: 'TIMEOUT' });
    expect(!result.success && result.error.message).toBe('The AI API did not respond within 5 seconds.');
  });
});

describe('GenericOpenAIClient: diagnostics log scheme and host only', () => {
  it('logs the endpoint without its path or query', async () => {
    stubFetch(async () => completion('{}'));
    await new GenericOpenAIClient(`${ENDPOINT}/private-segment?token=${CANARY}`, KEY, 30).chat(REQUEST);
    const logged = consoleLines.join('\n');
    expect(logged).toContain('https://api.example.test');
    expect(logged).not.toContain('private-segment');
    expect(logged).not.toContain(CANARY);
    expect(logged).not.toContain(KEY);
  });
});
