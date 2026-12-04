import { describe, expect, it } from 'vitest';
import {
  detectSecuritySignals,
  type SecuritySignalInput,
} from '../../../src/domain/security-signal-detector';
import type { DetectedSignal } from '../../../src/domain/security-verdict';
import type { SenderProfile, TrustFlagIndex } from '../../../src/domain/sender-profile';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

const DOMAIN = 'bank.example.com';
const ADDRESS = 'ceo@bank.example.com';
const OTHER_ADDRESS = 'clerk@bank.example.com';
const UNUSUAL_LINK = 'https://unknown-cdn.example.net/doc';

const BASE_INPUT: SecuritySignalInput = {
  senderDomain: DOMAIN,
  subject: 'Relatório mensal',
  body: 'Segue o relatório mensal em anexo.',
  links: [],
  attachmentNames: [],
};

const profileOf = (overrides: Partial<SenderProfile> = {}): SenderProfile => ({
  domain: DOMAIN,
  displayNames: ['Bank'],
  firstSeenAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-01-01T00:00:00.000Z',
  messageCount: 5,
  usualLinkDomains: [DOMAIN],
  usualAttachmentTypes: ['.pdf'],
  averageRiskScore: 3,
  userMarkedTrusted: false,
  userMarkedBlocked: false,
  ...overrides,
});

const markedAddress = (address: string, flags: { trusted?: boolean; blocked?: boolean }): TrustFlagIndex => ({
  [address]: { userMarkedTrusted: flags.trusted === true, userMarkedBlocked: flags.blocked === true },
});

const markedDomain = (domain: string, flags: { trusted?: boolean; blocked?: boolean }): TrustFlagIndex => ({
  [domain]: { userMarkedTrusted: flags.trusted === true, userMarkedBlocked: flags.blocked === true },
});

const trustedAddress = (senderAddress = ADDRESS) => ({
  senderAddress,
  byAddress: markedAddress(ADDRESS, { trusted: true }),
  byDomain: {},
});

const codesOf = (signals: readonly DetectedSignal[]): string[] => signals.map((signal) => signal.code);

const detect = (input: SecuritySignalInput, profile?: SenderProfile) =>
  detectSecuritySignals(input, profile, lookupPublicSuffix);

