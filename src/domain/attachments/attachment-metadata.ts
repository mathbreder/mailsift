/**
 * Pure rules over attachment metadata: the file name and the declared
 * `contentType` of a file part, both already extracted by the MIME layer.
 *
 * SECURITY: these functions never receive attachment bytes and never read
 * them. They do not decode, hash, or fetch anything. A finding means the
 * metadata says so; it never proves that the file is malicious.
 *
 * Every rule returns one of four values:
 * - `detected`: verifiable from the name or the declared type alone.
 * - `possible`: depends on declared metadata or on capability, not on content.
 * - `not_detected`: the complete name was analyzed and the rule does not apply.
 * - `unknown`: the name or type was missing, malformed, too long, or generic.
 *   Unknown is never reported as a negative.
 */

import {
  displayFilename,
  listBidiControlCodePoints,
  parseExtensions,
  resolveFilename,
  type NameExtensions,
} from './attachment-filename.js';
import {
  DANGEROUS_FINAL_EXTENSIONS,
  EXECUTABLE_CONTENT_TYPES,
  EXPECTED_CONTENT_TYPES,
  GENERIC_CONTENT_TYPES,
  MACRO_CAPABLE_EXTENSIONS,
  PASSWORD_PROTECTED_NAME_TOKENS,
} from './attachment-lists.js';

export type Finding = 'detected' | 'possible' | 'not_detected' | 'unknown';

export type NameStatus = 'analyzed' | 'missing' | 'too_long';

export interface AttachmentMetadataInput {
  readonly filename?: string | null;
  readonly contentType?: string | null;
}

export interface AttachmentMetadataAssessment {
  readonly nameStatus: NameStatus;
  /** Lowercase final extension of the complete name, if the name was analyzed. */
  readonly finalExtension: string | undefined;
  /** Final extension is on the closed dangerous list. */
  readonly dangerousExtension: Finding;
  /** A dangerous final extension is preceded by another extension (`relatorio.pdf.exe`). */
  readonly doubleExtension: Finding;
  /** A dangerous extension appears before a harmless final one (`fatura.exe.pdf`). */
  readonly dangerousInnerExtension: Finding;
  /** The declared `contentType` disagrees with the final extension. */
  readonly contentTypeMismatch: Finding;
  /** The format can carry macros. This never means a macro is present. */
  readonly macroCapable: Finding;
  /** Bidi controls are present in the complete name. */
  readonly bidiControls: Finding;
  /** The complete name says the file is password protected. Never verified. */
  readonly passwordProtectedName: Finding;
  /** Distinct bidi control code points, as `U+XXXX`, in order of appearance. */
  readonly bidiControlCodePoints: readonly string[];
  /** Truncated, sanitized form of the complete name, for display only. */
  readonly displayFilename: string;
}

type NameAnalysis =
  | { readonly status: 'analyzed'; readonly name: string; readonly extensions: NameExtensions }
  | { readonly status: 'missing' | 'too_long' };

/**
 * Flags a final extension that can execute code or hand control to an
 * interpreter or installer. Detected from the name alone, so high confidence.
 */
export function detectDangerousExtension(filename: string | null | undefined): Finding {
  const analysis = analyzeName(filename);
  if (analysis.status !== 'analyzed') return 'unknown';

  const finalExtension = analysis.extensions.finalExtension;
  return finalExtension !== undefined && DANGEROUS_FINAL_EXTENSIONS.has(finalExtension)
    ? 'detected'
    : 'not_detected';
}

/**
 * Flags a dangerous final extension that follows another extension. Spaces and
 * dots between the two are padding, so `relatorio.pdf .exe` and
 * `relatorio.pdf. exe` do not hide the pattern.
 */
export function detectDoubleExtension(filename: string | null | undefined): Finding {
  const analysis = analyzeName(filename);
  if (analysis.status !== 'analyzed') return 'unknown';

  const { finalExtension, previousExtension } = analysis.extensions;
  return previousExtension !== undefined &&
    finalExtension !== undefined &&
    DANGEROUS_FINAL_EXTENSIONS.has(finalExtension)
    ? 'detected'
    : 'not_detected';
}

/**
 * Flags a dangerous extension that is hidden before a harmless final one, the
 * reverse of a double extension. Only a possibility, because a harmless final
 * extension is also the normal name of many safe files.
 */
export function detectDangerousInnerExtension(filename: string | null | undefined): Finding {
  const analysis = analyzeName(filename);
  if (analysis.status !== 'analyzed') return 'unknown';

  const { finalExtension, previousExtension } = analysis.extensions;
  return previousExtension !== undefined &&
    DANGEROUS_FINAL_EXTENSIONS.has(previousExtension) &&
    (finalExtension === undefined || !DANGEROUS_FINAL_EXTENSIONS.has(finalExtension))
    ? 'possible'
    : 'not_detected';
}

