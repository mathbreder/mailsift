/**
 * Per-email analysis state, keyed by `headerMessageId` (the RFC 822
 * Message-ID header) rather than Thunderbird's numeric message id, which
 * is only stable within a session/folder and can change on reindexing.
 *
 * Storage key: `auto_analysis_state` -> Record<headerMessageId, EmailAnalysisRecord>
 *
 * Two stages are tracked independently so that the security analysis never
 * waits for, or depends on, the organizational classification (and so it
 * keeps running when the local runtime is down):
 *
 * - organizational: the top-level `state`, `attempts` and `updatedAt`
 *   (unchanged from earlier versions, so old records stay readable);
 * - security: the optional `security` sub-record.
 *
 * Migration: a record without `security` is derived on read by
 * `securityStageOf` (analyzed and ignored carry over, anything else is
 * pending), and the derived value is written out on the next write so it
 * cannot drift. Reads never mutate storage.
 *
 * Messages never seen by discovery have no entry here — that absence
 * itself means "not analyzed yet, zero attempts", so the map is never
 * pre-populated with the whole mailbox backlog.
 *
 * Only identifiers, states, counters and timestamps are stored. Never
 * email content, prompts or AI responses.
 */

import { logger } from '../../shared/logger.js';
import {
  isVerifiedCompletionEvidence,
  securityVerdictHistoryRepo,
} from '../ollama/security-verdict-history.js';

const log = logger.scoped('auto-analysis');

export type AnalysisState =
  | 'not_analyzed'
  | 'in_progress'
  | 'analyzed'
  | 'failed'
  | 'ignored'
  | 'skipped';

export type AnalysisStage = 'organizational' | 'security';

export interface StageLookupResult {
  readonly stage: StageRecord;
  readonly evidenceUnavailable: boolean;
}

/** State of one independent stage. */
export interface StageRecord {
  state: AnalysisState;
  /** Attempts made so far (content errors only — see the retry policy in the scheduler). */
  attempts: number;
  /** ISO timestamp of the last state change of this stage. */
  updatedAt: string;
}

export interface EmailAnalysisRecord {
  /** Organizational stage state. */
  state: AnalysisState;
  accountId: string;
  folderPath: string;
  /** RFC 822 Message-ID header, stored when keyed by `(accountId, headerMessageId)`. */
  headerMessageId?: string;
  /** Organizational stage attempts. */
  attempts: number;
  /** ISO timestamp of the last organizational state change. */
  updatedAt: string;
  /** Security stage. Absent on records written before stages were tracked. */
  security?: StageRecord;
  /** Subject and sender, kept for the queue view so a failed email can be named (#29). */
  subject?: string;
  sender?: string;
}

/** States after which discovery and the queue never touch the email again. */
export const TERMINAL_ANALYSIS_STATES: readonly AnalysisState[] = ['analyzed', 'failed', 'ignored', 'skipped'];

const ANALYSIS_STATES: readonly AnalysisState[] = [
  'not_analyzed',
  'in_progress',
  'analyzed',
  'failed',
  'ignored',
  'skipped',
];

const STORAGE_KEY = 'auto_analysis_state';

function isAnalysisState(value: unknown): value is AnalysisState {
  return typeof value === 'string' && (ANALYSIS_STATES as readonly string[]).includes(value);
}

