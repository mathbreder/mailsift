import { describe, expect, it } from 'vitest';
import {
  decideAutomaticActions,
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
  it('never acts when settings are off, even with strong evidence', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_OFF, 100)).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('does not move an AI-only possible_phishing verdict with score 0', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 0)).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('moves and marks junk for the same classification at the escalation floor', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, 20)).toEqual({
      move: true,
      markJunk: true,
    });
  });

  it('allows a score exactly at ESCALATION_SCORE_FLOOR', () => {
    expect(ESCALATION_SCORE_FLOOR).toBe(20);
    expect(decideAutomaticActions('spam', ALL_ON, ESCALATION_SCORE_FLOOR).move).toBe(true);
  });

  it('blocks a score just below ESCALATION_SCORE_FLOOR', () => {
    expect(decideAutomaticActions('spam', ALL_ON, ESCALATION_SCORE_FLOOR - 1)).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('never acts for a classification outside the configured lists', () => {
    expect(decideAutomaticActions('trusted', ALL_ON, 100)).toEqual({
      move: false,
      markJunk: false,
    });
    expect(decideAutomaticActions('spam', ALL_ON, 100)).toEqual({
      move: true,
      markJunk: false,
    });
  });

  it('treats NaN as malformed and allows no action', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, Number.NaN)).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('treats a negative score as malformed and allows no action', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, -1)).toEqual({
      move: false,
      markJunk: false,
    });
  });

  it('treats a non-finite score as malformed and allows no action', () => {
    expect(decideAutomaticActions('possible_phishing', ALL_ON, Number.POSITIVE_INFINITY)).toEqual({
      move: false,
      markJunk: false,
    });
  });
});
