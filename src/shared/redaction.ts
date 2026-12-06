/**
 * Pure redaction helpers for everything that is persisted to
 * `storage.local` or written to an exported file.
 *
 * Rules enforced here:
 * - A URL keeps only scheme and host. Path, query, fragment and userinfo
 *   are dropped, because query strings and paths carry tokens.
 * - Email addresses inside free text are replaced by a placeholder.
 * - Legacy fields that held prompts or raw AI responses are removed.
 *
 * Nothing in this module performs I/O, so every function is unit-testable
 * without a browser.
 */

export const REDACTED_URL = '[redacted-url]';
export const REDACTED_EMAIL = '[redacted-email]';
export const REDACTED_CREDENTIAL = '[redacted-credential]';

/** Upper bound for the `error` text kept in a history record. */
export const MAX_STORED_ERROR_LENGTH = 300;

/** Upper bound for a model-supplied value echoed inside an error message. */
export const MAX_MODEL_VALUE_LENGTH = 40;

/**
 * A URL token runs until whitespace or a delimiter that cannot appear in a
 * URL. Brackets, parentheses and quotes stay inside the token, so a token
 * placed after them is still redacted. Scheme-less `www.` hosts are matched
 * too.
 */
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"`]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'")\]}]+$/;
const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const BEARER_IN_TEXT = /(?:\bAuthorization\s*:\s*|\bAuthorization\s+)?\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const API_KEY_IN_TEXT =
  /(["']?(?:apiKey|api_key|virusTotalApiKey|x-apikey)["']?\s*[:=]\s*["']?)[^"'\s,;&}]+/gi;

const LEGACY_CONTENT_FIELDS = ['raw', 'prompt', 'response'] as const;
const FREE_TEXT_FIELDS = ['error', 'summary'] as const;
const CREDENTIAL_FIELDS = ['apiKey', 'virusTotalApiKey'] as const;

/** True for non-null, non-array objects (the only shape redaction rewrites). */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseUrl(url: string): URL | null {
  try {
    return new URL(url.trim());
  } catch {
    return null;
  }
}

/**
 * Reduces a URL to `scheme//host[:port]`. Path, query, fragment and
 * userinfo are removed. Malformed input, or a URL without a host, becomes
 * `REDACTED_URL`.
 */
export function redactUrl(url: string): string {
  if (typeof url !== 'string') return REDACTED_URL;
  const parsed = parseUrl(url);
  if (!parsed || parsed.host === '') return REDACTED_URL;
  return `${parsed.protocol}//${parsed.host}`;
}

function redactUrlToken(token: string): string {
  const trailing = token.match(TRAILING_PUNCTUATION)?.[0] ?? '';
  const core = token.slice(0, token.length - trailing.length);
  const target = /^www\./i.test(core) ? `https://${core}` : core;
  return redactUrl(target) + trailing;
}

/**
 * Replaces every http(s) URL, scheme-less `www.` host, email address,
 * `Authorization: Bearer` header (or bare `Bearer` token) and API key
 * assignment found in free text. The whole header becomes
 * `REDACTED_CREDENTIAL`, so no trace of the word `Bearer` is left. Non-string input
 * yields an empty string.
 */
export function redactText(text: string): string {
  if (typeof text !== 'string') return '';
  return text
    .replace(URL_IN_TEXT, redactUrlToken)
    .replace(EMAIL_IN_TEXT, REDACTED_EMAIL)
    .replace(BEARER_IN_TEXT, REDACTED_CREDENTIAL)
    .replace(API_KEY_IN_TEXT, `$1${REDACTED_CREDENTIAL}`);
}

/** Cuts text to `max` characters, ending with `...` when it is shortened. */
export function boundText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/**
 * Renders a value returned by the AI so it can be echoed in an error message
 * without carrying a large part of the response: redacted, then bounded.
 */
export function describeModelValue(value: unknown, max: number = MAX_MODEL_VALUE_LENGTH): string {
  return boundText(redactText(String(value)), max);
}

/**
 * Removes userinfo, query and fragment from a URL while keeping the path,
 * for settings that must stay usable after re-import (e.g. an OpenRouter
 * base URL ending in `/api/v1`). Empty input stays empty; unparseable input
 * becomes `REDACTED_URL`.
 */
export function stripUrlQueryAndFragment(url: string): string {
  if (typeof url !== 'string') return REDACTED_URL;
  if (url.trim() === '') return '';
  const parsed = parseUrl(url);
  if (!parsed) return REDACTED_URL;
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

/**
 * Normalizes a provider base URL before it is persisted: drops userinfo,
 * query and fragment, and any trailing slashes, so a token pasted into the
 * URL never reaches `storage.local`. Unparseable input is kept as typed, so
 * a mistyped endpoint can still be corrected by the user.
 */
export function sanitizeStoredBaseUrl(url: string): string {
  if (typeof url !== 'string') return url;
  const stripped = stripUrlQueryAndFragment(url);
  if (stripped === REDACTED_URL) return url;
  return stripped.replace(/\/+$/, '');
}

function sanitizeFinding(finding: unknown): unknown {
  if (!isPlainRecord(finding)) return finding;
  const out: Record<string, unknown> = { ...finding };
  if (typeof out.target === 'string') {
    out.target = out.targetType === 'url' ? redactUrl(out.target) : redactText(out.target);
  }
  if (typeof out.reportUrl === 'string') {
    out.reportUrl = redactUrl(out.reportUrl);
  }
  if (typeof out.summary === 'string') {
    out.summary = redactText(out.summary);
  }
  return out;
}

function sanitizeThreatIntel(threatIntel: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...threatIntel };
  if (Array.isArray(out.findings)) {
    out.findings = out.findings.map(sanitizeFinding);
  }
  return out;
}

/**
 * Sanitizes one history record. Used on every write and, as the one-time
 * migration, on every read of records persisted before this redaction
 * existed.
 *
 * - Removes `raw`, `prompt` and `response` (prompts and raw AI output).
 * - Redacts URLs and emails in `error`, `summary`, `reasons` and threat-intel
 *   findings, and reduces URL targets to scheme and host.
 * - Bounds `error` to `MAX_STORED_ERROR_LENGTH`, so an echoed server body
 *   cannot grow a record without limit.
 *
 * Returns a new object and never mutates the input. Anything that is not a
 * plain object is returned unchanged.
 */
export function stripLegacyContent<T>(record: T): T {
  if (!isPlainRecord(record)) return record;

  const out: Record<string, unknown> = { ...record };
  for (const field of LEGACY_CONTENT_FIELDS) {
    delete out[field];
  }
  for (const field of FREE_TEXT_FIELDS) {
    if (typeof out[field] === 'string') {
      out[field] = redactText(out[field] as string);
    }
  }
  if (typeof out.error === 'string') {
    out.error = boundText(out.error, MAX_STORED_ERROR_LENGTH);
  }
  if (Array.isArray(out.reasons)) {
    out.reasons = out.reasons.map((reason) =>
      typeof reason === 'string' ? redactText(reason) : reason
    );
  }
  if (isPlainRecord(out.threatIntel)) {
    out.threatIntel = sanitizeThreatIntel(out.threatIntel);
  }
  return out as T;
}

/**
 * Applies `stripLegacyContent` to each stored entry. Entries that are not
 * objects are corrupt and cannot be displayed, so they are dropped. Reports
 * whether anything changed so the caller writes storage back only once, when
 * needed.
 */
export function migrateLegacyEntries(
  entries: readonly unknown[]
): { entries: unknown[]; changed: boolean } {
  const migrated: unknown[] = [];
  let changed = false;
  for (const entry of entries) {
    if (!isPlainRecord(entry)) {
      changed = true;
      continue;
    }
    const cleaned = stripLegacyContent(entry);
    if (JSON.stringify(cleaned) !== JSON.stringify(entry)) {
      changed = true;
    }
    migrated.push(cleaned);
  }
  return { entries: migrated, changed };
}

/**
 * Redacts each buffered log line. Non-string entries are not valid log lines
 * and are dropped, which counts as a change.
 */
export function redactLogLines(
  lines: readonly unknown[]
): { lines: string[]; changed: boolean } {
  const out: string[] = [];
  let changed = false;
  for (const line of lines) {
    if (typeof line !== 'string') {
      changed = true;
      continue;
    }
    const redacted = redactText(line);
    if (redacted !== line) changed = true;
    out.push(redacted);
  }
  return { lines: out, changed };
}

/** Text of the log export file: one redacted line per record, newline-terminated. */
export function buildLogExport(lines: readonly unknown[]): string {
  return redactLogLines(lines).lines.join('\n') + '\n';
}

/**
 * Prepares one settings object for export: removes API keys and reduces
 * `baseUrl` to its path without query or fragment (a token can sit in the
 * query string of a custom endpoint). Input is not mutated.
 */
export function redactSettingsForExport<T extends object>(settings: T): T {
  if (!isPlainRecord(settings)) return settings;
  const out: Record<string, unknown> = { ...settings };
  for (const field of CREDENTIAL_FIELDS) {
    delete out[field];
  }
  if (typeof out.baseUrl === 'string') {
    out.baseUrl = stripUrlQueryAndFragment(out.baseUrl);
  }
  return out as T;
}
