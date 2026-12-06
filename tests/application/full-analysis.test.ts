import { describe, expect, it, vi } from 'vitest';
import { FullAnalysisUseCase } from '../../src/application/full-analysis.use-case';

function setup() {
  const order: string[] = [];
  const classify = {
    execute: vi.fn(async () => {
      order.push('classify');
      return { outcome: 'success' as const, messageId: 7 };
    }),
  };
  const security = {
    execute: vi.fn(async () => {
      order.push('security');
    }),
  };
  const notificationService = {
    showAnalysisStarted: vi.fn(async () => {
      order.push('start');
    }),
  };
  const useCase = new FullAnalysisUseCase({ classify, security, notificationService });
  return { useCase, classify, security, notificationService, order };
}

describe('full analysis (classification + security)', () => {
  it('shows exactly one start notification, before any work, with the full scope', async () => {
    const { useCase, notificationService, order } = setup();

    await useCase.execute(7);

    expect(notificationService.showAnalysisStarted).toHaveBeenCalledTimes(1);
    expect(notificationService.showAnalysisStarted).toHaveBeenCalledWith({ scope: 'full' });
    expect(order[0]).toBe('start');
  });

  it('suppresses the classification success notification so the verdict is the only final one', async () => {
    const { useCase, classify } = setup();

    await useCase.execute(7);

    expect(classify.execute).toHaveBeenCalledWith(7, 'manual', { notifySuccess: false });
  });

  it('suppresses the security start notification, since the full start already announced the work', async () => {
    const { useCase, security } = setup();

    await useCase.execute(7);

    expect(security.execute).toHaveBeenCalledWith(7, 'manual', { announceStart: false });
  });

  it('runs classification before security', async () => {
    const { useCase, order } = setup();

    await useCase.execute(7);

    expect(order).toEqual(['start', 'classify', 'security']);
  });
});
