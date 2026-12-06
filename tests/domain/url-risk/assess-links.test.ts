import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';
import {
  MAX_EMBEDDED_TARGETS,
  MAX_LINKS,
  REWRITE_RULES,
  SHORTENER_REGISTRABLE_DOMAINS,
  TRACKING_REGISTRABLE_DOMAINS,
  assessUrlRisk,
  type LinkAssessment,
  type UrlRiskSignalCode,
} from '../../../src/domain/url-risk';

denyNetwork();

function assessOne(href: unknown, visibleText?: string | null): LinkAssessment {
  const batch = assessUrlRisk([{ href: href as string, visibleText }], lookupPublicSuffix);
  const link = batch.links[0];
  if (link === undefined) {
    throw new Error('expected one assessed link');
  }
  return link;
}

function codesOf(link: LinkAssessment): UrlRiskSignalCode[] {
  return link.signals.map((signal) => signal.code);
}

function wrapperHost(id: string): string {
  const rule = REWRITE_RULES.find((candidate) => candidate.id === id);
  if (rule === undefined) {
    throw new Error(`unknown rewrite rule ${id}`);
  }
  return rule.hostSuffix;
}

function firstOf(set: ReadonlySet<string>): string {
  const [value] = set;
  if (value === undefined) {
    throw new Error('empty reference set');
  }
  return value;
}

const SAFE_LINKS_HOST = wrapperHost('microsoft-safe-links');
const TRACKING_HOST = firstOf(TRACKING_REGISTRABLE_DOMAINS);
const SHORTENER_HOST = firstOf(SHORTENER_REGISTRABLE_DOMAINS);

describe('assessUrlRisk — positive signals', () => {
  it('flags a visible domain that differs from the real destination', () => {
    const link = assessOne('https://example.test/login', 'example.org');

    expect(link.status).toBe('analyzed');
    expect(link.signals).toContainEqual({
      code: 'VISIBLE_DESTINATION_MISMATCH',
      claim: 'observed',
      scope: 'destination',
      severity: 'high',
      weight: 25,
      host: 'example.test',
      relatedHost: 'example.org',
    });
  });

  it('flags a lookalike destination when the visible domain uses a digit substitution', () => {
    const link = assessOne('https://examp1e.test/login', 'example.test');

    expect(codesOf(link)).toEqual(expect.arrayContaining(['VISIBLE_DESTINATION_MISMATCH', 'LOOKALIKE_DESTINATION']));
  });

  it('flags an IPv4 literal host', () => {
    const link = assessOne('http://192.0.2.10/account');

    expect(codesOf(link)).toContain('IP_LITERAL_HOST');
    expect(link.destinationHost).toBe('192.0.2.10');
  });

  it('flags an IPv6 literal host', () => {
    const link = assessOne('http://[2001:db8::1]/account');

    expect(codesOf(link)).toContain('IP_LITERAL_HOST');
  });

  it('flags a URL shortener', () => {
    const link = assessOne(`https://${SHORTENER_HOST}/abc`);

    expect(codesOf(link)).toContain('URL_SHORTENER');
  });

  it('flags a destination embedded in a redirect parameter', () => {
    const link = assessOne('https://example.org/out?url=https%3A%2F%2Fexample.test%2Fx');

    expect(link.signals).toContainEqual({
      code: 'EMBEDDED_REDIRECT_TARGET',
      claim: 'observed',
      scope: 'embedded',
      severity: 'low',
      weight: 5,
      host: 'example.test',
    });
    expect(codesOf(link)).toContain('EMBEDDED_TARGET_DIFFERENT_DOMAIN');
  });

  it('flags a destination that is percent-encoded twice inside a parameter', () => {
    const inner = encodeURIComponent('https://example.test/x');
    const link = assessOne(`https://example.org/go?next=${encodeURIComponent(inner)}`);

    expect(codesOf(link)).toContain('EMBEDDED_REDIRECT_TARGET');
  });

  it('flags a known rewrite whose decoded target differs from the visible domain', () => {
    const target = encodeURIComponent('https://example.test/doc');
    const link = assessOne(`https://${SAFE_LINKS_HOST}/?url=${target}`, 'example.org');

    expect(codesOf(link)).toEqual(
      expect.arrayContaining(['KNOWN_REWRITE_WRAPPER', 'VISIBLE_DESTINATION_MISMATCH']),
    );
    expect(link.signals).toContainEqual(
      expect.objectContaining({ code: 'VISIBLE_DESTINATION_MISMATCH', scope: 'embedded', host: 'example.test' }),
    );
  });

  it('flags punycode and mixed-script hosts', () => {
    const punycode = assessOne('https://xn--mnchen-3ya.example.test/');
    const mixed = assessOne('https://exаmple.test/');

    expect(codesOf(punycode)).toContain('PUNYCODE_HOST');
    expect(codesOf(mixed)).toContain('MIXED_SCRIPT_HOST');
  });

  it('flags credentials in the URL', () => {
    const link = assessOne('https://user:secret@example.test/');

    expect(codesOf(link)).toContain('USERINFO_IN_URL');
  });

  it('reports multiple independent signals for one link', () => {
    const target = encodeURIComponent('http://192.0.2.10/');
    const link = assessOne(`http://${SHORTENER_HOST}/?url=${target}`, 'example.org');

    expect(new Set(codesOf(link)).size).toBeGreaterThanOrEqual(3);
  });
});

