import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBrowserStub, removeBrowserStub } from '../../support/browser-stub';
import { settingsRepo, type AiSettings } from '../../../src/infrastructure/settings/settings';

beforeEach(() => {
  installBrowserStub();
});

afterEach(() => {
  removeBrowserStub();
});

describe('AI settings round trip used by the settings form', () => {
  it('reads back exactly what the form saved, including fields the form does not show', async () => {
    const saved: AiSettings = {
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'llama3.2:3b',
      timeout: 90,
      myEmails: ['voce@dominio.com', 'alias@dominio.com'],
      privacyMode: 'local',
      securityAiEnabled: false,
      runtime: 'llamacpp',
      llamacppBaseUrl: 'http://127.0.0.1:9090',
    };
    await settingsRepo.save(saved);
    expect(await settingsRepo.get()).toEqual(saved);
  });

  it('keeps offline mode and local values across a second save', async () => {
    const first = await settingsRepo.get();
    await settingsRepo.save({ ...first, privacyMode: 'offline', model: 'mistral:7b', timeout: 45 });
    const second = await settingsRepo.get();
    await settingsRepo.save(second);
    expect(await settingsRepo.get()).toMatchObject({
      privacyMode: 'offline',
      model: 'mistral:7b',
      timeout: 45,
      runtime: first.runtime,
      llamacppBaseUrl: first.llamacppBaseUrl,
    });
  });
});
