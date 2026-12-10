import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AnalyzeEmailSecurityUseCase,
  type AnalyzeEmailSecurityDeps,
} from '../../src/application/analyze-email-security.use-case';
import { INJECTION_WARNING_NOTE } from '../../src/domain/deterministic-verdict';
import type { InjectionSuspicion } from '../../src/domain/prompt-injection-detector';
import type { SecurityVerdict } from '../../src/domain/security-verdict';
import type { OllamaClient } from '../../src/infrastructure/ollama/ollama-client';
import {
  AiParseError,
  AiSchemaError,
  AiTransportError,
} from '../../src/shared/errors';
import { fail, ok, type Result } from '../../src/shared/result';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

const MESSAGE_ID = 6161;
const HISTORY_KEY = 'security_verdict_history';
const BODY_MARKER = 'SYNTHETIC-BODY-MARKER-GATE-5D';

const VALID_VERDICT = JSON.stringify({
  classification: 'probably_safe',
  confidence: 'medium',
  summary: 'Resumo sintético do veredito de segurança.',
  reasons: ['Remetente sintético sem sinais de risco'],
});

const HEADER = {
  id: MESSAGE_ID,
  subject: 'Relatório sintético de segurança',
  author: 'Alice Example <alice@example.com>',
  recipients: ['bob@example.net'],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [] as string[],
  read: false,
  headerMessageId: '<synthetic-gate-0001@example.com>',
  folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
};

const SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'synthetic-model',
  timeout: 30,
  myEmails: ['owner@example.org'],
  privacyMode: 'local',
};

let base: BrowserStub;
let warnings: string[];

beforeEach(async () => {
  base = createBrowserStub();
  warnings = [];
  for (const level of ['info', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(' '));
  });
  await base.storage.local.set({ ai_settings: SETTINGS });
  vi.stubGlobal('browser', {
    ...base,
    messages: {
      get: vi.fn(async () => ({ ...HEADER })),
      getFull: vi.fn(async () => ({
        contentType: 'text/plain',
        body: `Olá Bob, relatório sintético de example.com. ${BODY_MARKER}.`,
      })),
      update: vi.fn(async () => ({ ...HEADER })),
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

function detectorWithScore(score: unknown): () => InjectionSuspicion {
  return () =>
    ({
      detected: typeof score === 'number' && score >= 30,
      confidence: score,
      patterns: typeof score === 'number' && score > 0 ? ['Synthetic pattern label'] : [],
      severity: typeof score === 'number' && score >= 60 ? 'high' : typeof score === 'number' && score >= 30 ? 'medium' : 'low',
    }) as InjectionSuspicion;
}

function validClient() {
  const chat = vi.fn(async (): Promise<Result<string>> => ok(VALID_VERDICT));
  return { client: { chat } satisfies OllamaClient, chat };
}

function recordingTagService() {
  const verdicts: SecurityVerdict[] = [];
  const applySecurityVerdictTags = vi.fn(async (_id: number, verdict: SecurityVerdict) => {
    verdicts.push(verdict);
    return ok(undefined);
  });
  return { applySecurityVerdictTags, verdicts };
}

async function run(deps: AnalyzeEmailSecurityDeps): Promise<void> {
  await new AnalyzeEmailSecurityUseCase(deps).execute(MESSAGE_ID, 'manual');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function history(): Promise<Array<Record<string, unknown>>> {
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY];
  return Array.isArray(entries) ? (entries as Array<Record<string, unknown>>) : [];
}

describe('injection gate boundaries in the security analysis', () => {
  it.each([0, 1, 29])('score %s: runs the analysis and calls the AI exactly once', async (score) => {
    const { client, chat } = validClient();
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(score), createAiClient: () => client, tagService: tags });

    expect(chat).toHaveBeenCalledTimes(1);
    expect(tags.applySecurityVerdictTags).toHaveBeenCalledTimes(1);
    const entries = await history();
    expect(entries).toHaveLength(1);
    expect(entries[0].success).toBe(true);
    expect(entries[0].aiStatus).toEqual({ state: 'applied' });

    const hasWarning = tags.verdicts[0].reasons.includes(INJECTION_WARNING_NOTE);
    expect(hasWarning).toBe(score > 0);
    expect(warnings.some((line) => line.includes('Low-severity prompt injection'))).toBe(score > 0);
    expect(JSON.stringify(warnings)).not.toContain(BODY_MARKER);
  });

  it.each([30, 59, 60, 100])('score %s: blocks with no AI call, no tags and no classification', async (score) => {
    const { client, chat } = validClient();
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(score), createAiClient: () => client, tagService: tags });

    expect(chat).not.toHaveBeenCalled();
    expect(tags.applySecurityVerdictTags).not.toHaveBeenCalled();
    expect(browser.messages.update).not.toHaveBeenCalled();
    const entries = await history();
    expect(entries).toHaveLength(1);
    expect(entries[0].success).toBe(false);
    expect(entries[0].classification).toBeUndefined();
    expect(entries[0].aiStatus).toBeUndefined();
    expect(String(entries[0].error)).toContain('Prompt injection attempt detected');
    expect(JSON.stringify(entries)).not.toContain(BODY_MARKER);
    const sender = await base.storage.local.get('sender_profiles');
    expect(sender.sender_profiles).toBeUndefined();
  });

  it.each([
    ['missing', undefined],
    ['negative', -5],
    ['NaN', Number.NaN],
    ['non numeric', 'high'],
  ])('malformed score (%s): blocks with no AI call and no tags', async (_name, score) => {
    const { client, chat } = validClient();
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(score), createAiClient: () => client, tagService: tags });

    expect(chat).not.toHaveBeenCalled();
    expect(tags.applySecurityVerdictTags).not.toHaveBeenCalled();
    const entries = await history();
    expect(entries).toHaveLength(1);
    expect(entries[0].success).toBe(false);
    expect(entries[0].classification).toBeUndefined();
  });

  it.each([30, 59, 60, 100])('score %s: blocks the same way when the AI is disabled', async (score) => {
    await base.storage.local.set({ ai_settings: { ...SETTINGS, securityAiEnabled: false } });
    const createAiClient = vi.fn(() => validClient().client);
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(score), createAiClient, tagService: tags });

    expect(createAiClient).not.toHaveBeenCalled();
    expect(tags.applySecurityVerdictTags).not.toHaveBeenCalled();
    const entries = await history();
    expect(entries).toHaveLength(1);
    expect(entries[0].success).toBe(false);
    expect(entries[0].classification).toBeUndefined();
  });

  it('with the AI disabled and a low score, builds the full deterministic verdict and never builds a client', async () => {
    await base.storage.local.set({ ai_settings: { ...SETTINGS, securityAiEnabled: false } });
    const createAiClient = vi.fn(() => validClient().client);
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(0), createAiClient, tagService: tags });

    expect(createAiClient).not.toHaveBeenCalled();
    expect(tags.applySecurityVerdictTags).toHaveBeenCalledTimes(1);
    const entries = await history();
    expect(entries[0].success).toBe(true);
    expect(entries[0].aiStatus).toEqual({ state: 'skipped', reason: 'disabled' });
    expect(entries[0].classification).toBe(entries[0].deterministicClassification);
  });
});

