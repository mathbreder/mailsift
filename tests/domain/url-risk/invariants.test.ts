import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';
import {
  REWRITE_RULES,
  URL_RISK_CLAIMS,
  URL_RISK_SIGNAL_CODES,
  assessUrlRisk,
  type UrlRiskBatch,
} from '../../../src/domain/url-risk';

denyNetwork();

const moduleRoot = resolve(fileURLToPath(new URL('../../../src/domain/url-risk', import.meta.url)));

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listSources(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

const sources = listSources(moduleRoot).map((file) => ({ file, text: readFileSync(file, 'utf8') }));

const NETWORK_OR_RUNTIME_PATTERNS: readonly RegExp[] = [
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /\bsendBeacon\b/,
  /\bnavigator\.\w+/,
  /\bchrome\.|\bbrowser\./,
  /\brequire\s*\(/,
  /\bimport\s*\(/,
  /from\s*['"]node:/,
  /from\s*['"](?:tldts|parse5)(?:\/[^'"]*)?['"]/,
  /from\s*['"](?:\.\.\/)+(?:infrastructure|application|addon|ui)(?:\/[^'"]*)?['"]/,
  /\bdns\b|\bnet\.connect\b|\bhttps?\.request\b|\bgetaddrinfo\b/,
];

const EMAIL_CONTENT_PATTERNS: readonly RegExp[] = [
  /\bEmailMessage\b/,
  /\bbodyText\b|\bbodyHtml\b|\bbodyPlain\b/,
  /\bheaderMessageId\b/,
  /\bEmailHeaders?\b/,
];

describe('url-risk module invariants — no network', () => {
  it('contains no network, DNS, browser runtime or dynamic import usage', () => {
    expect(sources.length).toBeGreaterThan(0);
    const violations = sources.flatMap(({ file, text }) =>
      NETWORK_OR_RUNTIME_PATTERNS.filter((pattern) => pattern.test(text)).map(
        (pattern) => `${file}: ${pattern.source}`,
      ),
    );

    expect(violations).toEqual([]);
  });

  it('runs fully offline when analysis is invoked', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const batch = assessUrlRisk(
      [
        { href: 'https://example.test/a', visibleText: 'example.org' },
        { href: 'http://192.0.2.10/b' },
        { href: 'https://safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.test%2F' },
      ],
      lookupPublicSuffix,
    );

    expect(batch.links).toHaveLength(3);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('url-risk module invariants — no email content', () => {
  it('does not reference email message or body types', () => {
    const violations = sources.flatMap(({ file, text }) =>
      EMAIL_CONTENT_PATTERNS.filter((pattern) => pattern.test(text)).map((pattern) => `${file}: ${pattern.source}`),
    );

    expect(violations).toEqual([]);
  });

  it('never returns path, query, fragment or visible prose in its output', () => {
    const batch = assessUrlRisk(
      [
        {
          href: 'https://example.test/secret-path-token?session=sentinel-query-value#sentinel-fragment',
          visibleText: 'Sentinel prose that is not a destination',
        },
        {
          href: 'https://user:sentinel-password@example.org/out?url=https%3A%2F%2Fexample.test%2Fsentinel-embedded',
          visibleText: 'example.net',
        },
      ],
      lookupPublicSuffix,
    );
    const serialized = JSON.stringify(batch);

    expect(serialized).not.toContain('secret-path-token');
    expect(serialized).not.toContain('sentinel-query-value');
    expect(serialized).not.toContain('sentinel-fragment');
    expect(serialized).not.toContain('sentinel-password');
    expect(serialized).not.toContain('sentinel-embedded');
    expect(serialized).not.toContain('Sentinel prose');
  });
});

describe('url-risk module invariants — signals are not verdicts', () => {
  const sampleBatch: UrlRiskBatch = assessUrlRisk(
    [
      { href: 'https://example.test/login', visibleText: 'example.org' },
      { href: 'http://192.0.2.10/' },
      { href: 'https://example.org/out?url=https%3A%2F%2Fexample.test%2F' },
      { href: 'not a url' },
    ],
    lookupPublicSuffix,
  );

  it('marks every link as redirect-unresolved', () => {
    for (const link of sampleBatch.links) {
      expect(link.redirectResolution).toBe('not_attempted');
    }
  });

  it('emits only enumerated signal codes and claim kinds', () => {
    const codes = new Set<string>(URL_RISK_SIGNAL_CODES);
    const claims = new Set<string>(URL_RISK_CLAIMS);

    for (const link of sampleBatch.links) {
      for (const signal of link.signals) {
        expect(codes.has(signal.code)).toBe(true);
        expect(claims.has(signal.claim)).toBe(true);
      }
    }
  });

  it('never emits a signal that claims a redirect was verified or resolved', () => {
    const serialized = JSON.stringify(sampleBatch);

    expect(serialized).not.toMatch(/verified_redirect|redirect_verified|resolved_redirect|REDIRECT_VERIFIED|REDIRECT_RESOLVED/i);
    expect(URL_RISK_SIGNAL_CODES.some((code) => /VERIFIED|RESOLVED/.test(code))).toBe(false);
  });

  it('keeps unverified decodings distinct from negative results', () => {
    const rule = REWRITE_RULES.find((candidate) => candidate.id === 'mimecast-protect');
    if (rule === undefined) {
      throw new Error('mimecast-protect rule missing');
    }
    const batch = assessUrlRisk([{ href: `https://${rule.hostSuffix}/s/opaque`, visibleText: 'example.org' }], lookupPublicSuffix);
    const link = batch.links[0];

    expect(link?.signals.map((signal) => signal.code)).toContain('REWRITE_TARGET_NOT_DECODED');
    expect(link?.signals.find((signal) => signal.code === 'REWRITE_TARGET_NOT_DECODED')?.claim).toBe('not_verified');
    expect(link?.redirectResolution).toBe('not_attempted');
  });
});
