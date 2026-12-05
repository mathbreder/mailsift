/**
 * Pure string syntax helpers for image references found by the inert HTML
 * parser. Nothing here resolves, fetches or decodes a URL: values are only
 * split, unescaped and classified by their scheme text.
 *
 * `partial` in the results means the input used syntax this module does not
 * model (dynamic CSS functions, malformed srcset descriptors, unterminated
 * `url(`), so the returned list may be incomplete.
 */

export type ImageReferenceScheme = 'cid' | 'data' | 'http' | 'other' | 'relative';

export interface SyntaxExtraction {
  readonly urls: string[];
  readonly partial: boolean;
}

const ASCII_WHITESPACE = /[ \t\n\f\r]/;
const SRCSET_DESCRIPTOR = /^(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?[wxh]$/i;
const DYNAMIC_CSS_FUNCTION =
  /(?<![\w-])(?:var|env|attr|expression|image-set|-webkit-image-set|element|cross-fade|paint)\s*\(/i;
const CSS_URL_START = /(?<![\w-])url\(/gi;
const CSS_HEX_ESCAPE = /^[0-9a-f]$/i;
const MAX_CSS_CODE_POINT = 0x10ffff;
const REPLACEMENT_CHARACTER = '�';

/**
 * Classifies a URL by its scheme text only. `//host/path` (protocol-relative)
 * is `relative`, because nothing is resolved here.
 */
export function classifyReferenceScheme(url: string): ImageReferenceScheme {
  if (/^cid:/i.test(url)) return 'cid';
  if (/^data:/i.test(url)) return 'data';
  if (/^https?:/i.test(url)) return 'http';
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return 'other';
  return 'relative';
}

/**
 * Parses a `srcset` value into its candidate URLs, in order, following the
 * WHATWG candidate grammar: a URL is a run of non-whitespace characters, a
 * URL ending in commas has no descriptors, and descriptors end at a comma
 * outside parentheses. This keeps `data:` URLs containing commas intact.
 */
export function parseSrcsetUrls(value: string): SyntaxExtraction {
  const urls: string[] = [];
  let partial = false;
  let pos = 0;

  while (pos < value.length) {
    while (pos < value.length && (ASCII_WHITESPACE.test(value[pos]) || value[pos] === ',')) {
      pos += 1;
    }
    if (pos >= value.length) break;

    const urlStart = pos;
    while (pos < value.length && !ASCII_WHITESPACE.test(value[pos])) {
      pos += 1;
    }
    let url = value.slice(urlStart, pos);

    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
      if (url !== '') urls.push(url);
      continue;
    }

    const descriptorStart = pos;
    let depth = 0;
    while (pos < value.length && (depth > 0 || value[pos] !== ',')) {
      if (value[pos] === '(') depth += 1;
      else if (value[pos] === ')') depth -= 1;
      pos += 1;
    }
    if (depth !== 0) partial = true;

    const descriptors = value.slice(descriptorStart, pos).trim();
    if (descriptors !== '' && !descriptorsAreValid(descriptors)) {
      partial = true;
    }

    if (url !== '') urls.push(url);
    pos += 1;
  }

  return { urls, partial };
}

function descriptorsAreValid(descriptors: string): boolean {
  const tokens = descriptors.split(/[ \t\n\f\r]+/).filter((token) => token !== '');
  return tokens.every((token) => SRCSET_DESCRIPTOR.test(token));
}

interface CssReadResult {
  readonly value: string | null;
  readonly next: number;
}

/**
 * Extracts the static `url(...)` arguments of a CSS declaration value (for
 * example an inline `style` attribute), in order. Quoted and unquoted forms
 * are supported, with CSS escapes decoded. A `url(` whose argument is not a
 * static literal, and any dynamic function such as `var()`, marks the result
 * partial and contributes no URL.
 */
export function extractStaticCssUrls(value: string): SyntaxExtraction {
  const urls: string[] = [];
  let partial = DYNAMIC_CSS_FUNCTION.test(value);

  for (const match of value.matchAll(CSS_URL_START)) {
    const read = readCssUrlArgument(value, (match.index ?? 0) + match[0].length);
    if (read.value === null) {
      partial = true;
      continue;
    }
    if (read.value.trim() !== '') {
      urls.push(read.value.trim());
    }
  }

  return { urls, partial };
}

function readCssUrlArgument(value: string, start: number): CssReadResult {
  let pos = skipCssWhitespace(value, start);
  const quote = value[pos];

  if (quote === '"' || quote === "'") {
    const quoted = readCssString(value, pos + 1, quote);
    if (quoted.value === null) return { value: null, next: pos };
    pos = skipCssWhitespace(value, quoted.next);
    return value[pos] === ')' ? { value: quoted.value, next: pos + 1 } : { value: null, next: pos };
  }

  let text = '';
  while (pos < value.length && value[pos] !== ')' && !ASCII_WHITESPACE.test(value[pos])) {
    if (value[pos] === '"' || value[pos] === "'" || value[pos] === '(') {
      return { value: null, next: pos };
    }
    if (value[pos] === '\\') {
      const escaped = readCssEscape(value, pos);
      text += escaped.text;
      pos = escaped.next;
      continue;
    }
    text += value[pos];
    pos += 1;
  }

  pos = skipCssWhitespace(value, pos);
  return value[pos] === ')' ? { value: text, next: pos + 1 } : { value: null, next: pos };
}

function readCssString(value: string, start: number, quote: string): CssReadResult {
  let text = '';
  let pos = start;

  while (pos < value.length) {
    const char = value[pos];
    if (char === quote) {
      return { value: text, next: pos + 1 };
    }
    if (char === '\n' || char === '\r' || char === '\f') {
      return { value: null, next: pos };
    }
    if (char === '\\') {
      if (pos + 1 < value.length && (value[pos + 1] === '\n' || value[pos + 1] === '\f')) {
        pos += 2;
        continue;
      }
      const escaped = readCssEscape(value, pos);
      text += escaped.text;
      pos = escaped.next;
      continue;
    }
    text += char;
    pos += 1;
  }

  return { value: null, next: pos };
}

/**
 * Decodes one CSS escape starting at the backslash at `pos`: up to six hex
 * digits (with one optional trailing whitespace), or the escaped character
 * itself. A backslash at the end of input becomes U+FFFD.
 */
function readCssEscape(value: string, pos: number): { text: string; next: number } {
  const next = pos + 1;
  if (next >= value.length) {
    return { text: REPLACEMENT_CHARACTER, next: value.length };
  }

  let hex = '';
  let cursor = next;
  while (cursor < value.length && hex.length < 6 && CSS_HEX_ESCAPE.test(value[cursor])) {
    hex += value[cursor];
    cursor += 1;
  }

  if (hex === '') {
    return { text: value[next], next: next + 1 };
  }

  if (cursor < value.length && ASCII_WHITESPACE.test(value[cursor])) {
    cursor += 1;
  }

  const codePoint = Number.parseInt(hex, 16);
  const valid =
    codePoint !== 0 &&
    codePoint <= MAX_CSS_CODE_POINT &&
    !(codePoint >= 0xd800 && codePoint <= 0xdfff);
  return { text: valid ? String.fromCodePoint(codePoint) : REPLACEMENT_CHARACTER, next: cursor };
}

function skipCssWhitespace(value: string, start: number): number {
  let pos = start;
  while (pos < value.length && ASCII_WHITESPACE.test(value[pos])) {
    pos += 1;
  }
  return pos;
}
