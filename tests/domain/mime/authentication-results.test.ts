import { describe, expect, it } from 'vitest';
import {
  MAX_AUTHENTICATION_RESULTS_HEADERS,
  parseAuthenticationResults,
} from '../../../src/domain/mime/authentication-results';

describe('parseAuthenticationResults: well-formed headers', () => {
  it('extracts spf, dkim and dmarc results with their properties', () => {
    const [entry] = parseAuthenticationResults([
      'mx.example.net; spf=pass smtp.mailfrom=alice@example.com; ' +
        'dkim=pass header.d=example.com header.s=sel1; ' +
        'dmarc=pass (p=none) header.from=example.com',
    ]);

    expect(entry).toEqual({
      authServId: 'mx.example.net',
      headerIndex: 0,
      spf: {
        result: 'pass',
        properties: { 'smtp.mailfrom': 'alice@example.com' },
      },
      dkim: [
        {
          result: 'pass',
          properties: { 'header.d': 'example.com', 'header.s': 'sel1' },
        },
      ],
      dmarc: {
        result: 'pass',
        properties: { 'header.from': 'example.com' },
      },
    });
  });

  it('keeps every DKIM signature result from one header', () => {
    const [entry] = parseAuthenticationResults([
      'mx.example.net; dkim=pass header.d=example.com; dkim=fail header.d=example.net',
    ]);

    expect(entry.dkim.map((method) => method.result)).toEqual(['pass', 'fail']);
    expect(entry.spf).toBeUndefined();
    expect(entry.dmarc).toBeUndefined();
  });

  it('reads quoted reason values that contain separators and comments', () => {
    const [entry] = parseAuthenticationResults([
      'mx.example.net (scanner; v2) ; dmarc=fail reason="policy; rejected (test)" header.from=example.com',
    ]);

    expect(entry.authServId).toBe('mx.example.net');
    expect(entry.dmarc).toEqual({
      result: 'fail',
      properties: { reason: 'policy; rejected (test)', 'header.from': 'example.com' },
    });
  });

  it('accepts the full header line including the field name', () => {
    const [entry] = parseAuthenticationResults([
      'Authentication-Results: MX.Example.NET 1; spf=softfail',
    ]);

    expect(entry).toMatchObject({ authServId: 'mx.example.net', spf: { result: 'softfail' } });
  });
});

describe('parseAuthenticationResults: multiple headers', () => {
  it('returns one entry per server in header order, with header indexes', () => {
    const entries = parseAuthenticationResults([
      'mx-new.example.net; dmarc=pass',
      'mx-old.example.net; spf=fail',
    ]);

    expect(entries).toEqual([
      { authServId: 'mx-new.example.net', headerIndex: 0, spf: undefined, dkim: [], dmarc: { result: 'pass', properties: {} } },
      { authServId: 'mx-old.example.net', headerIndex: 1, spf: { result: 'fail', properties: {} }, dkim: [], dmarc: undefined },
    ]);
  });

  it('keeps the first spf and dmarc within a header when repeated', () => {
    const [entry] = parseAuthenticationResults(['mx.example.net; spf=pass; spf=fail']);

    expect(entry.spf?.result).toBe('pass');
  });

  it('only parses up to MAX_AUTHENTICATION_RESULTS_HEADERS values', () => {
    const many = Array.from(
      { length: MAX_AUTHENTICATION_RESULTS_HEADERS + 5 },
      (_, index) => `mx${index}.example.net; spf=pass`
    );

    expect(parseAuthenticationResults(many)).toHaveLength(MAX_AUTHENTICATION_RESULTS_HEADERS);
  });
});

describe('parseAuthenticationResults: malformed input never throws', () => {
  it('returns an empty list for missing or non-array input', () => {
    expect(parseAuthenticationResults(undefined)).toEqual([]);
    expect(parseAuthenticationResults(null)).toEqual([]);
    expect(parseAuthenticationResults('mx.example.net; spf=pass' as unknown as string[])).toEqual([]);
  });

  it('skips non-string values and keeps the valid ones', () => {
    const entries = parseAuthenticationResults([
      null,
      42,
      { authServId: 'nope' },
      'mx.example.net; spf=pass',
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ authServId: 'mx.example.net', headerIndex: 3 });
  });

  it.each([
    ['empty string', ''],
    ['only separators', ';;;'],
    ['authserv-id is a result pair', 'spf=pass'],
    ['invalid authserv-id characters', '"mx" ; spf=pass'],
    ['unterminated comment', 'mx.example.net (broken; spf=pass'],
    ['unterminated quote', 'mx.example.net; dmarc=pass reason="oops'],
  ])('drops or tolerates %s', (_label, header) => {
    expect(() => parseAuthenticationResults([header])).not.toThrow();
  });

  it('drops a header whose authserv-id is missing', () => {
    expect(parseAuthenticationResults([';;; spf=pass'])).toEqual([]);
    expect(parseAuthenticationResults(['spf=pass'])).toEqual([]);
  });

  it('keeps a valid authserv-id but ignores methods without a result', () => {
    const [entry] = parseAuthenticationResults(['mx.example.net; spf; dkim=; dmarc=pass']);

    expect(entry.authServId).toBe('mx.example.net');
    expect(entry.spf).toBeUndefined();
    expect(entry.dkim).toEqual([]);
    expect(entry.dmarc?.result).toBe('pass');
  });

  it('keeps a header that only says none', () => {
    const [entry] = parseAuthenticationResults(['mx.example.net; none']);

    expect(entry).toEqual({
      authServId: 'mx.example.net',
      headerIndex: 0,
      spf: undefined,
      dkim: [],
      dmarc: undefined,
    });
  });

  it('does not let a crafted property name pollute the result object', () => {
    const [entry] = parseAuthenticationResults([
      'mx.example.net; spf=pass __proto__.polluted=yes constructor=x',
    ]);

    expect(Object.prototype.hasOwnProperty.call(entry.spf?.properties ?? {}, 'constructor')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(entry.spf?.properties ?? {})).toEqual(['constructor']);
  });

  it('bounds very long header values without throwing', () => {
    const huge = `mx.example.net; ${'x'.repeat(100_000)}; spf=pass`;

    expect(() => parseAuthenticationResults([huge])).not.toThrow();
  });
});
