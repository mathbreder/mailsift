import { describe, expect, it } from 'vitest';
import {
  detectSecuritySignals,
  type SecuritySignalInput,
} from '../../../src/domain/security-signal-detector';
import {
  applyTrustFlags,
  recordObservation,
  resolveTrustScope,
  shouldUpdateBaseline,
  type SenderProfile,
} from '../../../src/domain/sender-profile';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

const TRUSTED_ADDRESS = 'ceo@paypal-security.com';
const TRUSTED_DOMAIN = 'paypal-security.com';

const COMPROMISED_INPUT: SecuritySignalInput = {
  senderDomain: TRUSTED_DOMAIN,
  subject: 'Atualize seus dados',
  body: 'Segue o novo procedimento.',
  links: [],
  attachmentNames: [],
  authenticationResults: ['mx.trusted.example; dmarc=fail'],
  trustedAuthServIds: ['mx.trusted.example'],
};

const TRUSTED_PROFILE: SenderProfile = {
  domain: TRUSTED_DOMAIN,
  displayNames: ['CEO'],
  firstSeenAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-02-01T00:00:00.000Z',
  messageCount: 10,
  usualLinkDomains: [],
  usualAttachmentTypes: [],
  averageRiskScore: 0,
  userMarkedTrusted: true,
  userMarkedBlocked: false,
};

const codesOf = (signals: readonly { code: string }[]) => signals.map((signal) => signal.code);

describe('first contact', () => {
  it('yields first_contact behavior when no profile exists', () => {
    const { signals } = detectSecuritySignals(
      { ...COMPROMISED_INPUT, senderDomain: 'newsletter.example.org', authenticationResults: [] },
      undefined,
      lookupPublicSuffix
    );
    expect(codesOf(signals)).toContain('first_contact');
  });

  it('does not let a suspicious first contact create a baseline', () => {
    const outcome = recordObservation(undefined, {
      domain: TRUSTED_DOMAIN,
      riskScore: 45,
      linkDomains: [],
      attachmentTypes: [],
      messageId: '<first@paypal-security.com>',
    });
    expect(outcome).toMatchObject({ applied: false, reason: 'suspicious', profile: undefined });
  });

  it('lets a benign first contact create a baseline', () => {
    const outcome = recordObservation(undefined, {
      domain: 'newsletter.example.org',
      riskScore: 5,
      linkDomains: ['newsletter.example.org'],
      attachmentTypes: [],
      messageId: '<first@newsletter.example.org>',
    });
    expect(outcome.applied).toBe(true);
    expect(outcome.profile?.messageCount).toBe(1);
  });
});

describe('compromised trusted sender', () => {
  it('keeps dmarc fail and brand lookalike after applyTrustFlags, even for a trusted address', () => {
    const { signals } = detectSecuritySignals(COMPROMISED_INPUT, TRUSTED_PROFILE, lookupPublicSuffix);
    const trust = resolveTrustScope(
      TRUSTED_ADDRESS,
      { [TRUSTED_ADDRESS]: { userMarkedTrusted: true, userMarkedBlocked: false } },
      { [TRUSTED_DOMAIN]: TRUSTED_PROFILE }
    );

    expect(trust.trusted).toBe(true);

    const remaining = applyTrustFlags(signals, trust);
    expect(codesOf(remaining)).toEqual(expect.arrayContaining(['auth_dmarc_fail', 'brand_lookalike']));
    expect(codesOf(remaining)).not.toContain('known_trusted_sender');
  });

  it('does not treat a compromised trusted sender as a clean baseline update', () => {
    const { signals, riskScore } = detectSecuritySignals(
      COMPROMISED_INPUT,
      TRUSTED_PROFILE,
      lookupPublicSuffix
    );
    expect(shouldUpdateBaseline({ riskScore, signals })).toBe(false);

    const outcome = recordObservation(TRUSTED_PROFILE, {
      domain: TRUSTED_DOMAIN,
      riskScore,
      signals,
      linkDomains: [],
      attachmentTypes: [],
      messageId: '<compromised@paypal-security.com>',
    });
    expect(outcome).toMatchObject({ applied: false, reason: 'suspicious' });
    expect(outcome.profile).toEqual(TRUSTED_PROFILE);
  });
});
