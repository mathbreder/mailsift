import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../../support/browser-stub';
import { autoAnalysisQueueRepo } from '../../../src/infrastructure/scheduling/auto-analysis-queue';
import { autoAnalysisStateRepo } from '../../../src/infrastructure/scheduling/auto-analysis-state';
import { autoAnalysisControlRepo } from '../../../src/infrastructure/scheduling/auto-analysis-control';
import { DEFAULT_AUTO_ANALYSIS_SETTINGS } from '../../../src/infrastructure/settings/auto-analysis-settings';
import { discoverPendingEmails } from '../../../src/infrastructure/scheduling/auto-analysis-discovery';
import {
  prioritizeQueuedEmail,
  retryFailedStages,
  skipQueuedEmail,
} from '../../../src/infrastructure/scheduling/auto-analysis-actions';

/** Queue controls (#29). Synthetic identifiers and subjects only. */

const A = '<synthetic-action-a@example.com>';
const B = '<synthetic-action-b@example.com>';
const WHERE = { accountId: 'account-synthetic', folderPath: '/Inbox' };

let stub: BrowserStub;

beforeEach(() => {
  stub = installBrowserStub();
});

afterEach(() => {
  vi.restoreAllMocks();
  removeBrowserStub();
});

describe('prioritize', () => {
  it('moves a queued email to the front and leaves the rest in order', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE, subject: 'Primeiro' });
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: B, ...WHERE, subject: 'Segundo' });

    expect(await prioritizeQueuedEmail(B)).toEqual({ success: true });
    expect((await autoAnalysisQueueRepo.getAll()).map((item) => item.headerMessageId)).toEqual([B, A]);
  });

  it('reports not_queued for an email that is not in the queue, and an invalid id', async () => {
    expect(await prioritizeQueuedEmail(A)).toEqual({ success: false, error: 'not_queued' });
    expect(await prioritizeQueuedEmail('')).toEqual({ success: false, error: 'invalid_id' });
  });
});

describe('queue persistence under concurrent mutations', () => {
  it('keeps independent enqueues and deduplicates concurrent retries', async () => {
    const items = Array.from({ length: 40 }, (_, index) => ({
      headerMessageId: `<synthetic-concurrent-${index}@example.com>`,
      ...WHERE,
    }));
    await Promise.all(items.map((item) => autoAnalysisQueueRepo.enqueue(item)));
    expect(await autoAnalysisQueueRepo.size()).toBe(40);

    await autoAnalysisQueueRepo.dequeue();
    const retry = items[0];
    await Promise.all([
      autoAnalysisQueueRepo.requeueBack(retry),
      autoAnalysisQueueRepo.requeueBack(retry),
    ]);
    const queue = await autoAnalysisQueueRepo.getAll();
    expect(queue.filter((item) => item.headerMessageId === retry.headerMessageId)).toHaveLength(1);
    expect(queue).toHaveLength(40);
  });
});

