import { describe, expect, it } from 'vitest';
import {
  SECURITY_RULE_IDS,
  SECURITY_RULE_REGISTRY_VERSION,
  SECURITY_RULES,
  findRuleByLegacySignalCode,
  getSecurityRule,
  isSecurityRuleId,
} from '../../../src/domain/security-evidence/index';

const EXPECTED_RULE_IDS = [
  'auth.dmarc_fail',
  'domain.punycode',
  'domain.brand_lookalike',
  'sender.reply_to_mismatch',
  'link.shortener',
  'link.ip_literal',
  'link.text_mismatch',
  'attachment.dangerous_extension',
  'content.urgent_account_threat',
  'content.credential_request',
  'content.unexpected_billing',
  'content.artificial_urgency',
  'history.first_contact',
  'history.known_blocked_sender',
  'history.known_trusted_sender',
  'history.unusual_link_domain',
  'history.unusual_attachment_type',
  'composite.credential_impersonation',
];

describe('security rule registry', () => {
  it('lists exactly the expected stable rule ids, in order', () => {
    expect(SECURITY_RULE_IDS).toEqual(EXPECTED_RULE_IDS);
  });

  it('has unique rule ids and unique legacy signal codes', () => {
    const ids = SECURITY_RULES.map((rule) => rule.id);
    const codes = SECURITY_RULES.map((rule) => rule.legacySignalCode);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('is frozen at the registry level and per rule', () => {
    expect(Object.isFrozen(SECURITY_RULE_IDS)).toBe(true);
    expect(Object.isFrozen(SECURITY_RULES)).toBe(true);
    for (const rule of SECURITY_RULES) {
      expect(Object.isFrozen(rule)).toBe(true);
      expect(Object.isFrozen(rule.references)).toBe(true);
    }
  });

  it('gives every rule a version, description and non-empty references', () => {
    for (const rule of SECURITY_RULES) {
      expect(rule.version).toBeGreaterThanOrEqual(1);
      expect(rule.description.length).toBeGreaterThan(0);
      expect(rule.references.length).toBeGreaterThan(0);
    }
  });

  it('keeps the registry version pinned at 1', () => {
    expect(SECURITY_RULE_REGISTRY_VERSION).toBe(1);
  });

  it('recognizes registered ids only', () => {
    expect(isSecurityRuleId('auth.dmarc_fail')).toBe(true);
    expect(isSecurityRuleId('auth.dmarc_failed')).toBe(false);
    expect(isSecurityRuleId('auth_dmarc_fail')).toBe(false);
    expect(isSecurityRuleId(undefined)).toBe(false);
    expect(isSecurityRuleId(42)).toBe(false);
  });

  it('resolves rules by id and by legacy code', () => {
    expect(getSecurityRule('domain.punycode').legacySignalCode).toBe('punycode_domain');
    expect(findRuleByLegacySignalCode('auth_dmarc_fail')?.id).toBe('auth.dmarc_fail');
    expect(findRuleByLegacySignalCode('not_a_signal')).toBeUndefined();
  });
});
