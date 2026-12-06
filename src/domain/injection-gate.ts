/**
 * Prompt-injection gate: maps the detector's numeric score to a decision.
 *
 * The bands follow the security model in `CLAUDE.md`: injection scores of 30
 * (medium) or 60 (high) block classification entirely, and low-severity
 * matches proceed with a warning. A score of 0 is the normal flow.
 *
 * SECURITY: pure and without dependencies. A score that is not a finite,
 * non-negative number fails closed to `block`.
 */

/** Score at which an injection attempt is `medium` severity and blocks the analysis. */
export const INJECTION_MEDIUM_SCORE = 30;

/** Score at which an injection attempt is `high` severity. Blocks like the medium band. */
export const INJECTION_HIGH_SCORE = 60;

/** Decision of the gate for one message. */
export type InjectionGateDecision = 'normal' | 'warn' | 'block';

/**
 * Decides what the pipeline may do for an injection score.
 *
 * - `0`: `normal`, full analysis, AI allowed.
 * - `1` to `29`: `warn`, full analysis, AI allowed, a warning is recorded.
 * - `30` or more: `block`, no signal collection, no AI, no tags, no verdict.
 * - Missing, negative, `NaN`, infinite or non-numeric: `block` (fail closed).
 */
export function injectionGate(score: unknown): InjectionGateDecision {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) {
    return 'block';
  }
  if (score >= INJECTION_MEDIUM_SCORE) {
    return 'block';
  }
  if (score > 0) {
    return 'warn';
  }
  return 'normal';
}
