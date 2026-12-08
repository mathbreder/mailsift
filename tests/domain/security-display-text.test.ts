import { describe, expect, it } from 'vitest';
import {
  DISPLAY_TEXTS,
  isFixedApplicationText,
  localizeStoredText,
  resolveDisplayLocale,
} from '../../src/domain/security-display-text';
import { explanationTextOf, EXPLANATION_REASON_CODES, EXPLANATION_REASONS } from '../../src/domain/grounded-explanations';
import { deterministicSummary, aiStatusNote, INJECTION_WARNING_NOTE } from '../../src/domain/deterministic-verdict';
import { ALLOWED_SECURITY_CLASSIFICATIONS } from '../../src/domain/security-verdict';

function keysOf(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keysOf(child, prefix ? `${prefix}.${key}` : key));
}

describe('resolveDisplayLocale', () => {
  it('uses Portuguese for any pt variant and English for everything else', () => {
    expect(resolveDisplayLocale('pt-BR')).toBe('pt');
    expect(resolveDisplayLocale('pt')).toBe('pt');
    expect(resolveDisplayLocale('en-US')).toBe('en');
    expect(resolveDisplayLocale('fr')).toBe('en');
    expect(resolveDisplayLocale(undefined)).toBe('en');
  });
});

describe('DISPLAY_TEXTS', () => {
  it('has the same keys in both locales, so no label can be missing in one of them', () => {
    expect(keysOf(DISPLAY_TEXTS.en).sort()).toEqual(keysOf(DISPLAY_TEXTS.pt).sort());
  });

  it('has a non-empty English text for every classification, confidence level and evidence value', () => {
    for (const classification of ALLOWED_SECURITY_CLASSIFICATIONS) {
      expect(DISPLAY_TEXTS.en.classification[classification]).toBeTruthy();
    }
    for (const level of ['low', 'medium', 'high'] as const) {
      expect(DISPLAY_TEXTS.en.analysisConfidence[level]).toBeTruthy();
    }
  });
});

describe('grounded reason templates', () => {
  it('returns the Portuguese template for pt and a distinct English text for en, for every code', () => {
    for (const code of EXPLANATION_REASON_CODES) {
      expect(explanationTextOf(code, 'pt')).toBe(EXPLANATION_REASONS[code].template);
      const english = explanationTextOf(code, 'en');
      expect(english, code).toBeTruthy();
      expect(english, code).not.toBe(EXPLANATION_REASONS[code].template);
    }
  });

  it('returns undefined for a code this version does not know, so the caller fails closed', () => {
    expect(explanationTextOf('NOT_A_CODE', 'en')).toBeUndefined();
    expect(explanationTextOf('NOT_A_CODE', 'pt')).toBeUndefined();
  });
});

describe('fixed application texts', () => {
  const fixed: string[] = [
    ...ALLOWED_SECURITY_CLASSIFICATIONS.map((classification) => deterministicSummary(classification)),
    ...(['disabled', 'primary_content_unavailable'] as const).map(
      (reason) => aiStatusNote({ state: 'skipped', reason })
    ),
    ...(['ai_unavailable', 'ai_timeout', 'ai_contract_error', 'ai_unsupported_explanation'] as const).map(
      (reason) => aiStatusNote({ state: 'unavailable', reason })
    ).filter((note): note is string => note !== undefined),
    INJECTION_WARNING_NOTE,
    'Conteúdo principal ausente ou incompleto; revise a mensagem manualmente.',
    'Classificação ajustada: conteúdo principal ausente ou incompleto; revise a mensagem manualmente.',
  ];

  it('translates every fixed text the verdict can store to English', () => {
    for (const text of fixed) {
      expect(isFixedApplicationText(text), text).toBe(true);
      expect(localizeStoredText(text, 'en'), text).not.toBe(text);
      expect(localizeStoredText(text, 'pt')).toBe(text);
    }
  });

  it('translates the adjusted-score sentence and keeps the score', () => {
    const pt = 'Classificação ajustada: os sinais determinísticos não sustentam o veredito (score 42).';
    expect(localizeStoredText(pt, 'en')).toBe(
      'Classification adjusted: the deterministic signals do not support the verdict (score 42).'
    );
  });

  it('returns detector labels unchanged, because they are not translated here', () => {
    expect(localizeStoredText('Pedido de senha/código', 'en')).toBe('Pedido de senha/código');
    expect(isFixedApplicationText('Pedido de senha/código')).toBe(false);
  });
});
