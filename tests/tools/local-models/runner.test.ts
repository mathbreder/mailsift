import { describe, expect, it } from 'vitest';
import { runCampaign, type RunnerDeps } from '../../../tools/benchmarks/local-models/runner';
import { parseConfig } from '../../../tools/benchmarks/local-models/config';
import { createMemoryCheckpointStore } from '../../../tools/benchmarks/local-models/checkpoint';
import { SYNTHETIC_FIXTURES } from '../../../tools/benchmarks/local-models/fixtures';
import type { GenerateOutcome, RuntimeAdapter } from '../../../tools/benchmarks/local-models/adapters/runtime-adapter';
import { baseConfig } from './helpers';

const validJson = (i: number) => JSON.stringify({ category: SYNTHETIC_FIXTURES[i % SYNTHETIC_FIXTURES.length].expectedCategory, priority: 'low', risk: 10 });

function fakeAdapter(script: (n: number, req: { prompt: string }) => GenerateOutcome, opts: { reachable?: boolean; unload?: boolean } = {}): RuntimeAdapter & { calls: number; unloads: number } {
  const a: any = {
    kind: 'llamacpp',
    calls: 0,
    unloads: 0,
    async probe() { return { reachable: opts.reachable ?? true, version: 'b9999' }; },
    async generate(req: { prompt: string }) { return script(a.calls++, req); },
  };
  if (opts.unload) a.unload = async () => { a.unloads++; return true; };
  return a;
}

const okOutcome = (n: number, ms = 100): GenerateOutcome => ({ ok: true, text: validJson(n), latencyMs: ms });

function deps(adapter: RuntimeAdapter, extra: Partial<RunnerDeps> = {}): RunnerDeps {
  return { createAdapter: () => adapter, checkpoint: createMemoryCheckpointStore(), now: () => 1_000_000, resume: false, ...extra };
}

function cfg(mutate?: (c: any) => void) {
  const c: any = baseConfig();
  mutate?.(c);
  return parseConfig(c);
}

const freshSampler = (ramMiB: number | null, vramMiB: number | null, oomKillCount: number | null = 0) => ({
  async sample() { return { takenAtMs: 1_000_000, ramMiB, vramMiB, oomKillCount }; },
});

