import { describe, expect, it } from 'vitest';
import { buildAnalysisCoverage, type AnalysisCoverage } from '../../../src/domain/analysis-coverage';
import {
  aiStatusNote,
  deterministicClassificationOf,
  deterministicReasons,
  deterministicSummary,
  isSecurityClassification,
  mergeAiProposal,
  POSSIBLE_PHISHING_SCORE_FLOOR,
  type DeterministicEvidence,
} from '../../../src/domain/deterministic-verdict';
import { ESCALATION_SCORE_FLOOR } from '../../../src/domain/security-signal-detector';
import type { DetectedSignal } from '../../../src/domain/security-verdict';

const MARKER = 'MARCADOR-SINTETICO-MS17';

const UNKNOWN: AnalysisCoverage = buildAnalysisCoverage({
  authenticationVerified: false,
  linkTotal: 0,
  linkAnalyzed: 0,
  attachmentTotal: 0,
  attachmentInspected: 0,
  content: { text: 'analyzed', html: 'absent', mime: 'analyzed' },
});

const VERIFIED: AnalysisCoverage = buildAnalysisCoverage({
  authenticationVerified: true,
  linkTotal: 1,
  linkAnalyzed: 1,
  attachmentTotal: 0,
  attachmentInspected: 0,
  content: { text: 'analyzed', html: 'absent', mime: 'analyzed' },
});

const ABSENT_PRIMARY_CONTENT: AnalysisCoverage = buildAnalysisCoverage({
  authenticationVerified: true,
  linkTotal: 0,
  linkAnalyzed: 0,
  attachmentTotal: 0,
  attachmentInspected: 0,
  content: { text: 'absent', html: 'absent', mime: 'analyzed' },
});

function signal(overrides: Partial<DetectedSignal> & { code: string }): DetectedSignal {
  return {
    label: `Rótulo sintético ${overrides.code}`,
    severity: 'medium',
    scoreImpact: 10,
    explanation: `Explicação com ${MARKER} do example.net`,
    ...overrides,
  };
}

const CRITICAL = signal({ code: 'link_text_mismatch', severity: 'critical', scoreImpact: 30 });
const TRUST = signal({ code: 'known_trusted_sender', severity: 'info', scoreImpact: -40 });
const WEAK = signal({ code: 'first_contact', severity: 'low', scoreImpact: 5 });

function evidence(overrides: Partial<DeterministicEvidence> = {}): DeterministicEvidence {
  return {
    riskScore: 0,
    signals: [],
    coverage: VERIFIED,
    ...overrides,
  };
}

describe('deterministicClassificationOf (no AI input)', () => {
  it.each([
    ['clean message with verified authentication', evidence(), 'probably_safe'],
    ['clean message without authentication', evidence({ coverage: UNKNOWN }), 'needs_manual_review'],
    ['authenticated message with no primary content', evidence({ coverage: ABSENT_PRIMARY_CONTENT }), 'needs_manual_review'],
    [
      'user trust mark and verified coverage',
      evidence({ signals: [TRUST], coverage: VERIFIED }),
      'trusted',
    ],
    [
      'user trust mark without authentication',
      evidence({ signals: [TRUST], coverage: UNKNOWN }),
      'trusted',
    ],
    ['weak signal below the floor', evidence({ riskScore: 5, signals: [WEAK] }), 'probably_safe'],
    ['score at the escalation floor', evidence({ riskScore: ESCALATION_SCORE_FLOOR, signals: [WEAK] }), 'suspicious'],
    ['critical signal with a low score', evidence({ riskScore: 30, signals: [CRITICAL] }), 'suspicious'],
    [
      'score at the possible phishing floor',
      evidence({ riskScore: POSSIBLE_PHISHING_SCORE_FLOOR, signals: [WEAK] }),
      'possible_phishing',
    ],
    ['score of 100', evidence({ riskScore: 100, signals: [CRITICAL] }), 'possible_phishing'],
  ])('%s', (_name, input, expected) => {
    expect(deterministicClassificationOf(input)).toBe(expected);
  });

  it('a critical signal is never reported as safe, even with a trust mark', () => {
    const result = deterministicClassificationOf(evidence({ riskScore: 5, signals: [TRUST, CRITICAL] }));
    expect(['suspicious', 'possible_phishing']).toContain(result);
  });

  it('does not turn missing content into a safety claim even with a user trust mark', () => {
    expect(deterministicClassificationOf(evidence({
      signals: [TRUST],
      coverage: ABSENT_PRIMARY_CONTENT,
    }))).toBe('needs_manual_review');
  });

  it.each([
    ['NaN score', evidence({ riskScore: Number.NaN })],
    ['negative score', evidence({ riskScore: -1 })],
    ['score above the cap', evidence({ riskScore: 101 })],
    ['infinite score', evidence({ riskScore: Number.POSITIVE_INFINITY })],
    ['signals that are not a list', evidence({ signals: undefined as unknown as DetectedSignal[] })],
    ['coverage that is null', evidence({ coverage: null as unknown as AnalysisCoverage })],
  ])('fails closed on malformed input: %s', (_name, input) => {
    expect(deterministicClassificationOf(input)).toBe('needs_manual_review');
  });
});

