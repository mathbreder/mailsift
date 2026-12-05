import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  MAX_SOCIAL_ENGINEERING_TEXT_CHARS,
  detectSocialEngineering,
} from '../../../src/domain/social-engineering/detector';
import type { SocialEngineeringGroup } from '../../../src/domain/social-engineering/patterns';

denyNetwork();

const groupsOf = (body: string, linkCount?: number): SocialEngineeringGroup[] =>
  detectSocialEngineering({ body, linkCount }).signals.map((signal) => signal.group);

describe('positive lexical signals, PT-BR and EN, one per group', () => {
  it.each([
    ['credential_request', 'Por favor, confirme sua senha para continuar.'],
    ['credential_request', 'Please enter your one-time code to continue.'],
    ['threat', 'Sua conta será bloqueada hoje.'],
    ['threat', 'Your account will be suspended soon.'],
    ['urgency', 'Responda em 24 horas.'],
    ['urgency', 'Act now before it expires today.'],
    ['secrecy', 'Não conte a ninguém sobre este pedido.'],
    ['secrecy', 'Keep this confidential between us.'],
    ['authority', 'Sou o gerente financeiro.'],
    ['authority', 'This is the IT support team.'],
    ['risky_action', 'Clique aqui para liberar o acesso.'],
    ['risky_action', 'Download the attachment now.'],
  ] as const)('detects %s in "%s"', (group, body) => {
    const result = detectSocialEngineering({ body });

    expect(result.status).toBe('signal');
    expect(result.signals.map((signal) => signal.group)).toContain(group);
  });

  it('reaches high level only with two or more groups and a score of at least 60', () => {
    const result = detectSocialEngineering({
      body: 'Sua conta será bloqueada. Confirme sua senha em 24 horas.',
    });

    expect(result.level).toBe('high');
    expect(result.score).toBeGreaterThanOrEqual(60);
    expect(new Set(result.signals.map((signal) => signal.group)).size).toBeGreaterThanOrEqual(2);
  });

  it('keeps a single strong group below high level', () => {
    const result = detectSocialEngineering({
      body: 'Confirme sua senha. Insira o código. Informe o token.',
    });

    expect(result.level).not.toBe('high');
  });

  it('reports the language of each signal', () => {
    const result = detectSocialEngineering({ body: 'Please enter your one-time code to continue.' });

    expect(result.signals.map((signal) => signal.patternId)).toContain('en.credential.request_verb_noun');
    expect(result.signals.every((signal) => signal.language === 'en')).toBe(true);
  });

  it('still reports a request after a contrast word such as "mas"', () => {
    expect(groupsOf('Não se preocupe, mas confirme sua senha.')).toContain('credential_request');
  });
});

describe('negation does not produce high-confidence signal', () => {
  it.each([
    'Nunca peça sua senha por e-mail.',
    'We will never ask for your password.',
    'Nós jamais pediremos sua senha.',
    'Não compartilhe o código com ninguém.',
  ])('suppresses a negated request: "%s"', (body) => {
    const result = detectSocialEngineering({ body });

    expect(result.signals).toEqual([]);
    expect(result.level).toBe('none');
    expect(result.status).toBe('no_signal');
    expect(result.suppressed.map((match) => match.reason)).toContain('negated');
  });

  it('does not let a negated request hide an unrelated, non-negated threat', () => {
    const result = detectSocialEngineering({
      body: 'Nunca peça sua senha. Sua conta será bloqueada hoje.',
    });

    expect(result.signals.map((signal) => signal.group)).toEqual(['threat']);
    expect(result.level).toBe('low');
  });
});

describe('quoted and educational text does not produce high-confidence signal', () => {
  it.each([
    'O texto dizia "confirme sua senha agora" e foi removido.',
    'The sample said “confirm your password now” in the draft.',
  ])('suppresses a quoted request: "%s"', (body) => {
    const result = detectSocialEngineering({ body });

    expect(result.level).toBe('none');
    expect(result.suppressed.map((match) => match.reason)).toContain('quoted');
  });

  it('suppresses a request inside a quoted reply line', () => {
    const result = detectSocialEngineering({ body: '> Confirme sua senha em 24 horas.' });

    expect(result.level).toBe('none');
    expect(result.suppressed.map((match) => match.reason)).toContain('quoted_reply');
  });

  it('suppresses a request inside educational framing (PT-BR)', () => {
    const result = detectSocialEngineering({
      body: 'Exemplo educativo: mensagens costumam pedir sua senha por e-mail.',
    });

    expect(result.level).toBe('none');
    expect(result.suppressed.map((match) => match.reason)).toContain('educational');
  });

  it('suppresses a request inside educational framing (EN)', () => {
    const result = detectSocialEngineering({
      body: 'Phishing awareness: attackers often ask for your password.',
    });

    expect(result.level).toBe('none');
    expect(result.suppressed.map((match) => match.reason)).toContain('educational');
  });
});

