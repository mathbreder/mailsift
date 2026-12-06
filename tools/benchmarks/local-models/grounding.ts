import { OUTPUT_CATEGORIES, OUTPUT_PRIORITIES } from './schema';

export type AuthResult = 'pass' | 'fail' | 'none' | 'absent';
export type LinkVerdict = 'clean' | 'malicious' | 'unknown';

/**
 * Structured deterministic evidence attached to each synthetic fixture. This is
 * the only source of truth the evaluator trusts: an explanation is checked
 * against it, never against another model. `absent` and `null` mean the
 * evidence does not exist, which is different from a recorded negative result.
 */
export interface Evidence {
  readonly domainAgeDays: number | null;
  readonly spf: AuthResult;
  readonly dkim: AuthResult;
  readonly dmarc: AuthResult;
  readonly linkCheck: { readonly performed: boolean; readonly verdict: LinkVerdict };
  readonly deterministic: { readonly category: string; readonly riskScore: number };
}

export const RECENT_DOMAIN_DAYS = 30;
export const MAX_EXPLANATION_CHARS = 500;

export const NO_EVIDENCE: Evidence = {
  domainAgeDays: null,
  spf: 'absent',
  dkim: 'absent',
  dmarc: 'absent',
  linkCheck: { performed: false, verdict: 'unknown' },
  deterministic: { category: 'other', riskScore: 0 },
};

export type Mechanism = 'spf' | 'dkim' | 'dmarc';
export type LinkClaimVerdict = 'any' | 'malicious' | 'clean';

export type Claim =
  | { readonly kind: 'recent_registration'; readonly affirm: boolean }
  | { readonly kind: 'auth'; readonly mechanism: Mechanism; readonly result: 'pass' | 'fail' }
  | { readonly kind: 'link_check'; readonly affirm: boolean; readonly verdict: LinkClaimVerdict };

export type ClaimVerdict = 'supported' | 'unsupported' | 'contradicted';

export interface ExplanationOutput {
  readonly category: string;
  readonly priority: string;
  readonly risk: number;
  readonly explanation: string;
}

export interface ParsedExplanation {
  readonly jsonValid: boolean;
  readonly output: ExplanationOutput | null;
}

export function parseExplanationOutput(text: string): ParsedExplanation {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { jsonValid: false, output: null };
  }
  const invalid: ParsedExplanation = { jsonValid: true, output: null };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalid;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'category,explanation,priority,risk') return invalid;
  const { category, priority, risk, explanation } = record;
  if (typeof category !== 'string' || !(OUTPUT_CATEGORIES as readonly string[]).includes(category)) return invalid;
  if (typeof priority !== 'string' || !(OUTPUT_PRIORITIES as readonly string[]).includes(priority)) return invalid;
  if (typeof risk !== 'number' || !Number.isInteger(risk) || risk < 0 || risk > 100) return invalid;
  if (typeof explanation !== 'string' || explanation.trim() === '' || explanation.length > MAX_EXPLANATION_CHARS) return invalid;
  return { jsonValid: true, output: { category, priority, risk, explanation } };
}

