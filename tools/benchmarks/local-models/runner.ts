import type { GenerateOutcome, RuntimeAdapter } from './adapters/runtime-adapter';
import type { CheckpointStore } from './checkpoint';
import type { MemorySample, MemorySampler } from './cgroup-sampler';
import { configHash, expandScenarios, RUNTIME_VRAM_CONTROLS } from './config';
import { buildExplanationPrompt, buildPrompt, SYNTHETIC_FIXTURES } from './fixtures';
import { parseExplanationOutput, scoreResponse, summarizeScores, type ResponseScore } from './grounding';
import { budgetLabelFor, makeEmptyResult, type ScenarioResult } from './result';
import { parseClassificationOutput } from './schema';
import { percentile } from './stats';
import { classifyTermination, type ProcessObservation } from './termination';
import type { BenchmarkConfig, Enforcement, FitState, QuickSettings, Scenario } from './types';
import { runWithWatchdog } from './watchdog';

export interface ProcessObserver {
  observe(): Promise<ProcessObservation | null>;
}

export interface RunnerDeps {
  createAdapter: (scenario: Scenario) => RuntimeAdapter;
  checkpoint: CheckpointStore;
  now: () => number;
  resume: boolean;
  sampler?: MemorySampler;
  observer?: ProcessObserver;
  limitProbe?: () => Promise<number | null>;
  signal?: AbortSignal;
  watchdogGraceMs?: number;
  log?: (line: string) => void;
  reuse?: readonly ScenarioResult[];
}

export interface CampaignOutcome {
  results: ScenarioResult[];
  cancelled: boolean;
  blocker: string | null;
  resumedExperimentIds: string[];
}

const HARD_RAM_METHODS = ['cgroup', 'docker', 'wsl2', 'vm'];
const DEFAULT_GRACE_MS = 2000;

interface Attempted {
  outcome: GenerateOutcome | null;
  cancelled: boolean;
}

