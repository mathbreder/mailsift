import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';
import { extractPlainTextUrls } from '../../../src/domain/urls/plain-text-urls';
import {
  FOREIGN_SENDER_DOMAIN_WEIGHT_BONUS,
  MAX_EMBEDDED_DEPTH,
  MAX_FORM_ONLY_WEIGHT,
  MAX_HOST_LABELS,
  MAX_SUBDOMAIN_LABELS,
  URL_RISK_SIGNAL_SPECS,
  URL_RISK_SIGNAL_CODES,
  assessUrlRisk,
  type LinkAssessment,
  type UrlRiskSignal,
  type UrlRiskSignalCode,
} from '../../../src/domain/url-risk';

denyNetwork();

function assessOne(
  href: unknown,
  visibleText?: string | null,
  options?: { senderDomain?: string | null },
): LinkAssessment {
  const batch = assessUrlRisk([{ href: href as string, visibleText }], lookupPublicSuffix, options);
  const link = batch.links[0];
  if (link === undefined) {
    throw new Error('expected one assessed link');
  }
  return link;
}

function signalsOf(link: LinkAssessment, code: UrlRiskSignalCode): UrlRiskSignal[] {
  return link.signals.filter((signal) => signal.code === code);
}

function codesOf(link: LinkAssessment): UrlRiskSignalCode[] {
  return link.signals.map((signal) => signal.code);
}

function nestedHref(hosts: readonly string[]): string {
  let inner = 'https://example.com/';
  for (let index = hosts.length - 1; index >= 0; index--) {
    inner = `https://${hosts[index]}/p?url=${encodeURIComponent(inner)}`;
  }
  return `https://example.org/out?url=${encodeURIComponent(inner)}`;
}

describe('url-risk — IP literal forms', () => {
  it('flags a decimal IPv4 host', () => {
    expect(codesOf(assessOne('http://3221225994/x'))).toContain('IP_LITERAL_HOST');
  });

  it('flags a hexadecimal IPv4 host', () => {
    expect(assessOne('http://0xC0000212/x').destinationHost).toBe('192.0.2.18');
    expect(codesOf(assessOne('http://0xC0000212/x'))).toContain('IP_LITERAL_HOST');
  });

  it('flags an octal IPv4 host', () => {
    expect(codesOf(assessOne('http://0300.0000.0002.0012/x'))).toContain('IP_LITERAL_HOST');
  });
});

describe('url-risk — unusual port', () => {
  it('flags an explicit non-default port on https', () => {
    const link = assessOne('https://example.org:8443/login');

    expect(link.signals).toContainEqual(
      expect.objectContaining({
        code: 'UNUSUAL_PORT',
        claim: 'observed',
        scope: 'destination',
        severity: 'low',
        host: 'example.org',
      }),
    );
  });

  it('flags an explicit port 443 on http, which is not the default for that scheme', () => {
    expect(codesOf(assessOne('http://example.org:443/'))).toContain('UNUSUAL_PORT');
  });

  it('does not flag the default port of the scheme', () => {
    expect(codesOf(assessOne('https://example.org:443/'))).not.toContain('UNUSUAL_PORT');
    expect(codesOf(assessOne('http://example.org:80/'))).not.toContain('UNUSUAL_PORT');
  });

  it('flags an unusual port on a redirect target embedded in a link', () => {
    const target = encodeURIComponent('https://example.net:8443/x');
    const link = assessOne(`https://example.org/out?url=${target}`);

    expect(link.signals).toContainEqual(
      expect.objectContaining({ code: 'UNUSUAL_PORT', scope: 'embedded', host: 'example.net' }),
    );
  });
});

