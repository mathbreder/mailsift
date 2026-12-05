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

/** Nesting depth for destinations embedded inside destinations. */
export const MAX_EMBEDDED_DEPTH = 2;

/** Maximum number of embedded destinations collected per link. */
export const MAX_EMBEDDED_TARGETS = 10;

/** Maximum length of an ASCII hostname, per RFC 1035. */
export const MAX_HOSTNAME_LENGTH = 253;

/** Maximum edit distance between two registrable domains to flag a lookalike. */
export const LOOKALIKE_MAX_DISTANCE = 2;

/** Minimum length of the first label for a lookalike comparison, to avoid short-name noise. */
export const LOOKALIKE_MIN_LABEL_LENGTH = 5;
