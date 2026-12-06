/**
 * Pure view model for the history table: status columns, sorting, filters,
 * pagination, row selection and removal confirmation.
 *
 * No DOM access and no Thunderbird API, so the logic runs under Node in the
 * test suite. Only the analysis fields already stored in history are read.
 * Email bodies, prompts and raw AI responses never reach this module.
 *
 * Security labels reuse the Portuguese names already shown in the Configurações
 * tab. The status labels (Falhou, Sem análise, Classificada, Sem classificação)
 * are new in MS-26 and are listed in docs/wiki/ui/popup.md.
 */

import { ALLOWED_SECURITY_CLASSIFICATIONS, type SecurityClassification } from '../../domain/security-verdict.js';
import { latestEntry, toHistoryTableRow, type HistoryTableGroup, type HistoryTableRow } from './history-table.js';
import { injectionStateOf, type InjectionState } from './injection-state.js';
import type { TrustFlagIndex } from '../../domain/sender-profile.js';

/** Rows shown per page. The rest of the history is reachable through the pager. */
export const HISTORY_PAGE_SIZE = 25;

export const SECURITY_CLASSIFICATION_LABELS: Readonly<Record<SecurityClassification, string>> = {
  trusted: 'Confiável',
  probably_safe: 'Provavelmente seguro',
  suspicious: 'Suspeito',
  possible_phishing: 'Possível phishing',
  spam: 'Spam',
  needs_manual_review: 'Precisa revisão manual',
};

export type AnalysisStatus = 'classified' | 'failed' | 'none';

export const SECURITY_STATUS_LABELS: Readonly<Record<Exclude<AnalysisStatus, 'classified'>, string>> = {
  failed: 'Falhou',
  none: 'Sem análise',
};

export const ORGANIZATIONAL_STATUS_LABELS: Readonly<Record<AnalysisStatus, string>> = {
  classified: 'Classificada',
  failed: 'Falhou',
  none: 'Sem classificação',
};

/** Status columns and the values the sorting and filters read. */
export interface HistoryStatus {
  securityStatus: AnalysisStatus;
  /** Raw security classification; empty unless `securityStatus` is `classified`. */
  securityClassification: string;
  /** Risk score of the latest successful security analysis, or null. */
  riskScore: number | null;
  organizationalStatus: AnalysisStatus;
  /** Categories of the latest organizational classification, comma-separated. */
  organizationalCategories: string;
  /** Prompt-injection state: blocked, analysed with a caveat, or none. */
  injectionState: InjectionState;
}

/** One row of the history table: the compact row plus its status columns. */
export type HistoryRecord = HistoryTableRow & HistoryStatus;

