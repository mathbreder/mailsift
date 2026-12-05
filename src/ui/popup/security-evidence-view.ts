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

/** The stored fields the evidence view reads. Typed as unknown: storage may be stale or malformed. */
export interface StoredEvidenceFields {
  coverage?: unknown;
  analysisConfidence?: unknown;
}

export interface EvidenceView {
  authentication: string;
  links: string;
  attachments: string;
  coverageLevel: string;
  analysisConfidence: string;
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
