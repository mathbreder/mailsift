import { createHash } from 'node:crypto';
import { assertLoopbackUrl, NonLoopbackEndpointError } from './network';
import type {
  BenchmarkConfig,
  Experiment,
  Gates,
  MemoryProfile,
  QuickSettings,
  RamMethod,
  RuntimeKind,
  Scenario,
  SettingsMode,
  VramMethod,
} from './types';

export class ConfigError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`Invalid benchmark config: ${problems.join('; ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export const RUNTIME_VRAM_CONTROLS: Record<RuntimeKind, readonly VramMethod[]> = {
  ollama: ['gpu-overhead', 'cpu-only', 'none'],
  llamacpp: ['fit-margin', 'n-gpu-layers', 'cpu-only', 'none'],
};

const RAM_METHODS: readonly RamMethod[] = ['cgroup', 'docker', 'wsl2', 'vm', 'job-object', 'none'];
const VRAM_METHODS: readonly VramMethod[] = ['fit-margin', 'gpu-overhead', 'n-gpu-layers', 'cpu-only', 'none'];
const SETTINGS: readonly SettingsMode[] = ['fixed', 'tuned'];
const CREDENTIAL_KEY = /(apikey|api_key|secret|password|passwd|authorization|credential|bearer|accesstoken|^token$)/i;

type Rec = Record<string, unknown>;

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findCredentialKeys(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => findCredentialKeys(item, `${path}[${i}]`, out));
  } else if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (CREDENTIAL_KEY.test(key)) out.push(`${path}.${key}`);
      findCredentialKeys(child, `${path}.${key}`, out);
    }
  }
}

class Reader {
  readonly problems: string[] = [];
  constructor(private readonly where: string) {}

  fail(message: string): void {
    this.problems.push(`${this.where}: ${message}`);
  }

  str(rec: Rec, key: string): string {
    const v = rec[key];
    if (typeof v !== 'string' || v.trim() === '' || v.length > 200) {
      this.fail(`${key} must be a non-empty string up to 200 characters`);
      return '';
    }
    return v;
  }

  int(rec: Rec, key: string, min: number, max: number, fallback?: number): number {
    const v = rec[key] === undefined ? fallback : rec[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      this.fail(`${key} must be an integer between ${min} and ${max}`);
      return min;
    }
    return v;
  }

  nullableMiB(rec: Rec, key: string): number | null {
    const v = rec[key];
    if (v === null) return null;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 4_194_304) {
      this.fail(`${key} must be null or a non-negative integer MiB`);
      return null;
    }
    return v;
  }

  oneOf<T extends string>(rec: Rec, key: string, allowed: readonly T[]): T {
    const v = rec[key];
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      this.fail(`${key} must be one of ${allowed.join(', ')}`);
      return allowed[0];
    }
    return v as T;
  }
}

function parseProfile(raw: unknown, index: number): MemoryProfile {
  const r = new Reader(`profiles[${index}]`);
  if (!isRecord(raw)) {
    throw new ConfigError([`profiles[${index}] must be an object`]);
  }
  const profile: MemoryProfile = {
    id: r.str(raw, 'id'),
    ramCapMiB: r.nullableMiB(raw, 'ramCapMiB'),
    vramBudgetMiB: r.nullableMiB(raw, 'vramBudgetMiB'),
    ramMethod: r.oneOf(raw, 'ramMethod', RAM_METHODS),
    vramMethod: r.oneOf(raw, 'vramMethod', VRAM_METHODS),
    swapDisabled: raw.swapDisabled === true,
    settings: r.oneOf(raw, 'settings', SETTINGS),
  };
  if (profile.vramMethod === 'cpu-only' && profile.vramBudgetMiB !== 0) {
    r.fail('cpu-only requires vramBudgetMiB to be 0');
  }
  if (r.problems.length > 0) throw new ConfigError(r.problems);
  return profile;
}

function parseGates(raw: unknown, r: Reader): Gates {
  const rec = isRecord(raw) ? raw : {};
  const num = (key: string, fallback: number): number => {
    const v = rec[key] === undefined ? fallback : rec[key];
    if (typeof v !== 'number' || v < 0 || v > 1) {
      r.fail(`gates.${key} must be a number between 0 and 1`);
      return fallback;
    }
    return v;
  };
  let maxP95Ms: number | null = null;
  if (rec.maxP95Ms !== undefined && rec.maxP95Ms !== null) {
    if (typeof rec.maxP95Ms !== 'number' || rec.maxP95Ms <= 0) r.fail('gates.maxP95Ms must be a positive number');
    else maxP95Ms = rec.maxP95Ms;
  }
  return { minSchemaValidRate: num('minSchemaValidRate', 1), maxFailureRate: num('maxFailureRate', 0), maxP95Ms };
}

function parseExperiment(raw: unknown, index: number): Experiment {
  const where = `experiments[${index}]`;
  if (!isRecord(raw)) throw new ConfigError([`${where} must be an object`]);
  const r = new Reader(where);
  const runtime = r.oneOf(raw, 'runtime', ['ollama', 'llamacpp'] as const);
  const baseUrl = r.str(raw, 'baseUrl');
  if (baseUrl !== '') {
    try {
      assertLoopbackUrl(baseUrl);
    } catch (error) {
      if (error instanceof NonLoopbackEndpointError) r.fail('baseUrl must be a loopback address');
      else throw error;
    }
  }
  const model = isRecord(raw.model) ? raw.model : {};
  if (!isRecord(raw.model)) r.fail('model must be an object');
  const mr = new Reader(`${where}.model`);
  const parsedModel = {
    name: mr.str(model, 'name'),
    revision: mr.str(model, 'revision'),
    quantization: mr.str(model, 'quantization'),
    contextTokens: mr.int(model, 'contextTokens', 256, 1_048_576),
  };
  const experiment: Experiment = {
    id: r.str(raw, 'id'),
    runtime,
    baseUrl,
    runtimeVersion: r.str(raw, 'runtimeVersion'),
    model: parsedModel,
    profile: r.str(raw, 'profile'),
    repetitions: r.int(raw, 'repetitions', 1, 20),
    requestsPerTrial: r.int(raw, 'requestsPerTrial', 1, 200),
    timeoutMs: r.int(raw, 'timeoutMs', 1000, 600_000),
    maxRetries: r.int(raw, 'maxRetries', 0, 3, 0),
    headroomMiB: r.int(raw, 'headroomMiB', 0, 1_048_576, 0),
    seed: r.int(raw, 'seed', 0, 2_147_483_647, 0),
    staleSampleMs: r.int(raw, 'staleSampleMs', 1, 3_600_000, 5000),
    unloadBetweenTrials: raw.unloadBetweenTrials === true,
    explanations: raw.explanations === true,
    gates: parseGates(raw.gates, r),
  };
  const problems = [...r.problems, ...mr.problems];
  if (problems.length > 0) throw new ConfigError(problems);
  return experiment;
}

const QUICK_FIXTURE_COUNTS: readonly number[] = [3, 4, 5];
const QUICK_TIME_LIMIT_MIN_SEC = 60;
const QUICK_TIME_LIMIT_MAX_SEC = 120;

function parseQuick(raw: unknown, experiments: readonly Experiment[], problems: string[]): QuickSettings | null {
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) {
    problems.push('quick must be an object');
    return null;
  }
  const fixtureCount = raw.fixtureCount;
  if (typeof fixtureCount !== 'number' || !QUICK_FIXTURE_COUNTS.includes(fixtureCount)) problems.push('quick.fixtureCount must be 3, 4 or 5');
  const totalTimeLimitSec = raw.totalTimeLimitSec;
  if (
    typeof totalTimeLimitSec !== 'number' ||
    !Number.isInteger(totalTimeLimitSec) ||
    totalTimeLimitSec < QUICK_TIME_LIMIT_MIN_SEC ||
    totalTimeLimitSec > QUICK_TIME_LIMIT_MAX_SEC
  ) {
    problems.push(`quick.totalTimeLimitSec must be an integer from ${QUICK_TIME_LIMIT_MIN_SEC} to ${QUICK_TIME_LIMIT_MAX_SEC}`);
  }
  if (typeof raw.warmup !== 'boolean') problems.push('quick.warmup must be a boolean');
  const reuseFrom = raw.reuseFrom ?? null;
  if (reuseFrom !== null && (typeof reuseFrom !== 'string' || reuseFrom.trim() === '')) {
    problems.push('quick.reuseFrom must be a non-empty path or null');
  }
  if (new Set(experiments.map((e) => e.runtime)).size > 1) {
    problems.push('quick mode runs one runtime at a time: all experiments must use the same runtime');
  }
  return {
    fixtureCount: fixtureCount as 3 | 4 | 5,
    totalTimeLimitSec: totalTimeLimitSec as number,
    warmup: raw.warmup === true,
    reuseFrom: typeof reuseFrom === 'string' ? reuseFrom : null,
  };
}

export function parseConfig(raw: unknown): BenchmarkConfig {
  if (!isRecord(raw)) throw new ConfigError(['config must be a JSON object']);
  const credentials: string[] = [];
  findCredentialKeys(raw, '$', credentials);
  if (credentials.length > 0) {
    throw new ConfigError([`credential-like fields are not allowed: ${credentials.join(', ')}`]);
  }
  const problems: string[] = [];
  if (raw.schemaVersion !== 1) problems.push('schemaVersion must be 1');
  const campaign = typeof raw.campaign === 'string' && raw.campaign.trim() !== '' ? raw.campaign : '';
  if (campaign === '') problems.push('campaign must be a non-empty string');
  if (!Array.isArray(raw.profiles) || raw.profiles.length === 0) problems.push('profiles must be a non-empty array');
  if (!Array.isArray(raw.experiments) || raw.experiments.length === 0) problems.push('experiments must be a non-empty array');
  if (problems.length > 0) throw new ConfigError(problems);

  const profiles: MemoryProfile[] = [];
  const experiments: Experiment[] = [];
  for (const [i, p] of (raw.profiles as unknown[]).entries()) {
    try {
      profiles.push(parseProfile(p, i));
    } catch (error) {
      if (error instanceof ConfigError) problems.push(...error.problems);
      else throw error;
    }
  }
  for (const [i, e] of (raw.experiments as unknown[]).entries()) {
    try {
      experiments.push(parseExperiment(e, i));
    } catch (error) {
      if (error instanceof ConfigError) problems.push(...error.problems);
      else throw error;
    }
  }
  const profileIds = new Set<string>();
  for (const p of profiles) {
    if (profileIds.has(p.id)) problems.push(`duplicate profile id ${p.id}`);
    profileIds.add(p.id);
  }
  const experimentIds = new Set<string>();
  for (const e of experiments) {
    if (experimentIds.has(e.id)) problems.push(`duplicate experiment id ${e.id}`);
    experimentIds.add(e.id);
    if (!profileIds.has(e.profile)) problems.push(`experiment ${e.id} references unknown profile ${e.profile}`);
  }
  const quick = parseQuick(raw.quick, experiments, problems);
  if (problems.length > 0) throw new ConfigError(problems);
  const hardware = isRecord(raw.hardware) ? sanitizeHardware(raw.hardware) : {};
  return { schemaVersion: 1, campaign, hardware, profiles, experiments, quick };
}

function sanitizeHardware(raw: Rec): BenchmarkConfig['hardware'] {
  const text = (key: string): string | null => (typeof raw[key] === 'string' ? (raw[key] as string).slice(0, 120) : null);
  const num = (key: string): number | null => (typeof raw[key] === 'number' && Number.isFinite(raw[key]) ? (raw[key] as number) : null);
  return {
    gpuModel: text('gpuModel'),
    gpuDedicatedVramMiB: num('gpuDedicatedVramMiB'),
    driverVersion: text('driverVersion'),
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (isRecord(value)) {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  }
  return value;
}

const UNPINNED_VERSION = /REPLACE|unpinned|latest|unknown/i;

export function pinningProblems(config: BenchmarkConfig): string[] {
  const problems: string[] = [];
  for (const e of config.experiments) {
    if (UNPINNED_VERSION.test(e.runtimeVersion) || e.runtimeVersion.trim() === '') {
      problems.push(`experiment "${e.id}": runtimeVersion "${e.runtimeVersion}" is not a pinned runtime version`);
    }
    if (/REPLACE/i.test(e.model.revision)) {
      problems.push(`experiment "${e.id}": model.revision is a placeholder`);
    }
  }
  return problems;
}

export function configHash(config: BenchmarkConfig): string {
  const { profiles, experiments, campaign, quick } = config;
  return createHash('sha256').update(JSON.stringify(canonical({ campaign, profiles, experiments, quick }))).digest('hex');
}

export function expandScenarios(config: BenchmarkConfig): Scenario[] {
  return config.experiments.map((experiment) => ({
    experiment,
    profile: config.profiles.find((p) => p.id === experiment.profile) as MemoryProfile,
  }));
}
