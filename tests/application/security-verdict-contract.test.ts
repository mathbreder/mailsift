import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzeEmailSecurityUseCase } from '../../src/application/analyze-email-security.use-case';
import { fail, ok } from '../../src/shared/result';
import type { OllamaChatResult } from '../../src/infrastructure/ollama/ollama-client';
import { securityRolloutSettingsRepo } from '../../src/infrastructure/settings/security-rollout-settings';
import { settingsRepo } from '../../src/infrastructure/settings/settings';
import { automaticActionsSettingsRepo } from '../../src/infrastructure/settings/automatic-actions-settings';
import { securityVerdictHistoryRepo } from '../../src/infrastructure/ollama/security-verdict-history';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

/**
 * Security verdict flow against a simulated Ollama and Thunderbird. Checks
 * the `security-v1` contract end to end: one retry on a contract failure,
 * no security tags for an invalid verdict, and no transport body in outputs.
 * Every address and URL is synthetic (RFC 2606).
 */

const OLLAMA_CHAT_URL = 'http://127.0.0.1:11434/api/chat';
const MESSAGE_ID = 5151;
const BODY_MARKER = 'SYNTHETIC-BODY-MARKER-SECVERDICT-3C';
const SUMMARY_CANARY = 'SYNTHETIC-CANARY-SECVERDICT-SUMMARY-71';
const ERROR_BODY_CANARY = 'SYNTHETIC-CANARY-SECVERDICT-BODY-72';
const HISTORY_KEY = 'security_verdict_history';
const ORGANIZATIONAL_HISTORY_KEY = 'ollama_classification_history';

const PHISHING_LIKE_MESSAGE = {
  contentType: 'text/plain',
  body: 'Sua conta será bloqueada. Confirme sua senha para continuar.',
};

const VALID_VERDICT = {
  classification: 'probably_safe',
  confidence: 'medium',
  summary: 'Resumo sintético do veredito de segurança.',
  reasons: ['Remetente sintético sem sinais de risco'],
};

const SYNTHETIC_HEADER = {
  id: MESSAGE_ID,
  subject: 'Relatório sintético de segurança',
  author: 'Alice Example <alice@example.com>',
  recipients: ['bob@example.net'],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [] as string[],
  read: false,
  headerMessageId: '<synthetic-sec-0001@example.com>',
  folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
};

const SYNTHETIC_FULL_MESSAGE = {
  contentType: 'text/plain',
  body: `Olá Bob, relatório sintético. ${BODY_MARKER}.`,
};

type SimulatedFullMessage = typeof SYNTHETIC_FULL_MESSAGE & { headers?: Record<string, string[]> };

const SYNTHETIC_SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'synthetic-model',
  timeout: 30,
  myEmails: ['owner@example.net'],
  privacyMode: 'local',
};

let base: BrowserStub;
let consoleLines: string[];

beforeEach(async () => {
  base = createBrowserStub();
  vi.stubGlobal('browser', base);
  consoleLines = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((arg) => String(arg)).join(' '));
    });
  }
  await base.storage.local.set({ ai_settings: SYNTHETIC_SETTINGS });
  // This suite exercises production complement behavior; production must be explicit.
  await base.storage.local.set({ security_rollout_v1: { version: 1, mode: 'production', complementDisabled: false } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function chatEnvelope(content: string): Response {
  return new Response(
    JSON.stringify({ model: 'synthetic-model', message: { role: 'assistant', content }, done: true }),
    { status: 200 }
  );
}

function llamaCppChatEnvelope(content: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }],
    }),
    { status: 200 }
  );
}

function scriptedOllama(responses: Array<() => Response>) {
  const queue = [...responses];
  return vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== OLLAMA_CHAT_URL) {
      throw new Error(`Unexpected network request in test: ${String(input)}`);
    }
    const next = queue.shift();
    if (!next) {
      throw new Error('No scripted Ollama response left.');
    }
    return next();
  });
}

function loadOllamaBridge(fakeFetch: (input: string, init?: RequestInit) => Promise<Response>) {
  const context: Record<string, unknown> = {
    Components: { utils: { importGlobalProperties: () => undefined } },
    ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
    ExtensionCommon: { ExtensionAPI: class {} },
    AbortController,
    TextDecoder,
    fetch: fakeFetch,
  };
  const implementation = readFileSync(
    new URL('../../experiment/implementation.js', import.meta.url),
    'utf8'
  );
  runInNewContext(implementation, context);
  const api = new (context.ollamaBridge as new () => {
    getAPI(ctx: { callOnClose: (handler: { close(): void }) => void }): unknown;
  })().getAPI({ callOnClose: () => undefined }) as {
    ollamaBridge: { chat(request: { model: string; prompt: string }): Promise<unknown> };
  };
  return api.ollamaBridge;
}

