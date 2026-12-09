import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../../support/browser-stub';
import type {
  ClassifySelectedEmailUseCase,
  ExecuteOutcome,
} from '../../../src/application/classify-selected-email.use-case';
import type {
  AnalyzeEmailSecurityUseCase,
  SecurityOutcome,
} from '../../../src/application/analyze-email-security.use-case';
import { OllamaConnectionError } from '../../../src/shared/errors';

const resolveMessageId = vi.fn<(id: string, accountId?: string, folderPath?: string) => Promise<number | undefined>>();

vi.mock('../../../src/infrastructure/scheduling/email-identity-resolver', () => ({
  resolveMessageId: (id: string, accountId?: string, folderPath?: string) =>
    resolveMessageId(id, accountId, folderPath),
}));

const { processQueuedEmail } = await import('../../../src/infrastructure/scheduling/auto-analysis-scheduler');
const { autoAnalysisStateRepo, stateKeyFor } = await import('../../../src/infrastructure/scheduling/auto-analysis-state');
const { autoAnalysisQueueRepo } = await import('../../../src/infrastructure/scheduling/auto-analysis-queue');
const { autoAnalysisSessionRepo } = await import('../../../src/infrastructure/scheduling/auto-analysis-session');
const { retryFailedStages } = await import('../../../src/infrastructure/scheduling/auto-analysis-actions');

const ID = '<synthetic-sched-0001@example.com>';
const WHERE = { accountId: 'account-synthetic', folderPath: '/Inbox' };
const ITEM = { headerMessageId: ID, ...WHERE };
const STATE_KEY = 'auto_analysis_state';

let stub: BrowserStub;
let calls: string[];
let orgOutcome: ExecuteOutcome;
let securityOutcome: SecurityOutcome | (() => never);
let org: { execute: ReturnType<typeof vi.fn> };
let security: { execute: ReturnType<typeof vi.fn> };
let keepalive: { begin: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };

const ORG_OK: ExecuteOutcome = { outcome: 'success', messageId: 11 };
const SEC_OK: SecurityOutcome = { outcome: 'success', messageId: 11 };
const ORG_CONNECTION: ExecuteOutcome = { outcome: 'error', errorKind: 'connection', error: new OllamaConnectionError() };
const ORG_CONTENT: ExecuteOutcome = { outcome: 'error', errorKind: 'content', error: new Error('bad content') };
const SEC_CONTENT: SecurityOutcome = { outcome: 'error', errorKind: 'content', error: new Error('bad content') };
const SEC_BLOCKED: SecurityOutcome = { outcome: 'error', errorKind: 'blocked', error: new Error('blocked') };

async function setSettings(settings: Record<string, unknown>): Promise<void> {
  await stub.storage.local.set({
    ai_settings: {
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'm',
      timeout: 30,
      myEmails: [],
      llamacppBaseUrl: 'http://127.0.0.1:8080',
      ...settings,
    },
  });
}

async function run(item = ITEM): Promise<void> {
  await processQueuedEmail(
    org as unknown as ClassifySelectedEmailUseCase,
    security as unknown as AnalyzeEmailSecurityUseCase,
    item,
    keepalive
  );
}

async function stage(name: 'organizational' | 'security', id = ID) {
  return autoAnalysisStateRepo.getStage(id, name);
}

beforeEach(async () => {
  stub = installBrowserStub();
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  calls = [];
  orgOutcome = ORG_OK;
  securityOutcome = SEC_OK;
  resolveMessageId.mockReset();
  resolveMessageId.mockResolvedValue(11);
  org = { execute: vi.fn(async () => { calls.push('org'); return orgOutcome; }) };
  security = {
    execute: vi.fn(async () => {
      calls.push('security');
      if (typeof securityOutcome === 'function') return securityOutcome();
      return securityOutcome;
    }),
  };
  keepalive = { begin: vi.fn(async () => undefined), end: vi.fn(async () => undefined) };
  await setSettings({ privacyMode: 'local' });
});

afterEach(() => {
  vi.restoreAllMocks();
  removeBrowserStub();
});

