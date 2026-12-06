import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadCorpus } from './load';
import {
  CATEGORIES,
  type CorpusCase,
  collectStrings,
  validateCase,
} from './schema';

const CORPUS_CASE_COUNT = 272;
const MIN_HOLDOUT_RATIO = 0.4;
const MIN_CASES_PER_CATEGORY = 3;

const EMAIL_IN_TEXT = /([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const ALLOWED_EMAIL_DOMAIN = /(^|\.)example\.(com|net|org)$/i;

const corpus: CorpusCase[] = loadCorpus();

function normalizeSubject(subject: string): string {
  return subject.trim().toLowerCase().replace(/\s+/g, ' ');
}

function bySplit(split: CorpusCase['split']): CorpusCase[] {
  return corpus.filter((item) => item.split === split);
}

describe('synthetic phishing evaluation corpus', () => {
  const scratchRoots: string[] = [];

  afterAll(() => {
    for (const root of scratchRoots) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('loads the foundation set of cases', () => {
    expect(corpus).toHaveLength(CORPUS_CASE_COUNT);
  });

  it('validates every loaded case without errors', () => {
    for (const item of corpus) {
      expect(validateCase(item), item.id).toEqual({ ok: true, errors: [] });
    }
  });

  it('gives every case a unique id', () => {
    const ids = corpus.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps calibration and holdout free of shared ids and subjects', () => {
    const calibration = bySplit('calibration');
    const holdout = bySplit('holdout');

    const calibrationIds = new Set(calibration.map((item) => item.id));
    const sharedIds = holdout.filter((item) => calibrationIds.has(item.id));
    expect(sharedIds.map((item) => item.id)).toEqual([]);

    const calibrationSubjects = new Set(
      calibration.map((item) => normalizeSubject(item.message.subject))
    );
    const sharedSubjects = holdout.filter((item) =>
      calibrationSubjects.has(normalizeSubject(item.message.subject))
    );
    expect(sharedSubjects.map((item) => item.id)).toEqual([]);
  });

  it('keeps at least 40% of the cases in the holdout split', () => {
    const ratio = bySplit('holdout').length / corpus.length;
    expect(ratio).toBeGreaterThanOrEqual(MIN_HOLDOUT_RATIO);
  });

  it('has at least three cases in every category', () => {
    for (const category of CATEGORIES) {
      const count = corpus.filter((item) => item.category === category).length;
      expect(count, category).toBeGreaterThanOrEqual(MIN_CASES_PER_CATEGORY);
    }
  });

  it('uses only example.com, example.net and example.org in email addresses', () => {
    const offenders: string[] = [];
    for (const item of corpus) {
      for (const { path, value } of collectStrings(item, item.id)) {
        for (const match of value.matchAll(EMAIL_IN_TEXT)) {
          const domain = match[2] ?? '';
          if (!ALLOWED_EMAIL_DOMAIN.test(domain)) {
            offenders.push(`${path}: ${domain}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('marks every case as synthetic with a provenance record', () => {
    for (const item of corpus) {
      expect(item.provenance?.origin, item.id).toBe('synthetic');
      expect(item.family, item.id).toBeTruthy();
    }
  });

  it('keeps every message family inside a single split', () => {
    const splitsByFamily = new Map<string, Set<string>>();
    for (const item of corpus) {
      const key = item.family ?? item.id;
      const splits = splitsByFamily.get(key) ?? new Set<string>();
      splits.add(item.split);
      splitsByFamily.set(key, splits);
    }
    const crossing = [...splitsByFamily].filter(([, splits]) => splits.size > 1).map(([key]) => key);
    expect(crossing).toEqual([]);
  });

  it('does not repeat a message body across the corpus except inside one family', () => {
    const familyByBody = new Map<string, string>();
    const clashes: string[] = [];
    for (const item of corpus) {
      const body = (item.message.textBody ?? item.message.htmlBody ?? '').trim().toLowerCase();
      const known = familyByBody.get(body);
      if (known !== undefined && known !== item.family) {
        clashes.push(item.id);
      }
      familyByBody.set(body, item.family ?? item.id);
    }
    expect(clashes).toEqual([]);
  });

  it('requires a written ground-truth rationale on annotated cases and keeps indeterminate ones pending review', () => {
    for (const item of corpus.filter((entry) => entry.groundTruth !== undefined)) {
      expect(item.groundTruth?.rationale.length, item.id).toBeGreaterThan(20);
      if (item.groundTruth?.nature === 'indeterminate') {
        expect(item.expected, item.id).toBe('indeterminate');
        expect(item.provenance?.reviewStatus, item.id).toBe('pending-human-review');
      }
    }
  });

  it('does not carry policy expectations until they are established independently', () => {
    expect(corpus.filter((item) => item.policyExpectation !== undefined)).toEqual([]);
  });

  it('rejects an invalid case directory with a loud error', () => {
    const root = mkdtempSync(join(tmpdir(), 'ms-22-corpus-'));
    scratchRoots.push(root);
    writeFileSync(
      join(root, 'broken.json'),
      JSON.stringify([
        {
          id: 'broken-001',
          language: 'en',
          category: 'domain',
          split: 'holdout',
          expected: 'suspicious',
          message: { subject: 'x', fromAddress: 'a@outside.invalid', textBody: 'hi' },
        },
      ])
    );
    expect(() => loadCorpus(root)).toThrow(/broken\.json\[0\]/);
  });
});

describe('validateCase', () => {
  const base: CorpusCase = {
    id: 'probe-001',
    language: 'en',
    category: 'domain',
    split: 'holdout',
    expected: 'suspicious',
    message: {
      subject: 'Probe',
      fromAddress: 'probe@example.net',
      textBody: 'Probe body.',
    },
  };

  it('accepts a well-formed case', () => {
    expect(validateCase(base).ok).toBe(true);
  });

  it('rejects a legitimate case labeled suspicious', () => {
    const result = validateCase({ ...base, category: 'legitimate' });
    expect(result.ok).toBe(false);
  });

  it('rejects a non-legitimate case labeled benign', () => {
    const result = validateCase({ ...base, expected: 'benign' });
    expect(result.ok).toBe(false);
  });

  it('rejects an unknown category or split', () => {
    expect(validateCase({ ...base, category: 'other' }).ok).toBe(false);
    expect(validateCase({ ...base, split: 'training' }).ok).toBe(false);
  });

  it('rejects a sender outside the example domains', () => {
    const result = validateCase({
      ...base,
      message: { ...base.message, fromAddress: 'someone@outside.invalid' },
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a link to a host outside the example domains', () => {
    const result = validateCase({
      ...base,
      message: {
        ...base.message,
        textBody: 'Open https://login.outside.invalid/verify now',
      },
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a message with neither htmlBody nor textBody', () => {
    const result = validateCase({
      ...base,
      message: { subject: 'Probe', fromAddress: 'probe@example.net' },
    });
    expect(result.ok).toBe(false);
  });

  it('rejects indeterminate ground truth that is not pending human review', () => {
    const result = validateCase({
      ...base,
      expected: 'indeterminate',
      provenance: { origin: 'synthetic', reviewStatus: 'agent-authored', guideVersion: '1.0' },
      groundTruth: { nature: 'indeterminate', rationale: 'Insufficient context to decide.' },
    });
    expect(result.ok).toBe(false);
  });

  it('rejects ground truth that disagrees with the expected family', () => {
    const result = validateCase({
      ...base,
      groundTruth: { nature: 'legitimate', rationale: 'Claimed legitimate by mistake.' },
    });
    expect(result.ok).toBe(false);
  });

  it('rejects unknown fields', () => {
    const result = validateCase({ ...base, extra: true });
    expect(result.errors.some((error) => error.includes('extra'))).toBe(true);
  });
});
