/**
 * Security and privacy modes for the AI channel (MS-20).
 *
 * - `offline`: no AI call at all; only the static (deterministic) analysis runs.
 *   Shown to the user as "análise estática", never as "offline".
 * - `local`: AI only through a local runtime (Ollama or llama.cpp on loopback).
 *   This is the default for new installations.
 *
 * There is no mode that sends email content to a remote provider. Pure
 * rules, no Thunderbird or network dependency. Nothing here switches runtime
 * or mode on its own: a blocked policy stays blocked.
 */

export const PRIVACY_MODES = ['offline', 'local'] as const;

export type PrivacyMode = (typeof PRIVACY_MODES)[number];

/** Mode applied for new installations and for any unrecognized stored value. */
export const DEFAULT_PRIVACY_MODE: PrivacyMode = 'local';

export function isPrivacyMode(value: unknown): value is PrivacyMode {
  return typeof value === 'string' && (PRIVACY_MODES as readonly string[]).includes(value);
}

export interface PrivacyInput {
  readonly privacyMode?: unknown;
}

export type AiBlockReason = 'offline_mode';

export interface AiPolicy {
  readonly mode: PrivacyMode;
  readonly allowed: boolean;
  readonly blockReason?: AiBlockReason;
}

/**
 * Resolves the effective policy. Only an explicit `local` allows AI; every
 * other value, including a missing, retired or corrupted one, is `offline`
 * (fail closed). The default for new installations is applied when settings
 * are normalized, not here. Never throws.
 */
export function resolveAiPolicy(input: PrivacyInput | null | undefined): AiPolicy {
  const source: PrivacyInput = input !== null && typeof input === 'object' ? input : {};
  if (source.privacyMode === 'local') {
    return { mode: 'local', allowed: true };
  }
  return { mode: 'offline', allowed: false, blockReason: 'offline_mode' };
}