function listOf<T>(value: readonly T[] | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

/** Derives the status columns from the latest entry of each history type. */
export function toHistoryStatus(group: HistoryTableGroup): HistoryStatus {
  const latestSecurity = latestEntry(listOf(group.securityEntries));
  const latestOrg = latestEntry(listOf(group.orgEntries));

  let securityStatus: AnalysisStatus = 'none';
  let securityClassification = '';
  let riskScore: number | null = null;
  if (latestSecurity) {
    if (latestSecurity.success && typeof latestSecurity.classification === 'string' && latestSecurity.classification !== '') {
      securityStatus = 'classified';
      securityClassification = latestSecurity.classification;
      if (typeof latestSecurity.riskScore === 'number' && Number.isFinite(latestSecurity.riskScore)) {
        riskScore = latestSecurity.riskScore;
      }
    } else {
      securityStatus = 'failed';
    }
  }

  let organizationalStatus: AnalysisStatus = 'none';
  let organizationalCategories = '';
  if (latestOrg) {
    if (latestOrg.success) {
      organizationalStatus = 'classified';
      organizationalCategories = listOf(latestOrg.categories)
        .filter((category): category is string => typeof category === 'string' && category !== '')
        .join(', ');
    } else {
      organizationalStatus = 'failed';
    }
  }

  return {
    securityStatus,
    securityClassification,
    riskScore,
    organizationalStatus,
    organizationalCategories,
    injectionState: injectionStateOf(latestOrg, latestSecurity),
  };
}

/** Builds the table record of one email: the compact row plus its status columns. */
export function buildHistoryRecord(group: HistoryTableGroup, addressTrust?: TrustFlagIndex): HistoryRecord {
  return { ...toHistoryTableRow(group, addressTrust), ...toHistoryStatus(group) };
}

/** Text of the security status cell: the classification label, or the status label. */
export function securityStatusText(record: Pick<HistoryRecord, 'securityStatus' | 'securityClassification'>): string {
  if (record.securityStatus === 'classified') {
    const label = (SECURITY_CLASSIFICATION_LABELS as Record<string, string>)[record.securityClassification];
    return label ?? record.securityClassification;
  }
  return SECURITY_STATUS_LABELS[record.securityStatus];
}

/** Text of the organizational status cell: the categories, or the status label. */
export function organizationalStatusText(
  record: Pick<HistoryRecord, 'organizationalStatus' | 'organizationalCategories'>
): string {
  if (record.organizationalStatus === 'classified' && record.organizationalCategories !== '') {
    return record.organizationalCategories;
  }
  return ORGANIZATIONAL_STATUS_LABELS[record.organizationalStatus];
}


export type SecurityFilter = 'all' | 'failed' | 'none' | SecurityClassification;
export type OrganizationalFilter = 'all' | AnalysisStatus;

export interface HistoryFilters {
  security: SecurityFilter;
  organizational: OrganizationalFilter;
}

export const DEFAULT_FILTERS: HistoryFilters = { security: 'all', organizational: 'all' };

export interface FilterOption<T extends string> {
  value: T;
  label: string;
}

export const SECURITY_FILTER_OPTIONS: readonly FilterOption<SecurityFilter>[] = [
  { value: 'all', label: 'Todos os status de segurança' },
  ...ALLOWED_SECURITY_CLASSIFICATIONS.map((value) => ({
    value,
    label: SECURITY_CLASSIFICATION_LABELS[value],
  })),
  { value: 'failed', label: SECURITY_STATUS_LABELS.failed },
  { value: 'none', label: SECURITY_STATUS_LABELS.none },
];

export const ORGANIZATIONAL_FILTER_OPTIONS: readonly FilterOption<OrganizationalFilter>[] = [
  { value: 'all', label: 'Todos os status organizacionais' },
  { value: 'classified', label: ORGANIZATIONAL_STATUS_LABELS.classified },
  { value: 'failed', label: ORGANIZATIONAL_STATUS_LABELS.failed },
  { value: 'none', label: ORGANIZATIONAL_STATUS_LABELS.none },
];

function matchesSecurity(record: HistoryStatus, filter: SecurityFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'failed' || filter === 'none') return record.securityStatus === filter;
  return record.securityStatus === 'classified' && record.securityClassification === filter;
}

/** Keeps the records matching both status filters. Order is preserved. */
export function filterHistoryByStatus<T extends HistoryStatus>(rows: readonly T[], filters: HistoryFilters): T[] {
  return rows.filter(
    (row) =>
      matchesSecurity(row, filters.security) &&
      (filters.organizational === 'all' || row.organizationalStatus === filters.organizational)
  );
}


export type SortKey = 'date' | 'subject' | 'risk';
export type SortDirection = 'asc' | 'desc';

export interface HistorySort {
  key: SortKey;
  direction: SortDirection;
}

export const DEFAULT_SORT: HistorySort = { key: 'date', direction: 'desc' };

export type SortableRecord = Pick<HistoryRecord, 'key' | 'timestamp' | 'subject' | 'riskScore'>;

/**
 * Sorts by the chosen column. Records without a value for that column
 * (unreadable date, no security score) always go last, in both directions.
 * Ties fall back to the key, so the order is stable across re-renders.
 */
