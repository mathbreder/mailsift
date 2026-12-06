import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';
import { settingsRepo, DEFAULT_SETTINGS, normalizeAiSettings } from '../../src/infrastructure/settings/settings';
import { resolveAiPolicy } from '../../src/domain/privacy-mode';
import { createOllamaClient } from '../../src/infrastructure/ollama/ollama-client-factory';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import { historyRepo } from '../../src/infrastructure/ollama/ollama-history';

const SETTINGS_KEY = 'ai_settings';
const HISTORY_KEY = 'ollama_classification_history';
const FAKE_SECRET = 'fake-secret-not-real';

let stub: BrowserStub;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  stub = installBrowserStub();
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  removeBrowserStub();
  vi.unstubAllGlobals();
});

async function stored(): Promise<Record<string, unknown>> {
  return (await stub.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<string, unknown>;
}

describe('clean install', () => {
  it('defaults to offline and makes no network call', async () => {
    const result = await settingsRepo.get();
    expect(result).toEqual(DEFAULT_SETTINGS);
    expect(resolveAiPolicy(result)).toMatchObject({ mode: 'offline', allowed: false });
    await createOllamaClient(result).chat({ model: 'm', prompt: 'p' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await stub.storage.local.get(SETTINGS_KEY)).toEqual({});
  });
});

describe('migration of retired external providers', () => {
  const cases = [
    { provider: 'openrouter', baseUrl: 'https://remote.example/api/v1', model: 'cloud-model-a' },
    { provider: 'deepseek', baseUrl: 'https://remote.example', model: 'cloud-model-b' },
  ];

  for (const legacy of cases) {
    it(`${legacy.provider} becomes offline, drops the key, keeps history, tags and preferences`, async () => {
      const historyEntry = { id: 'h1', subject: 'kept' };
      await stub.storage.local.set({
        [SETTINGS_KEY]: {
          ...legacy,
          apiKey: FAKE_SECRET,
          privacyMode: 'external',
          externalAiConsent: true,
          timeout: 120,
          myEmails: ['me@example.test'],
          securityAiEnabled: false,
          runtime: 'llamacpp',
          llamacppBaseUrl: 'http://127.0.0.1:9090',
        },
        [HISTORY_KEY]: [historyEntry],
        user_tags: ['AI/Custom'],
      });

      const result = await settingsRepo.get();

      expect(result).toEqual({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: '',
        timeout: 120,
        myEmails: ['me@example.test'],
        securityAiEnabled: false,
        runtime: 'llamacpp',
        llamacppBaseUrl: 'http://127.0.0.1:9090',
        privacyMode: 'offline',
      });
      const raw = await stored();
      expect(raw).not.toHaveProperty('apiKey');
      expect(raw).not.toHaveProperty('externalAiConsent');
      expect(JSON.stringify(await stub.storage.local.get(null))).not.toContain(FAKE_SECRET);
      expect((await stub.storage.local.get(HISTORY_KEY))[HISTORY_KEY]).toEqual([historyEntry]);
      expect((await stub.storage.local.get('user_tags')).user_tags).toEqual(['AI/Custom']);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  }

  it('is idempotent: a second read changes nothing', async () => {
    await stub.storage.local.set({ [SETTINGS_KEY]: { provider: 'deepseek', apiKey: FAKE_SECRET } });
    const first = await settingsRepo.get();
    const afterFirst = await stored();
    const second = await settingsRepo.get();
    expect(second).toEqual(first);
    expect(await stored()).toEqual(afterFirst);
  });

  it('history repository still reads its records after the migration', async () => {
    await stub.storage.local.set({ [SETTINGS_KEY]: { provider: 'openrouter', apiKey: FAKE_SECRET } });
    await settingsRepo.get();
    expect(await historyRepo.getAll()).toEqual([]);
  });
});

describe('migration of existing local configurations', () => {
  it('an ollama configuration becomes local with model, endpoint and runtime preserved', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: {
        provider: 'ollama',
        baseUrl: 'http://localhost:12345',
        model: 'local-model:7b',
        timeout: 90,
        myEmails: [],
        runtime: 'ollama',
        llamacppBaseUrl: 'http://127.0.0.1:8081',
      },
    });
    const result = await settingsRepo.get();
    expect(result).toMatchObject({
      provider: 'ollama',
      baseUrl: 'http://localhost:12345',
      model: 'local-model:7b',
      timeout: 90,
      runtime: 'ollama',
      llamacppBaseUrl: 'http://127.0.0.1:8081',
      privacyMode: 'local',
    });
    expect(createOllamaClient(result)).toBeInstanceOf(ExperimentOllamaClient);
  });

  it('a llama.cpp configuration keeps its runtime, endpoint and model', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: {
        ...DEFAULT_SETTINGS,
        privacyMode: 'local',
        runtime: 'llamacpp',
        llamacppBaseUrl: 'http://127.0.0.1:8099',
        model: 'gguf-model',
      },
    });
    expect(await settingsRepo.get()).toMatchObject({
      privacyMode: 'local',
      runtime: 'llamacpp',
      llamacppBaseUrl: 'http://127.0.0.1:8099',
      model: 'gguf-model',
    });
  });

  it('an explicit offline stays offline', async () => {
    await stub.storage.local.set({ [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, privacyMode: 'offline', model: 'x' } });
    expect(await settingsRepo.get()).toMatchObject({ privacyMode: 'offline', model: 'x' });
  });

  it('does not rewrite storage when it is already normalized', async () => {
    const spy = vi.spyOn(stub.storage.local, 'set');
    await stub.storage.local.set({ [SETTINGS_KEY]: normalizeAiSettings({ ...DEFAULT_SETTINGS, privacyMode: 'local' }) });
    spy.mockClear();
    await settingsRepo.get();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('consent and mode switching', () => {
  it('a stored external mode with consent reads as offline and the consent is removed', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, privacyMode: 'external', externalAiConsent: true },
    });
    const result = await settingsRepo.get();
    expect(resolveAiPolicy(result)).toMatchObject({ mode: 'offline', allowed: false });
    expect(await stored()).not.toHaveProperty('externalAiConsent');
  });

  it('save drops retired providers, keys and consent; only offline or local survive', async () => {
    await settingsRepo.save({
      ...DEFAULT_SETTINGS,
      provider: 'openrouter',
      apiKey: FAKE_SECRET,
      externalAiConsent: true,
      privacyMode: 'external',
    } as never);
    const raw = await stored();
    expect(raw).toMatchObject({ provider: 'ollama', privacyMode: 'offline' });
    expect(raw).not.toHaveProperty('apiKey');
    expect(raw).not.toHaveProperty('externalAiConsent');
  });

  it('switching between offline and local round-trips without any fallback', async () => {
    await settingsRepo.save({ ...DEFAULT_SETTINGS, privacyMode: 'local' });
    expect((await settingsRepo.get()).privacyMode).toBe('local');
    await settingsRepo.save({ ...DEFAULT_SETTINGS, privacyMode: 'offline' });
    expect((await settingsRepo.get()).privacyMode).toBe('offline');
  });
});

