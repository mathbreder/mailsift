import { describe, expect, it } from 'vitest';
import { registrableDomain as registrableDomainWithLookup } from '../../../src/domain/security-signal-detector';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

const registrableDomain = (hostname: string) => registrableDomainWithLookup(hostname, lookupPublicSuffix);

describe('registrableDomain (PSL-backed)', () => {
  it.each([
    ['mail.example.com', 'example.com'],
    ['example.com', 'example.com'],
    ['MAIL.Example.COM.', 'example.com'],
    ['bank.example.com.br', 'example.com.br'],
    ['example.co.uk', 'example.co.uk'],
    ['mail.example.co.uk', 'example.co.uk'],
    ['user.github.io', 'user.github.io'],
    ['github.io', 'github.io'],
    ['10.0.0.1', '10.0.0.1'],
    ['localhost', 'localhost'],
    ['a..b', 'a.b'],
  ])('registrableDomain(%s) === %s', (input, expected) => {
    expect(registrableDomain(input)).toBe(expected);
  });

  it('returns the ASCII form for a Unicode hostname', () => {
    expect(registrableDomain('mail.münchen.de')).toBe('xn--mnchen-3ya.de');
  });

  it('returns the empty string for empty input', () => {
    expect(registrableDomain('')).toBe('');
  });
});
