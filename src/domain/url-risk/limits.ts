/**
 * Input and traversal bounds for static URL risk analysis. Every value caps
 * work done per call so a hostile message cannot force unbounded parsing.
 */

/** Maximum number of link candidates analyzed per call. Extra items are counted as omitted. */
export const MAX_LINKS = 200;

/** Maximum length of a raw `href` string accepted before URL parsing. */
export const MAX_HREF_LENGTH = 2048;

/** Visible texts longer than this are treated as prose and produce no visible destination. */
export const MAX_VISIBLE_TEXT_LENGTH = 300;

/** Query parameters inspected per URL when looking for embedded destinations. */
export const MAX_QUERY_PARAMETERS = 50;

/**
 * Levels of destinations embedded inside destinations that are collected. A
 * level-1 target is a URL found in the link's own query; level 2 is a URL found
 * inside that target. Anything deeper is not collected.
 */
export const MAX_EMBEDDED_DEPTH = 2;

/** Labels before the registrable domain above which a host is flagged as a deep subdomain. */
export const MAX_SUBDOMAIN_LABELS = 3;

/** Total labels of a hostname above which it is flagged, regardless of its registrable domain. */
export const MAX_HOST_LABELS = 8;

/** Maximum number of embedded destinations collected per link. */
export const MAX_EMBEDDED_TARGETS = 10;

/** Maximum length of an ASCII hostname, per RFC 1035. */
export const MAX_HOSTNAME_LENGTH = 253;

/** Maximum edit distance between two registrable domains to flag a lookalike. */
export const LOOKALIKE_MAX_DISTANCE = 2;

/** Minimum length of the first label for a lookalike comparison, to avoid short-name noise. */
export const LOOKALIKE_MIN_LABEL_LENGTH = 5;
