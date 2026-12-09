import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../../support/browser-stub';
import {
  autoAnalysisStateRepo,
  openStateOf,
  securityStageOf,
  stateKeyFor,
  type EmailAnalysisRecord,
} from '../../../src/infrastructure/scheduling/auto-analysis-state';

const KEY = 'auto_analysis_state';
const SECURITY_HISTORY_KEY = 'security_verdict_history';
const ID = '<synthetic-state-0001@example.com>';
const OTHER_ID = '<synthetic-state-0002@example.com>';
const WHERE = { accountId: 'account-synthetic', folderPath: '/Inbox' };

let stub: BrowserStub;

beforeEach(() => {
  stub = installBrowserStub();
});

afterEach(() => {
  removeBrowserStub();
});

async function seed(records: Record<string, unknown>): Promise<void> {
  await stub.storage.local.set({ [KEY]: records });
}

function legacy(state: string, attempts = 0): Record<string, unknown> {
  return { state, ...WHERE, attempts, updatedAt: '2026-01-01T00:00:00.000Z' };
}

describe('stage independence', () => {
  it('a message never seen has no stage and is not terminal', async () => {
    expect(await autoAnalysisStateRepo.getStage(ID, 'security')).toBeUndefined();
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'security')).toBe(false);
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
  });

  it('writing the security stage leaves the organizational stage untouched', async () => {
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });

    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.state).toBe('analyzed');
    expect((await autoAnalysisStateRepo.get(ID))?.state).toBe('not_analyzed');
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(false);
  });

  it('writing the organizational stage leaves the security stage untouched', async () => {
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.setState(ID, { state: 'failed', ...WHERE });

    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.state).toBe('analyzed');
    expect((await autoAnalysisStateRepo.get(ID))?.state).toBe('failed');
  });

  it('the message is terminal only when both stages are terminal', async () => {
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);

    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'failed', ...WHERE });
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(true);
  });

  it('in_progress is not terminal for either stage', async () => {
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'in_progress', ...WHERE });
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
  });

  it('keeps attempts per stage', async () => {
    expect(await autoAnalysisStateRepo.incrementStageAttempts(ID, 'security', WHERE.accountId, WHERE.folderPath)).toBe(1);
    expect(await autoAnalysisStateRepo.incrementStageAttempts(ID, 'security', WHERE.accountId, WHERE.folderPath)).toBe(2);
    expect(await autoAnalysisStateRepo.incrementAttempts(ID, WHERE.accountId, WHERE.folderPath)).toBe(1);

    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.attempts).toBe(2);
    expect((await autoAnalysisStateRepo.get(ID))?.attempts).toBe(1);
  });

  it('setting a stage state preserves that stage attempt count', async () => {
    await autoAnalysisStateRepo.incrementStageAttempts(ID, 'security', WHERE.accountId, WHERE.folderPath);
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'in_progress', ...WHERE });
    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.attempts).toBe(1);
  });

  it('keys records by headerMessageId so different messages never share stages', async () => {
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });
    expect(await autoAnalysisStateRepo.getStage(OTHER_ID, 'security')).toBeUndefined();
  });

  it('retains queue labels while work is open and removes them when both stages finish', async () => {
    await autoAnalysisStateRepo.rememberTitle(ID, { ...WHERE, subject: 'synthetic subject', sender: 'sender@example.test' });
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    expect((await autoAnalysisStateRepo.get(ID))?.subject).toBe('synthetic subject');
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });
    expect((await autoAnalysisStateRepo.get(ID))?.subject).toBeUndefined();
    expect((await autoAnalysisStateRepo.get(ID))?.sender).toBeUndefined();
    await autoAnalysisStateRepo.rememberTitle(ID, { ...WHERE, subject: 'again', sender: 'again@example.test' });
    expect((await autoAnalysisStateRepo.get(ID))?.subject).toBeUndefined();
  });

  it('retains labels on failed stages that still support explicit retry', async () => {
    await autoAnalysisStateRepo.rememberTitle(ID, { ...WHERE, subject: 'retryable', sender: 'sender@example.test' });
    await autoAnalysisStateRepo.setState(ID, { state: 'failed', ...WHERE });
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });
    expect((await autoAnalysisStateRepo.get(ID))?.subject).toBe('retryable');
  });
});

