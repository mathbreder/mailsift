/**
 * Reference lists for static URL analysis. These are product decisions, not
 * an authoritative feed: they are small, hand-reviewed, and matched on the
 * registrable domain (or on the host suffix for rewrite services). Changing
 * them changes the signals; the wiki page `docs/wiki/domain/url-risk.md` lists
 * the review rules.
 *
 * Sources: widely documented public service names for URL shorteners,
 * email-marketing click trackers, and the public documentation of each
 * rewriting service's URL format. Formats were not validated against the live
 * services.
 */

export interface RewriteRule {
  readonly id: string;
  /** Matches the host itself or any subdomain of it. */
  readonly hostSuffix: string;
  /** When set, the URL path must start with this prefix. */
  readonly pathPrefix?: string;
  /** Returns the raw wrapped destination, or null when it cannot be decoded statically. */
  readonly extract: (url: URL) => string | null;
}

/**
 * Registrable domains of well-known public URL shorteners. A shortened link
 * hides its destination until it is resolved, which is why it is a signal.
 */
export const SHORTENER_REGISTRABLE_DOMAINS: ReadonlySet<string> = new Set([
  'bit.ly',
  'buff.ly',
  'cutt.ly',
  'goo.gl',
  'is.gd',
  'lnkd.in',
  'ow.ly',
  'rb.gy',
  'rebrand.ly',
  's.id',
  'shorturl.at',
  't.co',
  'tiny.cc',
  'tinyurl.com',
  'tr.im',
  'v.gd',
]);

/**
 * Registrable domains of email-marketing click trackers. A visible-text
 * mismatch toward these hosts is an expected pattern, not a mismatch signal.
 */
export const TRACKING_REGISTRABLE_DOMAINS: ReadonlySet<string> = new Set([
  'awstrack.me',
  'hubspotlinks.com',
  'list-manage.com',
  'mandrillapp.com',
  'sendgrid.net',
]);

/**
 * Query parameter names that commonly carry a redirect destination. Matched
 * case-insensitively. A value is an embedded destination only when it parses as
 * an http(s) URL, so a name in this list alone produces no signal.
 */
export const REDIRECT_PARAMETER_NAMES: ReadonlySet<string> = new Set([
  'continue',
  'dest',
  'destination',
  'goto',
  'link',
  'next',
  'out',
  'q',
  'redirect',
  'redirect_uri',
  'redirecturl',
  'return',
  'returnurl',
  'target',
  'to',
  'u',
  'url',
]);

function decodeOnce(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const PROOFPOINT_V3_PREFIX = '/v3/__';
const PROOFPOINT_V3_SUFFIX = '__;';

/**
 * Known rewrite wrappers, in matching order. A link that matches one of these
 * is a rewritten link, and the wrapped destination is compared with the
 * visible text when it can be extracted. Nothing here fetches the wrapper.
 *
 * Proofpoint v2 encodes `%` as `-` and `/` as `_` in the `u` parameter. The
 * `-` and `_` replacements are applied before percent-decoding.
 */
export const REWRITE_RULES: readonly RewriteRule[] = [
  {
    id: 'microsoft-safe-links',
    hostSuffix: 'safelinks.protection.outlook.com',
    extract: (url) => url.searchParams.get('url'),
  },
  {
    id: 'proofpoint-url-defense-v2',
    hostSuffix: 'urldefense.proofpoint.com',
    pathPrefix: '/v2/url',
    extract: (url) => {
      const encoded = url.searchParams.get('u');
      return encoded === null ? null : decodeOnce(encoded.split('-').join('%').split('_').join('/'));
    },
  },
  {
    id: 'proofpoint-url-defense-v3',
    hostSuffix: 'urldefense.com',
    pathPrefix: PROOFPOINT_V3_PREFIX,
    extract: (url) => {
      const body = url.pathname.slice(PROOFPOINT_V3_PREFIX.length);
      const end = body.indexOf(PROOFPOINT_V3_SUFFIX);
      return end <= 0 ? null : decodeOnce(body.slice(0, end));
    },
  },
  {
    id: 'google-url-redirect',
    hostSuffix: 'google.com',
    pathPrefix: '/url',
    extract: (url) => url.searchParams.get('q') ?? url.searchParams.get('url'),
  },
  {
    id: 'barracuda-link-protect',
    hostSuffix: 'linkprotect.cudasvc.com',
    extract: (url) => url.searchParams.get('a'),
  },
  {
    id: 'mimecast-protect',
    hostSuffix: 'protect.mimecast.com',
    extract: () => null,
  },
];
