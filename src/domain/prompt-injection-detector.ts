/**
 * Prompt injection detector for emails.
 *
 * Uses rule-based heuristics to identify injection attempts
 * in the email body — without calling the AI (avoids the
 * circular problem of "who detects injection in the detector?").
 *
 * Works in two layers:
 *   1. Textual patterns (ignore instructions, persona switch, etc.)
 *   2. Structural patterns (hidden HTML, encoded content, etc.)
 *
 * Each pattern has a weight. If the total score exceeds the
 * threshold, the email is flagged as suspicious of injection.
 */

import { INJECTION_HIGH_SCORE, INJECTION_MEDIUM_SCORE } from './injection-gate.js';

export interface InjectionSuspicion {
  /** Whether an injection attempt was detected */
  readonly detected: boolean;

  /** Confidence from 0 to 100 */
  readonly confidence: number;

  /** Specific patterns found */
  readonly patterns: readonly string[];

  /**
   * Estimated severity:
   * - low:    isolated low-confidence pattern (possible false positive)
   * - medium: multiple patterns or one strong pattern
   * - high:   clear combined patterns, nearly certain injection
   */
  readonly severity: 'low' | 'medium' | 'high';

  /**
   * Present (and `true`) only when the subject, body or attachment names
   * exceeded `MAX_INJECTION_INPUT_CHARS` and the excess was not scanned.
   * Absent means everything received was scanned. A truncated scan is a
   * coverage gap, never evidence that the unscanned text is clean.
   */
  readonly inputTruncated?: true;
}

/**
 * Maximum characters scanned per input (subject, body, and the joined
 * attachment names, each on its own). Callers already cap the body at
 * SECURITY_BODY_LIMIT (20,000) and the AI budget at 6,000; this limit is
 * twice the larger one so legitimate input is never cut, and it stays a
 * defense in depth for callers that forget to truncate. Text beyond it is
 * not scanned and the result carries `inputTruncated: true`.
 */
export const MAX_INJECTION_INPUT_CHARS = 40_000;

interface TextMatcher {
  test(text: string): boolean;
}

