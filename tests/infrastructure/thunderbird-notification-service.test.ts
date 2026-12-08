import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecurityVerdict } from '../../src/domain/security-verdict';
import { deterministicSummary } from '../../src/domain/deterministic-verdict';
import { ThunderbirdNotificationService } from '../../src/infrastructure/thunderbird/thunderbird-notification-service';

const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

afterEach(() => {
  vi.unstubAllGlobals();
  if (navigatorDescriptor) {
    Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, 'navigator');
  }
});

describe('ThunderbirdNotificationService security verdict localization', () => {
  it.each([
    ['pt-BR', 'Classificação: Suspeito', 'Confiança da análise: Alta', 'Motivos:'],
    ['en-US', 'Classification: Suspicious', 'Analysis confidence: High', 'Reasons:'],
  ])('uses app-owned labels for locale %s', async (language, classification, confidence, reasons) => {
    const create = vi.fn(async (_id?: string, _options?: { message?: string }) => 'notification-id');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language } });
    vi.stubGlobal('browser', { notifications: { create } });

    const verdict = {
      classification: 'suspicious',
      deterministicClassification: 'suspicious',
      aiStatus: { state: 'skipped', reason: 'disabled' },
      riskScore: 42,
      confidence: 'high',
      modelConfidence: 'low',
      summary: deterministicSummary('suspicious'),
      reasons: ['Pedido de senha/código'],
      detectedSignals: [],
    } as unknown as SecurityVerdict;

    await new ThunderbirdNotificationService().showSecurityVerdict(verdict);

    const options = create.mock.calls[0]?.[1];
    expect(options?.message).toContain(classification);
    expect(options?.message).toContain(confidence);
    expect(options?.message).toContain(reasons);
    expect(options?.message).toContain('Pedido de senha/código');
    expect(options?.message).toContain(language === 'en-US' ? 'Model self-assessment (uncalibrated): Low' : 'Autoavaliação do modelo (não calibrada): Baixa');
  });
});
