import { describe, expect, it } from 'vitest';
import { buildAnalysisCoverage, type AnalysisCoverage } from '../../../src/domain/analysis-coverage';
import {
  constrainClassification,
  detectSecuritySignals,
  type SecuritySignalInput,
} from '../../../src/domain/security-signal-detector';
import type { DetectedSignal } from '../../../src/domain/security-verdict';
import type { SenderProfile } from '../../../src/domain/sender-profile';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';
import { denyNetwork } from '../../support/deny-network';

denyNetwork();

const COMPLETE_COVERAGE: AnalysisCoverage = buildAnalysisCoverage({
  authenticationVerified: true,
  linkTotal: 0,
  linkAnalyzed: 0,
  attachmentTotal: 0,
  attachmentInspected: 0,
  content: { text: 'analyzed', html: 'absent', mime: 'analyzed' },
});

const profile = (over: Partial<SenderProfile> = {}): SenderProfile => ({
  domain: 'example.com',
  displayNames: ['Example'],
  firstSeenAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-01-01T00:00:00.000Z',
  messageCount: 5,
  usualLinkDomains: ['example.com'],
  usualAttachmentTypes: ['.pdf'],
  averageRiskScore: 0,
  userMarkedTrusted: false,
  userMarkedBlocked: false,
  ...over,
});

const BASE_INPUT: SecuritySignalInput = {
  senderDomain: 'example.com',
  subject: 'Relatório sintético',
  body: 'Segue o relatório sintético.',
  links: [],
  attachmentNames: [],
};

const TRUST_CODE = 'known_trusted_sender';

function signalOf(signals: readonly DetectedSignal[], code: string): DetectedSignal | undefined {
  return signals.find((signal) => signal.code === code);
}

describe('blocked sender outranks the trust mark (MS-16 B)', () => {
  it('demotes trusted to needs_manual_review when known_blocked_sender is present', () => {
    const { signals, riskScore } = detectSecuritySignals(
      BASE_INPUT,
      profile({ userMarkedTrusted: true, userMarkedBlocked: true }),
      lookupPublicSuffix
    );

    expect(signalOf(signals, 'known_blocked_sender')?.severity).toBe('critical');
    expect(signalOf(signals, TRUST_CODE)).toBeDefined();
    expect(constrainClassification('trusted', riskScore, signals, COMPLETE_COVERAGE)).toEqual({
      classification: 'needs_manual_review',
      adjusted: true,
      reason: 'blocked_overrides_trust',
    });
  });

  it('keeps the blocked signal at its full impact when trust is also marked', () => {
    const { signals, riskScore } = detectSecuritySignals(
      BASE_INPUT,
      profile({ userMarkedTrusted: true, userMarkedBlocked: true }),
      lookupPublicSuffix
    );

    expect(signalOf(signals, 'known_blocked_sender')?.scoreImpact).toBe(100);
    expect(riskScore).toBe(100);
  });

  it('demotes trusted for an address-level block even without a profile', () => {
    const { signals, riskScore } = detectSecuritySignals(
      {
        ...BASE_INPUT,
        addressTrust: {
          senderAddress: 'alice@example.com',
          byAddress: { 'alice@example.com': { userMarkedBlocked: true } },
          byDomain: {},
        },
      },
      undefined,
      lookupPublicSuffix
    );

    expect(constrainClassification('trusted', riskScore, signals, COMPLETE_COVERAGE)).toMatchObject({
      classification: 'needs_manual_review',
      reason: 'blocked_overrides_trust',
    });
  });

  it('demotes trusted for a blocked signal given directly, regardless of its severity field', () => {
    const blockedOnly: DetectedSignal = {
      code: 'known_blocked_sender',
      label: '',
      severity: 'high',
      scoreImpact: 100,
      explanation: '',
    };
    expect(constrainClassification('trusted', 100, [blockedOnly], COMPLETE_COVERAGE)).toMatchObject({
      classification: 'needs_manual_review',
      reason: 'blocked_overrides_trust',
    });
  });
});

