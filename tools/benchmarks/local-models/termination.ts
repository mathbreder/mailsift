export interface ProcessObservation {
  readonly exitCode?: number | null;
  readonly signal?: string | null;
  readonly oomKillDelta?: number | null;
  readonly reapedByManager?: boolean | null;
}

export type TerminationCause =
  | 'os_oom'
  | 'process_manager_reaped'
  | 'unattributed_kill'
  | 'crash'
  | 'clean_exit'
  | 'unknown';

export interface TerminationClassification {
  readonly cause: TerminationCause;
  readonly ramOom: boolean;
}

/**
 * Attributes a runtime termination. Only a rise of the kernel cgroup
 * oom_kill counter counts as an OS OOM. A SIGKILL (exit 137) without that
 * counter or a manager report stays unattributed: it is never guessed as OOM.
 */
export function classifyTermination(obs: ProcessObservation): TerminationClassification {
  if (typeof obs.oomKillDelta === 'number' && obs.oomKillDelta > 0) return { cause: 'os_oom', ramOom: true };
  if (obs.reapedByManager === true) return { cause: 'process_manager_reaped', ramOom: false };
  const killed = obs.signal === 'SIGKILL' || obs.exitCode === 137;
  if (obs.exitCode === 0 && !obs.signal) return { cause: 'clean_exit', ramOom: false };
  if (killed) return { cause: 'unattributed_kill', ramOom: false };
  if ((typeof obs.exitCode === 'number' && obs.exitCode > 0) || (typeof obs.signal === 'string' && obs.signal !== '')) {
    return { cause: 'crash', ramOom: false };
  }
  return { cause: 'unknown', ramOom: false };
}
