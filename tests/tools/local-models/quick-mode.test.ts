import { describe, expect, it } from 'vitest';
import { runCampaign, type RunnerDeps } from '../../../tools/benchmarks/local-models/runner';
import { configHash, parseConfig } from '../../../tools/benchmarks/local-models/config';
import { createMemoryCheckpointStore } from '../../../tools/benchmarks/local-models/checkpoint';
import { SYNTHETIC_FIXTURES } from '../../../tools/benchmarks/local-models/fixtures';
import type { GenerateOutcome, RuntimeAdapter } from '../../../tools/benchmarks/local-models/adapters/runtime-adapter';
import type { ScenarioResult } from '../../../tools/benchmarks/local-models/result';
import { baseConfig } from './helpers';

const quickConfig = (quick: Record<string, unknown>) => ({ ...baseConfig(), quick });

const validQuick = { fixtureCount: 3, totalTimeLimitSec: 90, warmup: true, reuseFrom: null };

function validJson(i: number): string {
  return JSON.stringify({ category: SYNTHETIC_FIXTURES[i % SYNTHETIC_FIXTURES.length].expectedCategory, priority: 'low', risk: 10 });
}

function recordingAdapter(): RuntimeAdapter & { prompts: string[] } {
  const adapter = {
    kind: 'llamacpp' as const,
    prompts: [] as string[],
    async probe() {
      return { reachable: true, version: 'b9999' };
    },
    async generate(req: { prompt: string }): Promise<GenerateOutcome> {
      adapter.prompts.push(req.prompt);
      return { ok: true, text: validJson(adapter.prompts.length - 1), latencyMs: 100 };
    },
  };
  return adapter;
}

function deps(adapter: RuntimeAdapter, extra: Partial<RunnerDeps> = {}): RunnerDeps {
  return { createAdapter: () => adapter, checkpoint: createMemoryCheckpointStore(), now: () => 1_000_000, resume: false, ...extra };
}

describe('quick mode configuration', () => {
  it('accepts valid quick settings and keeps them in the parsed config', () => {
    const parsed = parseConfig(quickConfig(validQuick));
    expect(parsed.quick).toEqual(validQuick);
  });

  it('defaults to no quick mode', () => {
    expect(parseConfig(baseConfig()).quick).toBeNull();
  });

  it('rejects fixture counts outside 3 to 5', () => {
    expect(() => parseConfig(quickConfig({ ...validQuick, fixtureCount: 2 }))).toThrow(/fixtureCount/);
    expect(() => parseConfig(quickConfig({ ...validQuick, fixtureCount: 6 }))).toThrow(/fixtureCount/);
  });

  it('rejects time limits outside 60 to 120 seconds', () => {
    expect(() => parseConfig(quickConfig({ ...validQuick, totalTimeLimitSec: 59 }))).toThrow(/totalTimeLimitSec/);
    expect(() => parseConfig(quickConfig({ ...validQuick, totalTimeLimitSec: 121 }))).toThrow(/totalTimeLimitSec/);
    expect(() => parseConfig(quickConfig({ ...validQuick, totalTimeLimitSec: 90.5 }))).toThrow(/totalTimeLimitSec/);
  });

  it('rejects a non-boolean warmup', () => {
    expect(() => parseConfig(quickConfig({ ...validQuick, warmup: 'yes' }))).toThrow(/warmup/);
  });

  it('rejects experiments that mix runtimes in quick mode', () => {
    const c = quickConfig(validQuick) as any;
    c.experiments.push({ ...c.experiments[0], id: 'ollama-q4', runtime: 'ollama', baseUrl: 'http://127.0.0.1:11434' });
    expect(() => parseConfig(c)).toThrow(/one runtime at a time/);
  });

  it('changes the config hash when quick settings change', () => {
    const plain = parseConfig(baseConfig());
    const quick = parseConfig(quickConfig(validQuick));
    const other = parseConfig(quickConfig({ ...validQuick, fixtureCount: 5 }));
    expect(configHash(quick)).not.toBe(configHash(plain));
    expect(configHash(quick)).not.toBe(configHash(other));
  });
});

describe('quick mode run', () => {
  it('uses only the first fixtureCount fixtures', async () => {
    const adapter = recordingAdapter();
    const out = await runCampaign(parseConfig(quickConfig({ ...validQuick, warmup: false })), deps(adapter));
    const allowed = SYNTHETIC_FIXTURES.slice(0, 3).map((f) => f.subject);
    for (const prompt of adapter.prompts) {
      expect(allowed.some((subject) => prompt.includes(subject))).toBe(true);
    }
    expect(out.results[0].fixtureCount).toBe(3);
  });

  it('sends one warmup request that is not counted in requests or latencies', async () => {
    const adapter = recordingAdapter();
    const out = await runCampaign(parseConfig(quickConfig(validQuick)), deps(adapter));
    const r = out.results[0];
    expect(adapter.prompts.length).toBe(7);
    expect(r.requests).toBe(6);
    expect(r.warmup).toBe(true);
    expect(r.coldMethod).toBe('after_warmup');
  });

  it('stops at the time limit and reports it as quick_time_limit, with partial counts', async () => {
    const adapter = recordingAdapter();
    let t = 1_000_000;
    const out = await runCampaign(
      parseConfig(quickConfig({ ...validQuick, warmup: false, totalTimeLimitSec: 60 })),
      deps(adapter, { now: () => (t += 20_000) })
    );
    const r = out.results[0];
    expect(r.statusReason).toBe('quick_time_limit');
    expect(r.status).toBe('unverified');
    expect(r.requests).toBeLessThan(6);
  });

  it('reuses a matching complete result from a previous run instead of calling the runtime', async () => {
    const config = parseConfig(quickConfig({ ...validQuick, warmup: false }));
    const first = await runCampaign(config, deps(recordingAdapter()));
    const previous: ScenarioResult[] = first.results.map((r) => ({ ...r }));
    const adapter = recordingAdapter();
    const second = await runCampaign(config, deps(adapter, { reuse: previous }));
    expect(adapter.prompts.length).toBe(0);
    expect(second.results[0].reusedFrom).toBe('previous run');
    expect(second.results[0].requests).toBe(first.results[0].requests);
  });

  it('does not reuse a result that was produced with a different fixture count', async () => {
    const adapter = recordingAdapter();
    const first = await runCampaign(parseConfig(quickConfig({ ...validQuick, warmup: false })), deps(adapter));
    const previous = first.results.map((r) => ({ ...r }));
    const second = recordingAdapter();
    await runCampaign(parseConfig(quickConfig({ ...validQuick, warmup: false, fixtureCount: 5 })), deps(second, { reuse: previous }));
    expect(second.prompts.length).toBeGreaterThan(0);
  });

  it('does not reuse a result that hit the time limit', async () => {
    const config = parseConfig(quickConfig({ ...validQuick, warmup: false, totalTimeLimitSec: 60 }));
    let t = 1_000_000;
    const limited = await runCampaign(config, deps(recordingAdapter(), { now: () => (t += 20_000) }));
    const previous = limited.results.map((r) => ({ ...r }));
    const adapter = recordingAdapter();
    await runCampaign(config, deps(adapter, { reuse: previous }));
    expect(adapter.prompts.length).toBeGreaterThan(0);
  });
});
