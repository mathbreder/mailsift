import { describe, expect, it } from 'vitest';
import {
  RESOLVE_LABEL,
  formatLogTime,
  renderDiagnosticSummary,
  renderLogGroups,
  type RenderDocument,
} from '../../../src/ui/popup/logs-render';
import {
  filterLogRows,
  groupLogRows,
  summarizeDiagnostics,
  type LogFilter,
} from '../../../src/shared/log-diagnostics';
import { formatLogLine, parseLogLine } from '../../../src/shared/log-line';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const MINUTE = 60 * 1000;

/** Records what the renderer does, so the tests can check for markup sinks. */
class FakeElement {
  className = '';
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<() => void>>();
  innerHtmlWrites = 0;
  private text = '';

  constructor(readonly tagName: string) {}

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }

  set innerHTML(_value: string) {
    this.innerHtmlWrites += 1;
  }

  get innerHTML(): string {
    return '';
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  click(): void {
    for (const listener of this.listeners.get('click') ?? []) listener();
  }

  walk(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.walk())];
  }
}

function fakeDocument(): RenderDocument {
  return {
    createElement: (tagName: string) => new FakeElement(tagName) as unknown as HTMLElement,
  };
}

function asElement(node: FakeElement): HTMLElement {
  return node as unknown as HTMLElement;
}

function fresh(): FakeElement {
  return new FakeElement('div');
}

const ALL: LogFilter = { severity: 'all', component: 'all', range: 'all', text: '' };

/** Full pipeline from a stored line to the rendered table, as the popup does it. */
function renderFromLines(lines: string[], filter: LogFilter = ALL): FakeElement {
  const rows = lines.map(parseLogLine);
  const visible = filterLogRows(rows, filter, NOW);
  const container = fresh();
  renderLogGroups(asElement(container), groupLogRows(visible), fakeDocument());
  return container;
}

describe('renderLogGroups', () => {
  it('renders one row per line with time, severity, component and message', () => {
    const iso = new Date(NOW).toISOString();
    const container = renderFromLines([formatLogLine(iso, 'WARN', 'history', 'Entry not found.')]);
    const row = container.children[0];
    expect(row.className).toBe('logs__row logs__row--warn');
    expect(row.children.map((child) => child.className)).toEqual([
      'logs__time',
      'logs__severity',
      'logs__component',
      'logs__message',
    ]);
    expect(row.children[1].textContent).toBe('WARN');
    expect(row.children[2].textContent).toBe('history');
    expect(row.children[3].textContent).toBe('Entry not found.');
  });

  it('shows the repeat count and the first occurrence for a grouped error', () => {
    const lines = [
      formatLogLine(new Date(NOW - 5 * MINUTE).toISOString(), 'ERROR', 'ai', 'boom'),
      formatLogLine(new Date(NOW - MINUTE).toISOString(), 'ERROR', 'ai', 'boom'),
    ];
    const container = renderFromLines(lines);
    expect(container.children).toHaveLength(1);
    const repeat = container.children[0].children.find((child) => child.className === 'logs__repeat');
    expect(repeat?.textContent).toContain('×2');
    expect(repeat?.textContent).toContain('desde');
  });

  it('renders an empty-state line when no row matches', () => {
    const container = renderFromLines([], ALL);
    expect(container.textContent).toContain('Nenhuma linha');
    expect(container.children[0].className).toBe('logs__empty');
  });

  it('replaces previous content on each render', () => {
    const container = fresh();
    renderLogGroups(asElement(container), [], fakeDocument());
    renderLogGroups(asElement(container), [], fakeDocument());
    expect(container.children).toHaveLength(1);
  });
});

