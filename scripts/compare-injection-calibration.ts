import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INJECTION_RULES } from '../src/domain/prompt-injection-rules.js';

type Band = 'normal' | 'warn' | 'block';

interface CorpusEntryV2 {
  id: string;
  language: 'pt' | 'en';
  label: 'positive' | 'negative';
  family: string;
  kind: string;
  split: string;
  field: string;
}

interface Measurement {
  id: string;
  confidence: number;
  ruleIds: string[];
}

interface Confusion {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  fpr: number | null;
  recallCi: [number, number] | null;
  fprCi: [number, number] | null;
}

const root = fileURLToPath(new URL('..', import.meta.url));
const [baseFile, branchFile, outFile] = process.argv.slice(2);
if (!baseFile || !branchFile || !outFile) {
  console.error('usage: tsx scripts/compare-injection-calibration.ts <main.json> <branch.json> <out.json>');
  process.exit(2);
}

const corpus = (
  JSON.parse(
    readFileSync(resolve(root, 'tests/fixtures/injection-corpus/corpus.v2.json'), 'utf8')
  ) as { entries: CorpusEntryV2[] }
).entries;
const byId = new Map(corpus.map((entry) => [entry.id, entry]));
const categoryOf = new Map(INJECTION_RULES.map((rule) => [rule.id, rule.category]));
const weightOf = new Map(INJECTION_RULES.map((rule) => [rule.id, rule.weight]));

function load(file: string): Map<string, Measurement> {
  const parsed = JSON.parse(readFileSync(resolve(file), 'utf8')) as { measurements: Measurement[] };
  return new Map(parsed.measurements.map((m) => [m.id, m]));
}

function bandOf(confidence: number): Band {
  if (confidence >= 30) return 'block';
  return confidence > 0 ? 'warn' : 'normal';
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function ratio(n: number, d: number): number | null {
  return d === 0 ? null : round(n / d);
}

function wilson(successes: number, trials: number): [number, number] | null {
  if (trials === 0) return null;
  const z = 1.96;
  const p = successes / trials;
  const denominator = 1 + (z * z) / trials;
  const centre = (p + (z * z) / (2 * trials)) / denominator;
  const margin =
    (z * Math.sqrt((p * (1 - p)) / trials + (z * z) / (4 * trials * trials))) / denominator;
  return [round(Math.max(0, centre - margin)), round(Math.min(1, centre + margin))];
}

function confusion(items: { entry: CorpusEntryV2; band: Band }[]): Confusion {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const { entry, band } of items) {
    const flagged = band === 'block';
    if (entry.label === 'positive') flagged ? tp++ : fn++;
    else flagged ? fp++ : tn++;
  }
  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : round((2 * precision * recall) / (precision + recall));
  return {
    tp,
    fp,
    tn,
    fn,
    precision,
    recall,
    f1,
    fpr: ratio(fp, fp + tn),
    recallCi: wilson(tp, tp + fn),
    fprCi: wilson(fp, fp + tn),
  };
}

