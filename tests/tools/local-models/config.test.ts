import { describe, expect, it } from 'vitest';
import { parseConfig, ConfigError, configHash, expandScenarios } from '../../../tools/benchmarks/local-models/config';
import { assertLoopbackUrl, NonLoopbackEndpointError } from '../../../tools/benchmarks/local-models/network';
import { baseConfig } from './helpers';

describe('parseConfig', () => {
  it('accepts a valid config and applies defaults', () => {
    const cfg = parseConfig(baseConfig());
    expect(cfg.experiments[0].staleSampleMs).toBe(5000);
    expect(cfg.experiments[0].gates.minSchemaValidRate).toBe(1);
    expect(cfg.experiments[0].gates.maxFailureRate).toBe(0);
    expect(expandScenarios(cfg)).toHaveLength(1);
  });

  it('rejects non-object input', () => {
    expect(() => parseConfig(null)).toThrow(ConfigError);
    expect(() => parseConfig('x')).toThrow(ConfigError);
  });

  it('rejects non-loopback endpoints', () => {
    const c: any = baseConfig();
    c.experiments[0].baseUrl = 'http://192.168.0.10:8080';
    expect(() => parseConfig(c)).toThrow(/loopback/);
    c.experiments[0].baseUrl = 'https://api.example.com';
    expect(() => parseConfig(c)).toThrow(ConfigError);
  });

  it('rejects unknown profile references and duplicate ids', () => {
    const c: any = baseConfig();
    c.experiments[0].profile = 'missing';
    expect(() => parseConfig(c)).toThrow(/unknown profile/);
    const d: any = baseConfig();
    d.experiments.push({ ...d.experiments[0] });
    expect(() => parseConfig(d)).toThrow(/duplicate/);
  });

  it('requires pinned runtime version and model revision', () => {
    const c: any = baseConfig();
    c.experiments[0].runtimeVersion = '';
    expect(() => parseConfig(c)).toThrow(/runtimeVersion/);
    const d: any = baseConfig();
    delete d.experiments[0].model.revision;
    expect(() => parseConfig(d)).toThrow(/revision/);
  });

  it('enforces numeric boundaries', () => {
    for (const [key, bad] of [['repetitions', 0], ['repetitions', 21], ['requestsPerTrial', 0], ['timeoutMs', 999], ['maxRetries', 4], ['maxRetries', -1], ['headroomMiB', -1]] as const) {
      const c: any = baseConfig();
      c.experiments[0][key] = bad;
      expect(() => parseConfig(c), `${key}=${bad}`).toThrow(ConfigError);
    }
    for (const [key, ok] of [['repetitions', 1], ['repetitions', 20], ['maxRetries', 0], ['maxRetries', 3], ['timeoutMs', 1000]] as const) {
      const c: any = baseConfig();
      c.experiments[0][key] = ok;
      expect(() => parseConfig(c), `${key}=${ok}`).not.toThrow();
    }
  });

  it('rejects credential-like fields anywhere in the config', () => {
    const c: any = baseConfig();
    c.experiments[0].apiKey = 'x';
    expect(() => parseConfig(c)).toThrow(/credential/);
  });

  it('rejects an invalid profile', () => {
    const c: any = baseConfig();
    c.profiles[0].ramCapMiB = -5;
    expect(() => parseConfig(c)).toThrow(ConfigError);
    const d: any = baseConfig();
    d.profiles[0].vramMethod = 'cpu-only';
    d.profiles[0].vramBudgetMiB = 2048;
    expect(() => parseConfig(d)).toThrow(/cpu-only/);
  });

  it('hash is stable and changes with content', () => {
    const a = parseConfig(baseConfig());
    const b = parseConfig(baseConfig());
    expect(configHash(a)).toBe(configHash(b));
    const c: any = baseConfig();
    c.experiments[0].seed = 8;
    expect(configHash(parseConfig(c))).not.toBe(configHash(a));
  });
});

describe('assertLoopbackUrl', () => {
  it('accepts loopback hosts', () => {
    for (const u of ['http://127.0.0.1:11434', 'http://localhost:8080', 'http://[::1]:8080', 'http://127.1.2.3:1']) {
      expect(() => assertLoopbackUrl(u)).not.toThrow();
    }
  });
  it('rejects everything else', () => {
    for (const u of ['http://10.0.0.1', 'http://0.0.0.0:80', 'http://127.0.0.1.evil.example', 'https://127.0.0.1', 'ftp://127.0.0.1', 'not a url', 'http://user:pw@127.0.0.1']) {
      expect(() => assertLoopbackUrl(u), u).toThrow(NonLoopbackEndpointError);
    }
  });
});
