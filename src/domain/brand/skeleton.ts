/**
 * Approximate confusable folding for brand comparison. This is a limited
 * subset of the UTS #39 confusables data (Cyrillic, Greek, dotless i,
 * small roman numerals and a few Latin look-alikes), not the full table, and
 * it does not implement the whole UTS #39 skeleton algorithm. The only
 * multi-character confusable folded is "rn" to "m" (see `foldRnToM`).
 *
 * Pure: no I/O, no Node built-ins, no Thunderbird API.
 */

const CONFUSABLE_TO_LATIN: ReadonlyMap<string, string> = new Map([
  ['а', 'a'],
  ['е', 'e'],
  ['о', 'o'],
  ['р', 'p'],
  ['с', 'c'],
  ['у', 'y'],
  ['х', 'x'],
  ['і', 'i'],
  ['ј', 'j'],
  ['ѕ', 's'],
  ['һ', 'h'],
  ['ԁ', 'd'],
  ['ԛ', 'q'],
  ['ѡ', 'w'],
  ['ӏ', 'l'],
  ['ο', 'o'],
  ['α', 'a'],
  ['ε', 'e'],
  ['ι', 'i'],
  ['κ', 'k'],
  ['ν', 'v'],
  ['ρ', 'p'],
  ['τ', 't'],
  ['υ', 'u'],
  ['χ', 'x'],
  ['ı', 'i'],
  ['ǀ', 'l'],
  ['ⅼ', 'l'],
  ['ɡ', 'g'],
]);

const DIGIT_LOOKALIKE_TO_LETTER: ReadonlyMap<string, string> = new Map([
  ['0', 'o'],
  ['1', 'l'],
  ['3', 'e'],
  ['5', 's'],
]);

const COMBINING_MARK = /\p{M}/gu;
const LATIN_LETTER = /\p{Script=Latin}/u;
const CYRILLIC_OR_GREEK_LETTER = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/**
 * Maps non-Latin look-alike characters to their Latin counterparts. Characters
 * outside the table are returned unchanged.
 */
export function foldConfusables(label: string): string {
  let output = '';
  for (const char of label) {
    output += CONFUSABLE_TO_LATIN.get(char) ?? char;
  }
  return output;
}

/**
 * True when the label contains at least one character from the confusable table.
 */
export function hasConfusableCharacter(label: string): boolean {
  for (const char of label) {
    if (CONFUSABLE_TO_LATIN.has(char)) return true;
  }
  return false;
}

/**
 * Maps digits that are commonly used in place of letters ("paypa1" for
 * "paypal"). Only ASCII digits are folded.
 */
export function foldDigitLookalikes(label: string): string {
  let output = '';
  for (const char of label) {
    output += DIGIT_LOOKALIKE_TO_LETTER.get(char) ?? char;
  }
  return output;
}

/**
 * Maps the two-character visual look-alike "rn" to "m" ("arnazon" for
 * "amazon"). Only this pair is folded; "vv" and "w" are not, because they
 * are not part of the reviewed table.
 */
export function foldRnToM(label: string): string {
  return label.replace(/rn/g, 'm');
}

/**
 * Removes diacritics using canonical decomposition ("brand" with an accent
 * on the "a" folds to "brand").
 */
export function foldAccents(label: string): string {
  return label.normalize('NFD').replace(COMBINING_MARK, '').normalize('NFC');
}

/**
 * True when one label mixes Latin letters with Cyrillic or Greek letters.
 * Registries do not allow such labels in ordinary use, so the mix is a
 * spoofing indicator on its own, not a proof of spoofing.
 */
export function isMixedLatinAndCyrillicOrGreek(label: string): boolean {
  return LATIN_LETTER.test(label) && CYRILLIC_OR_GREEK_LETTER.test(label);
}
