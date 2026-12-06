/**
 * Static URL risk analysis. Produces explicit, independent signals per link
 * from the href string and the visible text. It performs no network access,
 * no DNS, and no redirect resolution, and it returns no verdict.
 */

import { normalizeHostname, type NormalizedHostname } from '../domain/normalize-domain.js';
import type { PublicSuffixLookup } from '../domain/public-suffix.js';
import {
  MAX_EMBEDDED_DEPTH,
  MAX_EMBEDDED_TARGETS,
  MAX_HOST_LABELS,
  MAX_LINKS,
  MAX_QUERY_PARAMETERS,
  MAX_SUBDOMAIN_LABELS,
} from './limits.js';
import { hasMixedScriptLabel, isLookalike, unicodeRegistrableDomain } from './lookalike.js';
import {
  REDIRECT_PARAMETER_NAMES,
  REWRITE_RULES,
  SHORTENER_REGISTRABLE_DOMAINS,
  TRACKING_REGISTRABLE_DOMAINS,
  type RewriteRule,
} from './reference-lists.js';
import { FOREIGN_SENDER_DOMAIN_WEIGHT_BONUS, URL_RISK_SIGNAL_SPECS } from './signal-weights.js';
import type {
  LinkAssessment,
  LinkCandidate,
  UrlRiskBatch,
  UrlRiskClaim,
  UrlRiskScope,
  UrlRiskSignal,
  UrlRiskSignalCode,
} from './types.js';
import { visibleHostFromText } from './visible-text.js';
import { parseWebUrl, type ParsedWebUrl } from './web-url.js';

export interface UrlRiskOptions {
  /**
   * Sender domain of the analyzed message. When it is valid, observed signals
   * about a host outside its registrable domain get a higher weight. Without
   * it, weights are the base weights.
   */
  readonly senderDomain?: string | null;
}

const CLAIM_BY_CODE: Readonly<Record<UrlRiskSignalCode, UrlRiskClaim>> = {
  VISIBLE_DESTINATION_MISMATCH: 'observed',
  LOOKALIKE_DESTINATION: 'observed',
  IP_LITERAL_HOST: 'observed',
  URL_SHORTENER: 'observed',
  EMBEDDED_REDIRECT_TARGET: 'observed',
  EMBEDDED_TARGET_DIFFERENT_DOMAIN: 'observed',
  KNOWN_REWRITE_WRAPPER: 'expected_pattern',
  REWRITE_TARGET_NOT_DECODED: 'not_verified',
  REWRITE_TARGET_MATCHES_VISIBLE: 'observed',
  TRACKING_HOST_EXPECTED: 'expected_pattern',
  MIXED_SCRIPT_HOST: 'observed',
  PUNYCODE_HOST: 'observed',
  USERINFO_IN_URL: 'observed',
  UNUSUAL_PORT: 'observed',
  DEEP_SUBDOMAIN_HOST: 'observed',
};

interface SignalDetails {
  readonly host?: string;
  readonly relatedHost?: string;
  readonly rewriteRule?: string;
}

function push(
  signals: UrlRiskSignal[],
  code: UrlRiskSignalCode,
  scope: UrlRiskScope,
  details: SignalDetails = {},
): void {
  const spec = URL_RISK_SIGNAL_SPECS[code];
  signals.push({
    code,
    claim: CLAIM_BY_CODE[code],
    scope,
    severity: spec.severity,
    weight: spec.weight,
    ...details,
  });
}

function siteKey(host: NormalizedHostname): string {
  return host.registrableDomain ?? host.ascii;
}

function isTracking(host: NormalizedHostname): boolean {
  return TRACKING_REGISTRABLE_DOMAINS.has(siteKey(host));
}

function isDeepHost(host: NormalizedHostname): boolean {
  if (host.isIp) {
    return false;
  }
  const labels = host.ascii.split('.').length;
  if (labels > MAX_HOST_LABELS) {
    return true;
  }
  if (host.registrableDomain === null) {
    return false;
  }
  return labels - host.registrableDomain.split('.').length > MAX_SUBDOMAIN_LABELS;
}