function isTerminalState(state: AnalysisState): boolean {
  return TERMINAL_ANALYSIS_STATES.includes(state);
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function safeAttempts(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

function safeTimestamp(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeStage(value: unknown): StageRecord | undefined {
  const raw = asObject(value);
  if (!raw) return undefined;
  return {
    state: isAnalysisState(raw.state) ? raw.state : 'not_analyzed',
    attempts: safeAttempts(raw.attempts),
    updatedAt: safeTimestamp(raw.updatedAt),
  };
}

function normalizeAccountId(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function stateKeyFor(accountId: string, headerMessageId: string): string {
  const normalizedAccount = normalizeAccountId(accountId);
  return normalizedAccount ? JSON.stringify([normalizedAccount, headerMessageId]) : headerMessageId;
}

export function headerMessageIdOfKey(key: string, record?: Pick<EmailAnalysisRecord, 'headerMessageId'>): string {
  if (typeof record?.headerMessageId === 'string' && record.headerMessageId.length > 0) {
    return record.headerMessageId;
  }
  if (key.startsWith('[')) {
    try {
      const parsed = JSON.parse(key) as unknown;
      if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[1] === 'string') {
        return parsed[1];
      }
    } catch {
      // fall through to raw key
    }
  }
  return key;
}

function findRecordEntry(
  all: Record<string, EmailAnalysisRecord>,
  headerMessageId: string,
  accountId?: string
): { key: string; record: EmailAnalysisRecord } | undefined {
  if (accountId !== undefined) {
    const normalized = normalizeAccountId(accountId);
    if (!normalized) return undefined;
    const compositeKey = stateKeyFor(normalized, headerMessageId);
    const compositeRecord = all[compositeKey];
    if (compositeRecord) return { key: compositeKey, record: compositeRecord };
    const legacyRecord = all[headerMessageId];
    if (legacyRecord && normalizeAccountId(legacyRecord.accountId) === normalized) {
      return { key: headerMessageId, record: legacyRecord };
    }
    return undefined;
  }

  const matches: Array<{ key: string; record: EmailAnalysisRecord }> = [];
  for (const [key, record] of Object.entries(all)) {
    if (headerMessageIdOfKey(key, record) === headerMessageId) {
      matches.push({ key, record });
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

function normalizeRecord(value: unknown, key?: string): EmailAnalysisRecord | undefined {
  const raw = asObject(value);
  if (!raw) return undefined;
  const record: EmailAnalysisRecord = {
    state: isAnalysisState(raw.state) ? raw.state : 'not_analyzed',
    accountId: typeof raw.accountId === 'string' ? raw.accountId : '',
    folderPath: typeof raw.folderPath === 'string' ? raw.folderPath : '',
    attempts: safeAttempts(raw.attempts),
    updatedAt: safeTimestamp(raw.updatedAt),
  };
  if (typeof raw.headerMessageId === 'string' && raw.headerMessageId.length > 0) {
    record.headerMessageId = raw.headerMessageId;
  } else if (key && key.startsWith('[')) {
    const parsedHeader = headerMessageIdOfKey(key);
    if (parsedHeader !== key) record.headerMessageId = parsedHeader;
  }
  const security = normalizeStage(raw.security);
  if (security) record.security = security;
  if (typeof raw.subject === 'string') record.subject = raw.subject;
  if (typeof raw.sender === 'string') record.sender = raw.sender;
  return record;
}

/**
 * Security stage of a record. A record that already carries `security` wins.
 * Legacy records without `security` have no durable security evidence in the
 * state record itself and default to `not_analyzed` (reconciled only from
 * verified identity-matched security history).
 */
export function securityStageOf(record: EmailAnalysisRecord): StageRecord {
  if (record.security) return record.security;
  return {
    state: 'not_analyzed',
    // Legacy attempts belonged only to the organizational stage.
    attempts: 0,
    updatedAt: record.updatedAt,
  };
}

/**
 * Organizational stage with legacy state preserved. In particular, `ignored`
 * records were intentionally skipped while AI was disabled and must not become
 * retroactive work when AI is enabled. `in_progress` is recoverable, retaining
 * its attempt budget; `failed` remains terminal until the user retries it.
 */
function organizationalStageOf(record: EmailAnalysisRecord): StageRecord {
  return { state: record.state, attempts: record.attempts, updatedAt: record.updatedAt };
}

function stageOf(record: EmailAnalysisRecord, stage: AnalysisStage): StageRecord {
  return stage === 'security' ? securityStageOf(record) : organizationalStageOf(record);
}

/**
 * State shown for a record that still has work to do: `in_progress` when
 * any stage is running, otherwise the state of the pending stage. When both
 * stages are terminal it is the organizational state.
 */
export function openStateOf(record: EmailAnalysisRecord): AnalysisState {
  const security = securityStageOf(record);
  if (record.state === 'in_progress' || security.state === 'in_progress') return 'in_progress';
  if (!isTerminalState(record.state)) return record.state;
  if (!isTerminalState(security.state)) return security.state;
  return record.state;
}

async function readAll(): Promise<Record<string, EmailAnalysisRecord>> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = asObject(result[STORAGE_KEY]);
  if (!data) return {};
  const records: Record<string, EmailAnalysisRecord> = {};
  for (const [id, value] of Object.entries(data)) {
    const record = normalizeRecord(value, id);
    if (record) records[id] = record;
  }
  return records;
}

async function writeAll(records: Record<string, EmailAnalysisRecord>): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: records });
}

async function reconcileLegacySecurity(
  headerMessageId: string,
  record: EmailAnalysisRecord
): Promise<{ record: EmailAnalysisRecord; evidenceUnavailable: boolean }> {
  if (record.security) return { record, evidenceUnavailable: false };
  const accountId = normalizeAccountId(record.accountId);
  if (!accountId) return { record, evidenceUnavailable: false };

  const evidence = await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
    headerMessageId,
    accountId,
  });
  if (!evidence.success) {
    return { record, evidenceUnavailable: true };
  }
  if (!evidence.value || !isVerifiedCompletionEvidence(evidence.value)) {
    return { record, evidenceUnavailable: false };
  }
  const reconciledStage: StageRecord = {
    state: 'analyzed',
    attempts: 0,
    updatedAt: evidence.value.timestamp || record.updatedAt,
  };
  let resultRecord: EmailAnalysisRecord = { ...record, security: reconciledStage };
  await mutate(async () => {
    const all = await readAll();
    const found = findRecordEntry(all, headerMessageId, accountId);
    if (!found || found.record.security || normalizeAccountId(found.record.accountId) !== accountId) {
      if (found) resultRecord = found.record;
      return;
    }
    const targetKey = stateKeyFor(accountId, headerMessageId);
    const updated: EmailAnalysisRecord = {
      ...found.record,
      headerMessageId,
      security: reconciledStage,
    };
    if (found.key !== targetKey) {
      delete all[found.key];
    }
    all[targetKey] = updated;
    await writeAll(all);
    resultRecord = updated;
  });
  return { record: resultRecord, evidenceUnavailable: false };
}

