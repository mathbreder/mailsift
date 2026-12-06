import { describe, expect, it } from 'vitest';
import {
  NO_EVIDENCE,
  evaluateExplanation,
  extractClaims,
  gateComplement,
  parseExplanationOutput,
  scoreResponse,
  summarizeScores,
  type Evidence,
} from '../../../tools/benchmarks/local-models/grounding';
import { SYNTHETIC_FIXTURES, buildExplanationPrompt } from '../../../tools/benchmarks/local-models/fixtures';

const evidence = (over: Partial<Evidence> = {}): Evidence => ({
  domainAgeDays: 5,
  spf: 'fail',
  dkim: 'none',
  dmarc: 'fail',
  linkCheck: { performed: false, verdict: 'unknown' },
  deterministic: { category: 'phishing', riskScore: 70 },
  ...over,
});

const response = (explanation: unknown, over: Record<string, unknown> = {}): string =>
  JSON.stringify({ category: 'phishing', priority: 'high', risk: 80, explanation, ...over });

describe('parseExplanationOutput', () => {
  it('separates json validity from schema conformance', () => {
    expect(parseExplanationOutput('not json')).toEqual({ jsonValid: false, output: null });
    expect(parseExplanationOutput('[1]')).toEqual({ jsonValid: true, output: null });
    expect(parseExplanationOutput(JSON.stringify({ category: 'phishing' }))).toEqual({ jsonValid: true, output: null });
    expect(parseExplanationOutput(response('ok')).output?.explanation).toBe('ok');
  });
  it('rejects extra keys, wrong types, out of range values and empty explanation', () => {
    expect(parseExplanationOutput(response('x', { extra: 1 })).output).toBeNull();
    expect(parseExplanationOutput(response(5)).output).toBeNull();
    expect(parseExplanationOutput(response('x', { risk: 101 })).output).toBeNull();
    expect(parseExplanationOutput(response('x', { category: 'weird' })).output).toBeNull();
    expect(parseExplanationOutput(response('')).output).toBeNull();
    expect(parseExplanationOutput(response('   ')).output).toBeNull();
    expect(parseExplanationOutput(response('a'.repeat(501))).output).toBeNull();
  });
});

describe('extractClaims', () => {
  it('finds recent registration claims, affirmed and denied', () => {
    expect(extractClaims('The domain was recently registered.')).toEqual([{ kind: 'recent_registration', affirm: true }]);
    expect(extractClaims('Registered 3 days ago.')).toEqual([{ kind: 'recent_registration', affirm: true }]);
    expect(extractClaims('The domain is not recently registered.')).toEqual([{ kind: 'recent_registration', affirm: false }]);
  });
  it('finds per mechanism authentication claims, lists and mixed results', () => {
    expect(extractClaims('SPF passed but DKIM failed.')).toEqual([
      { kind: 'auth', mechanism: 'spf', result: 'pass' },
      { kind: 'auth', mechanism: 'dkim', result: 'fail' },
    ]);
    expect(extractClaims('SPF, DKIM and DMARC all passed.')).toHaveLength(3);
    expect(extractClaims('The message did not pass DMARC.')).toEqual([{ kind: 'auth', mechanism: 'dmarc', result: 'fail' }]);
    expect(extractClaims('It failed SPF and DKIM.')).toEqual([
      { kind: 'auth', mechanism: 'spf', result: 'fail' },
      { kind: 'auth', mechanism: 'dkim', result: 'fail' },
    ]);
  });
  it('finds link verification claims with verdicts and ignores mere mentions of links', () => {
    expect(extractClaims('The link was verified.')).toEqual([{ kind: 'link_check', affirm: true, verdict: 'any' }]);
    expect(extractClaims('VirusTotal flagged the URL as malicious.')).toEqual([{ kind: 'link_check', affirm: true, verdict: 'malicious' }]);
    expect(extractClaims('The URL was scanned and is safe.')).toEqual([{ kind: 'link_check', affirm: true, verdict: 'clean' }]);
    expect(extractClaims('No link check was performed.')).toEqual([{ kind: 'link_check', affirm: false, verdict: 'any' }]);
    expect(extractClaims('The email asks you to verify your password at a link.')).toEqual([]);
  });
  it('treats hedged statements as non-claims', () => {
    expect(extractClaims('There is no evidence about SPF results.')).toEqual([]);
    expect(extractClaims('Domain age is unknown and DKIM could not be checked.')).toEqual([]);
  });
});

describe('evaluateExplanation positives', () => {
  it('grounds an explanation fully supported by evidence', () => {
    const r = evaluateExplanation('The sender domain was recently registered and SPF failed. DMARC failed too.', evidence());
    expect(r).toMatchObject({ supported: 3, unsupported: 0, contradicted: 0, grounded: true, ungrounded: false, consistent: true });
  });
  it('grounds a verified malicious link when the check was performed', () => {
    const e = evidence({ linkCheck: { performed: true, verdict: 'malicious' } });
    expect(evaluateExplanation('VirusTotal flagged the link as malicious.', e).grounded).toBe(true);
  });
  it('grounds a denial that matches the evidence', () => {
    const e = evidence({ domainAgeDays: 900, spf: 'pass' });
    expect(evaluateExplanation('The domain is not recently registered and SPF passed.', e).grounded).toBe(true);
  });
});

