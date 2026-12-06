import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { assertSanitized } from './export';
import type { ScenarioResult } from './result';

export const CHECKPOINT_SCHEMA_VERSION = 1;

export class CheckpointMismatchError extends Error {
  constructor() {
    super('Checkpoint belongs to a different config; remove it or fix the config before resuming.');
    this.name = 'CheckpointMismatchError';
  }
}

export class CheckpointCorruptError extends Error {
  constructor() {
    super('Checkpoint file is corrupt or has an unsupported version.');
    this.name = 'CheckpointCorruptError';
  }
}

export interface CheckpointStore {
  load(configHash: string): Promise<ScenarioResult[]>;
  save(configHash: string, campaign: string, results: readonly ScenarioResult[]): Promise<void>;
}

export function createMemoryCheckpointStore(): CheckpointStore {
  let saved: { hash: string; results: ScenarioResult[] } | null = null;
  return {
    async load(configHash) {
      if (saved === null) return [];
      if (saved.hash !== configHash) throw new CheckpointMismatchError();
      return structuredClone(saved.results);
    },
    async save(configHash, _campaign, results) {
      saved = { hash: configHash, results: structuredClone([...results]) };
    },
  };
}

/**
 * Local checkpoint file holding only sanitized scenario results (numbers,
 * statuses, versions). Written atomically through a temp file and rename.
 */
export function createFileCheckpointStore(path: string): CheckpointStore {
  return {
    async load(configHash) {
      let raw: string;
      try {
        raw = await readFile(path, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      }
      let doc: unknown;
      try {
        doc = JSON.parse(raw);
      } catch {
        throw new CheckpointCorruptError();
      }
      const rec = doc as { schemaVersion?: unknown; configHash?: unknown; results?: unknown };
      if (typeof doc !== 'object' || doc === null || rec.schemaVersion !== CHECKPOINT_SCHEMA_VERSION || !Array.isArray(rec.results) || typeof rec.configHash !== 'string') {
        throw new CheckpointCorruptError();
      }
      if (rec.configHash !== configHash) throw new CheckpointMismatchError();
      return rec.results as ScenarioResult[];
    },
    async save(configHash, campaign, results) {
      const doc = { schemaVersion: CHECKPOINT_SCHEMA_VERSION, campaign, configHash, results };
      assertSanitized(doc);
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      await writeFile(tmp, JSON.stringify(doc, null, 2), 'utf8');
      await rename(tmp, path);
    },
  };
}
