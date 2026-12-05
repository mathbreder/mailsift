import { describe, expect, it } from 'vitest';
import { reconcileSuggestedAction } from '../../src/domain/suggested-action';
import { ALLOWED_ACTIONS } from '../../src/domain/allowed-categories';
import type { SecurityClassification } from '../../src/domain/security-verdict';

describe('reconcileSuggestedAction', () => {
  it('turns ignore into review for possible_phishing', () => {
    expect(reconcileSuggestedAction('ignore', 'possible_phishing')).toBe('review');
  });

  it('turns ignore into review for suspicious', () => {
    expect(reconcileSuggestedAction('ignore', 'suspicious')).toBe('review');
  });

  it('keeps ignore for classifications without phishing or suspicion', () => {
    const safe: SecurityClassification[] = ['trusted', 'probably_safe', 'spam', 'needs_manual_review'];
    for (const classification of safe) {
      expect(reconcileSuggestedAction('ignore', classification)).toBe('ignore');
    }
  });

  it('keeps any non-ignore action for possible_phishing and suspicious', () => {
    const actions = ALLOWED_ACTIONS.filter((action) => action !== 'ignore');
    for (const action of actions) {
      expect(reconcileSuggestedAction(action, 'possible_phishing')).toBe(action);
      expect(reconcileSuggestedAction(action, 'suspicious')).toBe(action);
    }
  });

  it('keeps review as review', () => {
    expect(reconcileSuggestedAction('review', 'possible_phishing')).toBe('review');
  });

  it('returns the original action when the security classification is unknown', () => {
    expect(
      reconcileSuggestedAction('ignore', 'definitely_safe' as SecurityClassification)
    ).toBe('ignore');
  });

  it('returns the original action for none when there is no phishing signal', () => {
    expect(reconcileSuggestedAction('none', 'probably_safe')).toBe('none');
  });

  it('returns review only for the ignore action, never for an arbitrary action', () => {
    expect(reconcileSuggestedAction('archive', 'possible_phishing')).toBe('archive');
  });

  it('only ever returns a value from ALLOWED_ACTIONS for allowed inputs', () => {
    for (const action of ALLOWED_ACTIONS) {
      for (const classification of ['possible_phishing', 'suspicious', 'probably_safe'] as const) {
        expect(ALLOWED_ACTIONS).toContain(reconcileSuggestedAction(action, classification));
      }
    }
  });
});
