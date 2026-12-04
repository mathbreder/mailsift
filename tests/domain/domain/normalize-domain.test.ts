import { domainToASCII, domainToUnicode } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normalizeHostname as normalizeHostnameWithLookup } from '../../../src/domain/domain/normalize-domain';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

const normalizeHostname = (input: string) => normalizeHostnameWithLookup(input, lookupPublicSuffix);

describe('normalizeHostname — public suffixes and registrable domains', () => {
  it('uses the compound suffix co.uk as the public suffix (example.co.uk)', () => {
    const result = normalizeHostname('example.co.uk');
    expect(result.error).toBeUndefined();
    expect(result.publicSuffix).toBe('co.uk');
    expect(result.registrableDomain).toBe('example.co.uk');
  });

  it('keeps the registrable domain at the compound boundary for a subdomain', () => {
    const result = normalizeHostname('mail.example.co.uk');
    expect(result.registrableDomain).toBe('example.co.uk');
  });

  it('treats the private suffix github.io as a suffix (user.github.io)', () => {
    const result = normalizeHostname('user.github.io');
    expect(result.publicSuffix).toBe('github.io');
    expect(result.registrableDomain).toBe('user.github.io');
  });

  it('has no registrable domain when the input is itself a private suffix', () => {
    const result = normalizeHostname('github.io');
    expect(result.error).toBeUndefined();
    expect(result.registrableDomain).toBeNull();
    expect(result.publicSuffix).toBe('github.io');
  });

  it('treats a legitimate subdomain as the registrable domain (mail.example.com -> example.com)', () => {
    const result = normalizeHostname('mail.example.com');
    expect(result.registrableDomain).toBe('example.com');
    expect(result.publicSuffix).toBe('com');
    expect(result.isIp).toBe(false);
  });

  it('has no registrable domain for a single label', () => {
    const result = normalizeHostname('localhost');
    expect(result.error).toBeUndefined();
    expect(result.ascii).toBe('localhost');
    expect(result.registrableDomain).toBeNull();
  });
});

describe('normalizeHostname — IP literals', () => {
  it('detects an IPv4 literal and has no registrable domain', () => {
    const result = normalizeHostname('192.168.0.1');
    expect(result).toEqual({
      ascii: '192.168.0.1',
      unicode: '192.168.0.1',
      isIp: true,
      registrableDomain: null,
      publicSuffix: null,
    });
  });

  it('canonicalizes shortened IPv4 forms the way the WHATWG URL parser does', () => {
    const result = normalizeHostname('127.1');
    expect(result.isIp).toBe(true);
    expect(result.ascii).toBe('127.0.0.1');
  });

  it('detects a bracketed IPv6 literal and compresses it', () => {
    const result = normalizeHostname('[2001:DB8:0:0:0:0:0:1]');
    expect(result.error).toBeUndefined();
    expect(result.isIp).toBe(true);
    expect(result.ascii).toBe('2001:db8::1');
    expect(result.unicode).toBe('2001:db8::1');
    expect(result.registrableDomain).toBeNull();
  });

  it('detects a bare IPv6 literal without brackets', () => {
    const result = normalizeHostname('::1');
    expect(result.isIp).toBe(true);
    expect(result.ascii).toBe('::1');
  });

  it('does not treat an IPv4-looking domain as a domain', () => {
    expect(normalizeHostname('10.0.0.1').isIp).toBe(true);
    expect(normalizeHostname('10.example.com').isIp).toBe(false);
  });
});

