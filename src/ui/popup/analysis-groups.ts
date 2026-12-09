/**
 * Pure grouping of analyses for the history tab: in progress, pending and past.
 *
 * Takes the auto-analysis queue, the open (non-terminal) analysis state records
 * and the already grouped past history, and returns the three groups shown in
 * the popup. No DOM access and no Thunderbird API, so it runs under Node in the
 * test suite.
 *
 * Only identifiers, folder path, state and timestamps are carried here. Email
 * bodies, prompts and raw AI responses never reach this module.
 */

import type { QueuedEmail } from '../../infrastructure/scheduling/auto-analysis-queue.js';
import { TERMINAL_ANALYSIS_STATES } from '../../infrastructure/scheduling/auto-analysis-state.js';

/** A persisted analysis state record as the popup receives it from the background. */
export interface AnalysisStateView extends QueuedEmail {
  /** Raw state string. Unknown values are kept as-is and not grouped. */
  state: string;
  /** ISO timestamp of the last state change. */
  updatedAt: string;
}

export type AnalysisStatus = 'in_progress' | 'pending';

/** One line of the in-progress or pending group. */
export interface AnalysisListItem {
  headerMessageId: string;
  accountId: string;
  folderPath: string;
  status: AnalysisStatus;
  /** ISO timestamp of the last state change, or null when the queue has none. */
  updatedAt: string | null;
}

/** The three groups shown in the history tab. `past` keeps the caller's type. */
export interface AnalysisGroups<T> {
  inProgress: AnalysisListItem[];
  pending: AnalysisListItem[];
  past: T[];
}

export interface AnalysisGroupsInput<T> {
  queue: readonly QueuedEmail[];
  records: readonly AnalysisStateView[];
  past: readonly T[];
}

/**
 * Splits analyses into the three history groups.
 *
 * - `inProgress`: records whose state is `in_progress`, newest change first.
 * - `pending`: queue entries that are not in progress and not terminal, in
 *   queue order (the processing order). A queue entry whose record has an
 *   unknown state is still pending, because the scheduler only skips terminal
 *   states. A queue entry that also appears as in progress is listed once, in
 *   `inProgress`. Duplicate queue entries are listed once.
 * - `past`: the caller's grouped history, passed through in its own order.
 *
 * Records with unknown states that are not in the queue are not listed in any
 * group. Empty input yields three empty groups.
 */
function groupItemKey(accountId: string, headerMessageId: string): string {
  return JSON.stringify([accountId, headerMessageId]);
}

export function groupAnalyses<T>(input: AnalysisGroupsInput<T>): AnalysisGroups<T> {
  const queue = input.queue ?? [];
  const records = input.records ?? [];
  const past = input.past ?? [];

  const inProgressRecords = records
    .filter((record) => record.state === 'in_progress')
    .sort((a, b) => compareNewestFirst(a.updatedAt, b.updatedAt));

  const inProgressIds = new Set(
    inProgressRecords.map((record) => groupItemKey(record.accountId, record.headerMessageId))
  );
  const recordById = new Map(
    records.map((record) => [groupItemKey(record.accountId, record.headerMessageId), record] as const)
  );

  const inProgress: AnalysisListItem[] = inProgressRecords.map((record) => ({
    headerMessageId: record.headerMessageId,
    accountId: record.accountId,
    folderPath: record.folderPath,
    status: 'in_progress',
    updatedAt: record.updatedAt,
  }));

  const pending: AnalysisListItem[] = [];
  const listedIds = new Set<string>();
  for (const item of queue) {
    const key = groupItemKey(item.accountId, item.headerMessageId);
    if (listedIds.has(key) || inProgressIds.has(key)) continue;
    const record = recordById.get(key);
    if (record && isTerminal(record.state)) continue;
    listedIds.add(key);
    pending.push({
      headerMessageId: item.headerMessageId,
      accountId: item.accountId,
      folderPath: item.folderPath,
      status: 'pending',
      updatedAt: record?.updatedAt ?? null,
    });
  }

  return { inProgress, pending, past: [...past] };
}

function isTerminal(state: string): boolean {
  return (TERMINAL_ANALYSIS_STATES as readonly string[]).includes(state);
}

function compareNewestFirst(a: string, b: string): number {
  if (a === b) return 0;
  return a > b ? -1 : 1;
}
