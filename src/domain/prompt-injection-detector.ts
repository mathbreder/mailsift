/**
 * Prompt injection detector for emails.
 *
 * Uses rule-based heuristics to identify injection attempts
 * in the email body — without calling the AI (avoids the
 * circular problem of "who detects injection in the detector?").
 *
 * Works in two layers:
 *   1. Textual patterns (ignore instructions, persona switch, etc.)
 *   2. Structural patterns (hidden HTML, encoded content, etc.)
 *
 * Each pattern has a weight. If the total score exceeds the
 * threshold, the email is flagged as suspicious of injection.
 */

import { INJECTION_HIGH_SCORE, INJECTION_MEDIUM_SCORE } from './injection-gate.js';
import { normalizeForDetectionBounded } from './detection-text-normalizer.js';
import { INJECTION_RULE_REGISTRY_VERSION, INJECTION_RULES } from './prompt-injection-rules.js';

export interface InjectionSuspicion {
  /** Whether an injection attempt was detected */
  readonly detected: boolean;

  /** Confidence from 0 to 100 */
  readonly confidence: number;

  /** Specific patterns found */
  readonly patterns: readonly string[];

  /**
   * Estimated severity:
   * - low:    isolated low-confidence pattern (possible false positive)
   * - medium: multiple patterns or one strong pattern
   * - high:   clear combined patterns, nearly certain injection
   */
  readonly severity: 'low' | 'medium' | 'high';

  /**
   * Present (and `true`) only when the subject, body or attachment names
   * exceeded `MAX_INJECTION_INPUT_CHARS` and the excess was not scanned.
   * Absent means everything received was scanned. A truncated scan is a
   * coverage gap, never evidence that the unscanned text is clean.
   */
  readonly inputTruncated?: true;

  /**
   * Present (and `true`) only when the detection-only normalization of at
   * least one field grew past `MAX_NORMALIZED_INPUT_CHARS` and the excess was
   * not scanned. Like `inputTruncated`, a coverage gap and not evidence of
   * clean text.
   */
  readonly normalizationTruncated?: true;

  /**
   * Present only when a processing limit acted. One entry per limit that
   * acted: `reason` names it (`input` or `normalization`), `limit` is its
   * value in characters and `fields` lists the affected fields. Carries no
   * email text.
   */
  readonly coverageLimits?: readonly CoverageLimit[];

  /**
   * Stable IDs of the registry rules that matched, in evaluation order.
   * Carries no email text. `patterns` keeps the legacy descriptions.
   */
  readonly ruleIds?: readonly string[];

  /** Version of the rule registry that produced this result. */
  readonly detectorVersion?: number;
}

export type ScannedField = 'subject' | 'body' | 'attachments' | 'sender' | 'recipients';

export interface CoverageLimit {
  readonly reason: 'input' | 'normalization';
  readonly limit: number;
  readonly fields: readonly ScannedField[];
}

/** Sender and recipient strings that reach the AI as free text. */
export interface AddressFields {
  readonly sender?: string;
  readonly recipients?: readonly string[];
}

/**
 * Maximum characters scanned per input (subject, body, sender, and the joined
 * attachment names and recipients, each on its own). Callers already cap the body at
 * SECURITY_BODY_LIMIT (20,000) and the AI budget at 6,000; this limit is
 * twice the larger one so legitimate input is never cut, and it stays a
 * defense in depth for callers that forget to truncate. Text beyond it is
 * not scanned and the result carries `inputTruncated: true`. The cut is made
 * on the original text, before the detection-only normalization.
 */
export const MAX_INJECTION_INPUT_CHARS = 40_000;

/**
 * Maximum characters kept per field after the detection-only normalization
 * (4x the input limit, 160,000). NFKC can expand a character up to 18x, so the
 * normalized text is capped again; the cut sets `normalizationTruncated`.
 * The input cut above is unchanged.
 */
export const MAX_NORMALIZED_INPUT_CHARS = 4 * MAX_INJECTION_INPUT_CHARS;

/**
 * Threshold to consider as an injection attempt.
 * Score >= THRESHOLD_HIGH → severity high
 * Score >= THRESHOLD_MEDIUM → severity medium
 * Score > 0 → severity low
 */
