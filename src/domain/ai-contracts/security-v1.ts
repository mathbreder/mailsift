import {
  ALLOWED_SECURITY_CLASSIFICATIONS,
  type SecurityClassification,
} from '../security-verdict.js';
import type { AiContract } from './contract.js';

export const SECURITY_SUMMARY_MAX_CHARS = 500;
export const SECURITY_REASON_MAX_CHARS = 300;
export const SECURITY_REASONS_MAX_ITEMS = 8;

export const SECURITY_CONFIDENCE_VALUES: readonly string[] = ['low', 'medium', 'high'];

/**
 * Model-authored part of a security verdict. The deterministic `riskScore`
 * and `detectedSignals` are never part of the contract: they are added by
 * the use case from the signal detector.
 */
export interface SecurityVerdictContent {
  readonly classification: SecurityClassification;
  readonly confidence: 'low' | 'medium' | 'high';
  readonly summary: string;
  readonly reasons: readonly string[];
}

/** Security verdict, schema version 1. */
export const SECURITY_CONTRACT_V1: AiContract<SecurityVerdictContent> = {
  id: 'security-v1',
  version: 1,
  fields: {
    classification: { kind: 'enum', values: ALLOWED_SECURITY_CLASSIFICATIONS },
    confidence: { kind: 'enum', values: SECURITY_CONFIDENCE_VALUES },
    summary: { kind: 'text', maxLength: SECURITY_SUMMARY_MAX_CHARS },
    reasons: {
      kind: 'list',
      item: { kind: 'text', maxLength: SECURITY_REASON_MAX_CHARS },
      maxItems: SECURITY_REASONS_MAX_ITEMS,
      unique: false,
    },
  },
  project: (fields) => ({
    classification: fields.classification as SecurityClassification,
    confidence: fields.confidence as 'low' | 'medium' | 'high',
    summary: fields.summary as string,
    reasons: fields.reasons as readonly string[],
  }),
};
