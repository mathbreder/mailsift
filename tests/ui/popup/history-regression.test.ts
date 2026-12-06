import { describe, expect, it, vi } from 'vitest';
import { renderHistoryRow, HISTORY_TABLE_COLUMN_COUNT } from '../../../src/ui/popup/history-table-render';
import {
  buildHistoryRecord,
  DEFAULT_FILTERS,
  filterHistoryByStatus,
  paginateRows,
  pruneSelection,
  sortHistoryRows,
  type HistoryRecord,
} from '../../../src/ui/popup/history-table-view';
import { filterHistoryRows, type HistoryTableGroup } from '../../../src/ui/popup/history-table';
import {
  buildSignalEvidenceView,
  EVIDENCE_NOT_RECORDED_TEXT,
  NO_SIGNALS_TEXT,
  SIGNAL_CATEGORY_LABELS,
  SIGNAL_SEVERITY_LABELS,
} from '../../../src/ui/popup/security-evidence-view';
import { INJECTION_STATE_LABELS } from '../../../src/ui/popup/injection-state';
import { SIGNAL_CATEGORIES, SIGNAL_SEVERITIES } from '../../../src/domain/security-history-evidence';
import { INJECTION_WARNING_NOTE } from '../../../src/domain/deterministic-verdict';
import { SECURITY_RULES } from '../../../src/domain/security-evidence/rule-registry';
import { PromptInjectionDetectedError } from '../../../src/shared/errors';
import type { HistoryEntry } from '../../../src/infrastructure/ollama/ollama-history';
import type { SecurityHistoryEntry } from '../../../src/infrastructure/ollama/security-verdict-history';
import { asFake, FakeDocument } from '../../support/fake-dom';

const COVERAGE = {
  level: 'partial',
  authentication: 'unverified',
  links: { total: 2, analyzed: 1 },
  attachments: { total: 0, inspected: 0 },
};

function security(id: number, overrides: Partial<SecurityHistoryEntry> = {}): SecurityHistoryEntry {
  return {
    id: `s-${id}`,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, id)).toISOString(),
    messageId: id,
    model: 'm',
    emailSubject: `Assunto ${id}`,
    emailFrom: `remetente${id}@example.com`,
    success: true,
    classification: 'safe',
    riskScore: id % 100,
    confidence: 'high',
    summary: 'ok',
    reasons: ['motivo'],
    ...overrides,
  };
}

function org(id: number, overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: `o-${id}`,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, id)).toISOString(),
    messageId: id,
    model: 'm',
    emailSubject: `Assunto ${id}`,
    emailFrom: `remetente${id}@example.com`,
    success: true,
    categories: ['billing'],
    summary: 's',
    suggestedAction: 'review',
    risk: 'low',
    priority: 'medium',
    ...overrides,
  };
}

function group(id: number, securityEntries: SecurityHistoryEntry[], orgEntries: HistoryEntry[] = []): HistoryTableGroup {
  return { key: `m:${id}`, orgEntries, securityEntries };
}

function render(g: HistoryTableGroup, selected = false) {
  const doc = new FakeDocument();
  const record = buildHistoryRecord(g);
  const rendered = renderHistoryRow(doc, record, g, {
    selected,
    actions: doc.createElement('div'),
    onSelectChange: vi.fn(),
  });
  return { doc, record, summary: asFake(rendered.summary), details: asFake(rendered.details), checkbox: asFake(rendered.checkbox) };
}

const BLOCKED_ERROR = new PromptInjectionDetectedError(['x'], 'high').message;