describe('independent stages: both succeed', () => {
  it('runs organizational then security and marks both analyzed', async () => {
    await run();

    expect(calls).toEqual(['org', 'security']);
    expect((await stage('organizational'))?.state).toBe('analyzed');
    expect((await stage('security'))?.state).toBe('analyzed');
    expect(await autoAnalysisQueueRepo.size()).toBe(0);
    expect((await autoAnalysisSessionRepo.getCurrent()).processedCount).toBe(1);
  });

  it('brackets both stages in one keepalive when AI is allowed', async () => {
    await run();
    expect(keepalive.begin).toHaveBeenCalledTimes(1);
    expect(keepalive.end).toHaveBeenCalledTimes(1);
  });

  it('passes the automatic trigger and a shouldRun guard to the security use case', async () => {
    await run();
    expect(security.execute).toHaveBeenCalledWith(11, 'auto', expect.objectContaining({ shouldRun: expect.any(Function) }));
    expect(org.execute).toHaveBeenCalledWith(11, 'auto', expect.objectContaining({ shouldRun: expect.any(Function) }));
  });
});

describe('offline mode', () => {
  beforeEach(async () => {
    await setSettings({ privacyMode: 'offline' });
  });

  it('runs only security and records that classification was intentionally disabled', async () => {
    await run();

    expect(calls).toEqual(['security']);
    expect((await stage('security'))?.state).toBe('analyzed');
    expect((await stage('organizational'))?.state).toBe('ignored');
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(true);
    expect(keepalive.begin).not.toHaveBeenCalled();
    expect(await autoAnalysisStateRepo.isTerminal(ID, false)).toBe(true);
    expect(await autoAnalysisStateRepo.isTerminal(ID, true)).toBe(true);
    calls.length = 0;
    await setSettings({ privacyMode: 'local', runtime: 'ollama' });
    await run();
    expect(calls).toEqual([]);
  });

  it('a security failure in offline mode is retried instead of silently marked analyzed', async () => {
    securityOutcome = SEC_CONTENT;
    await run();

    expect((await stage('security'))?.state).toBe('not_analyzed');
    expect((await stage('security'))?.attempts).toBe(1);
    expect(await autoAnalysisQueueRepo.getAll()).toEqual([ITEM]);
  });
});

describe('security continues when the local runtime is unavailable', () => {
  it.each(['ollama', 'llamacpp'])('%s: organizational connection error does not stop security', async (runtime) => {
    await setSettings({ privacyMode: 'local', runtime });
    orgOutcome = ORG_CONNECTION;

    await run();

    expect(calls).toEqual(['org', 'security']);
    expect((await stage('security'))?.state).toBe('analyzed');
    expect((await stage('organizational'))?.state).not.toBe('analyzed');
    expect((await stage('organizational'))?.attempts).toBe(1);
    expect(await autoAnalysisQueueRepo.getAll()).toEqual([ITEM]);
  });

  it.each(['ollama', 'llamacpp'])('%s: the retry runs only the organizational stage', async (runtime) => {
    await setSettings({ privacyMode: 'local', runtime });
    orgOutcome = ORG_CONNECTION;
    await run();
    calls.length = 0;
    orgOutcome = ORG_OK;

    const requeued = await autoAnalysisQueueRepo.dequeue();
    await run(requeued);

    expect(calls).toEqual(['org']);
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(true);
  });

  it('requeues the connection-failed item at the front of the queue', async () => {
    await autoAnalysisQueueRepo.enqueue({ ...ITEM, headerMessageId: '<synthetic-other@example.com>' });
    orgOutcome = ORG_CONNECTION;
    await run();
    expect((await autoAnalysisQueueRepo.getAll())[0]).toEqual(ITEM);
  });

  it.each(['ollama', 'llamacpp'])('%s: runtime connection failures exhaust the bounded organizational retry budget', async (runtime) => {
    await setSettings({ privacyMode: 'local', runtime });
    orgOutcome = ORG_CONNECTION;
    await run();
    await run(await autoAnalysisQueueRepo.dequeue());
    await run(await autoAnalysisQueueRepo.dequeue());
    expect((await stage('organizational'))?.state).toBe('failed');
    expect((await stage('organizational'))?.attempts).toBe(3);
    expect(await autoAnalysisQueueRepo.size()).toBe(0);
  });
});

