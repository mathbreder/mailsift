/**
 * Domain model for the security-analysis verdict — a dedicated risk
 * assessment, separate from the organizational classification's
 * categories/priority (`src/domain/email-classification.ts`).
 */

import type { AnalysisConfidence, AnalysisCoverage } from './analysis-coverage.js';

export type SecurityClassification =
  | 'trusted'
  | 'probably_safe'
  | 'suspicious'
  | 'possible_phishing'
  | 'spam'
  | 'needs_manual_review';

export const ALLOWED_SECURITY_CLASSIFICATIONS: readonly SecurityClassification[] = [
  'trusted',
  'probably_safe',
  'suspicious',
  'possible_phishing',
  'spam',
  'needs_manual_review',
];

/**
 * Where one occurrence of a signal came from. `index` points into the input
 * list of the source (links or attachment names) and never carries its text.
 */
export interface SignalOccurrence {
  source: 'sender' | 'link' | 'attachment' | 'message';
  index: number;
}

/**
 * Occurrences folded into one signal. `count` is the number of repeated
 * occurrences with the same correlation key; `sample` keeps the first few.
 */
export interface SignalOccurrences {
  count: number;
  sample: SignalOccurrence[];
}

/** A single deterministic signal that contributed to the risk score. */
export interface DetectedSignal {
  code: string;
  label: string;
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  scoreImpact: number;
  explanation: string;
  /** Present on signals that went through correlation (see `security-evidence/correlation.ts`). */
  occurrences?: SignalOccurrences;
}

/** Why the AI complement did not contribute to a verdict (MS-17). */
export type AiUnavailableReason =
  | 'ai_unavailable'
  | 'ai_timeout'
  | 'ai_contract_error'
  | 'ai_unsupported_explanation';

/** Why the AI was not consulted at all (MS-17). */
export type AiSkipReason = 'disabled' | 'primary_content_unavailable';

/**
 * Outcome of the optional AI complement. `applied` means the candidate passed
 * contract and grounding validation; only explicit production mode can
 * integrate it into `classification`.
 */
export type AiComplementStatus =
  | { state: 'applied' }
  | { state: 'skipped'; reason: AiSkipReason }
  | { state: 'unavailable'; reason: AiUnavailableReason };

/**
 * Full security verdict for one email. `riskScore` and `detectedSignals`
 * always come from the deterministic detector
 * (`src/domain/security-signal-detector.ts`) — the AI never invents a
 * score. Outside production, `classification` remains deterministic and a
 * validated candidate is separate. In production the candidate can only
 * raise the classification within the existing evidence policy.
 */
export interface SecurityVerdict {
  classification: SecurityClassification;
  /** Validated AI candidate shown separately from the effective deterministic result outside production. */
  aiRecommendation?: SecurityClassification;
  rolloutMode?: 'shadow' | 'comparison' | 'advisory' | 'production';
  /** Classification computed from signals, score and coverage alone (MS-17). */
  deterministicClassification: SecurityClassification;
  /** Whether the AI complement was applied, skipped or unavailable (MS-17). */
  aiStatus: AiComplementStatus;
  /** 0-100, summed from detectedSignals' scoreImpact, capped. */
  riskScore: number;
  /** Deterministic reading of the analysis, from `coverage` alone. Shown as "Confiança da análise". */
  confidence: 'low' | 'medium' | 'high';
  /**
   * Model self-report (#93). Uncalibrated and not used by any policy. Present
   * only when the AI complement was applied, and never shown as the analysis
   * confidence.
   */
  modelConfidence?: 'low' | 'medium' | 'high';
  /**
   * Deterministic reading of `coverage` (MS-16). Optional: verdicts and history
   * records saved before MS-16 do not carry it.
   */
  analysisConfidence?: AnalysisConfidence;
  /** How much of the analysis was possible (MS-16). Optional for older records. */
  coverage?: AnalysisCoverage;
  /** Rendered by the application from the classification, never model text (#92). */
  summary: string;
  /** Deterministic labels and application-rendered templates only (#92). */
  reasons: readonly string[];
  /** Validated AI observations as codes and evidence ids, no text (#92). Absent when none applied. */
  groundedObservations?: readonly { reasonCode: string; evidenceIds: readonly string[] }[];
  detectedSignals: readonly DetectedSignal[];
}
