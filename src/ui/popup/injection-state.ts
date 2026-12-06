/**
 * Prompt-injection state of one history row, read from what is already stored.
 *
 * - `blocked`: the latest organizational or security entry failed because the
 *   injection gate blocked the email (score 30 or more, or malformed input).
 *   The stored error starts with the fixed `PromptInjectionDetectedError` text.
 * - `caveat`: the latest security analysis succeeded and its reasons contain
 *   `INJECTION_WARNING_NOTE` (score 1 to 29, analysis went on with a warning).
 *   The note is matched anywhere in the reasons, so its position is irrelevant.
 * - `none`: neither.
 *
 * Pure functions, no DOM. Only fixed labels are produced; stored text is never
 * copied into them.
 */

import { INJECTION_WARNING_NOTE } from '../../domain/deterministic-verdict.js';
import type { HistoryEntry } from '../../infrastructure/ollama/ollama-history.js';
import type { SecurityHistoryEntry } from '../../infrastructure/ollama/security-verdict-history.js';

export type InjectionState = 'none' | 'caveat' | 'blocked';

/** Fixed beginning of the error saved when the injection gate blocks an email. */
export const INJECTION_BLOCKED_ERROR_MARKER = 'Prompt injection attempt detected';

export const INJECTION_STATE_LABELS: Readonly<Record<Exclude<InjectionState, 'none'>, string>> = {
  caveat: 'Analisada com ressalva',
  blocked: 'Bloqueada: prompt injection',
};

export const INJECTION_STATE_EXPLANATIONS: Readonly<Record<Exclude<InjectionState, 'none'>, string>> = {
  caveat: 'Padrões de baixa severidade de injeção de prompt foram detectados. A análise foi feita, mas o resultado merece cautela.',
  blocked: 'O conteúdo foi bloqueado por suspeita de prompt injection. Nenhuma classificação foi aplicada.',
};

function isBlockedEntry(entry: { success: boolean; error?: unknown } | undefined): boolean {
  return (
    entry !== undefined &&
    entry.success === false &&
    typeof entry.error === 'string' &&
    entry.error.includes(INJECTION_BLOCKED_ERROR_MARKER)
  );
}

/** True when the security entry succeeded and carries the injection warning note. */
export function hasInjectionCaveat(entry: SecurityHistoryEntry | undefined): boolean {
  if (!entry || !entry.success || !Array.isArray(entry.reasons)) return false;
  return entry.reasons.some((reason) => reason === INJECTION_WARNING_NOTE);
}

/** Blocked wins over caveat when the two latest entries disagree. */
export function injectionStateOf(
  latestOrg: HistoryEntry | undefined,
  latestSecurity: SecurityHistoryEntry | undefined
): InjectionState {
  if (isBlockedEntry(latestSecurity) || isBlockedEntry(latestOrg)) return 'blocked';
  if (hasInjectionCaveat(latestSecurity)) return 'caveat';
  return 'none';
}
