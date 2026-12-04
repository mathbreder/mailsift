import { describe, expect, it } from 'vitest';
import {
  MAX_ATTACHMENT_FILENAME_LENGTH,
  assessAttachmentMetadata,
  detectDangerousExtension,
  detectDangerousInnerExtension,
  detectDoubleExtension,
  parseExtensions,
} from '../../../src/domain/attachments';

describe('detectDangerousExtension: final extension on the closed list', () => {
  it.each(['relatorio.exe', 'instalador.msi', 'script.ps1', 'atalho.lnk', 'lote.bat'])(
    'detects %s',
    (name) => {
      expect(detectDangerousExtension(name)).toBe('detected');
    }
  );

  it.each(['RELATORIO.EXE', 'Instalador.Scr', 'script.PS1'])(
    'compares extensions case-insensitively (%s)',
    (name) => {
      expect(detectDangerousExtension(name)).toBe('detected');
    }
  );

  it.each(['relatorio.exe.', 'relatorio.exe ', 'relatorio.exe . ', 'relatorio.exe\t'])(
    'ignores trailing dots and spaces that Windows also ignores (%j)',
    (name) => {
      expect(detectDangerousExtension(name)).toBe('detected');
    }
  );

  it.each(['relatorio.pdf', 'planilha.xlsm', 'arquivo.zip', 'leiame.txt'])(
    'does not flag a safe extension (%s)',
    (name) => {
      expect(detectDangerousExtension(name)).toBe('not_detected');
    }
  );

  it('does not flag a dangerous word that is not the final extension', () => {
    expect(detectDangerousExtension('arquivo.exe.pdf')).toBe('not_detected');
  });

  it('does not flag a name without an extension', () => {
    expect(detectDangerousExtension('exe')).toBe('not_detected');
    expect(detectDangerousExtension('relatorio')).toBe('not_detected');
  });

  it('does not treat a version segment as an extension', () => {
    expect(parseExtensions('relatorio.1.0').finalExtension).toBeUndefined();
  });
});

describe('detectDoubleExtension: dangerous final after another extension', () => {
  it.each([
    'relatorio.pdf.exe',
    'RELATORIO.PDF.EXE',
    'relatorio.pdf   .exe',
    'relatorio.pdf. .exe',
    'relatorio.pdf. exe',
    'relatorio.pdf.exe.',
    'relatorio.pdf.exe ',
    'relatorio.docx...scr',
  ])('detects %j', (name) => {
    expect(detectDoubleExtension(name)).toBe('detected');
  });

  it.each([
    'relatorio.pdf',
    'relatorio.tar.gz',
    'relatorio.pdf.txt',
    'relatorio.exe',
    'relatorio.pdf x.exe',
    'versao.1.0.exe',
  ])('does not detect %j as a double extension', (name) => {
    expect(detectDoubleExtension(name)).toBe('not_detected');
  });

  it('separates the previous and final extensions with padding', () => {
    expect(parseExtensions('relatorio.pdf   .exe')).toEqual({
      finalExtension: '.exe',
      previousExtension: '.pdf',
    });
    expect(parseExtensions('relatorio.pdf. exe')).toEqual({
      finalExtension: '.exe',
      previousExtension: '.pdf',
    });
  });
});

describe('detectDangerousInnerExtension: dangerous extension hidden before a harmless one', () => {
  it('reports a possibility for a reversed double extension', () => {
    expect(detectDangerousInnerExtension('fatura.exe.pdf')).toBe('possible');
  });

  it('does not report a dangerous final extension as inner', () => {
    expect(detectDangerousInnerExtension('relatorio.pdf.exe')).toBe('not_detected');
  });

  it('does not report a name with a single harmless extension', () => {
    expect(detectDangerousInnerExtension('fatura.pdf')).toBe('not_detected');
  });
});

describe('malformed and oversized names', () => {
  const malformed: readonly unknown[] = [undefined, null, '', '   ', '...', ' . ', 42, {}, [], true];

  it.each(malformed.map((value) => [String(JSON.stringify(value) ?? value), value] as const))(
    'returns unknown without throwing for %s',
    (_label, value) => {
      const filename = value as string | null | undefined;
      expect(detectDangerousExtension(filename)).toBe('unknown');
      expect(detectDoubleExtension(filename)).toBe('unknown');
      expect(detectDangerousInnerExtension(filename)).toBe('unknown');
      expect(() => assessAttachmentMetadata({ filename: value as string })).not.toThrow();
    }
  );

  it('reports a name over the limit as too_long and unknown, never negative', () => {
    const oversized = `${'a'.repeat(MAX_ATTACHMENT_FILENAME_LENGTH)}.exe`;
    const assessment = assessAttachmentMetadata({ filename: oversized });

    expect(oversized.length).toBeGreaterThan(MAX_ATTACHMENT_FILENAME_LENGTH);
    expect(assessment.nameStatus).toBe('too_long');
    expect(assessment.dangerousExtension).toBe('unknown');
    expect(assessment.doubleExtension).toBe('unknown');
    expect(assessment.bidiControls).toBe('unknown');
    expect(assessment.finalExtension).toBeUndefined();
  });

  it('analyzes a name exactly at the limit', () => {
    const atLimit = `${'a'.repeat(MAX_ATTACHMENT_FILENAME_LENGTH - 4)}.exe`;

    expect(atLimit.length).toBe(MAX_ATTACHMENT_FILENAME_LENGTH);
    expect(assessAttachmentMetadata({ filename: atLimit }).dangerousExtension).toBe('detected');
  });

  it('does not flag a long benign name', () => {
    const longBenign = `${'relatorio-anual-'.repeat(50)}.pdf`;
    const assessment = assessAttachmentMetadata({ filename: longBenign });

    expect(assessment.nameStatus).toBe('analyzed');
    expect(assessment.dangerousExtension).toBe('not_detected');
    expect(assessment.doubleExtension).toBe('not_detected');
  });

  it('detects a double extension placed after a long padded prefix', () => {
    const padded = `relatorio.pdf${' '.repeat(1000)}.exe`;

    expect(padded.length).toBeLessThanOrEqual(MAX_ATTACHMENT_FILENAME_LENGTH);
    expect(detectDoubleExtension(padded)).toBe('detected');
  });
});
