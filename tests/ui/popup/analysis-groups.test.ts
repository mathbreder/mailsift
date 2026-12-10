import { describe, expect, it } from 'vitest';
import { groupAnalyses, type AnalysisStateView } from '../../../src/ui/popup/analysis-groups.js';
import type { QueuedEmail } from '../../../src/infrastructure/scheduling/auto-analysis-queue.js';

const ACCOUNT = 'account-1';

function queued(id: string, folderPath = 'INBOX'): QueuedEmail {
  return { headerMessageId: id, accountId: ACCOUNT, folderPath };
}

function record(
  id: string,
  state: string,
  updatedAt = '2026-12-05T10:00:00.000Z',
  folderPath = 'INBOX'
): AnalysisStateView {
  return { headerMessageId: id, accountId: ACCOUNT, folderPath, state, updatedAt };
}

describe('groupAnalyses', () => {
  it('returns three empty groups for empty input', () => {
    const groups = groupAnalyses({ queue: [], records: [], past: [] });
    expect(groups).toEqual({ inProgress: [], pending: [], past: [] });
  });

  it('lists in_progress records as in progress, newest change first', () => {
    const groups = groupAnalyses({
      queue: [],
      records: [
        record('<a@x>', 'in_progress', '2026-12-05T10:00:00.000Z'),
        record('<b@x>', 'in_progress', '2026-12-05T10:05:00.000Z'),
      ],
      past: [],
    });
    expect(groups.inProgress.map((item) => item.headerMessageId)).toEqual(['<b@x>', '<a@x>']);
    expect(groups.inProgress.every((item) => item.status === 'in_progress')).toBe(true);
    expect(groups.inProgress[0].updatedAt).toBe('2026-12-05T10:05:00.000Z');
    expect(groups.pending).toEqual([]);
  });

  it('lists queue entries without a record as pending, in queue order', () => {
    const groups = groupAnalyses({
      queue: [queued('<first@x>', 'INBOX'), queued('<second@x>', 'Archive')],
      records: [],
      past: [],
    });
    expect(groups.pending).toEqual([
      { headerMessageId: '<first@x>', accountId: ACCOUNT, folderPath: 'INBOX', status: 'pending', updatedAt: null },
      { headerMessageId: '<second@x>', accountId: ACCOUNT, folderPath: 'Archive', status: 'pending', updatedAt: null },
    ]);
    expect(groups.inProgress).toEqual([]);
  });

  it('keeps a queued email that is in progress only in the in progress group', () => {
    const groups = groupAnalyses({
      queue: [queued('<busy@x>')],
      records: [record('<busy@x>', 'in_progress')],
      past: [],
    });
    expect(groups.inProgress.map((item) => item.headerMessageId)).toEqual(['<busy@x>']);
    expect(groups.pending).toEqual([]);
  });

  it('drops queue entries whose record is terminal', () => {
    const groups = groupAnalyses({
      queue: [queued('<done@x>'), queued('<failed@x>'), queued('<ignored@x>'), queued('<open@x>')],
      records: [
        record('<done@x>', 'analyzed'),
        record('<failed@x>', 'failed'),
        record('<ignored@x>', 'ignored'),
      ],
      past: [],
    });
    expect(groups.pending.map((item) => item.headerMessageId)).toEqual(['<open@x>']);
  });

  it('keeps a retried email (not_analyzed record) pending with its last change time', () => {
    const groups = groupAnalyses({
      queue: [queued('<retry@x>')],
      records: [record('<retry@x>', 'not_analyzed', '2026-12-05T09:00:00.000Z')],
      past: [],
    });
    expect(groups.pending).toEqual([
      {
        headerMessageId: '<retry@x>',
        accountId: ACCOUNT,
        folderPath: 'INBOX',
        status: 'pending',
        updatedAt: '2026-12-05T09:00:00.000Z',
      },
    ]);
  });

  it('lists a duplicated queue entry once', () => {
    const groups = groupAnalyses({
      queue: [queued('<dup@x>'), queued('<dup@x>')],
      records: [],
      past: [],
    });
    expect(groups.pending.map((item) => item.headerMessageId)).toEqual(['<dup@x>']);
  });

  it('treats a queue entry with an unknown state as pending', () => {
    const groups = groupAnalyses({
      queue: [queued('<weird@x>')],
      records: [record('<weird@x>', 'some_future_state')],
      past: [],
    });
    expect(groups.pending.map((item) => item.headerMessageId)).toEqual(['<weird@x>']);
    expect(groups.inProgress).toEqual([]);
  });

  it('does not group records with an unknown state that are not in the queue', () => {
    const groups = groupAnalyses({
      queue: [],
      records: [record('<unknown@x>', 'some_future_state'), record('<unknown2@x>', '')],
      past: [],
    });
    expect(groups).toEqual({ inProgress: [], pending: [], past: [] });
  });

  it('does not group not_analyzed records that are not in the queue', () => {
    const groups = groupAnalyses({
      queue: [],
      records: [record('<orphan@x>', 'not_analyzed')],
      past: [],
    });
    expect(groups.pending).toEqual([]);
  });

  it('passes the past history through in its own order without sharing the array', () => {
    const past = [{ key: 'm:2' }, { key: 'm:1' }];
    const groups = groupAnalyses({ queue: [], records: [], past });
    expect(groups.past).toEqual([{ key: 'm:2' }, { key: 'm:1' }]);
    expect(groups.past).not.toBe(past);
  });

  it('keeps the three groups independent of each other', () => {
    const groups = groupAnalyses({
      queue: [queued('<pending@x>'), queued('<running@x>')],
      records: [record('<running@x>', 'in_progress'), record('<done@x>', 'analyzed')],
      past: [{ key: 'm:9' }],
    });
    expect(groups.inProgress.map((item) => item.headerMessageId)).toEqual(['<running@x>']);
    expect(groups.pending.map((item) => item.headerMessageId)).toEqual(['<pending@x>']);
    expect(groups.past).toEqual([{ key: 'm:9' }]);
  });

  it('tolerates missing optional arrays from a partial payload', () => {
    const groups = groupAnalyses({
      queue: undefined as unknown as QueuedEmail[],
      records: undefined as unknown as AnalysisStateView[],
      past: undefined as unknown as never[],
    });
    expect(groups).toEqual({ inProgress: [], pending: [], past: [] });
  });

  it('keeps distinct accounts sharing headerMessageId separate across inProgress, pending, and terminal records', () => {
    const groups = groupAnalyses({
      queue: [
        { headerMessageId: '<shared@x>', accountId: 'account-a', folderPath: '/Inbox' },
        { headerMessageId: '<shared@x>', accountId: 'account-b', folderPath: '/Archive' },
      ],
      records: [
        { headerMessageId: '<shared@x>', accountId: 'account-a', folderPath: '/Inbox', state: 'in_progress', updatedAt: '2026-12-07T10:00:00Z' },
      ],
      past: [],
    });
    expect(groups.inProgress).toEqual([
      { headerMessageId: '<shared@x>', accountId: 'account-a', folderPath: '/Inbox', status: 'in_progress', updatedAt: '2026-12-07T10:00:00Z' },
    ]);
    expect(groups.pending).toEqual([
      { headerMessageId: '<shared@x>', accountId: 'account-b', folderPath: '/Archive', status: 'pending', updatedAt: null },
    ]);

    const terminalDoesNotHideOtherAccount = groupAnalyses({
      queue: [{ headerMessageId: '<shared@x>', accountId: 'account-b', folderPath: '/Archive' }],
      records: [
        { headerMessageId: '<shared@x>', accountId: 'account-a', folderPath: '/Inbox', state: 'analyzed', updatedAt: '2026-12-07T10:00:00Z' },
      ],
      past: [],
    });
    expect(terminalDoesNotHideOtherAccount.pending).toHaveLength(1);
    expect(terminalDoesNotHideOtherAccount.pending[0].accountId).toBe('account-b');
  });
});
