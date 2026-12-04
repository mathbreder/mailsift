import { describe, expect, it } from 'vitest';
import {
  MAX_REASON_LENGTH,
  filterHistoryRows,
  latestEntry,
  toHistoryTableRow,
  type HistoryTableRow,
} from '../../../src/ui/popup/history-table';
import type { HistoryEntry } from '../../../src/infrastructure/ollama/ollama-history';
import type { SecurityHistoryEntry } from '../../../src/infrastructure/ollama/security-verdict-history';

function row(overrides: Partial<HistoryTableRow> = {}): HistoryTableRow {
  return {
    key: 'm:1',
    timestamp: '2026-01-01T10:00:00.000Z',
    subject: 'Fatura de janeiro',
    sender: 'billing@example.com',
    classification: 'trusted',
    reason: 'Remetente conhecido',
    ...overrides,
  };
}

const ROWS: HistoryTableRow[] = [
  row({ key: 'm:1', subject: 'Fatura de janeiro', sender: 'billing@example.com', classification: 'trusted' }),
  row({ key: 'm:2', subject: 'URGENT: verify account', sender: 'Security@Bank.test', classification: 'possible_phishing' }),
  row({ key: 'm:3', subject: 'Almoço amanhã', sender: 'ana@example.com', classification: 'probably_safe' }),
];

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
    reasons: ['Link para domínio divergente', 'Urgência artificial'],
    ...overrides,
  };
}

function orgEntry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: 'o-1',
    timestamp: '2026-01-01T08:00:00.000Z',
    messageId: 7,
    model: 'llama3.1:8b',
    emailSubject: 'Conta suspensa',
    emailFrom: 'alerta@bank.test',
    success: true,
    categories: ['finance', 'alert'],
    priority: 'high',
    summary: 'Aviso de conta',
    suggestedAction: 'review',
    risk: 'high',
    ...overrides,
  };
}

describe('filterHistoryRows', () => {
  it('returns every row for an empty query', () => {
    expect(filterHistoryRows(ROWS, '')).toEqual(ROWS);
  });

  it('treats a whitespace-only query as empty', () => {
    expect(filterHistoryRows(ROWS, '   ')).toHaveLength(ROWS.length);
  });

  it('returns a new array, not the input reference', () => {
    const result = filterHistoryRows(ROWS, '');

    expect(result).not.toBe(ROWS);
  });

  it('matches subject, sender and classification case-insensitively', () => {
    expect(filterHistoryRows(ROWS, 'urgent').map((r) => r.key)).toEqual(['m:2']);
    expect(filterHistoryRows(ROWS, 'SECURITY@BANK').map((r) => r.key)).toEqual(['m:2']);
    expect(filterHistoryRows(ROWS, 'Possible_Phishing').map((r) => r.key)).toEqual(['m:2']);
    expect(filterHistoryRows(ROWS, 'EXAMPLE.COM').map((r) => r.key)).toEqual(['m:1', 'm:3']);
  });

  it('ignores surrounding whitespace in the query', () => {
    expect(filterHistoryRows(ROWS, '  almoço  ').map((r) => r.key)).toEqual(['m:3']);
  });

  it('returns an empty array when nothing matches', () => {
    expect(filterHistoryRows(ROWS, 'nao-existe')).toEqual([]);
  });

  it('does not throw on malformed rows with missing fields', () => {
    const malformed = [
      { key: 'x:1' },
      { key: 'x:2', subject: 'Relatório' },
      {} as Partial<HistoryTableRow>,
    ];

    expect(() => filterHistoryRows(malformed, 'relat')).not.toThrow();
    expect(filterHistoryRows(malformed, 'relat').map((r) => r.key)).toEqual(['x:2']);
    expect(filterHistoryRows(malformed, 'zzz')).toEqual([]);
  });

  it('skips null rows instead of throwing', () => {
    const withNull = [null, row({ key: 'm:9', subject: 'Olá' })] as Array<Partial<HistoryTableRow>>;

    expect(filterHistoryRows(withNull, 'olá').map((r) => r.key)).toEqual(['m:9']);
  });

  it('treats regex characters in the query as literal text', () => {
    const rows = [
      row({ key: 'r:1', subject: 'Fatura (2026) [urgente]' }),
      row({ key: 'r:2', subject: 'Fatura 2026 urgente' }),
    ];

    expect(filterHistoryRows(rows, '(2026)').map((r) => r.key)).toEqual(['r:1']);
    expect(filterHistoryRows(rows, '[urgente]').map((r) => r.key)).toEqual(['r:1']);
    expect(filterHistoryRows(rows, '.*')).toEqual([]);
    expect(filterHistoryRows(rows, 'fatura.+2026')).toEqual([]);
    expect(filterHistoryRows(rows, '\\')).toEqual([]);
    expect(() => filterHistoryRows(rows, '[')).not.toThrow();
    expect(() => filterHistoryRows(rows, '(')).not.toThrow();
  });

  it('does not match on the reason or the timestamp', () => {
    const rows = [row({ key: 'q:1', reason: 'sinal raro', timestamp: '2026-03-05T00:00:00.000Z' })];

    expect(filterHistoryRows(rows, 'sinal raro')).toEqual([]);
    expect(filterHistoryRows(rows, '2026-03')).toEqual([]);
  });
});

