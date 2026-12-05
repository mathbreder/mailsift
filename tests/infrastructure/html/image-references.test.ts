import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  MAX_HTML_INPUT_LENGTH,
  MAX_IMAGE_REFERENCES,
  MAX_REFERENCE_URL_LENGTH,
  extractImageReferences,
} from '../../../src/infrastructure/html/inert-html';
import {
  classifyReferenceScheme,
  extractStaticCssUrls,
  parseSrcsetUrls,
} from '../../../src/infrastructure/html/image-reference-syntax';

denyNetwork();

function summarize(html: string) {
  return extractImageReferences(html).references.map((ref) => [ref.kind, ref.scheme, ref.url]);
}

describe('extractImageReferences: positive cases', () => {
  it('reads img src as kind img with http scheme', () => {
    const result = extractImageReferences('<img src="https://example.com/logo.png" alt="">');

    expect(result.references).toEqual([
      {
        kind: 'img',
        scheme: 'http',
        url: 'https://example.com/logo.png',
        displayUrl: 'https://example.com',
        ordinal: 0,
        urlTruncated: false,
      },
    ]);
    expect(result.truncated).toBe(false);
    expect(result.partial).toBe(false);
  });

  it('reads every candidate of an img srcset and of a picture source srcset', () => {
    const html =
      '<picture><source srcset="https://example.com/a.webp 1x, https://example.net/b.webp 2x"><img src="https://example.org/c.png" srcset="https://example.org/d.png 1.5x, /e.png 3x"></picture>';

    expect(summarize(html)).toEqual([
      ['srcset', 'http', 'https://example.com/a.webp'],
      ['srcset', 'http', 'https://example.net/b.webp'],
      ['img', 'http', 'https://example.org/c.png'],
      ['srcset', 'http', 'https://example.org/d.png'],
      ['srcset', 'relative', '/e.png'],
    ]);
  });

  it('reads background on table elements', () => {
    const html =
      '<table background="https://example.com/bg.jpg"><tr><td background="https://example.net/cell.gif"></td></tr></table>';

    expect(summarize(html)).toEqual([
      ['background', 'http', 'https://example.com/bg.jpg'],
      ['background', 'http', 'https://example.net/cell.gif'],
    ]);
  });

  it('reads static url() in inline style, quoted and unquoted', () => {
    const html =
      '<div style="background-image: url(\'https://example.com/one.png\'); color: red"></div><p style="background: url(https://example.net/two.png) no-repeat"></p>';

    expect(summarize(html)).toEqual([
      ['css-url', 'http', 'https://example.com/one.png'],
      ['css-url', 'http', 'https://example.net/two.png'],
    ]);
  });

  it('reads cid and data schemes and keeps the data header only', () => {
    const html =
      '<img src="cid:logo@example.com"><img src="data:image/png;base64,iVBORw0KGgo=">';

    const result = extractImageReferences(html);

    expect(result.references.map((ref) => [ref.scheme, ref.url])).toEqual([
      ['cid', 'cid:logo@example.com'],
      ['data', 'data:image/png;base64'],
    ]);
    expect(result.references[0].displayUrl).toBe('cid:[redacted-email]');
    expect(result.references[1].displayUrl).toBe('data:image/png;base64');
  });
});

describe('extractImageReferences: negative cases', () => {
  it('returns nothing for HTML without images', () => {
    const result = extractImageReferences('<p>Hello <a href="https://example.com/">x</a></p>');

    expect(result).toEqual({ references: [], truncated: false, partial: false });
  });

  it('does not read src on elements other than img', () => {
    expect(summarize('<script src="https://example.com/x.js"></script><link href="https://example.net/s.css">')).toEqual([]);
  });

  it('does not read background on non-table elements', () => {
    expect(summarize('<div background="https://example.com/x.png"></div>')).toEqual([]);
  });

  it('marks a dynamic style as partial and yields no URL from var()', () => {
    const result = extractImageReferences('<div style="background-image: var(--bg)"></div>');

    expect(result.references).toEqual([]);
    expect(result.partial).toBe(true);
  });

  it('marks url() with a dynamic argument as partial and yields no URL', () => {
    const result = extractImageReferences('<div style="background: url(var(--src))"></div>');

    expect(result.references).toEqual([]);
    expect(result.partial).toBe(true);
  });

  it('keeps a data: URL without decoding its payload', () => {
    const payload = 'QUJD'.repeat(50);
    const result = extractImageReferences(`<img src="data:image/gif;base64,${payload}">`);

    expect(result.references).toHaveLength(1);
    expect(result.references[0].url).toBe('data:image/gif;base64');
    expect(result.references[0].url).not.toContain(payload);
    expect(result.references[0].urlTruncated).toBe(false);
  });
});

