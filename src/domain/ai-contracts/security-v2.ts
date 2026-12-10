import { ALLOWED_SECURITY_CLASSIFICATIONS, type SecurityClassification } from '../security-verdict.js';
import { EXPLANATION_REASON_CODES, type AiObservation } from '../grounded-explanations.js';
import type { AiContract } from './contract.js';
import {
  SECURITY_CONFIDENCE_VALUES,
  SECURITY_REASONS_MAX_ITEMS,
  SECURITY_REASON_MAX_CHARS,
  SECURITY_SUMMARY_MAX_CHARS,
} from './security-v1.js';

export const SECURITY_OBSERVATIONS_MAX_ITEMS = 8;
export const SECURITY_EVIDENCE_IDS_MAX_ITEMS = 4;
export const SECURITY_EVIDENCE_ID_MAX_CHARS = 64;

/**
 * Model-authored part of a security verdict, schema version 2 (#92). The
 * model proposes a classification and confidence and may point at evidence
 * through structured observations. It has no field whose text the user reads.
 */
export interface SecurityVerdictContentV2 {
  readonly classification: SecurityClassification;
  readonly confidence: 'low' | 'medium' | 'high';
  readonly observations: readonly AiObservation[];
}

/**
 * Security verdict, schema version 2. `summary` and `reasons` are still
 * accepted, as optional fields, so a model that keeps answering in the
 * version 1 shape does not fail. Their text is validated like before and then
 * dropped by `project`: it is never read, shown or stored.
 */
export const SECURITY_CONTRACT_V2: AiContract<SecurityVerdictContentV2> = {
  id: 'security-v2',
  version: 2,
  fields: {
    classification: { kind: 'enum', values: ALLOWED_SECURITY_CLASSIFICATIONS },
    confidence: { kind: 'enum', values: SECURITY_CONFIDENCE_VALUES },
    summary: { kind: 'text', maxLength: SECURITY_SUMMARY_MAX_CHARS, optional: true },
    reasons: {
      kind: 'list',
      item: { kind: 'text', maxLength: SECURITY_REASON_MAX_CHARS },
      maxItems: SECURITY_REASONS_MAX_ITEMS,
      unique: false,
      optional: true,
    },
    observations: {
      kind: 'object_list',
      maxItems: SECURITY_OBSERVATIONS_MAX_ITEMS,
      optional: true,
      shape: {
        reasonCode: { kind: 'enum', values: EXPLANATION_REASON_CODES },
        evidenceIds: {
          kind: 'list',
          item: { kind: 'text', maxLength: SECURITY_EVIDENCE_ID_MAX_CHARS },
          maxItems: SECURITY_EVIDENCE_IDS_MAX_ITEMS,
          unique: false,
        },
      },
    },
  },
  project: (fields) => ({
    classification: fields.classification as SecurityClassification,
    confidence: fields.confidence as 'low' | 'medium' | 'high',
    observations: (fields.observations ?? []) as readonly AiObservation[],
  }),
};
