import type { SecurityClassification } from './security-verdict.js';
import { ESCALATION_SCORE_FLOOR } from './security-signal-detector.js';

/**
 * User-configured settings for the two optional automatic actions.
 * Both actions are independent — a message can trigger neither, one,
 * or both, depending on its classification and each action's own list.
 */
export interface AutomaticActionsSettings {
  moveEnabled: boolean;
  moveClassifications: readonly SecurityClassification[];
  markJunkEnabled: boolean;
  markJunkClassifications: readonly SecurityClassification[];
}

/** Which actions should run for a given classification + settings. */
export interface AutomaticActionsDecision {
  move: boolean;
  markJunk: boolean;
}

/**
 * Decides which automatic actions should run for a security
 * classification, given the user's settings. Pure — no I/O, no
 * knowledge of Thunderbird APIs.
 *
 * An automatic action requires deterministic evidence: the classification
 * alone (which may come from the AI) is never enough. `riskScore` must be
 * the score produced by the deterministic signal detector and must be at
 * least `ESCALATION_SCORE_FLOOR`. Non-finite scores (NaN, Infinity) are
 * treated as malformed and allow no action.
 */
export function decideAutomaticActions(
  classification: SecurityClassification,
  settings: AutomaticActionsSettings,
  riskScore: number
): AutomaticActionsDecision {
  const hasDeterministicEvidence =
    Number.isFinite(riskScore) && riskScore >= ESCALATION_SCORE_FLOOR;
  if (!hasDeterministicEvidence) {
    return { move: false, markJunk: false };
  }

  return {
    move: settings.moveEnabled && settings.moveClassifications.includes(classification),
    markJunk:
      settings.markJunkEnabled && settings.markJunkClassifications.includes(classification),
  };
}
