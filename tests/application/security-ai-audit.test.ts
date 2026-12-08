import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzeEmailSecurityUseCase } from '../../src/application/analyze-email-security.use-case';
import { fail, ok } from '../../src/shared/result';
import { responseDigest } from '../../src/shared/response-digest';
import type { OllamaClient } from '../../src/infrastructure/ollama/ollama-client';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

/**
 * AI audit trail (#92 trail, decided with the user): each security analysis
 * records fixed codes, attempts, the response length and a digest of the last
 * response. The response text itself is never stored or logged. Synthetic data
 * only (RFC 2606).
 */

const MESSAGE_ID = 9393;
const HISTORY_KEY = 'security_verdict_history';
const RAW_CANARY = 'SYNTHETIC-RAW-AUDIT-CANARY-93';
const BODY_MARKER = 'SYNTHETIC-BODY-MARKER-AUDIT-93';

const HEADER = {
  id: MESSAGE_ID,
  subject: 'Fatura sintética',
  author: 'Alice Example <alice@example.com>',
  recipients: ['bob@example.net'],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [] as string[],
  read: false,
  headerMessageId: '<synthetic-audit-0001@example.com>',
  folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
};

const CLEAN_MESSAGE = { contentType: 'text/plain', body: `Olá Bob, segue a fatura. ${BODY_MARKER}.` };

let base: BrowserStub;
let consoleLines: string[];

beforeEach(() => {
  base = createBrowserStub();
  consoleLines = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((arg) => String(arg)).join(' '));
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup(aiEnabled: boolean) {
  await base.storage.local.set({
    ai_settings: {
      provider: 'ollama',
      runtime: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      llamacppBaseUrl: 'http://127.0.0.1:8080',
      model: 'synthetic-model',
      timeout: 30,
      myEmails: ['owner@example.net'],
      privacyMode: aiEnabled ? 'local' : 'offline',
    },
  });
  await base.storage.local.set({ security_rollout_v1: { version: 1, mode: 'production', complementDisabled: false } });
  const messages = {
    get: vi.fn(async () => ({ ...HEADER })),
    getFull: vi.fn(async () => CLEAN_MESSAGE),
    update: vi.fn(async () => ({ ...HEADER })),
    tags: {
      list: vi.fn(async () => []),
      create: vi.fn(async (key: string, title: string, color: string) => ({ key, tag: title, color, ordinal: '' })),
      delete: vi.fn(async () => undefined),
    },
    move: vi.fn(async () => undefined),
  };
  const notifications = { create: vi.fn(async () => 'synthetic-notification') };
  vi.stubGlobal('browser', { ...base, messages, notifications });
}

function scriptedClient(responses: Array<string | { error: string } | unknown>) {
  const queue = [...responses];
  const chat = vi.fn(async () => {
    const next = queue.shift();
    if (next && typeof next === 'object' && 'error' in next) {
      return fail(new Error((next as { error: string }).error));
    }
    return ok(typeof next === 'string' ? next : JSON.stringify(next));
  });
  const createAiClient = (): OllamaClient => ({ chat }) as unknown as OllamaClient;
  return { createAiClient, chat };
}

async function run(client: ReturnType<typeof scriptedClient>): Promise<Record<string, unknown>> {
  await new AnalyzeEmailSecurityUseCase({ createAiClient: client.createAiClient as never }).execute(MESSAGE_ID, 'manual');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY] as Array<Record<string, unknown>>;
  expect(entries).toHaveLength(1);
  return entries[0];
}

async function allOutputs(): Promise<string> {
  const storage = JSON.stringify(await base.storage.local.get(null));
  return [storage, consoleLines.join('\n')].join('\n');
}

describe('AI audit trail (#92)', () => {
  it('records the outcome, attempts, length and digest of the applied response, never its text', async () => {
    await setup(true);
    const raw = JSON.stringify({
      classification: 'probably_safe',
      confidence: 'high',
      observations: [],
      reasons: [RAW_CANARY],
    });
    const client = scriptedClient([raw]);

    const entry = await run(client);

    expect(entry.aiAudit).toEqual({
      outcome: 'applied',
      code: 'applied',
      attempts: 1,
      responseLength: raw.length,
      responseDigest: await responseDigest(raw),
    });
    expect(await allOutputs()).not.toContain(RAW_CANARY);
  });

  it('counts contract retries and digests the last response received', async () => {
    await setup(true);
    const last = JSON.stringify({ classification: 'probably_safe', confidence: 'low', observations: [] });
    const client = scriptedClient(['não é JSON', last]);

    const entry = await run(client);

    expect((entry.aiAudit as { attempts: number }).attempts).toBe(2);
    expect((entry.aiAudit as { responseDigest: string }).responseDigest).toBe(await responseDigest(last));
  });

  it('records a discarded explanation with its grounding code and no response text', async () => {
    await setup(true);
    const raw = JSON.stringify({
      classification: 'possible_phishing',
      confidence: 'high',
      observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['domain.recently_registered'] }],
    });
    const client = scriptedClient([raw]);

    const entry = await run(client);

    expect(entry.aiAudit).toMatchObject({ outcome: 'discarded', code: 'unknown_evidence', attempts: 1 });
    expect(await allOutputs()).not.toContain('recently_registered');
  });

  it('records an unavailable runtime with no digest, because no response arrived', async () => {
    await setup(true);
    const client = scriptedClient([{ error: 'connection refused' }]);

    const entry = await run(client);

    expect(entry.aiAudit).toEqual({ outcome: 'unavailable', code: 'ai_unavailable', attempts: 1 });
  });

  it('stores no audit when AI is off', async () => {
    await setup(false);
    const client = scriptedClient([]);

    const entry = await run(client);

    expect(client.chat).not.toHaveBeenCalled();
    expect(entry.aiAudit).toBeUndefined();
  });
});

describe('model self-assessment is not the analysis confidence (#93)', () => {
  it('keeps confidence as the analysis reading and stores the model reading separately', async () => {
    await setup(true);
    const client = scriptedClient([
      JSON.stringify({ classification: 'probably_safe', confidence: 'high', observations: [] }),
    ]);

    const entry = await run(client);

    expect(entry.aiStatus).toEqual({ state: 'applied' });
    expect(entry.modelConfidence).toBe('high');
    expect(entry.confidence).toBe(entry.analysisConfidence);
    expect(entry.confidence).not.toBe('high');
  });

  it('has no model self-assessment when the AI complement was not applied', async () => {
    await setup(true);
    const client = scriptedClient([{ error: 'timeout' }]);

    const entry = await run(client);

    expect(entry.modelConfidence).toBeUndefined();
    expect(entry.confidence).toBe(entry.analysisConfidence);
  });
});
