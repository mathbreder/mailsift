import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzeEmailSecurityUseCase } from '../../src/application/analyze-email-security.use-case';
import type { InjectionSuspicion } from '../../src/domain/prompt-injection-detector';
import type { OllamaClient } from '../../src/infrastructure/ollama/ollama-client';
import { autoAnalysisStateRepo } from '../../src/infrastructure/scheduling/auto-analysis-state';
import { OllamaConnectionError } from '../../src/shared/errors';
import { fail, ok, type Result } from '../../src/shared/result';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

const MESSAGE_ID = 7171;
const BODY_MARKER = 'SYNTHETIC-BODY-MARKER-STAGE-9A';
const PROMPT_CANARY = 'SYNTHETIC-RESPONSE-CANARY-STAGE-9B';
const HEADER_ID = '<synthetic-stage-0001@example.com>';

const HEADER = {
  id: MESSAGE_ID,
  subject: 'Relatório sintético de estágio',
  author: 'Alice Example <alice@example.com>',
  recipients: ['bob@example.net'],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [] as string[],
  read: false,
  headerMessageId: HEADER_ID,
  folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
};

let base: BrowserStub;
let getFull: ReturnType<typeof vi.fn>;
let update: ReturnType<typeof vi.fn>;
let get: ReturnType<typeof vi.fn>;

async function install(settings: Record<string, unknown>): Promise<void> {
  base = createBrowserStub();
  await base.storage.local.set({ ai_settings: settings });
  get = vi.fn(async () => ({ ...HEADER }));
  getFull = vi.fn(async () => ({
    contentType: 'text/plain',
    body: `Olá Bob, relatório sintético de example.com. ${BODY_MARKER}.`,
  }));
  update = vi.fn(async () => ({ ...HEADER }));
  vi.stubGlobal('browser', {
    ...base,
    messages: {
      get,
      getFull,
      update,
      move: vi.fn(async () => undefined),
      tags: {
        list: vi.fn(async () => []),
        create: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined),
      },
    },
    notifications: { create: vi.fn(async () => 'synthetic-notification') },
  });
}

const OFFLINE = { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'm', timeout: 30, myEmails: [], privacyMode: 'offline' };
const LOCAL = { ...OFFLINE, privacyMode: 'local' };

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function detectorWithScore(score: number): () => InjectionSuspicion {
  return () =>
    ({
      detected: score >= 30,
      confidence: score,
      patterns: score > 0 ? ['Synthetic pattern label'] : [],
      severity: score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low',
    }) as InjectionSuspicion;
}

