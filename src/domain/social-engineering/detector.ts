/**
 * Deterministic social engineering signal detector.
 *
 * Reports lexical signals (credential requests, threats, urgency, secrecy,
 * authority claims, risky actions) found in a message's subject and body. A
 * signal is never a verdict: it is a weak indicator that the reader should
 * look closer. Matches inside quotes, quoted replies, educational sentences
 * and negated requests are reported as suppressed and do not count toward
 * the level.
 *
 * Pure function: no I/O, no network, no logging. The result never contains
 * the input text, only pattern ids, groups, weights and counts.
 *
 * "no_signal" means no configured pattern produced a direct signal. It is not
 * proof that the message is safe.
 */

import { extractPlainTextUrls } from '../urls/plain-text-urls.js';
import { normalizeForMatching } from './normalize.js';
import {
  EDUCATIONAL_CUE_PATTERN,
  NEGATION_BOUNDARY_WORDS,
  NEGATION_WORDS,
  SOCIAL_ENGINEERING_PATTERNS,
  type SocialEngineeringGroup,
  type SocialEngineeringLanguage,
} from './patterns.js';

/**
 * Maximum characters read from each of `subject` and `body`. Longer parts are
 * cut before matching and the result is flagged as `truncated`. Aligned with
 * the 6,000-character body limit used by the classification pipeline.
 */
export const MAX_SOCIAL_ENGINEERING_TEXT_CHARS = 6000;

/** Minimum score for `medium`. */
export const SOCIAL_ENGINEERING_MEDIUM_SCORE = 30;

/** Minimum score for `high`, and it also requires signals from at least two groups. */
export const SOCIAL_ENGINEERING_HIGH_SCORE = 60;

const NEGATION_WINDOW_WORDS = 5;

const LINK_CREDENTIAL_CORRELATION_WEIGHT = 20;

const LINK_PRESSURE_CORRELATION_WEIGHT = 10;

const PRESSURE_GROUPS: ReadonlySet<SocialEngineeringGroup> = new Set([
  'threat',
  'urgency',
  'secrecy',
  'authority',
]);

const QUOTE_CHARACTERS: ReadonlySet<string> = new Set(['"', '“', '”', '«', '»', '`']);

const SENTENCE_BOUNDARY = /[.!?;]/;

/**
 * Domain names such as `example.org` are blanked, keeping their length, before
 * the educational cue check. Otherwise a cue word inside a domain (for example,
 * `example` in a documentation domain) would suppress a real request in the same
 * sentence, and the dots inside the domain would split that sentence.
 */
const DOMAIN_NAME_PATTERN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/g;

export interface SocialEngineeringInput {
  readonly subject?: string;
  readonly body?: string;
  /** Links already known to the caller (for example, `<a href>` values). Only counted, never opened. */
  readonly linkCount?: number;
}

export type SocialEngineeringLevel = 'none' | 'low' | 'medium' | 'high';

export type SocialEngineeringStatus = 'signal' | 'no_signal';

export type SocialEngineeringSuppressionReason = 'quoted_reply' | 'quoted' | 'educational' | 'negated';

export type SocialEngineeringCorrelation = 'credential_request_with_link' | 'pressure_with_link';

export interface SocialEngineeringSignal {
  readonly patternId: string;
  readonly group: SocialEngineeringGroup;
  readonly language: SocialEngineeringLanguage;
  readonly weight: number;
}

export interface SocialEngineeringSuppressedMatch {
  readonly patternId: string;
  readonly group: SocialEngineeringGroup;
  readonly reason: SocialEngineeringSuppressionReason;
}

export interface SocialEngineeringResult {
  readonly status: SocialEngineeringStatus;
  readonly level: SocialEngineeringLevel;
  /** 0 to 100. Sum of the strongest weight per group, plus link correlations, capped at 100. */
  readonly score: number;
  readonly signals: readonly SocialEngineeringSignal[];
  readonly suppressed: readonly SocialEngineeringSuppressedMatch[];
  readonly correlations: readonly SocialEngineeringCorrelation[];
  readonly linkCount: number;
  readonly truncated: boolean;
}

function boundedText(value: unknown): { text: string; truncated: boolean } {
  if (typeof value !== 'string') {
    return { text: '', truncated: false };
  }

  return {
    text: value.slice(0, MAX_SOCIAL_ENGINEERING_TEXT_CHARS),
    truncated: value.length > MAX_SOCIAL_ENGINEERING_TEXT_CHARS,
  };
}

function countDeclaredLinks(declared: unknown): number {
  return typeof declared === 'number' && Number.isFinite(declared) && declared > 0 ? Math.floor(declared) : 0;
}

function maskUrls(raw: string, urls: readonly string[]): string {
  let masked = raw;
  for (const url of urls) {
    masked = masked.split(url).join(' ');
  }
  return masked;
}

function countQuoteCharacters(text: string): number {
  let count = 0;
  for (const char of text) {
    if (QUOTE_CHARACTERS.has(char)) {
      count += 1;
    }
  }
  return count;
}

function lineBounds(text: string, index: number): { start: number; end: number } {
  const start = index === 0 ? 0 : text.lastIndexOf('\n', index - 1) + 1;
  const newline = text.indexOf('\n', index);

  return { start, end: newline === -1 ? text.length : newline };
}

function sentenceBeforeOffset(line: string, offset: number): string {
  let cursor = offset - 1;
  while (cursor >= 0 && !SENTENCE_BOUNDARY.test(line.charAt(cursor))) {
    cursor -= 1;
  }
  return line.slice(cursor + 1, offset);
}

