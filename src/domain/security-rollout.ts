export const SECURITY_ROLLOUT_MODES = ['shadow', 'comparison', 'advisory', 'production'] as const;
export type SecurityRolloutMode = typeof SECURITY_ROLLOUT_MODES[number];

export type SecurityRollbackPersistence =
  | 'inactive'
  | 'persisted'
  | 'pending'
  | 'failed'
  | 'unavailable'
  | 'restoring'
  | 'restore-failed';

export interface SecurityRolloutState {
  version: 1;
  mode: SecurityRolloutMode;
  /** Explicit reversible kill switch. It does not change organizational AI settings. */
  complementDisabled: boolean;
}

export interface EffectiveSecurityPolicy {
  mode: SecurityRolloutMode;
  safe: boolean;
  callAi: boolean;
  exposeCandidate: boolean;
  effectiveAi: boolean;
  allowAutomaticActions: boolean;
}

export function normalizeSecurityRollout(raw: unknown): SecurityRolloutState | null {
  if (raw === undefined) return { version: 1, mode: 'advisory', complementDisabled: false };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).sort().join(',') !== 'complementDisabled,mode,version') return null;
  if (value.version !== 1 || !SECURITY_ROLLOUT_MODES.includes(value.mode as SecurityRolloutMode) || typeof value.complementDisabled !== 'boolean') return null;
  return { version: 1, mode: value.mode as SecurityRolloutMode, complementDisabled: value.complementDisabled };
}

export function resolveSecurityPolicy(
  state: SecurityRolloutState | null,
  privacyMode: unknown,
  securityAiEnabled: unknown
): EffectiveSecurityPolicy {
  if (!state) return { mode: 'advisory', safe: false, callAi: false, exposeCandidate: false, effectiveAi: false, allowAutomaticActions: false };
  const mode = state.mode;
  const securityAiEnabledValid = securityAiEnabled === undefined ||
    securityAiEnabled === true || securityAiEnabled === false;
  const allowed = privacyMode === 'local' && securityAiEnabledValid &&
    securityAiEnabled !== false && !state.complementDisabled;
  const callAi = allowed;
  return {
    mode,
    safe: true,
    callAi,
    exposeCandidate: callAi && (mode === 'comparison' || mode === 'advisory' || mode === 'production'),
    effectiveAi: callAi && mode === 'production',
    allowAutomaticActions: callAi && mode === 'production',
  };
}
