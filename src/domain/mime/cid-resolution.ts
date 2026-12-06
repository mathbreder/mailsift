/**
 * Metadata-only resolution of image references (MV-06).
 *
 * Each `cid:` reference is matched against the `Content-ID` header of the MIME
 * parts of the same message (RFC 2392). Angle brackets are ignored and the
 * comparison is case-insensitive. Parts beneath a `message/*` part belong to a
 * nested message, so they are never a match for the outer message.
 *
 * SECURITY: nothing here reads the `body` of a part, decodes content or hashes
 * bytes. A part with an image type is only metadata: it does not mean the
 * bytes are available locally. The result holds states, paths, counts and
 * redacted identifiers. It never holds a raw Content-ID, a body or a URL.
 */

import { boundText, redactText } from '../../shared/redaction.js';
import { parseHeaderValue } from './header-syntax.js';
import { headerValue, walkMimeTree, type MimePartNode, type MimeWalkItem } from './mime-entries.js';

/**
 * Maximum number of references resolved per call. Mirrors MAX_IMAGE_REFERENCES
 * in `infrastructure/html/inert-html.ts`. The domain cannot import that module,
 * so a test keeps the two values equal.
 */
export const CID_MAX_REFERENCES = 200;

/** Maximum length of a redacted identifier kept in a result. */
export const CID_DISPLAY_MAX_LENGTH = 120;

/**
 * Transfer encodings whose content can be interpreted from the message alone.
 * A missing `Content-Transfer-Encoding` header means 7bit (RFC 2045).
 */
export const SUPPORTED_TRANSFER_ENCODINGS: ReadonlySet<string> = new Set([
  '7bit',
  '8bit',
  'binary',
  'base64',
  'quoted-printable',
]);