describe('skip', () => {
  it('does not skip a persisted duplicate while the worker owns that message', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'in_progress', ...WHERE });
    await autoAnalysisQueueRepo.claimNext();
    // Simulate a duplicate left in storage by an earlier version that allowed discovery during processing.
    await stub.storage.local.set({
      auto_analysis_queue: [{ headerMessageId: A, ...WHERE }],
    });

    expect(await skipQueuedEmail(A)).toEqual({ success: false, error: 'in_progress' });
    expect((await autoAnalysisStateRepo.getStage(A, 'security'))?.state).toBe('in_progress');
    expect(await autoAnalysisQueueRepo.getAll()).toMatchObject([{ headerMessageId: A }]);

    await autoAnalysisQueueRepo.releaseClaim(A);
  });

  it('removes the queued email and marks its pending stages skipped, so discovery does not requeue it', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE, subject: 'Pular' });

    expect(await skipQueuedEmail(A)).toEqual({ success: true });

    expect(await autoAnalysisQueueRepo.contains(A)).toBe(false);
    expect(await autoAnalysisStateRepo.isTerminal(A)).toBe(true);
    expect((await autoAnalysisStateRepo.getStage(A, 'organizational'))?.state).toBe('skipped');
    expect((await autoAnalysisStateRepo.getStage(A, 'security'))?.state).toBe('skipped');
  });

  it('keeps a stage that was already analyzed', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'analyzed', ...WHERE });

    await skipQueuedEmail(A);

    expect((await autoAnalysisStateRepo.getStage(A, 'security'))?.state).toBe('analyzed');
    expect((await autoAnalysisStateRepo.getStage(A, 'organizational'))?.state).toBe('skipped');
  });

  it('is not undone by the AI-off rule that requeues ignored work', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    await skipQueuedEmail(A);

    expect((await autoAnalysisStateRepo.getStage(A, 'organizational'))?.state).toBe('skipped');
    expect(await autoAnalysisStateRepo.isStageTerminal(A, 'organizational')).toBe(true);
  });

  it('reports not_queued on a second skip and changes nothing', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    await skipQueuedEmail(A);

    expect(await skipQueuedEmail(A)).toEqual({ success: false, error: 'not_queued' });
  });

  it('serializes concurrent skips and leaves one durable terminal result', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });

    const results = await Promise.all([skipQueuedEmail(A), skipQueuedEmail(A)]);

    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success && result.error === 'not_queued')).toHaveLength(1);
    expect(await autoAnalysisQueueRepo.contains(A)).toBe(false);
    expect(await autoAnalysisStateRepo.isTerminal(A)).toBe(true);
  });

  it('serializes a skip requested while the queue item is being dequeued', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    let announceWrite!: () => void;
    let releaseWrite!: () => void;
    const writeStarted = new Promise<void>((resolve) => { announceWrite = resolve; });
    const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    let holdQueueWrite = false;
    vi.spyOn(stub.storage.local, 'set').mockImplementation(async (items) => {
      if (holdQueueWrite && 'auto_analysis_queue' in items) {
        holdQueueWrite = false;
        announceWrite();
        await writeGate;
      }
      await originalSet(items);
    });
    holdQueueWrite = true;

    const dequeue = autoAnalysisQueueRepo.dequeue();
    await writeStarted;
    const skip = skipQueuedEmail(A);
    releaseWrite();

    const [dequeued, skipped] = await Promise.all([dequeue, skip]);
    expect(dequeued?.headerMessageId).toBe(A);
    expect(skipped).toEqual({ success: false, error: 'not_queued' });
    expect(await autoAnalysisStateRepo.isTerminal(A)).toBe(false);
  });

  it('does not remove a queue item when writing the skip tombstone fails', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    vi.spyOn(stub.storage.local, 'set').mockImplementation(async (items) => {
      if ('auto_analysis_state' in items) throw new Error('synthetic storage failure');
      await originalSet(items);
    });

    expect(await skipQueuedEmail(A)).toEqual({ success: false, error: 'storage_failed' });
    expect(await autoAnalysisQueueRepo.contains(A)).toBe(true);
    expect(await autoAnalysisStateRepo.isTerminal(A)).toBe(false);
  });

  it('keeps a durable skipped state if queue removal fails after the state write', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    vi.spyOn(stub.storage.local, 'set').mockImplementation(async (items) => {
      if ('auto_analysis_queue' in items) throw new Error('synthetic queue write failure');
      await originalSet(items);
    });

    expect(await skipQueuedEmail(A)).toEqual({ success: false, error: 'storage_failed' });
    expect(await autoAnalysisStateRepo.isTerminal(A)).toBe(true);
    expect(await autoAnalysisQueueRepo.contains(A)).toBe(true);
  });

});