describe('runCampaign', () => {
  it('passes within budget with metrics, labelled simulated for VRAM and never measured', async () => {
    const adapter = fakeAdapter((n) => okOutcome(n, n % 3 === 0 ? 900 : 100));
    const out = await runCampaign(cfg(), deps(adapter, { sampler: freshSampler(4000, 0), limitProbe: async () => 8192 }));
    const r = out.results[0];
    expect(r.status).toBe('pass_within_budget');
    expect(r.fit).toBe('within_budget');
    expect(r.requests).toBe(6);
    expect(r.successes).toBe(6);
    expect(r.schemaValidRate).toBe(1);
    expect(r.accuracy).toBe(1);
    expect(r.accuracyDenominator).toBe(6);
    expect(r.accuracyAllRequests).toBe(1);
    expect(r.accuracyAllRequestsDenominator).toBe(6);
    expect(r.schemaValidDenominator).toBe(6);
    expect(r.failureRateDenominator).toBe(6);
    expect(r.fixtureCount).toBe(SYNTHETIC_FIXTURES.length);
    expect(r.distinctFixturesUsed).toBe(6);
    expect(r.coldP50Ms).toBe(900);
    expect(r.warmP50Ms).toBe(100);
    expect(r.peakRamMiB).toBe(4000);
    expect(r.ramEnforcement).toBe('enforced');
    expect(r.vramEnforcement).toBe('simulated');
    expect(r.coldMethod).toBe('first_request_unverified');
    expect(JSON.stringify(r)).not.toMatch(/measured/i);
    expect(out.cancelled).toBe(false);
  });

  it('declares the RAM budget simulated when the limit cannot be verified', async () => {
    const adapter = fakeAdapter((n) => okOutcome(n));
    const noProbe = await runCampaign(cfg(), deps(adapter, { sampler: freshSampler(4000, 0) }));
    expect(noProbe.results[0].ramEnforcement).toBe('simulated');
    const adapter2 = fakeAdapter((n) => okOutcome(n));
    const wrong = await runCampaign(cfg(), deps(adapter2, { sampler: freshSampler(4000, 0), limitProbe: async () => 16384 }));
    expect(wrong.results[0].ramEnforcement).toBe('simulated');
    expect(wrong.results[0].status).toBe('unverified');
  });

  it('marks over_budget at the boundary: peak + headroom above the cap', async () => {
    const mk = async (peak: number) => (await runCampaign(cfg(), deps(fakeAdapter((n) => okOutcome(n)), { sampler: freshSampler(peak, 0), limitProbe: async () => 8192 }))).results[0];
    expect((await mk(7680)).status).toBe('pass_within_budget');
    expect((await mk(7681)).status).toBe('over_budget');
    expect((await mk(7681)).fit).toBe('over_budget');
  });

  it('flags VRAM use under a cpu-only profile as over_budget', async () => {
    const r = (await runCampaign(cfg(), deps(fakeAdapter((n) => okOutcome(n)), { sampler: freshSampler(1000, 300), limitProbe: async () => 8192 }))).results[0];
    expect(r.status).toBe('over_budget');
  });

  it('is unverified without fresh memory samples and never fabricates peaks', async () => {
    const r1 = (await runCampaign(cfg(), deps(fakeAdapter((n) => okOutcome(n))))).results[0];
    expect(r1.status).toBe('unverified');
    expect(r1.peakRamMiB).toBeNull();
    expect(r1.peakVramMiB).toBeNull();
    const stale = { async sample() { return { takenAtMs: 1_000_000 - 5001, ramMiB: 100, vramMiB: 0, oomKillCount: 0 }; } };
    const r2 = (await runCampaign(cfg(), deps(fakeAdapter((n) => okOutcome(n)), { sampler: stale }))).results[0];
    expect(r2.status).toBe('unverified');
    expect(r2.peakRamMiB).toBeNull();
    expect(r2.staleSamples).toBeGreaterThan(0);
    const edge = { async sample() { return { takenAtMs: 1_000_000 - 5000, ramMiB: 100, vramMiB: 0, oomKillCount: 0 }; } };
    const r3 = (await runCampaign(cfg(), deps(fakeAdapter((n) => okOutcome(n)), { sampler: edge, limitProbe: async () => 8192 }))).results[0];
    expect(r3.peakRamMiB).toBe(100);
  });

  it('unrestricted baseline never claims a pass', async () => {
    const r = (await runCampaign(cfg((c) => { c.experiments[0].profile = 'baseline'; }), deps(fakeAdapter((n) => okOutcome(n)), { sampler: freshSampler(100, 0) }))).results[0];
    expect(r.status).toBe('unverified');
    expect(r.statusReason).toBe('no_budget_declared');
    expect(r.ramEnforcement).toBe('unrestricted');
  });

  it('is unverified when swap is not disabled under a RAM cap', async () => {
    const r = (await runCampaign(cfg((c) => { c.profiles[0].swapDisabled = false; }), deps(fakeAdapter((n) => okOutcome(n)), { sampler: freshSampler(100, 0), limitProbe: async () => 8192 }))).results[0];
    expect(r.status).toBe('unverified');
    expect(r.statusReason).toBe('swap_not_disabled');
  });

  it('separates schema and accuracy gates from fit', async () => {
    const adapter = fakeAdapter((n) => (n % 2 === 0 ? { ok: true, text: 'not json', latencyMs: 5 } : okOutcome(n)));
    const r = (await runCampaign(cfg(), deps(adapter, { sampler: freshSampler(100, 0), limitProbe: async () => 8192 }))).results[0];
    expect(r.fit).toBe('within_budget');
    expect(r.schemaValidRate).toBeCloseTo(0.5);
    expect(r.status).toBe('unverified');
    expect(r.statusReason).toBe('gates_failed');
  });

  it('reports content accuracy and all-request accuracy with explicit denominators', async () => {
    const adapter = fakeAdapter((n) => {
      if (n === 1) return { ok: false, code: 'timeout', latencyMs: 5 };
      if (n === 2) return { ok: true, text: 'not json', latencyMs: 5 };
      return okOutcome(n, 5);
    });
    const r = (await runCampaign(
      cfg((c) => { c.experiments[0].maxRetries = 0; }),
      deps(adapter, { sampler: freshSampler(100, 0), limitProbe: async () => 8192 })
    )).results[0];

    expect(r.requests).toBe(6);
    expect(r.successes).toBe(5);
    expect(r.correctResponses).toBe(4);
    expect(r.schemaValidResponses).toBe(4);
    expect(r.failedRequests).toBe(1);
    expect(r.accuracy).toBe(0.8);
    expect(r.accuracyDenominator).toBe(5);
    expect(r.accuracyAllRequests).toBeCloseTo(4 / 6);
    expect(r.accuracyAllRequestsDenominator).toBe(6);
    expect(r.schemaValidRate).toBe(0.8);
    expect(r.schemaValidDenominator).toBe(5);
    expect(r.failureRate).toBeCloseTo(1 / 6);
    expect(r.failureRateDenominator).toBe(6);
    expect(r.fixtureCount).toBe(SYNTHETIC_FIXTURES.length);
    expect(r.distinctFixturesUsed).toBe(6);
  });

  it('stops the scenario on OS OOM, continues the campaign, and does not retry', async () => {
    const c = cfg((x) => { x.experiments.push({ ...x.experiments[0], id: 'second' }); });
    let observed = 0;
    const adapter = fakeAdapter((n) => (n === 1 ? { ok: false, code: 'process_terminated', latencyMs: 1 } : okOutcome(n)));
    const sampler = { async sample() { return { takenAtMs: 1_000_000, ramMiB: 100, vramMiB: 0, oomKillCount: observed > 0 ? 1 : 0 }; } };
    const observer = { async observe() { observed++; return { exitCode: 137, signal: 'SIGKILL', oomKillDelta: 1 }; } };
    const out = await runCampaign(c, deps(adapter, { sampler, observer, limitProbe: async () => 8192 }));
    expect(out.results[0].status).toBe('ram_oom');
    expect(out.results[0].terminationCause).toBe('os_oom');
    expect(out.results[0].retries).toBe(0);
    expect(out.results[0].requests).toBe(2);
    expect(out.results).toHaveLength(2);
    expect(out.results[1].status).toBe('pass_within_budget');
  });

  it('does not call a process-manager reap an OS OOM', async () => {
    const adapter = fakeAdapter(() => ({ ok: false, code: 'process_terminated', latencyMs: 1 }));
    const observer = { async observe() { return { exitCode: 137, signal: 'SIGKILL', oomKillDelta: 0, reapedByManager: true }; } };
    const r = (await runCampaign(cfg(), deps(adapter, { observer }))).results[0];
    expect(r.status).toBe('unverified');
    expect(r.terminationCause).toBe('process_manager_reaped');
  });

  it('records gpu_oom and runtime_oom codes', async () => {
    const g = (await runCampaign(cfg(), deps(fakeAdapter(() => ({ ok: false, code: 'gpu_oom', latencyMs: 1 }))))).results[0];
    expect(g.status).toBe('gpu_oom');
    const h = (await runCampaign(cfg(), deps(fakeAdapter(() => ({ ok: false, code: 'runtime_oom', latencyMs: 1 }))))).results[0];
    expect(h.status).toBe('ram_oom');
  });

  it('classifies timeouts and bounds retries', async () => {
    const adapter = fakeAdapter(() => ({ ok: false, code: 'timeout', latencyMs: 5000 }));
    const r = (await runCampaign(cfg(), deps(adapter))).results[0];
    expect(r.status).toBe('timeout');
    expect(r.successes).toBe(0);
    expect(adapter.calls).toBeLessThanOrEqual(6 * 2);
    expect(r.retries).toBeLessThanOrEqual(6);
    const noRetry = fakeAdapter(() => ({ ok: false, code: 'timeout', latencyMs: 1 }));
    const r0 = (await runCampaign(cfg((c) => { c.experiments[0].maxRetries = 0; }), deps(noRetry))).results[0];
    expect(noRetry.calls).toBe(6);
    expect(r0.retries).toBe(0);
  });

  it('watchdog turns a hung adapter into a timeout', async () => {
    const adapter: any = { kind: 'llamacpp', async probe() { return { reachable: true, version: 'v' }; }, generate: () => new Promise(() => undefined) };
    const r = (await runCampaign(cfg((c) => { c.experiments[0].timeoutMs = 1000; c.experiments[0].repetitions = 1; c.experiments[0].requestsPerTrial = 1; c.experiments[0].maxRetries = 0; }), deps(adapter, { watchdogGraceMs: 10 }))).results[0];
    expect(r.status).toBe('timeout');
  }, 10000);

  it('recovers from a transient failure within retry budget', async () => {
    const adapter = fakeAdapter((n) => (n === 2 ? { ok: false, code: 'http_error', httpStatus: 503, latencyMs: 1 } : okOutcome(n)));
    const r = (await runCampaign(cfg(), deps(adapter, { sampler: freshSampler(100, 0), limitProbe: async () => 8192 }))).results[0];
    expect(r.retries).toBe(1);
    expect(r.failureRate).toBe(0);
    expect(r.status).toBe('pass_within_budget');
  });

  it('records unsupported controls without calling the runtime', async () => {
    const adapter = fakeAdapter((n) => okOutcome(n));
    const r = (await runCampaign(cfg((c) => { c.experiments[0].profile = 'vram4'; c.experiments[0].runtime = 'ollama'; c.experiments[0].baseUrl = 'http://127.0.0.1:11434'; }), deps(adapter))).results[0];
    expect(r.status).toBe('unsupported');
    expect(r.statusReason).toBe('vram_method_unsupported_by_runtime');
    expect(adapter.calls).toBe(0);
  });

  it('reports runtime absence as an explicit blocker, not a pass', async () => {
    const adapter = fakeAdapter(() => okOutcome(0), { reachable: false });
    const out = await runCampaign(cfg(), deps(adapter));
    expect(out.results[0].status).toBe('not_run');
    expect(out.results[0].statusReason).toBe('runtime_absent');
    expect(out.blocker).toBe('runtime_absent');
    expect(adapter.calls).toBe(0);
  });

  it('only unloads between trials when explicitly enabled and supported', async () => {
    const a1 = fakeAdapter((n) => okOutcome(n), { unload: true });
    await runCampaign(cfg(), deps(a1, { sampler: freshSampler(1, 0) }));
    expect(a1.unloads).toBe(0);
    const a2 = fakeAdapter((n) => okOutcome(n), { unload: true });
    const r = (await runCampaign(cfg((c) => { c.experiments[0].unloadBetweenTrials = true; }), deps(a2, { sampler: freshSampler(1, 0) }))).results[0];
    expect(a2.unloads).toBe(2);
    expect(r.coldMethod).toBe('unload_between_trials');
  });

  it('cancels, keeps completed scenarios in the checkpoint, and resumes without re-running them', async () => {
    const c = cfg((x) => {
      x.experiments.push({ ...x.experiments[0], id: 'second' });
      x.experiments.push({ ...x.experiments[0], id: 'third' });
    });
    const store = createMemoryCheckpointStore();
    const ac = new AbortController();
    const a1 = fakeAdapter((n) => { if (n === 6) ac.abort(); return okOutcome(n); });
    const first = await runCampaign(c, { ...deps(a1, { sampler: freshSampler(1, 0), limitProbe: async () => 8192 }), checkpoint: store, signal: ac.signal });
    expect(first.cancelled).toBe(true);
    const a2 = fakeAdapter((n) => okOutcome(n));
    const second = await runCampaign(c, { ...deps(a2, { sampler: freshSampler(1, 0), limitProbe: async () => 8192 }), checkpoint: store, resume: true });
    expect(second.cancelled).toBe(false);
    expect(second.results.map((r) => r.experimentId)).toEqual(['llamacpp-q4-cpu', 'second', 'third']);
    expect(second.results.every((r) => r.status === 'pass_within_budget')).toBe(true);
    expect(a2.calls).toBe(6 * 2);
    expect(second.resumedExperimentIds).toEqual(['llamacpp-q4-cpu']);
  });

  it('refuses to resume a checkpoint from a different config', async () => {
    const store = createMemoryCheckpointStore();
    await runCampaign(cfg(), { ...deps(fakeAdapter((n) => okOutcome(n)), { sampler: freshSampler(1, 0) }), checkpoint: store });
    const changed = cfg((c) => { c.experiments[0].seed = 99; });
    await expect(runCampaign(changed, { ...deps(fakeAdapter((n) => okOutcome(n))), checkpoint: store, resume: true })).rejects.toThrow(/checkpoint/i);
  });

  it('never persists prompts or responses in results', async () => {
    const adapter = fakeAdapter((n) => ({ ok: true, text: validJson(n), latencyMs: 1 }));
    const out = await runCampaign(cfg(), deps(adapter, { sampler: freshSampler(1, 0) }));
    const dump = JSON.stringify(out);
    for (const f of SYNTHETIC_FIXTURES) {
      expect(dump).not.toContain(f.subject);
      expect(dump).not.toContain(f.body.slice(0, 30));
    }
    expect(dump).not.toContain('"category"');
  });
});
