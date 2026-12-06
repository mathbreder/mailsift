import { describe, expect, it } from 'vitest';
import {
  EXPLANATION_REASONS,
  EXPLANATION_REASON_CODES,
  availableEvidenceIds,
  groundObservations,
} from '../../../src/domain/grounded-explanations';
import type { DeterministicEvidence } from '../../../src/domain/deterministic-verdict';
import type { DetectedSignal } from '../../../src/domain/security-verdict';
import { buildAnalysisCoverage } from '../../../src/domain/analysis-coverage';

function signal(code: string): DetectedSignal {
  return { code, label: `label ${code}`, severity: 'info', scoreImpact: 5, explanation: `explanation ${code}` };
}

function evidenceOf(
  codes: string[],
  facts: Partial<Parameters<typeof buildAnalysisCoverage>[0]> = {}
): DeterministicEvidence {
  return {
    riskScore: 5,
    signals: codes.map(signal),
    coverage: buildAnalysisCoverage({
      authenticationVerified: false,
      linkTotal: 0,
      linkAnalyzed: 0,
      attachmentTotal: 0,
      attachmentInspected: 0,
      ...facts,
    }),
  };
}

const FIRST_CONTACT = { reasonCode: 'FIRST_CONTACT', evidenceIds: ['history.first_contact'] };

describe('availableEvidenceIds', () => {
  it('lists registry rule ids of detected signals and the coverage ids', () => {
    const ids = availableEvidenceIds(evidenceOf(['first_contact']));
    expect(ids).toContain('history.first_contact');
    expect(ids).toContain('coverage.authentication');
    expect(ids).toContain('coverage.links');
    expect(ids).toContain('coverage.attachments');
  });

  it('does not list signals that were not detected', () => {
    expect(availableEvidenceIds(evidenceOf([]))).not.toContain('history.first_contact');
  });

  it('skips signals whose code is not in the registry', () => {
    const ids = availableEvidenceIds(evidenceOf(['made_up_signal']));
    expect(ids.some((id) => id.includes('made_up'))).toBe(false);
  });
});

describe('groundObservations: supported reasons', () => {
  it('renders FIRST_CONTACT as lack of prior observations, never as domain age', () => {
    const result = groundObservations([FIRST_CONTACT], evidenceOf(['first_contact']));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.observations).toHaveLength(1);
    const text = result.observations[0].text;
    expect(text).toContain('Primeiro contato');
    expect(text).toContain('não indica a idade do domínio');
    expect(text.toLowerCase()).not.toContain('recém');
    expect(text.toLowerCase()).not.toContain('registrado há');
  });

  it('accepts an empty observation list', () => {
    const result = groundObservations([], evidenceOf([]));
    expect(result).toEqual({ success: true, observations: [] });
  });

  it('renders every catalog reason from its own required evidence', () => {
    const evidence = evidenceOf(
      [
        'auth_dmarc_fail',
        'punycode_domain',
        'brand_lookalike',
        'reply_to_mismatch',
        'link_shortener',
        'ip_literal_link',
        'link_text_mismatch',
        'dangerous_attachment',
        'urgent_account_threat',
        'credential_request',
        'unexpected_billing',
        'artificial_urgency',
        'first_contact',
        'known_blocked_sender',
        'known_trusted_sender',
        'unusual_link_domain',
        'unusual_attachment_type',
        'credential_impersonation',
      ],
      { linkTotal: 2, linkAnalyzed: 1, attachmentTotal: 1, attachmentInspected: 1 }
    );
    for (const reasonCode of EXPLANATION_REASON_CODES) {
      const result = groundObservations(
        [{ reasonCode, evidenceIds: [EXPLANATION_REASONS[reasonCode].evidenceId] }],
        evidence
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.observations[0].text.length).toBeGreaterThan(10);
      }
    }
  });

  it('describes unverified authentication without claiming a SPF, DKIM or DMARC result', () => {
    const result = groundObservations(
      [{ reasonCode: 'AUTHENTICATION_UNVERIFIED', evidenceIds: ['coverage.authentication'] }],
      evidenceOf([])
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    const text = result.observations[0].text;
    expect(text).toContain('não pôde ser verificada');
    for (const forbidden of ['SPF', 'DKIM', 'aprovad', 'passou']) {
      expect(text).not.toContain(forbidden);
    }
  });
});