describe('address trust in security verdicts', () => {
  it('removes first contact for a trusted address and lowers the score', () => {
    const baseline = detect(BASE_INPUT);
    const trusted = detect({ ...BASE_INPUT, addressTrust: { ...trustedAddress(), byDomain: {} } });

    expect(codesOf(baseline.signals)).toContain('first_contact');
    expect(codesOf(trusted.signals)).not.toContain('first_contact');
    expect(trusted.riskScore).toBe(baseline.riskScore - 5);
  });

  it('keeps medium-severity behavioral signals (unusual link and attachment) for a trusted address', () => {
    const input: SecuritySignalInput = {
      ...BASE_INPUT,
      subject: 'Atualize seu cadastro imediatamente',
      links: [{ text: 'Abrir', href: UNUSUAL_LINK }],
      attachmentNames: ['relatorio.zip'],
    };
    const profile = profileOf({ usualAttachmentTypes: ['.pdf'] });

    const untrusted = detect(input, profile);
    const trusted = detect({ ...input, addressTrust: trustedAddress() }, profile);

    expect(codesOf(untrusted.signals)).toEqual(
      expect.arrayContaining(['unusual_link_domain', 'unusual_attachment_type', 'artificial_urgency'])
    );
    expect(codesOf(trusted.signals)).toContain('unusual_link_domain');
    expect(codesOf(trusted.signals)).toContain('unusual_attachment_type');
    expect(codesOf(trusted.signals)).toContain('artificial_urgency');
  });

  it('keeps critical evidence (dmarc fail, brand lookalike, punycode) for a trusted address', () => {
    const dmarcFail = detect({
      ...BASE_INPUT,
      senderDomain: 'paypal-security.com',
      authenticationResults: ['mx.trusted.example; dmarc=fail'],
      trustedAuthServIds: ['mx.trusted.example'],
      addressTrust: trustedAddress('ceo@paypal-security.com'),
    });
    expect(codesOf(dmarcFail.signals)).toEqual(
      expect.arrayContaining(['auth_dmarc_fail', 'brand_lookalike'])
    );

    const punycode = detect({
      ...BASE_INPUT,
      senderDomain: 'xn--pypal-4ve.example',
      addressTrust: trustedAddress('ceo@xn--pypal-4ve.example'),
    });
    expect(codesOf(punycode.signals)).toContain('punycode_domain');
  });

  it('keeps critical link and attachment evidence for a trusted address', () => {
    const { signals } = detect({
      ...BASE_INPUT,
      links: [{ text: 'www.bank.example.com', href: 'https://evil.example.net/login' }],
      attachmentNames: ['fatura.pdf.exe'],
      addressTrust: trustedAddress(),
    });

    expect(codesOf(signals)).toEqual(
      expect.arrayContaining(['link_text_mismatch', 'dangerous_attachment'])
    );
  });

  it('does not let a trusted address hide a domain-level block', () => {
    const { signals } = detect(
      { ...BASE_INPUT, addressTrust: trustedAddress() },
      profileOf({ userMarkedBlocked: true })
    );
    const blocked = signals.filter((signal) => signal.code === 'known_blocked_sender');

    expect(blocked).toHaveLength(1);
    expect(blocked[0].severity).toBe('critical');
  });

  it('keeps the domain-level trusted bonus when the address is also trusted', () => {
    const profile = profileOf({ userMarkedTrusted: true });
    const withoutAddress = detect(BASE_INPUT, profile);
    const withAddress = detect({ ...BASE_INPUT, addressTrust: trustedAddress() }, profile);

    expect(codesOf(withAddress.signals)).toContain('known_trusted_sender');
    expect(withAddress.riskScore).toBe(withoutAddress.riskScore);
  });

  it('does not extend a domain trust mark to another address on that domain', () => {
    const domainOnly = {
      senderAddress: OTHER_ADDRESS,
      byAddress: {},
      byDomain: markedDomain(DOMAIN, { trusted: true }),
    };
    const baseline = detect(BASE_INPUT);
    const result = detect({ ...BASE_INPUT, senderDomain: DOMAIN, addressTrust: domainOnly });

    expect(codesOf(result.signals)).toContain('first_contact');
    expect(result.riskScore).toBe(baseline.riskScore);
  });

  it('does not let a trusted sibling address lift the mark to another address', () => {
    const result = detect({
      ...BASE_INPUT,
      addressTrust: {
        senderAddress: OTHER_ADDRESS,
        byAddress: markedAddress(ADDRESS, { trusted: true }),
        byDomain: {},
      },
    });

    expect(codesOf(result.signals)).toContain('first_contact');
  });

  it('raises known_blocked_sender to high when the address is blocked', () => {
    const result = detect({
      ...BASE_INPUT,
      addressTrust: {
        senderAddress: ADDRESS,
        byAddress: markedAddress(ADDRESS, { blocked: true }),
        byDomain: {},
      },
    });
    const blocked = result.signals.filter((signal) => signal.code === 'known_blocked_sender');

    expect(blocked).toHaveLength(1);
    expect(blocked[0].severity).toBe('high');
    expect(blocked[0].scoreImpact).toBe(100);
    expect(result.riskScore).toBe(100);
  });

  it('does not duplicate known_blocked_sender when the domain is already blocked', () => {
    const result = detect(
      {
        ...BASE_INPUT,
        addressTrust: {
          senderAddress: ADDRESS,
          byAddress: markedAddress(ADDRESS, { blocked: true }),
          byDomain: {},
        },
      },
      profileOf({ userMarkedBlocked: true })
    );
    const blocked = result.signals.filter((signal) => signal.code === 'known_blocked_sender');

    expect(blocked).toHaveLength(1);
    expect(blocked[0].severity).toBe('critical');
  });

  it('treats malformed or empty sender addresses as having no marks', () => {
    const baseline = detect(BASE_INPUT);
    const addresses: unknown[] = ['', '   ', 'no-at-sign', '@bank.example.com', 'ceo@', null, undefined, 42];

    for (const senderAddress of addresses) {
      const input = {
        ...BASE_INPUT,
        addressTrust: {
          senderAddress: senderAddress as string,
          byAddress: markedAddress(ADDRESS, { trusted: true, blocked: true }),
          byDomain: markedDomain(DOMAIN, { blocked: true }),
        },
      };

      expect(() => detect(input)).not.toThrow();
      expect(detect(input)).toEqual(baseline);
    }
  });

  it('keeps today behavior when addressTrust is absent', () => {
    const profile = profileOf({ userMarkedTrusted: true });
    const plain = detect(BASE_INPUT, profile);

    expect(detect({ ...BASE_INPUT }, profile)).toEqual(plain);
    expect(codesOf(plain.signals)).toContain('known_trusted_sender');
    expect(codesOf(plain.signals)).not.toContain('first_contact');
    expect(plain.riskScore).toBe(0);
  });
});