describe('normalizeHostname — IDNA and punycode', () => {
  it('decodes a punycode label to Unicode for display (xn--mnchen-3ya.de)', () => {
    const result = normalizeHostname('xn--mnchen-3ya.de');
    expect(result.ascii).toBe('xn--mnchen-3ya.de');
    expect(result.unicode).toBe('münchen.de');
    expect(result.registrableDomain).toBe('xn--mnchen-3ya.de');
  });

  it('encodes a Unicode input to punycode for the canonical form', () => {
    const result = normalizeHostname('münchen.de');
    expect(result.ascii).toBe('xn--mnchen-3ya.de');
    expect(result.unicode).toBe('münchen.de');
  });

  it('matches the Unicode decoding of Node url.domainToUnicode for several labels', () => {
    const samples = [
      'xn--mnchen-3ya.de',
      'xn--fiqs8s.example',
      'xn--80ak6aa92e.com',
      'xn--pypal-4ve.com',
      'xn--bcher-kva.example',
    ];
    for (const sample of samples) {
      expect(normalizeHostname(sample).unicode).toBe(domainToUnicode(sample));
    }
  });

  it('matches the ASCII encoding of Node url.domainToASCII for Unicode input', () => {
    const samples = ['münchen.de', 'bücher.example', '中国.example'];
    for (const sample of samples) {
      expect(normalizeHostname(sample).ascii).toBe(domainToASCII(sample));
    }
  });

  it('matches a Unicode public suffix through its punycode form (example.中国)', () => {
    const result = normalizeHostname('example.中国');
    expect(result.ascii).toBe('example.xn--fiqs8s');
    expect(result.unicode).toBe('example.中国');
    expect(result.registrableDomain).toBe('example.xn--fiqs8s');
  });

  it('does not equate a homograph brand with the real brand', () => {
    const homograph = normalizeHostname('pаypal.com');
    expect(homograph.error).toBeUndefined();
    expect(homograph.ascii.startsWith('xn--')).toBe(true);
    expect(homograph.unicode).not.toBe('paypal.com');
    expect(homograph.registrableDomain).not.toBe('paypal.com');
  });

  it('does not equate a digit lookalike with the real brand (paypa1.com)', () => {
    const result = normalizeHostname('paypa1.com');
    expect(result.registrableDomain).toBe('paypa1.com');
    expect(result.registrableDomain).not.toBe('paypal.com');
  });

  it('keeps the brand label inside a longer name from becoming the registrable domain', () => {
    const result = normalizeHostname('paypal.com.evil.example');
    expect(result.registrableDomain).toBe('evil.example');
  });
});

describe('normalizeHostname — canonical form', () => {
  it('lowercases uppercase input', () => {
    const result = normalizeHostname('MAIL.Example.COM');
    expect(result.ascii).toBe('mail.example.com');
    expect(result.registrableDomain).toBe('example.com');
  });

  it('removes a single trailing dot', () => {
    const result = normalizeHostname('Example.COM.');
    expect(result.error).toBeUndefined();
    expect(result.ascii).toBe('example.com');
    expect(result.registrableDomain).toBe('example.com');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeHostname('  example.com  ').ascii).toBe('example.com');
  });
});

describe('normalizeHostname — malformed or empty input', () => {
  it.each([
    ['empty string', ''],
    ['whitespace only', '   '],
    ['embedded space', 'exa mple.com'],
    ['empty label', 'example..com'],
    ['leading dot', '.example.com'],
    ['double trailing dot', 'example.com..'],
    ['URL instead of hostname', 'http://example.com/path'],
    ['port suffix', 'paypal.com:443'],
    ['wildcard', '*.example.com'],
    ['percent-encoded', 'exa%20mple.com'],
    ['invalid IPv4 range', '999.1.1.1'],
    ['unterminated IPv6 bracket', '[::1'],
    ['bracket without colon', '[1.2.3.4]'],
    ['invalid IPv6', 'a:b:c:d'],
    ['IPv6 with injected path', '[::1]/evil]'],
  ])('returns an error without throwing for %s', (_label, input) => {
    const result = normalizeHostname(input);
    expect(result.error).toBeDefined();
    expect(result.ascii).toBe('');
    expect(result.unicode).toBe('');
    expect(result.isIp).toBe(false);
    expect(result.registrableDomain).toBeNull();
    expect(result.publicSuffix).toBeNull();
  });

  it('reports empty_input for blank input', () => {
    expect(normalizeHostname('').error).toBe('empty_input');
    expect(normalizeHostname('   ').error).toBe('empty_input');
  });

  it('reports malformed_hostname for invalid punycode', () => {
    expect(normalizeHostname('xn--.example').error).toBe('malformed_hostname');
  });

  it('does not throw for non-string input at runtime', () => {
    expect(() => normalizeHostname(undefined as unknown as string)).not.toThrow();
    expect(normalizeHostname(undefined as unknown as string).error).toBe('malformed_hostname');
  });
});