describe('retries per stage', () => {
  it('organizational content error does not stop security and is requeued at the back', async () => {
    await autoAnalysisQueueRepo.enqueue({ ...ITEM, headerMessageId: '<synthetic-other@example.com>' });
    orgOutcome = ORG_CONTENT;

    await run();

    expect(calls).toEqual(['org', 'security']);
    expect((await stage('security'))?.state).toBe('analyzed');
    expect((await stage('organizational'))?.attempts).toBe(1);
    const queue = await autoAnalysisQueueRepo.getAll();
    expect(queue[queue.length - 1]).toEqual(ITEM);
  });

  it('security content errors burn only the security attempt budget and fail after three', async () => {
    securityOutcome = SEC_CONTENT;

    await run();
    await run();
    expect((await stage('security'))?.state).toBe('not_analyzed');
    expect((await stage('security'))?.attempts).toBe(2);

    await run();
    expect((await stage('security'))?.state).toBe('failed');
    expect((await stage('security'))?.attempts).toBe(3);
    expect((await stage('organizational'))?.state).toBe('analyzed');
    expect((await stage('organizational'))?.attempts ?? 0).toBe(0);
  });

  it('does not requeue once the security stage failed for good', async () => {
    securityOutcome = SEC_CONTENT;
    await run();
    await run();
    await autoAnalysisQueueRepo.dequeue();
    await autoAnalysisQueueRepo.dequeue();
    await run();
    expect(await autoAnalysisQueueRepo.size()).toBe(0);
  });

  it('a blocked security outcome is terminal immediately and not retried', async () => {
    securityOutcome = SEC_BLOCKED;
    await run();

    expect((await stage('security'))?.state).toBe('failed');
    expect(await autoAnalysisQueueRepo.size()).toBe(0);
  });

  it('a throwing security use case counts as a content error', async () => {
    securityOutcome = () => { throw new Error('unexpected'); };
    await run();

    expect((await stage('security'))?.attempts).toBe(1);
    expect((await stage('security'))?.state).toBe('not_analyzed');
    expect(keepalive.end).toHaveBeenCalledTimes(1);
  });

  it('a retry after a security failure does not re-run an organizational stage that already succeeded', async () => {
    securityOutcome = SEC_CONTENT;
    await run();
    calls.length = 0;
    securityOutcome = SEC_OK;

    await run(await autoAnalysisQueueRepo.dequeue());

    expect(calls).toEqual(['security']);
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(true);
  });

  it('a skipped security outcome (completed elsewhere) is not an error', async () => {
    securityOutcome = { outcome: 'skipped' };
    await run();
    expect((await stage('security'))?.attempts ?? 0).toBe(0);
    expect(await autoAnalysisQueueRepo.size()).toBe(0);
  });
});

