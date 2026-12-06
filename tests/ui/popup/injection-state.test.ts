import { describe, expect, it, vi } from 'vitest';
import {
  HISTORY_TABLE_COLUMN_COUNT,
  NOT_RECORDED_ACCOUNT_TEXT,
  renderHistoryRow,
  type RenderDocument,
} from '../../../src/ui/popup/history-table-render';
import { buildHistoryRecord, type HistoryRecord } from '../../../src/ui/popup/history-table-view';
import { INJECTION_WARNING_NOTE } from '../../../src/domain/deterministic-verdict';
import { PromptInjectionDetectedError } from '../../../src/shared/errors';
import { INJECTION_STATE_LABELS, injectionStateOf } from '../../../src/ui/popup/injection-state';
import { toHistoryTableRow } from '../../../src/ui/popup/history-table';
import type { HistoryTableGroup } from '../../../src/ui/popup/history-table';
import type { HistoryEntry } from '../../../src/infrastructure/ollama/ollama-history';
import type { SecurityHistoryEntry } from '../../../src/infrastructure/ollama/security-verdict-history';

interface FakeEvent {
  key?: string;
  target: unknown;
  stopPropagation(): void;
  preventDefault(): void;
  stopped: boolean;
}

/** Records what the renderer does, so the tests can check for markup sinks. */
class FakeElement {
  className = '';
  hidden = false;
  tabIndex = -1;
  colSpan = 1;
  title = '';
  type = '';
  checked = false;
  indeterminate = false;
  disabled = false;
  value = '';
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();
  innerHtmlWrites = 0;
  private text = '';
  private readonly classes = new Set<string>();

  readonly classList = {
    toggle: (name: string, force?: boolean): boolean => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
    contains: (name: string): boolean => this.classes.has(name),
  };

  constructor(readonly tagName: string, private readonly created: string[]) {
    created.push(tagName);
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.text = value;
  }

  set innerHTML(_value: string) {
    this.innerHtmlWrites += 1;
  }

