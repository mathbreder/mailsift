import { describe, expect, it } from 'vitest';
import {
  MACRO_CAPABLE_EXTENSIONS,
  assessAttachmentMetadata,
  detectExtensionContentTypeMismatch,
  detectMacroCapability,
} from '../../../src/domain/attachments';

describe('detectExtensionContentTypeMismatch: extension against declared type', () => {
  it('detects a PDF name declared as an executable type', () => {
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', 'application/x-msdownload')).toBe(
      'detected'
    );
  });

  it('reports a possibility for a non-executable mismatch', () => {
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', 'application/zip')).toBe('possible');
    expect(detectExtensionContentTypeMismatch('instalador.exe', 'text/plain')).toBe('possible');
  });

  it('accepts the expected type, ignoring case and parameters', () => {
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', 'application/pdf')).toBe(
      'not_detected'
    );
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', 'Application/PDF')).toBe(
      'not_detected'
    );
    expect(
      detectExtensionContentTypeMismatch('relatorio.pdf', 'application/pdf; name="relatorio.pdf"')
    ).toBe('not_detected');
  });

  it('accepts a declared executable type for an executable name', () => {
    expect(detectExtensionContentTypeMismatch('instalador.exe', 'application/x-msdownload')).toBe(
      'not_detected'
    );
  });

  it('checks the final extension of a double-extension name', () => {
    expect(
      detectExtensionContentTypeMismatch('relatorio.pdf.exe', 'application/x-msdownload')
    ).toBe('not_detected');
    expect(detectExtensionContentTypeMismatch('relatorio.exe.pdf', 'application/pdf')).toBe(
      'not_detected'
    );
  });

  it.each(['application/octet-stream', 'binary/octet-stream', 'Application/Octet-Stream'])(
    'treats the generic type %s as unknown, not as a mismatch',
    (declared) => {
      expect(detectExtensionContentTypeMismatch('relatorio.pdf', declared)).toBe('unknown');
      expect(detectExtensionContentTypeMismatch('instalador.exe', declared)).toBe('unknown');
    }
  );

  it('is unknown when the declared type is missing or malformed', () => {
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', undefined)).toBe('unknown');
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', null)).toBe('unknown');
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', '')).toBe('unknown');
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', 'not a type')).toBe('unknown');
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', '/')).toBe('unknown');
  });

  it('is unknown for an extension without an expected-type entry', () => {
    expect(detectExtensionContentTypeMismatch('arquivo.xyz', 'application/pdf')).toBe('unknown');
  });

  it('is unknown when the name has no extension', () => {
    expect(detectExtensionContentTypeMismatch('relatorio', 'application/x-msdownload')).toBe(
      'unknown'
    );
  });

  it('is unknown for a missing name, even with a declared type', () => {
    expect(detectExtensionContentTypeMismatch(undefined, 'application/x-msdownload')).toBe(
      'unknown'
    );
    expect(detectExtensionContentTypeMismatch('', 'application/pdf')).toBe('unknown');
  });

  it('does not throw for non-string declared types', () => {
    const declaredBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]) as unknown as string;
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', declaredBytes)).toBe('unknown');
    expect(detectExtensionContentTypeMismatch('relatorio.pdf', 42 as unknown as string)).toBe(
      'unknown'
    );
  });
});

describe('detectMacroCapability: capable formats, never confirmed macros', () => {
  it.each(['planilha.xlsm', 'documento.docm', 'apresentacao.pptm', 'PLANILHA.XLSM', 'modelo.dotm'])(
    'reports %s as possible, not detected',
    (name) => {
      expect(detectMacroCapability(name)).toBe('possible');
    }
  );

  it.each(['planilha.xlsx', 'documento.docx', 'relatorio.pdf'])(
    'does not report the non-macro format %s',
    (name) => {
      expect(detectMacroCapability(name)).toBe('not_detected');
    }
  );

  it('covers every entry of the macro-capable list', () => {
    for (const extension of MACRO_CAPABLE_EXTENSIONS) {
      expect(detectMacroCapability(`arquivo${extension}`)).toBe('possible');
    }
  });

  it('never reports a macro as detected, whatever the declared type says', () => {
    const macroDeclared = 'application/vnd.ms-excel.sheet.macroenabled.12';
    const assessment = assessAttachmentMetadata({
      filename: 'planilha.xlsm',
      contentType: macroDeclared,
    });

    expect(assessment.macroCapable).toBe('possible');
    expect(assessment.contentTypeMismatch).toBe('not_detected');
  });

  it('never reports macro presence for any input', () => {
    const inputs = [
      'planilha.xlsm',
      'planilha.xlsm.exe',
      'documento.docm ',
      'relatorio.pdf',
      '',
      undefined,
    ];
    for (const filename of inputs) {
      expect(assessAttachmentMetadata({ filename }).macroCapable).not.toBe('detected');
    }
  });

  it('reports a macro-capable name with a non-matching type as a mismatch possibility', () => {
    expect(detectExtensionContentTypeMismatch('planilha.xlsm', 'application/pdf')).toBe('possible');
  });

  it('is unknown for a missing name', () => {
    expect(detectMacroCapability(undefined)).toBe('unknown');
    expect(detectMacroCapability('   ')).toBe('unknown');
  });
});
