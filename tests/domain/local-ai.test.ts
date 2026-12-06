import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  probeLocalAiCapabilities,
  selectLocalAiProvider,
  unsupportedVisionOutcome,
  type LocalAiCapabilities,
  type LocalAiProvider,
  type LocalAiRuntime,
} from '../../src/domain/local-ai/index.js';

function fakeProvider(runtime: LocalAiRuntime): LocalAiProvider {
  const capabilities: LocalAiCapabilities = { text: true, vision: false, structuredOutput: true };
  return {
    runtime,
    capabilities: () => capabilities,
    generateText: async (_request, signal) =>
      signal.aborted ? { status: 'cancelled' } : { status: 'ok', value: runtime },
    observeVision: async (_request, signal) => unsupportedVisionOutcome(signal),
  };
}

describe('selectLocalAiProvider', () => {
  const both = { ollama: fakeProvider('ollama'), llamacpp: fakeProvider('llamacpp') };

  it('selects the explicitly configured runtime', () => {
    const result = selectLocalAiProvider({ runtime: 'llamacpp' }, both);
    expect(result.status === 'selected' && result.provider.runtime).toBe('llamacpp');
  });

  it('defaults to ollama when no runtime is configured', () => {
    const result = selectLocalAiProvider({}, both);
    expect(result.status === 'selected' && result.provider.runtime).toBe('ollama');
  });

  it('never fails over to another runtime', () => {
    const result = selectLocalAiProvider({ runtime: 'llamacpp' }, { ollama: both.ollama });
    expect(result).toEqual({ status: 'unavailable', runtime: 'llamacpp' });
  });

  it('is unavailable when the registry is empty', () => {
    expect(selectLocalAiProvider({ runtime: 'ollama' }, {})).toEqual({
      status: 'unavailable',
      runtime: 'ollama',
    });
  });

  it('rejects unknown runtime values without falling back', () => {
    for (const runtime of ['openrouter', 42, null, '__proto__', 'toString']) {
      expect(selectLocalAiProvider({ runtime }, both)).toEqual({
        status: 'unavailable',
        runtime: null,
      });
    }
  });

  it('rejects a registry entry whose identity does not match', () => {
    const result = selectLocalAiProvider({ runtime: 'llamacpp' }, { llamacpp: both.ollama });
    expect(result).toEqual({ status: 'unavailable', runtime: 'llamacpp' });
  });
});

describe('probeLocalAiCapabilities', () => {
  it('reads declared capabilities of the requested model', () => {
    const result = probeLocalAiCapabilities(
      {
        models: [
          { id: 'a', capabilities: ['completion'] },
          { id: 'b', capabilities: ['completion', 'vision', 'structured_output'] },
        ],
      },
      'b'
    );
    expect(result).toEqual({
      status: 'ok',
      capabilities: { text: true, vision: true, structuredOutput: true },
    });
  });

  it('does not infer vision from the model name', () => {
    const result = probeLocalAiCapabilities(
      { models: [{ id: 'llava-vision-vl:latest' }, { id: 'qwen2.5-vl', capabilities: ['completion'] }] },
      'llava-vision-vl:latest'
    );
    expect(result).toEqual({
      status: 'ok',
      capabilities: { text: true, vision: false, structuredOutput: false },
    });
    const declared = probeLocalAiCapabilities(
      { models: [{ id: 'qwen2.5-vl', capabilities: ['completion'] }] },
      'qwen2.5-vl'
    );
    expect(declared.status === 'ok' && declared.capabilities.vision).toBe(false);
  });

  it('reports no capabilities for a missing model', () => {
    expect(probeLocalAiCapabilities({ models: [] }, 'x')).toEqual({
      status: 'ok',
      capabilities: { text: false, vision: false, structuredOutput: false },
    });
  });

  it('marks empty and malformed listings invalid', () => {
    const bad: unknown[] = [
      undefined,
      null,
      '',
      [],
      {},
      { models: 'x' },
      { models: [null] },
      { models: [{ id: 1 }] },
      { models: [{ id: '' }] },
      { models: [{ id: 'a', capabilities: 'vision' }] },
      { models: [{ id: 'a', capabilities: [1] }] },
    ];
    for (const listing of bad) {
      expect(probeLocalAiCapabilities(listing, 'a')).toEqual({ status: 'invalid' });
    }
  });
});

describe('provider outcomes', () => {
  it('vision is unsupported', async () => {
    const provider = fakeProvider('ollama');
    const outcome = await provider.observeVision(
      { schemaId: 'security-v1', prompt: 'p' },
      new AbortController().signal
    );
    expect(outcome).toEqual({ status: 'unsupported', reason: 'vision' });
  });

  it('already aborted signal yields cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const provider = fakeProvider('ollama');
    expect(await provider.generateText({ schemaId: 'security-v1', prompt: 'p' }, controller.signal)).toEqual({
      status: 'cancelled',
    });
    expect(await provider.observeVision({ schemaId: 'security-v1', prompt: 'p' }, controller.signal)).toEqual({
      status: 'cancelled',
    });
  });
});

describe('local-ai module invariants', () => {
  const dir = join(__dirname, '../../src/domain/local-ai');
  const forbidden = /\b(fetch|XMLHttpRequest|console|localStorage)\b|browser\.storage/;

  it('uses no network, logging or storage APIs', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(forbidden);
    }
  });
});
