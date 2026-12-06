export {
  DANGEROUS_FINAL_EXTENSIONS,
  EXECUTABLE_CONTENT_TYPES,
  EXPECTED_CONTENT_TYPES,
  GENERIC_CONTENT_TYPES,
  MACRO_CAPABLE_EXTENSIONS,
  PASSWORD_PROTECTED_NAME_TOKENS,
} from './attachment-lists.js';
export {
  DISPLAY_FILENAME_MAX_LENGTH,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  displayFilename,
  listBidiControlCodePoints,
  parseExtensions,
  resolveFilename,
  type FilenameResolution,
  type NameExtensions,
} from './attachment-filename.js';
export {
  assessAttachmentMetadata,
  detectBidiControls,
  detectDangerousExtension,
  detectDangerousInnerExtension,
  detectDoubleExtension,
  detectExtensionContentTypeMismatch,
  detectMacroCapability,
  detectPasswordProtectedName,
  type AttachmentMetadataAssessment,
  type AttachmentMetadataInput,
  type Finding,
  type NameStatus,
} from './attachment-metadata.js';
export {
  ATTACHMENT_SIGNAL_DEFINITIONS,
  attachmentSignalsFor,
  countAttachmentSignals,
  type AttachmentSignal,
  type AttachmentSignalCount,
  type AttachmentSignalId,
  type AttachmentSignalKey,
  type AttachmentSignalSeverity,
} from './attachment-signals.js';