function installSimulatedThunderbird(
  fakeFetch: (input: string, init?: RequestInit) => Promise<Response>,
  fullMessage: SimulatedFullMessage = SYNTHETIC_FULL_MESSAGE
) {
  const mailbox = {
    messageTags: [] as string[],
    notifications: [] as Array<{ title?: string; message?: string }>,
  };
  const messages = {
    get: vi.fn(async (id: number) => {
      if (id !== MESSAGE_ID) {
        throw new Error(`Unknown synthetic message ${id}.`);
      }
      return { ...SYNTHETIC_HEADER, tags: [...mailbox.messageTags] };
    }),
    getFull: vi.fn(async () => fullMessage),
    update: vi.fn(async (_id: number, properties: { tags?: string[]; junk?: boolean }) => {
      mailbox.messageTags = [...(properties.tags ?? [])];
      return { ...SYNTHETIC_HEADER, tags: [...mailbox.messageTags] };
    }),
    tags: {
      list: vi.fn(async () => []),
      create: vi.fn(async (key: string, title: string, color: string) => ({ key, tag: title, color, ordinal: '' })),
      delete: vi.fn(async () => undefined),
    },
    move: vi.fn(async () => undefined),
  };
  const notifications = {
    create: vi.fn(async (_id: string | undefined, options: { title?: string; message?: string }) => {
      mailbox.notifications.push(options);
      return 'synthetic-notification';
    }),
  };
  const ollamaBridge = loadOllamaBridge(fakeFetch);
  const accounts = {
    list: vi.fn(async () => [{
      id: 'account-synthetic',
      rootFolder: { subFolders: [{ id: 'synthetic-junk-folder', path: '/Junk', specialUse: ['junk'] }] },
    }]),
  };
  vi.stubGlobal('browser', { ...base, messages, notifications, accounts, ollamaBridge });
  return { messages, mailbox };
}

async function runSecurityAnalysis(): Promise<void> {
  await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function securityHistory(): Promise<Array<Record<string, unknown>>> {
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY];
  return Array.isArray(entries) ? (entries as Array<Record<string, unknown>>) : [];
}

