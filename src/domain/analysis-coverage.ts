/**
 * Coverage and confidence of one security analysis (MS-16).
 *
 * Coverage answers "how much of the message could be checked": whether the
 * sender's authentication was verifiable, how many links were analyzed, and
 * how many attachment names were inspected. Confidence is the deterministic
 * reading of that coverage. Neither one is a risk score: the 0-100 score and
 * the classification keep their own meaning.
 *
 * A coverage gap is never evidence of safety. Unknown authentication coverage
 * blocks safety claims without an explicit user trust mark. Incomplete
 * primary content blocks safety claims even with that mark (see
 * `constrainClassification`).
 *
 * Attachments are inspected by name only. Attachment bytes are never read, so
 * `attachments.inspected` counts names checked, not content analyzed.
 *
 * SECURITY: holds counts and enums only. It never stores header, address,
 * link or attachment text.
 */

export type CoverageLevel = 'complete' | 'partial' | 'unknown';

export type AnalysisConfidence = 'high' | 'medium' | 'low';

export type AuthenticationCoverage = 'verified' | 'unverified';
export type ContentCoverage = 'analyzed' | 'truncated' | 'absent' | 'malformed' | 'unknown';

export interface AnalysisCoverage {
  level: CoverageLevel;
  authentication: AuthenticationCoverage;
  links: { total: number; analyzed: number };
  attachments: { total: number; inspected: number };
  /** Optional for compatibility with verdicts persisted before #54. */
  content?: { text: ContentCoverage; html: ContentCoverage; mime: ContentCoverage };
}

export interface CoverageFacts {
  authenticationVerified: boolean;
  linkTotal: number;
  linkAnalyzed: number;
  attachmentTotal: number;
  attachmentInspected: number;
  content?: { text: ContentCoverage; html: ContentCoverage; mime: ContentCoverage };
}

/** Whether the primary message content was complete enough for a safety claim. */
export function hasAnalyzablePrimaryContent(raw: unknown): boolean {
  const coverage = parseAnalysisCoverage(raw);
  if (!coverage) return false;
  if (!coverage.content) return false; // Legacy shape is readable, but cannot prove current content was analyzed.
  const { text, html, mime } = coverage.content;
  return text === 'analyzed' &&
    (html === 'analyzed' || html === 'absent') &&
    mime === 'analyzed';
}

const COVERAGE_LEVELS: readonly string[] = ['complete', 'partial', 'unknown'];
const CONFIDENCE_LEVELS: readonly string[] = ['high', 'medium', 'low'];
const AUTHENTICATION_STATES: readonly string[] = ['verified', 'unverified'];

/**
 * Builds the coverage record from the facts the detector gathered.
 *
 * - `unknown`: authentication could not be verified. Identity is the core
 *   check, so its absence is a coverage gap, not a clean result.
 * - `partial`: authentication was verified, but some links, attachments or
 *   primary content were not fully analyzed.
 * - `complete`: authentication was verified and every item was analyzed.
 */
export function buildAnalysisCoverage(facts: CoverageFacts): AnalysisCoverage {
  const authentication: AuthenticationCoverage = facts.authenticationVerified ? 'verified' : 'unverified';
  const links = { total: facts.linkTotal, analyzed: facts.linkAnalyzed };
  const attachments = { total: facts.attachmentTotal, inspected: facts.attachmentInspected };

  let level: CoverageLevel = 'complete';
  if (!facts.authenticationVerified) {
    level = 'unknown';
  } else if (
    links.analyzed < links.total || attachments.inspected < attachments.total ||
    (facts.content && Object.values(facts.content).some((state) => state !== 'analyzed' && state !== 'absent')) ||
    facts.content?.text === 'absent' ||
    facts.content?.mime !== undefined && facts.content.mime !== 'analyzed'
  ) {
    level = 'partial';
  }

  return { level, authentication, links, attachments, ...(facts.content ? { content: facts.content } : {}) };
}

/** Deterministic confidence that follows the coverage level. */
export function analysisConfidenceOf(coverage: Pick<AnalysisCoverage, 'level'>): AnalysisConfidence {
  if (coverage.level === 'complete') return 'high';
  if (coverage.level === 'partial') return 'medium';
  return 'low';
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Validates a coverage record read from storage or from another module.
 * Returns `undefined` for any malformed value, so the caller decides how to
 * treat it. Never throws.
 */
export function parseAnalysisCoverage(raw: unknown): AnalysisCoverage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const links = record.links as Record<string, unknown> | undefined;
  const attachments = record.attachments as Record<string, unknown> | undefined;

  if (typeof record.level !== 'string' || !COVERAGE_LEVELS.includes(record.level)) return undefined;
  if (typeof record.authentication !== 'string' || !AUTHENTICATION_STATES.includes(record.authentication)) {
    return undefined;
  }
  if (!links || typeof links !== 'object' || !isCount(links.total) || !isCount(links.analyzed)) {
    return undefined;
  }
  if (!attachments || typeof attachments !== 'object' || !isCount(attachments.total) || !isCount(attachments.inspected)) {
    return undefined;
  }
  if (links.analyzed > links.total || attachments.inspected > attachments.total) return undefined;

  let content: AnalysisCoverage['content'];
  if (record.content !== undefined) {
    if (!record.content || typeof record.content !== 'object' || Array.isArray(record.content)) return undefined;
    const rawContent = record.content as Record<string, unknown>;
    const states = ['analyzed', 'truncated', 'absent', 'malformed', 'unknown'];
    if (!['text', 'html', 'mime'].every((key) => typeof rawContent[key] === 'string' && states.includes(rawContent[key] as string))) return undefined;
    content = {
      text: rawContent.text as ContentCoverage,
      html: rawContent.html as ContentCoverage,
      mime: rawContent.mime as ContentCoverage,
    };
  }

  // `level` summarizes the dimensions above. Contradictory records must not
  // let an unverified or incomplete check masquerade as complete coverage.
  if (
    (record.authentication === 'unverified' && record.level !== 'unknown') ||
    (record.authentication === 'verified' && record.level === 'unknown') ||
    (record.level === 'complete' && (
      links.analyzed !== links.total ||
      attachments.inspected !== attachments.total ||
      (content !== undefined && (
        content.text !== 'analyzed' ||
        (content.html !== 'analyzed' && content.html !== 'absent') ||
        content.mime !== 'analyzed'
      ))
    ))
  ) {
    return undefined;
  }

  return {
    level: record.level as CoverageLevel,
    authentication: record.authentication as AuthenticationCoverage,
    links: { total: links.total, analyzed: links.analyzed },
    attachments: { total: attachments.total, inspected: attachments.inspected },
    ...(content ? { content } : {}),
  };
}

/** Validates a confidence reading. Returns `undefined` when it is not one of the three levels. */
export function parseAnalysisConfidence(raw: unknown): AnalysisConfidence | undefined {
  return typeof raw === 'string' && CONFIDENCE_LEVELS.includes(raw) ? (raw as AnalysisConfidence) : undefined;
}

/**
 * Coverage level used for policy decisions. A missing or malformed record
 * counts as `unknown`, so the policy fails closed.
 */
export function readCoverageLevel(raw: unknown): CoverageLevel {
  return parseAnalysisCoverage(raw)?.level ?? 'unknown';
}
