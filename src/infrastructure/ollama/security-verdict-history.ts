/**
 * History store for security verdicts — separate from
 * `ollama-history.ts` (the organizational classification's history),
 * since the two have different shapes and different concerns.
 *
 * Entries hold verdict metadata only. Prompts, raw AI responses and URL
 * query/fragment tokens are never persisted: every write goes through
 * `stripLegacyContent`, and every read migrates records saved before that
 * rule existed.
 *
 * SECURITY: All data stays local to the user's machine. Nothing is
 * transmitted outside the extension.
 */

import { logger } from '../../shared/logger.js';
import { fail, ok, type Result } from '../../shared/result.js';
import { migrateLegacyEntries, stripLegacyContent } from '../../shared/redaction.js';
import { runExclusive } from '../scheduling/analysis-stage-lock.js';
import type { ThreatIntelResult } from '../../domain/threat-intel.js';
import type { AnalysisConfidence, AnalysisCoverage } from '../../domain/analysis-coverage.js';
import type { AiComplementStatus } from '../../domain/security-verdict.js';
import { ALLOWED_SECURITY_CLASSIFICATIONS } from '../../domain/security-verdict.js';
import type { AiAuditRecord } from '../../domain/ai-audit.js';
import type {
  AuthenticationFailureState,
  HistorySignal,
} from '../../domain/security-history-evidence.js';

const log = logger.scoped('history');

/** Maximum number of entries retained in storage. */
const MAX_ENTRIES = 200;

/** Storage key used for the security verdict history array. */
const STORAGE_KEY = 'security_verdict_history';

export type SecurityHistoryReadFailure = 'storage_read_failed' | 'storage_invalid';
export type SecurityHistoryClearFailure = 'storage_write_failed';

/** Stable cross-session message identity used for #35 lineage (#19/#35). */
export interface MessageIdentity {
  readonly headerMessageId: string;
  readonly accountId?: string;
}

function withHistoryLock<T>(operation: () => Promise<T>): Promise<T> {
  return runExclusive('security-verdict-history-storage', operation);
}

/** A single security verdict history entry. */
export interface SecurityHistoryEntry {
  id: string;
  timestamp: string;
  /**
   * Thunderbird message id at the time of analysis (stable only within
   * the current session). Used to correlate with the organizational
   * classification history for the popup's unified view — absent on
   * entries saved before this field existed.
   */
  messageId?: number;
  /**
   * Stable RFC 822 `Message-ID` header at the time of analysis (#35).
   * Used with `accountId` for cross-session verdict lineage; absent on
   * legacy entries saved before stable identity tracking.
   */
  headerMessageId?: string;
  /**
   * Thunderbird account id at the time of analysis (#35), used to
   * disambiguate identical `headerMessageId` values across accounts.
   */
  accountId?: string;
  /** How the verdict was produced: `auto` for a new email, `manual` for a reanalysis requested by the user (#35). Absent on older entries. */
  trigger?: 'auto' | 'manual';
  /** Id of the previous verdict for the same message, when this entry reanalyzes it (#35). The previous entry is kept. */
  reanalysisOf?: string;
  model: string;
  emailSubject: string;
  emailFrom: string;
  success: boolean;
  error?: string;

