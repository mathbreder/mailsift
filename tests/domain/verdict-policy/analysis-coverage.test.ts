import { describe, expect, it } from 'vitest';
import {
  analysisConfidenceOf,
  buildAnalysisCoverage,
  parseAnalysisConfidence,
  parseAnalysisCoverage,
  readCoverageLevel,
  type AnalysisCoverage,
} from '../../../src/domain/analysis-coverage';
import {
  constrainClassification,
  detectSecuritySignals,
  type SecuritySignalInput,
} from '../../../src/domain/security-signal-detector';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';
import { denyNetwork } from '../../support/deny-network';

denyNetwork();

const AUTH_OK = ['mx.example.net; spf=pass smtp.mailfrom=example.com; dmarc=pass header.from=example.com'];
const TRUSTED_AUTH = ['mx.example.net'];

const ZERO_FACTS = {
  linkTotal: 0,
  linkAnalyzed: 0,
  attachmentTotal: 0,
  attachmentInspected: 0,
};

const UNKNOWN_COVERAGE: AnalysisCoverage = buildAnalysisCoverage({
  ...ZERO_FACTS,
  authenticationVerified: false,
});

const COMPLETE_COVERAGE: AnalysisCoverage = buildAnalysisCoverage({
  ...ZERO_FACTS,
  authenticationVerified: true,
});

const BASE_INPUT: SecuritySignalInput = {
  senderDomain: 'example.com',
  subject: 'Relatório sintético',
  body: 'Segue o relatório sintético.',
  links: [],
  attachmentNames: [],
};

describe('buildAnalysisCoverage', () => {
  it('reports unknown coverage and low confidence when authentication is not verified', () => {
    expect(UNKNOWN_COVERAGE).toEqual({
      level: 'unknown',
      authentication: 'unverified',
      links: { total: 0, analyzed: 0 },
      attachments: { total: 0, inspected: 0 },
    });
    expect(analysisConfidenceOf(UNKNOWN_COVERAGE)).toBe('low');
  });

  it('reports complete coverage and high confidence when everything was analyzed', () => {
    expect(COMPLETE_COVERAGE.level).toBe('complete');
    expect(COMPLETE_COVERAGE.authentication).toBe('verified');
    expect(analysisConfidenceOf(COMPLETE_COVERAGE)).toBe('high');
  });

  it('reports partial coverage when a link was not analyzed', () => {
    const coverage = buildAnalysisCoverage({
      authenticationVerified: true,
      linkTotal: 2,
      linkAnalyzed: 1,
      attachmentTotal: 0,
      attachmentInspected: 0,
    });
    expect(coverage.level).toBe('partial');
    expect(analysisConfidenceOf(coverage)).toBe('medium');
  });

  it('reports partial coverage when an attachment was not inspected', () => {
    const coverage = buildAnalysisCoverage({
      authenticationVerified: true,
      linkTotal: 0,
      linkAnalyzed: 0,
      attachmentTotal: 1,
      attachmentInspected: 0,
    });
    expect(coverage.level).toBe('partial');
  });

  it('keeps unknown coverage unknown even when links and attachments were all analyzed', () => {
    const coverage = buildAnalysisCoverage({
      authenticationVerified: false,
      linkTotal: 1,
      linkAnalyzed: 1,
      attachmentTotal: 1,
      attachmentInspected: 1,
    });
    expect(coverage.level).toBe('unknown');
  });

  it.each([
    ['truncated text', { text: 'truncated', html: 'absent', mime: 'analyzed' }],
    ['absent text', { text: 'absent', html: 'absent', mime: 'analyzed' }],
    ['malformed MIME', { text: 'malformed', html: 'unknown', mime: 'malformed' }],
    ['truncated HTML', { text: 'analyzed', html: 'truncated', mime: 'analyzed' }],
    ['unknown MIME', { text: 'analyzed', html: 'absent', mime: 'unknown' }],
  ] as const)('records %s as partial content coverage', (_label, content) => {
    const coverage = buildAnalysisCoverage({ ...ZERO_FACTS, authenticationVerified: true, content });
    expect(coverage.level).toBe('partial');
    expect(coverage.content).toEqual(content);
  });

  it('keeps content coverage independent from authentication and risk decisions', () => {
    const withContent: SecuritySignalInput = {
      ...BASE_INPUT,
      contentCoverage: { text: 'absent', html: 'absent', mime: 'analyzed' },
    };
    const withoutContent: SecuritySignalInput = { ...BASE_INPUT };
    const observed = detectSecuritySignals(withContent, undefined, lookupPublicSuffix);
    const baseline = detectSecuritySignals(withoutContent, undefined, lookupPublicSuffix);
    expect(observed.riskScore).toBe(baseline.riskScore);
    expect(observed.signals).toEqual(baseline.signals);
    expect(observed.coverage).toMatchObject({ level: 'unknown', content: withContent.contentCoverage });
  });

  it('retains absent-content metadata beside a zero score without changing policy', () => {
    const result = detectSecuritySignals({
      ...BASE_INPUT,
      authenticationResults: AUTH_OK,
      trustedAuthServIds: TRUSTED_AUTH,
      contentCoverage: { text: 'absent', html: 'absent', mime: 'analyzed' },
    }, undefined, lookupPublicSuffix);
    expect(result.riskScore).toBe(0);
    expect(result.coverage.content?.text).toBe('absent');
    expect(result.coverage.level).toBe('partial');
    // Existing policy still permits this classification. Preventing it requires a product/policy decision.
    expect(constrainClassification('probably_safe', result.riskScore, result.signals, result.coverage).classification).toBe('probably_safe');
  });
});

