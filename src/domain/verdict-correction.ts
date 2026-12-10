/**
 * User corrections of security verdicts (#35).
 *
 * A correction is a separate, append-only record that points at a stored verdict.
 * It never overwrites the verdict it corrects: the original classification stays
 * in the verdict history, and the effective classification is derived from the
 * latest correction when one exists. Recording the same correction again does not
 * add a second record.
 *
 * Pure: no storage and no Thunderbird API. Records hold only the verdict id, the
 * corrected classification and the time. No email text is stored.
 */

import { ALLOWED_SECURITY_CLASSIFICATIONS, type SecurityClassification } from './security-verdict.js';

export interface VerdictCorrection {
  readonly id: string;
  readonly verdictId: string;
  readonly correctedClassification: SecurityClassification;
  readonly reasonCode?: CorrectionReasonCode;
  readonly correctedAt: string;
  readonly source: 'user';
}

export interface CorrectionInput {
  readonly verdictId: string;
  readonly classification: SecurityClassification;
  readonly reasonCode?: CorrectionReasonCode;
}

export const CORRECTION_REASON_CODES = [
  'incorrect_classification',
  'legitimate_context',
  'missed_threat',
] as const;

export type CorrectionReasonCode = (typeof CORRECTION_REASON_CODES)[number];

export type CorrectionInputProblem =
  | 'not_an_object'
  | 'missing_verdict_id'
  | 'unknown_verdict'
  | 'invalid_classification'
  | 'invalid_reason';

export type CorrectionInputResult =
  | { readonly ok: true; readonly value: CorrectionInput }
  | { readonly ok: false; readonly problem: CorrectionInputProblem };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAllowedClassification(value: unknown): value is SecurityClassification {
  return typeof value === 'string' && (ALLOWED_SECURITY_CLASSIFICATIONS as readonly string[]).includes(value);
}

function isAllowedReason(value: unknown): value is CorrectionReasonCode {
  return typeof value === 'string' && (CORRECTION_REASON_CODES as readonly string[]).includes(value);
}

/**
 * Checks a correction request from the UI or the background script. Only the
 * verdict id, classification and optional reason code are read; free text is
 * never accepted or persisted.
 */
export function validateCorrectionInput(
  raw: unknown,
  knownVerdictIds: ReadonlySet<string>
): CorrectionInputResult {
  if (!isRecord(raw)) return { ok: false, problem: 'not_an_object' };
  const { verdictId, classification, reasonCode } = raw;
  if (typeof verdictId !== 'string' || verdictId.trim() === '') {
    return { ok: false, problem: 'missing_verdict_id' };
  }
  if (!knownVerdictIds.has(verdictId)) return { ok: false, problem: 'unknown_verdict' };
  if (!isAllowedClassification(classification)) return { ok: false, problem: 'invalid_classification' };
  if (reasonCode !== undefined && !isAllowedReason(reasonCode)) return { ok: false, problem: 'invalid_reason' };
  return {
    ok: true,
    value: {
      verdictId,
      classification,
      ...(reasonCode === undefined ? {} : { reasonCode }),
    },
  };
}

export interface ApplyCorrectionOutcome {
  readonly changed: boolean;
  readonly correction: VerdictCorrection;
  readonly corrections: readonly VerdictCorrection[];
}

/**
 * Appends a correction unless the latest correction for the same verdict already
 * has the same classification and reason, in which case the existing record is
 * returned and nothing changes. Reapplying a historical value after an
 * intervening change (e.g. A -> B -> A) appends a new correction so the
 * effective verdict updates while keeping the append-only history.
 */
export function applyCorrection(
  corrections: readonly VerdictCorrection[],
  input: CorrectionInput,
  correctedAt: string,
  makeId: () => string
): ApplyCorrectionOutcome {
  let latestForVerdict: VerdictCorrection | undefined;
  for (const correction of corrections) {
    if (correction.verdictId === input.verdictId) latestForVerdict = correction;
  }
  if (
    latestForVerdict &&
    latestForVerdict.correctedClassification === input.classification &&
    latestForVerdict.reasonCode === input.reasonCode
  ) {
    return { changed: false, correction: latestForVerdict, corrections: [...corrections] };
  }

  const correction: VerdictCorrection = {
    id: makeId(),
    verdictId: input.verdictId,
    correctedClassification: input.classification,
    ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
    correctedAt,
    source: 'user',
  };
  return { changed: true, correction, corrections: [...corrections, correction] };
}

/**
 * The classification to show for a verdict: the latest user correction when one
 * exists, otherwise the original. The original value is never changed.
 */
export function effectiveClassification(
  verdictId: string,
  original: SecurityClassification | undefined,
  corrections: readonly VerdictCorrection[]
): SecurityClassification | undefined {
  let latest: VerdictCorrection | undefined;
  for (const correction of corrections) {
    if (correction.verdictId === verdictId) latest = correction;
  }
  return latest?.correctedClassification ?? original;
}
