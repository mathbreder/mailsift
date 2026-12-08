import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import { createOllamaClient } from '../../src/infrastructure/ollama/ollama-client-factory';
import { DEFAULT_SETTINGS } from '../../src/infrastructure/settings/settings';
import { loadBridge, textResponse } from '../support/bridge-harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

function wireRealBridge() {
  const harness = loadBridge(async () => textResponse(JSON.stringify({ message: { content: '{"ok":true}' } })));
  vi.stubGlobal('browser', { ollamaBridge: harness.api });
  return harness;
}

describe('Ollama client: configured baseUrl reaches the bridge', () => {
  it('forwards a valid loopback baseUrl and the bridge calls that origin', async () => {
    const harness = wireRealBridge();
    const result = await new ExperimentOllamaClient('http://localhost:12000').chat({ model: 'm', prompt: 'p' });
    expect(result.success).toBe(true);
    expect(harness.calls.map((c) => c.url)).toEqual(['http://localhost:12000/api/chat']);
  });

  it('uses the default 127.0.0.1:11434 when no baseUrl is configured', async () => {
    for (const baseUrl of [undefined, '', '   ']) {
      const harness = wireRealBridge();
      await new ExperimentOllamaClient(baseUrl).chat({ model: 'm', prompt: 'p' });
      expect(harness.calls.map((c) => c.url)).toEqual(['http://127.0.0.1:11434/api/chat']);
    }
  });

  it('omits baseUrl from the bridge request when absent', async () => {
    const chat = vi.fn(async () => ({ ok: true, content: 'x' }));
    vi.stubGlobal('browser', { ollamaBridge: { chat } });
    await new ExperimentOllamaClient().chat({ model: 'm', prompt: 'p' });
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ model: 'm', prompt: 'p', requestId: expect.any(String) }));
  });

  it('refuses an external baseUrl before any network call', async () => {
    for (const baseUrl of ['http://example.com:11434', 'https://127.0.0.1:11434', 'http://user:pw@127.0.0.1:11434']) {
      const harness = wireRealBridge();
      const result = await new ExperimentOllamaClient(baseUrl).chat({ model: 'm', prompt: 'p' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toMatchObject({ code: 'TRANSPORT_INVALID' });
        expect(result.error.message).not.toContain('example.com');
      }
      expect(harness.calls).toHaveLength(0);
    }
  });

  it('factory passes AiSettings.baseUrl to the ollama client', async () => {
    const harness = wireRealBridge();
    const client = createOllamaClient({ ...DEFAULT_SETTINGS, provider: 'ollama', privacyMode: 'local', baseUrl: 'http://127.0.0.1:12345' });
    await client.chat({ model: 'm', prompt: 'p' });
    expect(harness.calls[0].url).toBe('http://127.0.0.1:12345/api/chat');
  });
});
