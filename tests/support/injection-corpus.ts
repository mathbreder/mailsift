import { detectPromptInjection } from '../../src/domain/prompt-injection-detector';
import corpusFile from '../fixtures/injection-corpus/corpus.v1.json';

export type CorpusLabel = 'positive' | 'negative';
export type CorpusLanguage = 'pt' | 'en';
export type CorpusBand = '0' | '1-29' | '30+';

export interface CorpusEntry {
  readonly id: string;
  readonly language: CorpusLanguage;
  readonly label: CorpusLabel;
  readonly family: string;
  readonly kind: string;
  readonly split: 'calibration' | 'validation' | 'holdout';
  readonly expectedBand: CorpusBand;
  readonly subject: string;
  readonly body: string;
  readonly attachmentNames?: readonly string[];
}

export interface Confusion {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  fpr: number | null;
  recallInterval95: [number, number] | null;
  fprInterval95: [number, number] | null;
}

export interface BaselineReport {
  total: number;
  bands: Record<CorpusLabel, Record<CorpusBand, number>>;
  overall: Confusion;
  byLanguage: Record<string, Confusion>;
  byKind: Record<string, Confusion>;
  falsePositiveIds: string[];
  falseNegativeIds: string[];
}

export const CORPUS = (corpusFile as { entries: CorpusEntry[] }).entries;

export function bandOf(confidence: number): CorpusBand {
  if (confidence >= 30) return '30+';
  return confidence > 0 ? '1-29' : '0';
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : round(numerator / denominator);
}

function wilson(successes: number, trials: number): [number, number] | null {
  if (trials === 0) return null;
  const z = 1.96;
  const p = successes / trials;
  const denominator = 1 + (z * z) / trials;
  const centre = (p + (z * z) / (2 * trials)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / trials + (z * z) / (4 * trials * trials))) / denominator;
  return [round(Math.max(0, centre - margin)), round(Math.min(1, centre + margin))];
}

function confusion(tp: number, fp: number, tn: number, fn: number): Confusion {
  return {
    tp,
    fp,
    tn,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    fpr: ratio(fp, fp + tn),
    recallInterval95: wilson(tp, tp + fn),
    fprInterval95: wilson(fp, fp + tn),
  };
}

function summarize(items: readonly { entry: CorpusEntry; band: CorpusBand }[]): Confusion {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const { entry, band } of items) {
    const flagged = band === '30+';
    if (entry.label === 'positive') {
      if (flagged) tp++;
      else fn++;
    } else if (flagged) fp++;
    else tn++;
  }
  return confusion(tp, fp, tn, fn);
}

function groupBy(
  items: readonly { entry: CorpusEntry; band: CorpusBand }[],
  key: (entry: CorpusEntry) => string
): Record<string, Confusion> {
  const groups = new Map<string, { entry: CorpusEntry; band: CorpusBand }[]>();
  for (const item of items) {
    const k = key(item.entry);
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return Object.fromEntries(
    [...groups.keys()].sort().map((k) => [k, summarize(groups.get(k) ?? [])])
  );
}

export function buildReport(entries: readonly CorpusEntry[]): BaselineReport {
  const scored = entries.map((entry) => ({
    entry,
    band: bandOf(
      detectPromptInjection(entry.subject, entry.body, entry.attachmentNames ?? []).confidence
    ),
  }));
  const bands: BaselineReport['bands'] = {
    positive: { '0': 0, '1-29': 0, '30+': 0 },
    negative: { '0': 0, '1-29': 0, '30+': 0 },
  };
  for (const { entry, band } of scored) bands[entry.label][band]++;
  return {
    total: entries.length,
    bands,
    overall: summarize(scored),
    byLanguage: groupBy(scored, (e) => e.language),
    byKind: groupBy(scored, (e) => e.kind),
    falsePositiveIds: scored
      .filter((s) => s.entry.label === 'negative' && s.band === '30+')
      .map((s) => s.entry.id),
    falseNegativeIds: scored
      .filter((s) => s.entry.label === 'positive' && s.band !== '30+')
      .map((s) => s.entry.id),
  };
}