describe('malformed settings', () => {
  it('invalid mode and corrupted fields fall back without throwing', async () => {
    for (const bad of [
      { ...DEFAULT_SETTINGS, privacyMode: 'bogus' },
      { provider: 42, timeout: 'x', myEmails: 'a', runtime: 'vllm', baseUrl: {} },
      { provider: null },
      'text',
      7,
      [],
      null,
    ]) {
      await stub.storage.local.set({ [SETTINGS_KEY]: bad });
      const result = await settingsRepo.get();
      expect(resolveAiPolicy(result)).toMatchObject({ mode: 'offline', allowed: false });
      expect(result.provider).toBe('ollama');
      expect(Array.isArray(result.myEmails)).toBe(true);
    }
  });

  it('a read failure returns the offline defaults', async () => {
    vi.spyOn(stub.storage.local, 'get').mockRejectedValue(new Error('storage down'));
    expect(await settingsRepo.get()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('no network without a local opt-in', () => {
  it('never calls fetch, to any host, in offline or local mode', async () => {
    for (const privacyMode of ['offline', 'local'] as const) {
      const settings = { ...DEFAULT_SETTINGS, privacyMode, baseUrl: 'https://remote.example' };
      const client = createOllamaClient(settings);
      expect((await client.chat({ model: 'm', prompt: 'p' })).success).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
