import type { SecurityRollbackPersistence } from '../../domain/security-rollout.js';
import type { DisplayLocale } from '../../domain/security-display-text.js';

export function rollbackPersistenceMessage(
  locale: DisplayLocale,
  state: SecurityRollbackPersistence
): string | null {
  const copy = locale === 'pt'
    ? {
        pending: 'Intenção de rollback pendente. A análise de segurança permanece determinística; tente salvar o rollback novamente.',
        failed: 'Rollback ativo nesta sessão, mas não foi possível confirmar a persistência. Segurança por IA e ações automáticas seguem bloqueadas. Tente salvar o rollback novamente. Se o armazenamento continuar indisponível, não é possível garantir essa proteção após reiniciar.',
        unavailable: 'Estado de rollout indisponível ou inválido. A análise permanece determinística e as ações automáticas ficam bloqueadas. Tente salvar o rollback novamente.',
        restoring: 'Gravando a restauração. Segurança por IA e ações automáticas continuam bloqueadas até a gravação terminar.',
        restoreFailed: 'A restauração não foi confirmada. O rollback continua efetivo; tente restaurar novamente após verificar o armazenamento.',
      }
    : {
        pending: 'Rollback intent is pending. Security analysis remains deterministic; retry saving the rollback.',
        failed: 'Rollback is active in this session, but persistence could not be confirmed. Security AI and automatic actions remain blocked. Retry saving the rollback. If storage stays unavailable, this protection cannot be guaranteed after restart.',
        unavailable: 'Rollout state is unavailable or invalid. Analysis remains deterministic and automatic actions stay blocked. Retry saving the rollback.',
        restoring: 'Restoration is being persisted. Security AI and automatic actions remain blocked until the write completes.',
        restoreFailed: 'Restoration was not confirmed. Rollback remains effective; retry restoration after checking storage.',
      };

  switch (state) {
    case 'pending': return copy.pending;
    case 'failed': return copy.failed;
    case 'unavailable': return copy.unavailable;
    case 'restoring': return copy.restoring;
    case 'restore-failed': return copy.restoreFailed;
    default: return null;
  }
}

export function rollbackButtonLabel(
  locale: DisplayLocale,
  active: boolean,
  state: SecurityRollbackPersistence
): string | null {
  if (!active) return null;
  if (state === 'pending' || state === 'failed' || state === 'unavailable') {
    return locale === 'pt' ? 'Tentar salvar rollback novamente' : 'Retry saving rollback';
  }
  if (state === 'restoring') return locale === 'pt' ? 'Restaurando…' : 'Restoring…';
  if (state === 'restore-failed') return locale === 'pt' ? 'Tentar restaurar produção novamente' : 'Retry production restoration';
  return null;
}