function sentenceAroundMatch(line: string, offset: number, matchEnd: number): string {
  let start = offset - 1;
  while (start >= 0 && !SENTENCE_BOUNDARY.test(line.charAt(start))) {
    start -= 1;
  }

  let end = matchEnd;
  while (end < line.length && !SENTENCE_BOUNDARY.test(line.charAt(end))) {
    end += 1;
  }

  return line.slice(start + 1, end);
}

function hasNegationBefore(prefix: string): boolean {
  const words = prefix
    .split(/[\s,:]+/)
    .filter((word) => word.length > 0)
    .slice(-NEGATION_WINDOW_WORDS)
    .reverse();

  for (const word of words) {
    if (NEGATION_BOUNDARY_WORDS.has(word)) {
      return false;
    }
    if (NEGATION_WORDS.has(word)) {
      return true;
    }
  }

  return false;
}

function suppressionFor(
  text: string,
  index: number,
  length: number
): SocialEngineeringSuppressionReason | undefined {
  const { start, end } = lineBounds(text, index);
  const line = text.slice(start, end);

  if (line.trimStart().startsWith('>')) {
    return 'quoted_reply';
  }

  const offset = index - start;
  const before = line.slice(0, offset);

  if (countQuoteCharacters(before) % 2 === 1) {
    return 'quoted';
  }

  const cueLine = line.replace(DOMAIN_NAME_PATTERN, (domain) => ' '.repeat(domain.length));
  const sentence = sentenceAroundMatch(cueLine, offset, offset + length);
  if (EDUCATIONAL_CUE_PATTERN.test(sentence)) {
    return 'educational';
  }

  if (hasNegationBefore(sentenceBeforeOffset(line, offset))) {
    return 'negated';
  }

  return undefined;
}

function levelFor(score: number, groupCount: number): SocialEngineeringLevel {
  if (score >= SOCIAL_ENGINEERING_HIGH_SCORE && groupCount >= 2) {
    return 'high';
  }
  if (score >= SOCIAL_ENGINEERING_MEDIUM_SCORE) {
    return 'medium';
  }
  return 'low';
}

/**
 * Detects bilingual social engineering signals in a message. Missing, non-string
 * or malformed fields are treated as empty; this function does not throw on
 * input shape.
 *
 * Language evidence alone never justifies a `trusted` verdict or a high-score
 * `suspicious` verdict. This result is supporting evidence only. The verdict
 * layer consumes it as `credentialEvidence` in `security-signal-detector.ts`,
 * and that evidence only counts next to an impersonation signal (brand,
 * Unicode or link text). Trust still requires the user's explicit mark
 * (`constrainClassification` in `security-signal-detector.ts`).
 */
export function detectSocialEngineering(input: SocialEngineeringInput): SocialEngineeringResult {
  const subject = boundedText(input.subject);
  const body = boundedText(input.body);
  const raw = `${subject.text}\n${body.text}`;
  const urls = extractPlainTextUrls(raw).urls;
  const text = normalizeForMatching(maskUrls(raw, urls));
  const truncated = subject.truncated || body.truncated;
  const linkCount = countDeclaredLinks(input.linkCount) + urls.length;

  const direct = new Map<string, SocialEngineeringSignal>();
  const suppressed = new Map<string, SocialEngineeringSuppressedMatch>();

  for (const pattern of SOCIAL_ENGINEERING_PATTERNS) {
    for (const match of text.matchAll(pattern.regex)) {
      const reason = suppressionFor(text, match.index ?? 0, match[0].length);

      if (reason === undefined) {
        direct.set(pattern.id, {
          patternId: pattern.id,
          group: pattern.group,
          language: pattern.language,
          weight: pattern.weight,
        });
      } else {
        const key = `${pattern.id}:${reason}`;
        suppressed.set(key, { patternId: pattern.id, group: pattern.group, reason });
      }
    }
  }

  const signals = [...direct.values()];
  const suppressedList = [...suppressed.values()];

  if (signals.length === 0) {
    return {
      status: 'no_signal',
      level: 'none',
      score: 0,
      signals: [],
      suppressed: suppressedList,
      correlations: [],
      linkCount,
      truncated,
    };
  }

  const strongestByGroup = new Map<SocialEngineeringGroup, number>();
  for (const signal of signals) {
    const current = strongestByGroup.get(signal.group) ?? 0;
    strongestByGroup.set(signal.group, Math.max(current, signal.weight));
  }
  const groups = [...strongestByGroup.keys()];
  const baseScore = [...strongestByGroup.values()].reduce((sum, weight) => sum + weight, 0);

  const correlations: SocialEngineeringCorrelation[] = [];
  let correlationScore = 0;
  if (linkCount > 0 && strongestByGroup.has('credential_request')) {
    correlations.push('credential_request_with_link');
    correlationScore += LINK_CREDENTIAL_CORRELATION_WEIGHT;
  }
  if (linkCount > 0 && groups.some((group) => PRESSURE_GROUPS.has(group))) {
    correlations.push('pressure_with_link');
    correlationScore += LINK_PRESSURE_CORRELATION_WEIGHT;
  }

  const score = Math.min(100, baseScore + correlationScore);

  return {
    status: 'signal',
    level: levelFor(score, groups.length),
    score,
    signals,
    suppressed: suppressedList,
    correlations,
    linkCount,
    truncated,
  };
}
