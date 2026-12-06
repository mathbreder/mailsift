import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FILTERS,
  DEFAULT_SORT,
  HISTORY_PAGE_SIZE,
  ORGANIZATIONAL_FILTER_OPTIONS,
  SECURITY_FILTER_OPTIONS,
  buildHistoryRecord,
  filterHistoryByStatus,
  nextSort,
  organizationalStatusText,
  pageSelectionState,
  paginateRows,
  pruneSelection,
  removalConfirmationText,
  runAfterConfirmation,
  securityStatusText,
  setPageSelected,
  sortHistoryRows,
  toggleKey,
  toHistoryStatus,
  type HistoryRecord,
  type HistoryTableGroup,
} from '../../../src/ui/popup/history-table-view';
import type { HistoryEntry } from '../../../src/infrastructure/ollama/ollama-history';
import type { SecurityHistoryEntry } from '../../../src/infrastructure/ollama/security-verdict-history';

function orgEntry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: 'o-1',
    timestamp: '2026-01-01T08:00:00.000Z',
    messageId: 7,
    model: 'llama3.1:8b',
    emailSubject: 'Fatura',
    emailFrom: 'billing@example.com',
    success: true,
    categories: ['billing', 'invoice'],
    ...overrides,
  };
}

function securityEntry(overrides: Partial<SecurityHistoryEntry> = {}): SecurityHistoryEntry {
  return {
    id: 's-1',
    timestamp: '2026-01-02T09:00:00.000Z',
    messageId: 7,
    model: 'llama3.1:8b',
    emailSubject: 'Conta suspensa',
    emailFrom: 'alerta@bank.test',
    success: true,
    classification: 'possible_phishing',
    riskScore: 80,
    confidence: 'high',
    summary: 'Pedido de credenciais',
    reasons: ['Link para domínio divergente'],
    ...overrides,
  };
}

function group(key: string, overrides: Partial<HistoryTableGroup> = {}): HistoryTableGroup {
  return { key, orgEntries: [], securityEntries: [], ...overrides };
}

function record(overrides: Partial<HistoryRecord> = {}): HistoryRecord {
  return {
    key: 'm:1',
    timestamp: '2026-01-01T10:00:00.000Z',
    subject: 'Assunto',
    sender: 'a@example.com',
    classification: 'trusted',
    reason: '',
    securityStatus: 'classified',
    securityClassification: 'trusted',
    riskScore: 10,
    organizationalStatus: 'classified',
    organizationalCategories: 'billing',
    ...overrides,
  };
}

describe('toHistoryStatus', () => {
  it('reads the security classification, score and organizational categories', () => {
    expect(toHistoryStatus(group('m:7', { orgEntries: [orgEntry()], securityEntries: [securityEntry()] }))).toEqual({
      securityStatus: 'classified',
      securityClassification: 'possible_phishing',
      riskScore: 80,
      organizationalStatus: 'classified',
      organizationalCategories: 'billing, invoice',
      injectionState: 'none',
    });
  });

  it('reports no security analysis as none, with an empty classification and score', () => {
    const status = toHistoryStatus(group('m:7', { orgEntries: [orgEntry()] }));

    expect(status.securityStatus).toBe('none');
    expect(status.securityClassification).toBe('');
    expect(status.riskScore).toBeNull();
  });

  it('reports a failed security analysis as failed, without a score', () => {
    const status = toHistoryStatus(
      group('m:7', { securityEntries: [securityEntry({ success: false, error: 'timeout', classification: undefined })] })
    );

    expect(status.securityStatus).toBe('failed');
    expect(status.riskScore).toBeNull();
  });

  it('reports a failed organizational classification as failed', () => {
    const status = toHistoryStatus(group('m:7', { orgEntries: [orgEntry({ success: false, error: 'x' })] }));

    expect(status.organizationalStatus).toBe('failed');
    expect(status.organizationalCategories).toBe('');
  });

  it('uses the latest entry of each type, not the first one', () => {
    const status = toHistoryStatus(
      group('m:7', {
        securityEntries: [
          securityEntry({ id: 'old', timestamp: '2026-01-01T00:00:00.000Z', classification: 'spam', riskScore: 10 }),
          securityEntry({ id: 'new', timestamp: '2026-01-05T00:00:00.000Z', classification: 'trusted', riskScore: 5 }),
        ],
      })
    );

    expect(status.securityClassification).toBe('trusted');
    expect(status.riskScore).toBe(5);
  });

  it('does not throw on malformed entries', () => {
    expect(() =>
      toHistoryStatus({ key: 'bad', orgEntries: undefined, securityEntries: null } as unknown as HistoryTableGroup)
    ).not.toThrow();
    expect(
      toHistoryStatus({ key: 'bad', orgEntries: [], securityEntries: [securityEntry({ riskScore: Number.NaN })] })
        .riskScore
    ).toBeNull();
  });
});