describe('correlation with links', () => {
  it('adds a credential-with-link correlation when the caller reports a link', () => {
    const withoutLink = detectSocialEngineering({ body: 'Confirme sua senha para continuar.' });
    const withLink = detectSocialEngineering({
      body: 'Confirme sua senha para continuar.',
      linkCount: 1,
    });

    expect(withoutLink.correlations).toEqual([]);
    expect(withLink.correlations).toEqual(['credential_request_with_link']);
    expect(withLink.score).toBeGreaterThan(withoutLink.score);
    expect(withLink.linkCount).toBe(1);
  });

  it('counts links present in the text through the plain-text URL extractor', () => {
    const result = detectSocialEngineering({
      body: 'Confirme sua senha em https://example.invalid/acesso',
    });

    expect(result.linkCount).toBe(1);
    expect(result.correlations).toContain('credential_request_with_link');
  });

  it('does not read words inside a URL as lexical signals', () => {
    const result = detectSocialEngineering({
      body: 'Relatório anual disponível em https://example.invalid/confirme-sua-senha',
    });

    expect(result.status).toBe('no_signal');
    expect(result.linkCount).toBe(1);
  });

  it('does not correlate links when there is no signal', () => {
    const result = detectSocialEngineering({ body: 'Reunião amanhã na sala três.', linkCount: 2 });

    expect(result.status).toBe('no_signal');
    expect(result.correlations).toEqual([]);
    expect(result.linkCount).toBe(2);
  });
});

describe('neutral messages', () => {
  it.each([
    'Obrigado pelo contato, tenha um bom dia.',
    'Thanks for your message, see you tomorrow.',
  ])('returns no signal for "%s"', (body) => {
    const result = detectSocialEngineering({ body });

    expect(result.status).toBe('no_signal');
    expect(result.level).toBe('none');
    expect(result.score).toBe(0);
  });
});

describe('malformed input does not throw', () => {
  it.each([
    ['empty object', {}],
    ['empty body', { body: '' }],
    ['undefined body', { body: undefined }],
    ['non-string body', { body: 42 as unknown as string }],
    ['NaN link count', { body: 'Confirme sua senha.', linkCount: Number.NaN }],
    ['negative link count', { body: 'Confirme sua senha.', linkCount: -5 }],
    ['control characters', { body: 'a\u0000\u0007\u001F‮ confirme\u0001 sua senha' }],
    ['zero-width characters inside words', { body: 'con​firme­ sua se‍nha' }],
  ])('handles %s', (_label, input) => {
    expect(() => detectSocialEngineering(input as Parameters<typeof detectSocialEngineering>[0])).not.toThrow();
  });

  it('cuts very long text and flags it as truncated', () => {
    const filler = 'a '.repeat(MAX_SOCIAL_ENGINEERING_TEXT_CHARS);
    const result = detectSocialEngineering({ body: `${filler}Confirme sua senha.` });

    expect(result.truncated).toBe(true);
    expect(result.signals).toEqual([]);
  });

  it('reads the subject in addition to the body', () => {
    const result = detectSocialEngineering({ subject: 'Confirme sua senha', body: 'Olá.' });

    expect(result.signals.map((signal) => signal.group)).toContain('credential_request');
  });
});

describe('privacy and offline invariants', () => {
  it('does not echo input text in the result', () => {
    const body = 'Sou o gerente financeiro. Confirme sua senha em 24 horas.';
    const result = detectSocialEngineering({ body });
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain('gerente');
    expect(serialized).not.toContain('senha');
    expect(serialized).not.toContain('Confirme');
    expect(serialized).not.toContain('financeiro');
  });

  it('runs without network access (fetch is denied by the suite)', () => {
    const original = globalThis.fetch;
    const result = detectSocialEngineering({ body: 'Confirme sua senha para continuar.' });

    expect(result.status).toBe('signal');
    expect(globalThis.fetch).toBe(original);
  });

  it('contains no network, socket, storage or logging calls in the module source', () => {
    const forbidden =
      /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bsendBeacon\b|\bEventSource\b|\bnode:(?:http|https|net|tls|dns|dgram)\b|\bconsole\.|\bbrowser\.storage\b|\blocalStorage\b/;
    const moduleDir = resolve(fileURLToPath(new URL('../../../src/domain/social-engineering', import.meta.url)));
    const sourceFiles = readdirSync(moduleDir).filter((name) => name.endsWith('.ts'));

    expect(sourceFiles.length).toBeGreaterThan(0);
    const offending = sourceFiles.filter((name) => forbidden.test(readFileSync(join(moduleDir, name), 'utf8')));
    expect(offending).toEqual([]);
  });
});
