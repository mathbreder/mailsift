import { Result, ok, fail } from '../../shared/result.js';
import { logger } from '../../shared/logger.js';
import type { EmailClassification } from '../../domain/email-classification.js';

/**
 * Maps categories to Thunderbird tag keys (using underscores for compatibility).
 */
export const CATEGORY_TO_TAG_KEY: Record<string, string> = {
  urgent: 'AI_Urgent',
  work: 'AI_Work',
  financial: 'AI_Financial',
  client: 'AI_Client',
  personal: 'AI_Personal',
  newsletter: 'AI_Newsletter',
  advertisement: 'AI_Advertisement',
  billing: 'AI_Billing',
  invoice: 'AI_Invoice',
  support: 'AI_Support',
  schedule: 'AI_Schedule',
  needs_reply: 'AI_Needs_Reply',
  low_priority: 'AI_Low_Priority',
  suspicious: 'AI_Suspicious',
};

/**
 * Maps priority to tag key.
 */
export const PRIORITY_TO_TAG_KEY: Record<string, string> = {
  high: 'AI_Priority_High',
  medium: 'AI_Priority_Medium',
  low: 'AI_Priority_Low',
};

/**
 * Maps risk to additional tag key.
 */
export const RISK_TO_TAG_KEY: Record<string, string> = {
  possible_phishing: 'AI_Possible_Phishing',
};

/**
 * Definitions for all AI tags with color and display name.
 */
export const AI_TAG_DEFINITIONS: Record<
  string,
  { title: string; color: string }
> = {
  AI_Urgent: { title: 'AI/Urgent', color: '#E53935' },
  AI_Work: { title: 'AI/Work', color: '#1E88E5' },
  AI_Financial: { title: 'AI/Financial', color: '#43A047' },
  AI_Client: { title: 'AI/Client', color: '#FB8C00' },
  AI_Personal: { title: 'AI/Personal', color: '#8E24AA' },
  AI_Newsletter: { title: 'AI/Newsletter', color: '#BDBDBD' },
  AI_Advertisement: { title: 'AI/Advertisement', color: '#757575' },
  AI_Billing: { title: 'AI/Billing', color: '#C62828' },
  AI_Invoice: { title: 'AI/Invoice', color: '#2E7D32' },
  AI_Support: { title: 'AI/Support', color: '#00ACC1' },
  AI_Schedule: { title: 'AI/Schedule', color: '#FDD835' },
  AI_Needs_Reply: { title: 'AI/Needs Reply', color: '#00897B' },
  AI_Low_Priority: { title: 'AI/Low Priority', color: '#E0E0E0' },
  AI_Suspicious: { title: 'AI/Suspicious', color: '#FF6D00' },
  AI_Priority_High: { title: 'AI/Priority High', color: '#D50000' },
  AI_Priority_Medium: { title: 'AI/Priority Medium', color: '#FFA000' },
  AI_Priority_Low: { title: 'AI/Priority Low', color: '#9E9E9E' },
  AI_Possible_Phishing: {
    title: 'AI/Possible Phishing',
    color: '#B71C1C',
  },
};

/**
 * Service for managing tags in Thunderbird.
 *
 * Responsibilities:
 * - Ensure AI tags exist (create if needed).
 * - Apply tags to the selected email without removing previous tags.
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

      // 4. Merge tags (preserve previous, add new ones)
      const mergedTags = [...new Set([...currentTags, ...tagKeys])];

      // 5. Apply
      await browser.messages.update(messageId, { tags: mergedTags });

      // 6. Verify — read back the tags from the email to confirm they stuck
      const updated = await browser.messages.get(messageId);
      logger.info(
        `Tags applied to email #${messageId}: ${tagKeys.join(', ')}`
      );
      logger.info(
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
   * Also migrates legacy tags that used `/` in their key (e.g. `AI/Work`)
   * to the current `_` format (e.g. `AI_Work`), preventing silent failures
   * where the tag key doesn't match any existing tag and Thunderbird ignores it.
   *
   * Migration is attempted in two ways:
   * 1. Proactive — find a tag whose title matches the desired title and delete it first.
   * 2. Reactive — if create() fails with "already exists", scan all tags for one with
   *    a matching title, delete it, and retry the create once.
   */
  private async ensureTagsExist(tagKeys: string[]): Promise<void> {
    const existingTags = await browser.messages.tags.list();

    // DEBUG: dump all existing tags to understand their actual shape
    for (const tag of existingTags) {
      const keys = Object.keys(tag) as (keyof typeof tag)[];
      const props = keys.map((k) => `${k}=${JSON.stringify(tag[k])}`).join(', ');
      logger.warn(`Existing tag: { ${props} }`);
    }
    const existingKeys = new Set(existingTags.map((t) => t.key));
    // Map display name → existing tag for migration lookup
    const titleToTag = new Map(
      existingTags.map((t) => [t.name, t])
    );

    for (const key of tagKeys) {
      const def = AI_TAG_DEFINITIONS[key];
      if (!def) continue;

      if (existingKeys.has(key)) continue;

      // Phase 1: Proactive migration — delete a legacy tag whose title matches
      const legacyTag = titleToTag.get(def.title);
      if (legacyTag && legacyTag.key !== key) {
        logger.warn(
          `Migrating legacy tag: deleting "${legacyTag.key}" (title="${def.title}"), recreating as "${key}"`
        );
        try {
          await browser.messages.tags.delete(legacyTag.key);
        } catch (deleteError) {
          logger.error(
            `Failed to delete legacy tag "${legacyTag.key}":`,
            deleteError
          );
        }
      }

      try {
        await browser.messages.tags.create(key, def.title, def.color);
        logger.info(`Tag created: ${key} — "${def.title}"`);
      } catch (createError) {
        // Phase 2: Reactive migration — create failed; maybe the title
        // conflicts with a tag we didn't catch proactively.
        const errMsg = String(createError);
        if (errMsg.includes('already exists')) {
          const allTags = await browser.messages.tags.list();
          const conflicting = allTags.find((t) => t.name === def.title);
          if (conflicting) {
            logger.warn(
              `Reactive migration: deleting "${conflicting.key}" (title="${def.title}"), then retrying create "${key}"`
            );
            await browser.messages.tags.delete(conflicting.key);
            try {
              await browser.messages.tags.create(key, def.title, def.color);
              logger.info(
                `Tag created (after reactive migration): ${key} — "${def.title}"`
              );
              continue; // success, skip the final warn below
            } catch (retryError) {
              logger.error(
                `Reactive migration failed even after deleting "${conflicting.key}":`,
                retryError
              );
            }
          } else {
            logger.warn(
              `Failed to create tag "${key}" (title="${def.title}"): no conflicting tag found by title.`
            );
          }
        }
        logger.warn(
          `Failed to create tag ${key} (may already exist):`,
          createError
        );
      }
    }
  }
}