describe('history regression: every merged state renders in the same table', () => {
  const states: Array<{ name: string; group: HistoryTableGroup; injection: 'none' | 'caveat' | 'blocked' }> = [
    { name: 'ordinary', group: group(1, [security(1, { coverage: COVERAGE, signals: [], authenticationFailure: 'not_detected' })]), injection: 'none' },
    { name: 'caveat', group: group(2, [security(2, { reasons: ['motivo', INJECTION_WARNING_NOTE], coverage: COVERAGE, signals: [], authenticationFailure: 'unknown' })]), injection: 'caveat' },
    { name: 'blocked security', group: group(3, [security(3, { success: false, error: BLOCKED_ERROR, classification: undefined, riskScore: undefined })]), injection: 'blocked' },
    { name: 'blocked organizational', group: group(4, [], [org(4, { success: false, error: BLOCKED_ERROR })]), injection: 'blocked' },
    { name: 'old entry without evidence fields', group: group(5, [security(5)]), injection: 'none' },
    { name: 'ordinary failure', group: group(6, [security(6, { success: false, error: 'timeout' })]), injection: 'none' },
    { name: 'organizational only', group: group(7, [], [org(7)]), injection: 'none' },
  ];

  it.each(states)('renders $name with a full set of cells and no markup sink', ({ group: g, injection }) => {
    const { doc, record, summary, details } = render(g);

    expect(record.injectionState).toBe(injection);
    expect(summary.children).toHaveLength(HISTORY_TABLE_COLUMN_COUNT);
    expect(details.children[0].colSpan).toBe(HISTORY_TABLE_COLUMN_COUNT);
    expect([...summary.walk(), ...details.walk()].reduce((n, node) => n + node.innerHtmlWrites, 0)).toBe(0);
    expect(doc.created).not.toContain('img');
  });

  it('shows the caveat and the blocked labels in the summary row, and nothing on ordinary rows', () => {
    const security_cell = (name: string) => {
      const found = states.find((s) => s.name === name)!;
      return render(found.group).summary.children[3];
    };

    expect(security_cell('caveat').textContent).toContain(INJECTION_STATE_LABELS.caveat);
    expect(security_cell('blocked security').textContent).toContain(INJECTION_STATE_LABELS.blocked);
    expect(security_cell('blocked organizational').textContent).toContain(INJECTION_STATE_LABELS.blocked);
    for (const name of ['ordinary', 'old entry without evidence fields', 'ordinary failure', 'organizational only']) {
      const text = security_cell(name).textContent;
      expect(text).not.toContain(INJECTION_STATE_LABELS.caveat);
      expect(text).not.toContain(INJECTION_STATE_LABELS.blocked);
    }
  });

  it('keeps the caveat explanation and the evidence together in the same details', () => {
    const caveat = render(states[1].group).details.textContent;

    expect(caveat).toContain('Analisada com ressalva');
    expect(caveat).toContain('merece cautela');
    expect(caveat).toContain(NO_SIGNALS_TEXT);
    expect(caveat).toContain('Desconhecido: autenticação não verificável');
  });

  it('never shows evidence, signals or a classification for a blocked analysis', () => {
    const blocked = render(states[2].group).details.textContent;

    expect(blocked).toContain('Nenhuma classificação foi aplicada');
    expect(blocked).not.toContain('Sinais detectados');
    expect(blocked).not.toContain(NO_SIGNALS_TEXT);
    expect(blocked).not.toContain('Cobertura da análise');
  });

  it('marks an old entry as not recorded without claiming that no signal was detected', () => {
    const old = render(states[4].group).details.textContent;

    expect(old).toContain(EVIDENCE_NOT_RECORDED_TEXT);
    expect(old).not.toContain(NO_SIGNALS_TEXT);
    expect(old).not.toContain('Nenhuma falha detectada');
  });

  it('keeps the account as not recorded and the sender in the details at any state', () => {
    for (const { group: g } of states) {
      const { details } = render(g);
      expect(details.textContent).toContain('Não registrada no histórico');
      expect(details.textContent).toContain('Remetente');
    }
  });
});