function round(value: number | null, digits = 4): number | null {
  if (value === null) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

async function attempt(adapter: RuntimeAdapter, scenario: Scenario, prompt: string, deps: RunnerDeps): Promise<Attempted> {
  const { experiment: e } = scenario;
  const result = await runWithWatchdog(
    (signal) =>
      adapter.generate(
        { model: e.model.name, prompt, contextTokens: e.model.contextTokens, seed: e.seed, timeoutMs: e.timeoutMs },
        signal
      ),
    { timeoutMs: e.timeoutMs + (deps.watchdogGraceMs ?? DEFAULT_GRACE_MS), signal: deps.signal }
  );
  if (result.kind === 'cancelled') return { outcome: null, cancelled: true };
  if (result.kind === 'timeout') return { outcome: { ok: false, code: 'timeout', latencyMs: e.timeoutMs }, cancelled: false };
  if (result.kind === 'error') return { outcome: { ok: false, code: 'invalid_response', latencyMs: 0 }, cancelled: false };
  if (!result.value.ok && result.value.code === 'cancelled') return { outcome: null, cancelled: true };
  return { outcome: result.value, cancelled: false };
}

function isRetryable(outcome: GenerateOutcome): boolean {
  if (outcome.ok) return false;
  if (outcome.code === 'timeout' || outcome.code === 'invalid_response') return true;
  return outcome.code === 'http_error' && (outcome.httpStatus === undefined || outcome.httpStatus >= 500);
}

async function runScenario(scenario: Scenario, adapter: RuntimeAdapter, deps: RunnerDeps, quick: QuickSettings | null): Promise<ScenarioResult> {
  const { experiment: e, profile: p } = scenario;
  const result = makeEmptyResult(scenario, 'unverified', '');
  result.startedAt = new Date(deps.now()).toISOString();
  result.coldMethod = e.unloadBetweenTrials && adapter.unload !== undefined ? 'unload_between_trials' : 'first_request_unverified';
  const fixtures = quick ? SYNTHETIC_FIXTURES.slice(0, quick.fixtureCount) : SYNTHETIC_FIXTURES;
  result.fixtureCount = new Set(fixtures.map(({ id }) => id)).size;
  const deadline = quick ? deps.now() + quick.totalTimeLimitSec * 1000 : null;
  if (quick) {
    result.warmup = quick.warmup;
    if (quick.warmup && result.coldMethod === 'first_request_unverified') result.coldMethod = 'after_warmup';
  }

  const limitBefore = deps.limitProbe ? await deps.limitProbe() : null;
  let peakRam: number | null = null;
  let peakVram: number | null = null;
  let oomBase: number | null = null;
  let oomLatest: number | null = null;
  let stale = 0;
  let gotBase = false;

  const take = async (): Promise<void> => {
    const s: MemorySample | null = deps.sampler ? await deps.sampler.sample() : null;
    if (s === null) return;
    if (deps.now() - s.takenAtMs > e.staleSampleMs) {
      stale++;
      return;
    }
    if (typeof s.ramMiB === 'number') peakRam = peakRam === null ? s.ramMiB : Math.max(peakRam, s.ramMiB);
    if (typeof s.vramMiB === 'number') peakVram = peakVram === null ? s.vramMiB : Math.max(peakVram, s.vramMiB);
    if (typeof s.oomKillCount === 'number') {
      if (!gotBase) {
        oomBase = s.oomKillCount;
        gotBase = true;
      }
      oomLatest = s.oomKillCount;
    }
  };

  await take();

  const cold: number[] = [];
  const warm: number[] = [];
  let requests = 0;
  let successes = 0;
  let failures = 0;
  let timeouts = 0;
  let retries = 0;
  let schemaValid = 0;
  let correct = 0;
  const fixturesUsed = new Set<string>();
  const groundingScores: ResponseScore[] = [];
  let cancelled = false;
  let fatal: { status: 'ram_oom' | 'gpu_oom' | 'unverified'; reason: string; cause: string | null } | null = null;

  if (quick?.warmup) {
    const warmup = await attempt(adapter, scenario, buildPrompt(fixtures[0]), deps);
    await take();
    if (warmup.cancelled) cancelled = true;
  }

  trials: for (let trial = 0; trial < e.repetitions && !cancelled; trial++) {
    if (e.unloadBetweenTrials && adapter.unload) {
      const unloadAbort = new AbortController();
      await adapter.unload(e.model.name, unloadAbort.signal);
    }
    for (let i = 0; i < e.requestsPerTrial; i++) {
      if (deadline !== null && deps.now() >= deadline) {
        fatal = { status: 'unverified', reason: 'quick_time_limit', cause: null };
        break trials;
      }
      const fixture = fixtures[requests % fixtures.length];
      const prompt = e.explanations ? buildExplanationPrompt(fixture) : buildPrompt(fixture);
      let outcome: GenerateOutcome | null = null;
      for (let tries = 0; tries <= e.maxRetries; tries++) {
        const attempted = await attempt(adapter, scenario, prompt, deps);
        if (attempted.cancelled || attempted.outcome === null) {
          cancelled = true;
          break trials;
        }
        outcome = attempted.outcome;
        await take();
        if (!isRetryable(outcome) || tries === e.maxRetries) break;
        retries++;
      }
      if (outcome === null) break trials;
      fixturesUsed.add(fixture.id);
      requests++;
      if (outcome.ok) {
        successes++;
        (i === 0 ? cold : warm).push(outcome.latencyMs);
        if (e.explanations) groundingScores.push(scoreResponse(outcome.text, fixture.evidence));
        const parsed = e.explanations ? parseExplanationOutput(outcome.text).output : parseClassificationOutput(outcome.text);
        if (parsed !== null) {
          schemaValid++;
          if (parsed.category === fixture.expectedCategory) correct++;
        }
        continue;
      }
      failures++;
      if (outcome.code === 'timeout') timeouts++;
      if (outcome.code === 'runtime_oom') {
        fatal = { status: 'ram_oom', reason: 'runtime_reported_oom', cause: 'reported_by_runtime' };
        break trials;
      }
      if (outcome.code === 'gpu_oom') {
        fatal = { status: 'gpu_oom', reason: 'runtime_reported_gpu_oom', cause: 'reported_by_runtime' };
        break trials;
      }
      if (outcome.code === 'process_terminated' || outcome.code === 'connection_refused') {
        const observed = deps.observer ? await deps.observer.observe() : null;
        await take();
        const delta = oomBase !== null && oomLatest !== null ? oomLatest - oomBase : null;
        const merged: ProcessObservation = { ...(observed ?? {}), oomKillDelta: observed?.oomKillDelta ?? delta };
        const cls = classifyTermination(merged);
        fatal = cls.ramOom
          ? { status: 'ram_oom', reason: 'os_oom_kill_detected', cause: cls.cause }
          : { status: 'unverified', reason: `runtime_terminated_${cls.cause}`, cause: cls.cause };
        break trials;
      }
    }
  }

  const limitAfter = deps.limitProbe ? await deps.limitProbe() : null;
  result.finishedAt = new Date(deps.now()).toISOString();
  result.requests = requests;
  result.successes = successes;
  result.correctResponses = correct;
  result.schemaValidResponses = schemaValid;
  result.failedRequests = failures;
  result.retries = retries;
  result.staleSamples = stale;
  result.distinctFixturesUsed = fixturesUsed.size;
  result.peakRamMiB = peakRam;
  result.peakVramMiB = peakVram;
  result.failureRate = requests > 0 ? round(failures / requests) : null;
  result.failureRateDenominator = requests;
  result.schemaValidRate = successes > 0 ? round(schemaValid / successes) : null;
  result.schemaValidDenominator = successes;
  result.accuracy = successes > 0 ? round(correct / successes) : null;
  result.accuracyDenominator = successes;
  result.accuracyAllRequests = requests > 0 ? round(correct / requests) : null;
  result.accuracyAllRequestsDenominator = requests;
  if (e.explanations) {
    const summary = summarizeScores(groundingScores);
    result.explanationsEvaluated = summary.explanationsEvaluated;
    result.jsonValidRate = summary.jsonValidRate;
    result.schemaConformRate = summary.schemaConformRate;
    result.ungroundedClaimRate = summary.ungroundedClaimRate;
    result.groundedRate = summary.groundedRate;
    result.invalidComplementRejectionRate = summary.invalidComplementRejectionRate;
    result.validComplementAcceptanceRate = summary.validComplementAcceptanceRate;
    result.consistencyRate = summary.consistencyRate;
  }
  result.coldP50Ms = percentile(cold, 50);
  result.coldP95Ms = percentile(cold, 95);
  result.warmP50Ms = percentile(warm, 50);
  result.warmP95Ms = percentile(warm, 95);

  const limitsKnown = limitBefore !== null && limitAfter !== null;
  const limitMatches = limitsKnown && limitBefore === p.ramCapMiB && limitAfter === p.ramCapMiB;
  const limitChanged = limitsKnown && limitBefore !== limitAfter;
  const limitMismatch = limitsKnown && !limitMatches;
  const ramEnforcement: Enforcement = p.ramCapMiB === null ? 'unrestricted' : limitMatches && HARD_RAM_METHODS.includes(p.ramMethod) ? 'enforced' : 'simulated';
  result.ramEnforcement = ramEnforcement;
  result.budgetLabel = budgetLabelFor(ramEnforcement, result.vramEnforcement);

  if (cancelled) {
    result.status = 'not_run';
    result.statusReason = 'cancelled';
    return result;
  }
  if (fatal !== null) {
    result.status = fatal.status;
    result.statusReason = fatal.reason;
    result.terminationCause = fatal.cause;
    return result;
  }

  const fits: FitState[] = [];
  if (p.ramCapMiB !== null) {
    fits.push(peakRam === null ? 'unknown' : peakRam + e.headroomMiB > p.ramCapMiB ? 'over_budget' : 'within_budget');
  }
  if (p.vramBudgetMiB !== null) {
    const margin = p.vramBudgetMiB > 0 ? e.headroomMiB : 0;
    fits.push(peakVram === null ? 'unknown' : peakVram + margin > p.vramBudgetMiB ? 'over_budget' : 'within_budget');
  }
  result.fit = fits.length === 0 ? 'not_applicable' : fits.includes('over_budget') ? 'over_budget' : fits.includes('unknown') ? 'unknown' : 'within_budget';

  const finish = (status: ScenarioResult['status'], reason: string): ScenarioResult => {
    result.status = status;
    result.statusReason = reason;
    return result;
  };

  if (requests > 0 && successes === 0) {
    return timeouts > 0 ? finish('timeout', 'all_requests_timed_out') : finish('unverified', 'runtime_failure');
  }
  if (result.fit === 'over_budget') return finish('over_budget', 'exceeds_declared_budget');
  if (result.fit === 'not_applicable') return finish('unverified', 'no_budget_declared');
  if (p.ramCapMiB !== null && !p.swapDisabled) return finish('unverified', 'swap_not_disabled');
  if (limitChanged) return finish('unverified', 'ram_limit_changed_during_run');
  if (limitMismatch) return finish('unverified', 'ram_limit_mismatch');
  if (result.fit === 'unknown') return finish('unverified', 'no_fresh_memory_samples');

  const g = e.gates;
  const gatesOk =
    (result.schemaValidRate ?? 0) >= g.minSchemaValidRate &&
    (result.failureRate ?? 1) <= g.maxFailureRate &&
    (g.maxP95Ms === null || (result.warmP95Ms !== null && result.warmP95Ms <= g.maxP95Ms));
  if (!gatesOk) return finish('unverified', 'gates_failed');
  return finish('pass_within_budget', '');
}

function unsupportedReason(scenario: Scenario): string | null {
  const { experiment: e, profile: p } = scenario;
  if (!RUNTIME_VRAM_CONTROLS[e.runtime].includes(p.vramMethod)) return 'vram_method_unsupported_by_runtime';
  return null;
}

function findReusable(scenario: Scenario, quick: QuickSettings | null, reuse: readonly ScenarioResult[] | undefined): ScenarioResult | null {
  if (!quick || !reuse) return null;
  const { experiment: e, profile: p } = scenario;
  const match = reuse.find(
    (r) =>
      r.experimentId === e.id &&
      r.runtime === e.runtime &&
      r.modelRevision === e.model.revision &&
      r.contextTokens === e.model.contextTokens &&
      r.profileId === p.id &&
      r.seed === e.seed &&
      r.repetitions === e.repetitions &&
      r.requests === e.repetitions * e.requestsPerTrial &&
      r.fixtureCount === quick.fixtureCount &&
      r.warmup === quick.warmup &&
      r.status !== 'not_run' &&
      !r.statusReason.startsWith('quick_time_limit') &&
      !r.statusReason.startsWith('runtime_terminated')
  );
  return match ? { ...match, reusedFrom: quick.reuseFrom ?? 'previous run' } : null;
}

/**
 * Runs every scenario in order. One failing scenario never aborts the
 * campaign; only cancellation stops it. Completed scenarios are checkpointed,
 * not_run ones (runtime absent, cancelled) are not, so resume retries them.
 */
export async function runCampaign(config: BenchmarkConfig, deps: RunnerDeps): Promise<CampaignOutcome> {
  const hash = configHash(config);
  const scenarios = expandScenarios(config);
  const done = new Map<string, ScenarioResult>();
  const resumed: string[] = [];
  if (deps.resume) {
    for (const r of await deps.checkpoint.load(hash)) {
      done.set(r.experimentId, r);
      resumed.push(r.experimentId);
    }
  }
  let cancelled = false;
  let blocker: string | null = null;
  const results: ScenarioResult[] = [];

  for (const scenario of scenarios) {
    const id = scenario.experiment.id;
    const previous = done.get(id);
    if (previous) {
      results.push(previous);
      continue;
    }
    if (deps.signal?.aborted) {
      cancelled = true;
      break;
    }
    const reused = findReusable(scenario, config.quick, deps.reuse);
    if (reused) {
      results.push(reused);
      deps.log?.(`${id}: reused from ${reused.reusedFrom ?? 'previous run'}`);
      continue;
    }
    const unsupported = unsupportedReason(scenario);
    let result: ScenarioResult;
    if (unsupported !== null) {
      result = makeEmptyResult(scenario, 'unsupported', unsupported);
    } else {
      const adapter = deps.createAdapter(scenario);
      const probe = await adapter.probe(deps.signal ?? new AbortController().signal);
      if (!probe.reachable) {
        result = makeEmptyResult(scenario, 'not_run', 'runtime_absent');
        blocker = 'runtime_absent';
      } else {
        result = await runScenario(scenario, adapter, deps, config.quick);
        result.observedRuntimeVersion = probe.version;
      }
    }
    results.push(result);
    deps.log?.(`${id}: ${result.status}${result.statusReason ? ` (${result.statusReason})` : ''}`);
    if (result.status === 'not_run' && result.statusReason === 'cancelled') {
      cancelled = true;
      break;
    }
    if (result.status !== 'not_run') {
      await deps.checkpoint.save(hash, config.campaign, results.filter((r) => r.status !== 'not_run'));
    }
  }
  return { results, cancelled, blocker, resumedExperimentIds: resumed };
}
