/**
 * Lexical analysis of attachment file names. Pure string logic: no bytes, no
 * I/O, no Thunderbird API. Malformed input never throws.
 *
 * Analysis always runs on the complete name. The display form produced by
 * `displayFilename` is derived from the complete name and is only meant for
 * the user interface; it must never be fed back into a detector.
 */

/**
 * Defensive upper bound on the length of a name, in UTF-16 code units. Longer
 * names are reported as `too_long`, which is unknown and never negative.
 */
export const MAX_ATTACHMENT_FILENAME_LENGTH = 1024;

/** Default length of the display form, in code points, ellipsis included. */
export const DISPLAY_FILENAME_MAX_LENGTH = 80;

/** Longest extension accepted, without the leading dot. */
const MAX_EXTENSION_LENGTH = 15;

/** Bidirectional formatting controls: LRE, RLE, PDF, LRO, RLO, LRI, RLI, FSI, PDI. */
const BIDI_CONTROL = /[‪-‮⁦-⁩]/g;

/** Controls removed from the display form: C0, DEL, C1, and bidi controls. */
const DISPLAY_STRIP = /[\u0000-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;

export type FilenameResolution =
  | { readonly status: 'analyzed'; readonly name: string }
  | { readonly status: 'missing' }
  | { readonly status: 'too_long' };

export interface NameExtensions {
  /** Lowercase final extension with its dot, for example `.exe`. */
  readonly finalExtension: string | undefined;
  /** Lowercase extension immediately before the final one, if any. */
  readonly previousExtension: string | undefined;
}

const NO_EXTENSIONS: NameExtensions = {
  finalExtension: undefined,
  previousExtension: undefined,
};

/**
 * Validates the raw name. Returns `missing` for non-strings and for names that
 * are empty once whitespace and trailing dots are removed, and `too_long` for
 * names above MAX_ATTACHMENT_FILENAME_LENGTH.
 */
export function resolveFilename(filename: unknown): FilenameResolution {
  if (typeof filename !== 'string') return { status: 'missing' };
  if (filename.length > MAX_ATTACHMENT_FILENAME_LENGTH) return { status: 'too_long' };

  const name = filename.trim();
  if (trimTrailingPadding(name).length === 0) return { status: 'missing' };

  return { status: 'analyzed', name };
}

/**
 * Finds the final and previous extensions of a complete name. Trailing spaces
 * and dots are ignored, as Windows ignores them when it opens a file, so
 * `relatorio.exe.` and `relatorio.exe ` both end in `.exe`. Spaces and dots
 * between the previous extension and the final one are padding, so
 * `relatorio.pdf   .exe` has previous extension `.pdf`.
 */
export function parseExtensions(name: string): NameExtensions {
  const core = trimTrailingPadding(name);
  const lastDot = core.lastIndexOf('.');
  if (lastDot === -1) return NO_EXTENSIONS;

  const finalExtension = toExtension(core.slice(lastDot));
  if (finalExtension === undefined) return NO_EXTENSIONS;

  const stem = trimTrailingPadding(core.slice(0, lastDot));
  const previousDot = stem.lastIndexOf('.');
  const previousExtension = previousDot === -1 ? undefined : toExtension(stem.slice(previousDot));

  return { finalExtension, previousExtension };
}

/**
 * Returns the complete name with bidi and control characters removed,
 * truncated to `maxLength` code points with a trailing ellipsis when needed.
 * Non-string input yields an empty string.
 */
export function displayFilename(
  filename: string | null | undefined,
  maxLength: number = DISPLAY_FILENAME_MAX_LENGTH
): string {
  if (typeof filename !== 'string') return '';

  const limit = Number.isInteger(maxLength) && maxLength >= 2 ? maxLength : DISPLAY_FILENAME_MAX_LENGTH;
  const sanitized = Array.from(filename.replace(DISPLAY_STRIP, '').trim());
  if (sanitized.length <= limit) return sanitized.join('');

  return `${sanitized.slice(0, limit - 1).join('')}…`;
}

/**
 * Lists the distinct bidi control code points in the complete name, in order
 * of first appearance, formatted as `U+XXXX`.
 */
export function listBidiControlCodePoints(name: string): readonly string[] {
  const found: string[] = [];
  for (const match of name.matchAll(BIDI_CONTROL)) {
    const code = `U+${(match[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
    if (!found.includes(code)) found.push(code);
  }
  return found;
}

function trimTrailingPadding(value: string): string {
  let end = value.length;
  while (end > 0 && isPadding(value[end - 1])) end--;
  return value.slice(0, end);
}

function isPadding(char: string | undefined): boolean {
  return char === '.' || (char !== undefined && /\s/.test(char));
}

/**
 * Accepts a dot-led segment as an extension only when it is short, contains no
 * inner whitespace or extra dots, and has at least one letter. Whitespace right
 * after the dot is padding, so `. exe` yields `.exe`. Versions such as `.0`
 * are therefore not extensions.
 */
function toExtension(segment: string): string | undefined {
  const body = segment.slice(1).trim().toLowerCase();
  if (body.length === 0 || body.length > MAX_EXTENSION_LENGTH) return undefined;
  if (/[\s.]/.test(body)) return undefined;
  if (!/[a-z]/.test(body)) return undefined;
  return `.${body}`;
}