  // Only present when success is true:
  classification?: string;
  aiRecommendation?: string;
  rolloutMode?: 'shadow' | 'comparison' | 'advisory' | 'production';
  /** Classification from deterministic evidence alone (MS-17). Absent on older entries. */
  deterministicClassification?: string;
  /** Whether the AI complement applied, was skipped or was unavailable (MS-17). Absent on older entries. */
  aiStatus?: AiComplementStatus;
  riskScore?: number;
  confidence?: string;
  /** Deterministic confidence read from `coverage` (MS-16). Absent on older entries. */
  analysisConfidence?: AnalysisConfidence;
  /**
   * Model self-report, uncalibrated (#93). Present only when the AI complement
   * was applied. Absent on older entries, whose `confidence` may be either value.
   */
  modelConfidence?: string;
  /** Audit of the AI step: fixed codes and a digest, no response text (#92 trail). */
  aiAudit?: AiAuditRecord;
  /** Coverage of the analysis (MS-16). Absent on older entries. */
  coverage?: AnalysisCoverage;
  /**
   * Detected signals reduced to registry code, category and severity (#76).
   * Never labels, explanations or message text. Absent on older entries.
   */
  signals?: readonly HistorySignal[];
  /** Authentication failure state (#76). Absent on older entries. */
  authenticationFailure?: AuthenticationFailureState;
  summary?: string;
  reasons?: readonly string[];
  /**
   * 2 when `summary` and `reasons` were rendered by the application from
   * verified evidence (#92). Absent on older entries, whose text may have been
   * written by the model and is never certified retroactively.
   */
  explanationsVersion?: 2;
  /** Validated AI observations as codes and evidence ids only (#92). */
  observations?: readonly { reasonCode: string; evidenceIds: readonly string[] }[];

  /**
   * Result of an on-demand external threat-intel lookup (VirusTotal/
   * urlscan.io), attached after the fact via `update()` — absent until
   * the user runs "Verificar domínios externamente" on this email.
   */
  threatIntel?: ThreatIntelResult;
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeIdentityPart(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isVerifiedCompletionEvidence(
  entry: unknown
): entry is SecurityHistoryEntry & { success: true } {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const candidate = entry as Record<string, unknown>;
  if (candidate.success !== true) return false;
  if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) return false;
  if (typeof candidate.timestamp !== 'string' || Number.isNaN(Date.parse(candidate.timestamp))) {
    return false;
  }
  if (normalizeIdentityPart(candidate.headerMessageId as string | undefined) === undefined) {
    return false;
  }
  if (normalizeIdentityPart(candidate.accountId as string | undefined) === undefined) {
    return false;
  }
  if (
    typeof candidate.classification !== 'string' ||
    !(ALLOWED_SECURITY_CLASSIFICATIONS as readonly string[]).includes(candidate.classification)
  ) {
    return false;
  }
  return true;
}

function findLatestMatchingIdentity(
  entries: readonly SecurityHistoryEntry[],
  identity: MessageIdentity
): SecurityHistoryEntry | null {
  const headerId = normalizeIdentityPart(identity.headerMessageId);
  const accountId = normalizeIdentityPart(identity.accountId);
  if (!headerId || !accountId) return null;

  const candidates = entries.filter(
    (entry) =>
      normalizeIdentityPart(entry.headerMessageId) === headerId &&
      normalizeIdentityPart(entry.accountId) === accountId
  );
  if (candidates.length === 0) return null;

  let latest: SecurityHistoryEntry | null = null;
  for (const entry of candidates) {
    const entryTime = Date.parse(entry.timestamp);
    if (Number.isNaN(entryTime)) continue;
    if (latest === null || entryTime > Date.parse(latest.timestamp)) {
      latest = entry;
    }
  }
  return latest;
}

/**
 * Reads the full history array. Records saved before redaction are sanitized
 * here (one-time migration) and written back. A failed write-back is logged
 * but does not hide the readable entries. Only an absent key is treated as empty;
 * a present non-array root fails closed with `storage_invalid`.
 */
async function readAllEntriesResult(): Promise<Result<SecurityHistoryEntry[], SecurityHistoryReadFailure>> {
  let result: Record<string, unknown>;
  try {
    result = await browser.storage.local.get(STORAGE_KEY);
  } catch (error) {
    log.error('Failed to read security verdict history:', error);
    return fail('storage_read_failed');
  }
  const data = result[STORAGE_KEY];
  if (data === undefined) return ok([]);
  if (!Array.isArray(data)) {
    log.error('Security verdict history has an invalid stored shape.');
    return fail('storage_invalid');
  }

  const migration = migrateLegacyEntries(data);
  if (migration.changed) {
    try {
      await writeAllEntries(migration.entries as SecurityHistoryEntry[]);
      log.info('Security verdict history migrated to the redacted format.');
    } catch (error) {
      log.error('Failed to write back migrated security verdict history:', error);
    }
  }
  return ok(migration.entries as SecurityHistoryEntry[]);
}

async function writeAllEntries(entries: SecurityHistoryEntry[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: entries });
}

