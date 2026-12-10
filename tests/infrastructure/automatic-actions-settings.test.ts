import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  automaticActionsSettingsRepo,
  DEFAULT_AUTOMATIC_ACTIONS_SETTINGS,
} from '../../src/infrastructure/settings/automatic-actions-settings.js';
import { securityPolicyGeneration } from '../../src/infrastructure/settings/security-policy-generation.js';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub.js';

let browserStub: BrowserStub;
const key = 'automatic_actions_settings';

beforeEach(() => {
  browserStub = createBrowserStub();
  vi.stubGlobal('browser', browserStub);
});

afterEach(() => vi.unstubAllGlobals());

describe('automatic actions settings storage', () => {
  it('defaults an absent configuration to disabled actions', async () => {
    expect(await automaticActionsSettingsRepo.get()).toEqual(DEFAULT_AUTOMATIC_ACTIONS_SETTINGS);
  });

  it('accepts only a complete valid configuration', async () => {
    const valid = {
      moveEnabled: true,
      moveClassifications: ['possible_phishing'],
      markJunkEnabled: false,
      markJunkClassifications: [],
    };
    await browserStub.storage.local.set({ [key]: valid });
    expect(await automaticActionsSettingsRepo.get()).toEqual(valid);
  });

  it.each([
    { moveEnabled: 'true', moveClassifications: ['possible_phishing'], markJunkEnabled: false, markJunkClassifications: [] },
    { moveEnabled: 1, moveClassifications: ['possible_phishing'], markJunkEnabled: false, markJunkClassifications: [] },
    { moveEnabled: {}, moveClassifications: ['possible_phishing'], markJunkEnabled: false, markJunkClassifications: [] },
    { moveEnabled: true, moveClassifications: ['unknown'], markJunkEnabled: false, markJunkClassifications: [] },
    { moveEnabled: true, moveClassifications: 'possible_phishing', markJunkEnabled: false, markJunkClassifications: [] },
    { moveEnabled: true, moveClassifications: ['possible_phishing'], markJunkEnabled: null, markJunkClassifications: [] },
    { moveEnabled: true, moveClassifications: ['possible_phishing'], markJunkClassifications: [] },
    { moveEnabled: true, moveClassifications: ['possible_phishing'], markJunkEnabled: false, markJunkClassifications: [], unknown: true },
  ])('fails closed on invalid or partially written stored state %#', async (invalid) => {
    await browserStub.storage.local.set({ [key]: invalid });
    expect(await automaticActionsSettingsRepo.get()).toEqual(DEFAULT_AUTOMATIC_ACTIONS_SETTINGS);
  });

  it('rejects invalid saves without changing storage or reporting success', async () => {
    const before = { moveEnabled: false, moveClassifications: [], markJunkEnabled: false, markJunkClassifications: [] };
    await browserStub.storage.local.set({ [key]: before });
    await expect(automaticActionsSettingsRepo.save({
      ...before,
      moveEnabled: 'true',
    } as never)).rejects.toThrow('Invalid automatic actions settings.');
    expect((await browserStub.storage.local.get(key))[key]).toEqual(before);
  });

  it('invalidates the current security generation before writing valid settings', async () => {
    const before = securityPolicyGeneration.capture();
    await automaticActionsSettingsRepo.save({
      moveEnabled: true,
      moveClassifications: ['spam'],
      markJunkEnabled: false,
      markJunkClassifications: [],
    });
    expect(securityPolicyGeneration.isCurrent(before)).toBe(false);
    expect((await browserStub.storage.local.get(key))[key]).toEqual({
      moveEnabled: true,
      moveClassifications: ['spam'],
      markJunkEnabled: false,
      markJunkClassifications: [],
    });
  });

  it('keeps a failed write as a failed operation and still invalidates older approvals', async () => {
    const before = securityPolicyGeneration.capture();
    browserStub.storage.local.set = async () => {
      throw new Error('storage unavailable');
    };
    await expect(automaticActionsSettingsRepo.save({
      moveEnabled: false,
      moveClassifications: [],
      markJunkEnabled: false,
      markJunkClassifications: [],
    })).rejects.toThrow('storage unavailable');
    expect(securityPolicyGeneration.isCurrent(before)).toBe(false);
  });
});
