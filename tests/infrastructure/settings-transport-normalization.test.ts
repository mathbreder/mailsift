import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';
import { settingsRepo, DEFAULT_SETTINGS } from '../../src/infrastructure/settings/settings';

const SETTINGS_KEY = 'ai_settings';

let stub: BrowserStub;

beforeEach(() => {
  stub = installBrowserStub();
});

afterEach(() => {
  removeBrowserStub();
});

describe('settingsRepo legacy transportMode normalization', () => {
  it('get() drops a legacy transportMode from the returned settings', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, transportMode: 'standard' },
    });

    const result = await settingsRepo.get();

    expect(result).not.toHaveProperty('transportMode');
    expect(result.provider).toBe(DEFAULT_SETTINGS.provider);
  });

  it('get() rewrites storage once without the legacy transportMode', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, transportMode: 'integrated' },
    });

    await settingsRepo.get();

    const stored = (await stub.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<string, unknown>;
    expect(stored).not.toHaveProperty('transportMode');
  });

  it('get() leaves storage untouched when no legacy field is present', async () => {
    const clean = { ...DEFAULT_SETTINGS, baseUrl: 'http://127.0.0.1:11434' };
    await stub.storage.local.set({ [SETTINGS_KEY]: clean });

    const result = await settingsRepo.get();

    expect(result).toEqual(clean);
    expect((await stub.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY]).toEqual(clean);
  });
});