let writeTail: Promise<unknown> = Promise.resolve();

/**
 * Serializes read-modify-write cycles so that concurrent manual and
 * automatic writers never overwrite each other's update of the shared map.
 */
function mutate<T>(work: () => Promise<T>): Promise<T> {
  const next = writeTail.then(work, work);
  writeTail = next.catch(() => undefined);
  return next;
}

interface StageUpdate {
  state: AnalysisState;
  attempts: number;
}

function titleOf(record: EmailAnalysisRecord | undefined): { subject?: string; sender?: string } {
  const title: { subject?: string; sender?: string } = {};
  if (record?.subject !== undefined) title.subject = record.subject;
  if (record?.sender !== undefined) title.sender = record.sender;
  return title;
}

async function updateStage(
  headerMessageId: string,
  stage: AnalysisStage,
  accountId: string,
  folderPath: string,
  compute: (current: StageRecord) => StageUpdate
): Promise<StageUpdate> {
  const all = await readAll();
  const found = findRecordEntry(all, headerMessageId, accountId);
  const existing = found?.record;
  const current = existing
    ? stageOf(existing, stage)
    : { state: 'not_analyzed' as AnalysisState, attempts: 0, updatedAt: '' };
  const update = compute(current);
  const now = new Date().toISOString();
  const preservedSecurity: StageRecord | undefined =
    stage === 'security'
      ? { ...update, updatedAt: now }
      : existing
        ? existing.security
        : { state: 'not_analyzed', attempts: 0, updatedAt: now };

  const title = titleOf(existing);
  const updated: EmailAnalysisRecord = stage === 'security'
    ? {
        state: existing?.state ?? 'not_analyzed',
        accountId,
        folderPath,
        headerMessageId,
        attempts: existing?.attempts ?? 0,
        updatedAt: existing?.updatedAt ?? now,
        ...(preservedSecurity ? { security: preservedSecurity } : {}),
        ...title,
      }
    : {
        state: update.state,
        accountId,
        folderPath,
        headerMessageId,
        attempts: update.attempts,
        updatedAt: now,
        ...(preservedSecurity ? { security: preservedSecurity } : {}),
        ...title,
      };
  // Queue labels are useful only while work is open or retryable. Remove
  // mailbox-derived subject/sender once both stages finish without failure.
  const securityStateForCleanup = preservedSecurity?.state ?? 'not_analyzed';
  if (
    isTerminalState(updated.state) &&
    isTerminalState(securityStateForCleanup) &&
    updated.state !== 'failed' &&
    securityStateForCleanup !== 'failed'
  ) {
    delete updated.subject;
    delete updated.sender;
  }
  const targetKey = stateKeyFor(accountId, headerMessageId);
  if (found && found.key !== targetKey) {
    delete all[found.key];
  }
  all[targetKey] = updated;
  await writeAll(all);
  return update;
}