describe('url-risk — deep subdomain and label count', () => {
  it('flags more subdomain labels than MAX_SUBDOMAIN_LABELS', () => {
    const deep = `https://${Array.from({ length: MAX_SUBDOMAIN_LABELS + 1 }, (_, i) => `s${i}`).join('.')}.example.org/`;
    const link = assessOne(deep);

    expect(codesOf(link)).toContain('DEEP_SUBDOMAIN_HOST');
    expect(signalsOf(link, 'DEEP_SUBDOMAIN_HOST')[0]).toMatchObject({ claim: 'observed', severity: 'low' });
  });

  it('does not flag subdomains up to MAX_SUBDOMAIN_LABELS', () => {
    const allowed = `https://${Array.from({ length: MAX_SUBDOMAIN_LABELS }, (_, i) => `s${i}`).join('.')}.example.org/`;

    expect(codesOf(assessOne(allowed))).not.toContain('DEEP_SUBDOMAIN_HOST');
  });

  it('does not flag a common subdomain such as mail or www', () => {
    expect(codesOf(assessOne('https://mail.example.org/inbox'))).not.toContain('DEEP_SUBDOMAIN_HOST');
    expect(codesOf(assessOne('https://www.example.com/'))).not.toContain('DEEP_SUBDOMAIN_HOST');
  });

  it('flags a host whose total label count exceeds MAX_HOST_LABELS', () => {
    const labels = Array.from({ length: MAX_HOST_LABELS + 1 }, (_, i) => `l${i}`).join('.');

    expect(codesOf(assessOne(`https://${labels}.example.com/`))).toContain('DEEP_SUBDOMAIN_HOST');
  });

  it('does not treat an IP literal as a deep subdomain', () => {
    expect(codesOf(assessOne('http://192.0.2.10/'))).not.toContain('DEEP_SUBDOMAIN_HOST');
  });
});

describe('url-risk — nested redirect depth', () => {
  it('collects the first and second levels of nested destinations', () => {
    const link = assessOne(nestedHref(['a.example.net', 'b.example.net']));
    const embedded = link.signals
      .filter((signal) => signal.code === 'EMBEDDED_REDIRECT_TARGET')
      .map((signal) => signal.host);

    expect(embedded).toEqual(['a.example.net', 'b.example.net']);
    expect(MAX_EMBEDDED_DEPTH).toBe(2);
  });

  it('does not collect a third nested level beyond MAX_EMBEDDED_DEPTH', () => {
    const link = assessOne(nestedHref(['a.example.net', 'b.example.net', 'c.example.com']));
    const hosts = link.signals.map((signal) => signal.host);

    expect(hosts).toContain('b.example.net');
    expect(hosts).not.toContain('c.example.com');
  });
});

describe('url-risk — sender-domain weighting', () => {
  it('gives an observed finding about a foreign host more weight than the base weight', () => {
    const mismatch = signalsOf(
      assessOne('https://example.com/login', 'example.org', { senderDomain: 'example.org' }),
      'VISIBLE_DESTINATION_MISMATCH',
    )[0];

    expect(mismatch?.weight).toBe(URL_RISK_SIGNAL_SPECS.VISIBLE_DESTINATION_MISMATCH.weight + FOREIGN_SENDER_DOMAIN_WEIGHT_BONUS);
  });

  it('keeps the base weight for a finding about the sender domain itself', () => {
    const credentials = signalsOf(assessOne('https://user@example.org/', null, { senderDomain: 'example.org' }), 'USERINFO_IN_URL')[0];

    expect(credentials?.weight).toBe(URL_RISK_SIGNAL_SPECS.USERINFO_IN_URL.weight);
  });

  it('weighs a form-only finding about a foreign host above any form-only finding on the sender domain', () => {
    const foreignForm = signalsOf(assessOne('http://user@example.com/', null, { senderDomain: 'example.org' }), 'USERINFO_IN_URL')[0];
    const ownForm = assessOne('http://192.0.2.10/', null, { senderDomain: '192.0.2.10' });
    const ownFormWeights = ownForm.signals.map((signal) => signal.weight);

    expect(foreignForm?.weight).toBeGreaterThan(MAX_FORM_ONLY_WEIGHT);
    expect(Math.max(...ownFormWeights)).toBeLessThanOrEqual(MAX_FORM_ONLY_WEIGHT);
    expect(foreignForm?.weight).toBeGreaterThan(Math.max(...ownFormWeights));
  });

  it('uses base weights when no sender domain is provided', () => {
    const link = assessOne('https://example.com/login', 'example.org');

    expect(signalsOf(link, 'VISIBLE_DESTINATION_MISMATCH')[0]?.weight).toBe(
      URL_RISK_SIGNAL_SPECS.VISIBLE_DESTINATION_MISMATCH.weight,
    );
  });

  it('ignores a malformed sender domain and uses base weights', () => {
    const link = assessOne('https://example.com/login', 'example.org', { senderDomain: 'not a domain' });

    expect(signalsOf(link, 'VISIBLE_DESTINATION_MISMATCH')[0]?.weight).toBe(
      URL_RISK_SIGNAL_SPECS.VISIBLE_DESTINATION_MISMATCH.weight,
    );
  });

  it('never gives a tracking expected pattern a foreign-domain bonus', () => {
    const tracking = signalsOf(
      assessOne(`https://awstrack.me/L0/${encodeURIComponent('https://example.com/')}`, 'example.org', {
        senderDomain: 'example.org',
      }),
      'TRACKING_HOST_EXPECTED',
    )[0];

    expect(tracking?.weight).toBe(URL_RISK_SIGNAL_SPECS.TRACKING_HOST_EXPECTED.weight);
  });
});

