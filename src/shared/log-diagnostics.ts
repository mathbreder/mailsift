/**
 * Pure analysis of parsed log rows for the Logs tab: filters, grouping of
 * repeated errors, the diagnostic summary and the active/historical split.
 *
 * No storage, no DOM, no Thunderbird API, so every rule runs under Node.
 * Rows only carry the redacted message stored by the logger.
 */

import type { ParsedLogLine, ParsedSeverity, LogLevel } from './log-line.js';

export type LogRow = ParsedLogLine;

/**
 * An ERROR group whose last occurrence is at most this old is active even if
 * the user already marked it as resolved. Older groups stay active until they
 * are resolved, and become historical once resolved.
 */
export const ACTIVE_ERROR_WINDOW_MS = 15 * 60 * 1000;

/** Time ranges offered by the filter. `all` is handled separately. */
export const TIME_RANGE_MS = {
  'last-hour': 60 * 60 * 1000,
  'last-day': 24 * 60 * 60 * 1000,
} as const;

export type SeverityFilter = 'all' | LogLevel;
export type TimeRange = 'all' | keyof typeof TIME_RANGE_MS;

export interface LogFilter {
  severity: SeverityFilter;
  /** `all` or an exact component name. */
  component: string;
  range: TimeRange;
  /** Case-insensitive text matched against severity, component and message. */
  text: string;
}

/** One table line. Repeated ERROR rows with the same component and message are merged. */
export interface LogGroup {
  key: string;
  severity: ParsedSeverity;
  component: string;
  message: string;
  count: number;
  firstSeen: number | null;
  lastSeen: number | null;
}

/** A user mark that an error group was resolved at `resolvedAt` (epoch ms). */
export interface LogResolution {
  key: string;
  resolvedAt: number;
}

export interface DiagnosticSummary {
  total: number;
  bySeverity: Record<ParsedSeverity, number>;
  byComponent: Array<{ component: string; count: number }>;
  activeErrors: LogGroup[];
  historicalErrors: LogGroup[];
}

/** Identity of a repeated error: the same component and the same message. */
export function groupKey(component: string, message: string): string {
  return JSON.stringify([component, message]);
}

export function filterLogRows(rows: readonly LogRow[], filter: LogFilter, now: number): LogRow[] {
  const needle = filter.text.trim().toLowerCase();
  const span = filter.range === 'all' ? null : (TIME_RANGE_MS[filter.range] ?? null);
  return rows.filter((row) => {
    if (filter.severity !== 'all' && row.severity !== filter.severity) return false;
    if (filter.component !== 'all' && row.component !== filter.component) return false;
    if (span !== null && (row.time === null || now - row.time > span)) return false;
    if (needle !== '' && !`${row.severity} ${row.component} ${row.message}`.toLowerCase().includes(needle)) {
      return false;
    }
    return true;
  });
}

function maxTime(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/**
 * Merges ERROR rows with the same component and message into one group with a
 * count and the last occurrence. Other rows stay one group each. Groups keep
 * the order of their last occurrence (oldest first, like the raw log).
 */
export function groupLogRows(rows: readonly LogRow[]): LogGroup[] {
  const entries: Array<{ group: LogGroup; lastIndex: number }> = [];
  const errorEntries = new Map<string, { group: LogGroup; lastIndex: number }>();

  rows.forEach((row, index) => {
    const key = groupKey(row.component, row.message);
    if (row.severity !== 'ERROR') {
      entries.push({
        group: {
          key,
          severity: row.severity,
          component: row.component,
          message: row.message,
          count: 1,
          firstSeen: row.time,
          lastSeen: row.time,
        },
        lastIndex: index,
      });
      return;
    }
    const existing = errorEntries.get(key);
    if (existing) {
      existing.group.count += 1;
      existing.group.lastSeen = maxTime(existing.group.lastSeen, row.time);
      existing.lastIndex = index;
      return;
    }
    const entry = {
      group: {
        key,
        severity: 'ERROR' as const,
        component: row.component,
        message: row.message,
        count: 1,
        firstSeen: row.time,
        lastSeen: row.time,
      },
      lastIndex: index,
    };
    errorEntries.set(key, entry);
    entries.push(entry);
  });

  return entries
    .sort((a, b) => a.lastIndex - b.lastIndex)
    .map((entry) => entry.group);
}

function isResolved(group: LogGroup, resolvedAt: ReadonlyMap<string, number>): boolean {
  const mark = resolvedAt.get(group.key);
  return mark !== undefined && group.lastSeen !== null && group.lastSeen <= mark;
}

/**
 * Active error rule: an ERROR group is active when its last occurrence is
 * within `ACTIVE_ERROR_WINDOW_MS` of `now`, or when it has not been resolved.
 * A resolution covers occurrences up to its mark, so an error that happens
 * again after being resolved is active again. Everything else is historical.
 */
export function isActiveError(
  group: LogGroup,
  now: number,
  resolvedAt: ReadonlyMap<string, number>
): boolean {
  if (group.severity !== 'ERROR') return false;
  if (group.lastSeen !== null && now - group.lastSeen <= ACTIVE_ERROR_WINDOW_MS) return true;
  return !isResolved(group, resolvedAt);
}

function byMostRecent(a: LogGroup, b: LogGroup): number {
  return (b.lastSeen ?? 0) - (a.lastSeen ?? 0);
}

export function summarizeDiagnostics(
  rows: readonly LogRow[],
  now: number,
  resolvedAt: ReadonlyMap<string, number>
): DiagnosticSummary {
  const bySeverity: Record<ParsedSeverity, number> = { INFO: 0, WARN: 0, ERROR: 0, UNKNOWN: 0 };
  const components = new Map<string, number>();
  for (const row of rows) {
    bySeverity[row.severity] += 1;
    components.set(row.component, (components.get(row.component) ?? 0) + 1);
  }

  const activeErrors: LogGroup[] = [];
  const historicalErrors: LogGroup[] = [];
  for (const group of groupLogRows(rows)) {
    if (group.severity !== 'ERROR') continue;
    (isActiveError(group, now, resolvedAt) ? activeErrors : historicalErrors).push(group);
  }

  const byComponent = [...components.entries()]
    .map(([component, count]) => ({ component, count }))
    .sort((a, b) => b.count - a.count || a.component.localeCompare(b.component));

  return {
    total: rows.length,
    bySeverity,
    byComponent,
    activeErrors: activeErrors.sort(byMostRecent),
    historicalErrors: historicalErrors.sort(byMostRecent),
  };
}

/** Distinct component names, sorted, for the component filter. */
export function listComponents(rows: readonly LogRow[]): string[] {
  return [...new Set(rows.map((row) => row.component))].sort((a, b) => a.localeCompare(b));
}

/**
 * Reads stored resolution marks. Entries that are not objects with a string
 * key and a finite `resolvedAt` are dropped, so corrupt storage cannot break
 * the tab.
 */
export function parseLogResolutions(raw: unknown): LogResolution[] {
  if (!Array.isArray(raw)) return [];
  const out: LogResolution[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { key, resolvedAt } = item as Record<string, unknown>;
    if (typeof key !== 'string' || typeof resolvedAt !== 'number' || !Number.isFinite(resolvedAt)) {
      continue;
    }
    out.push({ key, resolvedAt });
  }
  return out;
}

/** Map from group key to resolution time, for the rules above. */
export function toResolutionMap(records: readonly LogResolution[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const record of records) {
    map.set(record.key, record.resolvedAt);
  }
  return map;
}
