import { describe, expect, it } from 'vitest';
import {
  checkAlignment,
  domainOfMailbox,
  resolveAlignmentDomain,
} from '../../../src/domain/authentication';
import type { PublicSuffixLookup } from '../../../src/domain/domain/public-suffix';

const lookup: PublicSuffixLookup = (hostname) => {
  const labels = hostname.split('.');
  if (labels.length < 2) return { publicSuffix: null, registrableDomain: null };
  return {
    publicSuffix: labels[labels.length - 1] ?? null,
    registrableDomain: labels.slice(-2).join('.'),
  };
};

const fromDomain = resolveAlignmentDomain('example.test', lookup);

describe('resolveAlignmentDomain', () => {
  it('normalizes case and a trailing dot and exposes the registrable domain', () => {
    expect(resolveAlignmentDomain('Mail.Example.TEST.', lookup)).toEqual({
      ascii: 'mail.example.test',
      registrableDomain: 'example.test',
    });
  });

  it.each([
    ['empty string', ''],
    ['whitespace-only string', '   '],
    ['IPv4 literal', '192.0.2.1'],
    ['malformed hostname', 'exa mple.test'],
    ['non-string value', 42],
    ['undefined', undefined],
    ['oversized value', 'a'.repeat(400)],
  ])('returns undefined for %s', (_label, value) => {
    expect(resolveAlignmentDomain(value, lookup)).toBeUndefined();
  });
});

describe('domainOfMailbox', () => {
  it('returns only the domain of a mailbox value', () => {
    const mailbox = ['bounce', 'example.org'].join('@');
    expect(domainOfMailbox(mailbox)).toBe('example.org');
    expect(domainOfMailbox(`<${mailbox}>`)).toBe('example.org');
  });

  it('returns undefined for the null sender, missing values and values without a domain', () => {
    expect(domainOfMailbox(undefined)).toBeUndefined();
    expect(domainOfMailbox('<>')).toBeUndefined();
    expect(domainOfMailbox('no-domain-here')).toBeUndefined();
    expect(domainOfMailbox('bounce@')).toBeUndefined();
  });
});

describe('checkAlignment', () => {
  it('aligns identical domains and relaxed subdomains of the same organizational domain', () => {
    expect(checkAlignment(resolveAlignmentDomain('example.test', lookup), fromDomain)).toBe('aligned');
    expect(checkAlignment(resolveAlignmentDomain('mail.example.test', lookup), fromDomain)).toBe('aligned');
  });

  it('reports misalignment for a different organizational domain', () => {
    expect(checkAlignment(resolveAlignmentDomain('forwarder.example.org', lookup), fromDomain)).toBe(
      'misaligned'
    );
  });

  it('reports misalignment when one side has no registrable domain', () => {
    expect(checkAlignment(resolveAlignmentDomain('test', lookup), fromDomain)).toBe('misaligned');
  });

  it('reports unknown, not misaligned, when either side is missing', () => {
    expect(checkAlignment(undefined, fromDomain)).toBe('unknown');
    expect(checkAlignment(resolveAlignmentDomain('example.test', lookup), undefined)).toBe('unknown');
  });
});