describe('url-risk — every signal code has a severity and a weight', () => {
  it('defines a spec for every enumerated code', () => {
    for (const code of URL_RISK_SIGNAL_CODES) {
      expect(URL_RISK_SIGNAL_SPECS[code]).toMatchObject({
        severity: expect.stringMatching(/^(info|low|medium|high|critical)$/),
        weight: expect.any(Number),
      });
    }
  });
});

describe('url-risk — malformed and truncated input', () => {
  it('rejects a truncated IPv6 literal', () => {
    expect(assessOne('http://[2001:db8::1')).toMatchObject({ status: 'malformed', malformedReason: 'invalid_url' });
  });

  it('rejects an empty host with a port', () => {
    expect(assessOne('https://:443/x')).toMatchObject({ status: 'malformed', malformedReason: 'invalid_url' });
  });

  it('rejects a host containing a control character', () => {
    expect(assessOne('https://exa\u0007mple.com/')).toMatchObject({ status: 'malformed' });
  });

  it('does not expose a control character that survives in the path', () => {
    const link = assessOne('https://example.org/a\u0007b?session=abc');

    expect(link.status).toBe('analyzed');
    expect(JSON.stringify(link)).not.toContain('\u0007');
    expect(JSON.stringify(link)).not.toContain('session=abc');
  });

  it('yields no embedded target for an empty redirect parameter', () => {
    const link = assessOne('https://example.org/out?url=');

    expect(link.status).toBe('analyzed');
    expect(codesOf(link)).not.toContain('EMBEDDED_REDIRECT_TARGET');
  });

  it('yields no embedded target when a redirect parameter is not an http(s) URL', () => {
    const link = assessOne('https://example.org/out?url=javascript%3Aalert(1)');

    expect(codesOf(link)).not.toContain('EMBEDDED_REDIRECT_TARGET');
  });

  it('treats an oversized nested redirect chain as bounded and does not throw', () => {
    const hosts = Array.from({ length: 6 }, (_, i) => `h${i}.example.net`);

    expect(() => assessOne(nestedHref(hosts))).not.toThrow();
  });
});

describe('url-risk — private IP text that is not a link', () => {
  it('extracts no URL from a bare private IP in prose', () => {
    const { urls } = extractPlainTextUrls('O servidor interno fica em 192.168.1.10 na rede local.');

    expect(urls).toEqual([]);
    expect(assessUrlRisk(urls.map((href) => ({ href })), lookupPublicSuffix).links).toEqual([]);
  });

  it('flags the same private IP once it is written as an http link', () => {
    const { urls } = extractPlainTextUrls('Acesse http://192.168.1.10/admin agora.');
    const batch = assessUrlRisk(urls.map((href) => ({ href })), lookupPublicSuffix);

    expect(codesOf(batch.links[0] as LinkAssessment)).toContain('IP_LITERAL_HOST');
  });
});

describe('url-risk — url findings never produce trust', () => {
  it('keeps the output free of trust or verdict fields even with many findings', () => {
    const batch = assessUrlRisk(
      [
        { href: 'http://3221225994:8443/', visibleText: 'example.org' },
        { href: nestedHref(['a.example.net']), visibleText: 'example.org' },
        { href: 'https://a.b.c.d.example.com/', visibleText: null },
      ],
      lookupPublicSuffix,
      { senderDomain: 'example.org' },
    );
    const serialized = JSON.stringify(batch);

    expect(serialized).not.toMatch(/trust|verdict|safe|score|risk_level|isSafe|isMalicious/i);
    for (const link of batch.links) {
      expect(link.redirectResolution).toBe('not_attempted');
      for (const signal of link.signals) {
        expect(Object.keys(signal).sort()).toEqual(
          expect.arrayContaining(['claim', 'code', 'scope', 'severity', 'weight']),
        );
        expect(['observed', 'expected_pattern', 'not_verified']).toContain(signal.claim);
      }
    }
  });
});
