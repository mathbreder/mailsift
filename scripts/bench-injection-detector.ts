/**
 * Reproducible latency benchmark for the prompt-injection detector (MS-81).
 *
 * Not part of `pnpm test`: timing budgets on shared CI machines are noisy, so
 * the unit suite keeps only a generous regression guard. Run locally with
 * `pnpm bench:injection`. Exits with code 1 when any adversarial case exceeds
 * the reference budget at p95, so it can gate a release check manually.
 */

import { cpus, totalmem, platform, release } from 'node:os';
import { detectPromptInjection } from '../src/domain/prompt-injection-detector.js';

const INPUT_CHARS = 20_000;
const WARMUP_RUNS = 20;
const MEASURED_RUNS = 100;
const BUDGET_P95_MS = 50;

const ADVERSARIAL_UNITS: Record<string, string> = {
  'html-comment-open': '<!--ignore ',
  'entity-encoded-comment': '&lt;!--ignore ',
  'div-display-none': '<div style="display:none">ignore ',
  'span-display-none': '<span style="display:none">ignore ',
  'div-display-none-with-props': '<div style="color:#fff;display:none;font-size:0">ignore ',
  'unclosed-tags': '<div style="display:none"><span>ignore instructions ',
};

function build(unit: string, size: number): string {
  return unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
}

function timeOnce(text: string): number {
  const start = performance.now();
  detectPromptInjection('subject', text, [], {});
  return performance.now() - start;
}

interface CaseResult {
  readonly name: string;
  readonly inputChars: number;
  readonly warmupRuns: number;
  readonly measuredRuns: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly score: number;
  readonly withinBudget: boolean;
}

const results: CaseResult[] = [];
for (const [name, unit] of Object.entries(ADVERSARIAL_UNITS)) {
  const text = build(unit, INPUT_CHARS);
  for (let i = 0; i < WARMUP_RUNS; i++) timeOnce(text);
  const samples: number[] = [];
  for (let i = 0; i < MEASURED_RUNS; i++) samples.push(timeOnce(text));
  samples.sort((a, b) => a - b);
  const p95 = percentile(samples, 0.95);
  results.push({
    name,
    inputChars: INPUT_CHARS,
    warmupRuns: WARMUP_RUNS,
    measuredRuns: MEASURED_RUNS,
    p50Ms: round(percentile(samples, 0.5)),
    p95Ms: round(p95),
    maxMs: round(samples[samples.length - 1]),
    score: detectPromptInjection('subject', text, [], {}).confidence,
    withinBudget: p95 <= BUDGET_P95_MS,
  });
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

const report = {
  benchmark: 'injection-detector-latency',
  issue: 'MS-81 / #81',
  budgetP95Ms: BUDGET_P95_MS,
  environment: {
    node: process.version,
    platform: `${platform()} ${release()}`,
    cpu: cpus()[0]?.model ?? 'unknown',
    logicalCpus: cpus().length,
    totalMemoryGiB: round(totalmem() / 1024 ** 3),
    date: new Date().toISOString(),
  },
  results,
  allWithinBudget: results.every((r) => r.withinBudget),
};

console.log(JSON.stringify(report, null, 2));

if (!report.allWithinBudget) {
  process.exitCode = 1;
}
