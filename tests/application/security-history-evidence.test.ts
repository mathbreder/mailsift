import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzeEmailSecurityUseCase } from '../../src/application/analyze-email-security.use-case';
import type { SecurityHistoryEntry } from '../../src/infrastructure/ollama/security-verdict-history';
import { ok } from '../../src/shared/result';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

const HISTORY_KEY = 'security_verdict_history';
const MESSAGE_ID = 7676;

const SUBJECT = 'SYNTHETIC-SUBJECT-MARKER conta';
const BODY = 'SYNTHETIC-BODY-MARKER please confirm your password now.';
const SENDER_NAME = 'SYNTHETIC-NAME-MARKER';
const SENDER = `${SENDER_NAME} <alice@example.com>`;
const AI_SUMMARY = 'SYNTHETIC-AI-SUMMARY-MARKER';

const SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'synthetic-model',
  timeout: 30,
  myEmails: ['owner@example.org'],
};

const FORBIDDEN_MARKERS = [
  'SYNTHETIC-SUBJECT-MARKER',
  'SYNTHETIC-BODY-MARKER',
  'SYNTHETIC-NAME-MARKER',
  'alice@example.com',
  'mx.example.net',
];

let base: BrowserStub;
let headers: Record<string, string[]>;

beforeEach(async () => {
  base = createBrowserStub();
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  headers = {};
  await base.storage.local.set({
    ai_settings: { ...SETTINGS, securityAiEnabled: false },
    auth_verification_settings: { trustedAuthServIds: ['mx.example.net'] },
  });
  vi.stubGlobal('browser', {
    ...base,
    messages: {
      get: vi.fn(async () => ({
        id: MESSAGE_ID,
        subject: SUBJECT,
        author: SENDER,
        recipients: ['bob@example.net'],
        date: new Date('2026-01-01T00:00:00Z'),
        flagged: false,
        tags: [] as string[],
        read: false,
        headerMessageId: '<synthetic-76@example.com>',
        folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
      })),
      getFull: vi.fn(async () => ({ contentType: 'text/plain', body: BODY, headers })),
      update: vi.fn(async () => undefined),
      move: vi.fn(async () => undefined),
    },
    tags: {
      list: vi.fn(async () => []),
      create: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    },
    notifications: { create: vi.fn(async () => 'synthetic-notification') },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function analyze(): Promise<SecurityHistoryEntry> {
  const useCase = new AnalyzeEmailSecurityUseCase({
    tagService: { applySecurityVerdictTags: vi.fn(async () => ok(undefined)) },
  });
  await useCase.execute(MESSAGE_ID, 'manual');
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY] as SecurityHistoryEntry[];
  expect(entries).toHaveLength(1);
  return entries[0];
}

describe('security history: signal categories and authentication failure', () => {
  it('records signal code, category and severity, and a failed authentication state', async () => {
    headers = {
      'authentication-results': ['mx.example.net; spf=pass; dkim=pass; dmarc=fail header.from=example.com'],
    };

    const entry = await analyze();

    expect(entry.success).toBe(true);
    expect(entry.authenticationFailure).toBe('failed');
    expect(entry.signals).toEqual(
      expect.arrayContaining([
        { code: 'auth_dmarc_fail', category: 'auth', severity: 'high' },
        { code: 'credential_request', category: 'content', severity: 'high' },
      ])
    );
    for (const signal of entry.signals ?? []) {
      expect(Object.keys(signal).sort()).toEqual(['category', 'code', 'severity']);
    }
  });

  it('records not_detected when authentication was verified without a failure', async () => {
    headers = {
      'authentication-results': ['mx.example.net; spf=pass; dkim=pass; dmarc=pass header.from=example.com'],
    };

    const entry = await analyze();

    expect(entry.authenticationFailure).toBe('not_detected');
    expect(entry.signals?.some((signal) => signal.code === 'auth_dmarc_fail')).toBe(false);
  });

  it('records unknown when authentication could not be verified', async () => {
    const entry = await analyze();

    expect(entry.authenticationFailure).toBe('unknown');
  });

  it('stores no text from the email anywhere in the saved entry', async () => {
    headers = {
      'authentication-results': ['mx.example.net; spf=pass; dkim=pass; dmarc=fail header.from=example.com'],
    };

    const entry = await analyze();
    const serialized = JSON.stringify({ signals: entry.signals, authenticationFailure: entry.authenticationFailure });

    for (const marker of FORBIDDEN_MARKERS) {
      expect(serialized).not.toContain(marker);
    }
    expect(serialized).not.toContain(AI_SUMMARY);
    const allowedCodes = /^[a-z_]+$/;
    for (const signal of entry.signals ?? []) {
      expect(signal.code).toMatch(allowedCodes);
    }
  });
});
