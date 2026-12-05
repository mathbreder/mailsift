/**
 * Domain model for the security-analysis verdict — a dedicated risk
 * assessment, separate from the organizational classification's
 * categories/priority (`src/domain/email-classification.ts`).
 */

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

/**
 * Full security verdict for one email. `riskScore` and `detectedSignals`
 * always come from the deterministic detector
 * (`src/domain/security-signal-detector.ts`) — the AI never invents a
 * score, only confirms/adjusts `classification` and writes
 * `summary`/`reasons`.
 */
export interface SecurityVerdict {
  classification: SecurityClassification;
  /** 0-100, summed from detectedSignals' scoreImpact, capped. */
  riskScore: number;
  confidence: 'low' | 'medium' | 'high';
  summary: string;
  reasons: readonly string[];
  detectedSignals: readonly DetectedSignal[];
}