describe('parseAnalysisCoverage (malformed and legacy input)', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'complete'],
    ['an array', []],
    ['an empty object', {}],
    ['an unknown level', { ...COMPLETE_COVERAGE, level: 'certain' }],
    ['an unknown authentication state', { ...COMPLETE_COVERAGE, authentication: 'maybe' }],
    ['a negative link count', { ...COMPLETE_COVERAGE, links: { total: -1, analyzed: 0 } }],
    ['a fractional attachment count', { ...COMPLETE_COVERAGE, attachments: { total: 1.5, inspected: 1 } }],
    ['analyzed greater than total', { ...COMPLETE_COVERAGE, links: { total: 1, analyzed: 2 } }],
    ['missing attachments', { level: 'complete', authentication: 'verified', links: { total: 0, analyzed: 0 } }],
  ])('returns undefined for %s', (_label, raw) => {
    expect(parseAnalysisCoverage(raw)).toBeUndefined();
  });

  it('returns the record unchanged when it is well formed', () => {
    expect(parseAnalysisCoverage(COMPLETE_COVERAGE)).toEqual(COMPLETE_COVERAGE);
  });

  it('reads legacy records without content dimensions unchanged', () => {
    const legacy = { ...COMPLETE_COVERAGE };
    expect(parseAnalysisCoverage(legacy)).toEqual(legacy);
  });

  it('treats a missing or malformed coverage as unknown for policy decisions', () => {
    expect(readCoverageLevel(undefined)).toBe('unknown');
    expect(readCoverageLevel(null)).toBe('unknown');
    expect(readCoverageLevel({ level: 'certain' })).toBe('unknown');
    expect(readCoverageLevel(COMPLETE_COVERAGE)).toBe('complete');
  });
});

describe('parseAnalysisConfidence', () => {
  it.each(['high', 'medium', 'low'])('accepts %s', (level) => {
    expect(parseAnalysisConfidence(level)).toBe(level);
  });

  it.each([undefined, null, 'certain', 'HIGH', 1])('rejects %s', (raw) => {
    expect(parseAnalysisConfidence(raw)).toBeUndefined();
  });
});

