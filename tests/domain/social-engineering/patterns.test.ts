import { describe, expect, it } from 'vitest';
import { normalizeForMatching } from '../../../src/domain/social-engineering/normalize';
import {
  SOCIAL_ENGINEERING_GROUPS,
  SOCIAL_ENGINEERING_PATTERNS,
} from '../../../src/domain/social-engineering/patterns';

describe('SOCIAL_ENGINEERING_PATTERNS catalog', () => {
  it('covers every group in both PT-BR and EN', () => {
    for (const group of SOCIAL_ENGINEERING_GROUPS) {
      const languages = new Set(
        SOCIAL_ENGINEERING_PATTERNS.filter((pattern) => pattern.group === group).map(
          (pattern) => pattern.language
        )
      );

      expect(languages, group).toEqual(new Set(['pt', 'en']));
    }
  });

  it('has unique ids', () => {
    const ids = SOCIAL_ENGINEERING_PATTERNS.map((pattern) => pattern.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('uses global regexes so every occurrence is found', () => {
    for (const pattern of SOCIAL_ENGINEERING_PATTERNS) {
      expect(pattern.regex.flags, pattern.id).toContain('g');
    }
  });

  it('has positive weights between 1 and 30', () => {
    for (const pattern of SOCIAL_ENGINEERING_PATTERNS) {
      expect(pattern.weight, pattern.id).toBeGreaterThanOrEqual(1);
      expect(pattern.weight, pattern.id).toBeLessThanOrEqual(30);
    }
  });
});

describe('normalizeForMatching', () => {
  it('lowercases and removes diacritics', () => {
    expect(normalizeForMatching('Você não é Ação')).toBe('voce nao e acao');
  });

  it('unifies typographic apostrophes', () => {
    expect(normalizeForMatching('Don’t share')).toBe("don't share");
  });

  it('replaces control characters with spaces and removes invisible ones', () => {
    expect(normalizeForMatching('a\u0000b\u0007c')).toBe('a b c');
    expect(normalizeForMatching('con​firme')).toBe('confirme');
  });

  it('keeps line breaks and collapses other whitespace', () => {
    expect(normalizeForMatching('um\t\tdois\r\ntres')).toBe('um dois\ntres');
  });

  it('returns an empty string for non-string input', () => {
    expect(normalizeForMatching(undefined)).toBe('');
    expect(normalizeForMatching(7)).toBe('');
  });
});