describe('history regression: signal groups by category', () => {
  const codeOf = (category: string, index = 0): string =>
    SECURITY_RULES.filter((rule) => rule.category === category)[index].legacySignalCode;
  const signal = (code: string, category: string, severity: string) => ({ code, category, severity });
  const real = (category: string, severity: string, index = 0) => signal(codeOf(category, index), category, severity);

  it('has a label for every category and severity the domain can store', () => {
    for (const category of SIGNAL_CATEGORIES) expect(SIGNAL_CATEGORY_LABELS[category]).toBeTruthy();
    for (const severity of SIGNAL_SEVERITIES) expect(SIGNAL_SEVERITY_LABELS[severity]).toBeTruthy();
    expect(Object.keys(SIGNAL_CATEGORY_LABELS).sort()).toEqual([...SIGNAL_CATEGORIES].sort());
  });

  it('orders the groups by the fixed category order, whatever the stored order', () => {
    const reversed = [...SIGNAL_CATEGORIES].reverse().map((category) => real(category, 'low'));
    const groups = buildSignalEvidenceView({ signals: reversed }).signalGroups!;

    expect(groups.map((g) => g.category)).toEqual([...SIGNAL_CATEGORIES]);
    expect(groups.every((g) => g.count === 1)).toBe(true);
    expect(groups.map((g) => g.items[0].code)).toEqual(SIGNAL_CATEGORIES.map((category) => codeOf(category)));
  });

  it('keeps the stored order inside one category and counts each signal', () => {
    const groups = buildSignalEvidenceView({
      signals: [real('link', 'high', 1), real('link', 'info', 0), real('auth', 'critical')],
    }).signalGroups!;

    expect(groups.map((g) => [g.label, g.count])).toEqual([['Autenticação', 1], ['Link', 2]]);
    expect(groups[1].items).toEqual([{ code: codeOf('link', 1), severity: 'alta' }, { code: codeOf('link', 0), severity: 'informativo' }]);
  });

  it('drops signals with an unknown category and omits empty categories', () => {
    const groups = buildSignalEvidenceView({ signals: [signal('x', 'unknown_category', 'low'), real('domain', 'low')] }).signalGroups!;

    expect(groups.map((g) => g.category)).toEqual(['domain']);
  });

  it('separates not recorded (undefined) from recorded empty (no groups) and from malformed', () => {
    expect(buildSignalEvidenceView({}).signalGroups).toBeUndefined();
    expect(buildSignalEvidenceView({ signals: 'text' }).signalGroups).toBeUndefined();
    expect(buildSignalEvidenceView({ signals: [] }).signalGroups).toEqual([]);
    expect(buildSignalEvidenceView({}).authenticationFailure).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(buildSignalEvidenceView({ authenticationFailure: 'bogus' }).authenticationFailure).toBe(EVIDENCE_NOT_RECORDED_TEXT);
  });

  it('renders each category as its own list item in the expanded details', () => {
    const all = SIGNAL_CATEGORIES.map((category) => real(category, 'medium'));
    const { details } = render(group(1, [security(1, { coverage: COVERAGE, signals: all as never, authenticationFailure: 'failed' })]));
    const items = details.walk().filter((node) => node.tagName === 'li').map((node) => node.textContent);

    for (const category of SIGNAL_CATEGORIES) {
      expect(items).toContain(`${SIGNAL_CATEGORY_LABELS[category]} (1): ${codeOf(category)} (média)`);
    }
  });
});

