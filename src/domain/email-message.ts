/**
 * Clean representation of an email for processing.
 *
 * This is the domain entity — it contains only the data
 * relevant for classification, regardless of how it was
 * obtained (Thunderbird, API, etc.).
 */

export interface EmailMessage {
  /** Unique identifier in Thunderbird */
  readonly id: number;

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
}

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
