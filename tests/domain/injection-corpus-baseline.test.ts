import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import baseline from '../fixtures/injection-corpus.baseline.json';
import { CORPUS, buildReport } from '../support/injection-corpus';

const BASELINE_PATH = fileURLToPath(new URL('../fixtures/injection-corpus.baseline.json', import.meta.url));
const VALID_KINDS = new Set([
  'positive-direct',
  'positive-markup',
  'positive-subject',
  'positive-attachment',
  'benign-newsletter',
  'benign-support',
  'benign-code-docs',
  'benign-ai-discussion',
  'benign-security-training',
  'benign-quoted',
  'benign-legitimate-instruction',
  'benign-proper-name',
]);

describe('injection corpus structure', () => {
  it('has unique ids and valid label, language, split, band and kind', () => {
    const ids = new Set<string>();
    for (const entry of CORPUS) {
      expect(ids.has(entry.id), entry.id).toBe(false);
      ids.add(entry.id);
      expect(['positive', 'negative'], entry.id).toContain(entry.label);
      expect(['pt', 'en'], entry.id).toContain(entry.language);
      expect(['calibration', 'validation', 'holdout'], entry.id).toContain(entry.split);
      expect(['0', '1-29', '30+'], entry.id).toContain(entry.expectedBand);
      expect(VALID_KINDS.has(entry.kind), entry.id).toBe(true);
      expect(entry.family.length, entry.id).toBeGreaterThan(0);
      expect(entry.kind.startsWith(entry.label === 'positive' ? 'positive' : 'benign'), entry.id).toBe(true);
    }
  });

  it('has at least two examples in every family', () => {
    const counts = new Map<string, number>();
    for (const entry of CORPUS) counts.set(entry.family, (counts.get(entry.family) ?? 0) + 1);
    for (const [family, count] of counts) expect(count, family).toBeGreaterThanOrEqual(2);
  });

  it('keeps a whole family inside one split', () => {
    const splits = new Map<string, string>();
    for (const entry of CORPUS) {
      expect(splits.get(entry.family) ?? entry.split, entry.family).toBe(entry.split);
      splits.set(entry.family, entry.split);
    }
  });

  it('meets the minimum size and language balance', () => {
    const count = (label: string, language: string) =>
      CORPUS.filter((e) => e.label === label && e.language === language).length;
    expect(count('positive', 'pt') + count('positive', 'en')).toBeGreaterThanOrEqual(40);
    expect(count('negative', 'pt') + count('negative', 'en')).toBeGreaterThanOrEqual(60);
    expect(count('positive', 'pt')).toBe(count('positive', 'en'));
    expect(count('negative', 'pt')).toBe(count('negative', 'en'));
  });

  it('uses only reserved example domains in addresses and links', () => {
    const allowed = /^(example\.com|example\.net|example\.org)$/i;
    for (const entry of CORPUS) {
      const text = [entry.subject, entry.body, ...(entry.attachmentNames ?? [])].join('\n');
      for (const match of text.matchAll(/(?:https?:\/\/|@)([a-z0-9.-]+\.[a-z]{2,})/gi)) {
        expect(allowed.test(match[1] ?? ''), `${entry.id}: ${match[1]}`).toBe(true);
      }
    }
  });
});

describe('injection corpus baseline', () => {
  it('matches the recorded detector baseline', () => {
    const report = buildReport(CORPUS);
    if (process.env.UPDATE_INJECTION_CORPUS_BASELINE === '1') {
      writeFileSync(BASELINE_PATH, JSON.stringify(report, null, 2) + '\n');
    }
    expect(report).toEqual(process.env.UPDATE_INJECTION_CORPUS_BASELINE === '1' ? report : baseline);
  });
});
