import { describe, expect, it } from 'vitest';
import { loadCorpus } from './load';
import { validateCase } from './schema';

const base = loadCorpus().find((item) => item.provenance?.reviewStatus === 'agent-reviewed' && item.groundTruth?.nature !== 'indeterminate');
const legacy = loadCorpus().find((item) => item.groundTruth === undefined);
const indeterminate = loadCorpus().find((item) => item.groundTruth?.nature === 'indeterminate');

function withProvenance(source: unknown, provenance: Record<string, unknown>): unknown {
  return { ...(source as Record<string, unknown>), provenance: { ...(source as { provenance: object }).provenance, ...provenance } };
}

describe('corpus review states (MS-22 provisional)', () => {
  it('fixtures exist for every review state the tests exercise', () => {
    expect(base).toBeDefined();
    expect(legacy).toBeDefined();
    expect(indeterminate).toBeDefined();
  });

  it.each(['agent-authored', 'agent-reviewed', 'human-reviewed', 'disputed', 'rejected'])(
    'accepts reviewStatus %s with a matching annotator',
    (reviewStatus) => {
      const annotatedBy = reviewStatus === 'human-reviewed' ? 'human' : 'agent';
      const source = reviewStatus === 'disputed' ? indeterminate : base;
      expect(validateCase(withProvenance(source, { reviewStatus, annotatedBy })).errors).toEqual([]);
    }
  );

  it('rejects an unknown review status', () => {
    const result = validateCase(withProvenance(base, { reviewStatus: 'pending-human-review' }));
    expect(result.ok).toBe(false);
  });

  it('never accepts human review credited to an agent annotator', () => {
    const result = validateCase(withProvenance(base, { reviewStatus: 'human-reviewed', annotatedBy: 'agent' }));
    expect(result.errors.join('\n')).toContain('human-reviewed requires annotatedBy "human"');
  });

  it('rejects agent-reviewed credited to a human annotator', () => {
    const result = validateCase(withProvenance(base, { reviewStatus: 'agent-reviewed', annotatedBy: 'human' }));
    expect(result.errors.join('\n')).toContain('agent-reviewed requires annotatedBy "agent"');
  });

  it('rejects an unknown annotator', () => {
    const result = validateCase(withProvenance(base, { annotatedBy: 'crowd' }));
    expect(result.ok).toBe(false);
  });

  it('keeps indeterminate cases disputed, not agent-authored or human-reviewed', () => {
    const result = validateCase(withProvenance(indeterminate, { reviewStatus: 'human-reviewed', annotatedBy: 'human' }));
    expect(result.errors.join('\n')).toContain('"disputed" until adjudicated');
  });

  it('requires annotatedBy on every case that carries provenance', () => {
    const { annotatedBy: _omit, ...rest } = base!.provenance as Record<string, unknown>;
    const result = validateCase({ ...(base as object), provenance: rest });
    expect(result.ok).toBe(false);
  });
});
