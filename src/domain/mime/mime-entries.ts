/**
 * Pure MIME part inspection over the structure Thunderbird returns from
 * `messages.getFull` (a `MessagePart` tree). No Thunderbird API is used here,
 * so the walker can be tested with plain objects.
 *
 * SECURITY: attachment content is untrusted. A part is classified as an
 * attachment from its headers and file name only. The `body` of an attachment
 * is never read, and neither is the body of any part nested beneath one, so
 * the walker never touches attached file contents.
 */

import {
  cleanFilename,
  parseHeaderValue,
  resolveParameter,
} from './header-syntax.js';

/** Deepest level visited; the root is level 0, so 21 levels are inspected. */
export const MIME_MAX_DEPTH = 20;

/** Maximum number of entries returned for one message (root included). */
export const MIME_MAX_PARTS = 200;

/** Structural view of a Thunderbird `MessagePart`, kept local to the domain. */
export interface MimePartNode {
  readonly contentType?: string;
  readonly name?: string;
  readonly headers?: Readonly<Record<string, readonly string[]>>;
  readonly body?: string;
  readonly parts?: readonly MimePartNode[];
}

export interface MimeEntry {
  /** Lowercase `type/subtype` without parameters; empty when undeclared. */
  readonly contentType: string;
  /** Lowercase `Content-Disposition` type (`attachment`, `inline`, ...), if declared. */
  readonly disposition: string | undefined;
  /** Full file name from the disposition or content-type parameters, if any. */
  readonly filename: string | undefined;
  /** True for file parts. Their body is never read. */
  readonly isAttachment: boolean;
  /** True only for non-attachment text parts with a non-empty body. */
  readonly hasBody: boolean;
}

export interface MimePartDescription {
  readonly contentType: string;
  readonly disposition: string | undefined;
  readonly filename: string | undefined;
  readonly isAttachment: boolean;
}

/**
 * Walks the MIME tree depth-first and returns one entry per visited part,
 * root included. Traversal stops at MIME_MAX_DEPTH or MIME_MAX_PARTS, and
 * malformed nodes are skipped rather than thrown on.
 *
 * Structure beneath an attachment (for example an attached message/rfc822)
 * is still listed for its names, but none of its bodies are read.
 */
export function extractMimeEntries(root: MimePartNode | null | undefined): MimeEntry[] {
  const entries: MimeEntry[] = [];

  walkMimeTree(root, ({ node, description, insideAttachment }) => {
    const hasBody =
      !insideAttachment &&
      !description.isAttachment &&
      description.contentType.startsWith('text/') &&
      typeof node.body === 'string' &&
      node.body.length > 0;

    entries.push({
      contentType: description.contentType,
      disposition: description.disposition,
      filename: description.filename,
      isAttachment: description.isAttachment,
      hasBody,
    });
  });

  return entries;
}

/** One visited part, as seen by `walkMimeTree`. The `body` of `node` is not read by the walker. */
export interface MimeWalkItem {
  readonly node: MimePartNode;
  /** Position in the tree: the root is `0`, its first child `0.1`, and so on. */
  readonly path: string;
  readonly depth: number;
  readonly description: MimePartDescription;
  readonly insideAttachment: boolean;
  /** True when an ancestor is a `message/*` part, so this part belongs to a nested message. */
  readonly insideNestedMessage: boolean;
}

export interface MimeWalkSummary {
  /** True when MIME_MAX_DEPTH or MIME_MAX_PARTS cut off at least one part. */
  readonly truncated: boolean;
  /** True when a child is not an object, or a multipart part has no `parts` array. */
  readonly malformed: boolean;
}

/**
 * Visits the MIME tree depth-first, root included, under the same limits as
 * `extractMimeEntries`. The walker reads headers and structure only: the
 * `body` property of a part is never accessed here, so attachment contents
 * stay untouched for every caller.
 */
export function walkMimeTree(
  root: MimePartNode | null | undefined,
  visit: (item: MimeWalkItem) => void
): MimeWalkSummary {
  let count = 0;
  let truncated = false;
  let malformed = false;

  const walk = (
    node: unknown,
    depth: number,
    path: string,
    insideAttachment: boolean,
    insideNestedMessage: boolean
  ): void => {
    if (depth > MIME_MAX_DEPTH) {
      truncated = true;
      return;
    }
    if (!node || typeof node !== 'object') {
      malformed = true;
      return;
    }

    const part = node as MimePartNode;
    const description = describePart(part);
    count += 1;
    visit({ node: part, path, depth, description, insideAttachment, insideNestedMessage });

    if (part.parts !== undefined && !Array.isArray(part.parts)) {
      malformed = true;
    }
    if (description.contentType.startsWith('multipart/') && !Array.isArray(part.parts)) {
      malformed = true;
    }

    const children = Array.isArray(part.parts) ? part.parts : [];
    const childrenInsideAttachment = insideAttachment || description.isAttachment;
    const childrenInsideNested =
      insideNestedMessage || description.contentType.startsWith('message/');
    children.forEach((child, index) => {
      if (count >= MIME_MAX_PARTS) {
        truncated = true;
        return;
      }
      walk(
        child,
        depth + 1,
        `${path}.${index + 1}`,
        childrenInsideAttachment,
        childrenInsideNested
      );
    });
  };

  if (root !== null && root !== undefined) {
    walk(root, 0, '0', false, false);
  }
  return { truncated, malformed };
}

/**
 * Reports whether one part is a file attachment, using headers and file name
 * only. Never reads `body`, so it is safe to call on any part.
 *
 * A part is an attachment when it is not multipart and either declares
 * `Content-Disposition: attachment`, or has a file name and is not a text/plain
 * or text/html body.
 */
export function isAttachmentPart(node: MimePartNode | null | undefined): boolean {
  if (!node || typeof node !== 'object') return false;
  return describePart(node).isAttachment;
}

function describePart(part: MimePartNode): MimePartDescription {
  const contentTypeHeader = headerValue(part.headers, 'content-type');
  const typeHeader = parseHeaderValue(contentTypeHeader ?? '');
  const declaredType =
    typeof part.contentType === 'string' ? parseHeaderValue(part.contentType).value : '';
  const contentType = (declaredType || typeHeader.value).toLowerCase();

  const dispositionHeader = headerValue(part.headers, 'content-disposition');
  const disposition =
    dispositionHeader === undefined ? undefined : parseHeaderValue(dispositionHeader);
  const dispositionType = disposition?.value.toLowerCase() || undefined;

  const filename = [
    disposition ? resolveParameter(disposition.params, 'filename') : undefined,
    resolveParameter(typeHeader.params, 'name'),
    typeof part.name === 'string' ? part.name : undefined,
  ]
    .map((candidate) => cleanFilename(candidate))
    .find((candidate) => candidate !== undefined);

  const isMultipart = contentType.startsWith('multipart/');
  const isBodyText = contentType === 'text/plain' || contentType === 'text/html';
  const isAttachment =
    !isMultipart &&
    (dispositionType === 'attachment' || (filename !== undefined && !isBodyText));

  return { contentType, disposition: dispositionType, filename, isAttachment };
}

/** Case-insensitive header lookup returning the first value, if it is a string. */
export function headerValue(
  headers: Readonly<Record<string, readonly string[]>> | undefined,
  name: string
): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;

  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== name) continue;
    const values = headers[key];
    if (Array.isArray(values) && typeof values[0] === 'string') {
      return values[0];
    }
  }
  return undefined;
}
