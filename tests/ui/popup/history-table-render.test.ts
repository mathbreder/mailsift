import { describe, expect, it, vi } from 'vitest';
import {
  HISTORY_TABLE_COLUMN_COUNT,
  NOT_RECORDED_ACCOUNT_TEXT,
  renderHistoryRow,
  type RenderDocument,
} from '../../../src/ui/popup/history-table-render';
import { buildHistoryRecord, type HistoryRecord } from '../../../src/ui/popup/history-table-view';
import type { HistoryTableGroup } from '../../../src/ui/popup/history-table';
import type { HistoryEntry } from '../../../src/infrastructure/ollama/ollama-history';
import type { SecurityHistoryEntry } from '../../../src/infrastructure/ollama/security-verdict-history';
import {
  correctionSuccessFeedback,
  renderVerdictCorrectionView,
} from '../../../src/ui/popup/verdict-correction-view';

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
  id = '';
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
    this.children = [];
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

  append(...children: FakeElement[]): void {
    for (const child of children) this.appendChild(child);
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

  async fireAsync(type: string, init: Partial<FakeEvent> = {}): Promise<void> {
    const event: FakeEvent = {
      target: this,
      stopped: false,
      stopPropagation() { event.stopped = true; },
      preventDefault() {},
      ...init,
    };
    await Promise.all((this.listeners.get(type) ?? []).map((listener) => listener(event)));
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

function findByAttribute(root: FakeElement, name: string, value: string): FakeElement | undefined {
  return root.walk().find((node) => node.getAttribute(name) === value);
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
const XSS_SENDER = '<script>alert(2)</script>';

function setup(group: HistoryTableGroup, overrides: { selected?: boolean; locale?: 'pt' | 'en'; onSelectChange?: (key: string, checked: boolean) => void } = {}) {
  const doc = new FakeDocument();
  const record: HistoryRecord = buildHistoryRecord(group);
  const actions = as(doc.createElement('div'));
  const onSelectChange = overrides.onSelectChange ?? vi.fn();
  const rendered = renderHistoryRow(doc, record, group, {
    selected: overrides.selected ?? false,
    locale: overrides.locale,
    actions: actions as unknown as HTMLElement,
    onSelectChange,
  });
  return { doc, record, rendered, summary: as(rendered.summary), details: as(rendered.details), checkbox: as(rendered.checkbox), onSelectChange };
}

function cellsOf(summary: FakeElement): FakeElement[] {
  return summary.children;
}

describe('renderHistoryRow: untrusted content', () => {
  const group: HistoryTableGroup = {
    key: 'm:7',
    orgEntries: [orgEntry({ emailSubject: XSS_SUBJECT, emailFrom: XSS_SENDER })],
    securityEntries: [securityEntry({ emailSubject: XSS_SUBJECT, emailFrom: XSS_SENDER, reasons: [XSS_SUBJECT] })],
  };

  it('writes the subject with textContent, so an <img onerror> stays plain text', () => {
    const { summary } = setup(group);
    const subjectCell = cellsOf(summary).find((cell) => cell.className.includes('history-table__subject'));

    expect(subjectCell?.textContent).toBe(XSS_SUBJECT);
  });

  it('never calls innerHTML and never creates an img or script element', () => {
    const { doc, summary, details } = setup(group);
    const everything = [...summary.walk(), ...details.walk()];

    expect(everything.reduce((total, node) => total + node.innerHtmlWrites, 0)).toBe(0);
    expect(doc.created).not.toContain('img');
    expect(doc.created).not.toContain('script');
  });

  it('shows the sender as text in the secondary column and in the details', () => {
    const { summary, details } = setup(group);
    const senderCell = cellsOf(summary).find((cell) => cell.className.includes('history-table__sender'));

    expect(senderCell?.textContent).toBe(XSS_SENDER);
    expect(details.textContent).toContain(XSS_SENDER);
    expect(details.walk().some((node) => node.tagName === 'img')).toBe(false);
  });

  it('keeps the injected reason inside the details as text', () => {
    const { details } = setup(group);

    expect(details.textContent).toContain(XSS_SUBJECT);
    expect(details.walk().filter((node) => node.tagName === 'img')).toHaveLength(0);
  });
});

describe('verdict correction panel', () => {
  const entry = securityEntry({ id: 'verdict-1', classification: 'suspicious' });

  it('shows original and effective verdict separately and exposes accessible controls', () => {
    const doc = new FakeDocument();
    const panel = as(renderVerdictCorrectionView(doc, {
      entries: [entry],
      corrections: [{
        id: 'correction-1', verdictId: entry.id, correctedClassification: 'spam',
        reasonCode: 'missed_threat', correctedAt: '2026-12-07T10:00:00.000Z', source: 'user',
      }],
      locale: 'pt', onCorrect: vi.fn(async () => 'salvo'), onReanalyze: vi.fn(async () => 'reanalisado'),
    }));

    expect(panel.textContent).toContain('Veredito original:');
    expect(panel.textContent).toContain('Suspeito');
    expect(panel.textContent).toContain('Spam');
    expect(panel.textContent).toContain('Correção do usuário');
    expect(findByAttribute(panel, 'aria-label', 'Veredito a corrigir')).toBeDefined();
    expect(findByAttribute(panel, 'aria-label', 'Correção')).toBeDefined();
    expect(findByAttribute(panel, 'aria-label', 'Motivo')).toBeDefined();
    expect(findByAttribute(panel, 'aria-live', 'polite')?.getAttribute('role')).toBe('status');
  });

  it('submits only the chosen correction and reason and reports success', async () => {
    const doc = new FakeDocument();
    const onCorrect = vi.fn(async () => 'Correção salva.');
    const panel = as(renderVerdictCorrectionView(doc, {
      entries: [entry], corrections: [], locale: 'pt', onCorrect, onReanalyze: vi.fn(async () => 'ok'),
    }));
    const classification = findByAttribute(panel, 'aria-label', 'Correção')!;
    const reason = findByAttribute(panel, 'aria-label', 'Motivo')!;
    classification.value = 'spam';
    reason.value = 'missed_threat';
    classification.fire('change');
    reason.fire('change');
    const button = panel.walk().find((node) => node.tagName === 'button' && node.textContent === 'Salvar correção')!;

    expect(button.disabled).toBe(false);
    await button.fireAsync('click');

    expect(onCorrect).toHaveBeenCalledWith('verdict-1', 'spam', 'missed_threat');
    expect(findByAttribute(panel, 'role', 'status')?.textContent).toBe('Correção salva.');
  });

  it('localizes successful correction and reanalysis feedback in both supported locales', () => {
    expect(correctionSuccessFeedback('pt', 'saved')).toContain('Correção salva.');
    expect(correctionSuccessFeedback('en', 'saved')).toContain('Correction saved.');
    expect(correctionSuccessFeedback('pt', 'reanalyzed')).toContain('Reanálise concluída.');
    expect(correctionSuccessFeedback('en', 'reanalyzed')).toContain('Reanalysis completed.');
  });

  it('reports a sanitized failure without displaying thrown details', async () => {
    const doc = new FakeDocument();
    const panel = as(renderVerdictCorrectionView(doc, {
      entries: [entry], corrections: [], locale: 'en',
      onCorrect: vi.fn(async () => { throw new Error('private storage detail'); }),
      onReanalyze: vi.fn(async () => 'ok'),
    }));
    const classification = findByAttribute(panel, 'aria-label', 'Correction')!;
    const reason = findByAttribute(panel, 'aria-label', 'Reason')!;
    classification.value = 'spam';
    reason.value = 'missed_threat';
    classification.fire('change');
    reason.fire('change');
    const button = panel.walk().find((node) => node.tagName === 'button' && node.textContent === 'Save correction')!;
    await button.fireAsync('click');

    const status = findByAttribute(panel, 'role', 'status')!;
    expect(status.textContent).toBe('Could not save the correction.');
    expect(panel.textContent).not.toContain('private storage detail');
  });
});

describe('renderHistoryRow: columns', () => {
  const group: HistoryTableGroup = {
    key: 'm:7',
    orgEntries: [orgEntry()],
    securityEntries: [securityEntry()],
  };

  it('renders one cell per column with the selection cell first', () => {
    const { summary } = setup(group);

    expect(cellsOf(summary)).toHaveLength(HISTORY_TABLE_COLUMN_COUNT);
    expect(cellsOf(summary)[0].className).toBe('history-table__select');
  });

  it('marks sender, account and organizational status as secondary columns', () => {
    const { summary } = setup(group);
    const secondary = cellsOf(summary).filter((cell) => cell.className.includes('history-table__col--secondary'));

    expect(secondary.map((cell) => cell.className)).toEqual([
      'history-table__col--secondary history-table__sender',
      'history-table__col--secondary history-table__account',
      'history-table__col--secondary history-table__organizational',
    ]);
  });

  it('shows the security label with its score in the security column', () => {
    const { summary } = setup(group);
    const security = cellsOf(summary).find((cell) => cell.className === 'history-table__security');

    expect(security?.textContent).toBe('Possível phishing · 80');
  });

  it('shows the account as not recorded, never as an invented value', () => {
    const { summary, details } = setup(group);
    const account = cellsOf(summary).find((cell) => cell.className.includes('history-table__account'));

    expect(account?.textContent).toBe('—');
    expect(details.textContent).toContain(NOT_RECORDED_ACCOUNT_TEXT);
  });

  it('shows the full sender and organizational status in the expanded details', () => {
    const { details } = setup(group);

    expect(details.textContent).toContain('alerta@bank.test');
    expect(details.textContent).toContain('billing');
  });

  it('starts collapsed and toggles on click, with aria-expanded updated', () => {
    const { summary, details } = setup(group);

    expect(details.hidden).toBe(true);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    summary.fire('click');
    expect(details.hidden).toBe(false);
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(summary.classList.contains('history-table__row--open')).toBe(true);
    summary.fire('click');
    expect(details.hidden).toBe(true);
  });

  it('toggles with Enter and Space on the row itself', () => {
    const { summary, details } = setup(group);

    summary.fire('keydown', { key: 'Enter' });
    expect(details.hidden).toBe(false);
    summary.fire('keydown', { key: ' ' });
    expect(details.hidden).toBe(true);
  });

  it('does not toggle the row when Space is pressed on the checkbox inside it', () => {
    const { summary, details, checkbox } = setup(group);

    summary.fire('keydown', { key: ' ', target: checkbox });

    expect(details.hidden).toBe(true);
  });
});

describe('renderHistoryRow: selection', () => {
  const group: HistoryTableGroup = { key: 'm:7', orgEntries: [orgEntry()], securityEntries: [] };

  it('reflects the selected state in the checkbox', () => {
    expect(setup(group, { selected: true }).checkbox.checked).toBe(true);
    expect(setup(group).checkbox.checked).toBe(false);
  });

  it('reports the key and the new state when the checkbox changes', () => {
    const onSelectChange = vi.fn();
    const { checkbox } = setup(group, { onSelectChange });

    checkbox.checked = true;
    checkbox.fire('change');

    expect(onSelectChange).toHaveBeenCalledWith('m:7', true);
  });

  it('does not expand the row when the checkbox is clicked', () => {
    const { checkbox, details } = setup(group);

    const event = checkbox.fire('click');

    expect(event.stopped).toBe(true);
    expect(details.hidden).toBe(true);
  });
});

describe('renderHistoryRow: security status without a successful analysis', () => {
  it('shows Falhou for a failed security analysis and Sem análise when none exists', () => {
    const failed = setup({
      key: 'm:1',
      orgEntries: [],
      securityEntries: [securityEntry({ success: false, error: 'timeout', classification: undefined })],
    });
    const none = setup({ key: 'm:2', orgEntries: [orgEntry()], securityEntries: [] });

    const failedCell = cellsOf(failed.summary).find((cell) => cell.className === 'history-table__security');
    const noneCell = cellsOf(none.summary).find((cell) => cell.className === 'history-table__security');

    expect(failedCell?.textContent).toBe('Falhou');
    expect(noneCell?.textContent).toBe('Sem análise');
  });
});

describe('renderHistoryRow: structured security evidence', () => {
  const COVERAGE = {
    level: 'partial',
    authentication: 'verified',
    links: { total: 4, analyzed: 2 },
    attachments: { total: 1, inspected: 1 },
    content: { text: 'analyzed', html: 'absent', mime: 'analyzed' },
  };

  function detailText(details: FakeElement): string {
    return details.textContent;
  }

  it('shows each evidence kind as a labelled row in the expanded details', () => {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ coverage: COVERAGE, analysisConfidence: 'medium' })],
    };
    const { details } = setup(group);
    const text = detailText(details);

    expect(text).toContain('Evidências de segurança');
    expect(text).toContain('Autenticação');
    expect(text).toContain('Verificada');
    expect(text).toContain('4 links no total · 2 analisados');
    expect(text).toContain('1 anexo · 1 inspecionado só pelo nome');
    expect(text).toContain('Cobertura da análise');
    expect(text).toContain('Parcial');
    expect(text).toContain('Confiança da análise');
    expect(text).toContain('Média');
  });

  it('states that signals are not recorded, instead of inventing them', () => {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ coverage: COVERAGE, analysisConfidence: 'medium' })],
    };
    const { details } = setup(group);

    expect(detailText(details)).toContain('Sinais detectados');
    expect(detailText(details)).toContain('Não registrado no histórico');
  });

  it('shows not-recorded values for an entry saved before the evidence fields existed', () => {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry()],
    };
    const { details } = setup(group);

    expect(detailText(details)).toContain('Evidências de segurança');
    expect(detailText(details).split('Não registrado no histórico').length - 1).toBeGreaterThanOrEqual(5);
  });

  it('does not show evidence for a failed analysis, which has no coverage', () => {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ success: false, error: 'Falha de rede' })],
    };
    const { details } = setup(group);

    expect(detailText(details)).not.toContain('Evidências de segurança');
  });

  it('never renders injected markup from malformed evidence fields', () => {
    const payload = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [
        securityEntry({
          coverage: {
            level: payload,
            authentication: payload,
            links: { total: payload, analyzed: 0 },
            attachments: { total: 1, inspected: payload },
          } as unknown as SecurityHistoryEntry['coverage'],
          analysisConfidence: payload as unknown as SecurityHistoryEntry['analysisConfidence'],
        }),
      ],
    };
    const { doc, details, summary } = setup(group);
    const everything = [...summary.walk(), ...details.walk()];

    expect(everything.reduce((total, node) => total + node.innerHtmlWrites, 0)).toBe(0);
    expect(doc.created).not.toContain('img');
    expect(doc.created).not.toContain('script');
    expect(detailText(details)).not.toContain('onerror');
    expect(detailText(details)).toContain('Evidências de segurança');
  });
});