  get childNodes(): FakeElement[] {
    return this.children;
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, listener: (event: FakeEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  fire(type: string, init: Partial<FakeEvent> = {}, target: FakeElement = this): FakeEvent {
    const event: FakeEvent = {
      target,
      stopped: false,
      stopPropagation() {
        event.stopped = true;
      },
      preventDefault() {},
      ...init,
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  /** Every element in this subtree, including this one. */
  walk(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.walk())];
  }
}

class FakeDocument implements RenderDocument {
  readonly created: string[] = [];

  createElement(tagName: string): HTMLElement {
    return new FakeElement(tagName, this.created) as unknown as HTMLElement;
  }
}

function as(node: unknown): FakeElement {
  return node as FakeElement;
}

function orgEntry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: 'o-1',
    timestamp: '2026-01-01T08:00:00.000Z',
    messageId: 7,
    model: 'llama3.1:8b',
    emailSubject: 'Fatura',
    emailFrom: 'billing@example.com',
    success: true,
    categories: ['billing'],
    summary: 'Resumo da fatura',
    suggestedAction: 'review',
    risk: 'low',
    priority: 'medium',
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

const XSS_SUBJECT = '<img src=x onerror="alert(1)">';
const BLOCKED_ERROR = new PromptInjectionDetectedError(['ignore previous'], 'high').message;

function setup(group: HistoryTableGroup) {
  const doc = new FakeDocument();
  const record: HistoryRecord = buildHistoryRecord(group);
  const actions = as(doc.createElement('div'));
  const rendered = renderHistoryRow(doc, record, group, {
    selected: false,
    actions: actions as unknown as HTMLElement,
    onSelectChange: vi.fn(),
  });
  return { doc, record, summary: as(rendered.summary), details: as(rendered.details) };
}

function securityCellOf(summary: FakeElement): FakeElement {
  return summary.children.find((cell) => cell.className.includes('history-table__security')) as FakeElement;
}

const caveatGroup: HistoryTableGroup = {
  key: 'm:1',
  orgEntries: [],
  securityEntries: [
    securityEntry({ reasons: ['Link para domínio divergente', 'Urgência artificial', INJECTION_WARNING_NOTE] }),
  ],
};

const blockedGroup: HistoryTableGroup = {
  key: 'm:2',
  orgEntries: [],
  securityEntries: [
    securityEntry({ success: false, classification: undefined, riskScore: undefined, reasons: undefined, error: BLOCKED_ERROR }),
  ],
};

describe('injection state: derivation', () => {
  it('flags the caveat even when the note is the last of several reasons', () => {
    expect(buildHistoryRecord(caveatGroup).injectionState).toBe('caveat');
  });

  it('flags a blocked analysis from the stored injection error', () => {
    expect(buildHistoryRecord(blockedGroup).injectionState).toBe('blocked');
  });

  it('flags a blocked organizational classification', () => {
    const state = injectionStateOf(orgEntry({ success: false, error: BLOCKED_ERROR }), undefined);
    expect(state).toBe('blocked');
  });

  it('does not flag an ordinary failure or an ordinary success', () => {
    const failed: HistoryTableGroup = { key: 'm:3', orgEntries: [], securityEntries: [securityEntry({ success: false, error: 'timeout' })] };
    const ok: HistoryTableGroup = { key: 'm:4', orgEntries: [orgEntry()], securityEntries: [securityEntry()] };
    expect(buildHistoryRecord(failed).injectionState).toBe('none');
    expect(buildHistoryRecord(ok).injectionState).toBe('none');
  });

  it('ignores the note when the entry failed or the reasons are malformed', () => {
    const malformed = securityEntry({ reasons: 'x' as unknown as string[] });
    expect(injectionStateOf(undefined, malformed)).toBe('none');
  });

  it('blocked wins over caveat', () => {
    const state = injectionStateOf(orgEntry({ success: false, error: BLOCKED_ERROR }), caveatGroup.securityEntries[0]);
    expect(state).toBe('blocked');
  });

  it('puts the warning in the summarized reason regardless of position', () => {
    expect(toHistoryTableRow(caveatGroup).reason).toBe(INJECTION_WARNING_NOTE);
  });
});

describe('injection state: summary row', () => {
  it('shows the caveat label in the security cell with a data attribute', () => {
    const { summary } = setup(caveatGroup);
    const cell = securityCellOf(summary);
    const badges = cell.walk().filter((n) => n.attributes.get('data-injection') === 'caveat' && n.className.includes('badge'));

    expect(summary.getAttribute('data-injection')).toBe('caveat');
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe(INJECTION_STATE_LABELS.caveat);
    expect(badges[0].className).toContain('badge--injection-caveat');
    expect(cell.textContent).toContain('Possível phishing');
  });

  it('shows the blocked label, distinct from the caveat in text, class and attribute', () => {
    const caveat = setup(caveatGroup).summary;
    const blocked = setup(blockedGroup).summary;
    const blockedBadge = securityCellOf(blocked).walk().find((n) => n.attributes.has('data-injection') && n.className.includes('badge'));
    const caveatBadge = securityCellOf(caveat).walk().find((n) => n.attributes.has('data-injection') && n.className.includes('badge'));

    expect(blockedBadge?.textContent).toBe('Bloqueada: prompt injection');
    expect(caveatBadge?.textContent).toBe('Analisada com ressalva');
    expect(blockedBadge?.textContent).not.toBe(caveatBadge?.textContent);
    expect(blockedBadge?.className).toContain('badge--injection-blocked');
    expect(blocked.getAttribute('data-injection')).toBe('blocked');
    expect(blocked.classList.contains('history-table__row--injection-blocked')).toBe(true);
    expect(caveat.classList.contains('history-table__row--injection-blocked')).toBe(false);
  });

  it('adds no injection marker to an ordinary row', () => {
    const { summary } = setup({ key: 'm:5', orgEntries: [], securityEntries: [securityEntry()] });
    expect(summary.getAttribute('data-injection')).toBeNull();
    expect(summary.walk().some((n) => n.attributes.has('data-injection'))).toBe(false);
  });
});

describe('injection state: details', () => {
  it('explains each state with fixed text', () => {
    const caveat = setup(caveatGroup).details.textContent;
    const blocked = setup(blockedGroup).details.textContent;

    expect(caveat).toContain('Prompt injection');
    expect(caveat).toContain(INJECTION_STATE_LABELS.caveat);
    expect(blocked).toContain(INJECTION_STATE_LABELS.blocked);
    expect(blocked).toContain('Nenhuma classificação foi aplicada');
  });
});

describe('injection state: untrusted content', () => {
  it('renders a malicious subject on a blocked row as text without markup', () => {
    const group: HistoryTableGroup = {
      key: 'm:6',
      orgEntries: [],
      securityEntries: [securityEntry({ success: false, emailSubject: XSS_SUBJECT, error: BLOCKED_ERROR })],
    };
    const { doc, summary, details } = setup(group);
    const subject = summary.children.find((c) => c.className.includes('history-table__subject'));

    expect(subject?.textContent).toBe(XSS_SUBJECT);
    expect([...summary.walk(), ...details.walk()].reduce((n, node) => n + node.innerHtmlWrites, 0)).toBe(0);
    expect(doc.created).not.toContain('img');
    expect(doc.created).not.toContain('script');
  });

  it('never copies stored error text into the injection badge', () => {
    const { summary } = setup({
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ success: false, error: BLOCKED_ERROR + ' <b>x</b>' })],
    });
    const badge = summary.walk().find((n) => n.attributes.get('data-injection') === 'blocked' && n.className.includes('badge'));
    expect(badge?.textContent).toBe(INJECTION_STATE_LABELS.blocked);
  });
});