describe('idempotency, restart and migration', () => {
  it('skips a message whose stages were both finished manually', async () => {
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });

    await run();

    expect(calls).toEqual([]);
    expect(resolveMessageId).not.toHaveBeenCalled();
  });

  it('runs only the security stage when the user already classified the message manually', async () => {
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    await run();
    expect(calls).toEqual(['security']);
  });

  it('runs only the organizational stage when the user already ran the security analysis manually', async () => {
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });
    await run();
    expect(calls).toEqual(['org']);
  });

  it('resumes a stage left in_progress by a restart', async () => {
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'in_progress', ...WHERE });

    await run();

    expect(calls).toEqual(['security']);
    expect((await stage('security'))?.state).toBe('analyzed');
  });

  it('keeps attempts already spent before a restart', async () => {
    await autoAnalysisStateRepo.incrementStageAttempts(ID, 'security', WHERE.accountId, WHERE.folderPath);
    await autoAnalysisStateRepo.incrementStageAttempts(ID, 'security', WHERE.accountId, WHERE.folderPath);
    securityOutcome = SEC_CONTENT;

    await run();

    expect((await stage('security'))?.state).toBe('failed');
  });

  it('a legacy analyzed record with verified matched security evidence is not reprocessed', async () => {
    await stub.storage.local.set({
      [STATE_KEY]: { [ID]: { state: 'analyzed', ...WHERE, attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } },
      security_verdict_history: [
        {
          id: 'sec-legacy-ok',
          timestamp: '2026-01-01T00:00:00.000Z',
          headerMessageId: ID,
          accountId: WHERE.accountId,
          model: 'synthetic',
          emailSubject: 's',
          emailFrom: 'a@example.test',
          success: true,
          classification: 'probably_safe',
        },
      ],
    });
    await run();
    expect(calls).toEqual([]);
  });

  it('a legacy analyzed record without security evidence runs only the security stage without rerunning organizational', async () => {
    await stub.storage.local.set({
      [STATE_KEY]: { [ID]: { state: 'analyzed', ...WHERE, attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } },
    });
    await run();
    expect(calls).toEqual(['security']);
    expect((await stage('organizational'))?.state).toBe('analyzed');
    expect((await stage('security'))?.state).toBe('analyzed');
  });

  it('a legacy failed stage remains terminal while only the stage without completion evidence runs', async () => {
    await stub.storage.local.set({
      [STATE_KEY]: { [ID]: { state: 'failed', ...WHERE, attempts: 3, updatedAt: '2026-01-01T00:00:00.000Z' } },
    });
    await run();
    expect(calls).toEqual(['security']);
    expect((await stage('organizational'))?.state).toBe('failed');
    expect((await stage('organizational'))?.attempts).toBe(3);
    expect((await stage('security'))?.attempts).toBe(0);
  });

  it('a legacy ignored record is not backfilled when local AI becomes available and only runs missing security', async () => {
    await setSettings({ privacyMode: 'local', runtime: 'ollama' });
    await stub.storage.local.set({
      [STATE_KEY]: { [ID]: { state: 'ignored', ...WHERE, attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } },
    });
    await run();
    expect(calls).toEqual(['security']);
    expect((await stage('organizational'))?.state).toBe('ignored');
    expect((await stage('security'))?.state).toBe('analyzed');
  });
});

