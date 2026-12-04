/**
 * Lexical helpers for structured mail header values: RFC 5322 comments,
 * RFC 2045 quoted parameters, RFC 2231/5987 extended values (with
 * continuations) and RFC 2047 encoded words.
 *
 * Pure string logic with no external dependencies. Malformed input never
 * throws: unparseable pieces are skipped or returned unchanged.
 */

/** Maximum number of RFC 2231 continuation segments read for one parameter. */
const MAX_CONTINUATIONS = 50;

/** Parameter keys: lowercase tokens, optionally with RFC 2231 `*` markers. */
const PARAMETER_KEY = /^[a-z0-9][a-z0-9*._-]*$/;

const ENCODED_WORD = /=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

export interface ParsedHeaderValue {
  readonly value: string;
  readonly params: ReadonlyMap<string, string>;
}

interface ExtendedPiece {
  readonly encoded: boolean;
  readonly text: string;
}

/**
 * Removes RFC 5322 comments (`(...)`, nestable) while leaving quoted strings
 * untouched. Each removed comment is replaced by a single space.
 */
export function stripComments(input: string): string {
  let out = '';
  let depth = 0;
  let inQuote = false;

  for (let i = 0; i < input.length; i++) {
    const c = input[i];

    if (depth > 0) {
      if (c === '\\') {
        i++;
      } else if (c === '(') {
        depth++;
      } else if (c === ')') {
        depth--;
        if (depth === 0) out += ' ';
      }
      continue;
    }

    if (inQuote) {
      out += c;
      if (c === '\\' && i + 1 < input.length) {
        out += input[++i];
      } else if (c === '"') {
        inQuote = false;
      }
      continue;
    }

    if (c === '"') {
      inQuote = true;
      out += c;
    } else if (c === '(') {
      depth = 1;
    } else {
      out += c;
    }
  }

  return out;
}

/**
 * Splits on `separator` but ignores separators inside quoted strings.
 * Always returns at least one element.
 */
export function splitUnquoted(input: string, separator: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuote = false;

  for (let i = 0; i < input.length; i++) {
    const c = input[i];

    if (inQuote) {
      current += c;
      if (c === '\\' && i + 1 < input.length) {
        current += input[++i];
      } else if (c === '"') {
        inQuote = false;
      }
    } else if (c === '"') {
      inQuote = true;
      current += c;
    } else if (c === separator) {
      parts.push(current);
      current = '';
    } else {
      current += c;
    }
  }

  parts.push(current);
  return parts;
}

/**
 * Splits a segment into whitespace-separated tokens. A quoted string
 * (including spaces) stays inside the token it belongs to, so
 * `reason="a b"` is a single token.
 */
export function tokenize(segment: string): string[] {
  return segment.match(/(?:[^\s"]|"(?:[^"\\]|\\.)*")+/g) ?? [];
}

/**
 * Removes surrounding double quotes and resolves backslash escapes. An
 * unterminated opening quote is dropped as well, so malformed input still
 * yields the text after it.
 */
export function unquote(token: string): string {
  if (!token.startsWith('"')) return token;
  const closed = token.length >= 2 && token.endsWith('"');
  return token.slice(1, closed ? -1 : undefined).replace(/\\(.)/g, '$1');
}

/**
 * Parses a structured header (`value; key=value; ...`). The first parameter
 * occurrence wins, as RFC 2045 requires.
 */
export function parseHeaderValue(raw: string): ParsedHeaderValue {
  const [head = '', ...rest] = splitUnquoted(stripComments(raw), ';');
  const params = new Map<string, string>();

  for (const segment of rest) {
    const eq = segment.indexOf('=');
    if (eq <= 0) continue;

    const key = segment.slice(0, eq).trim().toLowerCase();
    if (!PARAMETER_KEY.test(key) || params.has(key)) continue;

    params.set(key, unquote(segment.slice(eq + 1).trim()));
  }

  return { value: head.trim(), params };
}

/**
 * Resolves a header parameter by name, preferring the extended forms:
 * `name*` (RFC 5987), then `name*N*` / `name*N` continuations (RFC 2231),
 * then the plain `name`. Returns undefined when none is present.
 */
export function resolveParameter(
  params: ReadonlyMap<string, string>,
  name: string
): string | undefined {
  const single = params.get(`${name}*`);
  if (single !== undefined) {
    return decodeExtendedPieces([{ encoded: true, text: single }]);
  }

  const pieces: ExtendedPiece[] = [];
  for (let n = 0; n < MAX_CONTINUATIONS; n++) {
    const encodedPart = params.get(`${name}*${n}*`);
    const plainPart = params.get(`${name}*${n}`);
    if (encodedPart !== undefined) {
      pieces.push({ encoded: true, text: encodedPart });
    } else if (plainPart !== undefined) {
      pieces.push({ encoded: false, text: plainPart });
    } else {
      break;
    }
  }
  if (pieces.length > 0) {
    return decodeExtendedPieces(pieces);
  }

  return params.get(name);
}

/**
 * Joins RFC 2231 pieces into one string. The charset and language prefix
 * (`charset'lang'`) is read from the first encoded piece only.
 */
function decodeExtendedPieces(pieces: readonly ExtendedPiece[]): string {
  let charset = 'utf-8';
  const chunks: Uint8Array[] = [];

  pieces.forEach((piece, index) => {
    let text = piece.text;
    if (!piece.encoded) {
      chunks.push(new TextEncoder().encode(text));
      return;
    }
    if (index === 0) {
      const prefix = /^([^']*)'[^']*'/.exec(text);
      if (prefix) {
        charset = prefix[1] || 'utf-8';
        text = text.slice(prefix[0].length);
      }
    }
    chunks.push(percentDecodeToBytes(text));
  });

  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  return decodeBytes(bytes, charset);
}

/**
 * Replaces RFC 2047 encoded words (`=?charset?B|Q?payload?=`) with their
 * decoded text. Words that fail to decode are left as written.
 */
export function decodeEncodedWords(text: string): string {
  return text
    .replace(/\?=\s+(?==\?)/g, '?=')
    .replace(ENCODED_WORD, (match, charsetSpec: string, encoding: string, payload: string) => {
      try {
        const charset = charsetSpec.split('*')[0] ?? 'utf-8';
        const bytes =
          encoding.toLowerCase() === 'b'
            ? base64ToBytes(payload)
            : percentDecodeToBytes(payload.replace(/_/g, ' ').replace(/=([0-9a-fA-F]{2})/g, '%$1'));
        return decodeBytes(bytes, charset);
      } catch {
        return match;
      }
    });
}

/** Strips ASCII control characters and surrounding whitespace from a file name. */
export function cleanFilename(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = decodeEncodedWords(value).replace(CONTROL_CHARACTERS, '').trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Percent-decodes `text` into bytes. Literal characters are UTF-8 encoded,
 * so a non-ASCII character in an extended value still round-trips.
 */
function percentDecodeToBytes(text: string): Uint8Array {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  let literal = '';

  const flushLiteral = (): void => {
    for (const byte of encoder.encode(literal)) bytes.push(byte);
    literal = '';
  };

  for (let i = 0; i < text.length; i++) {
    const hex = text.slice(i + 1, i + 3);
    if (text[i] === '%' && /^[0-9a-fA-F]{2}$/.test(hex)) {
      flushLiteral();
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      literal += text[i];
    }
  }
  flushLiteral();

  return Uint8Array.from(bytes);
}

function base64ToBytes(payload: string): Uint8Array {
  const binary = atob(payload);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Decodes bytes with the declared charset, falling back to UTF-8 for unknown labels. */
function decodeBytes(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}