describe('regression: untrusted log text is shown as text, never as markup', () => {
  const PAYLOADS = [
    '<script>alert("SYNTHETIC")</script>',
    '<img src="x" onerror="alert(\'SYNTHETIC\')">',
  ];

  it('renders <script> and <img onerror> in the table as plain text', () => {
    const iso = new Date(NOW).toISOString();
    const lines = PAYLOADS.map((payload) => formatLogLine(iso, 'INFO', 'ai', `Echoed ${payload}`));
    const container = renderFromLines(lines);

    const all = container.walk();
    expect(all.some((node) => node.tagName === 'script' || node.tagName === 'img')).toBe(false);
    expect(all.every((node) => node.innerHtmlWrites === 0)).toBe(true);
    for (const payload of PAYLOADS) {
      expect(container.textContent).toContain(`Echoed ${payload}`);
    }
  });

  it('keeps the markup as text in repeated error groups and in the diagnostic summary', () => {
    const iso = new Date(NOW - MINUTE).toISOString();
    const lines = [
      formatLogLine(iso, 'ERROR', 'threat-intel', `Lookup failed ${PAYLOADS[1]}`),
      formatLogLine(iso, 'ERROR', 'threat-intel', `Lookup failed ${PAYLOADS[1]}`),
    ];
    const rows = lines.map(parseLogLine);
    const summaryHost = fresh();
    renderDiagnosticSummary(
      asElement(summaryHost),
      summarizeDiagnostics(rows, NOW, new Map()),
      fakeDocument(),
      () => undefined
    );
    const tableHost = fresh();
    renderLogGroups(asElement(tableHost), groupLogRows(rows), fakeDocument());

    for (const host of [summaryHost, tableHost]) {
      expect(host.walk().some((node) => node.tagName === 'img' || node.tagName === 'script')).toBe(false);
      expect(host.walk().every((node) => node.innerHtmlWrites === 0)).toBe(true);
      expect(host.textContent).toContain(PAYLOADS[1]);
    }
  });
});

describe('renderDiagnosticSummary', () => {
  it('lists active errors with a resolve action and historical errors without one', () => {
    const rows = [
      parseLogLine(formatLogLine(new Date(NOW - MINUTE).toISOString(), 'ERROR', 'ai', 'fresh')),
      parseLogLine(formatLogLine(new Date(NOW - 3 * 60 * MINUTE).toISOString(), 'ERROR', 'ai', 'old')),
    ];
    const summary = summarizeDiagnostics(rows, NOW, new Map());
    const host = fresh();
    const resolved: string[][] = [];
    renderDiagnosticSummary(asElement(host), summary, fakeDocument(), (keys) => resolved.push(keys));

    const buttons = host.walk().filter((node) => node.tagName === 'button');
    expect(buttons.map((node) => node.textContent)).toEqual([RESOLVE_LABEL, RESOLVE_LABEL]);
    expect(buttons[0].attributes.get('type')).toBe('button');

    buttons[0].click();
    expect(resolved).toEqual([[summary.activeErrors[0].key]]);
  });

  it('shows the total, severity and component counts', () => {
    const rows = [
      parseLogLine(formatLogLine(new Date(NOW).toISOString(), 'INFO', 'ai', 'ok')),
      parseLogLine('garbage'),
    ];
    const host = fresh();
    renderDiagnosticSummary(asElement(host), summarizeDiagnostics(rows, NOW, new Map()), fakeDocument(), () => undefined);
    expect(host.textContent).toContain('2 linha(s) · INFO 1 · WARN 0 · ERROR 0 · sem formato 1');
    expect(host.textContent).toContain('ai: 1');
    expect(host.textContent).toContain('Nenhum erro ativo.');
  });

  it('collapses historical errors under a details element', () => {
    const rows = [parseLogLine(formatLogLine(new Date(NOW - 3 * 60 * MINUTE).toISOString(), 'ERROR', 'ai', 'old'))];
    const summary = summarizeDiagnostics(rows, NOW, new Map([[JSON.stringify(['ai', 'old']), NOW]]));
    const host = fresh();
    renderDiagnosticSummary(asElement(host), summary, fakeDocument(), () => undefined);
    const details = host.children.find((child) => child.tagName === 'details');
    expect(details?.textContent).toContain('Histórico de erros (1)');
    expect(details?.walk().some((node) => node.tagName === 'button')).toBe(false);
  });
});

describe('formatLogTime', () => {
  it('shows a dash for an unreadable time and a formatted value otherwise', () => {
    expect(formatLogTime(null)).toBe('—');
    expect(formatLogTime(NOW)).not.toBe('—');
  });
});
