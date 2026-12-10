import { Result, ok, fail } from '../../shared/result.js';
import {
  NoMessageSelectedError,
  NoMailTabError,
  EmptyMessageError,
} from '../../shared/errors.js';
import {
  EmailMessage,
  EmailTextStatus,
  resolveTextStatus,
  truncateBody,
  truncateSecurityBody,
  MAX_ATTACHMENT_NAMES,
  ATTACHMENT_NAME_LIMIT,
} from '../../domain/email-message.js';
import {
  extractMimeEntries,
  isAttachmentPart,
  walkMimeTree,
} from '../../domain/mime/mime-entries.js';
import { extractPlainTextUrls } from '../../domain/urls/plain-text-urls.js';
import { logger } from '../../shared/logger.js';
import {
  detectPasswordFields,
  extractAnchors,
  extractFormActions,
  htmlToVisibleText,
} from '../html/inert-html.js';

const log = logger.scoped('thunderbird');

/** Options for `ThunderbirdEmailReader.getSelectedEmail`. */
export interface GetSelectedEmailOptions {
  /**
   * When true, a message without extractable text resolves with `textStatus`
   * `absent` or `malformed` instead of failing with `EmptyMessageError`.
   * Defaults to false, so existing callers keep the early failure.
   */
  readonly allowMissingText?: boolean;
}

interface TextExtraction {
  readonly text: string;
  readonly htmlInputTruncated: boolean;
}

/**
 * Email reader via the Thunderbird API.
 *
 * Responsibility: read the selected email and convert it
 * to the domain model EmailMessage.
 *
 * SECURITY NOTE:
 * - Remote images are NOT loaded.
 * - Attachments are NOT processed; their `body` is never read.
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
   *
   * With `options.allowMissingText`, messages whose `textStatus` is `absent`
   * or `malformed` resolve successfully so the security inventory can still
   * run on them. Without it, they fail with `EmptyMessageError`, as before.
   */
  async getSelectedEmail(
    messageId?: number,
    options: GetSelectedEmailOptions = {}
  ): Promise<Result<EmailMessage>> {
    try {
      const headerResult = await this.resolveHeader(messageId);
      if (!headerResult.success) {
        return headerResult;
      }
      const header = headerResult.value;

      log.emailMeta(header.id);

      const rawFull: unknown = await browser.messages.getFull(header.id);
      const rootIsObject = typeof rawFull === 'object' && rawFull !== null;
      const full: BrowserNS.MessagePart = rootIsObject
        ? (rawFull as BrowserNS.MessagePart)
        : { contentType: '' };

      log.info(
        `Full message contentType=${String(full.contentType ?? '')} ` +
        `parts=${Array.isArray(full.parts) ? full.parts.length : 0}`
      );

      const extraction = this.extractText(full);
      const mimeSummary = walkMimeTree(full, () => undefined);
      const mimeMalformed = !rootIsObject || mimeSummary.malformed;
      const textStatus: EmailTextStatus = resolveTextStatus({
        text: extraction.text,
        htmlInputTruncated: extraction.htmlInputTruncated,
        mimeMalformed,
      });

      log.info(`Extracted body length=${extraction.text.length} textStatus=${textStatus}`);

      const missingText = textStatus === 'absent' || textStatus === 'malformed';
      if (missingText && options.allowMissingText !== true) {
        return fail(new EmptyMessageError());
      }

      const textBody = extraction.text;
      const truncatedBody = truncateBody(textBody);
      const securityBodyText = truncateSecurityBody(textBody);

      const attachmentNames = this.collectAttachmentNames(full)
        .map((name) => name.slice(0, ATTACHMENT_NAME_LIMIT))
        .slice(0, MAX_ATTACHMENT_NAMES);

      const html = this.findBodyByType(full, 'text/html');
      const anchors = html ? extractAnchors(html) : { anchors: [], truncated: false };
      const formActionResult = html ? extractFormActions(html) : { actions: [], truncated: false };
      const links = anchors.anchors;
      const formActions = formActionResult.actions;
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
        textStatus,
        contentCoverage: {
          text: textStatus === 'available' ? 'analyzed' : textStatus,
          html: !html ? 'absent' : anchors.truncated || formActionResult.truncated || passwordFields.truncated || extraction.htmlInputTruncated ? 'truncated' : 'analyzed',
          mime: mimeMalformed ? 'malformed' : mimeSummary.truncated ? 'truncated' : 'analyzed',
        },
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
   * Resolves the concrete Thunderbird message ID once: returns `messageId`
   * directly when provided, or reads the active mail tab's selected message
   * when omitted. Callers use this before acquiring per-message locks so
   * toolbar/selection-fallback runs share the same guard as explicit-ID runs.
   */
  async resolveTargetMessageId(messageId?: number): Promise<Result<number>> {
    if (messageId !== undefined) {
      return ok(messageId);
    }

    try {
      const headerResult = await this.resolveHeader(undefined);
      if (!headerResult.success) {
        return headerResult;
      }
      if (typeof headerResult.value.id !== 'number') {
        return fail(new NoMessageSelectedError());
      }
      return ok(headerResult.value.id);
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
   * text/html to plain text (strip tags). Reports whether the HTML input
   * was cut before parsing.
   */
  private extractText(part: BrowserNS.MessagePart): TextExtraction {
    const plain = this.removeDecorativeLines(this.findBodyByType(part, 'text/plain'));
    if (plain) {
      return { text: plain, htmlInputTruncated: false };
    }

    const html = this.findBodyByType(part, 'text/html');
    if (!html) {
      return { text: '', htmlInputTruncated: false };
    }
    const visible = htmlToVisibleText(html);
    return { text: visible.text, htmlInputTruncated: visible.truncated };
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
   * file is never used as the message body. Malformed nodes (non-object parts,
   * non-string contentType or body, non-array parts) are skipped, never thrown on.
   */
  private findBodyByType(
    part: BrowserNS.MessagePart,
    contentType: string
  ): string {
    if (!part || typeof part !== 'object') {
      return '';
    }

    if (isAttachmentPart(part)) {
      return '';
    }

    const ct = typeof part.contentType === 'string' ? part.contentType.toLowerCase() : '';

    if (ct.startsWith(contentType) && typeof part.body === 'string' && part.body) {
      return part.body;
    }

    const children = Array.isArray(part.parts) ? part.parts : [];
    for (const subPart of children) {
      const found = this.findBodyByType(subPart, contentType);
      if (found) {
        return found;
      }
    }

    return '';
  }

}