describe('extractImageReferences: malformed input', () => {
  it('extracts what is complete in a truncated document without failing', () => {
    const result = extractImageReferences(
      '<img src="https://example.com/ok.png"><img src="https://example.net/cut'
    );

    expect(result.references.map((ref) => ref.url)).toEqual(['https://example.com/ok.png']);
  });

  it('skips empty srcset and empty src without failing', () => {
    expect(summarize('<img srcset=""><img src="">')).toEqual([]);
    expect(extractImageReferences('<img srcset="">').partial).toBe(false);
  });

  it('skips attributes without a value', () => {
    expect(summarize('<img src><table background><div style></div>')).toEqual([]);
  });

  it('marks srcset with an invalid descriptor as partial but keeps the URLs', () => {
    const result = extractImageReferences(
      '<img srcset="https://example.com/a.png 2x extra, https://example.net/b.png 3q">'
    );

    expect(result.references.map((ref) => ref.url)).toEqual([
      'https://example.com/a.png',
      'https://example.net/b.png',
    ]);
    expect(result.partial).toBe(true);
  });

  it('keeps an absurdly long URL cut to the limit and flags it', () => {
    const longPath = 'a'.repeat(MAX_REFERENCE_URL_LENGTH * 3);
    const result = extractImageReferences(`<img src="https://example.com/${longPath}.png">`);

    expect(result.references).toHaveLength(1);
    expect(result.references[0].url).toHaveLength(MAX_REFERENCE_URL_LENGTH);
    expect(result.references[0].urlTruncated).toBe(true);
    expect(result.references[0].displayUrl).toBe('https://example.com');
    expect(result.truncated).toBe(true);
  });
});

describe('extractImageReferences: parser fidelity', () => {
  it('decodes entities in attribute values through the parser', () => {
    const result = extractImageReferences(
      '<img src="https://example.com/p?a=1&amp;b=2&#x2F;x">'
    );

    expect(result.references[0].url).toBe('https://example.com/p?a=1&b=2/x');
    expect(result.references[0].displayUrl).toBe('https://example.com');
  });

  it('decodes CSS escapes in static url()', () => {
    const extraction = extractStaticCssUrls('background: url("\\68 ttps\\3a \\2f\\2f\\65 xample.com/a.png")');

    expect(extraction.urls).toEqual(['https://example.com/a.png']);
    expect(extraction.partial).toBe(false);
  });

  it('removes tabs and line breaks inside a URL value', () => {
    const result = extractImageReferences('<img src="https://exa\n\tmple.com/a.png">');

    expect(result.references[0].url).toBe('https://example.com/a.png');
  });

  it('ignores <base href>: relative values stay relative and unresolved', () => {
    const result = extractImageReferences(
      '<base href="https://example.net/root/"><img src="images/a.png"><img src="//example.org/b.png">'
    );

    expect(result.references.map((ref) => [ref.scheme, ref.url])).toEqual([
      ['relative', 'images/a.png'],
      ['relative', '//example.org/b.png'],
    ]);
    expect(result.references[1].displayUrl).toBe('https://example.org');
  });

  it('redacts query strings of relative references for display', () => {
    const result = extractImageReferences('<img src="/track/pixel.gif?token=secret123">');

    expect(result.references[0].url).toBe('/track/pixel.gif?token=secret123');
    expect(result.references[0].displayUrl).toBe('/track/pixel.gif');
  });
});

