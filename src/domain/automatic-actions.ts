import {
  ALLOWED_SECURITY_CLASSIFICATIONS,
  type DetectedSignal,
  type SecurityClassification,
} from './security-verdict.js';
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
 * Derives action authorization from the deterministic verdict and its own
 * detector signals. The score floor remains necessary in
 * `decideAutomaticActions`, but is never sufficient by itself. Moving a
 * message requires the strongest deterministic class; marking junk also
 * allows `suspicious`, provided a high/critical signal supports it.
 */
export function deterministicActionAuthorization(
  classification: unknown,
  signals: unknown
): { move: boolean; markJunk: boolean } {
  if (typeof classification !== 'string' ||
      !ALLOWED_SECURITY_CLASSIFICATIONS.includes(classification as SecurityClassification) ||
      !Array.isArray(signals)) {
    return { move: false, markJunk: false };
  }
  const hasHighSeverityEvidence = (signals as DetectedSignal[]).some(
    (signal) => signal !== null && typeof signal === 'object' &&
      (signal.severity === 'high' || signal.severity === 'critical')
  );
  if (!hasHighSeverityEvidence) return { move: false, markJunk: false };
  return {
    move: classification === 'possible_phishing',
    markJunk: classification === 'suspicious' || classification === 'possible_phishing',
  };
}

const DISABLED_SETTINGS: AutomaticActionsSettings = {
  moveEnabled: false,
  moveClassifications: [],
  markJunkEnabled: false,
  markJunkClassifications: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAllowedClassificationList(value: unknown): value is SecurityClassification[] {
  return Array.isArray(value) && value.every(
    (entry): entry is SecurityClassification =>
      typeof entry === 'string' && ALLOWED_SECURITY_CLASSIFICATIONS.includes(entry as SecurityClassification)
  ) && new Set(value).size === value.length;
}

/** Strictly recognizes the complete persisted shape; partial or unknown state is invalid. */
export function isAutomaticActionsSettings(value: unknown): value is AutomaticActionsSettings {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort();
  if (keys.join(',') !== 'markJunkClassifications,markJunkEnabled,moveClassifications,moveEnabled') return false;
  return typeof value.moveEnabled === 'boolean' &&
    typeof value.markJunkEnabled === 'boolean' &&
    isAllowedClassificationList(value.moveClassifications) &&
    isAllowedClassificationList(value.markJunkClassifications);
}

/** Invalid/partial storage becomes a disabled policy without coercion. */
export function normalizeAutomaticActionsSettings(value: unknown): AutomaticActionsSettings {
  if (!isAutomaticActionsSettings(value)) {
    return {
      ...DISABLED_SETTINGS,
      moveClassifications: [],
      markJunkClassifications: [],
    };
  }
  return {
    moveEnabled: value.moveEnabled === true,
    moveClassifications: [...value.moveClassifications],
    markJunkEnabled: value.markJunkEnabled === true,
    markJunkClassifications: [...value.markJunkClassifications],
  };
}

/**
 * Decides which automatic actions should run for a security
 * deterministic classification, given the user's settings and action-specific
 * deterministic authorization. Pure - no I/O or Thunderbird API knowledge.
 *
 * An automatic action requires deterministic evidence: the classification
 * alone is never enough. The caller must provide separate deterministic
 * authorization for each action. `riskScore` must be
 * the score produced by the deterministic signal detector and must be at
 * least `ESCALATION_SCORE_FLOOR`. Non-finite scores (NaN, Infinity) are
 * treated as malformed and allow no action.
 */
export function decideAutomaticActions(
  classification: SecurityClassification,
  settings: unknown,
  riskScore: number,
  deterministicAuthorization: unknown
): AutomaticActionsDecision {
  const hasDeterministicEvidence =
    Number.isFinite(riskScore) && riskScore >= ESCALATION_SCORE_FLOOR;
  if (!hasDeterministicEvidence ||
      typeof classification !== 'string' ||
      !ALLOWED_SECURITY_CLASSIFICATIONS.includes(classification as SecurityClassification) ||
      !isRecord(deterministicAuthorization) ||
      Object.keys(deterministicAuthorization).sort().join(',') !== 'markJunk,move') {
    return { move: false, markJunk: false };
  }

  const normalized = normalizeAutomaticActionsSettings(settings);

  return {
    move: deterministicAuthorization.move === true && normalized.moveEnabled === true &&
      normalized.moveClassifications.includes(classification),
    markJunk:
      deterministicAuthorization.markJunk === true && normalized.markJunkEnabled === true &&
      normalized.markJunkClassifications.includes(classification),
  };
}
