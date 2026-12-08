import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';
import { settingsRepo, DEFAULT_SETTINGS, normalizeAiSettings } from '../../src/infrastructure/settings/settings';
import { resolveAiPolicy } from '../../src/domain/privacy-mode';
import { createOllamaClient } from '../../src/infrastructure/ollama/ollama-client-factory';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import { historyRepo } from '../../src/infrastructure/ollama/ollama-history';
import { runExclusive } from '../../src/infrastructure/scheduling/analysis-stage-lock';
import { securityPolicyGeneration } from '../../src/infrastructure/settings/security-policy-generation';

const SETTINGS_KEY = 'ai_settings';
const HISTORY_KEY = 'ollama_classification_history';
const FAKE_SECRET = 'fake-secret-not-real';

let stub: BrowserStub;
let fetchSpy: ReturnType<typeof vi.fn>;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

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
  it('defaults to offline and writes nothing until the user saves', async () => {
    const result = await settingsRepo.get();
    expect(result).toEqual(DEFAULT_SETTINGS);
    expect(resolveAiPolicy(result)).toMatchObject({ mode: 'offline', allowed: false });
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

describe('migration of legacy configurations without an explicit privacy mode', () => {
  it('an existing ollama configuration stays local while preserving model, endpoint and runtime', async () => {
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

  it('does not infer local opt-in from a partial legacy record', async () => {
    for (const partial of [
      { provider: 'ollama' },
      { provider: 'ollama', model: 'local-model:7b' },
      { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'local-model:7b' },
      { provider: 'ollama', baseUrl: 'https://remote.example', model: 'local-model:7b', timeout: 60, myEmails: [] },
    ]) {
      expect(normalizeAiSettings(partial).privacyMode).toBe('offline');
    }
  });

  it('fails closed when a legacy record has an explicitly null privacy mode', () => {
    expect(normalizeAiSettings({
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'legacy-local-model',
      timeout: 60,
      myEmails: [],
      privacyMode: null,
    }).privacyMode).toBe('offline');
  });

  it('does not infer from an incomplete record that claims an explicit local mode', () => {
    for (const partial of [
      { provider: 'ollama', privacyMode: 'local' },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', baseUrl: undefined },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', model: undefined },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', myEmails: undefined },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', runtime: 'llamacpp', llamacppBaseUrl: undefined },
    ]) {
      expect(normalizeAiSettings(partial).privacyMode).toBe('offline');
    }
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

  it('fails closed for an invalid runtime, local endpoint, AI flag, or prompt settings', () => {
    const invalidConfigurations = [
      { ...DEFAULT_SETTINGS, privacyMode: 'local', runtime: 'vllm' },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', securityAiEnabled: 'false' },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', baseUrl: 'https://remote.example/api' },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', timeout: Number.NaN },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', model: 42 },
      { ...DEFAULT_SETTINGS, privacyMode: 'local', myEmails: 'owner@example.net' },
    ];

    for (const invalid of invalidConfigurations) {
      const normalized = normalizeAiSettings(invalid as never);
      expect(normalized.privacyMode).toBe('offline');
      expect(resolveAiPolicy(normalized)).toMatchObject({ mode: 'offline', allowed: false });
    }
  });

  it('a read failure returns the offline defaults', async () => {
    vi.spyOn(stub.storage.local, 'get').mockRejectedValue(new Error('storage down'));
    expect(await settingsRepo.get()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('serialized settings migration and explicit saves', () => {
  it('keeps a newer offline save when migration acquired the lock first', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: {
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'legacy-local-model',
        timeout: 60,
        myEmails: [],
      },
    });
    const allowMigrationRead = deferred<void>();
    const originalGet = stub.storage.local.get.bind(stub.storage.local);
    const getSpy = vi.spyOn(stub.storage.local, 'get').mockImplementation(async (keys) => {
      if (keys === SETTINGS_KEY) await allowMigrationRead.promise;
      return originalGet(keys);
    });

    const migration = settingsRepo.get();
    const explicitSave = settingsRepo.save({ ...DEFAULT_SETTINGS, privacyMode: 'offline' });
    allowMigrationRead.resolve();
    await Promise.all([migration, explicitSave]);

    expect((await settingsRepo.get()).privacyMode).toBe('offline');
    expect((await stored()).privacyMode).toBe('offline');
    expect(getSpy).toHaveBeenCalled();
  });

  it('keeps a newer offline save when it acquired the lock before migration', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: {
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'legacy-local-model',
        timeout: 60,
        myEmails: [],
      },
    });
    const saveEnteredStorage = deferred<void>();
    const allowSaveToFinish = deferred<void>();
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    vi.spyOn(stub.storage.local, 'set').mockImplementation(async (items) => {
      if ((items[SETTINGS_KEY] as Record<string, unknown> | undefined)?.privacyMode === 'offline') {
        saveEnteredStorage.resolve();
        await allowSaveToFinish.promise;
      }
      return originalSet(items);
    });

    const explicitSave = settingsRepo.save({ ...DEFAULT_SETTINGS, privacyMode: 'offline' });
    await saveEnteredStorage.promise;
    const migration = settingsRepo.get();
    allowSaveToFinish.resolve();
    await Promise.all([explicitSave, migration]);

    expect((await settingsRepo.get()).privacyMode).toBe('offline');
    expect((await stored()).privacyMode).toBe('offline');
  });

  it('invalidates operations before a policy setting save and does not report write failure as success', async () => {
    const generationBefore = securityPolicyGeneration.capture();
    const failedSave = vi.spyOn(stub.storage.local, 'set').mockRejectedValue(new Error('storage unavailable'));

    await expect(settingsRepo.save({ ...DEFAULT_SETTINGS, privacyMode: 'offline' })).rejects.toThrow('storage unavailable');

    expect(securityPolicyGeneration.isCurrent(generationBefore)).toBe(false);
    expect(failedSave.mock.calls.some(([items]) => Object.hasOwn(items, SETTINGS_KEY))).toBe(true);
  });

  it('serializes migrations behind an existing policy-effects operation', async () => {
    await stub.storage.local.set({ [SETTINGS_KEY]: { provider: 'deepseek', apiKey: FAKE_SECRET } });
    const operationEntered = deferred<void>();
    const releaseOperation = deferred<void>();
    const heldOperation = runExclusive('security-policy-effects', async () => {
      operationEntered.resolve();
      await releaseOperation.promise;
    });
    await operationEntered.promise;

    const migration = settingsRepo.get();
    releaseOperation.resolve();
    await Promise.all([heldOperation, migration]);

    expect(await stored()).toMatchObject({ provider: 'ollama', privacyMode: 'offline' });
    expect(await settingsRepo.get()).toMatchObject({ privacyMode: 'offline' });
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