/**
 * Repository for security verdict history.
 * All methods are resilient to missing or corrupt storage.
 */
export const securityVerdictHistoryRepo = {
  /** Returns all entries or a typed failure when storage cannot be read or is invalid. */
  async getAllResult(): Promise<Result<SecurityHistoryEntry[], SecurityHistoryReadFailure>> {
    return withHistoryLock(async () => {
      const read = await readAllEntriesResult();
      if (!read.success) return read;
      return ok(read.value.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      ));
    });
  },

  /** Returns all history entries, newest first. */
  async getAll(): Promise<SecurityHistoryEntry[]> {
    const result = await this.getAllResult();
    return result.success ? result.value : [];
  },

  /**
   * Appends a new entry. Automatically evicts the oldest entries when
   * MAX_ENTRIES is exceeded.
   */
  async add(
    entry: Omit<SecurityHistoryEntry, 'id' | 'timestamp'>,
    isAuthorized: () => boolean = () => true
  ): Promise<string> {
    return withHistoryLock(async () => {
      try {
        const read = await readAllEntriesResult();
        if (!read.success) return '';
        const entries = read.value;
        // The history read can yield while a rollback invalidates the AI
        // operation. Check immediately before starting the storage write.
        if (!isAuthorized()) return '';
        if (entry.trigger === 'manual') {
          if (entry.headerMessageId !== undefined) {
            const latest = findLatestMatchingIdentity(entries, {
              headerMessageId: entry.headerMessageId,
              accountId: entry.accountId,
            });
            if (latest?.id !== entry.reanalysisOf) {
              log.warn('Manual verdict history append rejected because its predecessor changed.');
              return '';
            }
          } else if (entry.messageId !== undefined) {
            const latest = entries
              .filter((candidate) => candidate.messageId === entry.messageId && candidate.headerMessageId === undefined)
              .reduce<SecurityHistoryEntry | null>(
                (current, candidate) => current === null ||
                  new Date(candidate.timestamp).getTime() > new Date(current.timestamp).getTime()
                  ? candidate
                  : current,
                null
              );
            if (latest?.id !== entry.reanalysisOf) {
              log.warn('Manual verdict history append rejected because its predecessor changed.');
              return '';
            }
          }
        }
        const fullEntry: SecurityHistoryEntry = {
          ...stripLegacyContent(entry),
          id: generateId(),
          timestamp: new Date().toISOString(),
        };

        entries.push(fullEntry);

        while (entries.length > MAX_ENTRIES) {
          const oldestIdx = entries.reduce(
            (minIdx, e, i, arr) =>
              new Date(e.timestamp).getTime() < new Date(arr[minIdx].timestamp).getTime()
                ? i
                : minIdx,
            0
          );
          entries.splice(oldestIdx, 1);
        }

        await writeAllEntries(entries);
        log.info(`Security verdict history entry saved (#${fullEntry.id})`);
        return fullEntry.id;
      } catch (error) {
        log.error('Failed to save security verdict history:', error);
        return '';
      }
    });
  },

  /** Returns the newest entry matching a stable message identity (`headerMessageId` + `accountId`). */
  async findLatestForMessageIdentityResult(
    identity: MessageIdentity
  ): Promise<Result<SecurityHistoryEntry | null, SecurityHistoryReadFailure>> {
    return withHistoryLock(async () => {
      const read = await readAllEntriesResult();
      if (!read.success) return read;
      return ok(findLatestMatchingIdentity(read.value, identity));
    });
  },

  /** Returns the newest entry saved for a Thunderbird message, or null when there is none. */
  async findLatestForMessageResult(
    messageId: number
  ): Promise<Result<SecurityHistoryEntry | null, SecurityHistoryReadFailure>> {
    return withHistoryLock(async () => {
      const read = await readAllEntriesResult();
      if (!read.success) return read;
      let latest: SecurityHistoryEntry | null = null;
      for (const entry of read.value) {
        if (entry.messageId !== messageId) continue;
        if (latest === null || new Date(entry.timestamp).getTime() > new Date(latest.timestamp).getTime()) {
          latest = entry;
        }
      }
      return ok(latest);
    });
  },

  /** Runs a correction write while the referenced successful verdict is protected from deletion. */
  async withSuccessfulVerdict<T, E>(
    id: string,
    operation: (entry: SecurityHistoryEntry) => Promise<Result<T, E>>
  ): Promise<Result<T, E | 'unknown_verdict' | SecurityHistoryReadFailure>> {
    return withHistoryLock(async () => {
      const read = await readAllEntriesResult();
      if (!read.success) return read;
      const verdict = read.value.find((entry) => entry.id === id && entry.success);
      if (!verdict) return fail('unknown_verdict' as const);
      return operation(verdict);
    });
  },

  async findLatestForMessage(messageId: number): Promise<SecurityHistoryEntry | null> {
    const result = await this.findLatestForMessageResult(messageId);
    return result.success ? result.value : null;
  },

  /**
   * Deletes a specific entry by id.
   */
  async delete(id: string): Promise<void> {
    await this.deleteResult(id);
  },

  async deleteResult(id: string): Promise<Result<void, SecurityHistoryClearFailure>> {
    return this.deleteManyResult([id]);
  },

  /** Deletes a group in one read/modify/write operation, avoiding partial ID-by-ID commits. */
  async deleteManyResult(ids: readonly string[]): Promise<Result<void, SecurityHistoryClearFailure>> {
    if (ids.length === 0) return ok(undefined);
    const deletedIds = new Set(ids);
    return withHistoryLock(async () => {
      try {
        const read = await readAllEntriesResult();
        if (!read.success) return fail('storage_write_failed');
        const entries = read.value;
        const filtered = entries.filter((entry) => !deletedIds.has(entry.id));
        if (filtered.length !== entries.length) {
          await writeAllEntries(filtered);
        }
        return ok(undefined);
      } catch (error) {
        log.error('Failed to delete security verdict history entry:', error);
        return fail('storage_write_failed');
      }
    });
  },

  /**
   * Clears ALL security verdict history entries.
   */
  async clear(): Promise<Result<void, SecurityHistoryClearFailure>> {
    return withHistoryLock(async () => {
      try {
        await browser.storage.local.remove(STORAGE_KEY);
        log.info('Security verdict history cleared.');
        return ok(undefined);
      } catch (error) {
        log.error('Failed to clear security verdict history:', error);
        return fail('storage_write_failed');
      }
    });
  },

  /**
   * Merges `fields` into an existing entry, identified by `id`. Used to
   * attach data produced after the original entry was saved (e.g. a
   * threat-intel lookup run later by the user). A no-op if the id is
   * not found — logs a warning instead of throwing, consistent with
   * the resilient-fallback convention of the other methods here.
   */
  async update(
    id: string,
    fields: Partial<Omit<SecurityHistoryEntry, 'id' | 'timestamp'>>
  ): Promise<void> {
    return withHistoryLock(async () => {
      try {
        const read = await readAllEntriesResult();
        if (!read.success) return;
        const entries = read.value;
        const idx = entries.findIndex((e) => e.id === id);
        if (idx === -1) {
          log.warn(`Security verdict history entry not found for update (#${id}).`);
          return;
        }
        entries[idx] = stripLegacyContent({ ...entries[idx], ...fields });
        await writeAllEntries(entries);
      } catch (error) {
        log.error('Failed to update security verdict history entry:', error);
      }
    });
  },
};
