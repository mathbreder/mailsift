import { Result, ok, fail } from '../../shared/result.js';
import {
  NoMessageSelectedError,
  NoMailTabError,
  EmptyMessageError,
} from '../../shared/errors.js';
import { EmailMessage, truncateBody } from '../../domain/email-message.js';
import { logger } from '../../shared/logger.js';

/**
 * Email reader via the Thunderbird API.
 *
 * Responsibility: read the selected email and convert it
 * to the domain model EmailMessage.
 *
 * SECURITY NOTE:
 * - Remote images are NOT loaded.
 * - Attachments are NOT processed.
 * - The body is truncated to CHARACTER_LIMIT.
 * - No data is saved to storage.
 */
export class ThunderbirdEmailReader {
  /**
   * Gets the currently selected email in the active tab.
   */
  async getSelectedEmail(): Promise<Result<EmailMessage>> {
    try {
      const tabs = await browser.mailTabs.query({
        active: true,
        currentWindow: true,
      });

      if (!tabs || tabs.length === 0) {
        return fail(new NoMailTabError());
      }

      const selected = await browser.mailTabs.getSelectedMessages(tabs[0].id);

      if (!selected || !selected.messages || selected.messages.length === 0) {
        return fail(new NoMessageSelectedError());
      }

      const header = selected.messages[0];

      logger.emailMeta(header.subject, header.id);

      // Get full message content
      const full = await browser.messages.getFull(header.id);

      // Extract text body
      const textBody = this.extractTextBody(full);
      const truncatedBody = truncateBody(textBody);

      if (!truncatedBody || truncatedBody.trim().length === 0) {
        return fail(new EmptyMessageError());
      }

      return ok({
        id: header.id,
        subject: header.subject || '(no subject)',
        sender: header.author || '(unknown sender)',
        recipients: header.recipients || [],
        date: header.date || new Date(),
        textBody: truncatedBody,
      });
    } catch (error) {
      if (error instanceof Error) {
        return fail(error);
      }
      return fail(new Error('Unknown error while reading the email.'));
    }
  }

  /**
   * Extracts the text body from a MessagePart recursively.
   *
   * Prefers text/plain. Falls back to converting text/html
   * to plain text (strip tags).
   */
  private extractTextBody(part: {
    contentType: string;
    body?: string;
    parts?: unknown[];
  }): string {
    // If this part has a body directly
    if (part.body) {
      const ct = part.contentType?.toLowerCase() || '';

      if (ct.startsWith('text/plain')) {
        return part.body;
      }

      if (ct.startsWith('text/html')) {
        return this.htmlToPlainText(part.body);
      }

      // Other types (attachments, etc.) — ignore
      return '';
    }

    // Search recursively in sub-parts
    if (part.parts && part.parts.length > 0) {
      let plainText = '';
      let htmlText = '';

      for (const subPart of part.parts as Array<{
        contentType: string;
        body?: string;
        parts?: unknown[];
      }>) {
        const text = this.extractTextBody(subPart);

        const ct = subPart.contentType?.toLowerCase() || '';
        if (ct.startsWith('text/plain') && text) {
          plainText = text;
        } else if (ct.startsWith('text/html') && text && !plainText) {
          htmlText = text;
        }
      }

      // Prefer plain text
      return plainText || htmlText;
    }

    return '';
  }

  /**
   * Converts simple HTML to plain text.
   * Security: does NOT execute scripts, does NOT load images.
   */
  private htmlToPlainText(html: string): string {
    return html
      // Remove scripts
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      // Remove styles
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      // Remove HTML tags (convert </p>, </div>, <br> to newline)
      .replace(/<\/(p|div|tr|h[1-6]|li|blockquote)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n- ')
      .replace(/<[^>]+>/g, '')
      // Decode common HTML entities
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ')
      // Collapse multiple newlines
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
}
