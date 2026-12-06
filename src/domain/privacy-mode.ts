/**
 * Security and privacy modes for the AI channel (MS-20).
 *
 * - `offline`: no AI call at all; the deterministic analysis runs alone.
 * - `local`: AI only through a local runtime (Ollama or llama.cpp on loopback).
 * - `external`: an OpenAI-compatible external provider is allowed, but only
 *   after the user has explicitly authorized it (`externalAiConsent`).
 *
 * Pure rules, no Thunderbird or network dependency. Nothing here switches
 * runtime or provider on its own: a blocked policy stays blocked.
 */

export const PRIVACY_MODES = ['offline', 'local', 'external'] as const;

export type PrivacyMode = (typeof PRIVACY_MODES)[number];

/** Mode applied when the stored value is present but unrecognized. */
export const SAFE_PRIVACY_MODE: PrivacyMode = 'offline';

const EXTERNAL_PROVIDERS: readonly string[] = ['openrouter', 'deepseek'];

export function isPrivacyMode(value: unknown): value is PrivacyMode {
  return typeof value === 'string' && (PRIVACY_MODES as readonly string[]).includes(value);
}

export function isExternalProvider(provider: unknown): boolean {
  return typeof provider === 'string' && EXTERNAL_PROVIDERS.includes(provider);
}

export interface PrivacyInput {
  readonly provider?: unknown;
  readonly privacyMode?: unknown;
  readonly externalAiConsent?: unknown;
}

export type AiBlockReason =
  | 'offline_mode'
  | 'external_provider_in_local_mode'
  | 'external_consent_missing';

export interface AiPolicy {
  readonly mode: PrivacyMode;
  readonly externalAiConsent: boolean;
  readonly allowed: boolean;
  readonly blockReason?: AiBlockReason;
}

/**
 * Resolves the effective policy. Settings saved before the modes existed
 * (no `privacyMode`) keep today's behavior: a local provider is `local`, an
 * external provider is `external` with consent treated as already given.
 * A present but invalid mode falls to `offline`. Never throws.
 */
export function resolveAiPolicy(input: PrivacyInput | null | undefined): AiPolicy {
  const source: PrivacyInput = input !== null && typeof input === 'object' ? input : {};
  const external = isExternalProvider(source.provider);
  const legacy = source.privacyMode === undefined || source.privacyMode === null;

  let mode: PrivacyMode;
  if (legacy) {
    mode = external ? 'external' : 'local';
  } else if (isPrivacyMode(source.privacyMode)) {
    mode = source.privacyMode;
  } else {
    mode = SAFE_PRIVACY_MODE;
  }

  const externalAiConsent = source.externalAiConsent === true || (legacy && external);

  if (mode === 'offline') {
    return { mode, externalAiConsent, allowed: false, blockReason: 'offline_mode' };
  }
  if (external && mode === 'local') {
    return {
      mode,
      externalAiConsent,
      allowed: false,
      blockReason: 'external_provider_in_local_mode',
    };
  }
  if (external && !externalAiConsent) {
    return { mode, externalAiConsent, allowed: false, blockReason: 'external_consent_missing' };
  }
  return { mode, externalAiConsent, allowed: true };
}
