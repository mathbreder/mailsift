import { Result, ok, fail } from '../../shared/result.js';
import { logger } from '../../shared/logger.js';
import type { EmailClassification } from '../../domain/email-classification.js';
import type { SecurityVerdict } from '../../domain/security-verdict.js';

const log = logger.scoped('thunderbird');

/**
 * Maps categories to Thunderbird tag keys.
 *
 * Keys must be lowercase: `browser.messages.tags.create()` silently
 * normalizes the key to lowercase, so a mixed-case key here would never
 * match `existingTags` on subsequent runs and would be silently dropped
 * by `messages.update()` (Thunderbird ignores unknown tag keys instead
 * of erroring).
 */
export const CATEGORY_TO_TAG_KEY: Record<string, string> = {
  urgent: 'ai_urgent',
  work: 'ai_work',
  financial: 'ai_financial',
  client: 'ai_client',
  personal: 'ai_personal',
  newsletter: 'ai_newsletter',
  advertisement: 'ai_advertisement',
  billing: 'ai_billing',
  invoice: 'ai_invoice',
  support: 'ai_support',
  schedule: 'ai_schedule',
  needs_reply: 'ai_needs_reply',
  low_priority: 'ai_low_priority',
  suspicious: 'ai_suspicious',
};

/**
 * Maps priority to tag key.
 */
export const PRIORITY_TO_TAG_KEY: Record<string, string> = {
  high: 'ai_priority_high',
  medium: 'ai_priority_medium',
  low: 'ai_priority_low',
};

/**
 * Maps risk to additional tag key.
 */
export const RISK_TO_TAG_KEY: Record<string, string> = {
  possible_phishing: 'ai_possible_phishing',
};

/**
 * Maps a security verdict's classification (see
 * `src/domain/security-verdict.ts`) to its tag key. A separate
 * dimension from the organizational category/priority/risk tags above
 * — see ORGANIZATIONAL_TAG_KEYS/SECURITY_TAG_KEYS below for why they
 * must never be cleared by the same operation.
 */
export const SECURITY_CLASSIFICATION_TO_TAG_KEY: Record<string, string> = {
  trusted: 'ai_security_trusted',
  probably_safe: 'ai_security_probably_safe',
  suspicious: 'ai_security_suspicious',
  possible_phishing: 'ai_security_possible_phishing',
  spam: 'ai_security_spam',
  needs_manual_review: 'ai_security_needs_review',
};

/**
 * Definitions for all AI tags with color and display name — both the
 * organizational dimension (categories/priority/risk) and the security
 * dimension (SECURITY_CLASSIFICATION_TO_TAG_KEY) share this lookup for
 * tag creation/migration, but ORGANIZATIONAL_TAG_KEYS/SECURITY_TAG_KEYS
 * below keep the two dimensions' *replacement* logic independent.
 */
export const AI_TAG_DEFINITIONS: Record<
  string,
  { title: string; color: string }
> = {
  ai_urgent: { title: 'AI/Urgent', color: '#E53935' },
  ai_work: { title: 'AI/Work', color: '#1E88E5' },
  ai_financial: { title: 'AI/Financial', color: '#43A047' },
  ai_client: { title: 'AI/Client', color: '#FB8C00' },
  ai_personal: { title: 'AI/Personal', color: '#8E24AA' },
  ai_newsletter: { title: 'AI/Newsletter', color: '#BDBDBD' },
  ai_advertisement: { title: 'AI/Advertisement', color: '#757575' },
  ai_billing: { title: 'AI/Billing', color: '#C62828' },
  ai_invoice: { title: 'AI/Invoice', color: '#2E7D32' },
  ai_support: { title: 'AI/Support', color: '#00ACC1' },
  ai_schedule: { title: 'AI/Schedule', color: '#FDD835' },
  ai_needs_reply: { title: 'AI/Needs Reply', color: '#00897B' },
  ai_low_priority: { title: 'AI/Low Priority', color: '#E0E0E0' },
  ai_suspicious: { title: 'AI/Suspicious', color: '#FF6D00' },
  ai_priority_high: { title: 'AI/Priority High', color: '#D50000' },
  ai_priority_medium: { title: 'AI/Priority Medium', color: '#FFA000' },
  ai_priority_low: { title: 'AI/Priority Low', color: '#9E9E9E' },
  ai_possible_phishing: {
    title: 'AI/Possible Phishing',
    color: '#B71C1C',
  },
  ai_security_trusted: { title: 'AI/Security: Trusted', color: '#43A047' },
  ai_security_probably_safe: { title: 'AI/Security: Probably Safe', color: '#7CB342' },
  ai_security_suspicious: { title: 'AI/Security: Suspicious', color: '#FFA000' },
  ai_security_possible_phishing: { title: 'AI/Security: Possible Phishing', color: '#E53935' },
  ai_security_spam: { title: 'AI/Security: Spam', color: '#757575' },
  ai_security_needs_review: { title: 'AI/Security: Needs Review', color: '#8E24AA' },
};

