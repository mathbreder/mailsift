import { describe, expect, it } from 'vitest';
import {
  authenticationFailureOf,
  readAuthenticationFailure,
  readHistorySignals,
  toHistorySignals,
} from '../../src/domain/security-history-evidence';
import { buildAnalysisCoverage } from '../../src/domain/analysis-coverage';
import type { DetectedSignal } from '../../src/domain/security-verdict';

const coverage = (verified: boolean) =>
  buildAnalysisCoverage({
    authenticationVerified: verified,
    linkTotal: 0,
    linkAnalyzed: 0,
    attachmentTotal: 0,
    attachmentInspected: 0,
  });

function signal(code: string, severity: DetectedSignal['severity'] = 'high'): DetectedSignal {
  return {
    code,
    severity,
    label: 'SYNTHETIC-LABEL-MARKER',
    explanation: 'SYNTHETIC-EXPLANATION-MARKER',
    scoreImpact: 10,
    occurrences: { count: 1, sample: [{ source: 'link', index: 0 }] },
  };
}

describe('toHistorySignals', () => {
  it('keeps only code, category and severity', () => {
    const result = toHistorySignals([signal('link_shortener', 'medium'), signal('reply_to_mismatch')]);

    expect(result).toEqual([
      { code: 'link_shortener', category: 'link', severity: 'medium' },
      { code: 'reply_to_mismatch', category: 'sender', severity: 'high' },
    ]);
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC');
  });

  it('drops codes that are not in the rule registry', () => {
    expect(toHistorySignals([signal('SYNTHETIC-FREE-TEXT code')])).toEqual([]);
  });
});

describe('authenticationFailureOf', () => {
  it('is failed when the failure signal is present', () => {
    expect(authenticationFailureOf([signal('auth_dmarc_fail')], coverage(true))).toBe('failed');
  });

  it('is not_detected only when authentication was verified', () => {
    expect(authenticationFailureOf([], coverage(true))).toBe('not_detected');
    expect(authenticationFailureOf([], coverage(false))).toBe('unknown');
  });
});

describe('readers for stored values', () => {
  it('returns undefined for entries saved before the fields existed', () => {
    expect(readHistorySignals(undefined)).toBeUndefined();
    expect(readHistorySignals('x')).toBeUndefined();
    expect(readAuthenticationFailure(undefined)).toBeUndefined();
  });

  it('skips malformed or mismatched items and rejects unknown states', () => {
    const result = readHistorySignals([
      { code: 'link_shortener', category: 'link', severity: 'low' },
      { code: 'link_shortener', category: 'content', severity: 'low' },
      { code: 'link_shortener', category: 'link', severity: '<b>x</b>' },
      { code: '<img src=x>', category: 'link', severity: 'low' },
      null,
      7,
    ]);

    expect(result).toEqual([{ code: 'link_shortener', category: 'link', severity: 'low' }]);
    expect(readAuthenticationFailure('<b>x</b>')).toBeUndefined();
    expect(readAuthenticationFailure('failed')).toBe('failed');
  });
});