const TYPE_TOKEN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;
const IMAGE_TYPE = /^image\/[a-z0-9!#$&^_.+-]+$/;
const CID_PREFIX = /^cid:(.*)$/i;
const FORBIDDEN_ID_CHARACTERS = /[\s<>\u0000-\u001f\u007f]/;
const QUERY_OR_FRAGMENT = /[?#]/;

export type CidResolutionState =
  | 'resolved'
  | 'resolved-non-image'
  | 'missing'
  | 'ambiguous'
  | 'unsupported';

export type CidUnsupportedReason =
  /** The `cid:` text is empty, not valid percent-encoding, lacks `@` or contains forbidden characters. */
  | 'malformed-reference'
  /** The URL was cut at MAX_REFERENCE_URL_LENGTH upstream, so its identifier is unknown. */
  | 'truncated-reference'
  /** The MIME walk was cut or met malformed structure, so a match could be missing. */
  | 'incomplete-scope'
  /** The matched part declares a Content-Type that is not a `type/subtype` token. */
  | 'malformed-content-type'
  /** The matched part is `message/external-body`: its content lives outside the message. */
  | 'external-body'
  /** The matched image uses a Content-Transfer-Encoding this module does not interpret. */
  | 'unknown-encoding';

export interface CidReferenceResolution {
  readonly kind: 'cid';
  readonly ordinal: number;
  readonly state: CidResolutionState;
  /** Redacted form of the reference text, for display only. */
  readonly displayCid: string;
  /** Number of in-scope parts with the same Content-ID. */
  readonly candidateCount: number;
  /** Structural path of the matched part (`resolved` and `resolved-non-image` only). */
  readonly partPath: string | undefined;
  /** Declared media type of the matched part (`resolved` and `resolved-non-image` only). */
  readonly contentType: string | undefined;
  /** True when the matched part declares `Content-Disposition: attachment`. */
  readonly declaredAttachment: boolean | undefined;
  readonly unsupportedReason: CidUnsupportedReason | undefined;
}

export interface RemoteReferenceResolution {
  readonly kind: 'remote';
  readonly ordinal: number;
}

/** `data:`, relative and other schemes: not resolved by this module. */
export interface OtherReferenceResolution {
  readonly kind: 'other';
  readonly ordinal: number;
}

export type ImageReferenceResolution =
  | CidReferenceResolution
  | RemoteReferenceResolution
  | OtherReferenceResolution;

export interface UnreferencedImagePart {
  readonly partPath: string;
  readonly contentType: string;
  readonly declaredAttachment: boolean;
  /** Redacted Content-ID, or undefined when the part has none. */
  readonly displayCid: string | undefined;
}

export interface ImageReferenceInput {
  readonly ordinal: number;
  /** Scheme class from the inert HTML extractor: `cid`, `http`, `data`, `relative` or `other`. */
  readonly scheme: string;
  readonly url: string;
  readonly urlTruncated?: boolean;
}

export interface ImageRelationOptions {
  /** False when the reference list itself was cut upstream, so references may be missing. */
  readonly referenceListComplete: boolean;
}

export interface ImageRelationResolution {
  readonly references: readonly ImageReferenceResolution[];
  /**
   * Image parts that no `cid:` reference matched. Null when the answer cannot
   * be trusted: the MIME scope was incomplete, or the reference list was cut.
   */
  readonly unreferenced: readonly UnreferencedImagePart[] | null;
  /** True when MIME_MAX_DEPTH or MIME_MAX_PARTS cut off part of the tree. */
  readonly scopeTruncated: boolean;
  /** True when the MIME tree had malformed children or a multipart without parts. */
  readonly scopeMalformed: boolean;
  /** True when the reference list was cut upstream or by CID_MAX_REFERENCES. */
  readonly referencesTruncated: boolean;
}

interface PartRecord {
  readonly path: string;
  readonly contentType: string;
  readonly declaredAttachment: boolean;
  readonly transferEncoding: string;
  /** Normalized Content-ID kept in memory for matching only. Never returned. */
  readonly key: string | undefined;
  readonly displayCid: string | undefined;
}

/**
 * Resolves each image reference of a message against the MIME parts of that
 * message, and lists the image parts that no reference uses.
 *
 * `root` is the MIME tree (`MessagePart`-shaped). `references` comes from
 * `extractImageReferences`. The function never reads a part body, so calling
 * it cannot touch attachment contents.
 */
export function resolveImageRelations(
  root: MimePartNode | null | undefined,
  references: readonly ImageReferenceInput[],
  options: ImageRelationOptions
): ImageRelationResolution {
  const parts: PartRecord[] = [];
  const summary = walkMimeTree(root, (item) => {
    if (item.insideNestedMessage) return;
    parts.push(toPartRecord(item));
  });
  const scopeComplete = !summary.truncated && !summary.malformed;

  const partsByKey = new Map<string, PartRecord[]>();
  for (const part of parts) {
    if (part.key === undefined) continue;
    const bucket = partsByKey.get(part.key);
    if (bucket) bucket.push(part);
    else partsByKey.set(part.key, [part]);
  }

  const referencesCapped = references.length > CID_MAX_REFERENCES;
  const considered = referencesCapped ? references.slice(0, CID_MAX_REFERENCES) : references;
  const referencedKeys = new Set<string>();

  const resolved = considered.map((reference) =>
    resolveReference(reference, partsByKey, scopeComplete, referencedKeys)
  );

  const referencesTruncated = referencesCapped || !options.referenceListComplete;
  const unreferenced =
    scopeComplete && !referencesTruncated
      ? parts
          .filter(
            (part) =>
              IMAGE_TYPE.test(part.contentType) &&
              (part.key === undefined || !referencedKeys.has(part.key))
          )
          .map((part) => ({
            partPath: part.path,
            contentType: part.contentType,
            declaredAttachment: part.declaredAttachment,
            displayCid: part.displayCid,
          }))
      : null;

  return {
    references: resolved,
    unreferenced,
    scopeTruncated: summary.truncated,
    scopeMalformed: summary.malformed,
    referencesTruncated,
  };
}

function resolveReference(
  reference: ImageReferenceInput,
  partsByKey: ReadonlyMap<string, readonly PartRecord[]>,
  scopeComplete: boolean,
  referencedKeys: Set<string>
): ImageReferenceResolution {
  if (reference.scheme === 'http') {
    return { kind: 'remote', ordinal: reference.ordinal };
  }
  if (reference.scheme !== 'cid') {
    return { kind: 'other', ordinal: reference.ordinal };
  }

  const displayCid = displayReference(reference.url);
  if (reference.urlTruncated === true) {
    return unsupported(reference.ordinal, displayCid, 0, 'truncated-reference');
  }

  const key = referenceKey(reference.url);
  if (key === undefined) {
    return unsupported(reference.ordinal, displayCid, 0, 'malformed-reference');
  }
  referencedKeys.add(key);

  const matches = partsByKey.get(key) ?? [];
  if (matches.length > 1) {
    return cidResult(reference.ordinal, 'ambiguous', displayCid, matches.length);
  }
  if (!scopeComplete) {
    return unsupported(reference.ordinal, displayCid, matches.length, 'incomplete-scope');
  }
  if (matches.length === 0) {
    return cidResult(reference.ordinal, 'missing', displayCid, 0);
  }

  const part = matches[0];
  const matched = (state: CidResolutionState): CidReferenceResolution => ({
    ...cidResult(reference.ordinal, state, displayCid, 1),
    partPath: part.path,
    contentType: part.contentType,
    declaredAttachment: part.declaredAttachment,
  });

  if (part.contentType !== '' && !TYPE_TOKEN.test(part.contentType)) {
    return unsupported(reference.ordinal, displayCid, 1, 'malformed-content-type');
  }
  if (part.contentType === 'message/external-body') {
    return unsupported(reference.ordinal, displayCid, 1, 'external-body');
  }
  if (!IMAGE_TYPE.test(part.contentType)) {
    return matched('resolved-non-image');
  }
  if (!SUPPORTED_TRANSFER_ENCODINGS.has(part.transferEncoding)) {
    return unsupported(reference.ordinal, displayCid, 1, 'unknown-encoding');
  }
  return matched('resolved');
}

function cidResult(
  ordinal: number,
  state: CidResolutionState,
  displayCid: string,
  candidateCount: number
): CidReferenceResolution {
  return {
    kind: 'cid',
    ordinal,
    state,
    displayCid,
    candidateCount,
    partPath: undefined,
    contentType: undefined,
    declaredAttachment: undefined,
    unsupportedReason: undefined,
  };
}

function unsupported(
  ordinal: number,
  displayCid: string,
  candidateCount: number,
  reason: CidUnsupportedReason
): CidReferenceResolution {
  return { ...cidResult(ordinal, 'unsupported', displayCid, candidateCount), unsupportedReason: reason };
}

/**
 * Normalizes a `cid:` reference to the Content-ID it names: percent-decoded,
 * without angle brackets, lowercased. Returns undefined when the text is not a
 * usable `local@domain` identifier.
 */
function referenceKey(url: string): string | undefined {
  const match = CID_PREFIX.exec(url);
  if (match === null) return undefined;

  let decoded: string;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }

  const bare = unbracket(decoded.trim());
  return isUsableId(bare) && bare.includes('@') && !QUERY_OR_FRAGMENT.test(bare)
    ? bare.toLowerCase()
    : undefined;
}

/**
 * Redacted display text for a `cid:` reference. Query and fragment are cut
 * before redaction, because they can carry tokens and are not part of a Content-ID.
 */
function displayReference(url: string): string {
  return boundText(redactText(url.replace(/[?#].*$/s, '')), CID_DISPLAY_MAX_LENGTH);
}

function toPartRecord(item: MimeWalkItem): PartRecord {
  const { headers } = item.node;
  const rawContentId = headerValue(headers, 'content-id');
  const contentId = rawContentId === undefined ? '' : parseHeaderValue(rawContentId).value;
  const bare = unbracket(contentId);

  const cteHeader = headerValue(headers, 'content-transfer-encoding');
  const transferEncoding =
    cteHeader === undefined ? '7bit' : parseHeaderValue(cteHeader).value.toLowerCase();

  return {
    path: item.path,
    contentType: item.description.contentType,
    declaredAttachment: item.description.disposition === 'attachment',
    transferEncoding,
    key: isUsableId(bare) ? bare.toLowerCase() : undefined,
    displayCid: contentId === '' ? undefined : boundText(redactText(contentId), CID_DISPLAY_MAX_LENGTH),
  };
}

function unbracket(value: string): string {
  return value.startsWith('<') && value.endsWith('>') ? value.slice(1, -1) : value;
}

function isUsableId(value: string): boolean {
  return value.length > 0 && !FORBIDDEN_ID_CHARACTERS.test(value);
}