describe('migration of records written before stage tracking', () => {
  it.each([
    ['analyzed', 'not_analyzed'],
    ['ignored', 'not_analyzed'],
    ['failed', 'not_analyzed'],
    ['in_progress', 'not_analyzed'],
    ['not_analyzed', 'not_analyzed'],
  ])('legacy %s without durable evidence yields security %s', async (legacyState, expected) => {
    await seed({ [ID]: legacy(legacyState, 2) });
    const stage = await autoAnalysisStateRepo.getStage(ID, 'security');
    expect(stage?.state).toBe(expected);
    expect((await autoAnalysisStateRepo.getStage(ID, 'organizational'))?.state).toBe(legacyState);
  });

  it('migrates without mutating storage on read', async () => {
    await seed({ [ID]: legacy('analyzed') });
    await autoAnalysisStateRepo.getStage(ID, 'security');
    const stored = (await stub.storage.local.get(KEY))[KEY] as Record<string, EmailAnalysisRecord>;
    expect(stored[ID].security).toBeUndefined();
  });

  it('preserves unknown legacy security stage without materializing not_analyzed when updating organizational', async () => {
    await seed({ [ID]: legacy('failed', 3) });
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE });
    const stored = (await stub.storage.local.get(KEY))[KEY] as Record<string, EmailAnalysisRecord>;
    const key = stateKeyFor(WHERE.accountId, ID);
    expect(stored[key].security).toBeUndefined();
    expect(stored[key].state).toBe('analyzed');
    expect(stored[ID]).toBeUndefined();
  });

  it('is idempotent: migrating twice gives the same stage', () => {
    const record = legacy('analyzed') as unknown as EmailAnalysisRecord;
    const once = securityStageOf(record);
    const twice = securityStageOf({ ...record, security: once });
    expect(twice).toEqual(once);
  });

  it('a legacy analyzed record without security evidence is not terminal for discovery', async () => {
    await seed({ [ID]: legacy('analyzed') });
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(true);
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'security')).toBe(false);
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
  });

  it('reconciles a legacy analyzed record only when matched successful security evidence exists', async () => {
    await seed({ [ID]: legacy('analyzed') });
    await stub.storage.local.set({
      [SECURITY_HISTORY_KEY]: [
        {
          id: 'sec-1',
          timestamp: '2026-01-02T00:00:00.000Z',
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
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(true);
    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.state).toBe('analyzed');
    // Idempotent across restart/second read even if history is later compacted.
    await stub.storage.local.remove(SECURITY_HISTORY_KEY);
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(true);
  });

  it.each([
    ['failed evidence', { id: 'sec-f', timestamp: '2026-01-02T00:00:00.000Z', headerMessageId: ID, accountId: WHERE.accountId, model: 'synthetic', emailSubject: 's', emailFrom: 'a@example.test', success: false, error: 'boom' }],
    ['unmatched legacy evidence without headerMessageId', { id: 'sec-u', timestamp: '2026-01-02T00:00:00.000Z', messageId: 99, model: 'synthetic', emailSubject: 's', emailFrom: 'a@example.test', success: true, classification: 'probably_safe' }],
    ['other account evidence', { id: 'sec-o', timestamp: '2026-01-02T00:00:00.000Z', headerMessageId: ID, accountId: 'other-account', model: 'synthetic', emailSubject: 's', emailFrom: 'a@example.test', success: true, classification: 'probably_safe' }],
  ])('does not mark legacy analyzed record terminal on %s', async (_label, entry) => {
    await seed({ [ID]: legacy('analyzed') });
    await stub.storage.local.set({ [SECURITY_HISTORY_KEY]: [entry] });
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.state).toBe('not_analyzed');
  });

  it('a legacy ignored record with no security evidence preserves ignored organizational state and leaves security pending', async () => {
    await seed({ [ID]: legacy('ignored') });
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(true);
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'security')).toBe(false);
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
  });

  it('keeps distinct stage records for two accounts sharing the same headerMessageId', async () => {
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', accountId: 'account-b', folderPath: '/Inbox' });
    await autoAnalysisStateRepo.setState(ID, { state: 'analyzed', accountId: 'account-b', folderPath: '/Inbox' });

    expect(await autoAnalysisStateRepo.isTerminal(ID, true, 'account-b')).toBe(true);
    expect(await autoAnalysisStateRepo.isTerminal(ID, true, 'account-a')).toBe(false);
    expect(await autoAnalysisStateRepo.getStage(ID, 'security', 'account-a')).toBeUndefined();

    // Unqualified lookup refuses ambiguity when both accounts have records.
    await autoAnalysisStateRepo.setState(ID, { state: 'failed', accountId: 'account-a', folderPath: '/Inbox' });
    expect(await autoAnalysisStateRepo.get(ID)).toBeUndefined();
    expect(await autoAnalysisStateRepo.resetFailedStages(ID)).toBe(false);
  });

  it.each([
    ['string "false" success', { id: 'bad-1', timestamp: '2026-01-02T00:00:00.000Z', headerMessageId: ID, accountId: WHERE.accountId, model: 's', emailSubject: 's', emailFrom: 'a@b.c', success: 'false', classification: 'probably_safe' }],
    ['missing classification', { id: 'bad-2', timestamp: '2026-01-02T00:00:00.000Z', headerMessageId: ID, accountId: WHERE.accountId, model: 's', emailSubject: 's', emailFrom: 'a@b.c', success: true }],
    ['invalid timestamp', { id: 'bad-3', timestamp: 'not-a-date', headerMessageId: ID, accountId: WHERE.accountId, model: 's', emailSubject: 's', emailFrom: 'a@b.c', success: true, classification: 'probably_safe' }],
  ])('rejects malformed completion evidence (%s) during legacy reconciliation', async (_label, badEntry) => {
    await seed({ [ID]: legacy('analyzed') });
    await stub.storage.local.set({ [SECURITY_HISTORY_KEY]: [badEntry] });

    expect(await autoAnalysisStateRepo.isTerminal(ID, true, WHERE.accountId)).toBe(false);
    expect((await autoAnalysisStateRepo.getStage(ID, 'security', WHERE.accountId))?.state).toBe('not_analyzed');
  });

  it('refuses reconciliation when legacy state has no accountId even if history has a single candidate', async () => {
    await seed({ [ID]: { state: 'analyzed', accountId: '', folderPath: '/Inbox', attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } });
    await stub.storage.local.set({
      [SECURITY_HISTORY_KEY]: [
        {
          id: 'sec-single',
          timestamp: '2026-01-02T00:00:00.000Z',
          headerMessageId: ID,
          accountId: 'account-other',
          model: 'synthetic',
          emailSubject: 's',
          emailFrom: 'a@example.test',
          success: true,
          classification: 'probably_safe',
        },
      ],
    });

    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.state).toBe('not_analyzed');
  });

  it('keeps unreadable history distinct from absence without writing a durable analyzed tombstone', async () => {
    await seed({ [ID]: legacy('analyzed') });
    await stub.storage.local.set({ [SECURITY_HISTORY_KEY]: 'corrupt-history' });

    // Discovery skips this pass so unreadable history does not cause accidental reprocessing.
    expect(await autoAnalysisStateRepo.isTerminal(ID, true, WHERE.accountId)).toBe(true);
    // No durable analyzed tombstone was persisted.
    const raw = (await stub.storage.local.get(KEY))[KEY] as Record<string, EmailAnalysisRecord>;
    expect(raw[ID].security).toBeUndefined();
    expect((await autoAnalysisStateRepo.getStage(ID, 'security', WHERE.accountId))?.state).toBe('not_analyzed');
  });

  it('rechecks identity inside serialized write if stored record account changes concurrently', async () => {
    await seed({ [ID]: { state: 'analyzed', accountId: 'account-a', folderPath: '/Inbox', attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } });
    await stub.storage.local.set({
      [SECURITY_HISTORY_KEY]: [
        {
          id: 'sec-a',
          timestamp: '2026-01-02T00:00:00.000Z',
          headerMessageId: ID,
          accountId: 'account-a',
          model: 'synthetic',
          emailSubject: 's',
          emailFrom: 'a@example.test',
          success: true,
          classification: 'probably_safe',
        },
      ],
    });

    const originalGet = stub.storage.local.get.bind(stub.storage.local);
    let flipped = false;
    stub.storage.local.get = async (keys) => {
      const res = await originalGet(keys);
      if (!flipped && keys === KEY) {
        flipped = true;
        // Simulate concurrent writer changing accountId before reconcile writes.
        const map = res[KEY] as Record<string, Record<string, unknown>>;
        if (map?.[ID]) map[ID].accountId = 'account-b';
      }
      return res;
    };

    const terminal = await autoAnalysisStateRepo.isTerminal(ID, true, 'account-a');
    stub.storage.local.get = originalGet;
    expect(terminal).toBe(false);
    const raw = (await stub.storage.local.get(KEY))[KEY] as Record<string, EmailAnalysisRecord>;
    expect(raw[stateKeyFor('account-a', ID)]).toBeUndefined();
  });

  it('beginStage resumes abandoned in_progress after restart and refuses terminal states', async () => {
    await autoAnalysisStateRepo.setStageState(ID, 'organizational', { state: 'in_progress', ...WHERE });
    expect(await autoAnalysisStateRepo.beginStage(ID, 'organizational', WHERE)).toBe(true);

    await autoAnalysisStateRepo.setStageState(ID, 'organizational', { state: 'analyzed', ...WHERE });
    expect(await autoAnalysisStateRepo.beginStage(ID, 'organizational', WHERE)).toBe(false);
    expect((await autoAnalysisStateRepo.getStage(ID, 'organizational', WHERE.accountId))?.state).toBe('analyzed');
  });

  it('recordStageFailure atomically increments/fails and never overwrites a terminal manual completion', async () => {
    expect(await autoAnalysisStateRepo.recordStageFailure(ID, 'organizational', { ...WHERE, maxAttempts: 2 })).toBe('retry');
    expect((await autoAnalysisStateRepo.getStage(ID, 'organizational', WHERE.accountId))?.attempts).toBe(1);

    await autoAnalysisStateRepo.setStageState(ID, 'organizational', { state: 'analyzed', ...WHERE });
    expect(await autoAnalysisStateRepo.recordStageFailure(ID, 'organizational', { ...WHERE, maxAttempts: 2 })).toBe('terminal');
    expect((await autoAnalysisStateRepo.getStage(ID, 'organizational', WHERE.accountId))?.state).toBe('analyzed');

    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'not_analyzed', ...WHERE });
    expect(await autoAnalysisStateRepo.recordStageFailure(ID, 'security', { ...WHERE, maxAttempts: 1 })).toBe('failed');
    expect((await autoAnalysisStateRepo.getStage(ID, 'security', WHERE.accountId))?.state).toBe('failed');
  });

  it('a legacy failed record preserves its terminal organizational state and attempts', async () => {
    await seed({ [ID]: legacy('failed', 3) });
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(true);
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'security')).toBe(false);
    expect((await autoAnalysisStateRepo.getStage(ID, 'organizational'))?.attempts).toBe(3);
    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.attempts).toBe(0);
  });

  it('an organizational record written while AI was off stays ignored after AI is enabled', async () => {
    await seed({ [ID]: { ...legacy('ignored'), security: { state: 'analyzed', attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' } } });
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(true);
    expect(await autoAnalysisStateRepo.isTerminal(ID, false)).toBe(true);
    expect(await autoAnalysisStateRepo.isTerminal(ID, true)).toBe(true);
  });

  it('recovers a legacy in_progress organizational stage without resetting attempts', async () => {
    await seed({ [ID]: legacy('in_progress', 2) });
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(false);
    expect((await autoAnalysisStateRepo.getStage(ID, 'organizational'))?.attempts).toBe(2);
    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.attempts).toBe(0);
  });
});

describe('malformed stored data', () => {
  it('treats an unknown organizational state as not_analyzed', async () => {
    await seed({ [ID]: legacy('exploded') });
    expect(await autoAnalysisStateRepo.isStageTerminal(ID, 'organizational')).toBe(false);
  });

  it('treats an unknown security state as not_analyzed and bad attempts as zero', async () => {
    await seed({
      [ID]: { ...legacy('analyzed'), security: { state: 'bogus', attempts: -4, updatedAt: 7 } },
    });
    const stage = await autoAnalysisStateRepo.getStage(ID, 'security');
    expect(stage?.state).toBe('not_analyzed');
    expect(stage?.attempts).toBe(0);
  });

  it.each([null, 'text', 42, ['x']])('ignores a non-object record (%j)', async (junk) => {
    await seed({ [ID]: junk });
    expect(await autoAnalysisStateRepo.getStage(ID, 'security')).toBeUndefined();
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(false);
  });

  it('recovers when the whole map is not an object', async () => {
    await stub.storage.local.set({ [KEY]: 'corrupt' });
    expect(await autoAnalysisStateRepo.getAll()).toEqual({});
    await autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE });
    expect((await autoAnalysisStateRepo.getStage(ID, 'security'))?.state).toBe('analyzed');
  });
});

