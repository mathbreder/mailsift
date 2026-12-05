import { describe, expect, it } from 'vitest';
import {
  ACTIVE_ERROR_WINDOW_MS,
  TIME_RANGE_MS,
  filterLogRows,
  groupLogRows,
  groupKey,
  isActiveError,
  listComponents,
  parseLogResolutions,
  summarizeDiagnostics,
  toResolutionMap,
  type LogFilter,
  type LogRow,
} from '../../src/shared/log-diagnostics';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const MINUTE = 60 * 1000;

function row(overrides: Partial<LogRow> & Pick<LogRow, 'severity' | 'message'>): LogRow {
  return { time: NOW, component: 'ai', ...overrides };
}

const ALL_FILTER: LogFilter = { severity: 'all', component: 'all', range: 'all', text: '' };

describe('ACTIVE_ERROR_WINDOW_MS', () => {
  it('is fifteen minutes', () => {
    expect(ACTIVE_ERROR_WINDOW_MS).toBe(15 * MINUTE);
  });
});

describe('filterLogRows', () => {
  const rows: LogRow[] = [
    row({ severity: 'INFO', component: 'ai', message: 'Sent request' }),
    row({ severity: 'WARN', component: 'history', message: 'Entry not found' }),
    row({ severity: 'ERROR', component: 'ai', message: 'Timeout talking to provider' }),
    row({ severity: 'UNKNOWN', component: 'unknown', message: 'raw garbage', time: null }),
  ];

  it('keeps everything when the filter is neutral', () => {
    expect(filterLogRows(rows, ALL_FILTER, NOW)).toHaveLength(4);
  });

  it('filters by severity', () => {
    const out = filterLogRows(rows, { ...ALL_FILTER, severity: 'ERROR' }, NOW);
    expect(out.map((r) => r.message)).toEqual(['Timeout talking to provider']);
  });

  it('filters by exact component', () => {
    const out = filterLogRows(rows, { ...ALL_FILTER, component: 'history' }, NOW);
    expect(out.map((r) => r.message)).toEqual(['Entry not found']);
  });

  it('does not match a component by partial name', () => {
    expect(filterLogRows(rows, { ...ALL_FILTER, component: 'hist' }, NOW)).toEqual([]);
  });

  it('matches text case-insensitively across severity, component and message', () => {
    expect(filterLogRows(rows, { ...ALL_FILTER, text: '  TIMEOUT ' }, NOW)).toHaveLength(1);
    expect(filterLogRows(rows, { ...ALL_FILTER, text: 'error' }, NOW)).toHaveLength(1);
    expect(filterLogRows(rows, { ...ALL_FILTER, text: 'nothing-here' }, NOW)).toEqual([]);
  });

  it('keeps rows inside the time range and drops older ones', () => {
    const recent = row({ severity: 'INFO', message: 'recent', time: NOW - 10 * MINUTE });
    const old = row({ severity: 'INFO', message: 'old', time: NOW - 2 * 60 * MINUTE });
    const out = filterLogRows([recent, old], { ...ALL_FILTER, range: 'last-hour' }, NOW);
    expect(out.map((r) => r.message)).toEqual(['recent']);
  });

  it('applies the 24-hour range', () => {
    const day = row({ severity: 'INFO', message: 'day', time: NOW - 23 * 60 * MINUTE });
    const older = row({ severity: 'INFO', message: 'older', time: NOW - 25 * 60 * MINUTE });
    const out = filterLogRows([day, older], { ...ALL_FILTER, range: 'last-day' }, NOW);
    expect(out.map((r) => r.message)).toEqual(['day']);
    expect(TIME_RANGE_MS['last-day']).toBe(24 * 60 * MINUTE);
  });

  it('drops rows without a readable time when a time range is set, but keeps them for all', () => {
    expect(filterLogRows(rows, { ...ALL_FILTER, range: 'last-hour' }, NOW).map((r) => r.message)).toEqual([
      'Sent request',
      'Entry not found',
      'Timeout talking to provider',
    ]);
    expect(filterLogRows(rows, ALL_FILTER, NOW)).toContain(rows[3]);
  });

  it('treats an unknown range value as no time restriction', () => {
    const out = filterLogRows(rows, { ...ALL_FILTER, range: 'bogus' as LogFilter['range'] }, NOW);
    expect(out).toHaveLength(4);
  });

  it('excludes malformed rows when a severity is selected', () => {
    const out = filterLogRows(rows, { ...ALL_FILTER, severity: 'INFO' }, NOW);
    expect(out.every((r) => r.severity === 'INFO')).toBe(true);
  });
});