describe('buildHistoryRecord', () => {
  it('keeps the compact row fields and adds the status columns', () => {
    const built = buildHistoryRecord(group('m:7', { orgEntries: [orgEntry()], securityEntries: [securityEntry()] }));

    expect(built.key).toBe('m:7');
    expect(built.subject).toBe('Conta suspensa');
    expect(built.sender).toBe('alerta@bank.test');
    expect(built.securityClassification).toBe('possible_phishing');
  });
});

describe('status labels', () => {
  it('shows security classifications with the names already used in Configurações', () => {
    expect(securityStatusText({ securityStatus: 'classified', securityClassification: 'possible_phishing' })).toBe(
      'Possível phishing'
    );
    expect(securityStatusText({ securityStatus: 'classified', securityClassification: 'probably_safe' })).toBe(
      'Provavelmente seguro'
    );
    expect(securityStatusText({ securityStatus: 'classified', securityClassification: 'needs_manual_review' })).toBe(
      'Precisa revisão manual'
    );
  });

  it('shows failed and missing security analyses as labelled statuses', () => {
    expect(securityStatusText({ securityStatus: 'failed', securityClassification: '' })).toBe('Falhou');
    expect(securityStatusText({ securityStatus: 'none', securityClassification: '' })).toBe('Sem análise');
  });

  it('shows the categories of a classified email, or the status label otherwise', () => {
    expect(organizationalStatusText({ organizationalStatus: 'classified', organizationalCategories: 'billing' })).toBe(
      'billing'
    );
    expect(organizationalStatusText({ organizationalStatus: 'classified', organizationalCategories: '' })).toBe(
      'Classificada'
    );
    expect(organizationalStatusText({ organizationalStatus: 'none', organizationalCategories: '' })).toBe(
      'Sem classificação'
    );
  });

  it('offers every security classification plus failed and none in the security filter', () => {
    const values = SECURITY_FILTER_OPTIONS.map((option) => option.value);

    expect(values).toEqual([
      'all',
      'trusted',
      'probably_safe',
      'suspicious',
      'possible_phishing',
      'spam',
      'needs_manual_review',
      'failed',
      'none',
    ]);
    expect(ORGANIZATIONAL_FILTER_OPTIONS.map((option) => option.value)).toEqual(['all', 'classified', 'failed', 'none']);
  });
});

