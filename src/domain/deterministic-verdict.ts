/**
 * Deterministic verdict and the AI complement policy (MS-17).
 *
 * `deterministicClassificationOf` produces a complete classification from
 * the signals, the score, the coverage and the injection check alone. It does
 * not depend on any AI output, so the verdict exists when the AI is disabled,
 * slow, failing or returning a malformed contract.
 *
 * `mergeAiProposal` takes the AI's proposed classification as optional
 * input. It can raise the deterministic result, never lower it, and only up
 * to what `constrainClassification` allows for the same evidence. A proposed
 * `spam` without evidence at or above `ESCALATION_SCORE_FLOOR` is ignored.
 *
 * Malformed input fails closed to `needs_manual_review`.
 *
 * SECURITY: holds no email text. Reasons are fixed labels from the detector,
 * and no prompt or raw AI response is read or written here.
 */

import { readCoverageLevel, type AnalysisCoverage } from './analysis-coverage.js';
import { constrainClassification, ESCALATION_SCORE_FLOOR } from './security-signal-detector.js';
import {
  ALLOWED_SECURITY_CLASSIFICATIONS,
  type AiComplementStatus,
  type DetectedSignal,
  type SecurityClassification,
} from './security-verdict.js';

/**
 * Provisional, like the other thresholds in `verdict-policy.md`: the score at
 * which the deterministic verdict becomes `possible_phishing`. Not calibrated
 * on a labelled corpus.
 */
export const POSSIBLE_PHISHING_SCORE_FLOOR = 61;

/** Everything the deterministic verdict needs. None of it comes from the AI. */
export interface DeterministicEvidence {
  riskScore: number;
  signals: readonly DetectedSignal[];
  coverage: AnalysisCoverage;
  injectionDetected: boolean;
}

const SEVERITY_RANK: Record<SecurityClassification, number> = {
  trusted: 0,
  probably_safe: 1,
  needs_manual_review: 2,
  spam: 3,
  suspicious: 4,
  possible_phishing: 5,
};

const DETERMINISTIC_SUMMARIES: Record<SecurityClassification, string> = {
  trusted: 'Remetente marcado como confiável pelo usuário, sem sinais de risco determinísticos.',
  probably_safe: 'Nenhum sinal de risco determinístico relevante foi encontrado.',
  needs_manual_review: 'A análise não foi conclusiva; revise a mensagem manualmente.',
  suspicious: 'Sinais determinísticos de risco foram encontrados; a mensagem merece atenção.',
  possible_phishing: 'Sinais determinísticos fortes indicam possível phishing.',
  spam: 'Os sinais indicam conteúdo típico de spam.',
};

const AI_STATUS_NOTES = {
  disabled: 'IA desativada nas configurações: veredito apenas determinístico.',
  injection: 'IA não consultada: tentativa de injeção de prompt detectada no conteúdo.',
  ai_unavailable: 'IA indisponível: veredito apenas determinístico.',
  ai_timeout: 'IA não respondeu no prazo: veredito apenas determinístico.',
  ai_contract_error: 'Resposta da IA fora do contrato: veredito apenas determinístico.',
} as const;

/** Type guard for the closed set of security classifications. */
export function isSecurityClassification(value: unknown): value is SecurityClassification {
  return typeof value === 'string' && (ALLOWED_SECURITY_CLASSIFICATIONS as readonly string[]).includes(value);
}

function isValidScore(riskScore: number): boolean {
  return Number.isFinite(riskScore) && riskScore >= 0 && riskScore <= 100;
}

function hasCriticalSignal(signals: readonly DetectedSignal[]): boolean {
  return signals.some((signal) => signal.severity === 'critical');
}

/**
 * Classification from deterministic evidence alone.
 *
 * 1. Malformed score or signal list: `needs_manual_review`.
 * 2. Score at or above `POSSIBLE_PHISHING_SCORE_FLOOR`: `possible_phishing`.
 * 3. Score at or above `ESCALATION_SCORE_FLOOR`, or any critical signal:
 *    `suspicious`. A critical signal is never reported as safe.
 * 4. Injection attempt in the content: `needs_manual_review`.
 * 5. User trust mark (`known_trusted_sender`) and no critical evidence: `trusted`.
 * 6. Unknown coverage: `needs_manual_review`, since silence is not safety.
 * 7. Otherwise: `probably_safe`.
 */
export function deterministicClassificationOf(evidence: DeterministicEvidence): SecurityClassification {
  const { riskScore, signals, coverage, injectionDetected } = evidence;
  if (!isValidScore(riskScore) || !Array.isArray(signals)) {
    return 'needs_manual_review';
  }
  if (riskScore >= POSSIBLE_PHISHING_SCORE_FLOOR) {
    return 'possible_phishing';
  }
  if (riskScore >= ESCALATION_SCORE_FLOOR || hasCriticalSignal(signals)) {
    return 'suspicious';
  }
  if (injectionDetected) {
    return 'needs_manual_review';
  }
  if (signals.some((signal) => signal.code === 'known_trusted_sender')) {
    return 'trusted';
  }
  if (readCoverageLevel(coverage) === 'unknown') {
    return 'needs_manual_review';
  }
  return 'probably_safe';
}

/**
 * Merges the AI's proposed classification into the deterministic one.
 *
 * The result is never below `deterministic`. A proposal above it is accepted
 * only after `constrainClassification` has applied the same rules as before
 * MS-17. Any value outside the closed set is ignored.
 */
export function mergeAiProposal(
  deterministic: SecurityClassification,
  proposal: unknown,
  evidence: DeterministicEvidence
): SecurityClassification {
  const { riskScore, signals, coverage } = evidence;
  if (!isSecurityClassification(proposal) || !isValidScore(riskScore) || !Array.isArray(signals)) {
    return deterministic;
  }
  if (proposal === 'spam' && riskScore < ESCALATION_SCORE_FLOOR) {
    return deterministic;
  }

  const constrained = constrainClassification(proposal, riskScore, signals, coverage)
    .classification as SecurityClassification;
  const winner = SEVERITY_RANK[constrained] > SEVERITY_RANK[deterministic] ? constrained : deterministic;
  return constrainClassification(winner, riskScore, signals, coverage).classification as SecurityClassification;
}

/** Fixed Portuguese summary for a verdict with no usable AI text. */
export function deterministicSummary(classification: SecurityClassification): string {
  return DETERMINISTIC_SUMMARIES[classification];
}

/**
 * Reasons for a verdict built without the AI: the detector's fixed labels
 * (unique, in detection order), plus notes for coverage and injection. Signal
 * explanations are not used, because they may contain text from the email.
 */
export function deterministicReasons(evidence: DeterministicEvidence): string[] {
  const reasons: string[] = [];
  if (Array.isArray(evidence.signals)) {
    for (const signal of evidence.signals) {
      if (typeof signal.label === 'string' && !reasons.includes(signal.label)) {
        reasons.push(signal.label);
      }
    }
  }
  if (readCoverageLevel(evidence.coverage) === 'unknown') {
    reasons.push('Autenticação do remetente não verificável.');
  }
  if (evidence.injectionDetected) {
    reasons.push('Tentativa de injeção de prompt detectada no conteúdo.');
  }
  return reasons;
}

/** User-facing note for an AI status other than `applied`, or `undefined` when the AI was applied. */
export function aiStatusNote(status: AiComplementStatus): string | undefined {
  if (status.state === 'applied') return undefined;
  if (status.state === 'skipped') {
    return status.reason === 'disabled' ? AI_STATUS_NOTES.disabled : AI_STATUS_NOTES.injection;
  }
  return AI_STATUS_NOTES[status.reason];
}
