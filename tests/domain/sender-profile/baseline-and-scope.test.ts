import { describe, expect, it } from 'vitest';
import {
  CRITICAL_EVIDENCE_CODES,
  applyTrustFlags,
  normalizeTrustAddress,
  recordObservation,
  resolveTrustScope,
  shouldUpdateBaseline,
  type SenderObservation,
  type SenderProfile,
} from '../../../src/domain/sender-profile';

const DOMAIN = 'bank.example.com';

const BENIGN_OBSERVATION: SenderObservation = {
  domain: DOMAIN,
  displayName: 'Bank Notices',
  riskScore: 4,
  linkDomains: [DOMAIN],
  attachmentTypes: ['.pdf'],
  messageId: '<m1@bank.example.com>',
};

const profileOf = (overrides: Partial<SenderProfile> = {}): SenderProfile => ({
  domain: DOMAIN,
  displayNames: [],
  firstSeenAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-01-01T00:00:00.000Z',
  messageCount: 3,
  usualLinkDomains: [DOMAIN],
  usualAttachmentTypes: ['.pdf'],
  averageRiskScore: 3,
  userMarkedTrusted: false,
  userMarkedBlocked: false,
  ...overrides,
});

describe('shouldUpdateBaseline', () => {
  it('accepts a low-risk message without critical evidence', () => {
    expect(shouldUpdateBaseline({ riskScore: 19, signals: [{ code: 'artificial_urgency', severity: 'low' }] })).toBe(true);
  });

  it('rejects a message at the escalation floor (20)', () => {
    expect(shouldUpdateBaseline({ riskScore: 20, signals: [] })).toBe(false);
  });

  it('rejects a message carrying any critical severity', () => {
    expect(
      shouldUpdateBaseline({ riskScore: 5, signals: [{ code: 'link_text_mismatch', severity: 'critical' }] })
    ).toBe(false);
  });

  it('rejects each critical evidence code regardless of its severity', () => {
    for (const code of CRITICAL_EVIDENCE_CODES) {
      expect(shouldUpdateBaseline({ riskScore: 5, signals: [{ code, severity: 'medium' }] }), code).toBe(false);
    }
  });
});

describe('address scope versus domain scope', () => {
  it('does not extend a domain trusted mark to a different address', () => {
    const trust = resolveTrustScope(
      'stranger@bank.example.com',
      {},
      { [DOMAIN]: { userMarkedTrusted: true, userMarkedBlocked: false } }
    );
    expect(trust).toMatchObject({ scope: 'none', trusted: false, domainTrusted: true });
  });

  it('does not extend a domain trusted mark past an address that is itself untrusted', () => {
    const trust = resolveTrustScope(
      'stranger@bank.example.com',
      { 'stranger@bank.example.com': { userMarkedTrusted: false, userMarkedBlocked: false } },
      { [DOMAIN]: { userMarkedTrusted: true, userMarkedBlocked: false } }
    );
    expect(trust.trusted).toBe(false);
  });

  it('trusts an address through its own mark, independent of the domain', () => {
    const trust = resolveTrustScope(
      'Ana <ana@bank.example.com>',
      { 'ana@bank.example.com': { userMarkedTrusted: true, userMarkedBlocked: false } },
      {}
    );
    expect(trust).toMatchObject({ scope: 'address', trusted: true, blocked: false });
  });

  it('lets an address-level block win over an address-level trust', () => {
    const trust = resolveTrustScope(
      'ana@bank.example.com',
      { 'ana@bank.example.com': { userMarkedTrusted: true, userMarkedBlocked: true } },
      {}
    );
    expect(trust).toMatchObject({ scope: 'address', trusted: false, blocked: true });
  });

  it('applies a domain-level block to every address on that domain', () => {
    const trust = resolveTrustScope(
      'anyone@bank.example.com',
      {},
      { [DOMAIN]: { userMarkedTrusted: false, userMarkedBlocked: true } }
    );
    expect(trust).toMatchObject({ scope: 'domain', blocked: true, trusted: false });
  });
});