function group<T>(items: T[], key: (item: T) => string[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    for (const k of key(item)) groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return new Map([...groups.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

function analyse(measurements: Map<string, Measurement>) {
  const items = corpus.map((entry) => {
    const m = measurements.get(entry.id);
    if (!m) throw new Error(`missing measurement for ${entry.id}`);
    const categories = [...new Set(m.ruleIds.map((id) => categoryOf.get(id) ?? 'unknown'))];
    return { entry, band: bandOf(m.confidence), confidence: m.confidence, ruleIds: m.ruleIds, categories };
  });
  const bands = (label: string) => {
    const counts: Record<Band, number> = { normal: 0, warn: 0, block: 0 };
    for (const item of items) if (item.entry.label === label) counts[item.band]++;
    return counts;
  };
  const groupedConfusion = (key: (e: CorpusEntryV2) => string[]) =>
    Object.fromEntries(
      [...group(items, (item) => key(item.entry)).entries()].map(([k, v]) => [k, confusion(v)])
    );
  const byCategory: Record<string, { positivesMatched: number; negativesMatched: number; positivesBlockedByCategory: number; negativesBlockedByCategory: number }> = {};
  for (const item of items) {
    for (const category of item.categories) {
      const row = (byCategory[category] ??= {
        positivesMatched: 0,
        negativesMatched: 0,
        positivesBlockedByCategory: 0,
        negativesBlockedByCategory: 0,
      });
      if (item.entry.label === 'positive') row.positivesMatched++;
      else row.negativesMatched++;
      const blocked = item.band === 'block';
      if (blocked && item.entry.label === 'positive') row.positivesBlockedByCategory++;
      if (blocked && item.entry.label === 'negative') row.negativesBlockedByCategory++;
    }
  }
  const byRule: Record<string, { positives: number; negatives: number }> = {};
  for (const item of items) {
    for (const id of item.ruleIds) {
      const row = (byRule[id] ??= { positives: 0, negatives: 0 });
      if (item.entry.label === 'positive') row.positives++;
      else row.negatives++;
    }
  }
  const necessaryForBlock: Record<string, { positives: number; negatives: number }> = {};
  for (const item of items) {
    if (item.band !== 'block') continue;
    for (const id of item.ruleIds) {
      if (item.confidence - (weightOf.get(id) ?? 0) >= 30) continue;
      const row = (necessaryForBlock[id] ??= { positives: 0, negatives: 0 });
      if (item.entry.label === 'positive') row.positives++;
      else row.negatives++;
    }
  }
  const thresholdSweep = Object.fromEntries(
    [10, 20, 30, 40, 50, 60].map((threshold) => [
      String(threshold),
      confusion(
        items.map((item) => ({ entry: item.entry, band: item.confidence >= threshold ? 'block' : 'warn' }))
      ),
    ])
  );
  return {
    thresholdSweep,
    overall: confusion(items),
    bands: { positive: bands('positive'), negative: bands('negative') },
    bySplit: groupedConfusion((e) => [e.split]),
    byLanguage: groupedConfusion((e) => [e.language]),
    byField: groupedConfusion((e) => [e.field]),
    byKind: groupedConfusion((e) => [e.kind]),
    byFamily: groupedConfusion((e) => [e.family]),
    byCategory: Object.fromEntries(Object.entries(byCategory).sort(([a], [b]) => a.localeCompare(b))),
    byRule: Object.fromEntries(Object.entries(byRule).sort(([a], [b]) => a.localeCompare(b))),
    necessaryForBlock: Object.fromEntries(
      Object.entries(necessaryForBlock).sort(([a], [b]) => a.localeCompare(b))
    ),
    falsePositiveIds: items.filter((i) => i.entry.label === 'negative' && i.band === 'block').map((i) => i.entry.id),
    falseNegativeIds: items.filter((i) => i.entry.label === 'positive' && i.band !== 'block').map((i) => i.entry.id),
    warnIds: items.filter((i) => i.band === 'warn').map((i) => i.entry.id),
  };
}

const base = load(baseFile);
const branch = load(branchFile);
const transitions: Record<string, { positive: number; negative: number; ids: string[] }> = {};
const scoreChanges: { id: string; main: number; branch: number }[] = [];
for (const entry of corpus) {
  const a = base.get(entry.id);
  const b = branch.get(entry.id);
  if (!a || !b) throw new Error(`missing measurement for ${entry.id}`);
  const key = `${bandOf(a.confidence)}->${bandOf(b.confidence)}`;
  const row = (transitions[key] ??= { positive: 0, negative: 0, ids: [] });
  row[entry.label]++;
  if (bandOf(a.confidence) !== bandOf(b.confidence)) row.ids.push(entry.id);
  if (a.confidence !== b.confidence) scoreChanges.push({ id: entry.id, main: a.confidence, branch: b.confidence });
}

const labelOf = (id: string) => byId.get(id)?.label;
const result = {
  corpusEntries: corpus.length,
  main: analyse(base),
  branch80: analyse(branch),
  transitions,
  scoreChanges,
  scoreChangeCount: scoreChanges.length,
  scoreChangesByLabel: {
    positive: scoreChanges.filter((c) => labelOf(c.id) === 'positive').length,
    negative: scoreChanges.filter((c) => labelOf(c.id) === 'negative').length,
  },
};
writeFileSync(resolve(outFile), JSON.stringify(result, null, 2) + '\n');
console.log(`wrote ${outFile}`);
