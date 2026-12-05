import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  CORRELATION_SAMPLE_LIMIT,
  CREDENTIAL_IMPERSONATION_WEIGHT,
  composeCredentialImpersonation,
  correlateSignals,
  linkCorrelationKey,
  senderCorrelationKey,
  type CorrelatedSignal,
  type KeyedSignal,
} from '../../../src/domain/security-evidence/correlation';
import type { DetectedSignal } from '../../../src/domain/security-verdict';

denyNetwork();

function signal(code: string, scoreImpact = 10): DetectedSignal {
  return {
    code,
    label: `label ${code}`,
    severity: 'medium',
    scoreImpact,
    explanation: `explanation ${code}`,
  };
}

function keyed(
  code: string,
  correlationKey: string | undefined,
  index = 0,
  source: 'sender' | 'link' | 'attachment' | 'message' = 'link'
): KeyedSignal {
  return {
    signal: signal(code),
    correlationKey,
    occurrence: { source, index },
  };
}

function correlated(code: string, correlationKey: string | undefined, index = 0): CorrelatedSignal {
  return {
    signal: { ...signal(code, 30), occurrences: { count: 1, sample: [{ source: 'link', index }] } },
    correlationKey,
  };
}

describe('correlation keys', () => {
  it('builds sender and link keys from a normalized registrable domain', () => {
    expect(senderCorrelationKey('example.com')).toBe('sender:example.com');
    expect(linkCorrelationKey('example.net')).toBe('link:example.net');
    expect(senderCorrelationKey('  Example.ORG ')).toBe('sender:example.org');
  });

  it('keeps sender and link keys in separate namespaces for the same domain', () => {
    expect(senderCorrelationKey('example.com')).not.toBe(linkCorrelationKey('example.com'));
  });

  it('maps empty or malformed domain input to one shared unknown group', () => {
    expect(senderCorrelationKey('')).toBe('sender:unknown');
    expect(senderCorrelationKey('   ')).toBe('sender:unknown');
    expect(linkCorrelationKey(undefined as unknown as string)).toBe('link:unknown');
    expect(senderCorrelationKey(42 as unknown as string)).toBe('sender:unknown');
  });
});

describe('correlateSignals: deduplication', () => {
  it('folds repeated occurrences of one code under one key into one signal with a count', () => {
    const result = correlateSignals([
      keyed('link_text_mismatch', 'link:example.net', 0),
      keyed('link_text_mismatch', 'link:example.net', 1),
      keyed('link_text_mismatch', 'link:example.net', 2),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].signal.scoreImpact).toBe(10);
    expect(result[0].signal.occurrences?.count).toBe(3);
    expect(result[0].signal.occurrences?.sample.map((ref) => ref.index)).toEqual([0, 1, 2]);
  });

  it('keeps separate contributions for the same code under different keys', () => {
    const result = correlateSignals([
      keyed('link_text_mismatch', 'link:example.net', 0),
      keyed('link_text_mismatch', 'link:example.org', 1),
    ]);

    expect(result).toHaveLength(2);
    expect(result.map((item) => item.correlationKey)).toEqual(['link:example.net', 'link:example.org']);
  });

  it('keeps separate contributions for different codes under the same key', () => {
    const result = correlateSignals([
      keyed('link_shortener', 'link:example.net', 0),
      keyed('link_text_mismatch', 'link:example.net', 0),
    ]);

    expect(result.map((item) => item.signal.code)).toEqual(['link_shortener', 'link_text_mismatch']);
  });

  it('caps the retained sample and keeps the full count', () => {
    const items = Array.from({ length: CORRELATION_SAMPLE_LIMIT + 3 }, (_, index) =>
      keyed('dangerous_attachment', 'sender:example.com', index, 'attachment')
    );
    const [only] = correlateSignals(items);

    expect(only.signal.occurrences?.count).toBe(CORRELATION_SAMPLE_LIMIT + 3);
    expect(only.signal.occurrences?.sample).toHaveLength(CORRELATION_SAMPLE_LIMIT);
    expect(only.signal.occurrences?.sample[0]).toEqual({ source: 'attachment', index: 0 });
  });

  it('passes uncorrelated signals through unchanged and without occurrences', () => {
    const passthrough = keyed('first_contact', undefined);
    const [only] = correlateSignals([passthrough]);

    expect(only.signal).toEqual(passthrough.signal);
    expect(only.signal.occurrences).toBeUndefined();
    expect(only.correlationKey).toBeUndefined();
  });

  it('keeps first-appearance order across grouped and passthrough signals', () => {
    const result = correlateSignals([
      keyed('first_contact', undefined),
      keyed('link_text_mismatch', 'link:example.net', 0),
      keyed('link_text_mismatch', 'link:example.net', 1),
      keyed('auth_dmarc_fail', 'sender:example.com', 0, 'sender'),
    ]);

    expect(result.map((item) => item.signal.code)).toEqual([
      'first_contact',
      'link_text_mismatch',
      'auth_dmarc_fail',
    ]);
  });

  it('is deterministic for the same input', () => {
    const input = [
      keyed('link_text_mismatch', 'link:example.net', 0),
      keyed('link_text_mismatch', 'link:example.net', 1),
    ];

    expect(correlateSignals(input)).toEqual(correlateSignals(input));
  });

  it('returns an empty list for an empty input', () => {
    expect(correlateSignals([])).toEqual([]);
  });
});