function hostSignals(signals: UrlRiskSignal[], host: NormalizedHostname, scope: UrlRiskScope): void {
  if (host.isIp) {
    push(signals, 'IP_LITERAL_HOST', scope, { host: host.ascii });
  }
  if (SHORTENER_REGISTRABLE_DOMAINS.has(siteKey(host))) {
    push(signals, 'URL_SHORTENER', scope, { host: host.ascii });
  }
  if (host.ascii.split('.').some((label) => label.startsWith('xn--'))) {
    push(signals, 'PUNYCODE_HOST', scope, { host: host.ascii });
  }
  if (hasMixedScriptLabel(host.unicode)) {
    push(signals, 'MIXED_SCRIPT_HOST', scope, { host: host.ascii });
  }
  if (isDeepHost(host)) {
    push(signals, 'DEEP_SUBDOMAIN_HOST', scope, { host: host.ascii });
  }
}

/** Any explicit port is non-default: WHATWG already drops the default port of each scheme. */
function portSignal(signals: UrlRiskSignal[], url: URL, host: NormalizedHostname, scope: UrlRiskScope): void {
  if (url.port !== '') {
    push(signals, 'UNUSUAL_PORT', scope, { host: host.ascii });
  }
}

function compareWithVisible(
  signals: UrlRiskSignal[],
  visible: NormalizedHostname,
  actual: NormalizedHostname,
  scope: UrlRiskScope,
  isRewriteTarget: boolean,
): void {
  const details = { host: actual.ascii, relatedHost: visible.ascii };

  if (siteKey(visible) === siteKey(actual)) {
    if (isRewriteTarget) {
      push(signals, 'REWRITE_TARGET_MATCHES_VISIBLE', scope, details);
    }
    return;
  }

  if (isTracking(actual)) {
    push(signals, 'TRACKING_HOST_EXPECTED', scope, details);
    return;
  }

  push(signals, 'VISIBLE_DESTINATION_MISMATCH', scope, details);

  const visibleDomain = unicodeRegistrableDomain(visible) ?? visible.unicode;
  const actualDomain = unicodeRegistrableDomain(actual) ?? actual.unicode;
  if (isLookalike(visibleDomain, actualDomain)) {
    push(signals, 'LOOKALIKE_DESTINATION', scope, details);
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseEmbeddedValue(value: string | null, lookup: PublicSuffixLookup): ParsedWebUrl | null {
  if (value === null) {
    return null;
  }

  const direct = parseWebUrl(value, lookup);
  if (direct.ok) {
    return direct.value;
  }

  const decoded = safeDecode(value);
  if (decoded === value) {
    return null;
  }

  const nested = parseWebUrl(decoded, lookup);
  return nested.ok ? nested.value : null;
}

/**
 * Collects destinations embedded in `url`'s redirect parameters. `depth` is the
 * number of embedding levels already traversed: targets are collected only while
 * `depth < MAX_EMBEDDED_DEPTH`, so at most MAX_EMBEDDED_DEPTH levels are returned.
 */
function collectEmbeddedTargets(
  url: URL,
  depth: number,
  lookup: PublicSuffixLookup,
  targets: ParsedWebUrl[],
): void {
  if (depth >= MAX_EMBEDDED_DEPTH) {
    return;
  }

  let inspected = 0;
  url.searchParams.forEach((value, name) => {
    inspected += 1;
    if (inspected > MAX_QUERY_PARAMETERS || targets.length >= MAX_EMBEDDED_TARGETS) {
      return;
    }
    if (!REDIRECT_PARAMETER_NAMES.has(name.toLowerCase())) {
      return;
    }

    const target = parseEmbeddedValue(value, lookup);
    if (target === null) {
      return;
    }

    targets.push(target);
    collectEmbeddedTargets(target.url, depth + 1, lookup, targets);
  });
}

function addEmbeddedTargets(
  signals: UrlRiskSignal[],
  targets: readonly ParsedWebUrl[],
  destination: NormalizedHostname,
  destinationIsRewrite: boolean,
): void {
  for (const target of targets) {
    push(signals, 'EMBEDDED_REDIRECT_TARGET', 'embedded', { host: target.host.ascii });
    hostSignals(signals, target.host, 'embedded');
    portSignal(signals, target.url, target.host, 'embedded');

    const differs = siteKey(target.host) !== siteKey(destination);
    if (!destinationIsRewrite && !isTracking(destination) && differs) {
      push(signals, 'EMBEDDED_TARGET_DIFFERENT_DOMAIN', 'embedded', {
        host: target.host.ascii,
        relatedHost: destination.ascii,
      });
    }
  }
}

function findRewriteRule(url: URL, asciiHost: string): RewriteRule | undefined {
  return REWRITE_RULES.find(
    (rule) =>
      (asciiHost === rule.hostSuffix || asciiHost.endsWith(`.${rule.hostSuffix}`)) &&
      (rule.pathPrefix === undefined || url.pathname.startsWith(rule.pathPrefix)),
  );
}

function readField(candidate: unknown, key: 'href' | 'visibleText'): unknown {
  if (typeof candidate === 'object' && candidate !== null && key in candidate) {
    return (candidate as Record<string, unknown>)[key];
  }
  return undefined;
}

function analyzeLink(candidate: unknown, index: number, lookup: PublicSuffixLookup): LinkAssessment {
  const parsed = parseWebUrl(readField(candidate, 'href'), lookup);
  if (!parsed.ok) {
    return {
      index,
      status: 'malformed',
      malformedReason: parsed.reason,
      destinationHost: null,
      visibleHost: null,
      signals: [],
      redirectResolution: 'not_attempted',
    };
  }

  const { url, host } = parsed.value;
  const visible = visibleHostFromText(readField(candidate, 'visibleText'), lookup);
  const signals: UrlRiskSignal[] = [];

  hostSignals(signals, host, 'destination');
  portSignal(signals, url, host, 'destination');
  if (url.username !== '' || url.password !== '') {
    push(signals, 'USERINFO_IN_URL', 'destination', { host: host.ascii });
  }

  const rule = findRewriteRule(url, host.ascii);
  if (rule === undefined) {
    if (visible !== null) {
      compareWithVisible(signals, visible, host, 'destination', false);
    }
    const targets: ParsedWebUrl[] = [];
    collectEmbeddedTargets(url, 0, lookup, targets);
    addEmbeddedTargets(signals, targets, host, false);
  } else {
    push(signals, 'KNOWN_REWRITE_WRAPPER', 'destination', {
      host: host.ascii,
      rewriteRule: rule.id,
    });

    const wrapped = parseEmbeddedValue(rule.extract(url), lookup);
    if (wrapped === null) {
      push(signals, 'REWRITE_TARGET_NOT_DECODED', 'destination', {
        host: host.ascii,
        rewriteRule: rule.id,
      });
    } else {
      const targets: ParsedWebUrl[] = [wrapped];
      collectEmbeddedTargets(wrapped.url, 1, lookup, targets);
      addEmbeddedTargets(signals, targets, host, true);
      if (visible !== null) {
        compareWithVisible(signals, visible, wrapped.host, 'embedded', true);
      }
    }
  }

  return {
    index,
    status: 'analyzed',
    malformedReason: null,
    destinationHost: host.ascii,
    visibleHost: visible?.ascii ?? null,
    signals,
    redirectResolution: 'not_attempted',
  };
}

function senderSiteOf(senderDomain: string | null | undefined, lookup: PublicSuffixLookup): string | null {
  if (typeof senderDomain !== 'string') {
    return null;
  }
  const host = normalizeHostname(senderDomain, lookup);
  return host.error === undefined && host.ascii !== '' ? siteKey(host) : null;
}

function weightAgainstSender(
  signals: readonly UrlRiskSignal[],
  senderSite: string | null,
  lookup: PublicSuffixLookup,
): UrlRiskSignal[] {
  if (senderSite === null) {
    return [...signals];
  }

  return signals.map((signal) => {
    if (signal.claim !== 'observed' || signal.host === undefined) {
      return signal;
    }
    const site = siteKey(normalizeHostname(signal.host, lookup));
    if (site === senderSite) {
      return signal;
    }
    return { ...signal, weight: signal.weight + FOREIGN_SENDER_DOMAIN_WEIGHT_BONUS };
  });
}

/**
 * Analyzes up to MAX_LINKS link candidates. Each result lists its signals
 * explicitly and carries `redirectResolution: 'not_attempted'`. Non-array input
 * yields an empty batch. Items beyond MAX_LINKS are counted in `omitted`.
 */
export function assessUrlRisk(
  links: readonly LinkCandidate[],
  lookup: PublicSuffixLookup,
  options: UrlRiskOptions = {},
): UrlRiskBatch {
  const list: readonly unknown[] = Array.isArray(links) ? links : [];
  const senderSite = senderSiteOf(options.senderDomain, lookup);
  const analyzed = list.slice(0, MAX_LINKS).map((candidate, index) => {
    const assessment = analyzeLink(candidate, index, lookup);
    return { ...assessment, signals: weightAgainstSender(assessment.signals, senderSite, lookup) };
  });
  const omitted = Math.max(0, list.length - MAX_LINKS);

  return { links: analyzed, truncated: omitted > 0, omitted };
}
