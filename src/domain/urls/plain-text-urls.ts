/**
 * Plain-text URL extraction.
 *
 * Finds `http://` and `https://` URLs in text. Candidates are only validated
 * with the WHATWG `URL` parser, which is pure string parsing: nothing is
 * expanded, resolved, fetched or rendered. URL shorteners are identified
 * later by hostname only.
 */

/** Maximum number of distinct URLs returned per call. */
export const MAX_PLAIN_TEXT_URLS = 200;

export interface PlainTextUrlExtraction {
  readonly urls: string[];
  /** True when more than MAX_PLAIN_TEXT_URLS distinct URLs were found. */
  readonly truncated: boolean;
}

const URL_CANDIDATE_PATTERN = /https?:\/\/[^\s<>"'\u0000-\u001F\u007F]+/gi;

const TRAILING_PUNCTUATION: ReadonlySet<string> = new Set(['.', ',', ';', ':', '!', '?']);

const CLOSING_TO_OPENING: ReadonlyMap<string, string> = new Map([
  [')', '('],
  [']', '['],
  ['}', '{'],
]);

function countOccurrences(text: string, char: string): number {
  return text.split(char).length - 1;
}

/**
 * Removes trailing sentence punctuation. A closing bracket is removed only
 * when it has no matching opener inside the candidate, so that URLs such as
 * `https://example.com/a_(b)` keep their balanced parentheses.
 */
function trimTrailingPunctuation(candidate: string): string {
  let end = candidate.length;

  while (end > 0) {
    const last = candidate.charAt(end - 1);

    if (TRAILING_PUNCTUATION.has(last)) {
      end -= 1;
      continue;
    }

    const opener = CLOSING_TO_OPENING.get(last);
    if (opener !== undefined) {
      const body = candidate.slice(0, end);
      if (countOccurrences(body, last) > countOccurrences(body, opener)) {
        end -= 1;
        continue;
      }
    }

    break;
  }

  return candidate.slice(0, end);
}

function isWebUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * Extracts distinct http/https URLs from plain text, in order of appearance.
 * Trailing punctuation is stripped and the returned strings are not
 * normalized.
 */
export function extractPlainTextUrls(text: string): PlainTextUrlExtraction {
  const urls: string[] = [];
  const seen = new Set<string>();
  let truncated = false;

  for (const match of text.matchAll(URL_CANDIDATE_PATTERN)) {
    const url = trimTrailingPunctuation(match[0]);
    if (seen.has(url) || !isWebUrl(url)) {
      continue;
    }

    seen.add(url);

    if (urls.length >= MAX_PLAIN_TEXT_URLS) {
      truncated = true;
      break;
    }

    urls.push(url);
  }

  return { urls, truncated };
}
