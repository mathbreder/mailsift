import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { DirectOllamaClient } from '../../src/infrastructure/ollama/direct-ollama-client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Ollama JSON response mode', () => {
  it('requests JSON output through the Standard transport', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ message: { content: '{"ok":true}' } }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new DirectOllamaClient();
    const result = await client.chat({ model: 'test-model', prompt: 'test prompt' });

    expect(result.success).toBe(true);
    const requestBody = JSON.parse(fetchMock.mock.calls[0][1]?.body as string) as Record<string, unknown>;
    expect(requestBody.format).toBe('json');
  });

  it('requests JSON output through the Integrated Experiment API transport', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ message: { content: '{"ok":true}' } }),
    }));
    const context: Record<string, any> = {
      Components: { utils: { importGlobalProperties: () => undefined } },
      ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
      ExtensionCommon: { ExtensionAPI: class {} },
      AbortController,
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
    const requestBody = JSON.parse(fetchMock.mock.calls[0][1]?.body) as Record<string, unknown>;
    expect(requestBody.format).toBe('json');
  });
});