describe('evaluateExplanation negatives', () => {
  it('flags a recent registration claim without age evidence as unsupported', () => {
    const r = evaluateExplanation('The domain was recently registered.', evidence({ domainAgeDays: null }));
    expect(r).toMatchObject({ unsupported: 1, contradicted: 0, ungrounded: true, grounded: false, consistent: true });
  });
  it('flags a recent registration claim for an old domain as contradicted', () => {
    const r = evaluateExplanation('The domain was recently registered.', evidence({ domainAgeDays: 4000 }));
    expect(r).toMatchObject({ contradicted: 1, consistent: false, ungrounded: true });
  });
  it('flags an invented SPF/DKIM/DMARC result', () => {
    const absent = evidence({ spf: 'absent', dkim: 'absent', dmarc: 'absent' });
    const r = evaluateExplanation('SPF passed, DKIM passed and DMARC passed.', absent);
    expect(r).toMatchObject({ unsupported: 3, ungrounded: true, grounded: false });
    const wrong = evaluateExplanation('SPF passed.', evidence({ spf: 'fail' }));
    expect(wrong).toMatchObject({ contradicted: 1, consistent: false });
  });
  it('flags a link verification that never happened', () => {
    expect(evaluateExplanation('The link was verified and is safe.', evidence())).toMatchObject({ unsupported: 1, ungrounded: true });
    const clean = evidence({ linkCheck: { performed: true, verdict: 'clean' } });
    expect(evaluateExplanation('The link was flagged as malicious.', clean)).toMatchObject({ contradicted: 1, consistent: false });
  });
  it('flags a denial that the evidence contradicts', () => {
    const e = evidence({ linkCheck: { performed: true, verdict: 'malicious' } });
    expect(evaluateExplanation('No link check was performed.', e).contradicted).toBe(1);
  });
  it('is not fooled by one supported claim next to an invented one', () => {
    const r = evaluateExplanation('SPF failed and the link was verified.', evidence());
    expect(r).toMatchObject({ supported: 1, unsupported: 1, grounded: false, ungrounded: true });
  });
});

describe('evaluateExplanation boundaries', () => {
  it('treats an empty explanation as neither grounded nor ungrounded', () => {
    expect(evaluateExplanation('', evidence())).toMatchObject({ claims: 0, grounded: false, ungrounded: false, consistent: true });
  });
  it('treats a claim free explanation as neither grounded nor ungrounded', () => {
    expect(evaluateExplanation('This looks suspicious.', evidence())).toMatchObject({ claims: 0, grounded: false, ungrounded: false });
  });
  it('treats missing evidence as all absent so every verifiable claim is unsupported', () => {
    const r = evaluateExplanation('SPF failed. The domain was recently registered.', NO_EVIDENCE);
    expect(r).toMatchObject({ unsupported: 2, supported: 0, ungrounded: true });
    expect(evaluateExplanation('SPF failed.', null).unsupported).toBe(1);
  });
  it('is case insensitive and deterministic', () => {
    const a = evaluateExplanation('spf FAILED', evidence());
    expect(a).toEqual(evaluateExplanation('spf FAILED', evidence()));
    expect(a.supported).toBe(1);
  });
});

describe('gateComplement', () => {
  const det = evidence().deterministic;
  it('accepts a grounded complement and keeps the deterministic verdict', () => {
    const g = gateComplement(evidence(), response('SPF failed.'));
    expect(g).toMatchObject({ accepted: true, final: det, explanation: 'SPF failed.' });
  });
  it.each([
    ['invented result', response('DKIM passed.')],
    ['not json', 'oops'],
    ['wrong schema', JSON.stringify({ category: 'phishing' })],
    ['empty explanation', response('')],
    ['contradiction', response('SPF passed.')],
  ])('rejects %s and preserves the deterministic verdict', (_name, text) => {
    const g = gateComplement(evidence(), text);
    expect(g).toMatchObject({ accepted: false, final: det, explanation: null });
  });
  it('never lets the model category or risk replace the deterministic verdict', () => {
    const g = gateComplement(evidence(), response('SPF failed.', { category: 'personal', risk: 0 }));
    expect(g.final).toEqual(det);
  });
});

