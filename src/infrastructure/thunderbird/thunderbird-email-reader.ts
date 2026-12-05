import { Result, ok, fail } from '../../shared/result.js';
import {
  NoMessageSelectedError,
  NoMailTabError,
  EmptyMessageError,
} from '../../shared/errors.js';
import {
  EmailMessage,
  truncateBody,
  truncateSecurityBody,
  MAX_ATTACHMENT_NAMES,
  ATTACHMENT_NAME_LIMIT,
} from '../../domain/email-message.js';
import { extractMimeEntries, isAttachmentPart } from '../../domain/mime/mime-entries.js';
import { extractPlainTextUrls } from '../../domain/urls/plain-text-urls.js';
import { logger } from '../../shared/logger.js';
import {
  detectPasswordFields,
  extractAnchors,
  extractFormActions,
  htmlToVisibleText,
} from '../html/inert-html.js';

const log = logger.scoped('thunderbird');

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
   * Gets the target email: either the message explicitly identified by
   * `messageId` (e.g. from a context-menu click on a specific row), or,
   * when omitted, whatever is currently selected in the active mail tab
   * (toolbar button click).
   *
   * `messageId` must be honored over the mail tab's selection state —
   * right-clicking a message in the list does not necessarily update
   * `mailTabs.getSelectedMessages()`, so falling back to it would
   * silently classify the wrong email.
   */
  async getSelectedEmail(messageId?: number): Promise<Result<EmailMessage>> {
    try {
      const headerResult = await this.resolveHeader(messageId);
      if (!headerResult.success) {
        return headerResult;
      }
      const header = headerResult.value;

      log.emailMeta(header.id);

      // Get full message content
      const full = await browser.messages.getFull(header.id);

      // Debug: log what we got back
      log.info(
        `Full message contentType=${full.contentType} ` +
        `body.length=${(full.body ?? '').length} ` +
        `parts=${full.parts?.length ?? 0} ` +
        `partName=${full.partName ?? '(none)'}`
      );
      if (full.parts && full.parts.length > 0) {
        for (let i = 0; i < full.parts.length; i++) {
          const p = full.parts[i] as any;
          log.info(
            `  Part[${i}]: contentType=${p.contentType} ` +
            `body.length=${(p.body ?? '').length} ` +
            `parts=${p.parts?.length ?? 0}`
          );
        }
      }

      // Extract text body
      const textBody = this.extractTextBody(full);

      log.info(`Extracted body length=${textBody.length}`);

      const truncatedBody = truncateBody(textBody);
      const securityBodyText = truncateSecurityBody(textBody);

      if (!truncatedBody || truncatedBody.trim().length === 0) {
        return fail(new EmptyMessageError());
      }

      // Attachment names only — never read `.body` for these parts.
      const attachmentNames = this.collectAttachmentNames(full)
        .map((name) => name.slice(0, ATTACHMENT_NAME_LIMIT))
        .slice(0, MAX_ATTACHMENT_NAMES);

      // Links, extracted from the raw HTML BEFORE it's stripped to plain
      // text below — never followed/fetched, only the (text, href)
      // strings are kept.
      const html = this.findBodyByType(full, 'text/html');
      const links = html ? extractAnchors(html).anchors : [];
      const formActions = html ? extractFormActions(html).actions : [];
      const passwordFields = html
        ? detectPasswordFields(html)
        : { hasPasswordField: false, count: 0, truncated: false };
      const plainTextUrls = extractPlainTextUrls(securityBodyText).urls;

      const replyTo = full.headers?.['reply-to']?.[0];

      return ok({
        id: header.id,
        headerMessageId: header.headerMessageId,
        accountId: header.folder?.accountId ?? '',
        folderPath: header.folder?.path ?? '',
        subject: header.subject || '(no subject)',
        sender: header.author || '(unknown sender)',
        recipients: header.recipients || [],
        date: header.date || new Date(),
        textBody: truncatedBody,
        securityBodyText,
        attachmentNames,
        links,
        formActions,
        hasPasswordField: passwordFields.hasPasswordField,
        passwordFieldCount: passwordFields.count,
        plainTextUrls,
        authenticationResults: full.headers?.['authentication-results'] ?? [],
        replyTo,
      });
    } catch (error) {
      if (error instanceof Error) {
        return fail(error);
      }
      return fail(new Error('Unknown error while reading the email.'));
    }
  }

  /**
   * Resolves the target message header: either the message explicitly
   * identified by `messageId`, or, when omitted, whatever is currently
   * selected in the active mail tab. Shared by `getSelectedEmail` and
   * `getSenderAddress` so both honor the same messageId-over-selection
   * precedence documented on `getSelectedEmail`.
   */
  private async resolveHeader(messageId?: number): Promise<Result<BrowserNS.MessageHeader>> {
    if (messageId !== undefined) {
      return ok(await browser.messages.get(messageId));
    }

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

    return ok(selected.messages[0]);
  }

  /**
   * Lightweight lookup used by the sender-feedback context menu items
   * (mark trusted/blocked) — resolves only the sender address, skipping
   * the full body/links/attachment extraction `getSelectedEmail` does.
   */
  async getSenderAddress(messageId?: number): Promise<Result<string>> {
    try {
      const headerResult = await this.resolveHeader(messageId);
      if (!headerResult.success) {
        return headerResult;
      }
      return ok(headerResult.value.author || '(unknown sender)');
    } catch (error) {
      if (error instanceof Error) {
        return fail(error);
      }
      return fail(new Error('Unknown error while reading the sender address.'));
    }
  }

  /**
   * Collects attachment file names from the MIME tree.
   *
   * SECURITY: derived from part headers and file name metadata only — the
   * domain walker never reads `part.body` of an attachment. Attachment
   * content is never fetched, decoded, or inspected; it may be malicious.
   */
  private collectAttachmentNames(part: BrowserNS.MessagePart): string[] {
    return extractMimeEntries(part).flatMap((entry) =>
      entry.isAttachment && entry.filename !== undefined ? [entry.filename] : []
    );
  }

  /**
   * Extracts the text body from a MessagePart recursively.
   *
   * Prefers text/plain at any depth. Falls back to converting
   * text/html to plain text (strip tags).
   */
  private extractTextBody(part: BrowserNS.MessagePart): string {
    const plain = this.removeDecorativeLines(this.findBodyByType(part, 'text/plain'));
    if (plain) {
      return plain;
    }

    const html = this.findBodyByType(part, 'text/html');
    return html ? htmlToVisibleText(html).text : '';
  }

  /**
   * Drops lines made only of decorative punctuation (`=====`, `-----`,
   * `_____`, ...) that marketing emails use as banners. They carry no
   * content and only consume the body's character budget.
   */
  private removeDecorativeLines(text: string): string {
    return text
      .split(/\r?\n/)
      .filter((line) => !/^\s*[=\-_*~#+.]{3,}\s*$/.test(line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Depth-first search for the first part whose contentType matches,
   * descending into multipart containers (multipart/alternative,
   * multipart/mixed, message/rfc822, ...) at any nesting level.
   * Attachment parts and everything beneath them are skipped, so an attached
   * file is never used as the message body.
   */
  private findBodyByType(
    part: BrowserNS.MessagePart,
    contentType: string
  ): string {
    if (isAttachmentPart(part)) {
      return '';
    }

    const ct = part.contentType?.toLowerCase() || '';

    if (ct.startsWith(contentType) && part.body) {
      return part.body;
    }

    for (const subPart of part.parts ?? []) {
      const found = this.findBodyByType(subPart, contentType);
      if (found) {
        return found;
      }
    }

    return '';
  }

}
