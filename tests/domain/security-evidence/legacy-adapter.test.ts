import { describe, expect, it } from 'vitest';
import {
  detectSecuritySignals as detectSecuritySignalsWithLookup,
  type SecuritySignalInput,
} from '../../../src/domain/security-signal-detector';
import type { SenderProfile } from '../../../src/domain/sender-profile';
import {
  LEGACY_EVIDENCE_CALIBRATION,
  SECURITY_RULES,
  adaptLegacySignals,
  findRuleByLegacySignalCode,
} from '../../../src/domain/security-evidence/index';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

const detectSecuritySignals = (input: SecuritySignalInput, senderProfile?: SenderProfile) =>
  detectSecuritySignalsWithLookup(input, senderProfile, lookupPublicSuffix);

const LEGACY_SIGNAL_CODES = [
  'punycode_domain',
  'brand_lookalike',
  'reply_to_mismatch',
  'link_shortener',
  'ip_literal_link',
  'link_text_mismatch',
  'dangerous_attachment',
  'auth_dmarc_fail',
  'urgent_account_threat',
  'credential_request',
  'unexpected_billing',
  'artificial_urgency',
  'first_contact',
  'known_blocked_sender',
  'known_trusted_sender',
  'unusual_link_domain',
  'unusual_attachment_type',
  'credential_impersonation',
];

const ENRICHED_INPUT: SecuritySignalInput = {
  senderDomain: 'paypal-verify.com',
  replyToDomain: 'other.example.net',
  subject: 'urgente: sua conta será bloqueada',
  body: 'confirme sua senha e pague agora',
  links: [
    { text: 'Clique aqui', href: 'https://bit.ly/abc' },
    { text: 'Clique aqui', href: 'http://192.0.2.10/login' },
    { text: 'www.bank.example', href: 'https://evil.example.net/' },
  ],
  attachmentNames: ['fatura.pdf.exe', 'relatorio.zip'],
  authenticationResults: ['mx.trusted.example; dmarc=fail'],
  trustedAuthServIds: ['mx.trusted.example'],
};

const HISTORY_PROFILE: SenderProfile = {
  domain: 'paypal-verify.com',
  displayNames: [],
  firstSeenAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-02-01T00:00:00.000Z',
  messageCount: 5,
  usualLinkDomains: ['paypal-verify.com'],
  usualAttachmentTypes: ['.pdf'],
  averageRiskScore: 10,
  userMarkedTrusted: false,
  userMarkedBlocked: true,
};

function collectLegacyCodes(): Set<string> {
  const codes = new Set<string>();
  for (const signal of detectSecuritySignals(ENRICHED_INPUT).signals) codes.add(signal.code);
  for (const signal of detectSecuritySignals(ENRICHED_INPUT, HISTORY_PROFILE).signals) codes.add(signal.code);
  for (const signal of detectSecuritySignals({ ...ENRICHED_INPUT, senderDomain: 'xn--pypal-4ve.example' }).signals) {
    codes.add(signal.code);
  }
  for (const signal of detectSecuritySignals({ ...ENRICHED_INPUT, senderDomain: 'example.com' }, { ...HISTORY_PROFILE, userMarkedBlocked: false, userMarkedTrusted: true }).signals) {
    codes.add(signal.code);
  }
  return codes;
}

describe('legacy signal adapter', () => {
  it('exercises every legacy signal id the detector can emit', () => {
    const emitted = [...collectLegacyCodes()].sort();
    expect(emitted).toEqual([...LEGACY_SIGNAL_CODES].sort());
  });

  it('maps every legacy signal id to a registered rule', () => {
    for (const code of LEGACY_SIGNAL_CODES) {
      expect(findRuleByLegacySignalCode(code), code).toBeDefined();
    }
  });

  it('covers each registered rule with exactly one legacy signal id', () => {
    const mapped = SECURITY_RULES.map((rule) => rule.legacySignalCode).sort();
    expect(mapped).toEqual([...LEGACY_SIGNAL_CODES].sort());
  });

  it('adapts detector output into detected evidence with no unmapped codes', () => {
    const { signals } = detectSecuritySignals(ENRICHED_INPUT, HISTORY_PROFILE);
    const result = adaptLegacySignals(signals);

    expect(result.unmappedCodes).toEqual([]);
    expect(result.evidence.every((item) => item.status === 'detected')).toBe(true);
    expect(new Set(result.evidence.map((item) => item.ruleId)).size).toBe(result.evidence.length);
    expect(result.evidence.find((item) => item.ruleId === 'auth.dmarc_fail')).toMatchObject({
      schemaVersion: 1,
      ruleVersion: 1,
      legacySignalCode: 'auth_dmarc_fail',
      references: ['RFC 7489 (DMARC)', 'RFC 8601 (Authentication-Results header)'],
    });
  });

  it('applies the per-rule calibration to every adapted evidence', () => {
    const { evidence } = adaptLegacySignals([{ code: 'credential_request' }]);
    expect(evidence).toHaveLength(1);
    const calibration = LEGACY_EVIDENCE_CALIBRATION['content.credential_request'];
    expect(evidence[0]).toMatchObject({
      detectionConfidence: calibration.detectionConfidence,
      phishingConfidence: calibration.phishingConfidence,
      falsePositiveRisk: calibration.falsePositiveRisk,
    });
  });

  it('collapses repeated legacy codes into one evidence per rule', () => {
    const { evidence } = adaptLegacySignals([
      { code: 'link_text_mismatch' },
      { code: 'link_text_mismatch' },
    ]);
    expect(evidence.map((item) => item.ruleId)).toEqual(['link.text_mismatch']);
  });

  it('reports legacy codes without a registered rule instead of inventing one', () => {
    const { evidence, unmappedCodes } = adaptLegacySignals([
      { code: 'made_up_signal' },
      { code: 'made_up_signal' },
      { code: 'first_contact' },
    ]);
    expect(unmappedCodes).toEqual(['made_up_signal']);
    expect(evidence.map((item) => item.ruleId)).toEqual(['history.first_contact']);
  });

  it('does not mutate the legacy signals it reads', () => {
    const { signals } = detectSecuritySignals(ENRICHED_INPUT, HISTORY_PROFILE);
    const snapshot = JSON.stringify(signals);
    adaptLegacySignals(signals);
    expect(JSON.stringify(signals)).toBe(snapshot);
  });
});
