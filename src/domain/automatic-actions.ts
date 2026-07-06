import type { SecurityClassification } from './security-verdict.js';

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
 */
export function decideAutomaticActions(
  classification: SecurityClassification,
  settings: AutomaticActionsSettings
): AutomaticActionsDecision {
  return {
    move: settings.moveEnabled && settings.moveClassifications.includes(classification),
    markJunk:
      settings.markJunkEnabled && settings.markJunkClassifications.includes(classification),
  };
}
