/**
 * Evidence persisted in the security history (MS-19, #76): detected signals
 * reduced to fixed identifiers, and the authentication failure state.
 *
 * SECURITY: only registry codes, registry categories, severities and a fixed
 * state enum are kept. Signal labels, explanations, occurrence samples and any
 * text from the message are dropped, and a signal whose code is not in the
 * rule registry is not stored at all.
 */

import type { AnalysisCoverage } from './analysis-coverage.js';
import type { DetectedSignal } from './security-verdict.js';
import {
  findRuleByLegacySignalCode,
  type SecurityRuleCategory,
} from './security-evidence/rule-registry.js';

export type HistorySignalSeverity = DetectedSignal['severity'];

/**
 * `failed`: a trusted receiving server recorded an authentication failure.
 * `not_detected`: authentication was verifiable and no failure was found.
 * `unknown`: authentication could not be verified, so absence of a failure
 * proves nothing.
 */
export type AuthenticationFailureState = 'failed' | 'not_detected' | 'unknown';

export interface HistorySignal {
  code: string;
  category: SecurityRuleCategory;
  severity: HistorySignalSeverity;
}

export const SIGNAL_CATEGORIES: readonly SecurityRuleCategory[] = [
  'auth',
  'domain',
  'sender',
  'link',
  'attachment',
  'content',
  'history',
  'composite',
];

export const SIGNAL_SEVERITIES: readonly HistorySignalSeverity[] = [
  'info',
  'low',
  'medium',
  'high',
  'critical',
];

export const AUTHENTICATION_FAILURE_STATES: readonly AuthenticationFailureState[] = [
  'failed',
  'not_detected',
  'unknown',
];

const AUTH_FAILURE_SIGNAL_CODES: readonly string[] = ['auth_dmarc_fail'];

/** Reduces detected signals to code, category and severity. Unregistered codes are dropped. */
export function toHistorySignals(signals: readonly DetectedSignal[]): HistorySignal[] {
  const out: HistorySignal[] = [];
  for (const signal of signals) {
    const rule = findRuleByLegacySignalCode(signal.code);
    if (!rule || !SIGNAL_SEVERITIES.includes(signal.severity)) continue;
    out.push({ code: signal.code, category: rule.category, severity: signal.severity });
  }
  return out;
}

/** Derives the authentication failure state from the signals and the coverage. */
export function authenticationFailureOf(
  signals: readonly DetectedSignal[],
  coverage: AnalysisCoverage
): AuthenticationFailureState {
  if (signals.some((signal) => AUTH_FAILURE_SIGNAL_CODES.includes(signal.code))) return 'failed';
  return coverage.authentication === 'verified' ? 'not_detected' : 'unknown';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads stored signals defensively. Returns undefined when the field is absent
 * or not an array (entry saved before #76, or corrupt). Items that are not a
 * valid registered code, category and severity are skipped.
 */
export function readHistorySignals(raw: unknown): HistorySignal[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: HistorySignal[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const { code, category, severity } = item;
    if (typeof code !== 'string' || typeof category !== 'string' || typeof severity !== 'string') continue;
    const rule = findRuleByLegacySignalCode(code);
    if (!rule || rule.category !== category) continue;
    if (!SIGNAL_SEVERITIES.includes(severity as HistorySignalSeverity)) continue;
    out.push({ code, category: rule.category, severity: severity as HistorySignalSeverity });
  }
  return out;
}

/** Reads the stored failure state. Returns undefined when absent or unrecognized. */
export function readAuthenticationFailure(raw: unknown): AuthenticationFailureState | undefined {
  return typeof raw === 'string' && AUTHENTICATION_FAILURE_STATES.includes(raw as AuthenticationFailureState)
    ? (raw as AuthenticationFailureState)
    : undefined;
}
