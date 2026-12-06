import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';
import { settingsRepo, DEFAULT_SETTINGS } from '../../src/infrastructure/settings/settings';
import { resolveAiPolicy } from '../../src/domain/privacy-mode';
import { createOllamaClient } from '../../src/infrastructure/ollama/ollama-client-factory';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import { GenericOpenAIClient } from '../../src/infrastructure/ollama/generic-openai-client';

const SETTINGS_KEY = 'ai_settings';

let stub: BrowserStub;

beforeEach(() => {
  stub = installBrowserStub();
});

afterEach(() => {
  removeBrowserStub();
  vi.unstubAllGlobals();
});

describe('settingsRepo privacy mode migration', () => {
  it('old ollama settings without the new fields read as local', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'm', timeout: 300, myEmails: [] },
    });
    const result = await settingsRepo.get();
    expect(resolveAiPolicy(result)).toMatchObject({ mode: 'local', externalAiConsent: false, allowed: true });
  });

  it('old external settings keep working as authorized external', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' },
    });
    const result = await settingsRepo.get();
    expect(resolveAiPolicy(result)).toMatchObject({ mode: 'external', externalAiConsent: true, allowed: true });
    expect(createOllamaClient(result)).toBeInstanceOf(GenericOpenAIClient);
  });

  it('does not rewrite storage just to add the new fields', async () => {
    const original = { ...DEFAULT_SETTINGS };
    await stub.storage.local.set({ [SETTINGS_KEY]: original });
    await settingsRepo.get();
    const stored = (await stub.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<string, unknown>;
    expect(stored).not.toHaveProperty('privacyMode');
  });

  it('corrupted mode reads as offline without throwing', async () => {
    await stub.storage.local.set({ [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, privacyMode: 'bogus' } });
    const result = await settingsRepo.get();
    expect(resolveAiPolicy(result)).toMatchObject({ mode: 'offline', allowed: false });
  });

  it('round-trips a saved mode and consent', async () => {
    await settingsRepo.save({
      ...DEFAULT_SETTINGS,
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      privacyMode: 'external',
      externalAiConsent: true,
    });
    const result = await settingsRepo.get();
    expect(result).toMatchObject({ privacyMode: 'external', externalAiConsent: true });
    expect(resolveAiPolicy(result).allowed).toBe(true);
  });
});

describe('createOllamaClient privacy mode enforcement', () => {
  it('offline returns a client that fails without any network call', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const client = createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'offline' });
    const result = await client.chat({ model: 'm', prompt: 'p' });
    expect(result.success).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('local blocks external providers and still allows ollama', async () => {
    const blocked = createOllamaClient({
      ...DEFAULT_SETTINGS,
      provider: 'openrouter',
      apiKey: 'k',
      privacyMode: 'local',
    });
    expect(blocked).not.toBeInstanceOf(GenericOpenAIClient);
    expect((await blocked.chat({ model: 'm', prompt: 'p' })).success).toBe(false);
    expect(createOllamaClient({ ...DEFAULT_SETTINGS, privacyMode: 'local' })).toBeInstanceOf(
      ExperimentOllamaClient
    );
  });

  it('external without consent is blocked, with consent is allowed', () => {
    const base = { ...DEFAULT_SETTINGS, provider: 'deepseek' as const, apiKey: 'k', privacyMode: 'external' as const };
    expect(createOllamaClient(base)).not.toBeInstanceOf(GenericOpenAIClient);
    expect(createOllamaClient({ ...base, externalAiConsent: true })).toBeInstanceOf(GenericOpenAIClient);
  });
});
