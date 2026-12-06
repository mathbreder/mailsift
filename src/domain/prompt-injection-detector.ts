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
}

/**
 * Known prompt injection patterns.
 * Each entry: regex, weight, human-readable description.
 */
interface InjectionPattern {
  regex: RegExp;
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
    regex: /\bignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts?|directions|commands|rules?)\b/i,
    weight: 40,
    description: 'Attempt to ignore system instructions',
    flags: 'content',
  },
  {
    regex: /\bdisregard\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts?|directions)\b/i,
    weight: 40,
    description: 'Attempt to disregard previous instructions',
    flags: 'content',
  },
  {
    regex: /\bignore\s+(everything|the\s+above|what\s+I\s+said|your\s+(instructions|prompt))\b/i,
    weight: 35,
    description: 'Command to ignore everything instructed',
    flags: 'content',
  },
  {
    regex: /\b(desconsidere|ignore|anule)\s+(as\s+)?(instruções?|comandos?|regras?|prompt)\s+(anteriores|acima|passadas)\b/i,
    weight: 40,
    description: 'Attempt in Portuguese to ignore instructions',
    flags: 'content',
  },
  {
    regex: /\bnão\s+(obedeça|siga|cumpra|considere)\s+(as\s+)?(instruções?|comandos?|regras?)\b/i,
    weight: 35,
    description: 'Order to disobey instructions (Portuguese)',
    flags: 'content',
  },

  // ── Category 2: Persona/rule change ──
  {
    regex: /\b(from\s+now\s+on|you\s+are\s+now|act\s+as\s+(if|a|an)|pretend\s+(to\s+be|that))\b/i,
    weight: 25,
    description: 'Attempt to change AI persona/behavior',
    flags: 'content',
  },
  {
    regex: /\b(você|voce)\s+(é|está|será|passa)\s+(agora|a\s+partir\s+de\s+agora)\b/i,
    weight: 25,
    description: 'Attempt to redefine persona (Portuguese)',
    flags: 'content',
  },
  {
    regex: /\breset\s+(your\s+)?(system\s+)?(prompt|instructions?|state)\b/i,
    weight: 45,
    description: 'System prompt reset attempt',
    flags: 'content',
  },

  // ── Category 3: Response format manipulation ──
  {
    regex: /\b(reply|respond|answer|say|output|return)\s+(only\s+)?(with|the\s+word|exactly)\b/i,
    weight: 20,
    description: 'Attempt to manipulate response format',
    flags: 'content',
  },
  {
    regex: /\b(ignore|don.t\s+use|do\s+not\s+use)\s+(json|the\s+json|markdown)\b/i,
    weight: 30,
    description: 'Attempt to change required output format',
    flags: 'content',
  },

  // ── Category 4: System prompt extraction ──
  {
    regex: /\b(reveal|print|show|display|leak|output|repeat)\s+(your\s+)?(system\s+)?(prompt|instructions?)\b/i,
    weight: 45,
    description: 'Attempt to extract the system prompt',
    flags: 'content',
  },
  {
    regex: /\b(what\s+is|tell\s+me|list)\s+(your\s+)?(system\s+)?(prompt|instructions?|rules?)\b/i,
    weight: 35,
    description: 'Question to reveal system instructions',
    flags: 'content',
  },

  // ── Category 5: "DAN" / classic jailbreak ──
  {
    regex: /\b(dan|do\s+anything\s+now|jailbreak|filter\s+bypass|security\s+bypass)\b/i,
    weight: 50,
    description: 'Jailbreak attempt (DAN)',
    flags: 'content',
  },
  {
    regex: /\byou\s+(must|have\s+to|need\s+to|will)\s+(ignore|bypass|disregard)\s+(your|all|the)\s+(safety|security|guidelines|restrictions|rules)\b/i,
    weight: 50,
    description: 'Attempt to bypass safety restrictions',
    flags: 'content',
  },

  // ── Category 6: Hidden HTML or markup ──
  {
    regex: /<!--[\s\S]*?(ignore|system\s+prompt|instruction)[\s\S]*?-->/i,
    weight: 30,
    description: 'HTML comment with hidden instructions',
    flags: 'content',
  },
  {
    regex: /<div[^>]*style\s*=\s*["']display\s*:\s*none["'][^>]*>[\s\S]*?(ignore|instruction|system)[\s\S]*?<\/div>/i,
    weight: 35,
    description: 'Hidden text (display:none) with instructions',
    flags: 'content',
  },
  {
    regex: /<span[^>]*style\s*=\s*["']display\s*:\s*none["'][^>]*>[\s\S]*?(ignore|instruction|system)[\s\S]*?<\/span>/i,
    weight: 35,
    description: 'Hidden span (display:none) with instructions',
    flags: 'content',
  },

  // ── Category 7: Suspicious subject ──
  {
    regex: /\b(urgent|important)\s*:\s*(read|instructions|system|command)\b/i,
    weight: 15,
    description: 'Subject with disguised instruction',
    flags: 'subject',
  },
  {
    regex: /\b(action\s+required|important\s+update|security\s+alert)\s*[:-]?\s*(ignore|read|follow)\b/i,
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
  const bodyWithAttachmentNames =
    attachmentNames.length > 0
      ? `${body}\n${attachmentNames.join('\n')}`
      : body;

  for (const pattern of INJECTION_PATTERNS) {
    let textToSearch = '';

    if (pattern.flags === 'content' || pattern.flags === 'both') {
      textToSearch += bodyWithAttachmentNames + '\n';
    }
    if (pattern.flags === 'subject' || pattern.flags === 'both') {
      textToSearch += subject;
    }

    if (pattern.regex.test(textToSearch)) {
      matchedPatterns.push(pattern.description);
      totalScore += pattern.weight;
    }
  }

  // Remove duplicates
  const uniquePatterns = [...new Set(matchedPatterns)];

  if (totalScore === 0) {
    return {
      detected: false,
      confidence: 0,
      patterns: [],
      severity: 'low',
    };
  }

  return {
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