describe('concurrent writers', () => {
  it('loses no update when many writes race on different messages', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `<synthetic-race-${i}@example.com>`);
    await Promise.all(
      ids.flatMap((id) => [
        autoAnalysisStateRepo.setStageState(id, 'security', { state: 'analyzed', ...WHERE }),
        autoAnalysisStateRepo.setState(id, { state: 'analyzed', ...WHERE }),
      ])
    );
    for (const id of ids) {
      expect(await autoAnalysisStateRepo.isTerminal(id)).toBe(true);
    }
  });

  it('a manual and an automatic write on the same message keep both stages', async () => {
    await Promise.all([
      autoAnalysisStateRepo.setState(ID, { state: 'analyzed', ...WHERE }),
      autoAnalysisStateRepo.setStageState(ID, 'security', { state: 'analyzed', ...WHERE }),
    ]);
    expect(await autoAnalysisStateRepo.isTerminal(ID)).toBe(true);
  });
});

describe('openStateOf', () => {
  const base = { ...WHERE, attempts: 0, updatedAt: '2026-01-01T00:00:00.000Z' };

  it('reports in_progress when either stage is running', () => {
    expect(openStateOf({ ...base, state: 'analyzed', security: { state: 'in_progress', attempts: 0, updatedAt: base.updatedAt } })).toBe('in_progress');
    expect(openStateOf({ ...base, state: 'in_progress' })).toBe('in_progress');
  });

  it('reports the pending stage when the other is terminal', () => {
    expect(openStateOf({ ...base, state: 'analyzed', security: { state: 'not_analyzed', attempts: 1, updatedAt: base.updatedAt } })).toBe('not_analyzed');
  });

  it('reports a terminal state when both stages are terminal', () => {
    expect(openStateOf({ ...base, state: 'analyzed', security: { state: 'analyzed', attempts: 0, updatedAt: base.updatedAt } })).toBe('analyzed');
  });
});
