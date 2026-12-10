import { describe, expect, it } from 'vitest';
import { classifyTermination } from '../../../tools/benchmarks/local-models/termination';
import { runWithWatchdog } from '../../../tools/benchmarks/local-models/watchdog';

describe('classifyTermination', () => {
  it('attributes to OS OOM when the cgroup oom_kill counter rose', () => {
    expect(classifyTermination({ exitCode: 137, signal: 'SIGKILL', oomKillDelta: 1 })).toMatchObject({ cause: 'os_oom', ramOom: true });
  });
  it('attributes to process manager when it reports a reap and no oom_kill', () => {
    expect(classifyTermination({ exitCode: 137, signal: 'SIGKILL', oomKillDelta: 0, reapedByManager: true })).toMatchObject({ cause: 'process_manager_reaped', ramOom: false });
  });
  it('does not guess for an unattributed SIGKILL', () => {
    expect(classifyTermination({ exitCode: 137, signal: 'SIGKILL', oomKillDelta: null })).toMatchObject({ cause: 'unattributed_kill', ramOom: false });
    expect(classifyTermination({ exitCode: null, signal: null })).toMatchObject({ cause: 'unknown', ramOom: false });
  });
  it('zero exit is clean exit', () => {
    expect(classifyTermination({ exitCode: 0, signal: null, oomKillDelta: 0 })).toMatchObject({ cause: 'clean_exit', ramOom: false });
  });
  it('oom counter wins over manager flag', () => {
    expect(classifyTermination({ exitCode: 137, signal: 'SIGKILL', oomKillDelta: 2, reapedByManager: true }).cause).toBe('os_oom');
  });
  it('non-kill crash is a crash', () => {
    expect(classifyTermination({ exitCode: 1, signal: null, oomKillDelta: 0 }).cause).toBe('crash');
  });
});

describe('runWithWatchdog', () => {
  it('returns ok', async () => {
    expect(await runWithWatchdog(async () => 5, { timeoutMs: 100 })).toEqual({ kind: 'ok', value: 5 });
  });
  it('times out and aborts the task signal, even if the task ignores it', async () => {
    let aborted = false;
    const r = await runWithWatchdog((s) => { s.addEventListener('abort', () => { aborted = true; }); return new Promise(() => undefined); }, { timeoutMs: 20 });
    expect(r.kind).toBe('timeout');
    expect(aborted).toBe(true);
  });
  it('cancels on external signal, including already aborted', async () => {
    const ac = new AbortController();
    const p = runWithWatchdog(() => new Promise(() => undefined), { timeoutMs: 1000, signal: ac.signal });
    ac.abort();
    expect((await p).kind).toBe('cancelled');
    expect((await runWithWatchdog(async () => 1, { timeoutMs: 1000, signal: ac.signal })).kind).toBe('cancelled');
  });
  it('captures thrown errors as error without message', async () => {
    const r = await runWithWatchdog(async () => { throw new Error('secret'); }, { timeoutMs: 100 });
    expect(r).toEqual({ kind: 'error' });
  });
});
