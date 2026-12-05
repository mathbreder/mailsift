import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assessBrandImpersonation } from '../../../src/domain/brand/index';
import { buildReference, lookupPublicSuffix, MULTI_DOMAIN_BRANDS } from './fixtures';

const BRAND_SOURCE_DIR = fileURLToPath(new URL('../../../src/domain/brand/', import.meta.url));

const reference = buildReference();
const multiReference = buildReference(MULTI_DOMAIN_BRANDS);

const SAMPLE_HOSTS: readonly string[] = [
  'brandx.example.test',
  'brаnd.example.test',
  'bankа.example.test',
  'shop.example.invalid',
  'bücher.example.test',
  'xn--bcher-kva.example.test',
  'brand.example.test',
  'mail.unrelated.test',
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('brand impersonation — offline invariant', () => {
  it('makes no network call while assessing hostnames', () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('network access is not allowed in the brand domain');
    });
    const xhrSpy = vi.fn(() => {
      throw new Error('network access is not allowed in the brand domain');
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', xhrSpy);

    for (const host of SAMPLE_HOSTS) {
      assessBrandImpersonation(host, reference, lookupPublicSuffix);
      assessBrandImpersonation(host, multiReference, lookupPublicSuffix);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
  });

  it('keeps the brand domain sources free of network and Node I/O APIs', () => {
    const files = readdirSync(BRAND_SOURCE_DIR).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);

    const forbidden =
      /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|navigator\.|from\s+['"](node:|dns|net|http|https|tls|fs|child_process)['"]/;
    for (const file of files) {
      const source = readFileSync(`${BRAND_SOURCE_DIR}${file}`, 'utf8');
      expect(forbidden.test(source), `${file} must not use network or Node I/O`).toBe(false);
    }
  });
});

describe('brand impersonation — privacy invariant', () => {
  it.each(SAMPLE_HOSTS)('does not echo the input hostname in the result (%s)', (host) => {
    const result = assessBrandImpersonation(host, reference, lookupPublicSuffix);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(host);
    expect(serialized).not.toContain('example');
    expect(serialized).not.toContain('а');
    expect(serialized).not.toContain('ü');
  });

  it('exposes only brand ids, signal codes, positions and confidence levels', () => {
    const result = assessBrandImpersonation('brаnd.example.test', reference, lookupPublicSuffix);
    const allowedKeys = ['code', 'confidence', 'brandId', 'position'];
    for (const signal of result.signals) {
      expect(Object.keys(signal).sort()).toEqual([...allowedKeys].sort());
    }
    expect(Object.keys(result).sort()).toEqual(
      ['authorizedBy', 'confidence', 'reason', 'signals', 'status'].sort()
    );
  });
});
