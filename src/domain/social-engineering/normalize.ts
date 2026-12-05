/**
 * Text normalization for lexical matching of social engineering patterns.
 *
 * Pure string transformation: removes diacritics, lowercases, unifies
 * apostrophes and whitespace, and strips control and invisible characters
 * that could split a phrase. Line breaks are kept because several rules are
 * line- and sentence-scoped.
 */

const INVISIBLE_CHARACTERS = /[­​-‍⁠﻿]/g;

const CONTROL_CHARACTERS = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;

const APOSTROPHE_VARIANTS = /[‘’ʼ]/g;

const NON_NEWLINE_WHITESPACE = /[^\S\n]+/g;

/**
 * Returns a lowercase, accent-free, ASCII-apostrophe version of `raw` suitable
 * for matching against the patterns in `patterns.ts`. Non-string input yields
 * an empty string.
 */
export function normalizeForMatching(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }

  return raw
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_CHARACTERS, '')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(APOSTROPHE_VARIANTS, "'")
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(NON_NEWLINE_WHITESPACE, ' ');
}
