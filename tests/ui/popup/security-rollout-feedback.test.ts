import { describe, expect, it } from 'vitest';
import { rollbackButtonLabel, rollbackPersistenceMessage } from '../../../src/ui/popup/security-rollout-feedback.js';

describe('rollback persistence feedback', () => {
  it('warns in PT-BR when rollback is effective only in the current session', () => {
    const message = rollbackPersistenceMessage('pt', 'failed');
    expect(message).toContain('nesta sessão');
    expect(message).toContain('Tente salvar o rollback novamente');
    expect(message).toContain('após reiniciar');
    expect(rollbackButtonLabel('pt', true, 'failed')).toBe('Tentar salvar rollback novamente');
  });

  it('warns in English and keeps rollback retryable after storage failures', () => {
    const message = rollbackPersistenceMessage('en', 'failed');
    expect(message).toContain('active in this session');
    expect(message).toContain('Retry saving the rollback');
    expect(message).toContain('after restart');
    expect(rollbackButtonLabel('en', true, 'failed')).toBe('Retry saving rollback');
  });

  it('requires the explicit restore action and reports a failed restoration separately', () => {
    expect(rollbackButtonLabel('pt', true, 'persisted')).toBeNull();
    expect(rollbackButtonLabel('pt', true, 'restore-failed')).toBe('Tentar restaurar produção novamente');
    expect(rollbackPersistenceMessage('en', 'restore-failed')).toContain('Rollback remains effective');
  });
});
