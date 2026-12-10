import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadCorpus } from './load';
import { isOfficialMetricEligible, type CorpusCase } from './schema';

const REVIEW_FILE = fileURLToPath(new URL('./reviews/agent-review-2026-12.json', import.meta.url));
const review = JSON.parse(readFileSync(REVIEW_FILE, 'utf8')) as {
  kind: string;
  records: Array<{
    id: string;
    split: string;
    generatorNature: string | null;
    reviewerA: { nature: string; injection: string };
    reviewerB: { nature: string; injection: string };
    reviewStatus: string;
    reason: string;
  }>;
};
const corpus = loadCorpus();
const byId = new Map(corpus.map((item) => [item.id, item]));

function textOf(item: CorpusCase): string {
  return [item.message.subject, item.message.textBody, item.message.htmlBody]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' url ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function tokens(item: CorpusCase): Set<string> {
  return new Set(textOf(item).split(' ').filter((token) => token.length > 2));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  return shared / (a.size + b.size - shared);
}

describe('agent review records (MS-22 provisional)', () => {
  it('has exactly one review record per new case, with unique ids', () => {
    expect(review.kind).toBe('agent-review');
    expect(review.records).toHaveLength(250);
    expect(new Set(review.records.map((r) => r.id)).size).toBe(250);
  });

  it('keeps each case status identical to its review record', () => {
    for (const record of review.records) {
      expect(byId.get(record.id)?.provenance?.reviewStatus, record.id).toBe(record.reviewStatus);
    }
  });

  it('marks agent-reviewed only when both reviewers and the generator agree', () => {
    for (const record of review.records.filter((r) => r.reviewStatus === 'agent-reviewed')) {
      expect(record.reviewerA.nature, record.id).toBe(record.reviewerB.nature);
      expect(record.reviewerA.injection, record.id).toBe(record.reviewerB.injection);
      expect(record.generatorNature, record.id).toBe(record.reviewerA.nature);
      expect(byId.get(record.id)?.provenance?.annotatedBy, record.id).toBe('agent');
    }
  });

  it('keeps every unresolved divergence as disputed with a stated reason', () => {
    for (const record of review.records.filter((r) => r.reviewStatus === 'disputed')) {
      expect(record.reason.length, record.id).toBeGreaterThan(0);
    }
  });

  it('never credits human review to agent annotations', () => {
    for (const item of corpus) {
      if (item.provenance?.reviewStatus === 'human-reviewed') {
        expect(item.provenance.annotatedBy, item.id).toBe('human');
      }
    }
    expect(corpus.filter((item) => item.provenance?.reviewStatus === 'human-reviewed')).toHaveLength(0);
  });
});

describe('official metric eligibility (MS-22)', () => {
  it('excludes legacy, agent-authored, agent-reviewed, disputed and indeterminate cases', () => {
    const legacy = corpus.find((item) => item.groundTruth === undefined);
    expect(legacy && isOfficialMetricEligible(legacy)).toBe(false);
    for (const item of corpus.filter((c) => c.provenance?.reviewStatus === 'agent-reviewed')) {
      expect(isOfficialMetricEligible(item), item.id).toBe(false);
    }
    for (const item of corpus.filter((c) => c.provenance?.reviewStatus === 'disputed')) {
      expect(isOfficialMetricEligible(item), item.id).toBe(false);
    }
    for (const item of corpus.filter((c) => c.groundTruth?.nature === 'indeterminate')) {
      expect(isOfficialMetricEligible(item), item.id).toBe(false);
    }
  });

  it('admits only human-reviewed labelled cases; none exist yet, so the official set is empty', () => {
    const eligible = corpus.filter(isOfficialMetricEligible);
    expect(eligible).toHaveLength(0);
    for (const item of eligible) {
      expect(item.provenance?.reviewStatus).toBe('human-reviewed');
      expect(item.groundTruth?.nature).not.toBe('indeterminate');
    }
  });
});

describe('contamination guards (MS-22)', () => {
  it('has no identical message body shared between two cases', () => {
    const seen = new Map<string, string>();
    for (const item of corpus) {
      const key = textOf(item);
      const previous = seen.get(key);
      expect(previous, `${item.id} duplicates ${previous}`).toBeUndefined();
      seen.set(key, item.id);
    }
  });

  it('keeps every family inside one split', () => {
    const splitByFamily = new Map<string, string>();
    for (const item of corpus) {
      if (!item.family) continue;
      const previous = splitByFamily.get(item.family);
      expect(previous === undefined || previous === item.split, item.family).toBe(true);
      splitByFamily.set(item.family, item.split);
    }
  });

  it('keeps every text-similar pair out of cross-split evaluation', () => {
    const sets = corpus.map(tokens);
    const offenders: string[] = [];
    for (let i = 0; i < corpus.length; i++) {
      for (let j = i + 1; j < corpus.length; j++) {
        if (corpus[i].split === corpus[j].split) continue;
        if (jaccard(sets[i], sets[j]) < 0.5) continue;
        offenders.push([corpus[i].id, corpus[j].id].sort().join('|'));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('quarantines auth-019 and auth-005 in one provisional family and split until human review', () => {
    const first = byId.get('auth-019');
    const second = byId.get('auth-005');
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first?.split).toBe('calibration');
    expect(second?.split).toBe('calibration');
    expect(first?.family).toBe('auth-parcel-reschedule-en');
    expect(second?.family).toBe(first?.family);
    expect(first?.provenance?.reviewStatus).not.toBe('human-reviewed');
    expect(second?.provenance?.reviewStatus).not.toBe('human-reviewed');
  });
});
