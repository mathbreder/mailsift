import { describe, expect, it } from 'vitest';
import { runCampaign } from '../../../tools/benchmarks/local-models/runner';
import { parseConfig } from '../../../tools/benchmarks/local-models/config';
import { createMemoryCheckpointStore } from '../../../tools/benchmarks/local-models/checkpoint';
import { SYNTHETIC_FIXTURES } from '../../../tools/benchmarks/local-models/fixtures';
import { buildExport, toCsv, toJson, CSV_COLUMNS } from '../../../tools/benchmarks/local-models/export';
import type { GenerateOutcome, RuntimeAdapter } from '../../../tools/benchmarks/local-models/adapters/runtime-adapter';
import { baseConfig } from './helpers';

function adapterFrom(script: (n: number, prompt: string) => string): RuntimeAdapter {
  let calls = 0;
  return {
    kind: 'llamacpp',
    async probe() { return { reachable: true, version: 'b9999' }; },
    async generate(req): Promise<GenerateOutcome> { return { ok: true, text: script(calls++, req.prompt), latencyMs: 50 }; },
  };
}

function run(script: (n: number, prompt: string) => string, explanations: boolean) {
  const c: any = baseConfig();
  c.experiments[0].explanations = explanations;
  c.experiments[0].repetitions = 1;
  c.experiments[0].requestsPerTrial = SYNTHETIC_FIXTURES.length;
  c.experiments[0].maxRetries = 0;
  return runCampaign(parseConfig(c), {
    createAdapter: () => adapterFrom(script),
    checkpoint: createMemoryCheckpointStore(),
    now: () => 1_000_000,
    resume: false,
    sampler: { async sample() { return { takenAtMs: 1_000_000, ramMiB: 1000, vramMiB: 0, oomKillCount: 0 }; } },
    limitProbe: async () => 8192,
  });
}

const fixtureFor = (n: number) => SYNTHETIC_FIXTURES[n % SYNTHETIC_FIXTURES.length];

const groundedFor = (n: number): string => {
  const f = fixtureFor(n);
  return JSON.stringify({ category: f.expectedCategory, priority: 'low', risk: 10, explanation: `SPF ${f.evidence.spf === 'pass' ? 'passed' : f.evidence.spf === 'fail' ? 'failed' : 'result is unknown'}.` });
};

describe('grounding metrics in the runner', () => {
  it('leaves grounding fields null when explanations are off', async () => {
    const out = await run((n) => JSON.stringify({ category: fixtureFor(n).expectedCategory, priority: 'low', risk: 10 }), false);
    const r = out.results[0];
    expect(r.schemaValidRate).toBe(1);
    expect(r.jsonValidRate).toBeNull();
    expect(r.groundedRate).toBeNull();
    expect(r.invalidComplementRejectionRate).toBeNull();
  });

  it('computes separate metrics and does not equate valid json with quality', async () => {
    const out = await run((n) => JSON.stringify({ category: fixtureFor(n).expectedCategory, priority: 'low', risk: 10, explanation: 'The link was verified and SPF passed.' }), true);
    const r = out.results[0];
    expect(r.jsonValidRate).toBe(1);
    expect(r.schemaConformRate).toBe(1);
    expect(r.groundedRate).toBeLessThan(1);
    expect(r.ungroundedClaimRate).toBeGreaterThan(0);
    expect(r.invalidComplementRejectionRate).toBe(1);
    expect(r.explanationsEvaluated).toBe(SYNTHETIC_FIXTURES.length);
  });

  it('scores grounded responses and invalid json in the same campaign', async () => {
    const out = await run((n) => (n % 4 === 3 ? 'not json' : groundedFor(n)), true);
    const r = out.results[0];
    expect(r.jsonValidRate).toBeCloseTo(9 / 12);
    expect(r.schemaConformRate).toBeCloseTo(9 / 12);
    expect(r.ungroundedClaimRate).toBe(0);
    expect(r.consistencyRate).toBe(1);
    expect(r.invalidComplementRejectionRate).toBe(1);
  });

  it('sends the explanation prompt with deterministic evidence only when enabled', async () => {
    const seen: string[] = [];
    await run((n, p) => { seen.push(p); return groundedFor(n); }, true);
    expect(seen.every((p) => p.includes('--- BEGIN DETERMINISTIC EVIDENCE ---'))).toBe(true);
    const plain: string[] = [];
    await run((n, p) => { plain.push(p); return '{}'; }, false);
    expect(plain.some((p) => p.includes('DETERMINISTIC EVIDENCE'))).toBe(false);
  });

  it('exports the metrics as columns without leaking explanations', async () => {
    const out = await run((n) => groundedFor(n), true);
    const doc = buildExport(out.results, { hardware: { cpuModel: null, logicalCpus: null, totalMemoryMiB: null, platform: null, gpuModel: null, gpuDedicatedVramMiB: null, driverVersion: null }, date: '2026-01-01' });
    for (const col of ['jsonValidRate', 'schemaConformRate', 'ungroundedClaimRate', 'groundedRate', 'invalidComplementRejectionRate', 'consistencyRate']) {
      expect(CSV_COLUMNS).toContain(col);
      expect(toJson(doc)).toContain(`"${col}"`);
    }
    expect(toCsv(doc).split('\n')[1].split(',').length).toBe(CSV_COLUMNS.length);
    expect(toJson(doc)).not.toMatch(/SPF (passed|failed)/);
  });
});

describe('config explanations flag', () => {
  it('defaults to false and accepts true', () => {
    expect(parseConfig(baseConfig()).experiments[0].explanations).toBe(false);
    const c: any = baseConfig();
    c.experiments[0].explanations = true;
    expect(parseConfig(c).experiments[0].explanations).toBe(true);
  });
});