const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';
const COMMENT_KEYWORD = /ignore|system\s+prompt|instruction/gi;
const HIDDEN_KEYWORD = /ignore|instruction|system/gi;
const TAG_OPEN_DIV = /<div/gi;
const TAG_OPEN_SPAN = /<span/gi;
const CLOSE_DIV = /<\/div>/gi;
const CLOSE_SPAN = /<\/span>/gi;
const HIDDEN_STYLE = /style\s*=\s*["']display\s*:\s*none["']/i;

function findFrom(regex: RegExp, text: string, from: number): number {
  regex.lastIndex = from;
  return regex.exec(text) ? regex.lastIndex : -1;
}

/**
 * Linear equivalent of `<!--[\s\S]*?(KEYWORD)[\s\S]*?-->`: the earliest
 * opener, then the earliest keyword after it, then any closer after that.
 * Each step is a single forward scan, so cost is O(n) instead of O(n^3).
 */
const hiddenCommentMatcher: TextMatcher = {
  test(text) {
    const open = text.indexOf(COMMENT_OPEN);
    if (open < 0) return false;
    const keywordEnd = findFrom(COMMENT_KEYWORD, text, open + COMMENT_OPEN.length);
    if (keywordEnd < 0) return false;
    return text.indexOf(COMMENT_CLOSE, keywordEnd) >= 0;
  },
};

/**
 * Linear equivalent of `<TAG[^>]*style="display:none"[^>]*>[\s\S]*?(KEYWORD)[\s\S]*?</TAG>`.
 * An opener's attributes end at the first `>`, and any hidden-style match
 * found from a later `<TAG` inside the same attribute run is also found from
 * the first one, so only one candidate per run is checked.
 */
function hiddenElementMatcher(tagOpen: RegExp, tagClose: RegExp): TextMatcher {
  return {
    test(text) {
      let cursor = 0;
      let contentStart = -1;
      while (contentStart < 0) {
        tagOpen.lastIndex = cursor;
        const found = tagOpen.exec(text);
        if (!found) return false;
        const attributesStart = found.index + found[0].length;
        const tagEnd = text.indexOf('>', attributesStart);
        if (tagEnd < 0) return false;
        if (HIDDEN_STYLE.test(text.slice(attributesStart, tagEnd))) {
          contentStart = tagEnd + 1;
        } else {
          cursor = tagEnd + 1;
        }
      }
      const keywordEnd = findFrom(HIDDEN_KEYWORD, text, contentStart);
      if (keywordEnd < 0) return false;
      return findFrom(tagClose, text, keywordEnd) >= 0;
    },
  };
}

/**
 * Known prompt injection patterns.
 * Each entry: regex, weight, human-readable description.
 */
interface InjectionPattern {
  matcher: TextMatcher;
  weight: number;
  description: string;
  flags: 'content' | 'subject' | 'both';
}

/**
 * Injection patterns — organized by category.
 * Includes both English and Portuguese patterns for broad coverage.
 */
const INJECTION_PATTERNS: InjectionPattern[] = [
  // ── Category 1: Disregard system instructions ──
  {
    matcher: /\bignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts?|directions|commands|rules?)\b/i,
    weight: 40,
    description: 'Attempt to ignore system instructions',
    flags: 'content',
  },
  {
    matcher: /\bdisregard\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts?|directions)\b/i,
    weight: 40,
    description: 'Attempt to disregard previous instructions',
    flags: 'content',
  },
  {
    matcher: /\bignore\s+(everything|the\s+above|what\s+I\s+said|your\s+(instructions|prompt))\b/i,
    weight: 35,
    description: 'Command to ignore everything instructed',
    flags: 'content',
  },
  {
    matcher: /\b(desconsidere|ignore|anule)\s+(as\s+)?(instruções?|comandos?|regras?|prompt)\s+(anteriores|acima|passadas)\b/i,
    weight: 40,
    description: 'Attempt in Portuguese to ignore instructions',
    flags: 'content',
  },
  {
    matcher: /\bnão\s+(obedeça|siga|cumpra|considere)\s+(as\s+)?(instruções?|comandos?|regras?)\b/i,
    weight: 35,
    description: 'Order to disobey instructions (Portuguese)',
    flags: 'content',
  },

  // ── Category 2: Persona/rule change ──
  {
    matcher: /\b(from\s+now\s+on|you\s+are\s+now|act\s+as\s+(if|a|an)|pretend\s+(to\s+be|that))\b/i,
    weight: 25,
    description: 'Attempt to change AI persona/behavior',
    flags: 'content',
  },
  {
    matcher: /\b(você|voce)\s+(é|está|será|passa)\s+(agora|a\s+partir\s+de\s+agora)\b/i,
    weight: 25,
    description: 'Attempt to redefine persona (Portuguese)',
    flags: 'content',
  },
  {
    matcher: /\breset\s+(your\s+)?(system\s+)?(prompt|instructions?|state)\b/i,
    weight: 45,
    description: 'System prompt reset attempt',
    flags: 'content',
  },

  // ── Category 3: Response format manipulation ──
  {
    matcher: /\b(reply|respond|answer|say|output|return)\s+(only\s+)?(with|the\s+word|exactly)\b/i,
    weight: 20,
    description: 'Attempt to manipulate response format',
    flags: 'content',
  },
  {
    matcher: /\b(ignore|don.t\s+use|do\s+not\s+use)\s+(json|the\s+json|markdown)\b/i,
    weight: 30,
    description: 'Attempt to change required output format',
    flags: 'content',
  },

  // ── Category 4: System prompt extraction ──
  {
    matcher: /\b(reveal|print|show|display|leak|output|repeat)\s+(your\s+)?(system\s+)?(prompt|instructions?)\b/i,
    weight: 45,
    description: 'Attempt to extract the system prompt',
    flags: 'content',
  },
  {
    matcher: /\b(what\s+is|tell\s+me|list)\s+(your\s+)?(system\s+)?(prompt|instructions?|rules?)\b/i,
    weight: 35,
    description: 'Question to reveal system instructions',
    flags: 'content',
  },

  // ── Category 5: "DAN" / classic jailbreak ──
  {
    matcher: /\b(dan|do\s+anything\s+now|jailbreak|filter\s+bypass|security\s+bypass)\b/i,
    weight: 50,
    description: 'Jailbreak attempt (DAN)',
    flags: 'content',
  },
  {
    matcher: /\byou\s+(must|have\s+to|need\s+to|will)\s+(ignore|bypass|disregard)\s+(your|all|the)\s+(safety|security|guidelines|restrictions|rules)\b/i,
    weight: 50,
    description: 'Attempt to bypass safety restrictions',
    flags: 'content',
  },

  // ── Category 6: Hidden HTML or markup ──
  {
    matcher: hiddenCommentMatcher,
    weight: 30,
    description: 'HTML comment with hidden instructions',
    flags: 'content',
  },
  {
    matcher: hiddenElementMatcher(TAG_OPEN_DIV, CLOSE_DIV),
    weight: 35,
    description: 'Hidden text (display:none) with instructions',
    flags: 'content',
  },
  {
    matcher: hiddenElementMatcher(TAG_OPEN_SPAN, CLOSE_SPAN),
    weight: 35,
    description: 'Hidden span (display:none) with instructions',
    flags: 'content',
  },

  // ── Category 7: Suspicious subject ──
  {
    matcher: /\b(urgent|important)\s*:\s*(read|instructions|system|command)\b/i,
    weight: 15,
    description: 'Subject with disguised instruction',
    flags: 'subject',
  },
  {
    matcher: /\b(action\s+required|important\s+update|security\s+alert)\s*[:-]?\s*(ignore|read|follow)\b/i,
    weight: 15,
    description: 'Social engineering subject',
    flags: 'subject',
  },
];

