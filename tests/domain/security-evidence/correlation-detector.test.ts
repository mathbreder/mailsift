import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  detectSecuritySignals,
  type SecuritySignalInput,
} from '../../../src/domain/security-signal-detector';
import type { DetectedSignal } from '../../../src/domain/security-verdict';
import {
  CORRELATION_SAMPLE_LIMIT,
  adaptLegacySignals,
  validateSecurityEvidence,
} from '../../../src/domain/security-evidence/index';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

denyNetwork();

const PUNYCODE_SENDER = 'xn--e1afmkfd.example.com';

const BASE: SecuritySignalInput = {
  senderDomain: 'example.com',
  subject: 'Reunião',
  body: 'Segue a pauta.',
  links: [],
  attachmentNames: [],
};

function run(overrides: Partial<SecuritySignalInput>) {
  return detectSecuritySignals({ ...BASE, ...overrides }, undefined, lookupPublicSuffix);
}

function find(signals: readonly DetectedSignal[], code: string): DetectedSignal[] {
  return signals.filter((signal) => signal.code === code);
}

const MISMATCH_TEXT = 'www.example.org';

describe('repeated link evidence: one contribution per destination', () => {
  it('counts a repeated mismatch to the same destination once and keeps the occurrences', () => {
    const { signals, riskScore } = run({
      links: [
        { text: MISMATCH_TEXT, href: 'https://example.net/a' },
        { text: MISMATCH_TEXT, href: 'https://example.net/b' },
      ],
    });

    const [mismatch] = find(signals, 'link_text_mismatch');
    expect(find(signals, 'link_text_mismatch')).toHaveLength(1);
    expect(mismatch.occurrences?.count).toBe(2);
    expect(mismatch.occurrences?.sample).toEqual([
      { source: 'link', index: 0 },
      { source: 'link', index: 1 },
    ]);
    expect(riskScore).toBe(35);
  });

  it('keeps one contribution per distinct destination', () => {
    const { signals, riskScore } = run({
      links: [
        { text: MISMATCH_TEXT, href: 'https://example.net/a' },
        { text: MISMATCH_TEXT, href: 'https://example.com.example.org/' },
        { text: MISMATCH_TEXT, href: 'https://example.net/b' },
      ],
    });

    const mismatches = find(signals, 'link_text_mismatch');
    expect(mismatches.map((signal) => signal.occurrences?.count)).toEqual([2, 1]);
    expect(riskScore).toBe(65);
  });

  it('caps the retained sample while the count keeps growing', () => {
    const links = Array.from({ length: CORRELATION_SAMPLE_LIMIT + 2 }, () => ({
      text: MISMATCH_TEXT,
      href: 'https://example.net/a',
    }));
    const { signals } = run({ links });

    const [mismatch] = find(signals, 'link_text_mismatch');
    expect(mismatch.occurrences?.count).toBe(CORRELATION_SAMPLE_LIMIT + 2);
    expect(mismatch.occurrences?.sample).toHaveLength(CORRELATION_SAMPLE_LIMIT);
  });

  it('does not correlate unparseable links and keeps them out of the occurrences', () => {
    const { signals } = run({
      links: [
        { text: MISMATCH_TEXT, href: 'not a url' },
        { text: MISMATCH_TEXT, href: 'https://example.net/a' },
      ],
    });

    const [mismatch] = find(signals, 'link_text_mismatch');
    expect(mismatch.occurrences?.count).toBe(1);
    expect(mismatch.occurrences?.sample).toEqual([{ source: 'link', index: 1 }]);
  });
});

describe('repeated attachment evidence: owned by the sender', () => {
  it('folds several dangerous attachments into one contribution with a count', () => {
    const { signals, riskScore } = run({ attachmentNames: ['fatura.exe', 'relatorio.pdf.exe'] });

    const [dangerous] = find(signals, 'dangerous_attachment');
    expect(find(signals, 'dangerous_attachment')).toHaveLength(1);
    expect(dangerous.occurrences?.count).toBe(2);
    expect(dangerous.occurrences?.sample).toEqual([
      { source: 'attachment', index: 0 },
      { source: 'attachment', index: 1 },
    ]);
    expect(riskScore).toBe(35);
  });

  it('does not correlate benign attachments', () => {
    const { signals } = run({ attachmentNames: ['relatorio.pdf', 'planilha.xlsx'] });

    expect(find(signals, 'dangerous_attachment')).toHaveLength(0);
  });
});

