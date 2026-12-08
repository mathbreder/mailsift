import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadCorpus } from './load';
import { createHumanReviewBundle, type AgentReviewRecord } from '../../scripts/lib/human-review-packet';

const reviews = JSON.parse(readFileSync(new URL('./reviews/agent-review-2026-12.json', import.meta.url), 'utf8')) as {
  records: AgentReviewRecord[];
};

describe('blind human corpus review packet', () => {
  const bundle = createHumanReviewBundle(loadCorpus(), reviews.records, () => 0.5, ['auth-019']);

  it('includes all 120 legacy cases and 17 disputed cases only', () => {
    expect(bundle.counts).toEqual({ total: 138, legacy: 120, disputed: 17, supplementalFamilyReview: 1 });
    expect(bundle.blindPacket.cases).toHaveLength(138);
    expect(bundle.adjudicationKey.entries).toHaveLength(138);
  });

  it('keeps labels, family and split out of the reviewer-facing packet', () => {
    for (const item of bundle.blindPacket.cases) {
      expect(Object.keys(item).sort()).toEqual(['annotation', 'message', 'ref']);
      expect(item).not.toHaveProperty('caseId');
      expect(item).not.toHaveProperty('family');
      expect(item).not.toHaveProperty('split');
      expect(item).not.toHaveProperty('expected');
      expect(item.annotation.nature).toBe('');
      expect(item.annotation.rationale).toBe('');
    }
  });

  it('keeps prior labels and family metadata in the separate adjudication key', () => {
    const disputed = bundle.adjudicationKey.entries.find((entry) => entry.previousReviewStatus === 'disputed');
    const legacy = bundle.adjudicationKey.entries.find((entry) => entry.previousReviewStatus === 'agent-authored');
    expect(disputed?.agentReview).toBeDefined();
    expect(disputed?.family).toBeTruthy();
    expect(legacy?.previousGroundTruth).toBeUndefined();
    expect(legacy?.family).toBe(`legacy-${legacy?.caseId}`);
  });

  it('assigns a unique opaque reference and separately requests the pending family relation review', () => {
    const refs = bundle.blindPacket.cases.map((item) => item.ref);
    expect(new Set(refs).size).toBe(138);
    expect(refs).toContain('HR-001');
    expect(refs).toContain('HR-138');
    expect(bundle.familyRelationReview.candidates).toHaveLength(1);
    expect(bundle.familyRelationReview.candidates[0].annotation).toEqual({ sameTemplate: '', rationale: '' });
    for (const item of bundle.familyRelationReview.candidates[0].cases) {
      expect(Object.keys(item).sort()).toEqual(['caseRef', 'message']);
      expect(item).not.toHaveProperty('caseId');
      expect(item).not.toHaveProperty('family');
      expect(item).not.toHaveProperty('category');
      expect(item).not.toHaveProperty('expected');
    }
    expect(bundle.adjudicationKeyRelations[0]).toMatchObject({ similarity: 0.529, status: 'awaiting-human-review' });
  });
});
