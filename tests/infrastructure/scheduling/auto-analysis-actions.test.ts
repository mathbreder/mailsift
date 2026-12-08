import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../../support/browser-stub';
import { autoAnalysisQueueRepo } from '../../../src/infrastructure/scheduling/auto-analysis-queue';
import { autoAnalysisStateRepo } from '../../../src/infrastructure/scheduling/auto-analysis-state';
import { autoAnalysisControlRepo } from '../../../src/infrastructure/scheduling/auto-analysis-control';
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
});

describe('retry', () => {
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
});

describe('title and stage writes do not overwrite each other', () => {
  it('keeps stage data and drops mailbox labels after both stages complete', async () => {
    await autoAnalysisStateRepo.setStageState(A, 'security', { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.rememberTitle(A, { ...WHERE, subject: 'Título' });
    await autoAnalysisStateRepo.setStageState(A, 'organizational', { state: 'analyzed', ...WHERE });

    const record = (await autoAnalysisStateRepo.getAll())[A];
    expect(record.subject).toBeUndefined();
    expect(record.security?.state).toBe('analyzed');
    expect(record.state).toBe('analyzed');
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