describe('correlateSignals: malformed input', () => {
  it('treats a non-array input as empty instead of throwing', () => {
    expect(correlateSignals(undefined as unknown as KeyedSignal[])).toEqual([]);
    expect(correlateSignals('not a list' as unknown as KeyedSignal[])).toEqual([]);
  });

  it('skips null entries and entries without a signal code', () => {
    const malformed = [
      null,
      undefined,
      'text',
      { correlationKey: 'link:example.net' },
      { signal: { label: 'no code' }, correlationKey: 'link:example.net' },
      keyed('link_text_mismatch', 'link:example.net', 0),
    ] as unknown as KeyedSignal[];

    const result = correlateSignals(malformed);

    expect(result).toHaveLength(1);
    expect(result[0].signal.code).toBe('link_text_mismatch');
  });

  it('defaults a missing occurrence to a message reference', () => {
    const item = { signal: signal('credential_request'), correlationKey: 'message' } as KeyedSignal;
    const [only] = correlateSignals([item]);

    expect(only.signal.occurrences?.sample).toEqual([{ source: 'message', index: 0 }]);
  });
});

describe('composeCredentialImpersonation', () => {
  it('emits one composite when a credential request and a brand signal share the sender group', () => {
    const composite = composeCredentialImpersonation({
      correlated: [correlated('brand_lookalike', 'sender:example.com'), correlated('credential_request', 'message')],
      credentialEvidence: true,
    });

    expect(composite?.signal.code).toBe('credential_impersonation');
    expect(composite?.signal.severity).toBe('high');
    expect(composite?.signal.scoreImpact).toBe(CREDENTIAL_IMPERSONATION_WEIGHT);
    expect(composite?.signal.occurrences?.count).toBe(1);
    expect(composite?.signal.occurrences?.sample).toEqual([{ source: 'link', index: 0 }]);
  });

  it('counts one group per impersonation key and emits a single composite', () => {
    const composite = composeCredentialImpersonation({
      correlated: [
        correlated('link_text_mismatch', 'link:example.net', 0),
        correlated('link_text_mismatch', 'link:example.org', 1),
        correlated('punycode_domain', 'sender:example.com', 0),
      ],
      credentialEvidence: true,
    });

    expect(composite?.signal.occurrences?.count).toBe(3);
    expect(composite?.signal.occurrences?.sample).toHaveLength(3);
  });

  it('does not fire without credential evidence', () => {
    expect(
      composeCredentialImpersonation({
        correlated: [correlated('brand_lookalike', 'sender:example.com')],
        credentialEvidence: false,
      })
    ).toBeUndefined();
  });

  it('does not fire without an impersonation signal', () => {
    expect(
      composeCredentialImpersonation({
        correlated: [correlated('credential_request', 'message'), correlated('link_shortener', 'link:example.net')],
        credentialEvidence: true,
      })
    ).toBeUndefined();
  });

  it('ignores impersonation signals that have no correlation key', () => {
    expect(
      composeCredentialImpersonation({
        correlated: [correlated('brand_lookalike', undefined)],
        credentialEvidence: true,
      })
    ).toBeUndefined();
  });

  it('treats malformed input as no composite instead of throwing', () => {
    expect(
      composeCredentialImpersonation({
        correlated: [correlated('brand_lookalike', 'sender:example.com')],
        credentialEvidence: 'yes' as unknown as boolean,
      })
    ).toBeUndefined();
    expect(
      composeCredentialImpersonation({
        correlated: undefined as unknown as CorrelatedSignal[],
        credentialEvidence: true,
      })
    ).toBeUndefined();
    expect(
      composeCredentialImpersonation({
        correlated: [null, 'x', correlated('brand_lookalike', 'sender:example.com')] as unknown as CorrelatedSignal[],
        credentialEvidence: true,
      })?.signal.occurrences?.count
    ).toBe(1);
  });
});

describe('privacy and offline invariants', () => {
  it('keeps occurrence references limited to source and index', () => {
    const result = correlateSignals([
      keyed('link_text_mismatch', 'link:example.net', 0),
      keyed('link_text_mismatch', 'link:example.net', 4),
    ]);

    for (const ref of result[0].signal.occurrences?.sample ?? []) {
      expect(Object.keys(ref).sort()).toEqual(['index', 'source']);
    }
  });

  it('runs without network access (fetch is denied by the suite)', () => {
    const original = globalThis.fetch;
    correlateSignals([keyed('link_text_mismatch', 'link:example.net', 0)]);

    expect(globalThis.fetch).toBe(original);
  });

  it('contains no network, socket, storage or logging calls in the module source', () => {
    const forbidden =
      /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bsendBeacon\b|\bEventSource\b|\bnode:(?:http|https|net|tls|dns|dgram)\b|\bconsole\.|\bbrowser\.storage\b|\blocalStorage\b/;
    const moduleDir = resolve(fileURLToPath(new URL('../../../src/domain/security-evidence', import.meta.url)));
    const sourceFiles = readdirSync(moduleDir).filter((name) => name.endsWith('.ts'));

    expect(sourceFiles).toContain('correlation.ts');
    const offending = sourceFiles.filter((name) => forbidden.test(readFileSync(join(moduleDir, name), 'utf8')));
    expect(offending).toEqual([]);
  });
});