describe('groundObservations: rejected claims', () => {
  it('rejects FIRST_CONTACT when the first_contact signal was not detected', () => {
    const result = groundObservations([FIRST_CONTACT], evidenceOf([]));
    expect(result).toEqual({ success: false, code: 'unknown_evidence' });
  });

  it('rejects an evidence id that does not exist', () => {
    const result = groundObservations(
      [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['domain.recently_registered'] }],
      evidenceOf(['first_contact'])
    );
    expect(result).toEqual({ success: false, code: 'unknown_evidence' });
  });

  it('rejects an existing evidence id that does not support the reason code', () => {
    const result = groundObservations(
      [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['content.credential_request'] }],
      evidenceOf(['first_contact', 'credential_request'])
    );
    expect(result).toEqual({ success: false, code: 'incompatible_evidence' });
  });

  it('rejects extra evidence ids beyond the one the reason code needs', () => {
    const result = groundObservations(
      [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['history.first_contact', 'coverage.links'] }],
      evidenceOf(['first_contact'])
    );
    expect(result.success).toBe(false);
  });

  it('rejects an observation with no evidence ids', () => {
    const result = groundObservations([{ reasonCode: 'FIRST_CONTACT', evidenceIds: [] }], evidenceOf(['first_contact']));
    expect(result.success).toBe(false);
  });

  it('rejects a reason code outside the closed set', () => {
    const result = groundObservations(
      [{ reasonCode: 'DOMAIN_NEWLY_REGISTERED', evidenceIds: ['history.first_contact'] }],
      evidenceOf(['first_contact'])
    );
    expect(result).toEqual({ success: false, code: 'unknown_reason_code' });
  });

  it('rejects AUTHENTICATION_UNVERIFIED when authentication was verified (contradiction)', () => {
    const result = groundObservations(
      [{ reasonCode: 'AUTHENTICATION_UNVERIFIED', evidenceIds: ['coverage.authentication'] }],
      evidenceOf([], { authenticationVerified: true })
    );
    expect(result).toEqual({ success: false, code: 'incompatible_evidence' });
  });

  it('rejects LINKS_PARTIALLY_ANALYZED when every link was analyzed', () => {
    const result = groundObservations(
      [{ reasonCode: 'LINKS_PARTIALLY_ANALYZED', evidenceIds: ['coverage.links'] }],
      evidenceOf([], { linkTotal: 2, linkAnalyzed: 2 })
    );
    expect(result).toEqual({ success: false, code: 'incompatible_evidence' });
  });

  it('accepts LINKS_PARTIALLY_ANALYZED at the boundary of one unanalyzed link', () => {
    const result = groundObservations(
      [{ reasonCode: 'LINKS_PARTIALLY_ANALYZED', evidenceIds: ['coverage.links'] }],
      evidenceOf([], { linkTotal: 2, linkAnalyzed: 1 })
    );
    expect(result.success).toBe(true);
  });

  it('rejects ATTACHMENTS_NAME_ONLY when the message has no attachments', () => {
    const result = groundObservations(
      [{ reasonCode: 'ATTACHMENTS_NAME_ONLY', evidenceIds: ['coverage.attachments'] }],
      evidenceOf([])
    );
    expect(result).toEqual({ success: false, code: 'incompatible_evidence' });
  });

  it('rejects duplicated observations', () => {
    const result = groundObservations([FIRST_CONTACT, FIRST_CONTACT], evidenceOf(['first_contact']));
    expect(result).toEqual({ success: false, code: 'duplicate_observation' });
  });

  it('rejects the whole list when one observation is unsupported', () => {
    const result = groundObservations(
      [FIRST_CONTACT, { reasonCode: 'CREDENTIAL_REQUEST', evidenceIds: ['content.credential_request'] }],
      evidenceOf(['first_contact'])
    );
    expect(result.success).toBe(false);
  });

  it('rejects malformed input that bypassed the contract', () => {
    const result = groundObservations(
      [{ reasonCode: 7, evidenceIds: 'history.first_contact' } as never],
      evidenceOf(['first_contact'])
    );
    expect(result.success).toBe(false);
  });
});

describe('reason code catalog', () => {
  it('never offers a code that asserts domain age, reputation, SPF, DKIM or verification results', () => {
    for (const code of EXPLANATION_REASON_CODES) {
      for (const forbidden of ['AGE', 'REGISTER', 'REPUTATION', 'SPF', 'DKIM', 'VERIFIED_LINK', 'SAFE']) {
        expect(code).not.toContain(forbidden);
      }
    }
  });
});
