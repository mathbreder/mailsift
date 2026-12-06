/**
 * Maps attachment metadata findings to named signals with a stable id,
 * severity and weight. Pure: no bytes, no I/O, no Thunderbird API.
 *
 * A signal carries only its id, severity, weight and, when aggregated, a
 * count. It never carries the file name, so signals are safe to persist.
 *
 * Overlap with the legacy `attachment.dangerous_extension` rule
 * (`security-signal-detector.ts`): that rule fires whenever the raw text after
 * the last dot, lowercased, is in `DANGEROUS_EXTENSIONS`. The dangerous-final
 * and double-extension signals here fire only when that legacy check does not
 * cover the name, so a name is never counted twice for the same fact.
 */

import { DANGEROUS_EXTENSIONS, lastExtension } from '../security-signal-detector.js';
import { assessAttachmentMetadata, type AttachmentMetadataInput } from './attachment-metadata.js';

export type AttachmentSignalSeverity = 'high' | 'medium' | 'low';

export const ATTACHMENT_SIGNAL_DEFINITIONS = {
  dangerousFinalExtension: {
    id: 'attachment.metadata.dangerous_final_extension',
    severity: 'high',
    weight: 30,
  },
  doubleExtension: {
    id: 'attachment.metadata.double_extension',
    severity: 'medium',
    weight: 15,
  },
  hiddenDangerousExtension: {
    id: 'attachment.metadata.hidden_dangerous_extension',
    severity: 'low',
    weight: 5,
  },
  bidiControl: {
    id: 'attachment.metadata.bidi_control',
    severity: 'medium',
    weight: 15,
  },
  executableContentTypeMismatch: {
    id: 'attachment.metadata.executable_content_type_mismatch',
    severity: 'high',
    weight: 30,
  },
  contentTypeMismatch: {
    id: 'attachment.metadata.content_type_mismatch',
    severity: 'low',
    weight: 5,
  },
  passwordProtectedName: {
    id: 'attachment.metadata.password_protected_name',
    severity: 'low',
    weight: 5,
  },
  macroCapable: {
    id: 'attachment.metadata.macro_capable',
    severity: 'low',
    weight: 5,
  },
} as const satisfies Record<string, { readonly id: string; readonly severity: AttachmentSignalSeverity; readonly weight: number }>;

export type AttachmentSignalKey = keyof typeof ATTACHMENT_SIGNAL_DEFINITIONS;

export type AttachmentSignalId = (typeof ATTACHMENT_SIGNAL_DEFINITIONS)[AttachmentSignalKey]['id'];

export interface AttachmentSignal {
  readonly id: AttachmentSignalId;
  readonly severity: AttachmentSignalSeverity;
  readonly weight: number;
}

export interface AttachmentSignalCount extends AttachmentSignal {
  /** Number of attachments on the message that raised this signal. */
  readonly count: number;
}

/**
 * Returns the signals raised by one file part. The legacy overlap check uses
 * the raw name, exactly as the legacy rule reads it.
 */
export function attachmentSignalsFor(
  input: AttachmentMetadataInput | null | undefined
): readonly AttachmentSignal[] {
  const assessment = assessAttachmentMetadata(input);
  const rawName = typeof input === 'object' && input !== null && typeof input.filename === 'string'
    ? input.filename
    : undefined;
  const legacyCovers = rawName !== undefined && DANGEROUS_EXTENSIONS.includes(lastExtension(rawName));

  const signals: AttachmentSignal[] = [];
  const add = (definition: (typeof ATTACHMENT_SIGNAL_DEFINITIONS)[AttachmentSignalKey]): void => {
    signals.push({ id: definition.id, severity: definition.severity, weight: definition.weight });
  };

  if (assessment.dangerousExtension === 'detected' && !legacyCovers) {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.dangerousFinalExtension);
  }
  if (assessment.doubleExtension === 'detected' && !legacyCovers) {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.doubleExtension);
  }
  if (assessment.dangerousInnerExtension === 'possible') {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.hiddenDangerousExtension);
  }
  if (assessment.bidiControls === 'detected') {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.bidiControl);
  }
  if (assessment.contentTypeMismatch === 'detected') {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.executableContentTypeMismatch);
  } else if (assessment.contentTypeMismatch === 'possible') {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.contentTypeMismatch);
  }
  if (assessment.passwordProtectedName === 'possible') {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.passwordProtectedName);
  }
  if (assessment.macroCapable === 'possible') {
    add(ATTACHMENT_SIGNAL_DEFINITIONS.macroCapable);
  }

  return signals;
}

/**
 * Aggregates the signals of every file part on a message into one entry per
 * signal id, with the number of attachments that raised it. Entries follow
 * the order of `ATTACHMENT_SIGNAL_DEFINITIONS`, and signals with no
 * attachment are omitted.
 */
export function countAttachmentSignals(
  inputs: readonly (AttachmentMetadataInput | null | undefined)[]
): readonly AttachmentSignalCount[] {
  const counts = new Map<AttachmentSignalId, number>();
  for (const input of inputs) {
    for (const signal of new Set(attachmentSignalsFor(input).map((s) => s.id))) {
      counts.set(signal, (counts.get(signal) ?? 0) + 1);
    }
  }

  return Object.values(ATTACHMENT_SIGNAL_DEFINITIONS)
    .filter((definition) => counts.has(definition.id))
    .map((definition) => ({
      id: definition.id,
      severity: definition.severity,
      weight: definition.weight,
      count: counts.get(definition.id) ?? 0,
    }));
}