describe('retry', () => {
  it('does not reset or enqueue a failed stage while a worker owns the message', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    await autoAnalysisStateRepo.setStageState(A, 'organizational', { state: 'failed', ...WHERE });
    const claimed = await autoAnalysisQueueRepo.claimNext();
    expect(claimed?.headerMessageId).toBe(A);

    expect(await retryFailedStages(A)).toEqual({ success: false, error: 'in_progress' });
    expect((await autoAnalysisStateRepo.getStage(A, 'organizational'))?.state).toBe('failed');
    expect(await autoAnalysisQueueRepo.size()).toBe(0);

    await autoAnalysisQueueRepo.releaseClaim(A);
    expect(await retryFailedStages(A)).toEqual({ success: true });
    expect(await autoAnalysisQueueRepo.getAll()).toMatchObject([{ headerMessageId: A }]);
  });

  it('does not rediscover or claim a duplicate while the same message is active', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    await autoAnalysisQueueRepo.claimNext();

    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    expect(await autoAnalysisQueueRepo.claimNext()).toBeUndefined();
    expect(await autoAnalysisQueueRepo.size()).toBe(0);

    await autoAnalysisQueueRepo.releaseClaim(A);
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    expect((await autoAnalysisQueueRepo.claimNext())?.headerMessageId).toBe(A);
    await autoAnalysisQueueRepo.releaseClaim(A);
  });

  it('resets only the failed stage, with a fresh attempt budget, and queues it at the front', async () => {
    await autoAnalysisStateRepo.setStageState(A, 'organizational', { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'failed', ...WHERE });
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: B, ...WHERE });

    expect(await retryFailedStages(A)).toEqual({ success: true });

    const security = await autoAnalysisStateRepo.getStage(A, 'security');
    expect(security?.state).toBe('not_analyzed');
    expect(security?.attempts).toBe(0);
    expect((await autoAnalysisStateRepo.getStage(A, 'organizational'))?.state).toBe('analyzed');
    expect((await autoAnalysisQueueRepo.getAll()).map((item) => item.headerMessageId)).toEqual([A, B]);
  });

  it('keeps the subject it was known by, so the queue can still name the email', async () => {
    await autoAnalysisStateRepo.rememberTitle(A, { ...WHERE, subject: 'Com assunto', sender: 'owner@example.test' });
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'failed', ...WHERE });

    await retryFailedStages(A);

    const queued = (await autoAnalysisQueueRepo.getAll()).find((item) => item.headerMessageId === A);
    expect(queued?.subject).toBe('Com assunto');
    expect(queued?.sender).toBe('owner@example.test');
  });

  it('reports not_failed when no stage failed, and does not queue anything', async () => {
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'analyzed', ...WHERE });

    expect(await retryFailedStages(A)).toEqual({ success: false, error: 'not_failed' });
    expect(await autoAnalysisQueueRepo.contains(A)).toBe(false);
  });

  it('serializes concurrent retries so the attempt budget is reset only once', async () => {
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'failed', ...WHERE });

    const results = await Promise.all([retryFailedStages(A), retryFailedStages(A)]);

    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success && result.error === 'not_failed')).toHaveLength(1);
    expect((await autoAnalysisStateRepo.getStage(A, 'security'))).toMatchObject({
      state: 'not_analyzed',
      attempts: 0,
    });
    expect(await autoAnalysisQueueRepo.size()).toBe(1);
  });

  it('does not lose a retry requested while its queued item is being dequeued', async () => {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...WHERE });
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'failed', ...WHERE });
    let announceWrite!: () => void;
    let releaseWrite!: () => void;
    const writeStarted = new Promise<void>((resolve) => { announceWrite = resolve; });
    const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    let holdQueueWrite = false;
    vi.spyOn(stub.storage.local, 'set').mockImplementation(async (items) => {
      if (holdQueueWrite && 'auto_analysis_queue' in items) {
        holdQueueWrite = false;
        announceWrite();
        await writeGate;
      }
      await originalSet(items);
    });
    holdQueueWrite = true;

    const dequeue = autoAnalysisQueueRepo.dequeue();
    await writeStarted;
    const retry = retryFailedStages(A);
    releaseWrite();

    const [dequeued, retried] = await Promise.all([dequeue, retry]);
    expect(dequeued?.headerMessageId).toBe(A);
    expect(retried).toEqual({ success: true });
    expect((await autoAnalysisStateRepo.getStage(A, 'security'))).toMatchObject({
      state: 'not_analyzed',
      attempts: 0,
    });
    expect((await autoAnalysisQueueRepo.getAll()).map((item) => item.headerMessageId)).toEqual([A]);
  });

  it('does not claim retry success when persisting the state reset fails', async () => {
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'failed', ...WHERE });
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    vi.spyOn(stub.storage.local, 'set').mockImplementation(async (items) => {
      if ('auto_analysis_state' in items) throw new Error('synthetic storage failure');
      await originalSet(items);
    });

    expect(await retryFailedStages(A)).toEqual({ success: false, error: 'storage_failed' });
    expect((await autoAnalysisStateRepo.getStage(A, 'security'))?.state).toBe('failed');
    expect(await autoAnalysisQueueRepo.contains(A)).toBe(false);
  });

  it('leaves a failed queue commit recoverable through later discovery', async () => {
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'failed', ...WHERE });
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    const setSpy = vi.spyOn(stub.storage.local, 'set').mockImplementation(async (items) => {
      if ('auto_analysis_queue' in items) throw new Error('synthetic queue write failure');
      await originalSet(items);
    });

    expect(await retryFailedStages(A)).toEqual({ success: false, error: 'storage_failed' });
    expect((await autoAnalysisStateRepo.getStage(A, 'security'))?.state).toBe('not_analyzed');
    expect(await autoAnalysisQueueRepo.contains(A)).toBe(false);

    setSpy.mockRestore();
    vi.stubGlobal('browser', {
      ...stub,
      accounts: {
        list: vi.fn(async () => [{
          id: WHERE.accountId,
          rootFolder: { subFolders: [{ id: 'synthetic-inbox', path: WHERE.folderPath, specialUse: ['inbox'] }] },
        }]),
      },
      messages: {
        list: vi.fn(async () => ({
          id: null,
          messages: [{ headerMessageId: A, subject: 'Synthetic retry', author: 'Alice <alice@example.com>' }],
        })),
      },
    });

    await discoverPendingEmails(DEFAULT_AUTO_ANALYSIS_SETTINGS);
    expect(await autoAnalysisQueueRepo.contains(A)).toBe(true);
  });
});