describe('security verdict flow: security-v1 contract', () => {
  it('records an authenticated empty message for manual review without calling the AI', async () => {
    await base.storage.local.set({
      auth_verification_settings: { trustedAuthServIds: ['mx.example.net'] },
    });
    const fetchMock = vi.fn(async () => chatEnvelope(JSON.stringify(VALID_VERDICT)));
    const { messages } = installSimulatedThunderbird(fetchMock, {
      contentType: 'text/plain',
      body: '',
      headers: {
        'authentication-results': [
          'mx.example.net; spf=pass smtp.mailfrom=example.com; dmarc=pass header.from=example.com',
        ],
      },
    });

    await runSecurityAnalysis();

    const [entry] = await securityHistory();
    expect(entry.classification).toBe('needs_manual_review');
    expect(entry.deterministicClassification).toBe('needs_manual_review');
    expect(entry.riskScore).toBe(5);
    expect(entry.coverage).toMatchObject({
      authentication: 'verified',
      level: 'partial',
      content: { text: 'absent' },
    });
    expect(entry.aiStatus).toEqual({ state: 'skipped', reason: 'primary_content_unavailable' });
    expect(entry.reasons).toContain('Conteúdo principal ausente ou incompleto; revise a mensagem manualmente.');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(messages.getFull).toHaveBeenCalledOnce();
  });

  it('keeps the deterministic verdict effective and stores a separate candidate in advisory', async () => {
    await base.storage.local.set({ security_rollout_v1: { version: 1, mode: 'advisory', complementDisabled: false } });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'spam' }))]);
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    const [entry] = await securityHistory();
    expect(entry.rolloutMode).toBe('advisory');
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBe('spam');
  });

  it('keeps the shadow candidate out of verdicts, tags, notifications and history', async () => {
    await base.storage.local.set({ security_rollout_v1: { version: 1, mode: 'shadow', complementDisabled: false } });
    await automaticActionsSettingsRepo.save({
      moveEnabled: true,
      moveClassifications: ['possible_phishing', 'spam'],
      markJunkEnabled: true,
      markJunkClassifications: ['possible_phishing', 'suspicious', 'spam'],
    });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify({
      ...VALID_VERDICT,
      classification: 'possible_phishing',
      summary: 'SHADOW-CANDIDATE-CANARY',
      reasons: ['SHADOW-CANDIDATE-CANARY'],
    }))]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    const [entry] = await securityHistory();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(entry.rolloutMode).toBe('shadow');
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    expect(entry.deterministicClassification).toBe('suspicious');
    expect(Number(entry.riskScore)).toBeGreaterThanOrEqual(20);
    expect((entry.signals as Array<{ severity?: unknown }>).some(
      (signal) => signal.severity === 'high' || signal.severity === 'critical'
    )).toBe(true);
    expect(mailbox.messageTags).not.toContain('ai_security_possible_phishing');
    expect(messages.move).not.toHaveBeenCalled();
    expect(messages.update.mock.calls.some(([, properties]) => properties.junk === true)).toBe(false);
    expect(JSON.stringify(entry)).not.toContain('SHADOW-CANDIDATE-CANARY');
    expect(JSON.stringify(mailbox.notifications)).not.toContain('SHADOW-CANDIDATE-CANARY');
    expect(consoleLines.join('\n')).not.toContain('SHADOW-CANDIDATE-CANARY');
  });

  it('labels the comparison candidate separately and keeps its verdict and tags deterministic', async () => {
    await base.storage.local.set({ security_rollout_v1: { version: 1, mode: 'comparison', complementDisabled: false } });
    vi.stubGlobal('navigator', { language: 'pt-BR' });
    await automaticActionsSettingsRepo.save({
      moveEnabled: true,
      moveClassifications: ['possible_phishing', 'spam'],
      markJunkEnabled: true,
      markJunkClassifications: ['possible_phishing', 'suspicious', 'spam'],
    });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'spam' }))]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    const [entry] = await securityHistory();
    expect(entry.rolloutMode).toBe('comparison');
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBe('spam');
    expect(entry.deterministicClassification).toBe('suspicious');
    expect(Number(entry.riskScore)).toBeGreaterThanOrEqual(20);
    expect((entry.signals as Array<{ severity?: unknown }>).some(
      (signal) => signal.severity === 'high' || signal.severity === 'critical'
    )).toBe(true);
    expect(mailbox.notifications.some((notification) => notification.message?.includes('candidato validado da IA')))
      .toBe(true);
    expect(mailbox.messageTags).not.toContain('ai_security_spam');
    expect(messages.move).not.toHaveBeenCalled();
    expect(messages.update.mock.calls.some(([, properties]) => properties.junk === true)).toBe(false);
  });

  it('discards an in-flight candidate when rollback is stored before effect application', async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(async () => pending);
    installSimulatedThunderbird(fetchMock);

    const analysis = new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    release(chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'spam' })));
    await analysis;

    const [entry] = await securityHistory();
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
  });

  it('keeps session rollback effective after persistence failure and discards the old response', async () => {
    let releaseOldResponse!: (result: OllamaChatResult) => void;
    let started!: () => void;
    const oldResponse = new Promise<OllamaChatResult>((resolve) => { releaseOldResponse = resolve; });
    const requestStarted = new Promise<void>((resolve) => { started = resolve; });
    let calls = 0;
    const { messages, mailbox } = installSimulatedThunderbird(scriptedOllama([]), PHISHING_LIKE_MESSAGE);
    await automaticActionsSettingsRepo.save({
      moveEnabled: true,
      moveClassifications: ['possible_phishing'],
      markJunkEnabled: true,
      markJunkClassifications: ['possible_phishing'],
    });
    const useCase = new AnalyzeEmailSecurityUseCase({
      createAiClient: () => ({
        chat: () => {
          calls++;
          if (calls === 1) {
            started();
            return oldResponse;
          }
          return Promise.resolve(ok(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing' })));
        },
      }),
    });

    const oldAnalysis = useCase.execute(MESSAGE_ID, 'manual');
    await requestStarted;
    const originalSet = base.storage.local.set.bind(base.storage.local);
    base.storage.local.set = async (items) => {
      if (Object.hasOwn(items, 'security_rollout_rollback_intent_v1')) {
        throw new Error('synthetic rollback persistence failure');
      }
      return originalSet(items);
    };
    await expect(securityRolloutSettingsRepo.save({
      version: 1, mode: 'production', complementDisabled: true,
    })).rejects.toThrow('security_rollback_persistence_failed');

    releaseOldResponse(ok(JSON.stringify({
      classification: 'possible_phishing',
      confidence: 'high',
      observations: [{ reasonCode: 'CREDENTIAL_REQUEST', evidenceIds: ['content.credential_request'] }],
    })));
    await expect(oldAnalysis).resolves.toMatchObject({ outcome: 'success' });

    const [entry] = await securityHistory();
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    expect(entry.aiAudit).toBeUndefined();
    expect(entry.aiStatus).toMatchObject({ state: 'skipped' });
    expect(mailbox.messageTags).not.toContain('ai_security_possible_phishing');
    expect(messages.move).not.toHaveBeenCalled();
    expect(messages.update.mock.calls.some(([, properties]) => properties.junk === true)).toBe(false);

    await useCase.execute(MESSAGE_ID, 'manual');
    expect(calls).toBe(1);
    expect(messages.move).not.toHaveBeenCalled();
    expect(messages.update.mock.calls.some(([, properties]) => properties.junk === true)).toBe(false);

    base.storage.local.set = originalSet;
    await securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
  });

  it('rejects a production response invalidated by rollback and explicit restoration', async () => {
    let releaseOldResponse!: (result: OllamaChatResult) => void;
    let started!: () => void;
    let requestSignal: AbortSignal | undefined;
    const oldResponse = new Promise<OllamaChatResult>((resolve) => { releaseOldResponse = resolve; });
    const requestStarted = new Promise<void>((resolve) => { started = resolve; });
    let calls = 0;
    const { messages, mailbox } = installSimulatedThunderbird(scriptedOllama([]), PHISHING_LIKE_MESSAGE);
    await automaticActionsSettingsRepo.save({
      moveEnabled: true,
      moveClassifications: ['suspicious'],
      markJunkEnabled: true,
      markJunkClassifications: ['suspicious'],
    });
    const useCase = new AnalyzeEmailSecurityUseCase({
      createAiClient: () => ({
        chat: (request) => {
          calls++;
          requestSignal = request.signal;
          if (calls === 1) {
            started();
            // Deliberately ignores AbortSignal: the generation fence must still
            // reject a response from before rollback after production returns.
            return oldResponse;
          }
          return Promise.resolve(ok(JSON.stringify(VALID_VERDICT)));
        },
      }),
    });

    const staleAnalysis = useCase.execute(MESSAGE_ID, 'manual');
    await requestStarted;
    await securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
    expect(requestSignal?.aborted).toBe(true);

    const invalidated = {
      ...VALID_VERDICT,
      classification: 'spam',
      summary: 'STALE-PRODUCTION-CANDIDATE-CANARY',
      reasons: ['STALE-PRODUCTION-CANDIDATE-CANARY'],
    };
    releaseOldResponse(ok(JSON.stringify(invalidated)));
    expect(await staleAnalysis).toMatchObject({ outcome: 'success' });

    const [staleEntry] = await securityHistory();
    expect(staleEntry.classification).toBe(staleEntry.deterministicClassification);
    expect(staleEntry.aiRecommendation).toBeUndefined();
    expect(staleEntry.aiAudit).toBeUndefined();
    expect(staleEntry.aiStatus).toMatchObject({ state: 'skipped' });
    expect(JSON.stringify(staleEntry)).not.toContain('STALE-PRODUCTION-CANDIDATE-CANARY');
    expect(mailbox.messageTags).toContain(`ai_security_${String(staleEntry.deterministicClassification).replace('needs_manual_review', 'needs_review')}`);
    expect(mailbox.messageTags).not.toContain('ai_security_spam');
    expect(messages.move).not.toHaveBeenCalled();
    expect(messages.update.mock.calls.some(([, properties]) => properties.junk === true)).toBe(false);

    await useCase.execute(MESSAGE_ID, 'manual');
    expect(calls).toBe(2);
    const entries = await securityHistory();
    expect(entries.some((entry) => (entry.aiAudit as { outcome?: string } | undefined)?.outcome === 'applied')).toBe(true);
    expect(JSON.stringify(mailbox.notifications)).not.toContain('STALE-PRODUCTION-CANDIDATE-CANARY');
  });

  it('downgrades an AI verdict when rollback arrives during the asynchronous tag lookup', async () => {
    let releaseTagList!: () => void;
    let tagLookupStarted!: () => void;
    const tagListStarted = new Promise<void>((resolve) => { tagLookupStarted = resolve; });
    const pendingTagList = new Promise<never[]>((resolve) => {
      releaseTagList = () => resolve([]);
    });
    const appliedClassifications: string[] = [];
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify({
      ...VALID_VERDICT,
      classification: 'spam',
      summary: 'STALE-TAG-LOOKUP-CANARY',
      reasons: ['STALE-TAG-LOOKUP-CANARY'],
    }))]);
    const { mailbox } = installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);
    const useCase = new AnalyzeEmailSecurityUseCase({
      tagService: {
        applySecurityVerdictTags: async (_id, verdict, isAuthorized) => {
          if (appliedClassifications.length === 0) {
            tagLookupStarted();
            await pendingTagList;
            if (isAuthorized?.() === false) return fail(new Error('Synthetic tag authorization revoked'));
          }
          appliedClassifications.push(verdict.classification);
          return ok(undefined);
        },
      },
    });

    const analysis = useCase.execute(MESSAGE_ID, 'manual');
    await tagListStarted;
    const rollback = securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    releaseTagList();
    await rollback;
    const outcome = await analysis;
    expect(outcome, JSON.stringify(outcome, null, 2)).toMatchObject({ outcome: 'success' });

    const [entry] = await securityHistory();
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    expect(entry.aiAudit).toBeUndefined();
    expect(JSON.stringify(entry)).not.toContain('STALE-TAG-LOOKUP-CANARY');
    expect(appliedClassifications).not.toContain('spam');
    expect(appliedClassifications.at(-1)).toBe(entry.deterministicClassification);
    expect(JSON.stringify(mailbox.notifications)).not.toContain('STALE-TAG-LOOKUP-CANARY');

    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
  });

  it('discards an AI audit without content when rollback arrives during the tag lookup', async () => {
    let releaseTagList!: () => void;
    let tagLookupStarted!: () => void;
    const tagListStarted = new Promise<void>((resolve) => { tagLookupStarted = resolve; });
    const pendingTagList = new Promise<never[]>((resolve) => { releaseTagList = () => resolve([]); });
    const fetchMock = scriptedOllama([() => chatEnvelope('{}'), () => chatEnvelope('{}')]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);
    const appliedStatuses: Array<{ state: string; reason?: string }> = [];
    const useCase = new AnalyzeEmailSecurityUseCase({
      tagService: {
        applySecurityVerdictTags: async (_id, verdict, isAuthorized) => {
          if (appliedStatuses.length === 0) {
            tagLookupStarted();
            await pendingTagList;
            if (isAuthorized?.() === false) return fail(new Error('Synthetic tag authorization revoked'));
          }
          appliedStatuses.push(verdict.aiStatus);
          return ok(undefined);
        },
      },
    });

    const analysis = useCase.execute(MESSAGE_ID, 'manual');
    await tagListStarted;
    const rollback = securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    releaseTagList();
    await rollback;
    await expect(analysis).resolves.toMatchObject({ outcome: 'success' });

    const [entry] = await securityHistory();
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiStatus).toMatchObject({ state: 'skipped', reason: 'disabled' });
    expect(entry.aiAudit).toBeUndefined();
    expect(appliedStatuses.at(-1)).toMatchObject({ state: 'skipped', reason: 'disabled' });

    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
  });

  it('does not persist an AI audit when rollback arrives during a failed-tag history write', async () => {
    let releaseHistoryWrite!: () => void;
    let historyWriteStarted!: () => void;
    const started = new Promise<void>((resolve) => { historyWriteStarted = resolve; });
    const pending = new Promise<void>((resolve) => { releaseHistoryWrite = resolve; });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'spam' }))]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);
    const add = vi.spyOn(securityVerdictHistoryRepo, 'add').mockImplementation(async (_entry, isAuthorized) => {
      historyWriteStarted();
      await pending;
      expect(isAuthorized?.()).toBe(false);
      return '';
    });
    const useCase = new AnalyzeEmailSecurityUseCase({
      tagService: {
        applySecurityVerdictTags: async () => fail(new Error('Synthetic tag failure')),
      },
    });

    const analysis = useCase.execute(MESSAGE_ID, 'manual');
    await started;
    const rollback = securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    releaseHistoryWrite();
    await rollback;
    await expect(analysis).resolves.toMatchObject({ outcome: 'error' });
    expect(add).toHaveBeenCalledOnce();
    expect(add.mock.calls[0]?.[0].aiAudit).toBeDefined();
    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
  });

  it('discards a llama.cpp response invalidated by rollback and explicit restoration', async () => {
    let releaseResponse!: (response: Response) => void;
    let requestStarted!: () => void;
    let runtimeSignal: AbortSignal | null | undefined;
    const pending = new Promise<Response>((resolve) => { releaseResponse = resolve; });
    const chatStarted = new Promise<void>((resolve) => { requestStarted = resolve; });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ object: 'list', data: [{ id: 'synthetic-model', object: 'model' }] }), {
          status: 200,
        });
      }
      if (url.endsWith('/v1/chat/completions')) {
        runtimeSignal = init?.signal;
        requestStarted();
        // Deliberately ignore cancellation. The use case must reject this
        // response using its policy generation even after production returns.
        return pending;
      }
      throw new Error(`Unexpected simulated llama.cpp route: ${url}`);
    });
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);
    const currentSettings = await settingsRepo.getPolicySnapshot();
    await automaticActionsSettingsRepo.save({
      moveEnabled: true,
      moveClassifications: ['possible_phishing', 'spam'],
      markJunkEnabled: true,
      markJunkClassifications: ['possible_phishing', 'suspicious', 'spam'],
    });
    await settingsRepo.save({
      ...currentSettings,
      runtime: 'llamacpp',
      llamacppBaseUrl: 'http://127.0.0.1:8080',
    });

    const analysis = new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual');
    await chatStarted;
    await securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
    expect(runtimeSignal?.aborted).toBe(true);

    releaseResponse(llamaCppChatEnvelope(JSON.stringify({
      ...VALID_VERDICT,
      classification: 'possible_phishing',
      summary: 'STALE-LLAMACPP-CANDIDATE-CANARY',
      reasons: ['STALE-LLAMACPP-CANDIDATE-CANARY'],
    })));
    await expect(analysis).resolves.toMatchObject({ outcome: 'success' });

    const [entry] = await securityHistory();
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      'http://127.0.0.1:8080/v1/models',
      'http://127.0.0.1:8080/v1/chat/completions',
    ]);
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    expect(entry.aiAudit).toBeUndefined();
    expect(entry.deterministicClassification).toBe('suspicious');
    expect(Number(entry.riskScore)).toBeGreaterThanOrEqual(20);
    expect((entry.signals as Array<{ severity?: unknown }>).some(
      (signal) => signal.severity === 'high' || signal.severity === 'critical'
    )).toBe(true);
    expect(mailbox.messageTags).not.toContain('ai_security_possible_phishing');
    expect(JSON.stringify(entry)).not.toContain('STALE-LLAMACPP-CANDIDATE-CANARY');
    expect(messages.move).not.toHaveBeenCalled();
    expect(messages.update.mock.calls.some(([, properties]) => properties.junk === true)).toBe(false);
    expect(JSON.stringify(mailbox.notifications)).not.toContain('STALE-LLAMACPP-CANDIDATE-CANARY');
  });

  it('discards a local response across local to offline to local transitions', async () => {
    let releaseResponse!: (result: OllamaChatResult) => void;
    let started!: () => void;
    let requestSignal: AbortSignal | undefined;
    const pending = new Promise<OllamaChatResult>((resolve) => { releaseResponse = resolve; });
    const requestStarted = new Promise<void>((resolve) => { started = resolve; });
    installSimulatedThunderbird(scriptedOllama([]));
    const useCase = new AnalyzeEmailSecurityUseCase({
      createAiClient: () => ({
        chat: (request) => {
          requestSignal = request.signal;
          started();
          return pending;
        },
      }),
    });

    const analysis = useCase.execute(MESSAGE_ID, 'manual');
    await requestStarted;
    const saved = await settingsRepo.getPolicySnapshot();
    await settingsRepo.save({ ...saved, privacyMode: 'offline' });
    await settingsRepo.save({ ...saved, privacyMode: 'local' });
    expect(requestSignal?.aborted).toBe(true);
    await settingsRepo.save({ ...saved, privacyMode: 'offline' });
    await settingsRepo.save({ ...saved, privacyMode: 'local' });
    releaseResponse(ok(JSON.stringify({
      ...VALID_VERDICT,
      classification: 'spam',
      summary: 'STALE-PRIVACY-CANDIDATE-CANARY',
      reasons: ['STALE-PRIVACY-CANDIDATE-CANARY'],
    })));

    expect(await analysis).toMatchObject({ outcome: 'success' });
    const [entry] = await securityHistory();
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    expect(entry.aiAudit).toBeUndefined();
    expect(JSON.stringify(entry)).not.toContain('STALE-PRIVACY-CANDIDATE-CANARY');
  });

  it('discards a local response across a runtime change and restoration', async () => {
    let releaseResponse!: (result: OllamaChatResult) => void;
    let started!: () => void;
    const pending = new Promise<OllamaChatResult>((resolve) => { releaseResponse = resolve; });
    const requestStarted = new Promise<void>((resolve) => { started = resolve; });
    let signal: AbortSignal | undefined;
    installSimulatedThunderbird(scriptedOllama([]));
    const useCase = new AnalyzeEmailSecurityUseCase({
      createAiClient: () => ({ chat: (request) => { signal = request.signal; started(); return pending; } }),
    });

    const analysis = useCase.execute(MESSAGE_ID, 'manual');
    await requestStarted;
    const original = await settingsRepo.getPolicySnapshot();
    await settingsRepo.save({ ...original, runtime: 'llamacpp', llamacppBaseUrl: 'http://127.0.0.1:8080' });
    await settingsRepo.save({ ...original, runtime: 'ollama' });
    expect(signal?.aborted).toBe(true);
    releaseResponse(ok(JSON.stringify({ ...VALID_VERDICT, classification: 'spam' })));

    await expect(analysis).resolves.toMatchObject({ outcome: 'success' });
    const [entry] = await securityHistory();
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    expect(entry.aiAudit).toBeUndefined();
  });

  it('does not issue a contract retry after policy disables security AI', async () => {
    const fetchMock = vi.fn(async () => {
      await securityRolloutSettingsRepo.save({ version: 1, mode: 'production', complementDisabled: true });
      return chatEnvelope('{ invalid response');
    });
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [entry] = await securityHistory();
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.aiRecommendation).toBeUndefined();
    await securityRolloutSettingsRepo.restore({ version: 1, mode: 'production', complementDisabled: false });
  });

  it('shows a start notification before the verdict on manual analysis', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { mailbox } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(mailbox.notifications.length).toBeGreaterThanOrEqual(2);
    expect(mailbox.notifications[0].title).toContain('iniciada');
    expect(mailbox.notifications[1].title).not.toContain('iniciada');
  });

  it('does not show the security start notification when the combined flow already announced the start', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { mailbox } = installSimulatedThunderbird(fetchMock);

    await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual', { announceStart: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mailbox.notifications.some((n) => n.title?.includes('iniciada'))).toBe(false);
    expect(mailbox.notifications.length).toBeGreaterThanOrEqual(1);
  });

  it('does not show the start notification on automatic analysis', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { mailbox } = installSimulatedThunderbird(fetchMock);

    await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'auto');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mailbox.notifications.some((n) => n.title?.includes('iniciada'))).toBe(false);
  });

  it('applies the verdict once on a valid response', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    expect(history[0].success).toBe(true);
    expect(history[0].classification).toBe('needs_manual_review');
    expect(history[0].analysisConfidence).toBe('low');
    expect(history[0].coverage).toMatchObject({ level: 'unknown', authentication: 'unverified' });
  });

  it('reports history failure and stops completion/actions while retaining its deterministic tag', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock);
    const originalSet = base.storage.local.set.bind(base.storage.local);
    base.storage.local.set = async (items) => {
      if (Object.hasOwn(items, HISTORY_KEY)) throw new Error('synthetic history storage failure');
      await originalSet(items);
    };

    const result = await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual');

    expect(result).toMatchObject({ outcome: 'error', errorKind: 'content' });
    expect(messages.update).toHaveBeenCalledOnce();
    expect(mailbox.messageTags).toContain('ai_security_needs_review');
    expect(messages.move).not.toHaveBeenCalled();
    expect(messages.update.mock.calls.some(([, properties]) => properties.junk === true)).toBe(false);
    expect(await securityHistory()).toEqual([]);
    expect((await base.storage.local.get('auto_analysis_state')).auto_analysis_state).toBeUndefined();
    expect(JSON.stringify(mailbox.notifications)).not.toContain('concluída com sucesso');
  });

  it('stops a manual reanalysis when history cannot be read for provenance', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock);
    const originalGet = base.storage.local.get.bind(base.storage.local);
    base.storage.local.get = async (keys) => {
      if (keys === HISTORY_KEY) throw new Error('synthetic history read failure');
      return originalGet(keys);
    };

    const result = await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual');
    base.storage.local.get = originalGet;

    expect(result).toMatchObject({ outcome: 'error', errorKind: 'history_unavailable' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(messages.update).not.toHaveBeenCalled();
    expect(await securityHistory()).toEqual([]);
    expect(JSON.stringify(mailbox.notifications)).not.toContain('concluída com sucesso');
  });

  it('downgrades an unmarked trusted verdict and never leaves it as a safety claim without coverage', async () => {
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'trusted', confidence: 'high' })),
    ]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(messages.update).toHaveBeenCalledTimes(1);
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    expect(history[0].classification).toBe('needs_manual_review');
    expect(history[0].reasons).toContain(
      'Classificação ajustada: autenticação não verificável; sem marca do usuário, não há base para considerar a mensagem segura.'
    );
  });

  it('recovers with one retry after an invalid classification', async () => {
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'definitely_safe' })),
      () => chatEnvelope(JSON.stringify(VALID_VERDICT)),
    ]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(messages.update).toHaveBeenCalledTimes(1);
  });

  it('keeps the deterministic verdict and records the contract failure when both attempts are invalid (MS-17)', async () => {
    const invalid = JSON.stringify({ ...VALID_VERDICT, summary: SUMMARY_CANARY, confidence: 'certain' });
    const fetchMock = scriptedOllama([() => chatEnvelope(invalid), () => chatEnvelope(invalid)]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    expect(history[0].success).toBe(true);
    expect(history[0].classification).toBe('needs_manual_review');
    expect(history[0].aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
    expect(String(history[0].summary)).not.toContain(SUMMARY_CANARY);

    const storageDump = JSON.stringify(await base.storage.local.get(null));
    const logs = consoleLines.join('\n');
    const notifications = JSON.stringify(mailbox.notifications);
    for (const output of [storageDump, logs, notifications]) {
      expect(output).not.toContain(SUMMARY_CANARY);
      expect(output).not.toContain(BODY_MARKER);
    }
  });

  it('never retries a transport failure and keeps the error body out of outputs', async () => {
    const fetchMock = scriptedOllama([
      () => new Response(`upstream said ${ERROR_BODY_CANARY}`, { status: 500 }),
      () => chatEnvelope(JSON.stringify(VALID_VERDICT)),
    ]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const storageDump = JSON.stringify(await base.storage.local.get(null));
    expect(storageDump).not.toContain(ERROR_BODY_CANARY);
    expect(consoleLines.join('\n')).not.toContain(ERROR_BODY_CANARY);
    expect(JSON.stringify(mailbox.notifications)).not.toContain(ERROR_BODY_CANARY);
  });
});

describe('security verdict flow: AI independence (MS-17)', () => {
  const CLEAN_CLASSIFICATION = 'needs_manual_review';

  async function latestSecurityEntry(): Promise<Record<string, unknown>> {
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    return history[0];
  }

  it('produces the complete deterministic verdict when the AI is unreachable', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('synthetic connection refused');
    });
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const entry = await latestSecurityEntry();
    expect(entry.success).toBe(true);
    expect(entry.classification).toBe(CLEAN_CLASSIFICATION);
    expect(entry.deterministicClassification).toBe(CLEAN_CLASSIFICATION);
    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unavailable' });
    expect(entry.reasons).toContain('IA indisponível: veredito apenas determinístico.');
    expect(entry.summary).toBe(
      'A análise não foi conclusiva; revise a mensagem manualmente.'
    );
  });

  it('produces the same deterministic verdict on a contract error as on an unreachable AI', async () => {
    const invalid = JSON.stringify({ ...VALID_VERDICT, classification: 'definitely_safe' });
    installSimulatedThunderbird(scriptedOllama([() => chatEnvelope(invalid), () => chatEnvelope('not json')]));
    await runSecurityAnalysis();
    const onContractError = await latestSecurityEntry();

    await base.storage.local.remove([HISTORY_KEY, 'sender_profiles']);
    installSimulatedThunderbird(
      vi.fn(async () => {
        throw new TypeError('synthetic connection refused');
      })
    );
    await runSecurityAnalysis();
    const onUnavailable = await latestSecurityEntry();

    expect(onContractError.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
    expect(onUnavailable.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unavailable' });
    expect(onContractError.classification).toBe(onUnavailable.classification);
    expect(onContractError.riskScore).toBe(onUnavailable.riskScore);
    expect(onContractError.summary).toBe(onUnavailable.summary);
    expect((onContractError.reasons as string[]).slice(0, -1)).toEqual(
      (onUnavailable.reasons as string[]).slice(0, -1)
    );
  });

  it('never calls the transport when the AI is disabled in settings', async () => {
    await base.storage.local.set({ ai_settings: { ...SYNTHETIC_SETTINGS, securityAiEnabled: false } });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(messages.update).toHaveBeenCalledTimes(1);
    const entry = await latestSecurityEntry();
    expect(entry.success).toBe(true);
    expect(entry.aiStatus).toEqual({ state: 'skipped', reason: 'disabled' });
    expect(entry.classification).toBe(CLEAN_CLASSIFICATION);
  });

  it('keeps a critical deterministic signal when the AI proposes a safe verdict', async () => {
    await base.storage.local.set({
      sender_profiles: {
        'example.com': {
          domain: 'example.com',
          displayNames: [],
          firstSeenAt: '2026-01-01T00:00:00.000Z',
          lastSeenAt: '2026-01-01T00:00:00.000Z',
          messageCount: 1,
          usualLinkDomains: [],
          usualAttachmentTypes: [],
          averageRiskScore: 0,
          userMarkedTrusted: false,
          userMarkedBlocked: true,
          messageIds: [],
        },
      },
    });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'probably_safe', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    const entry = await latestSecurityEntry();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(entry.deterministicClassification).toBe('possible_phishing');
    expect(entry.classification).toBe('possible_phishing');
    expect(entry.aiStatus).toEqual({ state: 'applied' });
  });

  it('keeps the deterministic verdict and records the reason when the AI returns a non-JSON body', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope('Sure! Here is my answer.'), () => chatEnvelope('still text')]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(messages.update).toHaveBeenCalledTimes(1);
    const entry = await latestSecurityEntry();
    expect(entry.success).toBe(true);
    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
  });

  it('stores no prompt, body or raw AI text in the verdict history', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError(`synthetic failure with ${SUMMARY_CANARY}`);
    });
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    const serialized = JSON.stringify(await securityHistory());
    expect(serialized).not.toContain(SUMMARY_CANARY);
    expect(serialized).not.toContain(BODY_MARKER);
  });
});

