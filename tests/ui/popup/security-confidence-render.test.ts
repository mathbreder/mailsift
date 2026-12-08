import { describe, expect, it } from 'vitest';
import { renderHistoryDetails, type RenderDocument } from '../../../src/ui/popup/history-table-render';
import { buildHistoryRecord } from '../../../src/ui/popup/history-table-view';
import type { HistoryTableGroup } from '../../../src/ui/popup/history-table';
import type { SecurityHistoryEntry } from '../../../src/infrastructure/ollama/security-verdict-history';
import { EXPLANATION_REASONS } from '../../../src/domain/grounded-explanations';

/**
 * Security verdict presentation (#93): analysis confidence and model
 * self-assessment are shown as different things, and the security texts follow
 * the requested locale. Synthetic data only (RFC 2606).
 */

class Node {
  className = '';
  private text = '';
  readonly children: Node[] = [];
  private readonly attributes = new Map<string, string>();

  constructor(readonly tagName: string) {}

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.text = value;
  }

  get childNodes(): Node[] {
    return this.children;
  }

  appendChild(child: Node): Node {
    this.children.push(child);
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
}

const doc: RenderDocument = {
  createElement: (tagName: string) => new Node(tagName) as unknown as HTMLElement,
};

const COVERAGE_UNKNOWN = {
  level: 'unknown',
  authentication: 'unverified',
  links: { total: 0, analyzed: 0 },
  attachments: { total: 0, inspected: 0 },
};

const COVERAGE_PARTIAL = {
  level: 'partial',
  authentication: 'verified',
  links: { total: 4, analyzed: 2 },
  attachments: { total: 1, inspected: 1 },
  content: { text: 'analyzed', html: 'absent', mime: 'analyzed' },
};

function securityEntry(overrides: Partial<SecurityHistoryEntry> = {}): SecurityHistoryEntry {
  return {
    id: 's-1',
    timestamp: '2026-01-02T09:00:00.000Z',
    messageId: 7,
    model: 'llama3.1:8b',
    emailSubject: 'Conta suspensa',
    emailFrom: 'alerta@bank.test',
    success: true,
    classification: 'needs_manual_review',
    riskScore: 0,
    confidence: 'low',
    analysisConfidence: 'low',
    coverage: COVERAGE_UNKNOWN,
    summary: 'A análise não foi conclusiva; revise a mensagem manualmente.',
    reasons: ['Autenticação do remetente não verificável.'],
    explanationsVersion: 2,
    observations: [],
    ...overrides,
  };
}

function detailsText(entry: SecurityHistoryEntry, locale?: 'pt' | 'en'): string {
  const group: HistoryTableGroup = { key: 'm:7', orgEntries: [], securityEntries: [entry] };
  const record = buildHistoryRecord(group);
  const actions = doc.createElement('div');
  return (renderHistoryDetails(doc, group, record, actions, locale) as unknown as Node).textContent;
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

describe('confidence sources are not mixed (#93)', () => {
  it('shows the model self-assessment apart from the analysis confidence when the model was applied', () => {
    const text = detailsText(
      securityEntry({ confidence: 'low', analysisConfidence: 'low', modelConfidence: 'high' })
    );

    expect(text).toContain('Autoavaliação do modelo (não calibrada)Alta');
    expect(text).toContain('Confiança da análiseBaixa');
    expect(count(text, 'Confiança')).toBe(1);
  });

  it('shows no model self-assessment when the model was not applied', () => {
    const text = detailsText(securityEntry({ modelConfidence: undefined }));

    expect(text).not.toContain('Autoavaliação do modelo');
    expect(text).toContain('Confiança da análise');
  });

  it('shows a legacy entry as not recorded, instead of reading its old confidence as the analysis one', () => {
    const text = detailsText(
      securityEntry({ confidence: 'high', analysisConfidence: undefined, explanationsVersion: undefined, observations: undefined, coverage: undefined })
    );

    expect(text).not.toContain('Autoavaliação do modelo');
    expect(text).toContain('Confiança da análiseNão registrado no histórico');
    expect(text).toContain('Texto de versão anterior');
  });
});

describe('unknown authentication with zero score does not read as safe (#93)', () => {
  const entry = securityEntry({
    observations: [{ reasonCode: 'AUTHENTICATION_UNVERIFIED', evidenceIds: ['coverage.authentication'] }],
    reasons: [EXPLANATION_REASONS.AUTHENTICATION_UNVERIFIED.template],
  });

  it('shows the review verdict, unknown coverage and not-verified authentication in Portuguese', () => {
    const text = detailsText(entry, 'pt');

    expect(text).toContain('Precisa revisão manual');
    expect(text).toContain('0/100');
    expect(text).toContain('Desconhecida');
    expect(text).toContain('Não verificada');
    expect(text).toContain(EXPLANATION_REASONS.AUTHENTICATION_UNVERIFIED.template);
    expect(text).not.toContain('Provavelmente seguro');
  });

  it('shows the same facts in English, and never a safe verdict', () => {
    const text = detailsText(entry, 'en');

    expect(text).toContain('Needs manual review');
    expect(text).toContain('Unknown');
    expect(text).toContain('Not verified');
    expect(text).toContain('The sender authentication could not be verified in this analysis.');
    expect(text).not.toContain('Probably safe');
  });
});

describe('locale of the security texts (#93)', () => {
  it('renders the partial coverage and the verified explanations in English', () => {
    const text = detailsText(
      securityEntry({
        coverage: COVERAGE_PARTIAL,
        analysisConfidence: 'medium',
        confidence: 'medium',
        observations: [{ reasonCode: 'LINKS_PARTIALLY_ANALYZED', evidenceIds: ['coverage.links'] }],
        reasons: [EXPLANATION_REASONS.LINKS_PARTIALLY_ANALYZED.template],
      }),
      'en'
    );

    expect(text).toContain('Partial');
    expect(text).toContain('Verified');
    expect(text).toContain('Verified explanations');
    expect(text).toContain('Not all links in the message could be analyzed.');
    expect(text).toContain('4 links in total · 2 analyzed');
    expect(text).not.toContain('Explicações verificadas');
  });

  it('shows the stored Portuguese template once, under the verified explanations, not twice', () => {
    const template = EXPLANATION_REASONS.AUTHENTICATION_UNVERIFIED.template;
    const text = detailsText(
      securityEntry({
        observations: [{ reasonCode: 'AUTHENTICATION_UNVERIFIED', evidenceIds: ['coverage.authentication'] }],
        reasons: [template, 'Pedido de senha/código'],
      }),
      'pt'
    );

    expect(count(text, template)).toBe(1);
    expect(text).toContain('Pedido de senha/código');
  });

  it('fails closed to an unavailable text for a reason code this version does not know', () => {
    const pt = detailsText(
      securityEntry({ observations: [{ reasonCode: 'INVENTED_CODE', evidenceIds: [] }] }),
      'pt'
    );
    const en = detailsText(
      securityEntry({ observations: [{ reasonCode: 'INVENTED_CODE', evidenceIds: [] }] }),
      'en'
    );

    expect(pt).toContain('Explicação indisponível');
    expect(en).toContain('Explanation unavailable');
    expect(pt).not.toContain('INVENTED_CODE');
  });
});
