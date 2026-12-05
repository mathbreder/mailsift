import {
  ALLOWED_ACTIONS,
  ALLOWED_CATEGORIES,
  ALLOWED_PRIORITIES,
  ALLOWED_RISKS,
} from '../allowed-categories.js';
import type { EmailClassification, Priority, Risk, SuggestedAction } from '../email-classification.js';
import type { AiContract } from './contract.js';

export const ORGANIZATIONAL_SUMMARY_MAX_CHARS = 500;

const PRIORITY_CATEGORY_SUFFIX = '_priority';

/**
 * Smaller models sometimes echo the "low_priority" category name in the
 * priority field. That confusion is normalized to the plain scale before
 * the enum check, so it is never accepted as a free value.
 */
function stripPriorityCategorySuffix(value: string): string {
  return value.endsWith(PRIORITY_CATEGORY_SUFFIX)
    ? value.slice(0, -PRIORITY_CATEGORY_SUFFIX.length)
    : value;
}

/**
 * Organizational classification, schema version 1. Produces the
 * `EmailClassification` consumed by the tag service.
 */
export const ORGANIZATIONAL_CONTRACT_V1: AiContract<EmailClassification> = {
  id: 'organizational-v1',
  version: 1,
  fields: {
    categories: {
      kind: 'list',
      item: { kind: 'enum', values: ALLOWED_CATEGORIES },
      maxItems: ALLOWED_CATEGORIES.length,
      unique: true,
    },
    priority: {
      kind: 'enum',
      values: ALLOWED_PRIORITIES,
      normalize: stripPriorityCategorySuffix,
    },
    summary: { kind: 'text', maxLength: ORGANIZATIONAL_SUMMARY_MAX_CHARS },
    suggested_action: { kind: 'enum', values: ALLOWED_ACTIONS },
    risk: { kind: 'enum', values: ALLOWED_RISKS },
  },
  project: (fields) => ({
    categories: fields.categories as readonly string[],
    priority: fields.priority as Priority,
    summary: fields.summary as string,
    suggested_action: fields.suggested_action as SuggestedAction,
    risk: fields.risk as Risk,
  }),
};