describe('history regression: keyboard and focus on the row', () => {
  const g = group(1, [security(1)]);

  it('makes the summary row focusable, with the details row hidden and out of the tab order', () => {
    const { summary, details, checkbox } = render(g);

    expect(summary.tabIndex).toBe(0);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    expect(details.hidden).toBe(true);
    expect(details.tabIndex).toBe(-1);
    expect(checkbox.getAttribute('aria-label')).toBe('Selecionar esta análise');
  });

  it('opens and closes with Enter, keeping the row in the tab order', () => {
    const { summary, details } = render(g);

    summary.fire('keydown', { key: 'Enter' });
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(details.hidden).toBe(false);

    summary.fire('keydown', { key: 'Enter' });
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    expect(details.hidden).toBe(true);
    expect(summary.tabIndex).toBe(0);
  });

  it('prevents the page scroll when Space opens the row', () => {
    const { summary } = render(g);

    expect(summary.fire('keydown', { key: ' ' }).defaultPrevented).toBe(true);
  });

  it('ignores Tab, Escape and arrow keys, so keyboard navigation is never trapped', () => {
    const { summary, details } = render(g);

    for (const key of ['Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'a']) {
      const event = summary.fire('keydown', { key });
      expect(event.defaultPrevented).toBe(false);
    }
    expect(details.hidden).toBe(true);
  });

  it('does not open the row when Enter is pressed on the checkbox inside it', () => {
    const { summary, details, checkbox } = render(g);

    summary.fire('keydown', { key: 'Enter' }, checkbox);
    expect(details.hidden).toBe(true);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the expanded state of one row independent of the others', () => {
    const first = render(g);
    const second = render(group(2, [security(2)]));

    first.summary.fire('click');
    expect(first.details.hidden).toBe(false);
    expect(second.details.hidden).toBe(true);
  });
});

describe('history regression: filter, sort, page and selection through a queue update', () => {
  function rows(count: number): HistoryRecord[] {
    return Array.from({ length: count }, (_, i) => {
      const id = i + 1;
      const kind = id % 3;
      const entry =
        kind === 0
          ? security(id, { classification: 'possible_phishing', riskScore: 80 })
          : kind === 1
            ? security(id, { classification: 'safe', riskScore: 5 })
            : security(id, { success: false, error: BLOCKED_ERROR, classification: undefined, riskScore: undefined });
      return buildHistoryRecord(group(id, [entry]));
    });
  }

  it('applies search, status filter, sort and pagination in sequence without losing rows', () => {
    const all = rows(60);
    const searched = filterHistoryRows(all, 'assunto');
    const filtered = filterHistoryByStatus(searched, { ...DEFAULT_FILTERS, security: 'possible_phishing' });
    const sorted = sortHistoryRows(filtered, { key: 'date', direction: 'desc' });
    const page = paginateRows(sorted, 1, 10);

    expect(searched).toHaveLength(60);
    expect(filtered).toHaveLength(20);
    expect(page.items).toHaveLength(10);
    expect(page.pageCount).toBe(2);
    expect(page.items[0].key).toBe('m:60');
    expect(sorted.every((row) => row.securityClassification === 'possible_phishing')).toBe(true);
  });

  it('puts blocked and failed rows under the failed filter and keeps them out of the risk sort head', () => {
    const all = rows(9);
    const failed = filterHistoryByStatus(all, { ...DEFAULT_FILTERS, security: 'failed' });
    const byRisk = sortHistoryRows(all, { key: 'risk', direction: 'desc' });

    expect(failed.map((row) => row.key)).toEqual(['m:2', 'm:5', 'm:8']);
    expect(failed.every((row) => row.injectionState === 'blocked')).toBe(true);
    expect(byRisk.slice(-3).every((row) => row.riskScore === null)).toBe(true);
  });

  it('clamps the page and prunes the selection when a reload returns fewer rows', () => {
    const before = rows(60);
    const selected = new Set(before.map((row) => row.key));
    const after = rows(12);
    const pruned = pruneSelection(selected, new Set(after.map((row) => row.key)));
    const page = paginateRows(after, 3, 10);

    expect(pruned.size).toBe(12);
    expect(page.page).toBe(2);
    expect(page.items).toHaveLength(2);
  });

  it('shows an empty page, not an error, when the filter matches nothing after an update', () => {
    const none = filterHistoryRows(rows(5), 'texto que não existe');
    const page = paginateRows(none, 4);

    expect(page).toMatchObject({ items: [], page: 1, pageCount: 1, total: 0 });
  });
});
