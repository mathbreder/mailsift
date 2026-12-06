import { describe, expect, it } from 'vitest';
import { resolveAiPolicy } from '../../src/domain/privacy-mode';

describe('resolveAiPolicy', () => {
  it('keeps legacy ollama settings local and allowed', () => {
    const policy = resolveAiPolicy({ provider: 'ollama' });
    expect(policy).toMatchObject({ mode: 'local', allowed: true });
  });

  it('keeps legacy external settings working with consent treated as given', () => {
    for (const provider of ['openrouter', 'deepseek']) {
      const policy = resolveAiPolicy({ provider });
      expect(policy).toMatchObject({ mode: 'external', externalAiConsent: true, allowed: true });
    }
  });

  it('offline blocks every provider', () => {
    for (const provider of ['ollama', 'openrouter', 'deepseek']) {
      const policy = resolveAiPolicy({ provider, privacyMode: 'offline', externalAiConsent: true });
      expect(policy).toMatchObject({ allowed: false, blockReason: 'offline_mode' });
    }
  });

  it('local allows ollama and blocks external providers', () => {
    expect(resolveAiPolicy({ provider: 'ollama', privacyMode: 'local' }).allowed).toBe(true);
    expect(
      resolveAiPolicy({ provider: 'openrouter', privacyMode: 'local', externalAiConsent: true })
    ).toMatchObject({ allowed: false, blockReason: 'external_provider_in_local_mode' });
  });

  it('external requires explicit consent for external providers', () => {
    expect(
      resolveAiPolicy({ provider: 'deepseek', privacyMode: 'external' })
    ).toMatchObject({ allowed: false, blockReason: 'external_consent_missing' });
    expect(
      resolveAiPolicy({ provider: 'deepseek', privacyMode: 'external', externalAiConsent: 'yes' })
    ).toMatchObject({ allowed: false, blockReason: 'external_consent_missing' });
    expect(
      resolveAiPolicy({ provider: 'deepseek', privacyMode: 'external', externalAiConsent: true }).allowed
    ).toBe(true);
  });

  it('falls to offline for an invalid mode without throwing', () => {
    for (const privacyMode of ['cloud', 42, {}, '', true]) {
      expect(resolveAiPolicy({ provider: 'ollama', privacyMode })).toMatchObject({
        mode: 'offline',
        allowed: false,
      });
    }
  });

  it('does not throw on corrupted input', () => {
    for (const input of [null, undefined, 'x', 7, [], { provider: 5 }]) {
      expect(() => resolveAiPolicy(input as never)).not.toThrow();
    }
  });
});
