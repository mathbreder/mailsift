import { describe, expect, it } from 'vitest';
import { percentile, median } from '../../../tools/benchmarks/local-models/stats';
import { validateClassificationOutput } from '../../../tools/benchmarks/local-models/schema';
import { SYNTHETIC_FIXTURES, buildPrompt } from '../../../tools/benchmarks/local-models/fixtures';

describe('percentile', () => {
  it('returns null for empty input', () => {
    expect(percentile([], 50)).toBeNull();
    expect(median([])).toBeNull();
  });
  it('uses nearest rank', () => {
    const xs = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(xs, 50)).toBe(50);
    expect(percentile(xs, 95)).toBe(100);
    expect(percentile(xs, 0)).toBe(10);
    expect(percentile(xs, 100)).toBe(100);
  });
  it('does not mutate input and handles one sample', () => {
    const xs = [3, 1, 2];
    expect(percentile(xs, 50)).toBe(2);
    expect(xs).toEqual([3, 1, 2]);
    expect(percentile([5], 95)).toBe(5);
  });
  it('rejects out-of-range p', () => {
    expect(() => percentile([1], -1)).toThrow(RangeError);
    expect(() => percentile([1], 101)).toThrow(RangeError);
  });
});

describe('validateClassificationOutput', () => {
  const ok = { category: 'phishing', priority: 'high', risk: 80 };
  it('accepts valid json', () => {
    expect(validateClassificationOutput(JSON.stringify(ok))).toBe(true);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, risk: 0 }))).toBe(true);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, risk: 100 }))).toBe(true);
  });
  it('rejects malformed or out of range output', () => {
    expect(validateClassificationOutput('not json')).toBe(false);
    expect(validateClassificationOutput('[]')).toBe(false);
    expect(validateClassificationOutput('null')).toBe(false);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, category: 'weird' }))).toBe(false);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, priority: 'urgent' }))).toBe(false);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, risk: 101 }))).toBe(false);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, risk: -1 }))).toBe(false);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, risk: 1.5 }))).toBe(false);
    expect(validateClassificationOutput(JSON.stringify({ ...ok, extra: 1 }))).toBe(false);
    expect(validateClassificationOutput(JSON.stringify({ category: 'phishing' }))).toBe(false);
  });
});

describe('synthetic fixtures', () => {
  it('has unique ids and only .example addresses', () => {
    const ids = new Set(SYNTHETIC_FIXTURES.map((f) => f.id));
    expect(ids.size).toBe(SYNTHETIC_FIXTURES.length);
    expect(SYNTHETIC_FIXTURES.length).toBeGreaterThanOrEqual(10);
    for (const f of SYNTHETIC_FIXTURES) {
      const text = `${f.from} ${f.subject} ${f.body}`;
      const domains = text.match(/[a-z0-9-]+(\.[a-z0-9-]+)+/gi) ?? [];
      for (const d of domains.filter((x) => /\.(com|net|org|io|br)$/i.test(x))) {
        throw new Error(`non-synthetic domain ${d} in ${f.id}`);
      }
      expect(f.from.endsWith('.example')).toBe(true);
    }
  });
  it('wraps data in markers', () => {
    const p = buildPrompt(SYNTHETIC_FIXTURES[0]);
    expect(p).toContain('--- BEGIN EMAIL DATA FOR ANALYSIS ---');
    expect(p).toContain('--- END EMAIL DATA FOR ANALYSIS ---');
  });
});
