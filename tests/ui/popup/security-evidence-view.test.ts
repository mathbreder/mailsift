import { describe, expect, it } from 'vitest';
import {
  buildEvidenceView,
  EVIDENCE_NOT_RECORDED_TEXT,
} from '../../../src/ui/popup/security-evidence-view';

const COMPLETE_COVERAGE = {
  level: 'complete',
  authentication: 'verified',
  links: { total: 3, analyzed: 3 },
  attachments: { total: 2, inspected: 2 },
};

describe('buildEvidenceView: complete data', () => {
  const view = buildEvidenceView({ coverage: COMPLETE_COVERAGE, analysisConfidence: 'high' });

  it('reads authentication as verified', () => {
    expect(view.authentication).toBe('Verificada');
  });

  it('shows the link total and the analyzed count', () => {
    expect(view.links).toBe('3 links no total · 3 analisados');
  });

  it('shows the attachment total and the inspected count, marked as name-only', () => {
    expect(view.attachments).toBe('2 anexos · 2 inspecionados só pelo nome');
  });

  it('translates the coverage level and the analysis confidence', () => {
    expect(view.coverageLevel).toBe('Completa');
    expect(view.analysisConfidence).toBe('Alta');
  });
});

describe('buildEvidenceView: partial and unverified data', () => {
  it('reads unverified authentication and partial coverage', () => {
    const view = buildEvidenceView({
      coverage: { level: 'unknown', authentication: 'unverified', links: { total: 0, analyzed: 0 }, attachments: { total: 0, inspected: 0 } },
      analysisConfidence: 'low',
    });

    expect(view.authentication).toBe('Não verificada');
    expect(view.coverageLevel).toBe('Desconhecida');
    expect(view.analysisConfidence).toBe('Baixa');
  });

  it('uses singular nouns and counts for one item', () => {
    const view = buildEvidenceView({
      coverage: { level: 'partial', authentication: 'verified', links: { total: 1, analyzed: 0 }, attachments: { total: 1, inspected: 1 } },
      analysisConfidence: 'medium',
    });

    expect(view.links).toBe('1 link no total · 0 analisados');
    expect(view.attachments).toBe('1 anexo · 1 inspecionado só pelo nome');
    expect(view.coverageLevel).toBe('Parcial');
    expect(view.analysisConfidence).toBe('Média');
  });

  it('shows zero counts as zero, not as missing', () => {
    const view = buildEvidenceView({ coverage: COMPLETE_COVERAGE, analysisConfidence: 'high' });
    const none = buildEvidenceView({
      coverage: { ...COMPLETE_COVERAGE, links: { total: 0, analyzed: 0 } },
      analysisConfidence: 'high',
    });

    expect(view.links).not.toBe(none.links);
    expect(none.links).toBe('0 links no total · 0 analisados');
  });
});

describe('buildEvidenceView: missing data (entries saved before MS-16 or MS-19)', () => {
  it('marks every evidence field as not recorded for an entry without the new fields', () => {
    const view = buildEvidenceView({});

    expect(view).toEqual({
      authentication: EVIDENCE_NOT_RECORDED_TEXT,
      links: EVIDENCE_NOT_RECORDED_TEXT,
      attachments: EVIDENCE_NOT_RECORDED_TEXT,
      coverageLevel: EVIDENCE_NOT_RECORDED_TEXT,
      analysisConfidence: EVIDENCE_NOT_RECORDED_TEXT,
    });
  });

  it('shows the not-recorded text for links and attachments when only the level is stored', () => {
    const view = buildEvidenceView({ coverage: { level: 'complete' } });

    expect(view.links).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(view.attachments).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(view.coverageLevel).toBe('Completa');
    expect(view.authentication).toBe(EVIDENCE_NOT_RECORDED_TEXT);
  });
});

describe('buildEvidenceView: partial records', () => {
  it('keeps the valid fields when the link counts are malformed', () => {
    const view = buildEvidenceView({
      coverage: { ...COMPLETE_COVERAGE, links: { total: 'three', analyzed: 3 } },
      analysisConfidence: 'high',
    });

    expect(view.links).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(view.attachments).toBe('2 anexos · 2 inspecionados só pelo nome');
    expect(view.authentication).toBe('Verificada');
  });

  it('rejects counts where the done value exceeds the total', () => {
    const view = buildEvidenceView({
      coverage: { ...COMPLETE_COVERAGE, links: { total: 2, analyzed: 5 } },
    });

    expect(view.links).toBe(EVIDENCE_NOT_RECORDED_TEXT);
  });

  it('rejects negative, fractional and non-numeric counts', () => {
    for (const bad of [-1, 1.5, Number.NaN, null, '2']) {
      const view = buildEvidenceView({
        coverage: { ...COMPLETE_COVERAGE, attachments: { total: bad, inspected: 0 } },
      });
      expect(view.attachments).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    }
  });
});

describe('buildEvidenceView: malformed values', () => {
  it.each([
    ['unverified authentication labeled complete', { ...COMPLETE_COVERAGE, authentication: 'unverified' }],
    ['incomplete link counts labeled complete', { ...COMPLETE_COVERAGE, links: { total: 2, analyzed: 1 } }],
    ['incomplete attachment counts labeled complete', { ...COMPLETE_COVERAGE, attachments: { total: 2, inspected: 1 } }],
  ])('does not display contradictory coverage as valid: %s', (_label, coverage) => {
    const view = buildEvidenceView({ coverage, analysisConfidence: 'high' });
    expect(view.coverageLevel).toBe(EVIDENCE_NOT_RECORDED_TEXT);
  });

  it('treats an unknown enum value as not recorded, never echoes it', () => {
    const view = buildEvidenceView({
      coverage: { level: 'superb', authentication: 'maybe' },
      analysisConfidence: 'extreme',
    });

    expect(view.coverageLevel).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(view.authentication).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(view.analysisConfidence).toBe(EVIDENCE_NOT_RECORDED_TEXT);
  });

  it('ignores a coverage value that is not an object', () => {
    for (const bad of ['complete', 42, null, [COMPLETE_COVERAGE]]) {
      const view = buildEvidenceView({ coverage: bad });
      expect(view.links).toBe(EVIDENCE_NOT_RECORDED_TEXT);
      expect(view.coverageLevel).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    }
  });

  it('does not prototype-lookup inherited keys such as constructor or __proto__', () => {
    const view = buildEvidenceView({
      coverage: { level: 'constructor', authentication: '__proto__' },
      analysisConfidence: 'toString',
    });

    expect(view.coverageLevel).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(view.authentication).toBe(EVIDENCE_NOT_RECORDED_TEXT);
    expect(view.analysisConfidence).toBe(EVIDENCE_NOT_RECORDED_TEXT);
  });

  it('never returns the raw text of a malformed value', () => {
    const payload = '<img src=x onerror="alert(1)">';
    const view = buildEvidenceView({
      coverage: { level: payload, authentication: payload, links: { total: payload, analyzed: 0 }, attachments: { total: 0, inspected: payload } },
      analysisConfidence: payload,
    });

    for (const value of Object.values(view)) {
      expect(value).not.toContain('<');
      expect(value).not.toContain('onerror');
    }
  });
});