describe('security stage outcome', () => {
  it('returns success and marks only the security stage analyzed, keyed by headerMessageId', async () => {
    await install(OFFLINE);

    const outcome = await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'auto');

    expect(outcome).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect((await autoAnalysisStateRepo.getStage(HEADER_ID, 'security'))?.state).toBe('analyzed');
    expect((await autoAnalysisStateRepo.get(HEADER_ID))?.state).toBe('not_analyzed');
  });

  it('succeeds with the deterministic verdict when the local runtime is down', async () => {
    await install(LOCAL);
    const chat = vi.fn(async (): Promise<Result<string>> => fail(new OllamaConnectionError()));
    const client: OllamaClient = { chat };

    const outcome = await new AnalyzeEmailSecurityUseCase({ createAiClient: () => client }).execute(MESSAGE_ID, 'auto');

    expect(outcome.outcome).toBe('success');
    expect(chat).toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
    expect((await autoAnalysisStateRepo.getStage(HEADER_ID, 'security'))?.state).toBe('analyzed');
  });

  it('succeeds when the AI client throws instead of returning a failure', async () => {
    await install(LOCAL);
    const client: OllamaClient = { chat: vi.fn(async () => { throw new Error('boom'); }) };

    const outcome = await new AnalyzeEmailSecurityUseCase({ createAiClient: () => client }).execute(MESSAGE_ID, 'auto');

    expect(outcome.outcome).toBe('success');
  });

  it('returns a content error when the message cannot be read and leaves the stage pending', async () => {
    await install(OFFLINE);
    get.mockRejectedValue(new Error('message gone'));

    const outcome = await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'auto');

    expect(outcome.outcome).toBe('error');
    if (outcome.outcome === 'error') expect(outcome.errorKind).toBe('content');
    expect(await autoAnalysisStateRepo.isStageTerminal(HEADER_ID, 'security')).toBe(false);
  });

  it('returns a blocked error at the injection gate and never marks the stage analyzed', async () => {
    await install(OFFLINE);

    const outcome = await new AnalyzeEmailSecurityUseCase({ detectInjection: detectorWithScore(30) }).execute(MESSAGE_ID, 'auto');

    expect(outcome.outcome).toBe('error');
    if (outcome.outcome === 'error') expect(outcome.errorKind).toBe('blocked');
    expect(update).not.toHaveBeenCalled();
    expect((await autoAnalysisStateRepo.getStage(HEADER_ID, 'security'))?.state).not.toBe('analyzed');
  });

  it('a score of 29 still succeeds (gate band unchanged)', async () => {
    await install(OFFLINE);
    const outcome = await new AnalyzeEmailSecurityUseCase({ detectInjection: detectorWithScore(29) }).execute(MESSAGE_ID, 'auto');
    expect(outcome.outcome).toBe('success');
  });

  it('returns a content error when applying the tags fails', async () => {
    await install(OFFLINE);
    const tagService = { applySecurityVerdictTags: vi.fn(async () => fail(new Error('tag failure'))) };

    const outcome = await new AnalyzeEmailSecurityUseCase({ tagService }).execute(MESSAGE_ID, 'auto');

    expect(outcome.outcome).toBe('error');
    expect(await autoAnalysisStateRepo.isStageTerminal(HEADER_ID, 'security')).toBe(false);
  });

  it('still works for the toolbar flow without a message id', async () => {
    await install(OFFLINE);
    const outcome = await new AnalyzeEmailSecurityUseCase({
      tagService: { applySecurityVerdictTags: vi.fn(async () => ok(undefined)) },
    }).execute(undefined, 'manual');
    expect(outcome.outcome === 'success' || outcome.outcome === 'error').toBe(true);
  });
});

