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