describe('renderHistoryRow: model confidence provenance (#93)', () => {
  it.each([
    ['pt', 'Autoavaliação do modelo (não calibrada)', 'Confiança da análise', 'Não registrado no histórico', 'Alta'],
    ['en', 'Model self-assessment (uncalibrated)', 'Analysis confidence', 'Not recorded in history', 'High'],
  ] as const)('shows malformed model confidence as unknown in %s without replacing analysis confidence', (locale, modelLabel, analysisLabel, unknownText, analysisValue) => {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({
        coverage: {
          level: 'complete',
          authentication: 'verified',
          links: { total: 0, analyzed: 0 },
          attachments: { total: 0, inspected: 0 },
          content: { text: 'complete' },
        },
        analysisConfidence: 'high',
        modelConfidence: 'unrecognized-level',
      })],
    };
    const { details } = setup(group, { locale });

    expect(details.textContent).toContain(`${modelLabel}${unknownText}`);
    expect(details.textContent).toContain(`${analysisLabel}${analysisValue}`);
  });
});

describe('renderHistoryRow: signal categories and authentication failure', () => {
  const COVERAGE = {
    level: 'unknown',
    authentication: 'unverified',
    links: { total: 0, analyzed: 0 },
    attachments: { total: 0, inspected: 0 },
  };

  function render(overrides: Partial<SecurityHistoryEntry>) {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ coverage: COVERAGE, analysisConfidence: 'low', ...overrides })],
    };
    return setup(group);
  }

  it('shows signals grouped by category with severity and the failure state', () => {
    const { details } = render({
      signals: [
        { code: 'link_shortener', category: 'link', severity: 'medium' },
        { code: 'link_text_mismatch', category: 'link', severity: 'high' },
        { code: 'credential_request', category: 'content', severity: 'high' },
      ],
      authenticationFailure: 'failed',
    });
    const text = details.textContent;

    expect(text).toContain('Falha de autenticação');
    expect(text).toContain('Falha de autenticação detectada');
    expect(text).toContain('Link (2): link_shortener (média), link_text_mismatch (alta)');
    expect(text).toContain('Conteúdo (1): credential_request (alta)');
  });

  it('distinguishes no signals detected from not recorded', () => {
    const empty = render({ signals: [], authenticationFailure: 'unknown' }).details.textContent;
    expect(empty).toContain('Nenhum sinal detectado');
    expect(empty).toContain('Desconhecido: autenticação não verificável');

    const old = render({}).details.textContent;
    expect(old).not.toContain('Nenhum sinal detectado');
    expect(old).toContain('Não registrado no histórico');
  });

  it('renders stored values through textContent only, ignoring malformed items', () => {
    const payload = '<img src=x onerror="alert(1)">';
    const { doc, details, summary } = render({
      signals: [
        { code: payload, category: 'link', severity: 'low' },
        { code: 'link_shortener', category: payload, severity: 'low' },
        { code: 'link_shortener', category: 'link', severity: payload },
        { code: 'link_shortener', category: 'link', severity: 'low' },
      ] as unknown as SecurityHistoryEntry['signals'],
      authenticationFailure: payload as unknown as SecurityHistoryEntry['authenticationFailure'],
    });
    const everything = [...summary.walk(), ...details.walk()];

    expect(everything.reduce((total, node) => total + node.innerHtmlWrites, 0)).toBe(0);
    expect(doc.created).not.toContain('img');
    expect(details.textContent).not.toContain('onerror');
    expect(details.textContent).toContain('Link (1): link_shortener (baixa)');
  });
});