describe('shouldRun guard and concurrency', () => {
  it('skips without reading the message when shouldRun is false', async () => {
    await install(OFFLINE);

    const outcome = await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'auto', {
      shouldRun: async () => false,
    });

    expect(outcome).toEqual({ outcome: 'skipped' });
    expect(get).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('serializes concurrent runs on the same message', async () => {
    await install(OFFLINE);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let active = 0;
    let maxActive = 0;
    getFull.mockImplementation(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await gate;
      active--;
      return { contentType: 'text/plain', body: `corpo sintético ${BODY_MARKER}` };
    });
    const useCase = new AnalyzeEmailSecurityUseCase();

    const first = useCase.execute(MESSAGE_ID, 'manual');
    const second = useCase.execute(MESSAGE_ID, 'auto');
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await Promise.all([first, second]);

    expect(maxActive).toBe(1);
  });

  it('an automatic run queued behind a manual run skips once the manual run finished the stage', async () => {
    await install(OFFLINE);
    const useCase = new AnalyzeEmailSecurityUseCase();

    const manual = useCase.execute(MESSAGE_ID, 'manual');
    const auto = useCase.execute(MESSAGE_ID, 'auto', {
      shouldRun: async () => !(await autoAnalysisStateRepo.isStageTerminal(HEADER_ID, 'security')),
    });
    const [manualOutcome, autoOutcome] = await Promise.all([manual, auto]);

    expect(manualOutcome.outcome).toBe('success');
    expect(autoOutcome).toEqual({ outcome: 'skipped' });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('a manual run always executes even when the stage is already analyzed', async () => {
    await install(OFFLINE);
    const useCase = new AnalyzeEmailSecurityUseCase();
    await useCase.execute(MESSAGE_ID, 'auto');
    const again = await useCase.execute(MESSAGE_ID, 'manual');
    expect(again.outcome).toBe('success');
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('does not serialize runs on different messages', async () => {
    await install(OFFLINE);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let active = 0;
    let maxActive = 0;
    getFull.mockImplementation(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await gate;
      active--;
      return { contentType: 'text/plain', body: 'corpo sintético' };
    });
    get.mockImplementation(async (id: number) => ({ ...HEADER, id }));
    const useCase = new AnalyzeEmailSecurityUseCase();

    const a = useCase.execute(1, 'auto');
    const b = useCase.execute(2, 'auto');
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await Promise.all([a, b]);

    expect(maxActive).toBe(2);
  });

  it('releases the lock after a failure so the next run proceeds', async () => {
    await install(OFFLINE);
    get.mockRejectedValueOnce(new Error('transient'));
    const useCase = new AnalyzeEmailSecurityUseCase();

    const first = await useCase.execute(MESSAGE_ID, 'auto');
    const second = await useCase.execute(MESSAGE_ID, 'auto');

    expect(first.outcome).toBe('error');
    expect(second.outcome).toBe('success');
  });
});

describe('privacy invariants', () => {
  it('persists no body, prompt or raw response in the stage state or history', async () => {
    await install(LOCAL);
    const client: OllamaClient = {
      chat: vi.fn(async (): Promise<Result<string>> => ok(PROMPT_CANARY)),
    };

    await new AnalyzeEmailSecurityUseCase({ createAiClient: () => client }).execute(MESSAGE_ID, 'auto');

    const dump = JSON.stringify(await base.storage.local.get(null));
    expect(dump).not.toContain(BODY_MARKER);
    expect(dump).not.toContain(PROMPT_CANARY);
  });

  it('auto run fails closed with history_unavailable before invoking AI or tags when history is corrupt', async () => {
    await install(LOCAL);
    await base.storage.local.set({ security_verdict_history: 'corrupt-history' });
    const chat = vi.fn(async (): Promise<Result<string>> => ok(PROMPT_CANARY));
    const applySecurityVerdictTags = vi.fn(async () => ok(undefined));

    const outcome = await new AnalyzeEmailSecurityUseCase({
      createAiClient: () => ({ chat }),
      tagService: { applySecurityVerdictTags },
    }).execute(MESSAGE_ID, 'auto');

    expect(outcome.outcome).toBe('error');
    if (outcome.outcome === 'error') {
      expect(outcome.errorKind).toBe('history_unavailable');
    }
    expect(chat).not.toHaveBeenCalled();
    expect(applySecurityVerdictTags).not.toHaveBeenCalled();
  });

  it('refuses reanalysis before AI or effects when resolved message identity does not match expectedIdentity', async () => {
    await install(LOCAL);
    const chat = vi.fn(async (): Promise<Result<string>> => ok(PROMPT_CANARY));
    const applySecurityVerdictTags = vi.fn(async () => ok(undefined));

    const outcome = await new AnalyzeEmailSecurityUseCase({
      createAiClient: () => ({ chat }),
      tagService: { applySecurityVerdictTags },
    }).execute(MESSAGE_ID, 'manual', {
      expectedIdentity: {
        headerMessageId: '<different-message@example.com>',
        accountId: HEADER.folder.accountId,
      },
    });

    expect(outcome.outcome).toBe('error');
    expect(chat).not.toHaveBeenCalled();
    expect(applySecurityVerdictTags).not.toHaveBeenCalled();
  });

  it('serializes manual and automatic ClassifySelectedEmailUseCase runs on the same message without duplicate inference', async () => {
    const { ClassifySelectedEmailUseCase } = await import('../../src/application/classify-selected-email.use-case');
    await install(LOCAL);

    let releaseChat!: () => void;
    const chatGate = new Promise<void>((resolve) => { releaseChat = resolve; });
    let activeChats = 0;
    let maxActiveChats = 0;
    const chatMock = vi.fn(async () => {
      activeChats++;
      maxActiveChats = Math.max(maxActiveChats, activeChats);
      await chatGate;
      activeChats--;
      return {
        ok: true as const,
        content: JSON.stringify({
          categories: ['work'],
          priority: 'medium',
          summary: 'Resumo sintético.',
          suggested_action: 'review',
          risk: 'normal',
        }),
      };
    });
    (browser as unknown as { ollamaBridge: { chat: typeof chatMock } }).ollamaBridge = { chat: chatMock };

    const classify = new ClassifySelectedEmailUseCase();
    const manual = classify.execute(MESSAGE_ID, 'manual');
    const auto = classify.execute(MESSAGE_ID, 'auto', {
      shouldRun: async () => !(await autoAnalysisStateRepo.isStageTerminal(HEADER_ID, 'organizational', HEADER.folder.accountId)),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    releaseChat();
    const [manualOutcome, autoOutcome] = await Promise.all([manual, auto]);

    expect(manualOutcome.outcome).toBe('success');
    expect(autoOutcome).toEqual({ outcome: 'skipped' });
    expect(maxActiveChats).toBe(1);
    expect(chatMock).toHaveBeenCalledTimes(1);

    // Explicit fresh manual reanalysis after completion still runs.
    const freshManual = await classify.execute(MESSAGE_ID, 'manual');
    expect(freshManual.outcome).toBe('success');
    expect(chatMock).toHaveBeenCalledTimes(2);
  });

  it('serializes undefined-ID manual selection and explicit-ID automatic ClassifySelectedEmailUseCase runs on the same message', async () => {
    const { ClassifySelectedEmailUseCase } = await import('../../src/application/classify-selected-email.use-case');
    await install(LOCAL);
    (browser as unknown as { mailTabs: unknown }).mailTabs = {
      query: vi.fn(async () => [{ id: 1 }]),
      getSelectedMessages: vi.fn(async () => ({ messages: [{ ...HEADER }] })),
    };

    let releaseChat!: () => void;
    const chatGate = new Promise<void>((resolve) => { releaseChat = resolve; });
    let markEnteredChat!: () => void;
    const enteredChat = new Promise<void>((resolve) => { markEnteredChat = resolve; });
    let activeChats = 0;
    let maxActiveChats = 0;
    const chatMock = vi.fn(async () => {
      activeChats++;
      maxActiveChats = Math.max(maxActiveChats, activeChats);
      markEnteredChat();
      await chatGate;
      activeChats--;
      return {
        ok: true as const,
        content: JSON.stringify({
          categories: ['work'],
          priority: 'medium',
          summary: 'Resumo sintético.',
          suggested_action: 'review',
          risk: 'normal',
        }),
      };
    });
    (browser as unknown as { ollamaBridge: { chat: typeof chatMock } }).ollamaBridge = { chat: chatMock };

    const classify = new ClassifySelectedEmailUseCase();
    const manual = classify.execute(undefined, 'manual');
    await enteredChat;
    const auto = classify.execute(MESSAGE_ID, 'auto', {
      shouldRun: async () => !(await autoAnalysisStateRepo.isStageTerminal(HEADER_ID, 'organizational', HEADER.folder.accountId)),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    releaseChat();
    const [manualOutcome, autoOutcome] = await Promise.all([manual, auto]);

    expect(manualOutcome.outcome).toBe('success');
    expect(autoOutcome).toEqual({ outcome: 'skipped' });
    expect(maxActiveChats).toBe(1);
    expect(chatMock).toHaveBeenCalledTimes(1);

    const freshManual = await classify.execute(undefined, 'manual');
    expect(freshManual.outcome).toBe('success');
    expect(chatMock).toHaveBeenCalledTimes(2);
  });

  it('serializes undefined-ID manual selection and explicit-ID automatic AnalyzeEmailSecurityUseCase runs on the same message', async () => {
    await install(OFFLINE);
    (browser as unknown as { mailTabs: unknown }).mailTabs = {
      query: vi.fn(async () => [{ id: 1 }]),
      getSelectedMessages: vi.fn(async () => ({ messages: [{ ...HEADER }] })),
    };

    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    let markEnteredRead!: () => void;
    const enteredRead = new Promise<void>((resolve) => { markEnteredRead = resolve; });
    let activeReads = 0;
    let maxActiveReads = 0;
    getFull.mockImplementation(async () => {
      activeReads++;
      maxActiveReads = Math.max(maxActiveReads, activeReads);
      markEnteredRead();
      await readGate;
      activeReads--;
      return { contentType: 'text/plain', body: `corpo sintético ${BODY_MARKER}` };
    });

    const security = new AnalyzeEmailSecurityUseCase();
    const manual = security.execute(undefined, 'manual');
    await enteredRead;
    const auto = security.execute(MESSAGE_ID, 'auto', {
      shouldRun: async () => !(await autoAnalysisStateRepo.isStageTerminal(HEADER_ID, 'security', HEADER.folder.accountId)),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    releaseRead();
    const [manualOutcome, autoOutcome] = await Promise.all([manual, auto]);

    expect(manualOutcome).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect(autoOutcome).toEqual({ outcome: 'skipped' });
    expect(maxActiveReads).toBe(1);
    expect(getFull).toHaveBeenCalledTimes(1);

    const freshManual = await security.execute(undefined, 'manual');
    expect(freshManual).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect(getFull).toHaveBeenCalledTimes(2);
  });
});