async function seedOrganizationalEntry(
  overrides: Partial<Record<string, unknown>> & { messageId: number; suggestedAction: string }
): Promise<void> {
  await base.storage.local.set({
    [ORGANIZATIONAL_HISTORY_KEY]: [
      {
        id: 'org-entry-synthetic-1',
        timestamp: new Date('2026-01-01T00:00:00Z').toISOString(),
        model: 'synthetic-model',
        emailSubject: SYNTHETIC_HEADER.subject,
        emailFrom: SYNTHETIC_HEADER.author,
        success: true,
        categories: ['AI/Work'],
        priority: 'low',
        summary: 'Resumo organizacional sintético.',
        risk: 'low',
        ...overrides,
      },
    ],
  });
}

async function organizationalHistory(): Promise<Array<Record<string, unknown>>> {
  const stored = await base.storage.local.get(ORGANIZATIONAL_HISTORY_KEY);
  const entries = stored[ORGANIZATIONAL_HISTORY_KEY];
  return Array.isArray(entries) ? (entries as Array<Record<string, unknown>>) : [];
}

describe('organizational suggested action reconciliation (MS-16 C)', () => {
  it.each(['possible_phishing', 'suspicious'] as const)(
    'turns ignore into review when the verdict is %s and is recorded',
    async (classification) => {
      await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore' });
      const fetchMock = scriptedOllama([
        () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification, confidence: 'high' })),
      ]);
      installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

      await runSecurityAnalysis();

      const security = await securityHistory();
      expect(security[0].classification).toBe(classification);
      const organizational = await organizationalHistory();
      expect(organizational).toHaveLength(1);
      expect(organizational[0].suggestedAction).toBe('review');
      expect(organizational[0].categories).toEqual(['AI/Work']);
      expect(organizational[0].priority).toBe('low');
    }
  );

  it('keeps ignore when the verdict does not escalate', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore' });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('keeps ignore when the model escalates but the score is below the floor and the verdict is downgraded', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore' });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect((await securityHistory())[0].classification).toBe('needs_manual_review');
    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('keeps a non-ignore action unchanged for a phishing verdict', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'archive' });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('archive');
  });

  it('does not change an entry of another message', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID + 1, suggestedAction: 'ignore' });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('ignores a failed organizational entry even when the message matches', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore', success: false });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('leaves an entry without suggestedAction untouched', async () => {
    await base.storage.local.set({
      [ORGANIZATIONAL_HISTORY_KEY]: [
        {
          id: 'org-entry-synthetic-no-action',
          timestamp: new Date('2026-01-01T00:00:00Z').toISOString(),
          messageId: MESSAGE_ID,
          model: 'synthetic-model',
          emailSubject: SYNTHETIC_HEADER.subject,
          emailFrom: SYNTHETIC_HEADER.author,
          success: true,
          categories: ['AI/Work'],
        },
      ],
    });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect(Object.hasOwn((await organizationalHistory())[0], 'suggestedAction')).toBe(false);
  });
});
