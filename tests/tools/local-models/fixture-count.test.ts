import { describe, expect, it } from 'vitest';
import catalog from '../../../src/shared/benchmarks/local-models.json';
import { SYNTHETIC_FIXTURES } from '../../../tools/benchmarks/local-models/fixtures';

describe('fixture count in the published catalog', () => {
  const declared = (catalog as { metricDefinitions: { fixtures: { count: number; ids: string } } })
    .metricDefinitions.fixtures;

  it('matches the number of synthetic fixtures the harness runs', () => {
    expect(declared.count).toBe(SYNTHETIC_FIXTURES.length);
  });

  it('lists the first and last fixture ids that the harness defines', () => {
    const ids = SYNTHETIC_FIXTURES.map((f) => f.id);
    expect(declared.ids).toBe(`${ids[0]} a ${ids[ids.length - 1]}`);
  });

  it('splits 60 requests evenly across the fixtures', () => {
    expect(60 % SYNTHETIC_FIXTURES.length).toBe(0);
  });
});
