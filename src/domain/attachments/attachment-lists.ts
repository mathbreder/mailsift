/**
 * Closed lists used by the attachment metadata rules. They are product
 * decisions, not exhaustive threat intelligence: changing a list changes
 * which names are reported, so every change must be reflected in
 * `docs/wiki/domain/attachment-metadata.md`.
 *
 * All extensions are lowercase and include the leading dot.
 */

/**
 * Final extensions that Windows or common mail clients can execute, or that
 * hand control to an interpreter or an installer.
 */
export const DANGEROUS_FINAL_EXTENSIONS: ReadonlySet<string> = new Set([
  '.exe',
  '.com',
  '.scr',
  '.pif',
  '.cpl',
  '.bat',
  '.cmd',
  '.msi',
  '.msp',
  '.msc',
  '.ps1',
  '.psm1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.hta',
  '.jar',
  '.lnk',
  '.reg',
  '.inf',
]);

/**
 * Formats that can carry VBA macros. Being in this list only means the format
 * is capable of holding macros; it never means a macro is present. Presence is
 * not verifiable from metadata, so no rule in this module reports a confirmed
 * macro.
 */
export const MACRO_CAPABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.docm',
  '.dotm',
  '.xlsm',
  '.xltm',
  '.xlam',
  '.xlsb',
  '.pptm',
  '.potm',
  '.ppam',
  '.ppsm',
  '.sldm',
  '.doc',
  '.dot',
  '.xls',
  '.xlt',
  '.xla',
  '.ppt',
  '.pot',
  '.pps',
  '.ppa',
]);

/**
 * Lowercase name tokens (split on any non-letter, non-digit character) that
 * say the file is protected by a password, for example `fatura-senha.pdf`.
 * The name is the only evidence: the file is never opened, so a match is a
 * possibility and never a confirmed protection.
 */
export const PASSWORD_PROTECTED_NAME_TOKENS: ReadonlySet<string> = new Set([
  'senha',
  'senhas',
  'password',
  'passwords',
  'passwd',
  'pwd',
  'protegido',
  'protegida',
  'protected',
  'criptografado',
  'criptografada',
  'encrypted',
]);

/**
 * Declared `Content-Type` values that are accepted for each extension that
 * the mismatch rule knows about. An extension missing from this map is
 * reported as unknown, never as a mismatch. Values are lowercase `type/subtype`.
 */
export const EXPECTED_CONTENT_TYPES: Readonly<Record<string, readonly string[]>> = {
  '.pdf': ['application/pdf'],
  '.txt': ['text/plain'],
  '.csv': ['text/csv', 'application/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'],
  '.jpg': ['image/jpeg', 'image/pjpeg'],
  '.jpeg': ['image/jpeg', 'image/pjpeg'],
  '.png': ['image/png'],
  '.gif': ['image/gif'],
  '.zip': ['application/zip', 'application/x-zip-compressed', 'application/x-zip'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  '.doc': ['application/msword'],
  '.xls': ['application/vnd.ms-excel'],
  '.ppt': ['application/vnd.ms-powerpoint'],
  '.docm': ['application/vnd.ms-word.document.macroenabled.12'],
  '.xlsm': ['application/vnd.ms-excel.sheet.macroenabled.12'],
  '.pptm': ['application/vnd.ms-powerpoint.presentation.macroenabled.12'],
  '.exe': [
    'application/x-msdownload',
    'application/x-msdos-program',
    'application/x-dosexec',
    'application/vnd.microsoft.portable-executable',
  ],
  '.js': [
    'application/javascript',
    'application/x-javascript',
    'text/javascript',
    'application/ecmascript',
    'text/ecmascript',
    'text/plain',
  ],
  '.vbs': ['text/vbscript', 'application/x-vbscript', 'text/plain'],
  '.bat': ['application/x-bat', 'application/x-msdos-program', 'text/plain'],
  '.jar': ['application/java-archive', 'application/x-java-archive', 'application/zip'],
};

/**
 * Declared types that name an executable payload. A mismatch with one of
 * these is reported as a detection rather than a possibility, because the
 * declared metadata itself describes an executable.
 */
export const EXECUTABLE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-dosexec',
  'application/vnd.microsoft.portable-executable',
  'application/x-msi',
  'application/x-bat',
]);

/**
 * Declared types that carry no information about the file format. A generic
 * type never proves a mismatch and is reported as unknown.
 */
export const GENERIC_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/octet-stream',
  'binary/octet-stream',
  'application/unknown',
  'application/x-unknown-content-type',
]);
