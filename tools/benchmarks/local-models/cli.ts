import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createAdapter } from './adapters/index';
import { createCgroupLimitProbe, createCgroupSampler } from './cgroup-sampler';
import { createFileCheckpointStore } from './checkpoint';
import { ConfigError, expandScenarios, parseConfig, pinningProblems } from './config';
import { buildExport, toCsv, toJson } from './export';
import { collectHardware } from './hardware';
import { runCampaign } from './runner';
import type { ScenarioResult } from './result';

async function loadReuse(path: string): Promise<ScenarioResult[]> {
  const doc: unknown = JSON.parse(await readFile(path, 'utf8'));
  const results = typeof doc === 'object' && doc !== null ? (doc as { results?: unknown }).results : undefined;
  if (!Array.isArray(results)) throw new ConfigError(['quick.reuseFrom must point to a results.json file']);
  return results as ScenarioResult[];
}

export interface CliArgs {
  config: string;
  out: string;
  checkpoint: string | null;
  cgroupDir: string | null;
  resume: boolean;
  dryRun: boolean;
}

export interface CliIo {
  log: (line: string) => void;
  fetchFn: typeof fetch;
  signal?: AbortSignal;
}

const USAGE = 'usage: bench:local-models --config <file.json> [--out <dir>] [--checkpoint <file>] [--cgroup-dir <dir>] [--resume] [--dry-run]';

export function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { config: '', out: 'bench-results', checkpoint: null, cgroupDir: null, resume: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = (): string => {
      const next = argv[++i];
      if (next === undefined || next.startsWith('--')) throw new Error(`${flag} requires a value. ${USAGE}`);
      return next;
    };
    if (flag === '--config') args.config = value();
    else if (flag === '--out') args.out = value();
    else if (flag === '--checkpoint') args.checkpoint = value();
    else if (flag === '--cgroup-dir') args.cgroupDir = value();
    else if (flag === '--resume') args.resume = true;
    else if (flag === '--dry-run') args.dryRun = true;
    else throw new Error(`unknown flag ${flag}. ${USAGE}`);
  }
  if (args.config === '') throw new Error(`--config is required. ${USAGE}`);
  return args;
}

/**
 * Exit codes: 0 finished, 1 usage or config error, 2 blocked by an absent
 * runtime (never a pass), 3 cancelled with checkpoint saved.
 */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  let args: CliArgs;
  let config;
  let reuse: ScenarioResult[] | undefined;
  try {
    args = parseArgs(argv);
    config = parseConfig(JSON.parse(await readFile(args.config, 'utf8')));
    if (config.quick?.reuseFrom) reuse = await loadReuse(config.quick.reuseFrom);
  } catch (error) {
    io.log(error instanceof ConfigError || error instanceof Error ? `error: ${error.message}` : 'error: invalid input');
    return 1;
  }

  const pins = pinningProblems(config);
  if (!args.dryRun && pins.length > 0) {
    for (const problem of pins) io.log(`error: ${problem}`);
    return 1;
  }

  if (args.dryRun) {
    for (const problem of pins) io.log(`warning: ${problem} (real runs are refused until it is pinned)`);
    for (const { experiment: e, profile: p } of expandScenarios(config)) {
      const budget = `ram=${p.ramCapMiB ?? 'unrestricted'}MiB(${p.ramMethod}) vram=${p.vramBudgetMiB ?? 'unrestricted'}MiB(${p.vramMethod}) SIMULATED-unless-verified`;
      io.log(`${e.id} runtime=${e.runtime} model=${e.model.name} profile=${p.id} ${budget} trials=${e.repetitions}x${e.requestsPerTrial}`);
    }
    return 0;
  }

  await mkdir(args.out, { recursive: true });
  const checkpoint = createFileCheckpointStore(args.checkpoint ?? join(args.out, 'checkpoint.json'));
  const outcome = await runCampaign(config, {
    createAdapter: (s) => createAdapter(s.experiment.runtime, { baseUrl: s.experiment.baseUrl, fetchFn: io.fetchFn }),
    checkpoint,
    now: () => Date.now(),
    resume: args.resume,
    sampler: args.cgroupDir ? createCgroupSampler({ dir: args.cgroupDir, now: () => Date.now() }) : undefined,
    limitProbe: args.cgroupDir ? createCgroupLimitProbe(args.cgroupDir) : undefined,
    signal: io.signal,
    log: io.log,
    reuse,
  });

  const doc = buildExport(outcome.results, { hardware: collectHardware(config.hardware), date: new Date().toISOString(), campaign: config.campaign });
  await writeFile(join(args.out, 'results.json'), toJson(doc), 'utf8');
  await writeFile(join(args.out, 'results.csv'), toCsv(doc), 'utf8');
  io.log(`results written to ${args.out} (real measurements: ${doc.realMeasurements})`);
  if (outcome.cancelled) return 3;
  return outcome.blocker === null ? 0 : 2;
}
