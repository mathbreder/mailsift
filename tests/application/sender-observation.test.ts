import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildSenderObservation } from '../../src/application/analyze-email-security.use-case.js';
import type { EmailMessage } from '../../src/domain/email-message.js';
import { senderProfileRepo } from '../../src/infrastructure/memory/sender-profile-repository.js';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub.js';

const globalScope = globalThis as unknown as { browser?: BrowserStub };

describe('buildSenderObservation', () => {
  beforeEach(() => {
    globalScope.browser = createBrowserStub();
  });

  afterEach(() => {
    delete globalScope.browser;
  });

  it('uses the stable RFC Message-ID so repeated analysis is deduplicated', async () => {
    const email: EmailMessage = {
      id: 123,
      headerMessageId: '<stable-message-id@example.com>',
      accountId: 'account-1',
      folderPath: '/Inbox',
      subject: 'Synthetic notice',
      sender: 'Sender Example <sender@example.com>',
      recipients: [],
      date: new Date('2026-01-01T00:00:00.000Z'),
      textBody: 'Synthetic body used only in this test.',
      attachmentNames: [],
      links: [],
      authenticationResults: [],
    };

    const first = buildSenderObservation(email, 'example.com', 4, [], [], []);
    const repeated = buildSenderObservation(
      email,
      'example.com',
      95,
      [],
      ['spoof.example.net'],
      ['.exe']
    );

    expect(first.messageId).toBe(email.headerMessageId);
    expect(first.messageId).not.toBe(String(email.id));

    await senderProfileRepo.upsert(first);
    const baselineAfterFirst = await senderProfileRepo.get('example.com');
    await senderProfileRepo.upsert(repeated);

    const profile = await senderProfileRepo.get('example.com');
    expect(profile?.messageCount).toBe(1);
    expect(profile?.averageRiskScore).toBe(4);
    expect(profile?.lastSeenAt).toBe(baselineAfterFirst?.lastSeenAt);
    expect(profile?.usualLinkDomains).toEqual([]);
    expect(profile?.usualAttachmentTypes).toEqual([]);
    expect(profile?.recordedMessageIds).toEqual([email.headerMessageId]);
  });

  it('does not create a baseline for critical evidence below the score floor', async () => {
    const email: EmailMessage = {
      id: 456,
      headerMessageId: '<critical-evidence@example.com>',
      accountId: 'account-1',
      folderPath: '/Inbox',
      subject: 'Synthetic notice',
      sender: 'Sender Example <sender@example.com>',
      recipients: [],
      date: new Date('2026-01-01T00:00:00.000Z'),
      textBody: 'Synthetic body used only in this test.',
      attachmentNames: [],
      links: [],
      authenticationResults: [],
    };
    const criticalSignals = [
      {
        code: 'auth_dmarc_fail',
        label: 'Synthetic authentication failure',
        severity: 'medium' as const,
        scoreImpact: 1,
        explanation: 'Synthetic critical evidence for this test.',
      },
    ];
    const observation = buildSenderObservation(email, 'example.com', 1, criticalSignals, [], []);

    await expect(senderProfileRepo.upsert(observation)).resolves.toBeUndefined();
    await expect(senderProfileRepo.get('example.com')).resolves.toBeUndefined();
  });
});
