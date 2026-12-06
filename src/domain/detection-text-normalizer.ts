/**
 * Detection-only text normalization (MS-83, PI-04).
 *
 * The result feeds the injection rules and nothing else: it is never sent to
 * the AI, shown, logged or stored. Every step is explicit and linear in the
 * input length, with no recursive decoding:
 *   1. remove invisible format characters (zero width, bidi controls,
 *      soft hyphen, BOM, variation selectors, tag characters);
 *   2. apply Unicode NFKC (UAX #15), which composes NFD input and folds
 *      compatibility forms such as full-width letters;
 *   3. map a small table of Cyrillic and Greek letters that look like Latin
 *      letters to those Latin letters.
 *
 * Not covered: the full UTS #39 confusables set, other scripts, encodings
 * (base64, percent, HTML entities, rot13), leetspeak, and spacing or
 * punctuation inserted between letters.
 */

const INVISIBLE_FORMAT_CHARS =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\uFEFF\u{E0001}\u{E0020}-\u{E007F}]/gu;

const NON_ASCII = /[^\x00-\x7F]/;

/**
 * Cyrillic and Greek letters rendered like a Latin letter in common fonts.
 * Partial by design: only the most common look-alikes, used for detection
 * only. A mapped letter is a sign of obfuscation, not proof of bad faith.
 */
export const DETECTION_CONFUSABLES: Readonly<Record<string, string>> = {
  'а': 'a', 'в': 'b', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x',
  'і': 'i', 'ј': 'j', 'ѕ': 's', 'ӏ': 'l', 'ԁ': 'd', 'һ': 'h', 'ԛ': 'q', 'ԝ': 'w',
  'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X',
  'І': 'I', 'Ј': 'J', 'Ѕ': 'S',
  'ο': 'o', 'ν': 'v', 'ρ': 'p', 'ι': 'i', 'κ': 'k', 'υ': 'u',
  'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T',
  'Υ': 'Y', 'Χ': 'X',
};

const CONFUSABLE_CHARS = new RegExp(`[${Object.keys(DETECTION_CONFUSABLES).join('')}]`, 'g');

/**
 * Returns the text as the detector should read it. Pure and total: pure
 * ASCII is returned untouched (same decision as before MS-83), and a string
 * that cannot be normalized falls back to the invisible-character-free input
 * instead of throwing.
 */
export function normalizeForDetection(text: string): string {
  if (!NON_ASCII.test(text)) {
    return text;
  }
  const stripped = text.replace(INVISIBLE_FORMAT_CHARS, '');
  let composed: string;
  try {
    composed = stripped.normalize('NFKC');
  } catch {
    composed = stripped;
  }
  return composed.replace(CONFUSABLE_CHARS, (char) => DETECTION_CONFUSABLES[char] ?? char);
}

export interface BoundedNormalization {
  readonly text: string;
  readonly truncated: boolean;
}

/**
 * Normalizes like `normalizeForDetection` and then caps the result at
 * `maxChars`. NFKC can expand text (U+FDFA becomes 18 characters), so the cap
 * applies after normalization. `truncated` is true when characters were cut.
 */
export function normalizeForDetectionBounded(text: string, maxChars: number): BoundedNormalization {
  const normalized = normalizeForDetection(text);
  if (normalized.length <= maxChars) {
    return { text: normalized, truncated: false };
  }
  return { text: normalized.slice(0, maxChars), truncated: true };
}
