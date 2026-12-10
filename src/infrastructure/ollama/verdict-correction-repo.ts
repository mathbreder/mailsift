/**
 * Storage of user corrections of security verdicts (#35).
 *
 * Corrections live under their own storage key and never touch the verdict
 * history. A new correction is written with one `storage.local.set`, so a failed
 * write leaves the previously stored corrections as they were. A correction that
 * repeats an existing one writes nothing. Stored items that do not match the
 * expected shape are kept as they are when a new correction is appended, so a
 * write never discards data it did not understand.
 */

import { fail, ok, type Result } from '../../shared/result.js';
import {
  applyCorrection,
  validateCorrectionInput,
  type VerdictCorrection,
} from '../../domain/verdict-correction.js';
import { ALLOWED_SECURITY_CLASSIFICATIONS } from '../../domain/security-verdict.js';
import { securityVerdictHistoryRepo } from './security-verdict-history.js';

const STORAGE_KEY = 'security_verdict_corrections';

let recordTail: Promise<void> = Promise.resolve();

function serializeRecord<T>(operation: () => Promise<T>): Promise<T> {
  const result = recordTail.then(operation, operation);
  recordTail = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export type CorrectionFailure =
  | 'not_an_object'
  | 'missing_verdict_id'
  | 'unknown_verdict'
  | 'invalid_classification'
  | 'invalid_reason'
  | 'storage_read_failed'
  | 'storage_invalid'
  | 'storage_write_failed';

export interface RecordedCorrection {
  readonly correction: VerdictCorrection;
  readonly changed: boolean;
}

function generateCorrectionId(): string {
  return `corr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isCorrection(value: unknown): value is VerdictCorrection {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.id === 'string' &&
    typeof c.verdictId === 'string' &&
    typeof c.correctedAt === 'string' &&
    c.source === 'user' &&
    typeof c.correctedClassification === 'string' &&
    (ALLOWED_SECURITY_CLASSIFICATIONS as readonly string[]).includes(c.correctedClassification) &&
    (c.reasonCode === undefined ||
      ['incorrect_classification', 'legitimate_context', 'missed_threat'].includes(c.reasonCode as string))
  );
}

async function readStoredItems(): Promise<Result<unknown[], CorrectionFailure>> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEY);
    const data = result[STORAGE_KEY];
    if (data === undefined) return ok([]);
    if (!Array.isArray(data)) return fail('storage_invalid');
    return ok(data);
  } catch {
    return fail('storage_read_failed');
  }
}

export const verdictCorrectionRepo = {
  async listResult(): Promise<Result<VerdictCorrection[], CorrectionFailure>> {
    const stored = await readStoredItems();
    return stored.success
      ? ok(stored.value.filter(isCorrection))
      : fail(stored.error);
  },

  async list(): Promise<VerdictCorrection[]> {
    const result = await this.listResult();
    return result.success ? result.value : [];
  },

  async clearAll(): Promise<Result<void, CorrectionFailure>> {
    return serializeRecord(async () => {
      try {
        await browser.storage.local.remove(STORAGE_KEY);
        return ok(undefined);
      } catch {
        return fail('storage_write_failed');
      }
    });
  },

  async deleteForVerdicts(verdictIds: readonly string[]): Promise<Result<void, CorrectionFailure>> {
    if (verdictIds.length === 0) return ok(undefined);
    const ids = new Set(verdictIds);
    return serializeRecord(async () => {
      const stored = await readStoredItems();
      if (!stored.success) return fail(stored.error);
      const remaining = stored.value.filter(
        (item) => !isCorrection(item) || !ids.has(item.verdictId)
      );
      if (remaining.length === stored.value.length) return ok(undefined);
      try {
        await browser.storage.local.set({ [STORAGE_KEY]: remaining });
        return ok(undefined);
      } catch {
        return fail('storage_write_failed');
      }
    });
  },

  async record(raw: unknown): Promise<Result<RecordedCorrection, CorrectionFailure>> {
    return serializeRecord(async () => {
      const preliminary = validateCorrectionInput(raw, new Set());
      if (!preliminary.ok && preliminary.problem !== 'unknown_verdict') {
        return fail(preliminary.problem);
      }
      if (preliminary.ok) return fail('unknown_verdict');

      const verdictId = (raw as Record<string, unknown>).verdictId as string;
      return securityVerdictHistoryRepo.withSuccessfulVerdict<RecordedCorrection, CorrectionFailure>(
        verdictId,
        async (): Promise<Result<RecordedCorrection, CorrectionFailure>> => {
          const parsed = validateCorrectionInput(raw, new Set([verdictId]));
          if (!parsed.ok) return fail(parsed.problem);

          const stored = await readStoredItems();
          if (!stored.success) return fail(stored.error);

          const outcome = applyCorrection(
            stored.value.filter(isCorrection),
            parsed.value,
            new Date().toISOString(),
            generateCorrectionId
          );
          if (!outcome.changed) return ok({ correction: outcome.correction, changed: false });

          try {
            await browser.storage.local.set({ [STORAGE_KEY]: [...stored.value, outcome.correction] });
          } catch {
            return fail('storage_write_failed');
          }
          return ok({ correction: outcome.correction, changed: true });
        }
      );
    });
  },
};