export const autoAnalysisStateRepo = {
  async getAll(): Promise<Record<string, EmailAnalysisRecord>> {
    try {
      return await readAll();
    } catch (error) {
      log.error('Failed to read analysis state map:', error);
      return {};
    }
  },

  /** Returns the record for a message (account-qualified when `accountId` is given), or undefined if never seen or ambiguous. */
  async get(headerMessageId: string, accountId?: string): Promise<EmailAnalysisRecord | undefined> {
    try {
      const all = await readAll();
      return findRecordEntry(all, headerMessageId, accountId)?.record;
    } catch (error) {
      log.error(`Failed to read analysis state for ${headerMessageId}:`, error);
      return undefined;
    }
  },

  /** Returns one stage plus whether legacy evidence lookup was unavailable. */
  async getStageStatus(
    headerMessageId: string,
    stage: AnalysisStage,
    accountId?: string
  ): Promise<StageLookupResult | undefined> {
    const record = await this.get(headerMessageId, accountId);
    if (!record) return undefined;
    if (stage === 'security' && !record.security) {
      const reconciled = await reconcileLegacySecurity(headerMessageId, record);
      return {
        stage: securityStageOf(reconciled.record),
        evidenceUnavailable: reconciled.evidenceUnavailable,
      };
    }
    return {
      stage: stageOf(record, stage),
      evidenceUnavailable: false,
    };
  },

  /** Returns one stage of a message (reconciling verified legacy evidence for security), or undefined if never seen. */
  async getStage(
    headerMessageId: string,
    stage: AnalysisStage,
    accountId?: string
  ): Promise<StageRecord | undefined> {
    return (await this.getStageStatus(headerMessageId, stage, accountId))?.stage;
  },

  /** True when the given stage has a terminal state. */
  async isStageTerminal(
    headerMessageId: string,
    stage: AnalysisStage,
    accountId?: string
  ): Promise<boolean> {
    const current = await this.getStage(headerMessageId, stage, accountId);
    return current !== undefined && isTerminalState(current.state);
  },

  /**
   * True when discovery must skip the message. With local AI unavailable the
   * organizational stage is not pending work, so only the security stage counts.
   * When history evidence is unreadable (`evidenceUnavailable`), discovery skips
   * the message for this pass without writing a durable `analyzed` tombstone.
   */
  async isTerminal(headerMessageId: string, aiAvailable = true, accountId?: string): Promise<boolean> {
    const raw = await this.get(headerMessageId, accountId);
    if (!raw) return false;
    let record = raw;
    if (!raw.security) {
      const reconciled = await reconcileLegacySecurity(headerMessageId, raw);
      if (reconciled.evidenceUnavailable) return true;
      record = reconciled.record;
    }
    const organizationalDone = !aiAvailable || isTerminalState(organizationalStageOf(record).state);
    return organizationalDone && isTerminalState(securityStageOf(record).state);
  },

  /** Marks every non-terminal stage skipped in one state-map write. */
  async skipPendingStages(
    headerMessageId: string,
    fields: { accountId: string; folderPath: string }
  ): Promise<void> {
    await mutate(async () => {
      const all = await readAll();
      const found = findRecordEntry(all, headerMessageId, fields.accountId);
      const existing = found?.record;
      const now = new Date().toISOString();
      const currentOrg = existing ? organizationalStageOf(existing) : {
        state: 'not_analyzed' as AnalysisState,
        attempts: 0,
        updatedAt: now,
      };
      const currentSecurity = existing ? securityStageOf(existing) : {
        state: 'not_analyzed' as AnalysisState,
        attempts: 0,
        updatedAt: now,
      };
      const organizational = isTerminalState(currentOrg.state)
        ? currentOrg
        : { ...currentOrg, state: 'skipped' as AnalysisState, updatedAt: now };
      const security = isTerminalState(currentSecurity.state)
        ? currentSecurity
        : { ...currentSecurity, state: 'skipped' as AnalysisState, updatedAt: now };
      const updated: EmailAnalysisRecord = {
        state: organizational.state,
        accountId: fields.accountId,
        folderPath: fields.folderPath,
        headerMessageId,
        attempts: organizational.attempts,
        updatedAt: organizational.updatedAt,
        security,
        ...titleOf(existing),
      };
      if (
        isTerminalState(updated.state) && isTerminalState(security.state) &&
        updated.state !== 'failed' && security.state !== 'failed'
      ) {
        delete updated.subject;
        delete updated.sender;
      }
      const targetKey = stateKeyFor(fields.accountId, headerMessageId);
      if (found && found.key !== targetKey) {
        delete all[found.key];
      }
      all[targetKey] = updated;
      await writeAll(all);
    });
  },

  /** Resets all failed stages together. Returns false when none is retryable or target is ambiguous. */
  async resetFailedStages(headerMessageId: string, accountId?: string): Promise<boolean> {
    return mutate(async () => {
      const all = await readAll();
      const found = findRecordEntry(all, headerMessageId, accountId);
      if (!found) return false;
      const existing = found.record;
      const currentOrg = organizationalStageOf(existing);
      const currentSecurity = securityStageOf(existing);
      const resetOrg = currentOrg.state === 'failed';
      const resetSecurity = currentSecurity.state === 'failed';
      if (!resetOrg && !resetSecurity) return false;
      const now = new Date().toISOString();
      const organizational = resetOrg
        ? { state: 'not_analyzed' as AnalysisState, attempts: 0, updatedAt: now }
        : currentOrg;
      const security = resetSecurity
        ? { state: 'not_analyzed' as AnalysisState, attempts: 0, updatedAt: now }
        : currentSecurity;
      const targetKey = stateKeyFor(existing.accountId, headerMessageId);
      if (found.key !== targetKey) {
        delete all[found.key];
      }
      all[targetKey] = {
        ...existing,
        headerMessageId,
        state: organizational.state,
        attempts: organizational.attempts,
        updatedAt: organizational.updatedAt,
        security,
      };
      await writeAll(all);
      return true;
    });
  },

  /** Stores the subject and sender of a message for the queue view. Keeps the stage data. */
  async rememberTitle(
    headerMessageId: string,
    fields: { accountId: string; folderPath: string; subject?: string; sender?: string }
  ): Promise<void> {
    try {
      await mutate(async () => {
        const all = await readAll();
        const found = findRecordEntry(all, headerMessageId, fields.accountId);
        const existing = found?.record;
        if (
          existing &&
          isTerminalState(existing.state) &&
          isTerminalState(securityStageOf(existing).state) &&
          existing.state !== 'failed' &&
          securityStageOf(existing).state !== 'failed'
        ) {
          return;
        }
        const base: EmailAnalysisRecord = existing ?? {
          state: 'not_analyzed',
          accountId: fields.accountId,
          folderPath: fields.folderPath,
          headerMessageId,
          attempts: 0,
          updatedAt: new Date().toISOString(),
        };
        const targetKey = stateKeyFor(fields.accountId, headerMessageId);
        if (found && found.key !== targetKey) {
          delete all[found.key];
        }
        all[targetKey] = {
          ...base,
          headerMessageId,
          ...(fields.subject !== undefined ? { subject: fields.subject } : {}),
          ...(fields.sender !== undefined ? { sender: fields.sender } : {}),
        };
        await writeAll(all);
      });
    } catch (error) {
      log.error(`Failed to remember title for ${headerMessageId}:`, error);
    }
  },

  async setStageState(
    headerMessageId: string,
    stage: AnalysisStage,
    fields: { state: AnalysisState; accountId: string; folderPath: string }
  ): Promise<void> {
    try {
      await mutate(() =>
        updateStage(headerMessageId, stage, fields.accountId, fields.folderPath, (current) => ({
          state: fields.state,
          attempts: current.attempts,
        }))
      );
    } catch (error) {
      log.error(`Failed to set ${stage} state for ${headerMessageId}:`, error);
    }
  },

  /**
   * Atomically transitions a stage to `in_progress` when it is not yet terminal.
   * Both `not_analyzed` and `in_progress` (abandoned persisted work after a
   * restart; live worker ownership is guarded by `autoAnalysisQueueRepo.claimNext`
   * and per-message stage locks) are allowed to start. Returns false when the
   * stage is already terminal (e.g. completed manually meanwhile).
   */
  async beginStage(
    headerMessageId: string,
    stage: AnalysisStage,
    fields: { accountId: string; folderPath: string }
  ): Promise<boolean> {
    return mutate(async () => {
      const all = await readAll();
      const found = findRecordEntry(all, headerMessageId, fields.accountId);
      const current = found
        ? stageOf(found.record, stage)
        : { state: 'not_analyzed' as AnalysisState, attempts: 0, updatedAt: '' };
      if (isTerminalState(current.state)) {
        return false;
      }
      await updateStage(headerMessageId, stage, fields.accountId, fields.folderPath, (stageRec) => ({
        state: 'in_progress',
        attempts: stageRec.attempts,
      }));
      return true;
    });
  },

  /**
   * Restores an `in_progress` stage back to `not_analyzed` without incrementing
   * attempts. No-op if the stage already became terminal meanwhile.
   */
  async deferStageIfInProgress(
    headerMessageId: string,
    stage: AnalysisStage,
    fields: { accountId: string; folderPath: string }
  ): Promise<void> {
    await mutate(async () => {
      const all = await readAll();
      const found = findRecordEntry(all, headerMessageId, fields.accountId);
      if (!found) return;
      const current = stageOf(found.record, stage);
      if (current.state !== 'in_progress') return;
      await updateStage(headerMessageId, stage, fields.accountId, fields.folderPath, (stageRec) => ({
        state: 'not_analyzed',
        attempts: stageRec.attempts,
      }));
    });
  },

  /** Sets one stage back to `not_analyzed` with a fresh attempt budget (manual retry). */
  async resetStage(
    headerMessageId: string,
    stage: AnalysisStage,
    fields: { accountId: string; folderPath: string }
  ): Promise<void> {
    try {
      await mutate(() =>
        updateStage(headerMessageId, stage, fields.accountId, fields.folderPath, () => ({
          state: 'not_analyzed',
          attempts: 0,
        }))
      );
    } catch (error) {
      log.error(`Failed to reset ${stage} state for ${headerMessageId}:`, error);
    }
  },

  /** Sets the organizational state, preserving the existing attempt count. */
  async setState(
    headerMessageId: string,
    fields: { state: AnalysisState; accountId: string; folderPath: string }
  ): Promise<void> {
    await this.setStageState(headerMessageId, 'organizational', fields);
  },

  /**
   * Increments one stage's attempts counter after a content-error retry,
   * setting that stage back to `not_analyzed` (still eligible for a future
   * retry). Returns the new attempt count so the caller can decide whether
   * to mark it `failed` instead.
   */
  async incrementStageAttempts(
    headerMessageId: string,
    stage: AnalysisStage,
    accountId: string,
    folderPath: string
  ): Promise<number> {
    try {
      const update = await mutate(() =>
        updateStage(headerMessageId, stage, accountId, folderPath, (current) => ({
          state: 'not_analyzed',
          attempts: current.attempts + 1,
        }))
      );
      return update.attempts;
    } catch (error) {
      log.error(`Failed to increment ${stage} attempts for ${headerMessageId}:`, error);
      return (await this.getStage(headerMessageId, stage))?.attempts ?? 0;
    }
  },

  /**
   * Atomically records a stage failure inside `mutate()`: if the stage is already
   * terminal (e.g. completed manually meanwhile), leaves it untouched and returns
   * `'terminal'`. Otherwise increments attempts and sets `failed` once
   * `maxAttempts` is reached, or `not_analyzed` for retry.
   */
  async recordStageFailure(
    headerMessageId: string,
    stage: AnalysisStage,
    fields: { accountId: string; folderPath: string; maxAttempts: number }
  ): Promise<'retry' | 'failed' | 'terminal'> {
    return mutate(async () => {
      const all = await readAll();
      const found = findRecordEntry(all, headerMessageId, fields.accountId);
      const current = found
        ? stageOf(found.record, stage)
        : { state: 'not_analyzed' as AnalysisState, attempts: 0, updatedAt: '' };
      if (isTerminalState(current.state)) {
        return 'terminal';
      }
      const nextAttempts = current.attempts + 1;
      const exhausted = nextAttempts >= fields.maxAttempts;
      await updateStage(headerMessageId, stage, fields.accountId, fields.folderPath, () => ({
        state: exhausted ? 'failed' : 'not_analyzed',
        attempts: nextAttempts,
      }));
      return exhausted ? 'failed' : 'retry';
    });
  },

  /** Organizational variant of `incrementStageAttempts`. */
  async incrementAttempts(
    headerMessageId: string,
    accountId: string,
    folderPath: string
  ): Promise<number> {
    return this.incrementStageAttempts(headerMessageId, 'organizational', accountId, folderPath);
  },
};
