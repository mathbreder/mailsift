import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Ollama JSON response mode', () => {
  it('requests JSON output through the Experiment API transport', async () => {
    const fetchMock = vi.fn(async (_input: string, _init?: { body?: string }) =>
      new Response(JSON.stringify({ message: { content: '{"ok":true}' } }), { status: 200 })
    );
    const context: Record<string, any> = {
      Components: { utils: { importGlobalProperties: () => undefined } },
      ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
      ExtensionCommon: { ExtensionAPI: class {} },
      AbortController,
      TextDecoder,
      fetch: fetchMock,
    };
    const implementation = readFileSync(
      new URL('../../experiment/implementation.js', import.meta.url),
      'utf8'
    );
    runInNewContext(implementation, context);

    const api = new context.ollamaBridge().getAPI({ callOnClose: () => undefined });
    const result = await api.ollamaBridge.chat({ model: 'test-model', prompt: 'test prompt' });

    expect(result.ok).toBe(true);
    const requestBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as Record<string, unknown>;
    expect(requestBody.format).toBe('json');
  });
});
