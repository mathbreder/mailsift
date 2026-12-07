/**
 * Audit trail of the AI complement of one security analysis (#92 trail).
 *
 * Stores only fixed codes, counts, a length and a truncated digest of the last
 * response. It never holds the model text, so the trail can be exported to a
 * log or a file without carrying email content or raw AI output. The digest
 * lets a reviewer confirm that two records refer to the same response.
 */

export type AiAuditOutcome = 'applied' | 'unavailable' | 'discarded';

export interface AiAuditRecord {
  readonly outcome: AiAuditOutcome;
  /** Fixed code: the unavailable reason, the grounding failure, or `applied`. Never model text. */
  readonly code: string;
  /** Requests sent to the model, including contract retries. */
  readonly attempts: number;
  /** Characters of the last response received. Absent when no response arrived. */
  readonly responseLength?: number;
  /** First 16 hex characters of the SHA-256 of the last response. Absent when no response arrived. */
  readonly responseDigest?: string;
}
