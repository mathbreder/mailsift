import { describe, expect, it } from 'vitest';
import {
  constrainClassification,
  detectSecuritySignals,
  ESCALATION_SCORE_FLOOR,
  type SecuritySignalInput,
} from '../../src/domain/security-signal-detector';
import type { DetectedSignal } from '../../src/domain/security-verdict';
import type { AnalysisCoverage } from '../../src/domain/analysis-coverage';
import type { SenderProfile } from '../../src/domain/sender-profile';
import { lookupPublicSuffix } from '../../src/infrastructure/domain/psl-source';

const DOMAIN = 'example.com';

const COMPLETE_COVERAGE: AnalysisCoverage = {
  level: 'complete',
  authentication: 'verified',
  links: { total: 0, analyzed: 0 },
  attachments: { total: 0, inspected: 0 },
  content: { text: 'analyzed', html: 'absent', mime: 'analyzed' },
};

const TRUSTED_MARK: DetectedSignal = {
  code: 'known_trusted_sender',
  label: 'Remetente confiável marcado pelo usuário',
  severity: 'info',
  scoreImpact: -40,
  explanation: 'O domínio "example.com" foi marcado como confiável pelo usuário.',
};

const FIRST_CONTACT: DetectedSignal = {
  code: 'first_contact',
  label: 'Primeiro contato deste remetente',
  severity: 'info',
  scoreImpact: 5,
  explanation: 'Este é o primeiro e-mail registrado do domínio "example.com".',
};

const BASE_INPUT: SecuritySignalInput = {
  senderDomain: DOMAIN,
  subject: 'Relatório sintético',
  body: 'Segue o relatório sintético.',
  links: [],
  attachmentNames: [],
  contentCoverage: { text: 'analyzed', html: 'absent', mime: 'analyzed' },
};

const markedProfile = (userMarkedTrusted: boolean): SenderProfile => ({
  domain: DOMAIN,
  displayNames: ['Example'],
  firstSeenAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-01-01T00:00:00.000Z',
  messageCount: 5,
  usualLinkDomains: [DOMAIN],
  usualAttachmentTypes: ['.pdf'],
  averageRiskScore: 0,
  userMarkedTrusted,
  userMarkedBlocked: false,
});

describe('constrainClassification: trusted requires a user mark', () => {
  it('keeps trusted when known_trusted_sender is present', () => {
    expect(constrainClassification('trusted', 0, [TRUSTED_MARK], COMPLETE_COVERAGE)).toEqual({
      classification: 'trusted',
      adjusted: false,
    });
  });

  it('downgrades trusted with score 0 and no signals to probably_safe', () => {
    expect(constrainClassification('trusted', 0, [], COMPLETE_COVERAGE)).toEqual({
      classification: 'probably_safe',
      adjusted: true,
      reason: 'trust_requires_user_mark',
    });
  });

  it('downgrades trusted when only unrelated signals are present', () => {
    const result = constrainClassification('trusted', 5, [FIRST_CONTACT], COMPLETE_COVERAGE);
    expect(result).toMatchObject({ classification: 'probably_safe', adjusted: true });
  });

  it('downgrades trusted when the caller omits signals (fail closed)', () => {
    expect(constrainClassification('trusted', 0, [], COMPLETE_COVERAGE)).toEqual({
      classification: 'probably_safe',
      adjusted: true,
      reason: 'trust_requires_user_mark',
    });
  });

  it('downgrades trusted even with a high score when there is no user mark', () => {
    expect(constrainClassification('trusted', 80, [], COMPLETE_COVERAGE)).toMatchObject({
      classification: 'probably_safe',
      reason: 'trust_requires_user_mark',
    });
  });

  it('keeps trusted from a real detector run with a user-trusted profile', () => {
    const { signals, coverage } = detectSecuritySignals(BASE_INPUT, markedProfile(true), lookupPublicSuffix);
    expect(signals.map((signal) => signal.code)).toContain('known_trusted_sender');
    expect(constrainClassification('trusted', 0, signals, coverage)).toEqual({
      classification: 'trusted',
      adjusted: false,
    });
  });

  it('downgrades trusted from a real detector run without a user mark', () => {
    const { signals, riskScore } = detectSecuritySignals(BASE_INPUT, markedProfile(false), lookupPublicSuffix);
    expect(signals.map((signal) => signal.code)).not.toContain('known_trusted_sender');
    expect(constrainClassification('trusted', riskScore, signals, COMPLETE_COVERAGE)).toMatchObject({
      classification: 'probably_safe',
      reason: 'trust_requires_user_mark',
    });
  });

  it('downgrades trusted when there is no sender profile at all', () => {
    const { signals, riskScore } = detectSecuritySignals(BASE_INPUT, undefined, lookupPublicSuffix);
    expect(constrainClassification('trusted', riskScore, signals, COMPLETE_COVERAGE).classification).toBe('probably_safe');
  });
});

describe('constrainClassification: escalation floor (unchanged behavior)', () => {
  it('downgrades suspicious below the floor and records the escalation reason', () => {
    expect(constrainClassification('suspicious', ESCALATION_SCORE_FLOOR - 1, [], COMPLETE_COVERAGE)).toEqual({
      classification: 'probably_safe',
      adjusted: true,
      reason: 'escalation_unsupported',
    });
  });

  it('downgrades possible_phishing with score 0', () => {
    expect(constrainClassification('possible_phishing', 0, [], COMPLETE_COVERAGE)).toMatchObject({
      classification: 'probably_safe',
      adjusted: true,
      reason: 'escalation_unsupported',
    });
  });

  it('keeps suspicious exactly at the floor', () => {
    expect(constrainClassification('suspicious', ESCALATION_SCORE_FLOOR, [], COMPLETE_COVERAGE)).toEqual({
      classification: 'suspicious',
      adjusted: false,
    });
  });

  it('keeps possible_phishing above the floor', () => {
    expect(constrainClassification('possible_phishing', 60, [], COMPLETE_COVERAGE)).toEqual({
      classification: 'possible_phishing',
      adjusted: false,
    });
  });

  it('does not change spam or needs_manual_review at score 0', () => {
    expect(constrainClassification('spam', 0, [])).toEqual({ classification: 'spam', adjusted: false });
    expect(constrainClassification('needs_manual_review', 0, [])).toEqual({
      classification: 'needs_manual_review',
      adjusted: false,
    });
  });

  it('does not change probably_safe', () => {
    expect(constrainClassification('probably_safe', 0, [], COMPLETE_COVERAGE)).toEqual({
      classification: 'probably_safe',
      adjusted: false,
    });
  });

  it('passes an unknown classification through unchanged', () => {
    expect(constrainClassification('definitely_safe', 0, [])).toEqual({
      classification: 'definitely_safe',
      adjusted: false,
    });
  });
});