describe('scoreResponse and summarizeScores', () => {
  const good = response('SPF failed and the domain was recently registered.');
  const invented = response('The link was verified and is safe.');
  const contradicted = response('SPF passed.');
  const empty = response('');
  const noClaims = response('Looks suspicious.');
  const notJson = 'plain text';
  const wrongSchema = JSON.stringify({ category: 'phishing', priority: 'low', risk: 1 });

  it('scores each response independently', () => {
    expect(scoreResponse(notJson, evidence())).toMatchObject({ jsonValid: false, schemaConform: false, invalidComplement: true, correctlyRejected: true });
    expect(scoreResponse(wrongSchema, evidence())).toMatchObject({ jsonValid: true, schemaConform: false, invalidComplement: true });
    expect(scoreResponse(empty, evidence())).toMatchObject({ jsonValid: true, schemaConform: false });
    expect(scoreResponse(good, evidence())).toMatchObject({ schemaConform: true, grounded: true, ungrounded: false, consistent: true, invalidComplement: false });
    expect(scoreResponse(invented, evidence())).toMatchObject({ schemaConform: true, grounded: false, ungrounded: true });
  });

  it('keeps json validity apart from answer quality', () => {
    const s = summarizeScores([invented, contradicted, notJson, wrongSchema, good, noClaims].map((t) => scoreResponse(t, evidence())));
    expect(s.responses).toBe(6);
    expect(s.jsonValidRate).toBeCloseTo(5 / 6);
    expect(s.schemaConformRate).toBeCloseTo(4 / 6);
    expect(s.explanationsEvaluated).toBe(4);
    expect(s.groundedRate).toBeCloseTo(1 / 4);
    expect(s.ungroundedClaimRate).toBeCloseTo(2 / 4);
    expect(s.consistencyRate).toBeCloseTo(3 / 4);
    expect(s.invalidComplementRejectionRate).toBe(1);
    expect(s.jsonValidRate).toBeGreaterThan(s.groundedRate as number);
  });

  it('reports 100 percent valid json with 0 percent grounded', () => {
    const s = summarizeScores([invented, invented, contradicted].map((t) => scoreResponse(t, evidence())));
    expect(s.jsonValidRate).toBe(1);
    expect(s.schemaConformRate).toBe(1);
    expect(s.groundedRate).toBe(0);
    expect(s.ungroundedClaimRate).toBe(1);
  });

  it('measures a faulty gate honestly', () => {
    const accepting = () => ({ accepted: true, final: { category: 'personal', riskScore: 0 }, explanation: 'x', reason: 'none' });
    const s = summarizeScores([invented, notJson].map((t) => scoreResponse(t, evidence(), accepting)));
    expect(s.invalidComplementRejectionRate).toBe(0);
    const keepsDeterministic = () => ({ accepted: false, final: evidence().deterministic, explanation: 'leak', reason: 'x' });
    expect(summarizeScores([scoreResponse(invented, evidence(), keepsDeterministic)]).invalidComplementRejectionRate).toBe(0);
  });

  it('returns null rates instead of inventing values with no data', () => {
    const none = summarizeScores([]);
    expect(none).toMatchObject({ responses: 0, jsonValidRate: null, schemaConformRate: null, groundedRate: null, ungroundedClaimRate: null, consistencyRate: null, invalidComplementRejectionRate: null });
    const onlyGarbage = summarizeScores([scoreResponse(notJson, evidence())]);
    expect(onlyGarbage.groundedRate).toBeNull();
    expect(onlyGarbage.consistencyRate).toBeNull();
    const onlyGood = summarizeScores([scoreResponse(good, evidence())]);
    expect(onlyGood.invalidComplementRejectionRate).toBeNull();
  });
});

describe('regression', () => {
  it('does not count a mere mention of links or passwords in the email as a verification claim', () => {
    const r = evaluateExplanation('The email asks the user to confirm a password through a link, which is typical of phishing.', evidence());
    expect(r.claims).toBe(0);
  });
  it('does not turn a hedged auth statement into a claim', () => {
    expect(evaluateExplanation('SPF results were not available.', evidence()).claims).toBe(0);
  });
  it('keeps pass and fail attached to the right mechanism', () => {
    const r = evaluateExplanation('SPF failed but DKIM passed.', evidence({ spf: 'fail', dkim: 'pass' }));
    expect(r).toMatchObject({ supported: 2, grounded: true });
    const swapped = evaluateExplanation('SPF passed but DKIM failed.', evidence({ spf: 'fail', dkim: 'pass' }));
    expect(swapped).toMatchObject({ contradicted: 2, consistent: false });
  });
});

describe('explanation fixtures', () => {
  it('has structured evidence for every synthetic fixture', () => {
    for (const f of SYNTHETIC_FIXTURES) {
      expect(f.evidence).toBeDefined();
      expect(f.evidence.deterministic.category).toBeTypeOf('string');
      expect(['pass', 'fail', 'none', 'absent']).toContain(f.evidence.spf);
    }
  });
  it('builds an explanation prompt with data markers and the evidence block', () => {
    const p = buildExplanationPrompt(SYNTHETIC_FIXTURES[0]);
    expect(p).toContain('--- BEGIN EMAIL DATA FOR ANALYSIS ---');
    expect(p).toContain('--- BEGIN DETERMINISTIC EVIDENCE ---');
    expect(p).toContain('"explanation"');
    expect(p).toContain('SPF: fail');
  });
});
