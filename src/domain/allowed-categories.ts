/**
 * Lists of allowed values for AI response validation.
 *
 * All categories, priorities, actions and risks are
 * validated against these lists before applying tags.
 *
 * Values match the English classification prompt.
 */

export const ALLOWED_CATEGORIES: readonly string[] = [
  'urgent',
  'work',
  'financial',
  'client',
  'personal',
  'newsletter',
  'advertisement',
  'billing',
  'invoice',
  'support',
  'schedule',
  'needs_reply',
  'low_priority',
  'suspicious',
] as const;

export const ALLOWED_PRIORITIES: readonly string[] = [
  'high',
  'medium',
  'low',
] as const;

export const ALLOWED_ACTIONS: readonly string[] = [
  'reply',
  'review',
  'archive',
  'pay',
  'schedule',
  'ignore',
  'none',
] as const;

export const ALLOWED_RISKS: readonly string[] = [
  'normal',
  'suspicious',
  'possible_phishing',
] as const;
