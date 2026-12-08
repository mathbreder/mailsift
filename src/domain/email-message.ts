/**
 * Clean representation of an email for processing.
 *
 * This is the domain entity — it contains only the data
 * relevant for classification, regardless of how it was
 * obtained (Thunderbird, API, etc.).
 */

export interface EmailMessage {
  /** Unique identifier in Thunderbird (stable only within the current session). */
  readonly id: number;

  /**
   * The RFC 822 `Message-ID` header — a stable identity across sessions,
   * used as the key for the automatic-analysis state/queue (see
   * `src/infrastructure/scheduling/`).
   */
  readonly headerMessageId: string;

  /** The Thunderbird account this email belongs to. */
  readonly accountId: string;

  /** The folder path this email currently lives in. */
  readonly folderPath: string;

  /** Email subject */
  readonly subject: string;

  /** Sender (author) */
  readonly sender: string;

  /** List of recipients */
  readonly recipients: readonly string[];

  /** Date received/sent */
  readonly date: Date;

  /**
   * Text body of the email.
   * - Plain text preferred.
   * - HTML is converted to plain text.
   * - Limited to CHARACTER_LIMIT characters.
   * - Attachments are NOT included.
   */
  readonly textBody: string;

  /**
   * Attachment file names only — their content is NEVER read or opened
   * (attachments can be malicious). Given to the AI purely as metadata
   * for context (e.g. "invoice.pdf" hints at a billing email).
   */
  readonly attachmentNames: readonly string[];

  /**
   * Links found in the HTML body, as (visible text, real href) pairs.
   * Extracted before HTML is stripped to plain text. NEVER followed,
   * fetched, or loaded — only the strings are inspected.
   */
  readonly links: readonly { text: string; href: string }[];

  /** Form submission targets found in inertly parsed HTML. Never submitted. */
  readonly formActions?: readonly string[];

  /** Whether inert HTML contains one or more password input fields. */
  readonly hasPasswordField?: boolean;

  /** Number of password input fields found in inertly parsed HTML. */
  readonly passwordFieldCount?: number;

  /** Bounded HTTP(S) URLs extracted from the plain-text body. Never followed. */
  readonly plainTextUrls?: readonly string[];

  /**
   * Raw `Authentication-Results` header values, as received. Only the
   * security analysis reads them, and only from trusted servers.
   */
  readonly authenticationResults: readonly string[];

  /** The `Reply-To` header, if present. */
  readonly replyTo?: string;

  /**
   * Plain-text body for the deterministic security analysis only. Bounded by
   * SECURITY_BODY_LIMIT, which is larger than the AI budget, so the analysis
   * sees more of the message. Never sent to the AI, which uses `textBody`.
   * Absent on messages built without the security extraction.
   */
  readonly securityBodyText?: string;

  /**
   * Outcome of the text extraction. Set by the Thunderbird reader on every
   * successful read. Absent on messages built without the reader.
   */
  readonly textStatus?: EmailTextStatus;

  /** Bounded extraction metadata used to distinguish risk from inspection coverage. */
  readonly contentCoverage?: { text: 'analyzed' | 'truncated' | 'absent' | 'malformed'; html: 'analyzed' | 'truncated' | 'absent'; mime: 'analyzed' | 'truncated' | 'malformed' };
}

/**
 * How the text body was obtained.
 * - `available`: text was extracted and fully kept within the limits.
 * - `absent`: the message has no text to extract (for example an image-only
 *   HTML body or an attachment-only message).
 * - `truncated`: text was extracted but cut by a limit, or the HTML input was
 *   cut before parsing.
 * - `malformed`: the MIME structure is invalid and no text could be recovered.
 */
export type EmailTextStatus = 'available' | 'absent' | 'truncated' | 'malformed';

/** Inputs needed to derive `EmailTextStatus` from an extraction. */
export interface TextExtractionState {
  /** Extracted text, before any limit is applied. */
  readonly text: string;
  /** True when the HTML input was cut before parsing. */
  readonly htmlInputTruncated: boolean;
  /** True when the MIME tree is structurally invalid. */
  readonly mimeMalformed: boolean;
}

/**
 * Derives the text status. Text recovered from a malformed tree is reported
 * as `available` or `truncated`; `malformed` applies only when no text is
 * recovered.
 */
export function resolveTextStatus(state: TextExtractionState): EmailTextStatus {
  if (state.text.trim().length === 0) {
    return state.mimeMalformed ? 'malformed' : 'absent';
  }
  if (state.htmlInputTruncated || state.text.length > SECURITY_BODY_LIMIT) {
    return 'truncated';
  }
  return 'available';
}

/** Maximum number of attachment names forwarded to the AI. */
export const MAX_ATTACHMENT_NAMES = 20;

/** Maximum length of a single attachment name forwarded to the AI. */
export const ATTACHMENT_NAME_LIMIT = 200;

/**
 * Maximum character count for the body sent to the AI.
 */
export const CHARACTER_LIMIT = 6_000;

/**
 * Truncates the body to the maximum limit, preserving the beginning.
 */
export function truncateBody(body: string): string {
  if (body.length <= CHARACTER_LIMIT) return body;
  return body.slice(0, CHARACTER_LIMIT - 3) + '...';
}

/**
 * Maximum character count for the body given to the deterministic security
 * analysis. Separate from CHARACTER_LIMIT, which bounds the AI prompt.
 */
export const SECURITY_BODY_LIMIT = 20_000;

/**
 * Truncates the body for the security analysis to SECURITY_BODY_LIMIT,
 * preserving the beginning. Does not affect truncateBody or CHARACTER_LIMIT.
 */
export function truncateSecurityBody(body: string): string {
  if (body.length <= SECURITY_BODY_LIMIT) return body;
  return body.slice(0, SECURITY_BODY_LIMIT - 3) + '...';
}