describe('AI independence with typed errors (provider-agnostic)', () => {
  const FAILURES: Array<[string, () => Error, string]> = [
    ['AiTransportError CONNECTION', () => new AiTransportError('CONNECTION', 'synthetic'), 'ai_unavailable'],
    ['AiTransportError HTTP_ERROR', () => new AiTransportError('HTTP_ERROR', 'synthetic', 500), 'ai_unavailable'],
    ['AiTransportError TIMEOUT', () => new AiTransportError('TIMEOUT', 'synthetic'), 'ai_timeout'],
    ['AiParseError', () => new AiParseError('NOT_JSON', 'security-v1'), 'ai_contract_error'],
    ['AiSchemaError', () => new AiSchemaError('security-v1', 'classification', 'invalid_value'), 'ai_contract_error'],
  ];

  it.each(FAILURES)('%s returned as a failure: full deterministic verdict', async (_name, make, reason) => {
    const chat = vi.fn(async (): Promise<Result<string>> => fail(make()));
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(0), createAiClient: () => ({ chat }), tagService: tags });

    expect(tags.applySecurityVerdictTags).toHaveBeenCalledTimes(1);
    const entries = await history();
    expect(entries[0].success).toBe(true);
    expect(entries[0].aiStatus).toEqual({ state: 'unavailable', reason });
    expect(entries[0].classification).toBe(entries[0].deterministicClassification);
  });

  it.each(FAILURES)('%s thrown: full deterministic verdict', async (_name, make, reason) => {
    const chat = vi.fn(async (): Promise<Result<string>> => {
      throw make();
    });
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(0), createAiClient: () => ({ chat }), tagService: tags });

    expect(tags.applySecurityVerdictTags).toHaveBeenCalledTimes(1);
    const entries = await history();
    expect(entries[0].success).toBe(true);
    expect(entries[0].aiStatus).toEqual({ state: 'unavailable', reason });
  });

  it('invalid contract response from a fake client: deterministic verdict', async () => {
    const chat = vi.fn(async (): Promise<Result<string>> => ok('not json'));
    const tags = recordingTagService();

    await run({ detectInjection: detectorWithScore(0), createAiClient: () => ({ chat }), tagService: tags });

    expect(tags.applySecurityVerdictTags).toHaveBeenCalledTimes(1);
    const entries = await history();
    expect(entries[0].aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
  });
});
