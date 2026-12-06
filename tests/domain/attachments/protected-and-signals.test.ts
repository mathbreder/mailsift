import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_SIGNAL_DEFINITIONS,
  assessAttachmentMetadata,
  attachmentSignalsFor,
  countAttachmentSignals,
  detectPasswordProtectedName,
  type AttachmentSignal,
} from '../../../src/domain/attachments';
import { DANGEROUS_EXTENSIONS } from '../../../src/domain/security-signal-detector';

const MAX_LENGTH_NAME = 1024;

describe('detectPasswordProtectedName: password marker in the name', () => {
  it.each([
    'fatura-senha.pdf',
    'Relatorio_PASSWORD.docx',
    'dados protegido.zip',
    'arquivo.criptografado.pdf',
    'contrato (encrypted).pdf',
    'senhas.xlsx',
  ])('reports a possibility for %j', (filename) => {
    expect(detectPasswordProtectedName(filename)).toBe('possible');
  });

  it.each(['relatorio.final.v2.pdf', 'passwordless.pdf', 'fatura.pdf', 'protegidos-2026.pdf'])(
    'does not report %j, because the marker is not a whole token',
    (filename) => {
      expect(detectPasswordProtectedName(filename)).toBe('not_detected');
    }
  );

  it('finds the marker when a control character separates it from the rest of the name', () => {
    expect(detectPasswordProtectedName('fatura\u0007senha.pdf')).toBe('possible');
  });

  it('does not open the file or read a password: the result is a name-only possibility', () => {
    const assessment = assessAttachmentMetadata({ filename: 'fatura-senha.pdf', contentType: 'application/pdf' });
    expect(assessment.passwordProtectedName).toBe('possible');
    expect(assessment.dangerousExtension).toBe('not_detected');
  });

  it('returns unknown for missing, empty, and over-length names', () => {
    expect(detectPasswordProtectedName(undefined)).toBe('unknown');
    expect(detectPasswordProtectedName(null)).toBe('unknown');
    expect(detectPasswordProtectedName('   ')).toBe('unknown');
    expect(detectPasswordProtectedName('.')).toBe('unknown');
    expect(detectPasswordProtectedName(`${'a'.repeat(MAX_LENGTH_NAME)}-senha.pdf`)).toBe('unknown');
  });
});

describe('assessAttachmentMetadata: malformed names stay unknown or not detected', () => {
  it('handles a name that is only an extension', () => {
    const assessment = assessAttachmentMetadata({ filename: '.exe' });
    expect(assessment.nameStatus).toBe('analyzed');
    expect(assessment.doubleExtension).toBe('not_detected');
    expect(assessment.passwordProtectedName).toBe('not_detected');
  });

  it('handles an isolated control character without a detection', () => {
    const assessment = assessAttachmentMetadata({ filename: '\u0007' });
    expect(assessment.dangerousExtension).toBe('not_detected');
    expect(assessment.doubleExtension).toBe('not_detected');
    expect(assessment.bidiControls).toBe('not_detected');
  });

  it('marks a name over the length limit as unknown for every name rule', () => {
    const assessment = assessAttachmentMetadata({ filename: `${'a'.repeat(MAX_LENGTH_NAME)}.exe` });
    expect(assessment.nameStatus).toBe('too_long');
    expect(assessment.dangerousExtension).toBe('unknown');
    expect(assessment.passwordProtectedName).toBe('unknown');
    expect(attachmentSignalsFor({ filename: `${'a'.repeat(MAX_LENGTH_NAME)}.exe` })).toEqual([]);
  });
});

describe('attachmentSignalsFor: positive cases', () => {
  it('reports a dangerous final extension hidden by trailing padding that the legacy rule misses', () => {
    expect(attachmentSignalsFor({ filename: 'relatorio.exe ' })).toEqual([
      toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.dangerousFinalExtension),
    ]);
    expect(attachmentSignalsFor({ filename: 'relatorio.pdf.exe.' })).toEqual([
      ATTACHMENT_SIGNAL_DEFINITIONS.dangerousFinalExtension,
      ATTACHMENT_SIGNAL_DEFINITIONS.doubleExtension,
    ].map(toSignal));
  });

  it('reports the right-to-left override as a bidi control, while the legacy rule covers the .exe', () => {
    const signals = attachmentSignalsFor({ filename: 'invoice‮fdp.exe' });
    expect(signals).toEqual([toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.bidiControl)]);
  });

  it('reports a hidden dangerous extension before a harmless final one', () => {
    expect(attachmentSignalsFor({ filename: 'fatura.exe.pdf' })).toEqual([
      toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.hiddenDangerousExtension),
    ]);
  });

  it('reports an executable declared type on a non-executable name as high severity', () => {
    expect(
      attachmentSignalsFor({ filename: 'relatorio.pdf', contentType: 'application/x-msdownload' })
    ).toEqual([toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.executableContentTypeMismatch)]);
  });

  it('reports a non-executable type disagreement as low severity', () => {
    expect(attachmentSignalsFor({ filename: 'relatorio.zip', contentType: 'application/pdf' })).toEqual([
      toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.contentTypeMismatch),
    ]);
  });

  it('reports a password marker and a macro-capable format, without confirming either', () => {
    expect(attachmentSignalsFor({ filename: 'fatura-senha.pdf' })).toEqual([
      toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.passwordProtectedName),
    ]);
    expect(attachmentSignalsFor({ filename: 'planilha.xlsm' })).toEqual([
      toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.macroCapable),
    ]);
  });
});