describe('message identity', () => {
  it('drops an unresolvable message without writing state or running any stage', async () => {
    resolveMessageId.mockResolvedValue(undefined);
    await run();

    expect(calls).toEqual([]);
    expect(await autoAnalysisStateRepo.getAll()).toEqual({});
  });

  it('tracks stages by headerMessageId even when the numeric id changes between runs', async () => {
    securityOutcome = SEC_CONTENT;
    resolveMessageId.mockResolvedValue(11);
    await run();
    calls.length = 0;
    securityOutcome = SEC_OK;
    resolveMessageId.mockResolvedValue(9999);

    await run(await autoAnalysisQueueRepo.dequeue());

    expect(security.execute).toHaveBeenLastCalledWith(9999, 'auto', expect.anything());
    expect((await stage('security'))?.attempts).toBe(1);
    expect((await stage('security'))?.state).toBe('analyzed');
  });

  it('never lets one message state leak into another', async () => {
    const other = { ...ITEM, headerMessageId: '<synthetic-sched-0002@example.com>' };
    securityOutcome = SEC_BLOCKED;
    await run(other);
    securityOutcome = SEC_OK;

    await run();

    expect((await stage('security', other.headerMessageId))?.state).toBe('failed');
    expect((await stage('security'))?.state).toBe('analyzed');
  });

  it('passes accountId and folderPath when resolving message id and drops without side effects when ambiguous', async () => {
    resolveMessageId.mockResolvedValueOnce(undefined);
    await run();
    expect(resolveMessageId).toHaveBeenCalledWith(ID, WHERE.accountId, WHERE.folderPath);
    expect(calls).toEqual([]);
  });

  it('defers preexisting queued legacy work when history is unreadable without consuming retry budget or writing analyzed, and resumes on recovery', async () => {
    await stub.storage.local.set({
      [STATE_KEY]: { [ID]: { state: 'analyzed', ...WHERE, attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } },
      security_verdict_history: 'corrupt-history',
    });

    await run();

    expect(calls).toEqual([]);
    expect(await autoAnalysisQueueRepo.contains(ID, WHERE.accountId)).toBe(true);
    const storedAfterDefer = (await stub.storage.local.get(STATE_KEY))[STATE_KEY] as Record<string, Record<string, unknown>>;
    expect(storedAfterDefer[ID]?.security).toBeUndefined();

    // Recover history and run again: security runs cleanly without rerunning organizational.
    await stub.storage.local.remove('security_verdict_history');
    await run();
    expect(calls).toEqual(['security']);
    expect((await stage('security'))?.state).toBe('analyzed');
    expect((await stage('organizational'))?.state).toBe('analyzed');
  });

  it('updating organizational stage on a legacy record does not materialize security not_analyzed before reconciliation', async () => {
    await stub.storage.local.set({
      [STATE_KEY]: { [ID]: { state: 'not_analyzed', ...WHERE, attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } },
    });
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    const stored = (await stub.storage.local.get(STATE_KEY))[STATE_KEY] as Record<string, Record<string, unknown>>;
    expect(stored[stateKeyFor(WHERE.accountId, ID)].security).toBeUndefined();
  });

  it('brackets security-only local inference in keepalive begin/end on both success and failure', async () => {
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    await run();
    expect(calls).toEqual(['security']);
    expect(keepalive.begin).toHaveBeenCalledTimes(1);
    expect(keepalive.end).toHaveBeenCalledTimes(1);

    keepalive.begin.mockClear();
    keepalive.end.mockClear();
    calls = [];
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'not_analyzed', ...WHERE });
    securityOutcome = SEC_CONTENT;
    await run();
    expect(calls).toEqual(['security']);
    expect(keepalive.begin).toHaveBeenCalledTimes(1);
    expect(keepalive.end).toHaveBeenCalledTimes(1);
  });

  it('defers pre-effect history_unavailable without burning retry budget even on explicit security state, and recovers', async () => {
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'not_analyzed', ...WHERE });
    securityOutcome = {
      outcome: 'error',
      errorKind: 'history_unavailable',
      error: new Error('history read failed'),
    };

    for (let i = 0; i < 4; i++) {
      await run();
      const s = await stage('security');
      expect(s?.state).toBe('not_analyzed');
      expect(s?.attempts).toBe(0);
      expect(await autoAnalysisQueueRepo.contains(ID, WHERE.accountId)).toBe(true);
    }

    await autoAnalysisQueueRepo.remove(ID, WHERE.accountId);
    securityOutcome = SEC_OK;
    await run();
    expect((await stage('security'))?.state).toBe('analyzed');
  });

  it('does not overwrite manual completion when resolver suspends between pending check and stage start', async () => {
    let releaseResolve!: (id: number | undefined) => void;
    resolveMessageId.mockImplementationOnce(
      () => new Promise<number | undefined>((resolve) => { releaseResolve = resolve; })
    );

    const tick = run();
    await Promise.resolve();
    await Promise.resolve();

    // Manual analysis completes both stages while resolver is suspended.
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });

    releaseResolve(11);
    await tick;

    expect(calls).toEqual([]);
    expect((await stage('organizational'))?.state).toBe('analyzed');
    expect((await stage('security'))?.state).toBe('analyzed');
  });

  it('passes shouldRun to organizational use case and skips without overwriting manual completion', async () => {
    org.execute.mockImplementationOnce(async (_id, _trigger, opts?: { shouldRun?: () => Promise<boolean> }) => {
      await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
      if (opts?.shouldRun && !(await opts.shouldRun())) {
        return { outcome: 'skipped' as const };
      }
      calls.push('org');
      return ORG_OK;
    });
    await run();
    expect(calls).toEqual(['security']);
    expect((await stage('organizational'))?.state).toBe('analyzed');
  });
});