describe('assessUrlRisk — negative cases', () => {
  it('does not flag marketing links through a tracking host when the target matches the visible domain', () => {
    const target = encodeURIComponent('https://example.org/sale');
    const link = assessOne(`https://${TRACKING_HOST}/track/click?u=abc123&url=${target}`, 'example.org');

    const codes = codesOf(link);
    expect(codes).toContain('TRACKING_HOST_EXPECTED');
    expect(codes).toContain('EMBEDDED_REDIRECT_TARGET');
    expect(codes).not.toContain('VISIBLE_DESTINATION_MISMATCH');
    expect(codes).not.toContain('EMBEDDED_TARGET_DIFFERENT_DOMAIN');
  });

  it('classifies a tracking host as an expected pattern, not an observed mismatch', () => {
    const link = assessOne(`https://${TRACKING_HOST}/track/click?u=abc123`, 'example.org');

    const tracking = link.signals.find((signal) => signal.code === 'TRACKING_HOST_EXPECTED');
    expect(tracking?.claim).toBe('expected_pattern');
  });

  it('treats a Safe Links wrapper whose target matches the visible domain as expected', () => {
    const target = encodeURIComponent('https://example.org/doc');
    const link = assessOne(`https://${SAFE_LINKS_HOST}/?url=${target}`, 'example.org');

    const codes = codesOf(link);
    expect(codes).toContain('KNOWN_REWRITE_WRAPPER');
    expect(codes).toContain('REWRITE_TARGET_MATCHES_VISIBLE');
    expect(codes).not.toContain('VISIBLE_DESTINATION_MISMATCH');
    expect(codes).not.toContain('REWRITE_TARGET_NOT_DECODED');
  });

  it('does not treat a rewrite wrapper host as a visible mismatch', () => {
    const target = encodeURIComponent('https://example.org/doc');
    const link = assessOne(`https://${SAFE_LINKS_HOST}/?url=${target}`, 'example.org');

    expect(link.signals.filter((signal) => signal.scope === 'destination').map((signal) => signal.code)).not.toContain(
      'VISIBLE_DESTINATION_MISMATCH',
    );
  });

  it('marks a rewrite whose target cannot be decoded as not verified, not as negative', () => {
    const link = assessOne(`https://${wrapperHost('mimecast-protect')}/s/opaque`, 'example.org');

    const notDecoded = link.signals.find((signal) => signal.code === 'REWRITE_TARGET_NOT_DECODED');
    expect(notDecoded?.claim).toBe('not_verified');
    expect(codesOf(link)).not.toContain('REWRITE_TARGET_MATCHES_VISIBLE');
  });

  it('reports a coherent link without signals', () => {
    const link = assessOne('https://example.org/a', 'https://example.org/b');

    expect(link).toEqual({
      index: 0,
      status: 'analyzed',
      malformedReason: null,
      destinationHost: 'example.org',
      visibleHost: 'example.org',
      signals: [],
      redirectResolution: 'not_attempted',
    });
  });

  it('treats a subdomain of the visible domain as the same site', () => {
    const link = assessOne('https://example.org/', 'www.example.org');

    expect(link.signals).toEqual([]);
  });

  it('ignores visible text that is prose rather than a destination', () => {
    const link = assessOne('https://example.test/', 'Click here to continue');

    expect(link.visibleHost).toBeNull();
    expect(link.signals).toEqual([]);
  });
});

describe('assessUrlRisk — malformed input', () => {
  it('rejects an empty href', () => {
    expect(assessOne('   ')).toMatchObject({ status: 'malformed', malformedReason: 'empty_href', signals: [] });
  });

  it('rejects a non-string href', () => {
    expect(assessOne(42)).toMatchObject({ status: 'malformed', malformedReason: 'invalid_href' });
  });

  it('rejects a href without a scheme', () => {
    expect(assessOne('example.org/path')).toMatchObject({ status: 'malformed', malformedReason: 'missing_scheme' });
  });

  it('rejects a non-http scheme', () => {
    expect(assessOne('ftp://example.test/file')).toMatchObject({
      status: 'malformed',
      malformedReason: 'unsupported_scheme',
    });
  });

  it('rejects a URL with an invalid host', () => {
    expect(assessOne('https://exa mple.test/')).toMatchObject({ status: 'malformed', malformedReason: 'invalid_url' });
  });

  it('rejects an oversized href', () => {
    const href = `https://example.test/${'a'.repeat(2100)}`;

    expect(assessOne(href)).toMatchObject({ status: 'malformed', malformedReason: 'href_too_long' });
  });

  it('ignores an oversized visible text without failing the link', () => {
    const link = assessOne('https://example.test/', 'x'.repeat(400));

    expect(link.status).toBe('analyzed');
    expect(link.visibleHost).toBeNull();
  });

  it('caps the number of analyzed links and reports the omitted count', () => {
    const many = Array.from({ length: MAX_LINKS + 5 }, () => ({ href: 'https://example.test/' }));
    const batch = assessUrlRisk(many, lookupPublicSuffix);

    expect(batch.links).toHaveLength(MAX_LINKS);
    expect(batch.truncated).toBe(true);
    expect(batch.omitted).toBe(5);
  });

  it('returns an empty batch for a non-array input', () => {
    const batch = assessUrlRisk(null as unknown as never, lookupPublicSuffix);

    expect(batch).toEqual({ links: [], truncated: false, omitted: 0 });
  });

  it('handles an empty list', () => {
    expect(assessUrlRisk([], lookupPublicSuffix)).toEqual({ links: [], truncated: false, omitted: 0 });
  });

  it('caps embedded destinations per link', () => {
    const params = Array.from({ length: MAX_EMBEDDED_TARGETS + 5 }, () => `url=${encodeURIComponent('https://example.test/')}`);
    const link = assessOne(`https://example.org/?${params.join('&')}`);

    const embedded = codesOf(link).filter((code) => code === 'EMBEDDED_REDIRECT_TARGET');
    expect(embedded).toHaveLength(MAX_EMBEDDED_TARGETS);
  });
});