describe('mergeAiProposal (AI can raise, never lower)', () => {
  it('keeps a possible phishing verdict when the AI proposes a safe one', () => {
    const det = deterministicClassificationOf(evidence({ riskScore: 70, signals: [WEAK] }));
    expect(mergeAiProposal(det, 'probably_safe', evidence({ riskScore: 70, signals: [WEAK] }))).toBe(
      'possible_phishing'
    );
  });

  it('keeps a critical suspicious verdict when the AI proposes trusted', () => {
    const ev = evidence({ riskScore: 30, signals: [CRITICAL, TRUST], coverage: VERIFIED });
    const det = deterministicClassificationOf(ev);
    expect(mergeAiProposal(det, 'trusted', ev)).toBe(det);
    expect(det).toBe('suspicious');
  });

  it('keeps the deterministic result when the AI proposes a lower value than it', () => {
    const ev = evidence({ riskScore: 25, signals: [WEAK], coverage: UNKNOWN });
    expect(mergeAiProposal('suspicious', 'probably_safe', ev)).toBe('suspicious');
    expect(mergeAiProposal('suspicious', 'needs_manual_review', ev)).toBe('suspicious');
  });

  it('lets the AI raise a deterministic probably_safe up to what the score supports', () => {
    const low = evidence({ riskScore: 5, signals: [WEAK], coverage: VERIFIED });
    expect(mergeAiProposal('probably_safe', 'suspicious', low)).toBe('probably_safe');

    const supported = evidence({ riskScore: 25, signals: [WEAK], coverage: VERIFIED });
    expect(mergeAiProposal('probably_safe', 'suspicious', supported)).toBe('suspicious');
  });

  it('does not let the AI promote anything to trusted without the user mark', () => {
    const ev = evidence({ riskScore: 0, signals: [], coverage: VERIFIED });
    expect(mergeAiProposal('probably_safe', 'trusted', ev)).toBe('probably_safe');
  });

  it('caps a trusted proposal under unknown coverage', () => {
    const ev = evidence({ riskScore: 0, signals: [], coverage: UNKNOWN });
    expect(mergeAiProposal('needs_manual_review', 'trusted', ev)).toBe('needs_manual_review');
  });

  it('ignores a spam proposal without evidence at the floor', () => {
    const ev = evidence({ riskScore: 5, signals: [WEAK], coverage: VERIFIED });
    expect(mergeAiProposal('probably_safe', 'spam', ev)).toBe('probably_safe');
  });

  it('accepts a spam proposal once the score reaches the floor', () => {
    const ev = evidence({ riskScore: ESCALATION_SCORE_FLOOR, signals: [WEAK], coverage: VERIFIED });
    expect(mergeAiProposal('probably_safe', 'spam', ev)).toBe('spam');
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['unknown label', 'definitely_safe'],
    ['number', 42],
    ['object', { classification: 'trusted' }],
    ['empty string', ''],
  ])('ignores a malformed proposal (%s)', (_name, proposal) => {
    const ev = evidence({ riskScore: 25, signals: [WEAK], coverage: VERIFIED });
    expect(mergeAiProposal('suspicious', proposal, ev)).toBe('suspicious');
  });

  it('ignores any proposal when the score is malformed', () => {
    const ev = evidence({ riskScore: Number.NaN, signals: [WEAK], coverage: VERIFIED });
    expect(mergeAiProposal('needs_manual_review', 'possible_phishing', ev)).toBe('needs_manual_review');
  });
});

describe('isSecurityClassification', () => {
  it('accepts only the closed set', () => {
    expect(isSecurityClassification('possible_phishing')).toBe(true);
    expect(isSecurityClassification('Possible_Phishing')).toBe(false);
    expect(isSecurityClassification(undefined)).toBe(false);
  });
});

describe('deterministic text output', () => {
  it('builds reasons from fixed labels and never from signal explanations', () => {
    const reasons = deterministicReasons(
      evidence({ riskScore: 30, signals: [CRITICAL, CRITICAL], coverage: UNKNOWN })
    );
    expect(reasons).toContain(CRITICAL.label);
    expect(reasons.filter((reason) => reason === CRITICAL.label)).toHaveLength(1);
    expect(JSON.stringify(reasons)).not.toContain(MARKER);
    expect(reasons).toContain('Autenticação do remetente não verificável.');
  });

  it('reports absent primary content with a fixed explanation', () => {
    expect(deterministicReasons(evidence({ coverage: ABSENT_PRIMARY_CONTENT }))).toContain(
      'Conteúdo principal ausente ou incompleto; revise a mensagem manualmente.'
    );
  });

  it('has a summary for every classification and no email text', () => {
    for (const classification of ['trusted', 'probably_safe', 'needs_manual_review', 'suspicious', 'possible_phishing', 'spam'] as const) {
      expect(deterministicSummary(classification)).not.toContain(MARKER);
      expect(deterministicSummary(classification).length).toBeGreaterThan(0);
    }
  });

  it('returns no note when the AI was applied and a note for every other status', () => {
    expect(aiStatusNote({ state: 'applied' })).toBeUndefined();
    expect(aiStatusNote({ state: 'skipped', reason: 'disabled' })).toContain('desativada');
    expect(aiStatusNote({ state: 'unavailable', reason: 'ai_unavailable' })).toContain('indisponível');
    expect(aiStatusNote({ state: 'unavailable', reason: 'ai_timeout' })).toContain('prazo');
    expect(aiStatusNote({ state: 'unavailable', reason: 'ai_contract_error' })).toContain('contrato');
  });
});