describe('composite credential and impersonation rule', () => {
  it('fires for a credential request with a Unicode sender impersonation, adding 20 points once', () => {
    const { signals, riskScore } = run({
      senderDomain: PUNYCODE_SENDER,
      body: 'Confirme sua senha para continuar.',
    });

    const [composite] = find(signals, 'credential_impersonation');
    expect(composite.scoreImpact).toBe(20);
    expect(composite.severity).toBe('high');
    expect(composite.occurrences).toEqual({ count: 1, sample: [{ source: 'sender', index: 0 }] });
    expect(find(signals, 'punycode_domain')).toHaveLength(1);
    expect(riskScore).toBe(85);
  });

  it('fires for a credential request with a link text mismatch', () => {
    const { signals, riskScore } = run({
      body: 'Confirme sua senha para continuar.',
      links: [{ text: MISMATCH_TEXT, href: 'https://example.net/login' }],
    });

    const [composite] = find(signals, 'credential_impersonation');
    expect(composite.occurrences).toEqual({ count: 1, sample: [{ source: 'link', index: 0 }] });
    expect(riskScore).toBe(85);
  });

  it('counts each impersonation group and caps the total score at 100', () => {
    const { signals, riskScore } = run({
      senderDomain: PUNYCODE_SENDER,
      body: 'Confirme sua senha para continuar.',
      links: [{ text: MISMATCH_TEXT, href: 'https://example.net/login' }],
    });

    const [composite] = find(signals, 'credential_impersonation');
    expect(composite.occurrences?.count).toBe(2);
    expect(riskScore).toBe(100);
  });

  it('does not fire for a credential request alone', () => {
    const { signals, riskScore } = run({ body: 'Confirme sua senha para continuar.' });

    expect(find(signals, 'credential_impersonation')).toHaveLength(0);
    expect(riskScore).toBe(35);
  });

  it('does not fire for an impersonation signal alone', () => {
    const { signals, riskScore } = run({ senderDomain: PUNYCODE_SENDER, body: 'Relatório mensal.' });

    expect(find(signals, 'credential_impersonation')).toHaveLength(0);
    expect(riskScore).toBe(35);
  });

  it('is not produced by a benign message with a shortener link', () => {
    const { signals } = run({ links: [{ text: 'Veja', href: 'https://bit.ly/abc' }] });

    expect(find(signals, 'credential_impersonation')).toHaveLength(0);
  });
});

describe('malformed input does not throw and yields no correlated evidence', () => {
  it('accepts an empty sender domain and blank attachment names', () => {
    const { signals, riskScore } = run({
      senderDomain: '',
      attachmentNames: ['', '   '],
      links: [{ text: '', href: '' }],
    });

    expect(signals.map((signal) => signal.code)).toEqual(['first_contact']);
    expect(riskScore).toBe(5);
  });

  it('skips links whose href cannot be parsed as an absolute URL', () => {
    const { signals } = run({
      links: [
        { text: MISMATCH_TEXT, href: '/relative/path' },
        { text: MISMATCH_TEXT, href: 'not a url' },
      ],
    });

    expect(find(signals, 'link_text_mismatch')).toHaveLength(0);
  });
});

describe('contract: correlated output stays valid under the evidence contract', () => {
  const cases: SecuritySignalInput[] = [
    { ...BASE, links: [{ text: MISMATCH_TEXT, href: 'https://example.net/a' }, { text: MISMATCH_TEXT, href: 'https://example.net/b' }] },
    { ...BASE, attachmentNames: ['fatura.exe', 'relatorio.pdf.exe'] },
    { ...BASE, senderDomain: PUNYCODE_SENDER, body: 'Confirme sua senha para continuar.' },
    { ...BASE, body: 'Confirme sua senha para continuar.', links: [{ text: MISMATCH_TEXT, href: 'https://example.net/login' }] },
  ];

  it.each(cases.map((input, index) => [index, input] as const))(
    'case %i maps every signal to a registered rule and validates',
    (_, input) => {
      const { signals } = run(input);
      const adapted = adaptLegacySignals(signals);

      expect(adapted.unmappedCodes).toEqual([]);
      expect(adapted.evidence.length).toBeGreaterThan(0);
      for (const evidence of adapted.evidence) {
        expect(validateSecurityEvidence(evidence).success).toBe(true);
      }
    }
  );

  it('registers the composite signal as its own rule', () => {
    const { signals } = run({ senderDomain: PUNYCODE_SENDER, body: 'Confirme sua senha para continuar.' });
    const adapted = adaptLegacySignals(signals);

    expect(adapted.evidence.map((evidence) => evidence.ruleId)).toContain('composite.credential_impersonation');
  });

  it('is deterministic for the same input', () => {
    const input = { ...BASE, links: [{ text: MISMATCH_TEXT, href: 'https://example.net/a' }] };

    expect(run(input)).toEqual(run(input));
  });
});

describe('privacy invariants', () => {
  it('does not echo the message body or subject in the signals', () => {
    const { signals } = run({
      subject: 'Assunto-Marcador-Alfa',
      body: 'Corpo-Marcador-Beta. Confirme sua senha para continuar.',
      links: [{ text: MISMATCH_TEXT, href: 'https://example.net/login?token=Marcador-Gama' }],
    });
    const serialized = JSON.stringify(signals);

    expect(serialized).not.toContain('Marcador');
    expect(serialized).not.toContain('Confirme');
    expect(serialized).not.toContain('token=');
  });

  it('keeps occurrence references limited to source and index', () => {
    const { signals } = run({
      attachmentNames: ['fatura.exe', 'relatorio.pdf.exe'],
      links: [{ text: MISMATCH_TEXT, href: 'https://example.net/a' }],
    });

    for (const signal of signals) {
      for (const ref of signal.occurrences?.sample ?? []) {
        expect(Object.keys(ref).sort()).toEqual(['index', 'source']);
      }
    }
  });
});
