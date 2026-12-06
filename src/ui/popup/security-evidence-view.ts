/**
 * Presentation rules for the structured security evidence in the expanded
 * history row: authentication, links, attachments, and analysis coverage and
 * confidence.
 *
 * Pure: no DOM and no Thunderbird API, so the rules run under Node in the test
 * suite. Only fields already stored in the security history are read. The
 * verdict is never recalculated here. A value that is missing or malformed is
 * shown as EVIDENCE_NOT_RECORDED_TEXT, never guessed.
 */

import type {
  AnalysisConfidence,
  AuthenticationCoverage,
  CoverageLevel,
} from '../../domain/analysis-coverage.js';
import {
  readAuthenticationFailure,
  readHistorySignals,
  SIGNAL_CATEGORIES,
  type AuthenticationFailureState,
  type HistorySignalSeverity,
} from '../../domain/security-history-evidence.js';
import type { SecurityRuleCategory } from '../../domain/security-evidence/rule-registry.js';

export const EVIDENCE_NOT_RECORDED_TEXT = 'Não registrado no histórico';

export const AUTHENTICATION_EVIDENCE_LABELS: Readonly<Record<AuthenticationCoverage, string>> = {
  verified: 'Verificada',
  unverified: 'Não verificada',
};

export const COVERAGE_LEVEL_LABELS: Readonly<Record<CoverageLevel, string>> = {
  complete: 'Completa',
  partial: 'Parcial',
  unknown: 'Desconhecida',
};

export const ANALYSIS_CONFIDENCE_LABELS: Readonly<Record<AnalysisConfidence, string>> = {
  high: 'Alta',
  medium: 'Média',
  low: 'Baixa',
};

export const AUTHENTICATION_FAILURE_LABELS: Readonly<Record<AuthenticationFailureState, string>> = {
  failed: 'Falha de autenticação detectada',
  not_detected: 'Nenhuma falha detectada',
  unknown: 'Desconhecido: autenticação não verificável',
};

export const SIGNAL_CATEGORY_LABELS: Readonly<Record<SecurityRuleCategory, string>> = {
  auth: 'Autenticação',
  domain: 'Domínio',
  sender: 'Remetente',
  link: 'Link',
  attachment: 'Anexo',
  content: 'Conteúdo',
  history: 'Histórico do remetente',
  composite: 'Combinado',
};

export const SIGNAL_SEVERITY_LABELS: Readonly<Record<HistorySignalSeverity, string>> = {
  info: 'informativo',
  low: 'baixa',
  medium: 'média',
  high: 'alta',
  critical: 'crítica',
};

export const NO_SIGNALS_TEXT = 'Nenhum sinal detectado';

/** The stored fields the evidence view reads. Typed as unknown: storage may be stale or malformed. */
export interface StoredEvidenceFields {
  coverage?: unknown;
  analysisConfidence?: unknown;
  signals?: unknown;
  authenticationFailure?: unknown;
}

/** One category line: how many signals, and the codes with their severity. */
export interface SignalGroupView {
  category: SecurityRuleCategory;
  label: string;
  count: number;
  items: ReadonlyArray<{ code: string; severity: string }>;
}

export interface EvidenceView {
  authentication: string;
  links: string;
  attachments: string;
  coverageLevel: string;
  analysisConfidence: string;
}

export interface SignalEvidenceView {
  authenticationFailure: string;
  signalGroups: SignalGroupView[] | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function labelOf<T extends string>(raw: unknown, labels: Readonly<Record<T, string>>): string {
  if (typeof raw !== 'string' || !Object.prototype.hasOwnProperty.call(labels, raw)) {
    return EVIDENCE_NOT_RECORDED_TEXT;
  }
  return labels[raw as T];
}

interface CountPair {
  total: number;
  done: number;
}

/** Reads `{ total, <doneKey> }`. Returns undefined unless both are counts and done <= total. */
function readCountPair(raw: unknown, doneKey: 'analyzed' | 'inspected'): CountPair | undefined {
  if (!isRecord(raw)) return undefined;
  const total = raw.total;
  const done = raw[doneKey];
  if (!isCount(total) || !isCount(done) || done > total) return undefined;
  return { total, done };
}

function linksText(pair: CountPair): string {
  const noun = pair.total === 1 ? 'link' : 'links';
  return `${pair.total} ${noun} no total · ${pair.done} analisado${pair.done === 1 ? '' : 's'}`;
}

function attachmentsText(pair: CountPair): string {
  const noun = pair.total === 1 ? 'anexo' : 'anexos';
  return `${pair.total} ${noun} · ${pair.done} inspecionado${pair.done === 1 ? '' : 's'} só pelo nome`;
}

/**
 * Builds the display text of each evidence field. Each field falls back on its
 * own, so a valid authentication value is still shown when the link counts are
 * malformed.
 */
export function buildEvidenceView(entry: StoredEvidenceFields): EvidenceView {
  const coverage = isRecord(entry.coverage) ? entry.coverage : undefined;
  const links = readCountPair(coverage?.links, 'analyzed');
  const attachments = readCountPair(coverage?.attachments, 'inspected');

  return {
    authentication: labelOf(coverage?.authentication, AUTHENTICATION_EVIDENCE_LABELS),
    links: links ? linksText(links) : EVIDENCE_NOT_RECORDED_TEXT,
    attachments: attachments ? attachmentsText(attachments) : EVIDENCE_NOT_RECORDED_TEXT,
    coverageLevel: labelOf(coverage?.level, COVERAGE_LEVEL_LABELS),
    analysisConfidence: labelOf(entry.analysisConfidence, ANALYSIS_CONFIDENCE_LABELS),
  };
}

/** Display data for the stored signals and authentication failure state (#76). */
export function buildSignalEvidenceView(entry: StoredEvidenceFields): SignalEvidenceView {
  return {
    authenticationFailure: failureText(entry.authenticationFailure),
    signalGroups: buildSignalGroups(entry.signals),
  };
}

function failureText(raw: unknown): string {
  const state = readAuthenticationFailure(raw);
  return state ? AUTHENTICATION_FAILURE_LABELS[state] : EVIDENCE_NOT_RECORDED_TEXT;
}

/**
 * Groups stored signals by category, in a fixed category order. Returns
 * undefined when the entry has no recorded signals field (older entry), and an
 * empty list when the field is present and no signal was detected.
 */
function buildSignalGroups(raw: unknown): SignalGroupView[] | undefined {
  const signals = readHistorySignals(raw);
  if (!signals) return undefined;
  const groups: SignalGroupView[] = [];
  for (const category of SIGNAL_CATEGORIES) {
    const items = signals
      .filter((signal) => signal.category === category)
      .map((signal) => ({ code: signal.code, severity: SIGNAL_SEVERITY_LABELS[signal.severity] }));
    if (items.length > 0) {
      groups.push({ category, label: SIGNAL_CATEGORY_LABELS[category], count: items.length, items });
    }
  }
  return groups;
}
