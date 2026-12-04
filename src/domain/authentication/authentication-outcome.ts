/**
 * Normalization of RFC 8601 method result keywords (`spf=`, `dkim=`, `dmarc=`)
 * into the outcomes used by the authentication assessment. Keywords that are
 * not valid for the method map to `unknown`, never to a negative outcome.
 */

export type AuthMechanism = 'spf' | 'dkim' | 'dmarc';

export type AuthOutcome = 'pass' | 'fail' | 'softfail' | 'none' | 'unknown';

const EVALUATION_ERROR_RESULTS: ReadonlySet<string> = new Set(['temperror', 'permerror']);

const OUTCOMES: Readonly<Record<AuthMechanism, ReadonlyMap<string, AuthOutcome>>> = {
  spf: new Map<string, AuthOutcome>([
    ['pass', 'pass'],
    ['fail', 'fail'],
    ['softfail', 'softfail'],
    ['neutral', 'none'],
    ['none', 'none'],
  ]),
  dkim: new Map<string, AuthOutcome>([
    ['pass', 'pass'],
    ['fail', 'fail'],
    ['none', 'none'],
  ]),
  dmarc: new Map<string, AuthOutcome>([
    ['pass', 'pass'],
    ['bestguesspass', 'none'],
    ['fail', 'fail'],
    ['none', 'none'],
  ]),
};

/**
 * Maps a method keyword to an outcome. Returns `evaluation_error` for
 * `temperror` and `permerror` (the check could not run) and `unknown` for any
 * keyword that is not valid for the method, such as `dkim=policy`.
 */
export function normalizeAuthOutcome(
  mechanism: AuthMechanism,
  keyword: string
): AuthOutcome | 'evaluation_error' {
  const key = keyword.trim().toLowerCase();
  if (EVALUATION_ERROR_RESULTS.has(key)) return 'evaluation_error';
  return OUTCOMES[mechanism].get(key) ?? 'unknown';
}