describe('unknown coverage never produces trusted or probably_safe on its own', () => {
  it('turns a trusted verdict without the user mark into needs_manual_review', () => {
    expect(constrainClassification('trusted', 0, [], UNKNOWN_COVERAGE)).toEqual({
      classification: 'needs_manual_review',
      adjusted: true,
      reason: 'coverage_unknown',
    });
  });

  it('turns probably_safe into needs_manual_review', () => {
    expect(constrainClassification('probably_safe', 5, [], UNKNOWN_COVERAGE)).toMatchObject({
      classification: 'needs_manual_review',
      reason: 'coverage_unknown',
    });
  });

  it('turns a below-floor escalation into needs_manual_review, not probably_safe', () => {
    expect(constrainClassification('suspicious', 5, [], UNKNOWN_COVERAGE)).toMatchObject({
      classification: 'needs_manual_review',
      reason: 'coverage_unknown',
    });
  });

  it('treats a malformed coverage record as unknown', () => {
    expect(
      constrainClassification('probably_safe', 0, [], { level: 'certain' } as unknown as AnalysisCoverage)
    ).toMatchObject({ classification: 'needs_manual_review', reason: 'coverage_unknown' });
  });

  it('treats a null coverage as unknown', () => {
    expect(constrainClassification('probably_safe', 0, [], null)).toMatchObject({
      classification: 'needs_manual_review',
      reason: 'coverage_unknown',
    });
  });

  it('does not turn a supported escalation into a review', () => {
    expect(constrainClassification('suspicious', 30, [], UNKNOWN_COVERAGE)).toEqual({
      classification: 'suspicious',
      adjusted: false,
    });
  });

  it('keeps probably_safe when coverage is complete', () => {
    expect(constrainClassification('probably_safe', 5, [], COMPLETE_COVERAGE)).toEqual({
      classification: 'probably_safe',
      adjusted: false,
    });
  });

  it('keeps trusted with an explicit user mark, which is positive evidence independent of coverage', () => {
    const mark = {
      code: 'known_trusted_sender',
      label: 'Remetente confiável marcado pelo usuário',
      severity: 'info' as const,
      scoreImpact: -40,
      explanation: 'marca do usuário sintética',
    };
    expect(constrainClassification('trusted', 0, [mark], UNKNOWN_COVERAGE)).toEqual({
      classification: 'trusted',
      adjusted: false,
    });
  });

  it('does not evaluate coverage when the caller does not pass it (legacy callers)', () => {
    expect(constrainClassification('probably_safe', 0, [])).toEqual({
      classification: 'probably_safe',
      adjusted: false,
    });
  });

  it('never yields trusted from a real run without authentication and without a mark', () => {
    const { signals, riskScore, coverage } = detectSecuritySignals(
      BASE_INPUT,
      undefined,
      lookupPublicSuffix
    );
    expect(coverage.level).toBe('unknown');
    expect(constrainClassification('trusted', riskScore, signals, coverage).classification).toBe(
      'needs_manual_review'
    );
    expect(constrainClassification('probably_safe', riskScore, signals, coverage).classification).toBe(
      'needs_manual_review'
    );
  });

  it('keeps probably_safe from a real run with a verified trusted Authentication-Results header', () => {
    const { signals, riskScore, coverage } = detectSecuritySignals(
      { ...BASE_INPUT, authenticationResults: AUTH_OK, trustedAuthServIds: TRUSTED_AUTH },
      undefined,
      lookupPublicSuffix
    );
    expect(coverage.level).toBe('complete');
    expect(constrainClassification('probably_safe', riskScore, signals, coverage).classification).toBe(
      'probably_safe'
    );
  });

  it('ignores an Authentication-Results header from an untrusted server (coverage stays unknown)', () => {
    const { coverage } = detectSecuritySignals(
      { ...BASE_INPUT, authenticationResults: AUTH_OK, trustedAuthServIds: ['other.example.org'] },
      undefined,
      lookupPublicSuffix
    );
    expect(coverage.authentication).toBe('unverified');
    expect(coverage.level).toBe('unknown');
  });
});

describe('detectSecuritySignals coverage facts', () => {
  it('counts a link without a parseable absolute URL as not analyzed (partial)', () => {
    const { coverage } = detectSecuritySignals(
      {
        ...BASE_INPUT,
        links: [{ text: 'Veja aqui', href: '/relativo/sintetico' }],
        authenticationResults: AUTH_OK,
        trustedAuthServIds: TRUSTED_AUTH,
      },
      undefined,
      lookupPublicSuffix
    );
    expect(coverage.links).toEqual({ total: 1, analyzed: 0 });
    expect(coverage.level).toBe('partial');
    expect(analysisConfidenceOf(coverage)).toBe('medium');
  });

  it('counts attachment names as inspected, never their content', () => {
    const { coverage } = detectSecuritySignals(
      {
        ...BASE_INPUT,
        attachmentNames: ['relatorio.pdf', 'planilha.xlsx'],
        authenticationResults: AUTH_OK,
        trustedAuthServIds: TRUSTED_AUTH,
      },
      undefined,
      lookupPublicSuffix
    );
    expect(coverage.attachments).toEqual({ total: 2, inspected: 2 });
    expect(coverage.level).toBe('complete');
  });

  it('exposes only counts and enums in the coverage record, never input text', () => {
    const { coverage } = detectSecuritySignals(
      {
        ...BASE_INPUT,
        links: [{ text: 'Veja aqui', href: 'https://example.org/sintetico-marcador' }],
        attachmentNames: ['marcador-anexo.pdf'],
      },
      undefined,
      lookupPublicSuffix
    );
    const serialized = JSON.stringify(coverage);
    expect(serialized).not.toContain('sintetico-marcador');
    expect(serialized).not.toContain('marcador-anexo');
    expect(serialized).not.toContain('example.org');
  });
});
