/**
 * Frozen registry of security rules. Each rule has a stable, namespaced id
 * (`<category>.<name>`) that never changes meaning once published; bumping a
 * rule's behavior bumps its `version` instead. Every rule maps 1:1 to a
 * legacy signal code emitted by `src/domain/security-signal-detector.ts`,
 * so the legacy output keeps working while new consumers key on the rule id.
 */

export const SECURITY_RULE_REGISTRY_VERSION = 1 as const;

export type SecurityRuleCategory =
  | 'auth'
  | 'domain'
  | 'sender'
  | 'link'
  | 'attachment'
  | 'content'
  | 'history'
  | 'composite';

export interface RuleDefinition<Id extends string = string> {
  readonly id: Id;
  readonly version: number;
  readonly category: SecurityRuleCategory;
  readonly description: string;
  readonly references: readonly string[];
  readonly legacySignalCode: string;
}

const RULE_DEFINITIONS = [
  {
    id: 'auth.dmarc_fail',
    version: 1,
    category: 'auth',
    description:
      'DMARC evaluated as fail by a trusted receiving server: no mechanism authenticated the visible sender domain.',
    references: ['RFC 7489 (DMARC)', 'RFC 8601 (Authentication-Results header)'],
    legacySignalCode: 'auth_dmarc_fail',
  },
  {
    id: 'domain.punycode',
    version: 1,
    category: 'domain',
    description: 'Sender domain uses punycode (xn--) encoding, common in homograph attacks.',
    references: ['RFC 3492 (Punycode)', 'docs/wiki/security-overview.md'],
    legacySignalCode: 'punycode_domain',
  },
  {
    id: 'domain.brand_lookalike',
    version: 1,
    category: 'domain',
    description:
      'Sender domain contains a known brand keyword but is not one of that brand\'s official domains.',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'brand_lookalike',
  },
  {
    id: 'sender.reply_to_mismatch',
    version: 1,
    category: 'sender',
    description: 'Reply-To domain differs from the From (sender) domain.',
    references: ['RFC 5322 section 3.6.2 (Reply-To)', 'docs/wiki/security-overview.md'],
    legacySignalCode: 'reply_to_mismatch',
  },
  {
    id: 'link.shortener',
    version: 1,
    category: 'link',
    description: 'Link points to a known URL shortener or redirector that hides the destination.',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'link_shortener',
  },
  {
    id: 'link.ip_literal',
    version: 1,
    category: 'link',
    description: 'Link host is an IPv4 literal instead of a domain name.',
    references: ['RFC 3986 section 3.2.2 (Host)', 'docs/wiki/security-overview.md'],
    legacySignalCode: 'ip_literal_link',
  },
  {
    id: 'link.text_mismatch',
    version: 1,
    category: 'link',
    description: 'Visible link text names a domain that differs from the real href destination.',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'link_text_mismatch',
  },
  {
    id: 'attachment.dangerous_extension',
    version: 1,
    category: 'attachment',
    description:
      'Attachment name ends in an executable or script extension, including double extensions.',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'dangerous_attachment',
  },
  {
    id: 'content.urgent_account_threat',
    version: 1,
    category: 'content',
    description: 'Text threatens to suspend, block, or lock an account.',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'urgent_account_threat',
  },
  {
    id: 'content.credential_request',
    version: 1,
    category: 'content',
    description: 'Text asks the recipient to confirm a password, code, OTP, or PIN.',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'credential_request',
  },
  {
    id: 'content.unexpected_billing',
    version: 1,
    category: 'content',
    description: 'Text demands immediate payment or cites an overdue invoice or boleto.',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'unexpected_billing',
  },
  {
    id: 'content.artificial_urgency',
    version: 1,
    category: 'content',
    description: 'Text uses generic urgency wording such as "urgent" or "last chance".',
    references: ['docs/wiki/security-overview.md'],
    legacySignalCode: 'artificial_urgency',
  },
  {
    id: 'history.first_contact',
    version: 1,
    category: 'history',
    description: 'No prior local history exists for this sender domain.',
    references: ['src/domain/sender-profile.ts'],
    legacySignalCode: 'first_contact',
  },
  {
    id: 'history.known_blocked_sender',
    version: 1,
    category: 'history',
    description: 'The user marked this sender domain as blocked.',
    references: ['src/domain/sender-profile.ts'],
    legacySignalCode: 'known_blocked_sender',
  },
  {
    id: 'history.known_trusted_sender',
    version: 1,
    category: 'history',
    description: 'The user marked this sender domain as trusted.',
    references: ['src/domain/sender-profile.ts'],
    legacySignalCode: 'known_trusted_sender',
  },
  {
    id: 'history.unusual_link_domain',
    version: 1,
    category: 'history',
    description: 'A link points to a domain this sender has never used before.',
    references: ['src/domain/sender-profile.ts'],
    legacySignalCode: 'unusual_link_domain',
  },
  {
    id: 'history.unusual_attachment_type',
    version: 1,
    category: 'history',
    description: 'An attachment type this sender has never sent before.',
    references: ['src/domain/sender-profile.ts'],
    legacySignalCode: 'unusual_attachment_type',
  },
  {
    id: 'composite.credential_impersonation',
    version: 1,
    category: 'composite',
    description:
      'A credential request falls in the same correlation group as an impersonation signal (brand, Unicode or link text).',
    references: ['docs/wiki/domain/evidence-correlation.md'],
    legacySignalCode: 'credential_impersonation',
  },
] as const satisfies readonly RuleDefinition[];

export type SecurityRuleId = (typeof RULE_DEFINITIONS)[number]['id'];

export const SECURITY_RULE_IDS: readonly SecurityRuleId[] = Object.freeze(
  RULE_DEFINITIONS.map((rule) => rule.id)
);

export const SECURITY_RULES: readonly RuleDefinition<SecurityRuleId>[] = Object.freeze(
  RULE_DEFINITIONS.map((rule) =>
    Object.freeze({ ...rule, references: Object.freeze([...rule.references]) })
  )
);

const RULES_BY_ID: ReadonlyMap<string, RuleDefinition<SecurityRuleId>> = new Map(
  SECURITY_RULES.map((rule) => [rule.id, rule])
);

const RULES_BY_LEGACY_CODE: ReadonlyMap<string, RuleDefinition<SecurityRuleId>> = new Map(
  SECURITY_RULES.map((rule) => [rule.legacySignalCode, rule])
);

export function isSecurityRuleId(value: unknown): value is SecurityRuleId {
  return typeof value === 'string' && RULES_BY_ID.has(value);
}

export function getSecurityRule(id: SecurityRuleId): RuleDefinition<SecurityRuleId> {
  const rule = RULES_BY_ID.get(id);
  if (!rule) {
    throw new Error(`Unknown security rule id: ${id}`);
  }
  return rule;
}

export function findRuleByLegacySignalCode(
  code: string
): RuleDefinition<SecurityRuleId> | undefined {
  return RULES_BY_LEGACY_CODE.get(code);
}