/** Every tag key that belongs to the organizational dimension (categories/priority/risk). */
const ORGANIZATIONAL_TAG_KEYS = new Set<string>([
  ...Object.values(CATEGORY_TO_TAG_KEY),
  ...Object.values(PRIORITY_TO_TAG_KEY),
  ...Object.values(RISK_TO_TAG_KEY),
]);

/** Every tag key that belongs to the security-verdict dimension. */
const SECURITY_TAG_KEYS = new Set<string>(Object.values(SECURITY_CLASSIFICATION_TO_TAG_KEY));

/**
 * Service for managing tags in Thunderbird.
 *
 * Responsibilities:
 * - Ensure AI tags exist (create if needed).
 * - Apply the new classification's tags to the email, replacing any
 *   previous `AI_*` tags that no longer apply (e.g. priority changed
 *   from high to medium) while preserving the user's own, non-AI tags.
 */
export class ThunderbirdTagService {
  /**
   * Applies classified tags to the email.
   *
   * @param messageId - Thunderbird message ID.
   * @param classification - Classification result.
   * @returns Result indicating success or error.
   */
  async applyClassificationTags(
    messageId: number,
    classification: EmailClassification
  ): Promise<Result<void>> {
    try {
      // 1. Collect all required tag keys
      const tagKeys = this.buildTagList(classification);

      // 2. Ensure all tags exist in Thunderbird
      await this.ensureTagsExist(tagKeys);

      // 3. Get current tags on the email
      const header = await browser.messages.get(messageId);
      const currentTags = header.tags || [];

      // 4. Drop stale organizational tags from a previous classification
      // (e.g. a superseded "AI/Priority High"), but keep the user's own
      // tags AND any security-dimension tag untouched — the two
      // dimensions are replaced independently (see
      // ORGANIZATIONAL_TAG_KEYS/SECURITY_TAG_KEYS above).
      const nonOrganizationalTags = currentTags.filter((t) => !ORGANIZATIONAL_TAG_KEYS.has(t));
      const mergedTags = [...new Set([...nonOrganizationalTags, ...tagKeys])];

      // 5. Apply
      await browser.messages.update(messageId, { tags: mergedTags });

      // 6. Verify — read back the tags from the email to confirm they stuck
      const updated = await browser.messages.get(messageId);
      log.info(
        `Tags applied to email #${messageId}: ${tagKeys.join(', ')}`
      );
      log.info(
        `Tags on email #${messageId} after update: ${
          (updated.tags || []).join(', ') || '(none)'
        }`
      );

      return ok(undefined);
    } catch (error) {
      if (error instanceof Error) {
        return fail(error);
      }
      return fail(new Error('Unknown error while applying tags.'));
    }
  }

  /**
   * Applies the security verdict's tag, replacing any previous
   * security-dimension tag (e.g. a superseded "AI/Security:
   * Suspicious") while leaving the organizational tags and the user's
   * own tags untouched.
   *
   * @param messageId - Thunderbird message ID.
   * @param verdict - Security verdict result.
   * @returns Result indicating success or error.
   */
  async applySecurityVerdictTags(
    messageId: number,
    verdict: SecurityVerdict,
    isAuthorized: () => boolean = () => true
  ): Promise<Result<void>> {
    try {
      const tagKey = SECURITY_CLASSIFICATION_TO_TAG_KEY[verdict.classification];
      const tagKeys = tagKey ? [tagKey] : [];

      await this.ensureTagsExist(tagKeys, isAuthorized);

      const header = await browser.messages.get(messageId);
      const currentTags = header.tags || [];

      const nonSecurityTags = currentTags.filter((t) => !SECURITY_TAG_KEYS.has(t));
      const mergedTags = [...new Set([...nonSecurityTags, ...tagKeys])];

      if (!isAuthorized()) return fail(new Error('Security tag authorization was invalidated.'));
      await browser.messages.update(messageId, { tags: mergedTags });

      log.info(`Security tags applied to email #${messageId}: ${tagKeys.join(', ')}`);

      return ok(undefined);
    } catch (error) {
      if (error instanceof Error) {
        return fail(error);
      }
      return fail(new Error('Unknown error while applying security tags.'));
    }
  }

