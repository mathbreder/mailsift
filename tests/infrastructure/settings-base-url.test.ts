import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';
import { settingsRepo, DEFAULT_SETTINGS } from '../../src/infrastructure/settings/settings';
import { sanitizeStoredBaseUrl } from '../../src/shared/redaction';

const SETTINGS_KEY = 'ai_settings';
const TOKEN = 'SYNTHETIC-TOKEN-123';

let stub: BrowserStub;

beforeEach(() => {
  stub = installBrowserStub();
});

afterEach(() => {
  removeBrowserStub();
});

describe('sanitizeStoredBaseUrl', () => {
  it('keeps the path of an OpenRouter-style base URL', () => {
    expect(sanitizeStoredBaseUrl('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1');
  });

  it('drops query, fragment and userinfo carrying a token', () => {
    const result = sanitizeStoredBaseUrl(`https://user:${TOKEN}@example.com/api?key=${TOKEN}#${TOKEN}`);
    expect(result).not.toContain(TOKEN);
    expect(result).toBe('https://example.com/api');
  });

  it('removes trailing slashes', () => {
    expect(sanitizeStoredBaseUrl('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434');
  });

  it('keeps unparseable input as typed so the user can correct it', () => {
    expect(sanitizeStoredBaseUrl('not a url')).toBe('not a url');
  });

  it('returns non-string input unchanged', () => {
    expect(sanitizeStoredBaseUrl(undefined as unknown as string)).toBeUndefined();
  });
});

describe('settingsRepo base URL storage', () => {
  it('save() never persists a token that was pasted into the base URL', async () => {
    await settingsRepo.save({
      ...DEFAULT_SETTINGS,
      baseUrl: `https://example.com/v1?api_token=${TOKEN}`,
    });

    const stored = (await stub.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as { baseUrl: string };
    expect(stored.baseUrl).toBe('https://example.com/v1');
    expect(JSON.stringify(stored)).not.toContain(TOKEN);
  });

  it('get() rewrites a legacy stored base URL once and returns the clean value', async () => {
    await stub.storage.local.set({
      [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, baseUrl: `https://example.com/v1?token=${TOKEN}` },
    });

    const first = await settingsRepo.get();
    expect(first.baseUrl).toBe('https://example.com/v1');

    const stored = (await stub.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as { baseUrl: string };
    expect(stored.baseUrl).toBe('https://example.com/v1');
  });

  it('get() does not write when the stored base URL is already clean', async () => {
    const clean = { ...DEFAULT_SETTINGS, baseUrl: 'https://example.com/v1' };
    await stub.storage.local.set({ [SETTINGS_KEY]: clean });

    const result = await settingsRepo.get();
    expect(result.baseUrl).toBe('https://example.com/v1');
  });

  it('get() returns defaults when nothing is stored', async () => {
    const result = await settingsRepo.get();
    expect(result).toEqual(DEFAULT_SETTINGS);
  });
});
