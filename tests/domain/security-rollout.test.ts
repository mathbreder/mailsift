import { describe, expect, it } from 'vitest';
import { normalizeSecurityRollout, resolveSecurityPolicy } from '../../src/domain/security-rollout.js';

describe('security rollout policy', () => {
  it('defaults a fresh installation to advisory and keeps privacy independent', () => {
    const state = normalizeSecurityRollout(undefined)!;
    expect(state).toEqual({ version: 1, mode: 'advisory', complementDisabled: false });
    expect(resolveSecurityPolicy(state, 'offline', true).callAi).toBe(false);
    expect(resolveSecurityPolicy(state, 'local', true).effectiveAi).toBe(false);
    expect(resolveSecurityPolicy(state, 'local', true).exposeCandidate).toBe(true);
  });

  it.each(['shadow', 'comparison', 'advisory', 'production'] as const)('resolves %s safely', (mode) => {
    const policy = resolveSecurityPolicy({ version: 1, mode, complementDisabled: false }, 'local', true);
    expect(policy.callAi).toBe(true);
    expect(policy.effectiveAi).toBe(mode === 'production');
    expect(policy.allowAutomaticActions).toBe(mode === 'production');
    expect(policy.exposeCandidate).toBe(mode !== 'shadow');
  });

  it.each(['shadow', 'comparison', 'advisory', 'production'] as const)(
    'keeps %s deterministic for offline privacy and invalid/disabled security AI settings',
    (mode) => {
      const state = { version: 1, mode, complementDisabled: false } as const;
      for (const securityAiEnabled of [true, false, undefined, 'true', 1, null]) {
        expect(resolveSecurityPolicy(state, 'offline', securityAiEnabled).callAi).toBe(false);
        expect(resolveSecurityPolicy(state, 'local', securityAiEnabled).callAi)
          .toBe(securityAiEnabled === true || securityAiEnabled === undefined);
      }
    }
  );

  it('fails closed for invalid/partial rollout and rollback', () => {
    expect(resolveSecurityPolicy(normalizeSecurityRollout({ version: 1, mode: 'production' }), 'local', true).callAi).toBe(false);
    expect(normalizeSecurityRollout({ version: 1, mode: 'production', complementDisabled: false, unknown: true })).toBeNull();
    expect(resolveSecurityPolicy(null, 'local', true).safe).toBe(false);
    expect(resolveSecurityPolicy({ version: 1, mode: 'production', complementDisabled: true }, 'local', true).callAi).toBe(false);
    expect(resolveSecurityPolicy({ version: 1, mode: 'production', complementDisabled: false }, 'broken', true).callAi).toBe(false);
  });

  it('preserves valid saved selections across normalization', () => {
    const state = { version: 1, mode: 'production', complementDisabled: false } as const;
    expect(normalizeSecurityRollout(state)).toEqual(state);
  });
});
