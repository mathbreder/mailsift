import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOllamaClient } from '../../src/infrastructure/ollama/ollama-client-factory';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import { LlamaCppClient } from '../../src/infrastructure/llamacpp/llamacpp-client';
import { DEFAULT_SETTINGS, type AiSettings } from '../../src/infrastructure/settings/settings';

const LOCAL: AiSettings = { ...DEFAULT_SETTINGS, privacyMode: 'local' };
const REQUEST = { model: 'm', prompt: 'p' };

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubNetwork() {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
}

describe('createOllamaClient', () => {
  it('clean install defaults to local AI: the client is the local bridge client', () => {
    expect(createOllamaClient({ ...DEFAULT_SETTINGS })).toBeInstanceOf(ExperimentOllamaClient);
  });

  it('with local AI switched off the client fails without any network call', async () => {
    const fetchSpy = stubNetwork();
    const result = await createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'offline' }).chat(REQUEST);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.message).toContain('análise estática');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('local mode builds the Ollama bridge client or the llama.cpp client, by explicit runtime', () => {
    expect(createOllamaClient(LOCAL)).toBeInstanceOf(ExperimentOllamaClient);
    expect(createOllamaClient({ ...LOCAL, runtime: undefined })).toBeInstanceOf(ExperimentOllamaClient);
    expect(createOllamaClient({ ...LOCAL, runtime: 'llamacpp' })).toBeInstanceOf(LlamaCppClient);
  });

  it('refuses retired provider values injected directly, before any network call', async () => {
    const fetchSpy = stubNetwork();
    for (const provider of ['openrouter', 'deepseek', 'openai', '', 42, null, '__proto__']) {
      const client = createOllamaClient({ ...LOCAL, provider: provider as never });
      expect(client).not.toBeInstanceOf(ExperimentOllamaClient);
      expect((await client.chat(REQUEST)).success).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses non-loopback endpoints for both local runtimes', async () => {
    const fetchSpy = stubNetwork();
    for (const url of [
      'https://api.example.com/v1',
      'http://example.com:11434',
      'http://10.0.0.5:11434',
      'http://127.0.0.1.example.com',
      'http://localhost@example.com',
    ]) {
      const ollama = createOllamaClient({ ...LOCAL, baseUrl: url });
      expect(ollama).not.toBeInstanceOf(ExperimentOllamaClient);
      expect((await ollama.chat(REQUEST)).success).toBe(false);
      const llama = createOllamaClient({ ...LOCAL, runtime: 'llamacpp', llamacppBaseUrl: url });
      expect(llama).not.toBeInstanceOf(LlamaCppClient);
      expect((await llama.chat(REQUEST)).success).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an unknown runtime fails and never falls back to another one', async () => {
    const client = createOllamaClient({ ...LOCAL, runtime: 'vllm' as never });
    expect(client).not.toBeInstanceOf(ExperimentOllamaClient);
    expect((await client.chat(REQUEST)).success).toBe(false);
  });
});