describe('privacy of the persisted stage state', () => {
  it('stores only identifiers, states, counters and timestamps', async () => {
    securityOutcome = SEC_CONTENT;
    await run();
    const stored = (await stub.storage.local.get(STATE_KEY))[STATE_KEY] as Record<string, Record<string, unknown>>;
    const key = stateKeyFor(WHERE.accountId, ID);
    expect(Object.keys(stored[key]).sort()).toEqual(['accountId', 'attempts', 'folderPath', 'headerMessageId', 'security', 'state', 'updatedAt']);
    expect(Object.keys(stored[key].security as object).sort()).toEqual(['attempts', 'state', 'updatedAt']);
  });
});

describe('pause gates the scheduled tick (#29)', () => {
  it('processes nothing while paused, and keeps the queue', async () => {
    const { runAutoAnalysisTick } = await import('../../../src/infrastructure/scheduling/auto-analysis-scheduler');
    const { autoAnalysisControlRepo } = await import('../../../src/infrastructure/scheduling/auto-analysis-control');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    try {
      await stub.storage.local.set({
        auto_analysis_settings: {
          enabled: true,
          startTime: '00:00',
          endTime: '23:59',
          activeDays: [0, 1, 2, 3, 4, 5, 6],
          batchLimitPerRun: 50,
          intervalBetweenAnalysesSeconds: 0,
        },
      });
      await setSettings({});
      await autoAnalysisQueueRepo.enqueue(ITEM);
      await autoAnalysisControlRepo.setPaused(true);

      await runAutoAnalysisTick(
        org as unknown as ClassifySelectedEmailUseCase,
        security as unknown as AnalyzeEmailSecurityUseCase,
        keepalive
      );

      expect(calls).toEqual([]);
      expect(await autoAnalysisQueueRepo.contains(ID)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('retry does not duplicate a message owned by the scheduled worker (#29)', () => {
  it('rejects retry while security is in progress after the organizational stage failed', async () => {
    const { runAutoAnalysisTick } = await import('../../../src/infrastructure/scheduling/auto-analysis-scheduler');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    let announceSecurity!: () => void;
    let releaseSecurity!: (outcome: SecurityOutcome) => void;
    const securityStarted = new Promise<void>((resolve) => { announceSecurity = resolve; });
    security.execute.mockImplementation(async () => {
      calls.push('security');
      announceSecurity();
      return new Promise<SecurityOutcome>((resolve) => { releaseSecurity = resolve; });
    });
    orgOutcome = ORG_CONTENT;
    await autoAnalysisStateRepo.incrementStageAttempts(ID, 'organizational', WHERE.accountId, WHERE.folderPath);
    await autoAnalysisStateRepo.incrementStageAttempts(ID, 'organizational', WHERE.accountId, WHERE.folderPath);
    await autoAnalysisStateRepo.setStageState(ID, 'organizational', { state: 'not_analyzed', ...WHERE });
    await stub.storage.local.set({
      auto_analysis_settings: {
        enabled: true,
        startTime: '00:00',
        endTime: '23:59',
        activeDays: [0, 1, 2, 3, 4, 5, 6],
        batchLimitPerRun: 50,
        intervalBetweenAnalysesSeconds: 0,
      },
    });
    await autoAnalysisQueueRepo.enqueue(ITEM);

    try {
      const tick = runAutoAnalysisTick(
        org as unknown as ClassifySelectedEmailUseCase,
        security as unknown as AnalyzeEmailSecurityUseCase,
        keepalive
      );
      await securityStarted;

      expect((await stage('organizational'))).toMatchObject({ state: 'failed', attempts: 3 });
      expect((await stage('security'))?.state).toBe('in_progress');
      expect(await retryFailedStages(ID)).toEqual({ success: false, error: 'in_progress' });
      expect(await autoAnalysisQueueRepo.size()).toBe(0);

      releaseSecurity(SEC_OK);
      await tick;
      expect((await stage('security'))?.state).toBe('analyzed');
      expect(await retryFailedStages(ID)).toEqual({ success: true });
      expect((await autoAnalysisQueueRepo.getAll()).map((item) => item.headerMessageId)).toEqual([ID]);
    } finally {
      vi.useRealTimers();
    }
  });
});