/**
 * Compares the final extension with the declared `contentType`. Unknown when
 * the type is missing or generic (`application/octet-stream`), or when the
 * extension has no expected types. A declared executable type is a detection;
 * any other disagreement is only a possibility.
 */
export function detectExtensionContentTypeMismatch(
  filename: string | null | undefined,
  contentType: string | null | undefined
): Finding {
  const analysis = analyzeName(filename);
  if (analysis.status !== 'analyzed') return 'unknown';

  const declared = normalizeContentType(contentType);
  if (declared === undefined || GENERIC_CONTENT_TYPES.has(declared)) return 'unknown';

  const finalExtension = analysis.extensions.finalExtension;
  if (finalExtension === undefined) return 'unknown';

  const expected = EXPECTED_CONTENT_TYPES[finalExtension];
  if (expected === undefined) return 'unknown';
  if (expected.includes(declared)) return 'not_detected';
  if (EXECUTABLE_CONTENT_TYPES.has(declared)) return 'detected';
  return 'possible';
}

/**
 * Reports a format that can carry macros. Returns `possible` and never
 * `detected`: a macro-capable extension says nothing about whether a macro is
 * present, and presence cannot be checked from metadata.
 */
export function detectMacroCapability(filename: string | null | undefined): Finding {
  const analysis = analyzeName(filename);
  if (analysis.status !== 'analyzed') return 'unknown';

  const finalExtension = analysis.extensions.finalExtension;
  return finalExtension !== undefined && MACRO_CAPABLE_EXTENSIONS.has(finalExtension)
    ? 'possible'
    : 'not_detected';
}

/**
 * Detects bidi controls in the complete name. Detection runs before any
 * display truncation, so a control placed after the visible part is still found.
 */
export function detectBidiControls(filename: string | null | undefined): Finding {
  const analysis = analyzeName(filename);
  if (analysis.status !== 'analyzed') return 'unknown';

  return listBidiControlCodePoints(analysis.name).length > 0 ? 'detected' : 'not_detected';
}

/**
 * Flags a name whose tokens include a password marker such as `senha` or
 * `password`. Returns `possible` only: the password is not checked, the file
 * is not opened, and a name can contain these words without protection.
 */
export function detectPasswordProtectedName(filename: string | null | undefined): Finding {
  const analysis = analyzeName(filename);
  if (analysis.status !== 'analyzed') return 'unknown';

  const tokens = analysis.name.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return tokens.some((token) => PASSWORD_PROTECTED_NAME_TOKENS.has(token)) ? 'possible' : 'not_detected';
}

/**
 * Runs every rule over one file part and returns the results together. Inputs
 * that are not strings are treated as missing, so the result is unknown rather
 * than an exception or a false positive.
 */
export function assessAttachmentMetadata(
  input: AttachmentMetadataInput | null | undefined
): AttachmentMetadataAssessment {
  const filename = typeof input === 'object' && input !== null ? input.filename : undefined;
  const contentType = typeof input === 'object' && input !== null ? input.contentType : undefined;
  const analysis = analyzeName(filename);
  const codePoints =
    analysis.status === 'analyzed' ? listBidiControlCodePoints(analysis.name) : [];

  return {
    nameStatus: analysis.status,
    finalExtension: analysis.status === 'analyzed' ? analysis.extensions.finalExtension : undefined,
    dangerousExtension: detectDangerousExtension(filename),
    doubleExtension: detectDoubleExtension(filename),
    dangerousInnerExtension: detectDangerousInnerExtension(filename),
    contentTypeMismatch: detectExtensionContentTypeMismatch(filename, contentType),
    macroCapable: detectMacroCapability(filename),
    bidiControls: detectBidiControls(filename),
    passwordProtectedName: detectPasswordProtectedName(filename),
    bidiControlCodePoints: codePoints,
    displayFilename: displayFilename(typeof filename === 'string' ? filename : undefined),
  };
}

function analyzeName(filename: unknown): NameAnalysis {
  const resolution = resolveFilename(filename);
  if (resolution.status !== 'analyzed') return { status: resolution.status };
  return {
    status: 'analyzed',
    name: resolution.name,
    extensions: parseExtensions(resolution.name),
  };
}

/**
 * Lowercases a declared type and drops its parameters. Returns undefined for
 * non-strings, empty values, and values that are not `type/subtype`.
 */
function normalizeContentType(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 255) return undefined;
  const value = raw.split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(value) ? value : undefined;
}