describe('extractImageReferences: limits and order', () => {
  it('returns references in document order with sequential ordinals', () => {
    const html =
      '<div style="background:url(https://example.com/1.png)"><img src="https://example.net/2.png"><table background="https://example.org/3.png"></table></div>';

    const result = extractImageReferences(html);

    expect(result.references.map((ref) => [ref.ordinal, ref.kind])).toEqual([
      [0, 'css-url'],
      [1, 'img'],
      [2, 'background'],
    ]);
  });

  it('caps the count, flags truncation and does not fail', () => {
    const images = Array.from(
      { length: MAX_IMAGE_REFERENCES + 25 },
      (_, index) => `<img src="https://example.com/${index}.png">`
    ).join('');

    const result = extractImageReferences(images);

    expect(result.references).toHaveLength(MAX_IMAGE_REFERENCES);
    expect(result.references[MAX_IMAGE_REFERENCES - 1].ordinal).toBe(MAX_IMAGE_REFERENCES - 1);
    expect(result.truncated).toBe(true);
  });

  it('is not truncated when exactly the limit is reached', () => {
    const images = Array.from(
      { length: MAX_IMAGE_REFERENCES },
      (_, index) => `<img src="https://example.com/${index}.png">`
    ).join('');

    const result = extractImageReferences(images);

    expect(result.references).toHaveLength(MAX_IMAGE_REFERENCES);
    expect(result.truncated).toBe(false);
  });

  it('flags truncation when the input exceeds the HTML limit', () => {
    const html = `<img src="https://example.com/a.png">${' '.repeat(MAX_HTML_INPUT_LENGTH)}`;

    const result = extractImageReferences(html);

    expect(result.truncated).toBe(true);
    expect(result.references).toHaveLength(1);
  });
});

describe('extractImageReferences: no URL is resolved or stored with the body', () => {
  it('never returns body text, only reference fields', () => {
    const result = extractImageReferences(
      '<p>Secret body text</p><img src="https://example.com/a.png" alt="Secret alt">'
    );

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('Secret body text');
    expect(serialized).not.toContain('Secret alt');
  });
});

describe('classifyReferenceScheme', () => {
  it('classifies by scheme text only', () => {
    expect(classifyReferenceScheme('CID:x@example.com')).toBe('cid');
    expect(classifyReferenceScheme('data:,x')).toBe('data');
    expect(classifyReferenceScheme('HTTPS://example.com/')).toBe('http');
    expect(classifyReferenceScheme('ftp://example.net/a')).toBe('other');
    expect(classifyReferenceScheme('images/a.png')).toBe('relative');
    expect(classifyReferenceScheme('//example.org/a.png')).toBe('relative');
  });
});

describe('parseSrcsetUrls', () => {
  it('keeps data URLs with commas intact', () => {
    const extraction = parseSrcsetUrls('data:image/png;base64,AAAA 1x, https://example.com/b.png 2x');

    expect(extraction).toEqual({
      urls: ['data:image/png;base64,AAAA', 'https://example.com/b.png'],
      partial: false,
    });
  });

  it('accepts a candidate without a descriptor and a trailing comma', () => {
    expect(parseSrcsetUrls('https://example.com/a.png, https://example.net/b.png 2x').urls).toEqual([
      'https://example.com/a.png',
      'https://example.net/b.png',
    ]);
    expect(parseSrcsetUrls('https://example.com/a.png,https://example.net/b.png 2x').urls).toEqual([
      'https://example.com/a.png,https://example.net/b.png',
    ]);
  });

  it('returns no URLs for an empty or comma-only value', () => {
    expect(parseSrcsetUrls('')).toEqual({ urls: [], partial: false });
    expect(parseSrcsetUrls(' , ,')).toEqual({ urls: [], partial: false });
  });
});

describe('image-reference modules invariants', () => {
  const files = [
    '../../../src/infrastructure/html/inert-html.ts',
    '../../../src/infrastructure/html/image-reference-syntax.ts',
  ];
  const forbidden = [
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bconsole\./,
    /\bbrowser\.storage\b/,
    /\blocalStorage\b/,
    /\bImage\s*\(/,
    /\bnew\s+URL\s*\(/,
  ];

  for (const file of files) {
    it(`${file.split('/').pop()} contains no network, storage, logging or URL resolution calls`, () => {
      const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
      const codeLines = source
        .split(/\r?\n/)
        .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line));

      for (const pattern of forbidden) {
        expect(codeLines.filter((line) => pattern.test(line)), pattern.source).toEqual([]);
      }
    });
  }
});

describe('extractImageReferences: declared img dimensions', () => {
  it('keeps the raw width and height of an img and omits them when absent', () => {
    const result = extractImageReferences(
      '<img src="https://example.com/p.gif" width=" 1 " height="1"><img src="https://example.net/b.png">'
    );

    expect(result.references[0]).toMatchObject({ declaredWidth: '1', declaredHeight: '1' });
    expect(result.references[1]).not.toHaveProperty('declaredWidth');
    expect(result.references[1]).not.toHaveProperty('declaredHeight');
  });

  it('keeps an empty dimension attribute as an empty string', () => {
    const [reference] = extractImageReferences('<img src="https://example.com/x.png" width="">').references;

    expect(reference.declaredWidth).toBe('');
  });
});