describe('toHistoryTableRow', () => {
  it('uses the security verdict and its first reason when both entry types exist', () => {
    const result = toHistoryTableRow({
      key: 'm:7',
      orgEntries: [orgEntry()],
      securityEntries: [securityEntry()],
    });

    expect(result).toEqual({
      key: 'm:7',
      timestamp: '2026-01-02T09:00:00.000Z',
      subject: 'Conta suspensa',
      sender: 'alerta@bank.test',
      classification: 'possible_phishing',
      reason: 'Link para domínio divergente',
    });
  });

  it('falls back to organizational categories and summary when there is no security entry', () => {
    const result = toHistoryTableRow({
      key: 'e:o-1',
      orgEntries: [orgEntry()],
      securityEntries: [],
    });

    expect(result.classification).toBe('finance, alert');
    expect(result.reason).toBe('Aviso de conta');
  });

  it('shows the error of a failed security analysis as the reason', () => {
    const result = toHistoryTableRow({
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ success: false, error: 'timeout', classification: undefined })],
    });

    expect(result.classification).toBe('');
    expect(result.reason).toBe('timeout');
  });

  it('picks the most recent entry across both types for the header fields', () => {
    const result = toHistoryTableRow({
      key: 'm:7',
      orgEntries: [orgEntry({ timestamp: '2026-01-05T00:00:00.000Z', emailSubject: 'Mais recente' })],
      securityEntries: [securityEntry({ timestamp: '2026-01-02T00:00:00.000Z', emailSubject: 'Antiga' })],
    });

    expect(result.subject).toBe('Mais recente');
    expect(result.timestamp).toBe('2026-01-05T00:00:00.000Z');
  });

  it('collapses whitespace and bounds the reason length', () => {
    const longReason = 'linha\n\n   ' + 'x'.repeat(500);
    const result = toHistoryTableRow({
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ reasons: [longReason] })],
    });

    expect(result.reason).not.toMatch(/\n/);
    expect(result.reason.length).toBe(MAX_REASON_LENGTH);
    expect(result.reason.startsWith('linha x')).toBe(true);
  });

  it('does not throw on a malformed group with missing fields', () => {
    const malformed = { key: 'bad' } as unknown as Parameters<typeof toHistoryTableRow>[0];

    expect(() => toHistoryTableRow(malformed)).not.toThrow();
    expect(toHistoryTableRow(malformed)).toEqual({
      key: 'bad',
      timestamp: '',
      subject: '',
      sender: '',
      classification: '',
      reason: '',
    });
  });

  it('tolerates entries with non-string fields', () => {
    const result = toHistoryTableRow({
      key: 'm:8',
      orgEntries: [],
      securityEntries: [securityEntry({ emailSubject: 42 as unknown as string, emailFrom: undefined as unknown as string })],
    });

    expect(result.subject).toBe('');
    expect(result.sender).toBe('');
  });
});

describe('latestEntry', () => {
  it('returns undefined for an empty list', () => {
    expect(latestEntry([])).toBeUndefined();
  });

  it('returns the entry with the greatest timestamp regardless of order', () => {
    const entries = [
      { timestamp: '2026-01-02T00:00:00.000Z', id: 'b' },
      { timestamp: '2026-01-03T00:00:00.000Z', id: 'c' },
      { timestamp: '2026-01-01T00:00:00.000Z', id: 'a' },
    ];

    expect(latestEntry(entries)?.id).toBe('c');
  });
});

describe('toHistoryTableRow address trust label', () => {
  const group = {
    key: 'm:7',
    orgEntries: [orgEntry()],
    securityEntries: [securityEntry()],
  };

  it('labels a sender whose address is trusted', () => {
    const result = toHistoryTableRow(group, {
      'alerta@bank.test': { userMarkedTrusted: true, userMarkedBlocked: false },
    });

    expect(result.addressTrustLabel).toBe('Endereço: confiável');
  });

  it('labels a sender whose address is blocked', () => {
    const result = toHistoryTableRow(group, {
      'alerta@bank.test': { userMarkedTrusted: false, userMarkedBlocked: true },
    });

    expect(result.addressTrustLabel).toBe('Endereço: bloqueado');
  });

  it('matches the address case-insensitively and ignores the display name', () => {
    const result = toHistoryTableRow(
      { ...group, orgEntries: [], securityEntries: [securityEntry({ emailFrom: 'Alerta <ALERTA@bank.test>' })] },
      { 'alerta@bank.test': { userMarkedTrusted: true, userMarkedBlocked: false } }
    );

    expect(result.addressTrustLabel).toBe('Endereço: confiável');
  });

  it('omits the label when the address has no mark', () => {
    const result = toHistoryTableRow(group, {
      'other@bank.test': { userMarkedTrusted: true, userMarkedBlocked: false },
    });

    expect(result).not.toHaveProperty('addressTrustLabel');
  });

  it('omits the label for a domain-level mark alone', () => {
    const result = toHistoryTableRow(group, {
      'bank.test': { userMarkedTrusted: false, userMarkedBlocked: true },
    });

    expect(result).not.toHaveProperty('addressTrustLabel');
  });

  it('omits the label when no trust index is given, and keeps the rest of the row unchanged', () => {
    expect(toHistoryTableRow(group)).toEqual(toHistoryTableRow(group, {}));
    expect(toHistoryTableRow(group)).not.toHaveProperty('addressTrustLabel');
  });

  it('does not throw for a malformed sender', () => {
    const malformed = {
      key: 'bad',
      orgEntries: [],
      securityEntries: [securityEntry({ emailFrom: '(unknown sender)' })],
    };

    expect(() => toHistoryTableRow(malformed, { '': { userMarkedTrusted: true } })).not.toThrow();
    expect(toHistoryTableRow(malformed, { '(unknown sender)': { userMarkedBlocked: true } })).not.toHaveProperty(
      'addressTrustLabel'
    );
  });
});
