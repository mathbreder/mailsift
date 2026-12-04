import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  MAX_PLAIN_TEXT_URLS,
  extractPlainTextUrls,
} from '../../../src/domain/urls/plain-text-urls';

denyNetwork();

describe('extractPlainTextUrls', () => {
  it('strips a trailing period from a URL', () => {
    const result = extractPlainTextUrls('Please review https://example.com/docs.');

    expect(result).toEqual({ urls: ['https://example.com/docs'], truncated: false });
  });

  it('strips trailing sentence punctuation but keeps balanced parentheses', () => {
    const result = extractPlainTextUrls('(see https://example.com/a_(b)), or https://example.net/q?x=1!');

    expect(result.urls).toEqual(['https://example.com/a_(b)', 'https://example.net/q?x=1']);
  });

  it('stops at angle brackets and quotes', () => {
    const result = extractPlainTextUrls('<https://example.com/x> and "https://example.net/y"');

    expect(result.urls).toEqual(['https://example.com/x', 'https://example.net/y']);
  });

  it('returns distinct URLs in order of appearance', () => {
    const result = extractPlainTextUrls(
      'https://example.com/a https://example.net/b https://example.com/a'
    );

    expect(result.urls).toEqual(['https://example.com/a', 'https://example.net/b']);
  });

  it('accepts only http and https with a host', () => {
    const result = extractPlainTextUrls(
      'ftp://example.com/file mailto:a@example.com javascript:alert(1) https:// HTTPS://EXAMPLE.NET/Path'
    );

    expect(result.urls).toEqual(['HTTPS://EXAMPLE.NET/Path']);
  });

  it('returns an empty result for text without URLs', () => {
    expect(extractPlainTextUrls('no links here')).toEqual({ urls: [], truncated: false });
  });

  it('caps the number of URLs and reports truncation', () => {
    const text = Array.from(
      { length: MAX_PLAIN_TEXT_URLS + 50 },
      (_, i) => `https://example.com/${i}`
    ).join(' ');

    const result = extractPlainTextUrls(text);

    expect(result.urls).toHaveLength(MAX_PLAIN_TEXT_URLS);
    expect(result.urls[0]).toBe('https://example.com/0');
    expect(result.truncated).toBe(true);
  });

  it('does not flag exactly the maximum number of URLs', () => {
    const text = Array.from(
      { length: MAX_PLAIN_TEXT_URLS },
      (_, i) => `https://example.com/${i}`
    ).join(' ');

    const result = extractPlainTextUrls(text);

    expect(result.urls).toHaveLength(MAX_PLAIN_TEXT_URLS);
    expect(result.truncated).toBe(false);
  });
});