describe('title and stage writes do not overwrite each other', () => {
  it('keeps stage data and drops mailbox labels after both stages complete', async () => {
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.rememberTitle(A, { ...WHERE, subject: 'Título' });
    await autoAnalysisStateRepo.setStageState(A, 'organizational', { state: 'analyzed', ...WHERE });

    const record = await autoAnalysisStateRepo.get(A, WHERE.accountId);
    expect(record?.subject).toBeUndefined();
    expect(record?.security?.state).toBe('analyzed');
    expect(record?.state).toBe('analyzed');
  });

  it('skipQueuedEmail and retryFailedStages target only the specified account when two accounts share headerMessageId', async () => {
    const { skipQueuedEmail, retryFailedStages } = await import('../../../src/infrastructure/scheduling/auto-analysis-actions');
    const acctA = { accountId: 'account-a', folderPath: '/Inbox' };
    const acctB = { accountId: 'account-b', folderPath: '/Inbox' };
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...acctA });
    await autoAnalysisQueueRepo.enqueue({ headerMessageId: A, ...acctB });

    expect(await skipQueuedEmail(A, 'account-a')).toEqual({ success: true });
    expect(await autoAnalysisQueueRepo.contains(A, 'account-a')).toBe(false);
    expect(await autoAnalysisQueueRepo.contains(A, 'account-b')).toBe(true);
    expect((await autoAnalysisStateRepo.getStage(A, 'security', 'account-a'))?.state).toBe('skipped');
    expect(await autoAnalysisStateRepo.getStage(A, 'security', 'account-b')).toBeUndefined();

    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'failed', ...acctB });
    expect(await retryFailedStages(A, 'account-b')).toEqual({ success: true });
    expect((await autoAnalysisStateRepo.getStage(A, 'security', 'account-b'))?.state).toBe('not_analyzed');
    expect((await autoAnalysisStateRepo.getStage(A, 'security', 'account-a'))?.state).toBe('skipped');
  });

  it('resolveMessageId resolves exact account/folder and rejects cross-account or duplicate ambiguity', async () => {
    const { resolveMessageId } = await import('../../../src/infrastructure/scheduling/email-identity-resolver');
    const messagesApi = stub as unknown as {
      messages: {
        query: (q: { headerMessageId: string }) => Promise<{ messages: Array<{ id: number; folder?: { accountId: string; path: string } }> }>;
      };
    };
    messagesApi.messages = {
      query: async () => ({
        messages: [
          { id: 101, folder: { accountId: 'account-a', path: '/Inbox' } },
          { id: 202, folder: { accountId: 'account-b', path: '/Inbox' } },
        ],
      }),
    };

    expect(await resolveMessageId(A, 'account-a', '/Inbox')).toBe(101);
    expect(await resolveMessageId(A, 'account-b', '/Inbox')).toBe(202);
    expect(await resolveMessageId(A)).toBeUndefined();

    messagesApi.messages.query = async () => ({
      messages: [
        { id: 301, folder: { accountId: 'account-a', path: '/Inbox' } },
        { id: 302, folder: { accountId: 'account-a', path: '/Inbox' } },
      ],
    });
    expect(await resolveMessageId(A, 'account-a', '/Inbox')).toBeUndefined();
  });

  it('resolveMessageId exhausts paginated continueList results and fails closed on later duplicates, errors, or cap', async () => {
    const { resolveMessageId } = await import('../../../src/infrastructure/scheduling/email-identity-resolver');
    const messagesApi = stub as unknown as {
      messages: {
        query: (q: { headerMessageId: string }) => Promise<{ id: string | null; messages: Array<{ id: number; folder?: { accountId: string; path: string } }> }>;
        continueList: (listId: string) => Promise<{ id: string | null; messages: Array<{ id: number; folder?: { accountId: string; path: string } }> }>;
      };
    };

    // Multi-page positive: target only appears on page 2.
    messagesApi.messages = {
      query: async () => ({ id: 'page-2', messages: [{ id: 10, folder: { accountId: 'account-b', path: '/Inbox' } }] }),
      continueList: async () => ({ id: null, messages: [{ id: 20, folder: { accountId: 'account-a', path: '/Inbox' } }] }),
    };
    expect(await resolveMessageId(A, 'account-a', '/Inbox')).toBe(20);

    // Later duplicate on page 2 -> rejected as ambiguous.
    messagesApi.messages = {
      query: async () => ({ id: 'page-2', messages: [{ id: 10, folder: { accountId: 'account-a', path: '/Inbox' } }] }),
      continueList: async () => ({ id: null, messages: [{ id: 20, folder: { accountId: 'account-a', path: '/Inbox' } }] }),
    };
    expect(await resolveMessageId(A, 'account-a', '/Inbox')).toBeUndefined();

    // Continuation failure -> fail closed.
    messagesApi.messages = {
      query: async () => ({ id: 'page-2', messages: [{ id: 10, folder: { accountId: 'account-a', path: '/Inbox' } }] }),
      continueList: async () => { throw new Error('continuation failed'); },
    };
    expect(await resolveMessageId(A, 'account-a', '/Inbox')).toBeUndefined();

    // Cap exhaustion -> fail closed.
    messagesApi.messages = {
      query: async () => ({ id: 'always-more', messages: [{ id: 10, folder: { accountId: 'account-a', path: '/Inbox' } }] }),
      continueList: async () => ({ id: 'always-more', messages: [] }),
    };
    expect(await resolveMessageId(A, 'account-a', '/Inbox')).toBeUndefined();
  });
});

describe('pause', () => {
  it('is off by default and persists until resumed', async () => {
    expect(await autoAnalysisControlRepo.isPaused()).toBe(false);

    await autoAnalysisControlRepo.setPaused(true);
    expect(await autoAnalysisControlRepo.isPaused()).toBe(true);

    await autoAnalysisControlRepo.setPaused(false);
    expect(await autoAnalysisControlRepo.isPaused()).toBe(false);
  });
});