describe('filterHistoryByStatus', () => {
  const rows = [
    record({ key: 'a', securityStatus: 'classified', securityClassification: 'spam', organizationalStatus: 'classified' }),
    record({ key: 'b', securityStatus: 'classified', securityClassification: 'trusted', organizationalStatus: 'failed' }),
    record({ key: 'c', securityStatus: 'failed', securityClassification: '', organizationalStatus: 'none' }),
    record({ key: 'd', securityStatus: 'none', securityClassification: '', organizationalStatus: 'classified' }),
  ];

  it('returns every row with the default filters, in the same order', () => {
    expect(filterHistoryByStatus(rows, DEFAULT_FILTERS).map((r) => r.key)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('filters by one security classification', () => {
    expect(filterHistoryByStatus(rows, { security: 'spam', organizational: 'all' }).map((r) => r.key)).toEqual(['a']);
  });

  it('filters by failed and by missing security analysis', () => {
    expect(filterHistoryByStatus(rows, { security: 'failed', organizational: 'all' }).map((r) => r.key)).toEqual(['c']);
    expect(filterHistoryByStatus(rows, { security: 'none', organizational: 'all' }).map((r) => r.key)).toEqual(['d']);
  });

  it('filters by organizational status and combines both filters', () => {
    expect(filterHistoryByStatus(rows, { security: 'all', organizational: 'classified' }).map((r) => r.key)).toEqual([
      'a',
      'd',
    ]);
    expect(filterHistoryByStatus(rows, { security: 'trusted', organizational: 'failed' }).map((r) => r.key)).toEqual([
      'b',
    ]);
    expect(filterHistoryByStatus(rows, { security: 'spam', organizational: 'failed' })).toEqual([]);
  });
});

describe('sortHistoryRows', () => {
  const rows = [
    record({ key: 'm:1', timestamp: '2026-01-02T00:00:00.000Z', subject: 'banana', riskScore: 40 }),
    record({ key: 'm:2', timestamp: '2026-01-05T00:00:00.000Z', subject: 'Abacaxi', riskScore: 90 }),
    record({ key: 'm:3', timestamp: '2026-01-01T00:00:00.000Z', subject: 'cereja', riskScore: null }),
  ];

  it('sorts by date newest first by default', () => {
    expect(sortHistoryRows(rows, DEFAULT_SORT).map((r) => r.key)).toEqual(['m:2', 'm:1', 'm:3']);
  });

  it('sorts by date oldest first when ascending', () => {
    expect(sortHistoryRows(rows, { key: 'date', direction: 'asc' }).map((r) => r.key)).toEqual(['m:3', 'm:1', 'm:2']);
  });

  it('sorts by subject A to Z without case sensitivity', () => {
    expect(sortHistoryRows(rows, { key: 'subject', direction: 'asc' }).map((r) => r.key)).toEqual(['m:2', 'm:1', 'm:3']);
    expect(sortHistoryRows(rows, { key: 'subject', direction: 'desc' }).map((r) => r.key)).toEqual(['m:3', 'm:1', 'm:2']);
  });

  it('sorts by risk score and always places records without a score last', () => {
    expect(sortHistoryRows(rows, { key: 'risk', direction: 'desc' }).map((r) => r.key)).toEqual(['m:2', 'm:1', 'm:3']);
    expect(sortHistoryRows(rows, { key: 'risk', direction: 'asc' }).map((r) => r.key)).toEqual(['m:1', 'm:2', 'm:3']);
  });

  it('places an unreadable date last in both directions', () => {
    const withBadDate = [...rows, record({ key: 'm:4', timestamp: 'não é data' })];

    expect(sortHistoryRows(withBadDate, { key: 'date', direction: 'asc' }).at(-1)?.key).toBe('m:4');
    expect(sortHistoryRows(withBadDate, { key: 'date', direction: 'desc' }).at(-1)?.key).toBe('m:4');
  });

  it('breaks ties by key so the order is stable', () => {
    const tied = [record({ key: 'm:9', riskScore: 50 }), record({ key: 'm:2', riskScore: 50 })];

    expect(sortHistoryRows(tied, { key: 'risk', direction: 'desc' }).map((r) => r.key)).toEqual(['m:2', 'm:9']);
  });

  it('does not mutate the input array', () => {
    const copy = [...rows];
    sortHistoryRows(rows, { key: 'subject', direction: 'asc' });

    expect(rows).toEqual(copy);
  });

  it('starts a new column in the direction that reads best and flips the active one', () => {
    expect(nextSort(DEFAULT_SORT, 'subject')).toEqual({ key: 'subject', direction: 'asc' });
    expect(nextSort(DEFAULT_SORT, 'risk')).toEqual({ key: 'risk', direction: 'desc' });
    expect(nextSort(DEFAULT_SORT, 'date')).toEqual({ key: 'date', direction: 'asc' });
  });
});

describe('paginateRows', () => {
  const rows = Array.from({ length: 60 }, (_, index) => index);

  it('uses 25 rows per page by default', () => {
    expect(HISTORY_PAGE_SIZE).toBe(25);
    expect(paginateRows(rows, 1)).toMatchObject({ page: 1, pageCount: 3, total: 60 });
    expect(paginateRows(rows, 1).items).toHaveLength(25);
  });

  it('returns the last page with the remaining rows', () => {
    const last = paginateRows(rows, 3);

    expect(last.items).toEqual(rows.slice(50));
    expect(last.items).toHaveLength(10);
  });

  it('returns exactly the rows of a full page with no overlap', () => {
    expect(paginateRows(rows, 2).items[0]).toBe(25);
    expect(paginateRows(rows, 2).items.at(-1)).toBe(49);
  });

  it('clamps a page past the end to the last page', () => {
    expect(paginateRows(rows, 99)).toMatchObject({ page: 3, pageCount: 3 });
  });

  it('clamps a page below 1 or not a number to page 1', () => {
    expect(paginateRows(rows, 0).page).toBe(1);
    expect(paginateRows(rows, -4).page).toBe(1);
    expect(paginateRows(rows, Number.NaN).page).toBe(1);
  });

  it('shows page 1 of 1 with no items for an empty list', () => {
    expect(paginateRows<number>([], 1)).toEqual({ items: [], page: 1, pageCount: 1, total: 0 });
    expect(paginateRows<number>([], 5)).toEqual({ items: [], page: 1, pageCount: 1, total: 0 });
  });

  it('accepts a custom page size and rejects a size below 1', () => {
    expect(paginateRows(rows, 2, 10).items).toHaveLength(10);
    expect(paginateRows(rows, 1, 0).items).toHaveLength(1);
  });
});

describe('selection', () => {
  it('toggles one key without touching the others, and returns a new set', () => {
    const before = new Set(['m:1']);
    const added = toggleKey(before, 'm:2');

    expect([...added].sort()).toEqual(['m:1', 'm:2']);
    expect([...before]).toEqual(['m:1']);
    expect([...toggleKey(added, 'm:1')]).toEqual(['m:2']);
  });

  it('selects and clears a whole page while keeping keys of other pages', () => {
    const selected = new Set(['m:9']);

    expect([...setPageSelected(selected, ['m:1', 'm:2'], true)].sort()).toEqual(['m:1', 'm:2', 'm:9']);
    expect([...setPageSelected(new Set(['m:1', 'm:2', 'm:9']), ['m:1', 'm:2'], false)]).toEqual(['m:9']);
  });

  it('reports none, some or all for the page', () => {
    const page = ['m:1', 'm:2'];

    expect(pageSelectionState(new Set(), page)).toBe('none');
    expect(pageSelectionState(new Set(['m:1']), page)).toBe('some');
    expect(pageSelectionState(new Set(['m:1', 'm:2', 'm:9']), page)).toBe('all');
    expect(pageSelectionState(new Set(['m:1']), [])).toBe('none');
  });

  it('drops selected keys that no longer exist after a reload', () => {
    const pruned = pruneSelection(new Set(['m:1', 'm:2']), new Set(['m:2', 'm:3']));

    expect([...pruned]).toEqual(['m:2']);
  });
});

describe('removal confirmation', () => {
  it('names the single removal and says it cannot be undone', () => {
    const text = removalConfirmationText('one', 1);

    expect(text).toContain('Remover esta análise');
    expect(text).toContain('não pode ser desfeita');
  });

  it('states the count for a bulk removal, in singular and plural', () => {
    expect(removalConfirmationText('selected', 1)).toContain('Remover 1 análise selecionada');
    expect(removalConfirmationText('selected', 7)).toContain('Remover 7 análises selecionadas');
  });

  it('states the count for clearing the whole history, distinct from the bulk text', () => {
    const all = removalConfirmationText('all', 12);

    expect(all).toContain('Apagar todo o histórico (12 análises)');
    expect(all).not.toBe(removalConfirmationText('selected', 12));
  });

  it('runs the removal only after the user confirms', async () => {
    const run = vi.fn(async () => {});
    const confirm = vi.fn(() => false);

    const ran = await runAfterConfirmation({ message: removalConfirmationText('selected', 3), confirm, run });

    expect(ran).toBe(false);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Remover 3 análises selecionadas'));
    expect(run).not.toHaveBeenCalled();
  });

  it('runs the removal when the user confirms', async () => {
    const run = vi.fn(async () => {});

    const ran = await runAfterConfirmation({ message: 'ok?', confirm: () => true, run });

    expect(ran).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('default sort and filters', () => {
  it('start with date descending and no filter', () => {
    expect(DEFAULT_SORT).toEqual({ key: 'date', direction: 'desc' });
    expect(DEFAULT_FILTERS).toEqual({ security: 'all', organizational: 'all' });
  });
});