describe('groupLogRows', () => {
  it('merges repeated errors with the same component and message into one row', () => {
    const rows = [
      row({ severity: 'ERROR', message: 'boom', time: NOW - 5 * MINUTE }),
      row({ severity: 'INFO', message: 'other' }),
      row({ severity: 'ERROR', message: 'boom', time: NOW - 1 * MINUTE }),
      row({ severity: 'ERROR', message: 'boom', time: NOW - 3 * MINUTE }),
    ];
    const groups = groupLogRows(rows);
    expect(groups).toHaveLength(2);
    const error = groups.find((g) => g.severity === 'ERROR');
    expect(error).toMatchObject({ count: 3, component: 'ai', message: 'boom' });
    expect(error?.firstSeen).toBe(NOW - 5 * MINUTE);
    expect(error?.lastSeen).toBe(NOW - 1 * MINUTE);
  });

  it('does not merge the same message from another component', () => {
    const groups = groupLogRows([
      row({ severity: 'ERROR', component: 'ai', message: 'boom' }),
      row({ severity: 'ERROR', component: 'history', message: 'boom' }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.every((g) => g.count === 1)).toBe(true);
  });

  it('does not merge different messages from the same component', () => {
    const groups = groupLogRows([
      row({ severity: 'ERROR', message: 'boom one' }),
      row({ severity: 'ERROR', message: 'boom two' }),
    ]);
    expect(groups).toHaveLength(2);
  });

  it('never merges repeated INFO or WARN rows', () => {
    const groups = groupLogRows([
      row({ severity: 'INFO', message: 'same' }),
      row({ severity: 'INFO', message: 'same' }),
      row({ severity: 'WARN', message: 'same' }),
    ]);
    expect(groups).toHaveLength(3);
  });

  it('keeps the order of last occurrence', () => {
    const groups = groupLogRows([
      row({ severity: 'ERROR', message: 'first' }),
      row({ severity: 'INFO', message: 'middle' }),
      row({ severity: 'ERROR', message: 'first' }),
    ]);
    expect(groups.map((g) => g.message)).toEqual(['middle', 'first']);
  });

  it('returns no groups for no rows', () => {
    expect(groupLogRows([])).toEqual([]);
  });
});

describe('isActiveError', () => {
  const resolvedAt = (key: string, at: number) => new Map([[key, at]]);

  function errorGroup(lastSeen: number | null) {
    const key = groupKey('ai', 'boom');
    return {
      key,
      severity: 'ERROR' as const,
      component: 'ai',
      message: 'boom',
      count: 1,
      firstSeen: lastSeen,
      lastSeen,
    };
  }

  it('is active when the last occurrence is within the window, even if resolved', () => {
    const group = errorGroup(NOW - 2 * MINUTE);
    expect(isActiveError(group, NOW, resolvedAt(group.key, NOW - MINUTE))).toBe(true);
  });

  it('is active at the window boundary and historical just past it when resolved', () => {
    const edge = errorGroup(NOW - ACTIVE_ERROR_WINDOW_MS);
    expect(isActiveError(edge, NOW, new Map())).toBe(true);
    const past = errorGroup(NOW - ACTIVE_ERROR_WINDOW_MS - 1);
    expect(isActiveError(past, NOW, resolvedAt(past.key, NOW))).toBe(false);
  });

  it('stays active when old and not resolved', () => {
    const group = errorGroup(NOW - 2 * 60 * MINUTE);
    expect(isActiveError(group, NOW, new Map())).toBe(true);
  });

  it('is historical when old and resolved after its last occurrence', () => {
    const group = errorGroup(NOW - 2 * 60 * MINUTE);
    expect(isActiveError(group, NOW, resolvedAt(group.key, NOW - 60 * MINUTE))).toBe(false);
  });

  it('is active again when it occurs after the resolution mark, outside the window', () => {
    const recurred = errorGroup(NOW - 20 * MINUTE);
    expect(isActiveError(recurred, NOW, resolvedAt(recurred.key, NOW - 30 * MINUTE))).toBe(true);
  });

  it('stays historical when the last occurrence is before the resolution mark, outside the window', () => {
    const covered = errorGroup(NOW - 40 * MINUTE);
    expect(isActiveError(covered, NOW, resolvedAt(covered.key, NOW - 30 * MINUTE))).toBe(false);
  });

  it('treats a group with no readable time as active until resolved', () => {
    const group = errorGroup(null);
    expect(isActiveError(group, NOW, new Map())).toBe(true);
    expect(isActiveError(group, NOW, resolvedAt(group.key, NOW))).toBe(true);
  });

  it('never marks non-error groups as active', () => {
    const group = { ...errorGroup(NOW), severity: 'WARN' as const };
    expect(isActiveError(group, NOW, new Map())).toBe(false);
  });
});

describe('summarizeDiagnostics', () => {
  it('counts rows by severity and component, and splits errors into active and historical', () => {
    const rows = [
      row({ severity: 'INFO', component: 'ai' }),
      row({ severity: 'WARN', component: 'history' }),
      row({ severity: 'ERROR', component: 'ai', message: 'fresh', time: NOW - MINUTE }),
      row({ severity: 'ERROR', component: 'ai', message: 'stale', time: NOW - 3 * 60 * MINUTE }),
      row({ severity: 'UNKNOWN', component: 'unknown', message: 'x', time: null }),
    ];
    const summary = summarizeDiagnostics(rows, NOW, new Map());
    expect(summary.total).toBe(5);
    expect(summary.bySeverity).toEqual({ INFO: 1, WARN: 1, ERROR: 2, UNKNOWN: 1 });
    expect(summary.byComponent[0]).toEqual({ component: 'ai', count: 3 });
    expect(summary.activeErrors.map((g) => g.message)).toEqual(['fresh', 'stale']);
    expect(summary.historicalErrors).toHaveLength(0);
  });

  it('keeps an old error active until it is resolved, and lists active errors newest first', () => {
    const fresh = row({ severity: 'ERROR', message: 'fresh', time: NOW - MINUTE });
    const stale = row({ severity: 'ERROR', message: 'stale', time: NOW - 3 * 60 * MINUTE });
    const summary = summarizeDiagnostics([stale, fresh], NOW, new Map());
    expect(summary.activeErrors.map((g) => g.message)).toEqual(['fresh', 'stale']);
  });

  it('moves a resolved old error to the historical list', () => {
    const stale = row({ severity: 'ERROR', message: 'stale', time: NOW - 3 * 60 * MINUTE });
    const key = groupKey('ai', 'stale');
    const summary = summarizeDiagnostics([stale], NOW, new Map([[key, NOW - 60 * MINUTE]]));
    expect(summary.activeErrors).toHaveLength(0);
    expect(summary.historicalErrors.map((g) => g.message)).toEqual(['stale']);
  });

  it('handles an empty buffer', () => {
    const summary = summarizeDiagnostics([], NOW, new Map());
    expect(summary).toEqual({
      total: 0,
      bySeverity: { INFO: 0, WARN: 0, ERROR: 0, UNKNOWN: 0 },
      byComponent: [],
      activeErrors: [],
      historicalErrors: [],
    });
  });
});

describe('resolution marks', () => {
  it('keeps only well-formed records', () => {
    const parsed = parseLogResolutions([
      { key: '["ai","boom"]', resolvedAt: NOW },
      { key: 42, resolvedAt: NOW },
      { key: 'no-time' },
      { key: 'nan', resolvedAt: Number.NaN },
      null,
      'text',
    ]);
    expect(parsed).toEqual([{ key: '["ai","boom"]', resolvedAt: NOW }]);
  });

  it('returns nothing for a non-array value', () => {
    expect(parseLogResolutions('corrupt')).toEqual([]);
    expect(parseLogResolutions(undefined)).toEqual([]);
  });

  it('maps keys to resolution times, later records winning', () => {
    const map = toResolutionMap([
      { key: 'a', resolvedAt: 1 },
      { key: 'a', resolvedAt: 2 },
    ]);
    expect(map.get('a')).toBe(2);
  });
});

describe('listComponents', () => {
  it('returns distinct component names, sorted', () => {
    const names = listComponents([
      row({ severity: 'INFO', component: 'trust' }),
      row({ severity: 'INFO', component: 'ai' }),
      row({ severity: 'INFO', component: 'trust' }),
    ]);
    expect(names).toEqual(['ai', 'trust']);
  });
});
