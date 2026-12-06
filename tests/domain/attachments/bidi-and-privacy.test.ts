import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DISPLAY_FILENAME_MAX_LENGTH,
  assessAttachmentMetadata,
  detectBidiControls,
  displayFilename,
  listBidiControlCodePoints,
} from '../../../src/domain/attachments';

const BIDI_CONTROLS: readonly string[] = [
  '‪',
  '‫',
  '‬',
  '‭',
  '‮',
  '⁦',
  '⁧',
  '⁨',
  '⁩',
];

describe('detectBidiControls: bidirectional controls in the name', () => {
  it.each(BIDI_CONTROLS)('detects the control %j', (control) => {
    expect(detectBidiControls(`relatorio${control}pdf.exe`)).toBe('detected');
  });

  it('detects the right-to-left override used to disguise an extension', () => {
    expect(detectBidiControls('relatorio‮fdp.exe')).toBe('detected');
  });

  it('does not report a name without bidi controls', () => {
    expect(detectBidiControls('relatorio.pdf')).toBe('not_detected');
  });

  it('leaves left-to-right and right-to-left marks out of scope', () => {
    expect(detectBidiControls('relatorio‎pdf')).toBe('not_detected');
    expect(detectBidiControls('relatorio‏pdf')).toBe('not_detected');
  });

  it('is unknown for a missing name', () => {
    expect(detectBidiControls(undefined)).toBe('unknown');
  });

  it('lists distinct code points in order of first appearance', () => {
    expect(listBidiControlCodePoints('‮a⁦b‮⁩')).toEqual([
      'U+202E',
      'U+2066',
      'U+2069',
    ]);
  });
});

describe('analysis runs on the complete name, never on the displayed form', () => {
  it('detects a bidi control placed after the displayed part', () => {
    const name = `${'a'.repeat(150)}‮tdc.exe`;
    const assessment = assessAttachmentMetadata({ filename: name });

    expect(assessment.displayFilename.length).toBeLessThanOrEqual(DISPLAY_FILENAME_MAX_LENGTH);
    expect(assessment.displayFilename.includes('‮')).toBe(false);
    expect(assessment.bidiControls).toBe('detected');
    expect(assessment.bidiControlCodePoints).toEqual(['U+202E']);
    expect(assessment.dangerousExtension).toBe('detected');
  });

  it('detects a double extension placed after the displayed part', () => {
    const name = `${'b'.repeat(120)}.pdf.exe`;
    const assessment = assessAttachmentMetadata({ filename: name });

    expect(assessment.displayFilename.endsWith('.exe')).toBe(false);
    expect(assessment.doubleExtension).toBe('detected');
  });

  it('keeps the full name in the analysis even when the display form is the same length', () => {
    const exact = `${'c'.repeat(DISPLAY_FILENAME_MAX_LENGTH - 4)}.exe`;
    expect(exact.length).toBe(DISPLAY_FILENAME_MAX_LENGTH);
    expect(assessAttachmentMetadata({ filename: exact }).dangerousExtension).toBe('detected');
  });
});

describe('displayFilename: derived, truncated, sanitized form', () => {
  it('returns a short name unchanged', () => {
    expect(displayFilename('relatorio.pdf')).toBe('relatorio.pdf');
  });

  it('removes bidi and control characters', () => {
    expect(displayFilename('rel‮atorio\u0007.pdf')).toBe('relatorio.pdf');
  });

  it('truncates to the limit with an ellipsis and keeps the prefix of the full name', () => {
    const name = `${'d'.repeat(200)}.exe`;
    const shown = displayFilename(name);

    expect(Array.from(shown).length).toBe(DISPLAY_FILENAME_MAX_LENGTH);
    expect(shown.endsWith('…')).toBe(true);
    expect(shown).toBe(`${'d'.repeat(DISPLAY_FILENAME_MAX_LENGTH - 1)}…`);
    expect(name.startsWith(shown.slice(0, -1))).toBe(true);
  });

  it('counts code points, not UTF-16 units', () => {
    const name = `${'😀'.repeat(100)}.pdf`;
    const shown = displayFilename(name, 10);

    expect(Array.from(shown).length).toBe(10);
    expect(shown).toBe(`${'😀'.repeat(9)}…`);
  });

  it('falls back to the default limit for an invalid limit', () => {
    const name = 'e'.repeat(200);
    expect(Array.from(displayFilename(name, Number.NaN)).length).toBe(DISPLAY_FILENAME_MAX_LENGTH);
    expect(Array.from(displayFilename(name, 0)).length).toBe(DISPLAY_FILENAME_MAX_LENGTH);
  });

  it('returns an empty string for a non-string name', () => {
    expect(displayFilename(undefined)).toBe('');
    expect(displayFilename(null)).toBe('');
  });
});

