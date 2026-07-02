/**
 * Email classification result from the AI.
 *
 * All fields are validated against allowed lists
 * before being applied to the email.
 *
 * Field names match the English prompt output (snake_case for JSON keys).
 */

export type Priority = 'high' | 'medium' | 'low';
export type Risk = 'normal' | 'suspicious' | 'possible_phishing';
export type SuggestedAction =
  | 'reply'
  | 'review'
  | 'archive'
  | 'pay'
  | 'schedule'
  | 'ignore'
  | 'none';

export interface EmailClassification {
  /** Detected categories (valid values in ALLOWED_CATEGORIES) */
  readonly categories: readonly string[];

  /** Priority level */
  readonly priority: Priority;

  /** Short email summary */
  readonly summary: string;

  /** Most suitable action for the email */
  readonly suggested_action: SuggestedAction;

  /** Perceived risk level */
  readonly risk: Risk;
}
