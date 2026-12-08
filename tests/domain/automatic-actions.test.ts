import { describe, expect, it } from 'vitest';
import {
  decideAutomaticActions,
  deterministicActionAuthorization,
  type AutomaticActionsSettings,
} from '../../src/domain/automatic-actions';
import { ESCALATION_SCORE_FLOOR } from '../../src/domain/security-signal-detector';

const ALL_ON: AutomaticActionsSettings = {
  moveEnabled: true,
  moveClassifications: ['possible_phishing', 'spam'],
  markJunkEnabled: true,
  markJunkClassifications: ['possible_phishing'],
};

const ALL_OFF: AutomaticActionsSettings = {
  moveEnabled: false,
  moveClassifications: ['possible_phishing', 'spam'],
  markJunkEnabled: false,
  markJunkClassifications: ['possible_phishing'],
};

describe('decideAutomaticActions', () => {
  it('derives action-specific authorization from deterministic class and high-severity evidence', () => {
    const mediumEvidence = [{ code: 'weak', severity: 'medium' }];
    const highEvidence = [{ code: 'strong', severity: 'high' }];
    const criticalEvidence = [{ code: 'critical', severity: 'critical' }];

    expect(deterministicActionAuthorization('suspicious', mediumEvidence)).toEqual({ move: false, markJunk: false });
    expect(deterministicActionAuthorization('suspicious', highEvidence)).toEqual({ move: false, markJunk: true });
    expect(deterministicActionAuthorization('possible_phishing', criticalEvidence)).toEqual({ move: true, markJunk: true });
    expect(deterministicActionAuthorization('spam', highEvidence)).toEqual({ move: false, markJunk: false });
    expect(deterministicActionAuthorization('possible_phishing', null)).toEqual({ move: false, markJunk: false });
  });

  it('does not let the score floor alone authorize either action', () => {
    const evidence = deterministicActionAuthorization('suspicious', [{ code: 'weak', severity: 'medium' }]);
    expect(decideAutomaticActions('suspicious', ALL_ON, ESCALATION_SCORE_FLOOR, evidence)).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('never acts when settings are off, even with strong evidence', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_OFF, 100, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('does not move an AI-only possible_phishing verdict with score 0', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 0, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('moves and marks junk for the same classification at the escalation floor', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 20, { move: true, markJunk: true })).toEqual({
      move: true,
      markJunk: true,
    });
  });

  it('allows a score exactly at ESCALATION_SCORE_FLOOR', () => {
    expect(ESCALATION_SCORE_FLOOR).toBe(20);
    expect(decideAutomaticActions('spam', ALL_ON, ESCALATION_SCORE_FLOOR, { move: true, markJunk: true }).move).toBe(true);
  });

  it('requires separate deterministic authorization for each requested side effect', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 100, { move: false, markJunk: true })).toEqual({
      move: false,
      markJunk: true,
    });
  });

  it('requires literal true for each deterministic action authorization', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 100, { move: 'true', markJunk: true })).toEqual({
      move: false,
      markJunk: true,
    });
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 100, { move: 1, markJunk: [] })).toEqual({
      move: false,
      markJunk: false,
    });
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 100, { move: true })).toEqual({
      move: false,
      markJunk: false,
    });
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 100, { move: true, markJunk: true, futureAction: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it.each(['false', 1, 0, {}, [], null, undefined])(
    'does not coerce invalid move opt-in %p',
    (moveEnabled) => {
      expect(decideAutomaticActions('possible_phishing', { ...ALL_ON, moveEnabled } as never, 100, {
        move: true,
        markJunk: true,
      }).move).toBe(false);
    }
  );

  it.each(['false', 1, 0, {}, [], null, undefined])(
    'does not coerce invalid mark-junk opt-in %p',
    (markJunkEnabled) => {
      expect(decideAutomaticActions('possible_phishing', { ...ALL_ON, markJunkEnabled } as never, 100, {
        move: true,
        markJunk: true,
      }).markJunk).toBe(false);
    }
  );

  it.each([
    undefined,
    null,
    'possible_phishing',
    ['unknown'],
    ['possible_phishing', 'possible_phishing'],
  ])('fails closed for invalid allowed-classification lists %p', (classes) => {
    expect(decideAutomaticActions('possible_phishing', {
      ...ALL_ON,
      moveClassifications: classes,
    } as never, 100, { move: true, markJunk: true })).toEqual({ move: false, markJunk: false });
  });

  it('fails closed for incomplete or unknown configuration states', () => {
    const { markJunkEnabled: _markJunkEnabled, ...partial } = ALL_ON;
    expect(decideAutomaticActions('possible_phishing', partial as never, 100, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
    expect(decideAutomaticActions('possible_phishing', { ...ALL_ON, futureFlag: true } as never, 100, {
      move: true,
      markJunk: true,
    })).toEqual({ move: false, markJunk: false });
    expect(decideAutomaticActions('unknown' as never, ALL_ON, 100, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('treats an empty allowed-classification list as a valid disabled list for that action', () => {
    expect(decideAutomaticActions('possible_phishing', {
      ...ALL_ON,
      moveClassifications: [],
    }, 100, { move: true, markJunk: true })).toEqual({ move: false, markJunk: true });
  });

  it('blocks a score just below ESCALATION_SCORE_FLOOR', () => {
    expect(decideAutomaticActions('spam', ALL_ON, ESCALATION_SCORE_FLOOR - 1, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('never acts for a classification outside the configured lists', () => {
    expect(decideAutomaticActions('trusted', ALL_ON, 100, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
    expect(decideAutomaticActions('spam', ALL_ON, 100, { move: true, markJunk: true })).toEqual({
      move: true,
      markJunk: false,
    });
  });

  it('treats NaN as malformed and allows no action', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, Number.NaN, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('treats a negative score as malformed and allows no action', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, -1, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('treats a non-finite score as malformed and allows no action', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, Number.POSITIVE_INFINITY, { move: true, markJunk: true })).toEqual({
      move: false,
      markJunk: false,
    });
  });
});