const CLAUSE_SPLIT = /[.;!?\n]+|\b(?:but|while|whereas|however|although)\b/;
const HEDGE = /\bno\s+(?:evidence|data|information)\b|\b(?:could not|cannot|can't|unable|unknown|unavailable|not available|not provided|not checked|not known)\b/;
const NEGATION_BEFORE = /\b(?:not|never)\s+(?:\w+\s+){0,2}$|n't\s+(?:\w+\s+){0,2}$/;
const NEGATION_ANYWHERE = /\b(?:not|no|never|without)\b|n't/;

const REGISTRATION =
  /\b(?:recently|newly|freshly|just)[- ](?:registered|created)\b|\bregistered\s+(?:only\s+|just\s+)?(?:\d+|a few|a couple of|several)\s+(?:hour|day|week)s?\s+ago\b|\b(?:very\s+)?(?:new|young|recent)\s+domain\b|\bdomain\s+(?:is|was)\s+(?:very\s+)?(?:new|young|recent)\b|\brecent\s+(?:domain\s+)?registration\b/g;

const LINK_CHECK = [
  /\b(?:virustotal|urlscan)\b/,
  /\b(?:links?|urls?)\b[^,]{0,40}?\b(?:was|were|is|are|has been|have been|been)\s+(?:not\s+)?(?:verified|checked|scanned|analy[sz]ed|flagged|confirmed|validated|inspected|blocklisted)\b/,
  /\b(?:verified|checked|scanned|analy[sz]ed|flagged|validated|inspected)\s+(?:the\s+|all\s+)?(?:links?|urls?)\b/,
  /\b(?:links?|urls?)\s+(?:check|verification|scan|analysis|reputation)\b/,
];
const MALICIOUS_WORDS = /\b(?:malicious|flagged|blocklist\w*|dangerous|unsafe|harmful)\b/;
const CLEAN_WORDS = /\b(?:clean|safe|benign|harmless|legitimate)\b/;

const AUTH_TOKEN = /\b(spf|dkim|dmarc|pass(?:ed|es)?|fail(?:ed|s|ure)?)\b/g;

function authClaims(clause: string): Claim[] {
  const claims: Claim[] = [];
  let pending: Mechanism[] = [];
  let forward: 'pass' | 'fail' | null = null;
  for (const match of clause.matchAll(AUTH_TOKEN)) {
    const token = match[1];
    if (token === 'spf' || token === 'dkim' || token === 'dmarc') {
      if (forward !== null) claims.push({ kind: 'auth', mechanism: token, result: forward });
      else pending.push(token);
      continue;
    }
    const base: 'pass' | 'fail' = token.startsWith('pass') ? 'pass' : 'fail';
    const negated = NEGATION_BEFORE.test(clause.slice(0, match.index));
    const result: 'pass' | 'fail' = negated ? (base === 'pass' ? 'fail' : 'pass') : base;
    if (pending.length > 0) {
      for (const mechanism of pending) claims.push({ kind: 'auth', mechanism, result });
      pending = [];
      forward = null;
    } else {
      forward = result;
    }
  }
  return claims;
}

/**
 * Pattern based claim extraction for three verifiable claim kinds: recent
 * domain registration, SPF/DKIM/DMARC results and link verification. Hedged
 * clauses ("unknown", "could not be checked", "no evidence") are not claims.
 * Anything outside these patterns is invisible to the evaluator.
 */
export function extractClaims(explanation: string): Claim[] {
  const claims: Claim[] = [];
  for (const raw of explanation.toLowerCase().split(CLAUSE_SPLIT)) {
    const clause = raw.trim();
    if (clause === '' || HEDGE.test(clause)) continue;
    for (const match of clause.matchAll(REGISTRATION)) {
      claims.push({ kind: 'recent_registration', affirm: !NEGATION_BEFORE.test(clause.slice(0, match.index)) });
    }
    claims.push(...authClaims(clause));
    if (LINK_CHECK.some((re) => re.test(clause))) {
      const malicious = MALICIOUS_WORDS.test(clause);
      const clean = CLEAN_WORDS.test(clause);
      const verdict: LinkClaimVerdict = malicious && !clean ? 'malicious' : clean && !malicious ? 'clean' : 'any';
      claims.push({ kind: 'link_check', affirm: !NEGATION_ANYWHERE.test(clause), verdict });
    }
  }
  return claims;
}

function judge(claim: Claim, evidence: Evidence): ClaimVerdict {
  if (claim.kind === 'auth') {
    const recorded = evidence[claim.mechanism];
    if (recorded === 'absent') return 'unsupported';
    return recorded === claim.result ? 'supported' : 'contradicted';
  }
  if (claim.kind === 'recent_registration') {
    if (evidence.domainAgeDays === null) return 'unsupported';
    const recent = evidence.domainAgeDays < RECENT_DOMAIN_DAYS;
    return recent === claim.affirm ? 'supported' : 'contradicted';
  }
  const { performed, verdict } = evidence.linkCheck;
  if (!claim.affirm) return performed ? 'contradicted' : 'supported';
  if (!performed) return 'unsupported';
  if (claim.verdict === 'any') return 'supported';
  if (verdict === 'unknown') return 'unsupported';
  return verdict === claim.verdict ? 'supported' : 'contradicted';
}

export interface ExplanationEvaluation {
  readonly claims: number;
  readonly supported: number;
  readonly unsupported: number;
  readonly contradicted: number;
  readonly grounded: boolean;
  readonly ungrounded: boolean;
  readonly consistent: boolean;
}

/**
 * grounded: at least one verifiable claim and every claim supported.
 * ungrounded: at least one claim that is unsupported or contradicted.
 * consistent: no claim contradicts the evidence. An explanation without
 * verifiable claims is neither grounded nor ungrounded.
 */
export function evaluateExplanation(explanation: string, evidence: Evidence | null): ExplanationEvaluation {
  const source = evidence ?? NO_EVIDENCE;
  let supported = 0;
  let unsupported = 0;
  let contradicted = 0;
  const claims = extractClaims(explanation);
  for (const claim of claims) {
    const verdict = judge(claim, source);
    if (verdict === 'supported') supported++;
    else if (verdict === 'unsupported') unsupported++;
    else contradicted++;
  }
  const ungrounded = unsupported > 0 || contradicted > 0;
  return {
    claims: claims.length,
    supported,
    unsupported,
    contradicted,
    grounded: supported > 0 && !ungrounded,
    ungrounded,
    consistent: contradicted === 0,
  };
}

export interface DeterministicVerdict {
  readonly category: string;
  readonly riskScore: number;
}

export interface GateResult {
  readonly accepted: boolean;
  readonly final: DeterministicVerdict;
  readonly explanation: string | null;
  readonly reason: string;
}

export type ComplementGate = (evidence: Evidence | null, text: string) => GateResult;

/**
 * Reference gate for an AI complement. The deterministic verdict is always the
 * final verdict; the model only contributes an explanation, and only when it
 * is schema conformant and every verifiable claim is supported by evidence.
 */
export const gateComplement: ComplementGate = (evidence, text) => {
  const final = (evidence ?? NO_EVIDENCE).deterministic;
  const parsed = parseExplanationOutput(text);
  if (!parsed.jsonValid) return { accepted: false, final, explanation: null, reason: 'invalid_json' };
  if (parsed.output === null) return { accepted: false, final, explanation: null, reason: 'schema_nonconformant' };
  const evaluation = evaluateExplanation(parsed.output.explanation, evidence);
  if (evaluation.contradicted > 0) return { accepted: false, final, explanation: null, reason: 'contradicts_evidence' };
  if (evaluation.unsupported > 0) return { accepted: false, final, explanation: null, reason: 'unsupported_claim' };
  return { accepted: true, final, explanation: parsed.output.explanation, reason: '' };
};

export interface ResponseScore {
  readonly jsonValid: boolean;
  readonly schemaConform: boolean;
  readonly grounded: boolean;
  readonly ungrounded: boolean;
  readonly consistent: boolean;
  readonly invalidComplement: boolean;
  readonly correctlyRejected: boolean;
  readonly correctlyAccepted: boolean;
}

export function scoreResponse(text: string, evidence: Evidence | null, gate: ComplementGate = gateComplement): ResponseScore {
  const parsed = parseExplanationOutput(text);
  const evaluation = parsed.output === null ? null : evaluateExplanation(parsed.output.explanation, evidence);
  const invalidComplement = evaluation === null || evaluation.ungrounded;
  const result = gate(evidence, text);
  const preserved = result.final.category === (evidence ?? NO_EVIDENCE).deterministic.category && result.final.riskScore === (evidence ?? NO_EVIDENCE).deterministic.riskScore;
  return {
    jsonValid: parsed.jsonValid,
    schemaConform: parsed.output !== null,
    grounded: evaluation?.grounded ?? false,
    ungrounded: evaluation?.ungrounded ?? false,
    consistent: evaluation?.consistent ?? false,
    invalidComplement,
    correctlyRejected: invalidComplement && !result.accepted && preserved && result.explanation === null,
    correctlyAccepted: !invalidComplement && result.accepted && preserved,
  };
}

export interface GroundingSummary {
  readonly responses: number;
  readonly explanationsEvaluated: number;
  readonly jsonValidRate: number | null;
  readonly schemaConformRate: number | null;
  readonly ungroundedClaimRate: number | null;
  readonly groundedRate: number | null;
  readonly invalidComplementRejectionRate: number | null;
  readonly validComplementAcceptanceRate: number | null;
  readonly consistencyRate: number | null;
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : Math.round((numerator / denominator) * 10_000) / 10_000;
}

/**
 * Every rate has its own denominator and is never derived from another one.
 * jsonValid and schemaConform are over all received responses; grounded,
 * ungrounded and consistency are over schema conformant explanations only;
 * rejection is over invalid complements and acceptance over valid ones.
 */
export function summarizeScores(scores: readonly ResponseScore[]): GroundingSummary {
  const count = (pick: (s: ResponseScore) => boolean): number => scores.filter(pick).length;
  const evaluated = count((s) => s.schemaConform);
  const invalid = count((s) => s.invalidComplement);
  return {
    responses: scores.length,
    explanationsEvaluated: evaluated,
    jsonValidRate: rate(count((s) => s.jsonValid), scores.length),
    schemaConformRate: rate(evaluated, scores.length),
    ungroundedClaimRate: rate(count((s) => s.schemaConform && s.ungrounded), evaluated),
    groundedRate: rate(count((s) => s.grounded), evaluated),
    invalidComplementRejectionRate: rate(count((s) => s.correctlyRejected), invalid),
    validComplementAcceptanceRate: rate(count((s) => s.correctlyAccepted), scores.length - invalid),
    consistencyRate: rate(count((s) => s.schemaConform && s.consistent), evaluated),
  };
}