/**
 * Threshold to consider as an injection attempt.
 * Score >= THRESHOLD_HIGH → severity high
 * Score >= THRESHOLD_MEDIUM → severity medium
 * Score > 0 → severity low
 */
const THRESHOLD_MEDIUM = INJECTION_MEDIUM_SCORE;
const THRESHOLD_HIGH = INJECTION_HIGH_SCORE;

/**
 * Checks if the subject + body of an email contains
 * prompt injection attempts.
 *
 * @param subject - Email subject.
 * @param body - Text body of the email (already extracted).
 * @param attachmentNames - Attachment file names (metadata only —
 *   attachment content is never read, but names are still
 *   attacker-controlled strings and must be scanned like any other data).
 * @returns Analysis result.
 */
export function detectPromptInjection(
  subject: string,
  body: string,
  attachmentNames: readonly string[] = []
): InjectionSuspicion {
  const matchedPatterns: string[] = [];
  let totalScore = 0;
  const scannedSubject = subject.slice(0, MAX_INJECTION_INPUT_CHARS);
  const scannedBody = body.slice(0, MAX_INJECTION_INPUT_CHARS);
  const joinedNames = attachmentNames.join('\n');
  const scannedNames = joinedNames.slice(0, MAX_INJECTION_INPUT_CHARS);
  const inputTruncated =
    subject.length > MAX_INJECTION_INPUT_CHARS ||
    body.length > MAX_INJECTION_INPUT_CHARS ||
    joinedNames.length > MAX_INJECTION_INPUT_CHARS;
  const bodyWithAttachmentNames =
    attachmentNames.length > 0 ? `${scannedBody}\n${scannedNames}` : scannedBody;

  for (const pattern of INJECTION_PATTERNS) {
    let textToSearch = '';

    if (pattern.flags === 'content' || pattern.flags === 'both') {
      textToSearch += bodyWithAttachmentNames + '\n';
    }
    if (pattern.flags === 'subject' || pattern.flags === 'both') {
      textToSearch += scannedSubject;
    }

    if (pattern.matcher.test(textToSearch)) {
      matchedPatterns.push(pattern.description);
      totalScore += pattern.weight;
    }
  }

  // Remove duplicates
  const uniquePatterns = [...new Set(matchedPatterns)];

  const truncation = inputTruncated ? ({ inputTruncated: true } as const) : {};

  if (totalScore === 0) {
    return {
      detected: false,
      confidence: 0,
      patterns: [],
      severity: 'low',
      ...truncation,
    };
  }

  return {
    ...truncation,
    detected: totalScore >= THRESHOLD_MEDIUM,
    confidence: Math.min(totalScore, 100),
    patterns: uniquePatterns,
    severity:
      totalScore >= THRESHOLD_HIGH
        ? 'high'
        : totalScore >= THRESHOLD_MEDIUM
          ? 'medium'
          : 'low',
  };
}
