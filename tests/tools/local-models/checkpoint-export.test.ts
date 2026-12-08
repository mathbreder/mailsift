import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileCheckpointStore, CheckpointCorruptError, CheckpointMismatchError } from '../../../tools/benchmarks/local-models/checkpoint';
import { buildExport, toCsv, toJson, assertSanitized, EXPORT_SCHEMA_VERSION, CSV_COLUMNS } from '../../../tools/benchmarks/local-models/export';
import { makeEmptyResult } from '../../../tools/benchmarks/local-models/result';
import { parseConfig, expandScenarios } from '../../../tools/benchmarks/local-models/config';
import { baseConfig } from './helpers';

const scenario = () => expandScenarios(parseConfig(baseConfig()))[0];
const meta = { runtimeFacts: {}, hardware: { cpuModel: 'cpu', logicalCpus: 4, totalMemoryMiB: 1000, platform: 'linux', gpuModel: null, gpuDedicatedVramMiB: null, driverVersion: null }, date: '2026-01-01T00:00:00.000Z' };

describe('file checkpoint store', () => {
  it('returns empty for a missing file and round-trips results', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ckpt-'));
    try {
      const store = createFileCheckpointStore(join(dir, 'c.json'));
      expect(await store.load('h')).toEqual([]);
      const r = makeEmptyResult(scenario(), 'not_run', 'x');
      await store.save('h', 'camp', [r]);
      expect(await store.load('h')).toEqual([r]);
      expect(await readdir(dir)).toEqual(['c.json']);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('rejects hash mismatch and corrupt content', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ckpt-'));
    try {
      const file = join(dir, 'c.json');
      const store = createFileCheckpointStore(file);
      await store.save('h', 'camp', []);
      await expect(store.load('other')).rejects.toBeInstanceOf(CheckpointMismatchError);
      await writeFile(file, '{broken');
      await expect(store.load('h')).rejects.toBeInstanceOf(CheckpointCorruptError);
      await writeFile(file, JSON.stringify({ schemaVersion: 99, configHash: 'h', results: [] }));
      await expect(store.load('h')).rejects.toBeInstanceOf(CheckpointCorruptError);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('checkpoint contains only the sanitized result structure', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ckpt-'));
    try {
      const file = join(dir, 'c.json');
      await createFileCheckpointStore(file).save('h', 'camp', [makeEmptyResult(scenario(), 'not_run', 'x')]);
      const saved = JSON.parse(await readFile(file, 'utf8'));
      expect(() => assertSanitized(saved)).not.toThrow();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('export', () => {
  it('builds a versioned document with metadata and pending marker', () => {
    const doc = buildExport([makeEmptyResult(scenario(), 'not_run', 'runtime_absent')], meta);
    expect(doc.schemaVersion).toBe(EXPORT_SCHEMA_VERSION);
    expect(doc.date).toBe(meta.date);
    expect(doc.realMeasurements).toBe('pending');
    expect(doc.results[0]).toMatchObject({ runtime: 'llamacpp', runtimeVersion: 'b9999', modelRevision: 'sha256:aaaa' });
    expect(JSON.parse(toJson(doc)).schemaVersion).toBe(EXPORT_SCHEMA_VERSION);
  });

  it('marks measurements as recorded only when a scenario actually ran', () => {
    const ran = { ...makeEmptyResult(scenario(), 'pass_within_budget', ''), requests: 3, successes: 3 };
    expect(buildExport([ran], meta).realMeasurements).toBe('recorded');
  });

  it('csv has stable header, one row per result, null as empty', () => {
    const doc = buildExport([makeEmptyResult(scenario(), 'not_run', 'runtime_absent')], meta);
    const lines = toCsv(doc).trimEnd().split('\n');
    expect(lines[0]).toBe(CSV_COLUMNS.join(','));
    expect(lines).toHaveLength(2);
    expect(lines[1].split(',').length).toBe(CSV_COLUMNS.length);
    expect(lines[1]).not.toContain('null');
  });

  it('exports both accuracy metrics with their denominators and fixture counts', () => {
    const result = {
      ...makeEmptyResult(scenario(), 'pass_within_budget', ''),
      requests: 6,
      successes: 5,
      correctResponses: 4,
      accuracy: 0.8,
      accuracyDenominator: 5,
      accuracyAllRequests: 0.6667,
      accuracyAllRequestsDenominator: 6,
      schemaValidDenominator: 5,
      failureRateDenominator: 6,
      fixtureCount: 12,
      distinctFixturesUsed: 6,
    };
    const doc = buildExport([result], meta);
    const json = toJson(doc);
    const csv = toCsv(doc);
    for (const key of [
      'accuracyAllRequests',
      'accuracyAllRequestsDenominator',
      'accuracyDenominator',
      'schemaValidDenominator',
      'failureRateDenominator',
      'distinctFixturesUsed',
    ]) {
      expect(CSV_COLUMNS).toContain(key);
      expect(json).toContain(`"${key}"`);
      expect(csv.split('\n')[0].split(',')).toContain(key);
    }
  });

  it('csv escapes commas, quotes, newlines and neutralizes formulas', () => {
    const r = { ...makeEmptyResult(scenario(), 'not_run', '=cmd,"x"\nnew'), modelId: '+SUM(1)' };
    const csv = toCsv(buildExport([r], meta));
    expect(csv).toContain('"\'=cmd,""x""\nnew"');
    expect(csv).toContain("'+SUM(1)");
  });

  it('assertSanitized rejects forbidden keys and credential-looking values', () => {
    expect(() => assertSanitized({ prompt: 'x' })).toThrow();
    expect(() => assertSanitized({ a: { rawResponse: 'x' } })).toThrow();
    expect(() => assertSanitized({ a: [{ emailBody: 'x' }] })).toThrow();
    expect(() => assertSanitized({ note: 'Bearer abcdefghijklmnop' })).toThrow();
    expect(() => assertSanitized({ note: 'sk-abcdefghijklmnopqrstuvwxyz' })).toThrow();
    expect(() => assertSanitized({ status: 'ok', n: 1 })).not.toThrow();
  });

  it('export fails closed when a result carries forbidden content', () => {
    const bad: any = { ...makeEmptyResult(scenario(), 'not_run', ''), prompt: 'secret' };
    expect(() => buildExport([bad], meta)).toThrow();
  });
});
