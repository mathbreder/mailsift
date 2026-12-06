/**
 * Schema and validator for the synthetic phishing evaluation corpus (MS-22).
 *
 * Every case is synthetic. Email addresses and URLs may only point at the
 * reserved example domains (example.com, example.net, example.org) or at the
 * RFC 5737 documentation IPv4 ranges, so a case can never reference a real
 * organization or mailbox.
 */

export const LANGUAGES = ['en', 'pt-BR'] as const;
export type Language = (typeof LANGUAGES)[number];

export const CATEGORIES = [
  'authentication',
  'domain',
  'url',
  'attachment',
  'social-engineering',
  'correlation',
  'privacy',
  'legitimate',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const SPLITS = ['calibration', 'holdout'] as const;
export type Split = (typeof SPLITS)[number];

export const EXPECTED_FAMILIES = ['benign', 'suspicious', 'indeterminate'] as const;
export type ExpectedFamily = (typeof EXPECTED_FAMILIES)[number];

export const GROUND_TRUTH_NATURES = [
  'legitimate',
  'phishing',
  'fraud',
  'spam',
  'indeterminate',
] as const;
export type GroundTruthNature = (typeof GROUND_TRUTH_NATURES)[number];

export const REVIEW_STATUSES = [
  'agent-authored',
  'agent-reviewed',
  'human-reviewed',
  'disputed',
  'rejected',
] as const;
export const ANNOTATION_AUTHORS = ['agent', 'human'] as const;
export type AnnotationAuthor = (typeof ANNOTATION_AUTHORS)[number];
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const POLICY_ACTIONS = ['proceed', 'warn', 'block', 'manual-review'] as const;
export type PolicyAction = (typeof POLICY_ACTIONS)[number];

export const ANNOTATION_GUIDE_VERSION = '1.0';

export const ALLOWED_DOMAINS: readonly string[] = ['example.com', 'example.net', 'example.org'];

const TEST_NET_IPV4 = /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const EMAIL_PATTERN = /([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const EMAIL_ADDRESS_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const URL_PATTERN = /https?:\/\/([^\/\s"'<>?#]+)/gi;

const CASE_FIELDS: readonly string[] = [
  'id',
  'language',
  'category',
  'split',
  'expected',
  'family',
  'provenance',
  'groundTruth',
  'policyExpectation',
  'message',
];
const PROVENANCE_FIELDS: readonly string[] = ['origin', 'reviewStatus', 'annotatedBy', 'guideVersion'];
const GROUND_TRUTH_FIELDS: readonly string[] = ['nature', 'rationale'];
const POLICY_FIELDS: readonly string[] = ['action', 'policyVersion'];
const MESSAGE_FIELDS: readonly string[] = [
  'subject',
  'fromAddress',
  'replyTo',
  'authenticationResults',
  'htmlBody',
  'textBody',
  'links',
  'attachmentNames',
];
const LINK_FIELDS: readonly string[] = ['text', 'href'];

export interface CorpusLink {
  readonly text: string;
  readonly href: string;
}

export interface CorpusMessage {
  subject: string;
  fromAddress: string;
  replyTo?: string;
  authenticationResults?: string;
  htmlBody?: string;
  textBody?: string;
  links?: CorpusLink[];
  attachmentNames?: string[];
}

export interface CorpusProvenance {
  origin: 'synthetic';
  reviewStatus: ReviewStatus;
  annotatedBy: AnnotationAuthor;
  guideVersion: string;
}

export interface CorpusGroundTruth {
  nature: GroundTruthNature;
  rationale: string;
}

export interface CorpusPolicyExpectation {
  action: PolicyAction;
  policyVersion: string;
}

export interface CorpusCase {
  id: string;
  language: Language;
  category: Category;
  split: Split;
  expected: ExpectedFamily;
  family?: string;
  provenance?: CorpusProvenance;
  groundTruth?: CorpusGroundTruth;
  policyExpectation?: CorpusPolicyExpectation;
  message: CorpusMessage;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Returns true when a hostname is one of the reserved example domains (or a
 * subdomain of one) or an RFC 5737 documentation IPv4 address.
 */
export function isAllowedHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, '');
  if (TEST_NET_IPV4.test(normalized)) {
    return true;
  }
  return ALLOWED_DOMAINS.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`)
  );
}

/**
 * Validates an unknown value against the corpus case schema.
 *
 * Checks field presence and types, enumerations, the legitimate-to-benign and
 * other-to-suspicious pairing, and that every email address and URL in the
 * message points at an allowed synthetic domain. Errors never echo message
 * content, only field paths.
 */
export function validateCase(candidate: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(candidate)) {
    return { ok: false, errors: ['case must be an object'] };
  }

  rejectUnknownFields(candidate, CASE_FIELDS, '', errors);

  if (typeof candidate.id !== 'string' || !ID_PATTERN.test(candidate.id)) {
    errors.push('id must be a lowercase slug (a-z, 0-9, hyphen)');
  }
  if (!isOneOf(LANGUAGES, candidate.language)) {
    errors.push(`language must be one of: ${LANGUAGES.join(', ')}`);
  }
  if (!isOneOf(CATEGORIES, candidate.category)) {
    errors.push(`category must be one of: ${CATEGORIES.join(', ')}`);
  }
  if (!isOneOf(SPLITS, candidate.split)) {
    errors.push(`split must be one of: ${SPLITS.join(', ')}`);
  }
  if (!isOneOf(EXPECTED_FAMILIES, candidate.expected)) {
    errors.push(`expected must be one of: ${EXPECTED_FAMILIES.join(', ')}`);
  } else if (candidate.expected !== 'indeterminate' && isOneOf(CATEGORIES, candidate.category)) {
    const shouldBeBenign = candidate.category === 'legitimate';
    if (shouldBeBenign !== (candidate.expected === 'benign')) {
      errors.push(
        shouldBeBenign
          ? 'legitimate cases must be expected "benign"'
          : `${candidate.category} cases must be expected "suspicious"`
      );
    }
  }

  validateAnnotations(candidate, errors);

  if (!isPlainObject(candidate.message)) {
    errors.push('message must be an object');
    return { ok: errors.length === 0, errors };
  }

  validateMessage(candidate.message, errors);

  return { ok: errors.length === 0, errors };
}

function validateAnnotations(candidate: Record<string, unknown>, errors: string[]): void {
  if (candidate.family !== undefined && (typeof candidate.family !== 'string' || !ID_PATTERN.test(candidate.family))) {
    errors.push('family must be a lowercase slug (a-z, 0-9, hyphen)');
  }

  const provenance = candidate.provenance;
  if (provenance !== undefined) {
    if (!isPlainObject(provenance)) {
      errors.push('provenance must be an object');
    } else {
      rejectUnknownFields(provenance, PROVENANCE_FIELDS, 'provenance.', errors);
      if (provenance.origin !== 'synthetic') {
        errors.push('provenance.origin must be "synthetic"');
      }
      if (!isOneOf(REVIEW_STATUSES, provenance.reviewStatus)) {
        errors.push(`provenance.reviewStatus must be one of: ${REVIEW_STATUSES.join(', ')}`);
      }
      if (!isOneOf(ANNOTATION_AUTHORS, provenance.annotatedBy)) {
        errors.push(`provenance.annotatedBy must be one of: ${ANNOTATION_AUTHORS.join(', ')}`);
      } else if (provenance.reviewStatus === 'human-reviewed' && provenance.annotatedBy !== 'human') {
        errors.push('human-reviewed requires annotatedBy "human"');
      } else if (provenance.reviewStatus === 'agent-reviewed' && provenance.annotatedBy !== 'agent') {
        errors.push('agent-reviewed requires annotatedBy "agent"');
      }
      if (!isNonEmptyString(provenance.guideVersion)) {
        errors.push('provenance.guideVersion must be a non-empty string');
      }
    }
  }

  const groundTruth = candidate.groundTruth;
  if (groundTruth !== undefined) {
    if (!isPlainObject(groundTruth)) {
      errors.push('groundTruth must be an object');
    } else {
      rejectUnknownFields(groundTruth, GROUND_TRUTH_FIELDS, 'groundTruth.', errors);
      if (!isOneOf(GROUND_TRUTH_NATURES, groundTruth.nature)) {
        errors.push(`groundTruth.nature must be one of: ${GROUND_TRUTH_NATURES.join(', ')}`);
      }
      if (!isNonEmptyString(groundTruth.rationale)) {
        errors.push('groundTruth.rationale must be a non-empty string');
      }
      validateGroundTruthConsistency(candidate, groundTruth, errors);
    }
  }

  const policy = candidate.policyExpectation;
  if (policy !== undefined) {
    if (!isPlainObject(policy)) {
      errors.push('policyExpectation must be an object');
    } else {
      rejectUnknownFields(policy, POLICY_FIELDS, 'policyExpectation.', errors);
      if (!isOneOf(POLICY_ACTIONS, policy.action)) {
        errors.push(`policyExpectation.action must be one of: ${POLICY_ACTIONS.join(', ')}`);
      }
      if (!isNonEmptyString(policy.policyVersion)) {
        errors.push('policyExpectation.policyVersion must be a non-empty string');
      }
    }
  }
}

function validateGroundTruthConsistency(
  candidate: Record<string, unknown>,
  groundTruth: Record<string, unknown>,
  errors: string[]
): void {
  const nature = groundTruth.nature;
  if (nature === 'indeterminate') {
    if (candidate.expected !== 'indeterminate') {
      errors.push('indeterminate ground truth requires expected "indeterminate"');
    }
    const provenance = candidate.provenance;
    if (!isPlainObject(provenance) || provenance.reviewStatus !== 'disputed') {
      errors.push('indeterminate cases must have reviewStatus "disputed" until adjudicated');
    }
    return;
  }
  if (candidate.expected === 'indeterminate') {
    errors.push('expected "indeterminate" requires indeterminate ground truth');
    return;
  }
  if (isOneOf(GROUND_TRUTH_NATURES, nature) && isOneOf(EXPECTED_FAMILIES, candidate.expected)) {
    if ((nature === 'legitimate') !== (candidate.expected === 'benign')) {
      errors.push('groundTruth.nature disagrees with expected');
    }
  }
}

function validateMessage(message: Record<string, unknown>, errors: string[]): void {
  rejectUnknownFields(message, MESSAGE_FIELDS, 'message.', errors);

  if (!isNonEmptyString(message.subject)) {
    errors.push('message.subject must be a non-empty string');
  }
  validateEmailField(message.fromAddress, 'message.fromAddress', true, errors);
  validateEmailField(message.replyTo, 'message.replyTo', false, errors);
  validateOptionalString(message.authenticationResults, 'message.authenticationResults', errors);
  validateOptionalString(message.htmlBody, 'message.htmlBody', errors);
  validateOptionalString(message.textBody, 'message.textBody', errors);

  if (!isNonEmptyString(message.htmlBody) && !isNonEmptyString(message.textBody)) {
    errors.push('message must have a non-empty htmlBody or textBody');
  }

  if (message.links !== undefined) {
    if (!Array.isArray(message.links)) {
      errors.push('message.links must be an array');
    } else {
      message.links.forEach((link: unknown, index: number) => {
        validateLink(link, `message.links[${index}]`, errors);
      });
    }
  }

  if (message.attachmentNames !== undefined) {
    if (!Array.isArray(message.attachmentNames)) {
      errors.push('message.attachmentNames must be an array');
    } else if (!message.attachmentNames.every(isNonEmptyString)) {
      errors.push('message.attachmentNames must contain only non-empty strings');
    }
  }

  scanForExternalIdentifiers(message, 'message', errors);
}

function validateEmailField(
  value: unknown,
  path: string,
  required: boolean,
  errors: string[]
): void {
  if (value === undefined && !required) {
    return;
  }
  if (typeof value !== 'string' || !EMAIL_ADDRESS_PATTERN.test(value)) {
    errors.push(`${path} must be a single email address`);
  }
}

function validateOptionalString(value: unknown, path: string, errors: string[]): void {
  if (value !== undefined && typeof value !== 'string') {
    errors.push(`${path} must be a string`);
  }
}

function validateLink(link: unknown, path: string, errors: string[]): void {
  if (!isPlainObject(link)) {
    errors.push(`${path} must be an object with text and href`);
    return;
  }
  rejectUnknownFields(link, LINK_FIELDS, `${path}.`, errors);
  if (typeof link.text !== 'string') {
    errors.push(`${path}.text must be a string`);
  }
  if (typeof link.href !== 'string' || !isHttpUrl(link.href)) {
    errors.push(`${path}.href must be an http or https URL`);
  }
}

function scanForExternalIdentifiers(value: unknown, path: string, errors: string[]): void {
  for (const { path: stringPath, value: text } of collectStrings(value, path)) {
    for (const match of text.matchAll(EMAIL_PATTERN)) {
      const domain = match[2] ?? '';
      if (!isAllowedHost(domain)) {
        errors.push(`${stringPath}: email address outside the allowed synthetic domains`);
      }
    }
    for (const match of text.matchAll(URL_PATTERN)) {
      const host = hostFromAuthority(match[1] ?? '');
      if (!isAllowedHost(host)) {
        errors.push(`${stringPath}: URL host outside the allowed synthetic domains`);
      }
    }
  }
}

/**
 * Collects every string leaf of a value with its dotted path, so validation
 * and tests can scan the whole message for external identifiers.
 */
export function collectStrings(
  value: unknown,
  path: string
): Array<{ path: string; value: string }> {
  const found: Array<{ path: string; value: string }> = [];
  if (typeof value === 'string') {
    found.push({ path, value });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      found.push(...collectStrings(item, `${path}[${index}]`));
    });
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      found.push(...collectStrings(child, path ? `${path}.${key}` : key));
    }
  }
  return found;
}

function hostFromAuthority(authority: string): string {
  const withoutUserinfo = authority.slice(authority.lastIndexOf('@') + 1);
  return withoutUserinfo.replace(/:\d+$/, '');
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function rejectUnknownFields(
  record: Record<string, unknown>,
  allowed: readonly string[],
  prefix: string,
  errors: string[]
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      errors.push(`${prefix}${key}: unknown field`);
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

export const OFFICIAL_REVIEW_STATUSES: readonly ReviewStatus[] = ['human-reviewed'];

/**
 * Official metrics use only cases with a ground-truth label that is not
 * indeterminate and whose review is human-reviewed. Agent-reviewed,
 * agent-authored, disputed and rejected cases are provisional: they may be
 * used for exploratory analysis, never as definitive evidence of efficacy,
 * and must not justify automatic threshold changes.
 */
export function isOfficialMetricEligible(item: CorpusCase): boolean {
  return (
    item.groundTruth !== undefined &&
    item.groundTruth.nature !== 'indeterminate' &&
    item.provenance !== undefined &&
    OFFICIAL_REVIEW_STATUSES.includes(item.provenance.reviewStatus)
  );
}