describe('critical evidence is not reduced by the trust mark (MS-16 B)', () => {
  it('keeps a link text mismatch at its full impact and removes the trust reduction', () => {
    const { signals, riskScore } = detectSecuritySignals(
      { ...BASE_INPUT, links: [{ text: 'www.example.net', href: 'https://example.org/relatorio' }] },
      profile({ userMarkedTrusted: true }),
      lookupPublicSuffix
    );

    expect(signalOf(signals, 'link_text_mismatch')?.scoreImpact).toBe(30);
    expect(signalOf(signals, TRUST_CODE)?.scoreImpact).toBe(0);
    expect(riskScore).toBe(45);
  });

  it('keeps a dangerous attachment at its full impact under a trust mark', () => {
    const { signals, riskScore } = detectSecuritySignals(
      { ...BASE_INPUT, attachmentNames: ['relatorio.exe'] },
      profile({ userMarkedTrusted: true }),
      lookupPublicSuffix
    );

    expect(signalOf(signals, 'dangerous_attachment')?.scoreImpact).toBe(30);
    expect(riskScore).toBe(45);
  });

  it('demotes trusted to needs_manual_review when a critical signal is present', () => {
    const { signals, riskScore } = detectSecuritySignals(
      { ...BASE_INPUT, attachmentNames: ['relatorio.exe'] },
      profile({ userMarkedTrusted: true }),
      lookupPublicSuffix
    );

    expect(constrainClassification('trusted', riskScore, signals, COMPLETE_COVERAGE)).toEqual({
      classification: 'needs_manual_review',
      adjusted: true,
      reason: 'critical_evidence_overrides_trust',
    });
  });

  it('keeps the trust reduction when no critical signal is present (negative case)', () => {
    const { signals, riskScore } = detectSecuritySignals(
      {
        ...BASE_INPUT,
        replyToDomain: 'example.org',
        links: [{ text: 'Relatório', href: 'https://example.org/relatorio' }],
        attachmentNames: ['planilha.xlsm'],
      },
      profile({ userMarkedTrusted: true }),
      lookupPublicSuffix
    );

    expect(signals.some((signal) => signal.severity === 'critical')).toBe(false);
    expect(signalOf(signals, TRUST_CODE)?.scoreImpact).toBe(-40);
    expect(riskScore).toBe(5);
    expect(constrainClassification('trusted', riskScore, signals, COMPLETE_COVERAGE)).toEqual({
      classification: 'trusted',
      adjusted: false,
    });
  });

  it('keeps a phishing verdict unchanged when the trust mark is present (not a trust claim)', () => {
    const { signals, riskScore } = detectSecuritySignals(
      { ...BASE_INPUT, attachmentNames: ['relatorio.exe'] },
      profile({ userMarkedTrusted: true }),
      lookupPublicSuffix
    );

    expect(constrainClassification('possible_phishing', riskScore, signals, COMPLETE_COVERAGE)).toEqual({
      classification: 'possible_phishing',
      adjusted: false,
    });
  });

  it('does not change the critical impact when the trust mark is absent', () => {
    const { signals, riskScore } = detectSecuritySignals(
      { ...BASE_INPUT, attachmentNames: ['relatorio.exe'] },
      profile({ userMarkedTrusted: false }),
      lookupPublicSuffix
    );

    expect(signalOf(signals, 'dangerous_attachment')?.scoreImpact).toBe(30);
    expect(signalOf(signals, TRUST_CODE)).toBeUndefined();
    expect(riskScore).toBe(45);
  });
});

describe('malformed signal input for the trust rules', () => {
  it('treats a trust signal without severity as trust (the mark is matched by code)', () => {
    const malformed = {
      code: TRUST_CODE,
      scoreImpact: -40,
    } as unknown as DetectedSignal;
    expect(constrainClassification('trusted', 0, [malformed], COMPLETE_COVERAGE)).toEqual({
      classification: 'trusted',
      adjusted: false,
    });
  });

  it('does not treat a signal without severity as critical', () => {
    const malformed = { code: 'unknown_signal', scoreImpact: 10 } as unknown as DetectedSignal;
    expect(constrainClassification('trusted', 0, [malformed], COMPLETE_COVERAGE)).toEqual({
      classification: 'probably_safe',
      adjusted: true,
      reason: 'trust_requires_user_mark',
    });
  });

  it('demotes trusted to needs_manual_review when a critical signal has no trust mark', () => {
    const critical: DetectedSignal = {
      code: 'dangerous_attachment',
      label: '',
      severity: 'critical',
      scoreImpact: 30,
      explanation: '',
    };
    expect(constrainClassification('trusted', 30, [critical], COMPLETE_COVERAGE)).toMatchObject({
      classification: 'needs_manual_review',
      reason: 'critical_evidence_overrides_trust',
    });
  });

  it('handles an empty signal list without a trust claim as before', () => {
    expect(constrainClassification('trusted', 0, [], COMPLETE_COVERAGE)).toMatchObject({
      classification: 'probably_safe',
      reason: 'trust_requires_user_mark',
    });
  });
});