export function sortHistoryRows<T extends SortableRecord>(rows: readonly T[], sort: HistorySort): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1;

  function compare(a: T, b: T): number {
    if (sort.key === 'subject') {
      return sign * a.subject.localeCompare(b.subject, 'pt-BR', { sensitivity: 'base' });
    }
    const left = sort.key === 'date' ? timeOf(a.timestamp) : a.riskScore;
    const right = sort.key === 'date' ? timeOf(b.timestamp) : b.riskScore;
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return sign * (left - right);
  }

  return [...rows].sort((a, b) => {
    const diff = compare(a, b);
    if (diff !== 0) return diff;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

function timeOf(timestamp: string): number | null {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) ? time : null;
}

/**
 * Next sort state after a click on a column. A new column starts with the
 * direction that reads best for it (newest and highest risk first, A to Z for
 * the subject). Clicking the active column flips the direction.
 */
export function nextSort(current: HistorySort, key: SortKey): HistorySort {
  if (current.key === key) {
    return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { key, direction: key === 'subject' ? 'asc' : 'desc' };
}


export interface HistoryPage<T> {
  items: T[];
  /** The page actually shown: the requested one, clamped to the valid range. */
  page: number;
  pageCount: number;
  total: number;
}

/**
 * Returns one page of rows. A page below 1 or not a number becomes page 1; a
 * page past the end becomes the last page. An empty list is page 1 of 1.
 */
export function paginateRows<T>(rows: readonly T[], requestedPage: number, pageSize = HISTORY_PAGE_SIZE): HistoryPage<T> {
  const size = Math.max(1, Math.floor(pageSize));
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const requested = Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1;
  const page = Math.min(Math.max(1, requested), pageCount);
  const start = (page - 1) * size;
  return { items: rows.slice(start, start + size), page, pageCount, total };
}


/** Adds the key when absent, removes it when present. Returns a new set. */
export function toggleKey(selected: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(selected);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

/** Selects or clears every key of the page, leaving the other keys as they are. */
export function setPageSelected(selected: ReadonlySet<string>, pageKeys: readonly string[], select: boolean): Set<string> {
  const next = new Set(selected);
  for (const key of pageKeys) {
    if (select) {
      next.add(key);
    } else {
      next.delete(key);
    }
  }
  return next;
}

export type PageSelectionState = 'none' | 'some' | 'all';

/** State of the page's select-all checkbox. An empty page is 'none'. */
export function pageSelectionState(selected: ReadonlySet<string>, pageKeys: readonly string[]): PageSelectionState {
  if (pageKeys.length === 0) return 'none';
  const count = pageKeys.filter((key) => selected.has(key)).length;
  if (count === 0) return 'none';
  return count === pageKeys.length ? 'all' : 'some';
}

/** Drops the selected keys that no longer exist in the history. */
export function pruneSelection(selected: ReadonlySet<string>, validKeys: ReadonlySet<string>): Set<string> {
  return new Set([...selected].filter((key) => validKeys.has(key)));
}


export type RemovalKind = 'one' | 'selected' | 'all';

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * Confirmation text for a removal. Every removal names what will be lost and
 * says it cannot be undone. Bulk removal always carries the count.
 */
export function removalConfirmationText(kind: RemovalKind, count: number): string {
  if (kind === 'one') {
    return 'Remover esta análise do histórico? Esta ação não pode ser desfeita.';
  }
  if (kind === 'selected') {
    return `Remover ${plural(count, 'análise selecionada', 'análises selecionadas')} do histórico? Esta ação não pode ser desfeita.`;
  }
  return `Apagar todo o histórico (${plural(count, 'análise', 'análises')})? Esta ação não pode ser desfeita.`;
}

/**
 * Runs `run` only when the user confirms. Returns whether it ran. The confirm
 * function is injected (window.confirm in the popup) so the rule is testable.
 */
export async function runAfterConfirmation(options: {
  message: string;
  confirm: (message: string) => boolean;
  run: () => Promise<void>;
}): Promise<boolean> {
  if (!options.confirm(options.message)) return false;
  await options.run();
  return true;
}