  /**
   * Builds the list of tag keys from the classification.
   */
  private buildTagList(classification: EmailClassification): string[] {
    const tags = new Set<string>();

    // Categories
    for (const cat of classification.categories) {
      const key = CATEGORY_TO_TAG_KEY[cat];
      if (key) tags.add(key);
    }

    // Priority
    const priorityKey = PRIORITY_TO_TAG_KEY[classification.priority];
    if (priorityKey) tags.add(priorityKey);

    // Risk (only for possible_phishing)
    if (classification.risk === 'possible_phishing') {
      const riskKey = RISK_TO_TAG_KEY['possible_phishing'];
      if (riskKey) tags.add(riskKey);
    }

    return [...tags];
  }

  /**
   * Checks if tags exist and creates them if needed.
   *
   * Also migrates legacy tags whose key doesn't match the current lowercase
   * `ai_*` scheme (e.g. an old `AI_Work` or `AI/Work` key), preventing silent
   * failures where the tag key doesn't match any existing tag and Thunderbird
   * ignores it.
   *
   * Migration is attempted in two ways:
   * 1. Proactive — find a tag whose title matches the desired title and delete it first.
   * 2. Reactive — if create() fails with "already exists", scan all tags for one with
   *    a matching title, delete it, and retry the create once.
   */
  private async ensureTagsExist(tagKeys: string[], isAuthorized: () => boolean = () => true): Promise<void> {
    const existingTags = await browser.messages.tags.list();

    const existingKeys = new Set(existingTags.map((t) => t.key));
    // Map display title → existing tag for migration lookup
    const titleToTag = new Map(
      existingTags.map((t) => [t.tag, t])
    );

    for (const key of tagKeys) {
      const def = AI_TAG_DEFINITIONS[key];
      if (!def) continue;

      if (existingKeys.has(key)) continue;

      // Phase 1: Proactive migration — delete a legacy tag whose title matches
      const legacyTag = titleToTag.get(def.title);
      if (legacyTag && legacyTag.key !== key) {
        log.warn(
          `Migrating legacy tag: deleting "${legacyTag.key}" (title="${def.title}"), recreating as "${key}"`
        );
        try {
          if (!isAuthorized()) throw new Error('Security tag authorization was invalidated.');
          await browser.messages.tags.delete(legacyTag.key);
        } catch (deleteError) {
          log.error(
            `Failed to delete legacy tag "${legacyTag.key}":`,
            deleteError
          );
        }
      }

      try {
        if (!isAuthorized()) throw new Error('Security tag authorization was invalidated.');
        await browser.messages.tags.create(key, def.title, def.color);
        log.info(`Tag created: ${key} — "${def.title}"`);
      } catch (createError) {
        // Phase 2: Reactive migration — create failed; maybe the title
        // conflicts with a tag we didn't catch proactively.
        const errMsg = String(createError);
        if (errMsg.includes('already exists')) {
          const allTags = await browser.messages.tags.list();
          const conflicting = allTags.find((t) => t.tag === def.title);
          if (conflicting) {
            log.warn(
              `Reactive migration: deleting "${conflicting.key}" (title="${def.title}"), then retrying create "${key}"`
            );
            if (!isAuthorized()) throw new Error('Security tag authorization was invalidated.');
            await browser.messages.tags.delete(conflicting.key);
            try {
              if (!isAuthorized()) throw new Error('Security tag authorization was invalidated.');
              await browser.messages.tags.create(key, def.title, def.color);
              log.info(
                `Tag created (after reactive migration): ${key} — "${def.title}"`
              );
              continue; // success, skip the final warn below
            } catch (retryError) {
              log.error(
                `Reactive migration failed even after deleting "${conflicting.key}":`,
                retryError
              );
            }
          } else {
            log.warn(
              `Failed to create tag "${key}" (title="${def.title}"): no conflicting tag found by title.`
            );
          }
        }
        log.warn(
          `Failed to create tag ${key} (may already exist):`,
          createError
        );
      }
    }
  }
}
