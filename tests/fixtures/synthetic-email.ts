/**
 * Synthetic email data for tests. Every address uses the reserved example.com
 * or example.net domains (RFC 2606); no content is taken from real mail.
 */

export const syntheticEmail = {
  id: 'synthetic-msg-0001',
  subject: 'Synthetic quarterly report',
  from: 'Alice Example <alice@example.com>',
  to: ['bob@example.net'],
  body: 'Hello Bob, this synthetic report is for testing only.',
} as const;

export const syntheticSenderAddresses = [
  'alice@example.com',
  'bob@example.net',
] as const;

/**
 * Persisted-record shapes from before redaction existed. They contain prompt
 * text, a raw AI response, URL tokens and email addresses that the migration
 * must strip. Every address and host is on example.com.
 */
export const SYNTHETIC_SECRET_MARKERS = [
  'SYNTHETIC-PROMPT-BODY',
  'SYNTHETIC-RAW-RESPONSE',
  'SYNTHETIC-TOKEN',
  'carol@example.com',
] as const;

export const legacyClassificationRecord = {
  id: 'legacy-org-0001',
  timestamp: '2026-01-01T10:00:00.000Z',
  messageId: 1,
  model: 'synthetic-model',
  emailSubject: 'Synthetic quarterly report',
  emailFrom: 'Alice Example <alice@example.com>',
  success: true,
  categories: ['work'],
  priority: 'medium',
  summary:
    'Synthetic summary forwarded to carol@example.com via https://example.com/reset?token=SYNTHETIC-TOKEN',
  suggestedAction: 'read',
  risk: 'low',
  raw: {
    prompt: 'SYNTHETIC-PROMPT-BODY Hello Bob, this synthetic report is for testing only.',
    response: '{"summary":"SYNTHETIC-RAW-RESPONSE"}',
  },
} as const;

export const legacySecurityRecord = {
  id: 'legacy-sec-0001',
  timestamp: '2026-01-01T10:05:00.000Z',
  messageId: 1,
  model: 'synthetic-model',
  emailSubject: 'Synthetic quarterly report',
  emailFrom: 'Alice Example <alice@example.com>',
  success: true,
  classification: 'suspicious',
  riskScore: 70,
  confidence: 'medium',
  summary: 'Synthetic verdict, contact carol@example.com for details.',
  reasons: ['Link leads to https://example.com/login?session=SYNTHETIC-TOKEN#step'],
  raw: {
    prompt: 'SYNTHETIC-PROMPT-BODY security prompt',
    response: 'SYNTHETIC-RAW-RESPONSE verdict',
  },
  threatIntel: {
    checkedAt: '2026-01-01T10:06:00.000Z',
    findings: [
      {
        provider: 'urlscan',
        target: 'https://example.com/login?session=SYNTHETIC-TOKEN#step',
        targetType: 'url',
        found: false,
        summary: 'Erro: lookup failed for https://example.com/login?session=SYNTHETIC-TOKEN',
      },
      {
        provider: 'virustotal',
        target: 'example.com',
        targetType: 'domain',
        found: false,
        summary: 'Erro: not found',
      },
    ],
  },
} as const;
