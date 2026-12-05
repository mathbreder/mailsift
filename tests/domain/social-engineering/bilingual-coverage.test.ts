import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  MAX_SOCIAL_ENGINEERING_TEXT_CHARS,
  detectSocialEngineering,
} from '../../../src/domain/social-engineering/detector';
import type { SocialEngineeringGroup } from '../../../src/domain/social-engineering/patterns';
import {
  constrainClassification,
  detectSecuritySignals,
} from '../../../src/domain/security-signal-detector';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

denyNetwork();

const patternIdsOf = (body: string, subject?: string): string[] =>
  detectSocialEngineering({ subject, body }).signals.map((signal) => signal.patternId);

const groupsOf = (body: string, subject?: string): SocialEngineeringGroup[] =>
  detectSocialEngineering({ subject, body }).signals.map((signal) => signal.group);

describe('new PT-BR and EN patterns', () => {
  it.each([
    ['pt.credential.sensitive_data_request', 'Envie os dados bancários para validar sua conta.'],
    ['pt.threat.account_will_be', 'A conta será suspensa em 24 horas.'],
    ['pt.authority.security_team_reference', 'Mensagem da equipe de segurança do example.com.'],
    ['en.credential.sensitive_data_request', 'Please provide your bank details today.'],
    ['en.threat.account_will_be', 'The account will be locked soon.'],
    ['en.authority.it_team_reference', 'Message from the IT department of example.org.'],
  ] as const)('matches %s', (patternId, body) => {
    expect(patternIdsOf(body)).toContain(patternId);
  });

  it('keeps sensitive data requests in the credential group', () => {
    expect(groupsOf('Please provide your bank details today.')).toContain('credential_request');
    expect(groupsOf('Envie os dados bancários para validar sua conta.')).toContain('credential_request');
  });

  it('reports one threat signal per possessive account-restriction phrase', () => {
    expect(groupsOf('Sua conta será bloqueada hoje.').filter((group) => group === 'threat')).toHaveLength(1);
    expect(groupsOf('Your account will be locked.').filter((group) => group === 'threat')).toHaveLength(1);
  });

  it('does not let a documentation domain suppress a real request', () => {
    const result = detectSocialEngineering({ body: 'Please confirm your password at example.com now.' });

    expect(result.signals.map((signal) => signal.group)).toContain('credential_request');
    expect(result.suppressed.map((match) => match.reason)).not.toContain('educational');
  });

  it('matches uppercase input the same way as lowercase', () => {
    expect(groupsOf('CONFIRME SUA SENHA AGORA.')).toContain('credential_request');
    expect(groupsOf('PLEASE VERIFY YOUR PASSWORD NOW.')).toContain('credential_request');
  });

  it('matches accented input through normalization', () => {
    expect(groupsOf('Ação necessária: confirme sua senha.')).toContain('credential_request');
    expect(groupsOf('Sua conta será bloqueada hoje.')).toContain('threat');
  });
});

describe('legitimate messages do not trigger credential or urgency signals', () => {
  it.each([
    'Confirme sua reunião para amanhã às 14h.',
    'Sua fatura está disponível no portal.',
    'Please confirm if the time works for you.',
    'Por favor, confirme sua presença na reunião.',
    'Your invoice is available in the customer portal.',
    'Please confirm your attendance at the meeting.',
    'Atualize seu calendário com o novo horário.',
    'Segue em anexo a ata da reunião.',
    'Our IT team will perform maintenance on Saturday; no action needed.',
  ])('does not raise credential_request or urgency: "%s"', (body) => {
    const groups = groupsOf(body);

    expect(groups).not.toContain('credential_request');
    expect(groups).not.toContain('urgency');
  });

  it.each([
    'Confirme sua reunião para amanhã às 14h.',
    'Sua fatura está disponível no portal.',
    'Please confirm if the time works for you.',
    'Our IT team will perform maintenance on Saturday; no action needed.',
  ])('returns no signal at all for "%s"', (body) => {
    const result = detectSocialEngineering({ body });

    expect(result.status).toBe('no_signal');
    expect(result.level).toBe('none');
  });
});

describe('negation and educational framing still apply to new patterns', () => {
  it('suppresses a negated sensitive data request', () => {
    const result = detectSocialEngineering({ body: 'Nunca envie dados bancários por e-mail.' });

    expect(result.signals).toEqual([]);
    expect(result.suppressed.map((match) => match.reason)).toContain('negated');
  });

  it('suppresses a sensitive data request inside educational framing', () => {
    const result = detectSocialEngineering({
      body: 'Exemplo educativo: mensagens costumam pedir dados bancários por e-mail.',
    });

    expect(result.level).toBe('none');
    expect(result.suppressed.map((match) => match.reason)).toContain('educational');
  });
});

describe('malformed and boundary input', () => {
  it('returns no signal for empty subject and body', () => {
    const result = detectSocialEngineering({ subject: '', body: '' });

    expect(result.status).toBe('no_signal');
    expect(result.truncated).toBe(false);
  });

  it('keeps the phrase inside the first 6,000 characters and flags the cut', () => {
    const result = detectSocialEngineering({
      body: `Confirme sua senha. ${'a'.repeat(MAX_SOCIAL_ENGINEERING_TEXT_CHARS + 500)}`,
    });

    expect(result.truncated).toBe(true);
    expect(result.signals.map((signal) => signal.group)).toContain('credential_request');
  });

  it('completes on repeated request verbs without throwing', () => {
    const body = 'confirme '.repeat(2000);

    expect(() => detectSocialEngineering({ body })).not.toThrow();
  });

  it('handles non-ASCII symbols and CJK text without throwing', () => {
    const result = detectSocialEngineering({
      body: 'Atenção ✔ 日本語 — confirme sua senha 🔒',
    });

    expect(result.signals.map((signal) => signal.group)).toContain('credential_request');
  });
});

describe('language patterns alone never produce a trusted verdict', () => {
  const LANGUAGE_ONLY_BODIES = [
    'Confirme sua senha em 24 horas.',
    'Sua conta será bloqueada hoje.',
    'Please provide your bank details today.',
    'Your account will be locked.',
    'Não conte a ninguém sobre este pedido.',
    'Clique aqui para liberar o acesso.',
    'Message from the IT department of example.org.',
  ];

  it.each(LANGUAGE_ONLY_BODIES)('social layer reports a signal for "%s"', (body) => {
    expect(detectSocialEngineering({ body }).status).toBe('signal');
  });

  it.each(LANGUAGE_ONLY_BODIES)(
    'verdict input from language alone is never trusted: "%s"',
    (body) => {
      const { signals, riskScore } = detectSecuritySignals(
        {
          senderDomain: 'example.com',
          subject: '',
          body,
          links: [],
          attachmentNames: [],
        },
        undefined,
        lookupPublicSuffix
      );

      expect(signals.some((signal) => signal.code === 'credential_impersonation')).toBe(false);
      expect(constrainClassification('trusted', riskScore, signals).classification).not.toBe('trusted');
    }
  );

  it('language alone gives no credential_impersonation even with a link', () => {
    const { signals } = detectSecuritySignals(
      {
        senderDomain: 'example.com',
        subject: '',
        body: 'Confirme sua senha para continuar.',
        links: [{ text: 'Acessar', href: 'https://example.net/acesso' }],
        attachmentNames: [],
      },
      undefined,
      lookupPublicSuffix
    );

    expect(signals.some((signal) => signal.code === 'credential_impersonation')).toBe(false);
  });
});