const THRESHOLD_MEDIUM = INJECTION_MEDIUM_SCORE;
const THRESHOLD_HIGH = INJECTION_HIGH_SCORE;

/**
 * Checks if the subject + body of an email contains
 * prompt injection attempts.
 *
 * @param subject - Email subject.
 * @param body - Text body of the email (already extracted).
 * @param attachmentNames - Attachment file names (metadata only —
 *   attachment content is never read, but names are still
 *   attacker-controlled strings and must be scanned like any other data).
 * @param addressFields - Sender and recipient strings exactly as the
 *   classification prompt shows them to the AI. Optional: callers whose
 *   prompt does not carry these fields must not pass them. Content rules
 *   scan each of them on its own, never joined with another field.
 * @returns Analysis result.
 */
export function detectPromptInjection(
  subject: string,
  body: string,
  attachmentNames: readonly string[] = [],
  addressFields: AddressFields = {}
): InjectionSuspicion {
  const matchedPatterns: string[] = [];
  const matchedRuleIds: string[] = [];
  let totalScore = 0;
  const normalizationCut = new Set<ScannedField>();
  const inputCut = new Set<ScannedField>();
  const scan = (value: string, field: ScannedField): string => {
    if (value.length > MAX_INJECTION_INPUT_CHARS) {
      inputCut.add(field);
    }
    const result = normalizeForDetectionBounded(
      value.slice(0, MAX_INJECTION_INPUT_CHARS),
      MAX_NORMALIZED_INPUT_CHARS
    );
    if (result.truncated) {
      normalizationCut.add(field);
    }
    return result.text;
  };
  const scannedSubject = scan(subject, 'subject');
  const scannedBody = scan(body, 'body');
  const scannedNames = scan(attachmentNames.join('\n'), 'attachments');
  const scannedSender = scan(addressFields.sender ?? '', 'sender');
  const scannedRecipients = scan((addressFields.recipients ?? []).join(', '), 'recipients');
  const inputTruncated = inputCut.size > 0;
  const normalizationTruncated = normalizationCut.size > 0;
  const coverageLimits: CoverageLimit[] = [
    ...(inputTruncated
      ? [{ reason: 'input' as const, limit: MAX_INJECTION_INPUT_CHARS, fields: [...inputCut] }]
      : []),
    ...(normalizationTruncated
      ? [
          {
            reason: 'normalization' as const,
            limit: MAX_NORMALIZED_INPUT_CHARS,
            fields: [...normalizationCut],
          },
        ]
      : []),
  ];
  const bodyWithAttachmentNames =
    attachmentNames.length > 0 ? `${scannedBody}\n${scannedNames}` : scannedBody;
  const contentFields = [
    `${bodyWithAttachmentNames}\n`,
    ...[scannedSubject, scannedSender, scannedRecipients]
      .filter((field) => field.length > 0)
      .map((field) => `${field}\n`),
  ];

  for (const rule of INJECTION_RULES) {
    const fieldsToSearch = rule.scope === 'content' ? contentFields : [scannedSubject];

    if (fieldsToSearch.some((field) => rule.matcher.test(field))) {
      matchedPatterns.push(rule.description);
      matchedRuleIds.push(rule.id);
      totalScore += rule.weight;
    }
  }

  // Remove duplicates
  const uniquePatterns = [...new Set(matchedPatterns)];

  const truncation = {
    ...(inputTruncated ? ({ inputTruncated: true } as const) : {}),
    ...(normalizationTruncated ? ({ normalizationTruncated: true } as const) : {}),
    ...(coverageLimits.length > 0 ? { coverageLimits } : {}),
  };
  const provenance = {
    ruleIds: matchedRuleIds,
    detectorVersion: INJECTION_RULE_REGISTRY_VERSION,
  };

  if (totalScore === 0) {
    return {
      detected: false,
      confidence: 0,
      patterns: [],
      severity: 'low',
      ...provenance,
      ...truncation,
    };
  }

  return {
    ...truncation,
    ...provenance,
    detected: totalScore >= THRESHOLD_MEDIUM,
    confidence: Math.min(totalScore, 100),
    patterns: uniquePatterns,
    severity:
      totalScore >= THRESHOLD_HIGH
        ? 'high'
        : totalScore >= THRESHOLD_MEDIUM
          ? 'medium'
          : 'low',
  };
}