describe('privacy invariants', () => {
  const SOURCE_DIR = join(
    fileURLToPath(new URL('../../..', import.meta.url)),
    'src/domain/attachments'
  );

  const FORBIDDEN_TOKENS = [
    /\bUint8Array\b/,
    /\bArrayBuffer\b/,
    /\bBuffer\b/,
    /\bBlob\b/,
    /\bTextDecoder\b/,
    /\bfetch\s*\(/,
    /\bcrypto\b/,
    /\bcreateHash\b/,
    /from\s*['"]node:/,
  ];

  it('no module in src/domain/attachments references bytes, hashing, or I/O', () => {
    const files = readdirSync(SOURCE_DIR).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);

    const violations = files.flatMap((file) => {
      const source = readFileSync(join(SOURCE_DIR, file), 'utf8');
      return FORBIDDEN_TOKENS.filter((token) => token.test(source)).map(
        (token) => `${file}: ${token.source}`
      );
    });
    expect(violations).toEqual([]);
  });

  it('treats byte input as missing, without reading it', () => {
    const bytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
    const assessment = assessAttachmentMetadata({
      filename: bytes as unknown as string,
      contentType: bytes as unknown as string,
    });

    expect(assessment.nameStatus).toBe('missing');
    expect(assessment.dangerousExtension).toBe('unknown');
    expect(assessment.contentTypeMismatch).toBe('unknown');
    expect(assessment.displayFilename).toBe('');
  });

  it('never returns the full name of a long name in the assessment', () => {
    const marker = 'x'.repeat(150);
    const name = `relatorio-confidencial-${marker}.pdf.exe`;
    const assessment = assessAttachmentMetadata({ filename: name });
    const serialized = JSON.stringify(assessment);

    expect(assessment.displayFilename.length).toBeLessThan(name.length);
    expect(serialized.includes(marker)).toBe(false);
    expect(serialized.includes(name)).toBe(false);
  });

  it('returns only display-safe fields in the assessment', () => {
    const assessment = assessAttachmentMetadata({ filename: 'relatorio.pdf.exe' });

    expect(Object.keys(assessment).sort()).toEqual(
      [
        'bidiControlCodePoints',
        'bidiControls',
        'contentTypeMismatch',
        'dangerousExtension',
        'dangerousInnerExtension',
        'displayFilename',
        'doubleExtension',
        'finalExtension',
        'macroCapable',
        'nameStatus',
        'passwordProtectedName',
      ].sort()
    );
  });
});

describe('assessAttachmentMetadata: malformed input never throws', () => {
  it.each([undefined, null, 0, 'texto', [], {}])('accepts %j as input', (input) => {
    expect(() => assessAttachmentMetadata(input as never)).not.toThrow();
  });

  it('returns all name-based findings unknown for empty input', () => {
    const assessment = assessAttachmentMetadata({});

    expect(assessment.nameStatus).toBe('missing');
    expect(assessment.dangerousExtension).toBe('unknown');
    expect(assessment.doubleExtension).toBe('unknown');
    expect(assessment.dangerousInnerExtension).toBe('unknown');
    expect(assessment.contentTypeMismatch).toBe('unknown');
    expect(assessment.macroCapable).toBe('unknown');
    expect(assessment.bidiControls).toBe('unknown');
    expect(assessment.bidiControlCodePoints).toEqual([]);
  });
});