describe('attachmentSignalsFor: negative cases', () => {
  it.each(['relatorio.pdf', 'contrato.docx', 'relatorio.final.v2.pdf', 'foto.jpg'])(
    'raises no signal for the ordinary name %j',
    (filename) => {
      expect(attachmentSignalsFor({ filename, contentType: undefined })).toEqual([]);
    }
  );

  it('raises no signal for a declared type that matches the extension', () => {
    expect(attachmentSignalsFor({ filename: 'relatorio.pdf', contentType: 'application/pdf' })).toEqual([]);
  });

  it('raises no signal for a generic declared type', () => {
    expect(
      attachmentSignalsFor({ filename: 'relatorio.pdf', contentType: 'application/octet-stream' })
    ).toEqual([]);
  });

  it('raises no signal for missing input', () => {
    expect(attachmentSignalsFor(undefined)).toEqual([]);
    expect(attachmentSignalsFor(null)).toEqual([]);
    expect(attachmentSignalsFor({ filename: undefined })).toEqual([]);
  });
});

describe('attachmentSignalsFor: overlap with the legacy attachment.dangerous_extension rule', () => {
  it.each([
    'relatorio.exe',
    'RELATORIO.EXE',
    'fatura.pdf.exe',
    'relatorio.docx .scr',
    'relatorio.pdf   .exe',
    'app.bat',
    'pacote.ps1',
  ])('does not repeat the legacy signal for %j', (filename) => {
    expect(attachmentSignalsFor({ filename })).toEqual([]);
  });

  it('covers only the final extensions that the legacy list does not know', () => {
    expect(DANGEROUS_EXTENSIONS).not.toContain('.pif');
    expect(attachmentSignalsFor({ filename: 'relatorio.pif' })).toEqual([
      toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.dangerousFinalExtension),
    ]);
    expect(attachmentSignalsFor({ filename: 'relatorio.pif ' })).toEqual([
      toSignal(ATTACHMENT_SIGNAL_DEFINITIONS.dangerousFinalExtension),
    ]);
  });
});

describe('countAttachmentSignals: per-message aggregation without names', () => {
  it('counts attachments per signal id and keeps catalog order', () => {
    const counts = countAttachmentSignals([
      { filename: 'fatura-senha.pdf' },
      { filename: 'planilha-senha.xlsm' },
      { filename: 'relatorio.final.v2.pdf' },
      { filename: 'invoice‮fdp.exe' },
    ]);

    expect(counts).toEqual([
      { ...ATTACHMENT_SIGNAL_DEFINITIONS.bidiControl, count: 1 },
      { ...ATTACHMENT_SIGNAL_DEFINITIONS.passwordProtectedName, count: 2 },
      { ...ATTACHMENT_SIGNAL_DEFINITIONS.macroCapable, count: 1 },
    ].sort((a, b) => catalogIndex(a.id) - catalogIndex(b.id)));
  });

  it('never serializes a file name into the aggregated result', () => {
    const counts = countAttachmentSignals([{ filename: 'contrato-senha-privado.pdf' }]);
    expect(JSON.stringify(counts)).not.toContain('contrato');
    expect(JSON.stringify(counts)).not.toContain('privado');
  });

  it('returns an empty list for no attachments or only ordinary ones', () => {
    expect(countAttachmentSignals([])).toEqual([]);
    expect(countAttachmentSignals([null, undefined, { filename: 'relatorio.pdf' }])).toEqual([]);
  });
});

describe('invariants for attachment-only evidence', () => {
  const allDefinitions = Object.values(ATTACHMENT_SIGNAL_DEFINITIONS);

  it('uses unique ids under the attachment.metadata namespace', () => {
    const ids = allDefinitions.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id.startsWith('attachment.metadata.')).toBe(true);
    }
  });

  it('never reuses the legacy rule id, so the two rules are not merged by accident', () => {
    expect(allDefinitions.map((definition) => definition.id)).not.toContain('attachment.dangerous_extension');
  });

  it('gives every attachment signal a positive weight, so attachments alone can only raise risk', () => {
    for (const definition of allDefinitions) {
      expect(Number.isInteger(definition.weight)).toBe(true);
      expect(definition.weight).toBeGreaterThan(0);
    }
  });

  it('keeps the confirmed dangerous extension at high and the double extension at medium', () => {
    expect(ATTACHMENT_SIGNAL_DEFINITIONS.dangerousFinalExtension.severity).toBe('high');
    expect(ATTACHMENT_SIGNAL_DEFINITIONS.doubleExtension.severity).toBe('medium');
  });

  it('emits only the documented severities', () => {
    const severities = new Set(allDefinitions.map((definition) => definition.severity));
    for (const severity of severities) {
      expect(['high', 'medium', 'low']).toContain(severity);
    }
  });
});

function toSignal(definition: (typeof ATTACHMENT_SIGNAL_DEFINITIONS)[keyof typeof ATTACHMENT_SIGNAL_DEFINITIONS]): AttachmentSignal {
  return { id: definition.id, severity: definition.severity, weight: definition.weight };
}

function catalogIndex(id: string): number {
  return Object.values(ATTACHMENT_SIGNAL_DEFINITIONS).findIndex((definition) => definition.id === id);
}