describe('applyTrustFlags', () => {
  const trusted = { trusted: true };

  it('removes only informational trust-suppressible signals when trusted', () => {
    const remaining = applyTrustFlags(
      [
        { code: 'known_trusted_sender', severity: 'info' },
        { code: 'first_contact', severity: 'info' },
        { code: 'unusual_link_domain', severity: 'medium' },
        { code: 'unusual_attachment_type', severity: 'medium' },
        { code: 'reply_to_mismatch', severity: 'medium' },
      ],
      trusted
    );
    expect(remaining.map((signal) => signal.code)).toEqual([
      'unusual_link_domain',
      'unusual_attachment_type',
      'reply_to_mismatch',
    ]);
  });

  it('never removes high or critical signals, even when they carry a suppressible code', () => {
    const remaining = applyTrustFlags(
      [
        { code: 'unusual_link_domain', severity: 'high' },
        { code: 'known_trusted_sender', severity: 'critical' },
      ],
      trusted
    );
    expect(remaining).toHaveLength(2);
  });

  it('never removes critical evidence codes', () => {
    const signals = CRITICAL_EVIDENCE_CODES.map((code) => ({ code, severity: 'medium' }));
    expect(applyTrustFlags(signals, trusted)).toEqual(signals);
  });

  it('removes nothing when trust is not granted', () => {
    const signals = [{ code: 'known_trusted_sender', severity: 'info' }];
    expect(applyTrustFlags(signals, { trusted: false })).toEqual(signals);
    expect(applyTrustFlags(signals, undefined)).toEqual(signals);
  });
});

describe('dedup of reanalysis', () => {
  it('recording the same message id twice does not change the counters', () => {
    const first = recordObservation(undefined, BENIGN_OBSERVATION);
    expect(first.applied).toBe(true);

    const second = recordObservation(first.profile, BENIGN_OBSERVATION);
    expect(second).toMatchObject({ applied: false, reason: 'duplicate' });
    expect(second.profile).toEqual(first.profile);
    expect(second.profile?.messageCount).toBe(1);
  });

  it('a new message id still updates the profile', () => {
    const first = recordObservation(undefined, BENIGN_OBSERVATION);
    const next = recordObservation(first.profile, { ...BENIGN_OBSERVATION, messageId: '<m2@bank.example.com>' });
    expect(next.applied).toBe(true);
    expect(next.profile?.messageCount).toBe(2);
  });

  it('keeps the recorded message id list bounded', () => {
    let profile: SenderProfile | undefined;
    for (let i = 0; i < 80; i += 1) {
      profile = recordObservation(profile, { ...BENIGN_OBSERVATION, messageId: `<m${i}>` }).profile;
    }
    expect(profile?.recordedMessageIds).toHaveLength(50);
    expect(profile?.recordedMessageIds?.at(-1)).toBe('<m79>');
  });

  it('does not dedupe observations that carry no message id', () => {
    const { messageId: _unused, ...withoutId } = BENIGN_OBSERVATION;
    const first = recordObservation(undefined, withoutId);
    const second = recordObservation(first.profile, withoutId);
    expect(second.profile?.messageCount).toBe(2);
  });
});

describe('malformed input', () => {
  it('resolveTrustScope treats missing or empty addresses as no marks without throwing', () => {
    const index = { [DOMAIN]: { userMarkedTrusted: true, userMarkedBlocked: false } };
    for (const address of [undefined, null, '', '   ', 'no-at-sign', '@bank.example.com', 'user@']) {
      expect(() => resolveTrustScope(address, index, index), String(address)).not.toThrow();
      expect(resolveTrustScope(address, index, index).trusted).toBe(false);
    }
  });

  it('normalizeTrustAddress returns an empty string for non-address input', () => {
    expect(normalizeTrustAddress(undefined)).toBe('');
    expect(normalizeTrustAddress(42)).toBe('');
    expect(normalizeTrustAddress('')).toBe('');
  });

  it('shouldUpdateBaseline fails closed on malformed evidence', () => {
    expect(shouldUpdateBaseline(undefined)).toBe(false);
    expect(shouldUpdateBaseline({ riskScore: Number.NaN })).toBe(false);
    expect(shouldUpdateBaseline({ riskScore: 1, signals: [null as unknown as { code: string; severity: string }] })).toBe(false);
  });

  it('recordObservation rejects an observation without a domain instead of throwing', () => {
    const existing = profileOf();
    for (const domain of ['', undefined, '__proto__']) {
      const outcome = recordObservation(existing, { ...BENIGN_OBSERVATION, domain: domain as string });
      expect(outcome).toMatchObject({ applied: false, reason: 'invalid', profile: existing });
    }
  });

  it('applyTrustFlags tolerates a missing signal list and keeps malformed entries', () => {
    expect(applyTrustFlags(undefined, { trusted: true })).toEqual([]);
    const malformed = [null as unknown as { code: string; severity: string }];
    expect(applyTrustFlags(malformed, { trusted: true })).toEqual(malformed);
  });
});