describe('renderHistoryRow: grounded explanation provenance (#92)', () => {
  it('labels the advisory candidate separately from the deterministic effective verdict', () => {
    const group: HistoryTableGroup = {
      key: 'm:7', orgEntries: [],
      securityEntries: [securityEntry({ classification: 'suspicious', deterministicClassification: 'suspicious', aiRecommendation: 'spam', rolloutMode: 'advisory' })],
    };
    const { details } = setup(group);
    expect(details.textContent).toContain('Veredito efetivo determinístico');
    expect(details.textContent).toContain('Candidato validado da IA (separado do veredito efetivo)');
    expect(details.textContent).toContain('Spam');
  });

  it('never renders an AI candidate for a shadow history item', () => {
    const group: HistoryTableGroup = {
      key: 'm:7', orgEntries: [],
      securityEntries: [securityEntry({ aiRecommendation: 'spam', rolloutMode: 'shadow' })],
    };
    const { details } = setup(group);
    expect(details.textContent).not.toContain('Candidato validado da IA');
  });

  it.each([
    ['pt', 'Modo de rollout', 'Não registrado no histórico'],
    ['en', 'Rollout mode', 'Not recorded in history'],
  ] as const)('does not certify an AI candidate for an unknown rollout mode in %s', (locale, modeLabel, unknownModeText) => {
    const group: HistoryTableGroup = {
      key: 'm:7', orgEntries: [],
      securityEntries: [securityEntry({
        aiRecommendation: 'spam',
        rolloutMode: 'future-mode' as unknown as SecurityHistoryEntry['rolloutMode'],
      })],
    };
    const { details } = setup(group, { locale });

    expect(details.textContent).toContain(modeLabel);
    expect(details.textContent).toContain(unknownModeText);
    expect(details.textContent).not.toContain(locale === 'pt' ? 'Veredito efetivo determinístico' : 'Effective deterministic verdict');
    expect(details.textContent).not.toContain(locale === 'pt' ? 'Candidato validado da IA' : 'Validated AI candidate');
  });

  it('marks free text saved before grounded explanations as unverified, and keeps it visible', () => {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ reasons: ['Domínio recém-registrado'] })],
    };
    const { details } = setup(group);

    expect(details.textContent).toContain('Texto de versão anterior, não verificado contra as evidências');
    expect(details.textContent).toContain('Domínio recém-registrado');
  });

  it('does not mark an entry saved with application-rendered explanations', () => {
    const group: HistoryTableGroup = {
      key: 'm:7',
      orgEntries: [],
      securityEntries: [securityEntry({ explanationsVersion: 2, reasons: ['Primeiro contato registrado.'] })],
    };
    const { details } = setup(group);

    expect(details.textContent).not.toContain('não verificado contra as evidências');
  });

  it('groups security entries by verified stable identity across numeric IDs, separates legacy entries, and gates reanalysis button', async () => {
    const { groupHistoryEntries } = await import('../../../src/ui/popup/history-table');
    const sec1 = securityEntry({ id: 's-1', messageId: 101, headerMessageId: '<m1@example.invalid>', accountId: 'acct-a', timestamp: '2026-12-07T09:00:00Z' });
    const sec2 = securityEntry({ id: 's-2', messageId: 999, headerMessageId: '<m1@example.invalid>', accountId: 'acct-a', timestamp: '2026-12-07T10:00:00Z' });
    const otherAcct = securityEntry({ id: 's-3', messageId: 101, headerMessageId: '<m1@example.invalid>', accountId: 'acct-b', timestamp: '2026-12-07T11:00:00Z' });
    const legacy = securityEntry({ id: 's-leg', messageId: 101, timestamp: '2026-12-07T08:00:00Z' });

    const groups = groupHistoryEntries([], [sec1, sec2, otherAcct, legacy]);
    expect(groups).toHaveLength(3);
    expect(groups.find((g) => g.securityEntries.some((e) => e.id === 's-1'))?.securityEntries.map((e) => e.id)).toEqual(['s-1', 's-2']);
    expect(groups.find((g) => g.securityEntries.some((e) => e.id === 's-leg'))?.securityEntries.map((e) => e.id)).toEqual(['s-leg']);

    const { renderHistoryDetails } = await import('../../../src/ui/popup/history-table-render');
    const verifiedGroup = groups.find((g) => g.securityEntries.some((e) => e.id === 's-1'))!;
    const legacyGroup = groups.find((g) => g.securityEntries.some((e) => e.id === 's-leg'))!;
    const doc = new FakeDocument();
    const actions = doc.createElement('div');
    const correctionOptions = { onCorrect: vi.fn(async () => 'ok'), onReanalyze: vi.fn(async () => 'ok') };
    const verifiedDetails = renderHistoryDetails(doc, verifiedGroup, buildHistoryRecord(verifiedGroup), actions, 'pt', correctionOptions) as unknown as FakeElement;
    const legacyDetails = renderHistoryDetails(doc, legacyGroup, buildHistoryRecord(legacyGroup), actions, 'pt', correctionOptions) as unknown as FakeElement;

    const verifiedBtn = verifiedDetails.walk().find((n) => n.tagName === 'button' && n.textContent.includes('Solicitar reanálise')) as (FakeElement & { disabled?: boolean }) | undefined;
    const legacyBtn = legacyDetails.walk().find((n) => n.tagName === 'button' && n.textContent.includes('Solicitar reanálise')) as (FakeElement & { disabled?: boolean }) | undefined;
    expect(verifiedBtn?.disabled).toBe(false);
    expect(legacyBtn?.disabled).toBe(true);
  });
});
