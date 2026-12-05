/**
 * Correlation of security signals into evidence groups (MS-15).
 *
 * Every grouped signal carries a correlation key:
 * - `sender:<registrable domain of the From address>` groups authentication
 *   (`auth_dmarc_fail`), Unicode/brand evidence (`punycode_domain`,
 *   `brand_lookalike`) and attachment evidence (`dangerous_attachment`). An
 *   attachment has no domain of its own, so it is owned by the sender.
 * - `link:<registrable domain of the href host>` groups link evidence
 *   (`link_shortener`, `ip_literal_link`, `link_text_mismatch`) per destination.
 * - `message` groups content evidence, which is message-wide.
 *
 * Signals without a key (history and reply-to) pass through unchanged.
 *
 * Repeated occurrences with the same signal code and the same key contribute
 * `scoreImpact` once. Their count and the first `CORRELATION_SAMPLE_LIMIT`
 * occurrences are kept in `occurrences`, as indexes only and never as text.
 *
 * Pure functions: no I/O, no network, no logging. Malformed input is skipped
 * and never throws.
 */

import type { DetectedSignal, SignalOccurrence } from '../security-verdict.js';

export const CORRELATION_SAMPLE_LIMIT = 5;

export const MESSAGE_CORRELATION_KEY = 'message';

export const CREDENTIAL_REQUEST_CODE = 'credential_request';

export const IMPERSONATION_SIGNAL_CODES: readonly string[] = [
  'brand_lookalike',
  'punycode_domain',
  'link_text_mismatch',
];

export const CREDENTIAL_IMPERSONATION_CODE = 'credential_impersonation';

export const CREDENTIAL_IMPERSONATION_WEIGHT = 20;

/**
 * Key of the sender group. The input is expected to be the registrable domain
 * (eTLD+1) from `registrableDomain`. An empty value maps to `unknown`, so
 * malformed senders still form one group instead of many.
 */
export function senderCorrelationKey(registrableDomain: string): string {
  return `sender:${normalizeDomainPart(registrableDomain)}`;
}

/** Key of the group for one link destination (eTLD+1 of the href host). */
export function linkCorrelationKey(registrableDomain: string): string {
  return `link:${normalizeDomainPart(registrableDomain)}`;
}

function normalizeDomainPart(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : 'unknown';
}

export interface KeyedSignal {
  readonly signal: DetectedSignal;
  /** Group of the signal. `undefined` means the signal passes through uncorrelated. */
  readonly correlationKey?: string;
  /** Position of this occurrence in its source list. Required when `correlationKey` is set. */
  readonly occurrence?: SignalOccurrence;
}

export interface CorrelatedSignal {
  readonly signal: DetectedSignal;
  readonly correlationKey: string | undefined;
}

/**
 * Folds repeated occurrences of the same code within the same key into one
 * signal, in first-appearance order. The first occurrence supplies the label,
 * severity and explanation, and `scoreImpact` is not multiplied.
 */
export function correlateSignals(items: readonly KeyedSignal[]): CorrelatedSignal[] {
  const list = Array.isArray(items) ? items : [];
  const groups = new Map<string, { first: KeyedSignal; count: number; sample: SignalOccurrence[] }>();
  const valid = list.filter(isKeyedSignal);

  for (const item of valid) {
    if (item.correlationKey === undefined) continue;
    const id = groupId(item);
    const group = groups.get(id);
    if (group === undefined) {
      groups.set(id, { first: item, count: 1, sample: [occurrenceOf(item)] });
      continue;
    }
    group.count += 1;
    if (group.sample.length < CORRELATION_SAMPLE_LIMIT) group.sample.push(occurrenceOf(item));
  }

  const emitted = new Set<string>();
  const output: CorrelatedSignal[] = [];
  for (const item of valid) {
    if (item.correlationKey === undefined) {
      output.push({ signal: item.signal, correlationKey: undefined });
      continue;
    }
    const id = groupId(item);
    if (emitted.has(id)) continue;
    emitted.add(id);
    const group = groups.get(id);
    if (group === undefined) continue;
    output.push({
      signal: withOccurrences(group.first.signal, group.count, group.sample),
      correlationKey: group.first.correlationKey,
    });
  }
  return output;
}

export interface CredentialImpersonationInput {
  readonly correlated: readonly CorrelatedSignal[];
  /**
   * Whether a credential request was found in the message, by the legacy
   * content rule or by the social-engineering detector. Message-level, so it
   * joins every group that carries an impersonation signal.
   */
  readonly credentialEvidence: boolean;
}

/**
 * Builds the composite `credential_impersonation` signal when a credential
 * request and at least one impersonation signal (brand, Unicode or link text)
 * are present. Emitted at most once per message, with `occurrences.count` equal
 * to the number of groups where both are present.
 */
export function composeCredentialImpersonation(
  input: CredentialImpersonationInput
): CorrelatedSignal | undefined {
  if (input?.credentialEvidence !== true || !Array.isArray(input.correlated)) return undefined;

  const impersonation = input.correlated.filter(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      item.correlationKey !== undefined &&
      IMPERSONATION_SIGNAL_CODES.includes(item.signal.code)
  );
  if (impersonation.length === 0) return undefined;

  const groups = new Set(impersonation.map((item) => item.correlationKey));
  const sample = impersonation
    .flatMap((item) => item.signal.occurrences?.sample ?? [])
    .slice(0, CORRELATION_SAMPLE_LIMIT);

  return {
    signal: {
      code: CREDENTIAL_IMPERSONATION_CODE,
      label: 'Pedido de credencial junto com imitação',
      severity: 'high',
      scoreImpact: CREDENTIAL_IMPERSONATION_WEIGHT,
      explanation:
        'Um pedido de senha ou código aparece no mesmo grupo de evidência que um sinal de imitação (marca, Unicode ou texto de link).',
      occurrences: { count: groups.size, sample: [...sample] },
    },
    correlationKey: MESSAGE_CORRELATION_KEY,
  };
}

function isKeyedSignal(value: unknown): value is KeyedSignal {
  if (value === null || typeof value !== 'object') return false;
  const signal = (value as { signal?: unknown }).signal;
  return signal !== null && typeof signal === 'object' && typeof (signal as { code?: unknown }).code === 'string';
}

function groupId(item: KeyedSignal): string {
  return `${item.signal.code}::${item.correlationKey}`;
}

function occurrenceOf(item: KeyedSignal): SignalOccurrence {
  return item.occurrence ?? { source: 'message', index: 0 };
}

function withOccurrences(
  signal: DetectedSignal,
  count: number,
  sample: readonly SignalOccurrence[]
): DetectedSignal {
  return { ...signal, occurrences: { count, sample: [...sample] } };
}
