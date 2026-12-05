import { describe, expect, it } from 'vitest';
import { boundedEditDistance } from '../../../src/domain/brand/index';

describe('boundedEditDistance', () => {
  it('returns 0 for equal strings', () => {
    expect(boundedEditDistance('brand', 'brand', 1)).toBe(0);
  });

  it('counts a single insertion as 1 (typosquat by extra character)', () => {
    expect(boundedEditDistance('brandx', 'brand', 1)).toBe(1);
  });

  it('counts an adjacent transposition as 1 (optimal string alignment)', () => {
    expect(boundedEditDistance('bradn', 'brand', 1)).toBe(1);
  });

  it('reports values above the bound as maxDistance + 1', () => {
    expect(boundedEditDistance('kitten', 'sitting', 1)).toBe(2);
    expect(boundedEditDistance('kitten', 'sitting', 2)).toBe(3);
  });

  it('handles empty strings against the bound', () => {
    expect(boundedEditDistance('', 'abc', 3)).toBe(3);
    expect(boundedEditDistance('', 'abc', 2)).toBe(3);
    expect(boundedEditDistance('', '', 0)).toBe(0);
  });

  it('compares code points, so one accented character is one edit', () => {
    expect(boundedEditDistance('brând', 'brand', 1)).toBe(1);
  });

  it('rejects inputs longer than the compared-length limit without computing the table', () => {
    const long = 'a'.repeat(256);
    expect(boundedEditDistance(long, long, 1)).toBe(2);
  });
});
