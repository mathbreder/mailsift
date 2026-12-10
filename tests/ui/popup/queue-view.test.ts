import { describe, expect, it } from 'vitest';
import {
  buildQueueRows,
  elapsedText,
  nextRunText,
  NO_SENDER_TEXT,
  NO_SUBJECT_TEXT,
  paginate,
  type QueueRecordView,
  type QueueStatusView,
} from '../../../src/ui/popup/queue-view';

/** Synthetic queue data only (RFC 2606 domains, invented subjects). */
const NOW = new Date('2026-12-07T12:00:00.000Z');
const MINUTES_AGO = (minutes: number) => new Date(NOW.getTime() - minutes * 60000).toISOString();

function record(overrides: Partial<QueueRecordView> & { headerMessageId: string }): QueueRecordView {
  return {
    accountId: 'account-synthetic',
    folderPath: '/Inbox',
    state: 'not_analyzed',
    attempts: 0,
    updatedAt: MINUTES_AGO(5),
    securityState: 'not_analyzed',
    securityAttempts: 0,
    ...overrides,
  };
}

function status(overrides: Partial<QueueStatusView> = {}): QueueStatusView {
  return { queue: [], records: [], paused: false, enabled: true, nextRunAt: null, ...overrides };
}

describe('buildQueueRows: order and identity', () => {
  it('lists emails in analysis first, then the queue in its order, then failed emails', () => {
    const rows = buildQueueRows(
      status({
        queue: [
          { headerMessageId: '<q-1@example.com>', accountId: 'a', folderPath: '/Inbox', subject: 'Primeiro' },
          { headerMessageId: '<q-2@example.com>', accountId: 'a', folderPath: '/Inbox', subject: 'Segundo' },
        ],
        records: [
          record({ headerMessageId: '<f-1@example.com>', state: 'failed', attempts: 3, subject: 'Falhou' }),
          record({ headerMessageId: '<p-1@example.com>', state: 'in_progress', updatedAt: MINUTES_AGO(2), subject: 'Agora' }),
        ],
      }),
      NOW
    );

    expect(rows.map((row) => row.title)).toEqual(['Agora', 'Primeiro', 'Segundo', 'Falhou']);
    expect(rows.map((row) => row.tone)).toEqual(['in_progress', 'pending', 'pending', 'failed']);
  });

  it('names each email by its subject and sender, never by the Message-ID', () => {
    const rows = buildQueueRows(
      status({
        queue: [{ headerMessageId: '<secret-id@example.com>', accountId: 'a', folderPath: '/Inbox', subject: 'Fatura', sender: 'billing@example.test' }],
      }),
      NOW
    );

    expect(rows[0].title).toBe('Fatura');
    expect(rows[0].sender).toBe('billing@example.test');
    expect(JSON.stringify(rows)).toContain('<secret-id@example.com>');
    expect(rows[0].title).not.toContain('secret-id');
  });

  it('uses fixed fallbacks when the subject or sender was never recorded', () => {
    const rows = buildQueueRows(
      status({ queue: [{ headerMessageId: '<old@example.com>', accountId: 'a', folderPath: '/Inbox' }] }),
      NOW
    );

    expect(rows[0].title).toBe(NO_SUBJECT_TEXT);
    expect(rows[0].sender).toBe(NO_SENDER_TEXT);
  });

  it('lists a message once when it is both queued and has a record', () => {
    const rows = buildQueueRows(
      status({
        queue: [{ headerMessageId: '<dup@example.com>', accountId: 'a', folderPath: '/Inbox', subject: 'Único' }],
        records: [record({ headerMessageId: '<dup@example.com>', accountId: 'a', state: 'failed' })],
      }),
      NOW
    );

    expect(rows.filter((row) => row.headerMessageId === '<dup@example.com>')).toHaveLength(1);
  });
});

describe('buildQueueRows: stage, attempts and allowed actions', () => {
  it('allows prioritize and skip only for queued emails', () => {
    const [row] = buildQueueRows(
      status({ queue: [{ headerMessageId: '<q@example.com>', accountId: 'a', folderPath: '/Inbox' }] }),
      NOW
    );

    expect(row.canPrioritize).toBe(true);
    expect(row.canSkip).toBe(true);
    expect(row.canRetry).toBe(false);
    expect(row.statusLabel).toBe('Na fila');
  });

  it('allows neither prioritize nor skip while an email is being analyzed', () => {
    const [row] = buildQueueRows(
      status({ records: [record({ headerMessageId: '<r@example.com>', state: 'in_progress', attempts: 1 })] }),
      NOW
    );

    expect(row.tone).toBe('in_progress');
    expect(row.canPrioritize).toBe(false);
    expect(row.canSkip).toBe(false);
    expect(row.stageLabel).toBe('Organizacional em andamento');
  });

  it('offers retry for a failed stage and names the failed stage', () => {
    const [row] = buildQueueRows(
      status({
        records: [record({ headerMessageId: '<f@example.com>', state: 'analyzed', securityState: 'failed', securityAttempts: 3 })],
      }),
      NOW
    );

    expect(row.tone).toBe('failed');
    expect(row.canRetry).toBe(true);
    expect(row.stageLabel).toBe('Etapa com falha');
    expect(row.attemptsLabel).toBe('Tentativas: 3');
  });

  it('names the stages still pending', () => {
    const [row] = buildQueueRows(
      status({ queue: [{ headerMessageId: '<p@example.com>', accountId: 'a', folderPath: '/Inbox' }], records: [record({ headerMessageId: '<p@example.com>', accountId: 'a', state: 'analyzed', securityState: 'not_analyzed' })] }),
      NOW
    );

    expect(row.stageLabel).toBe('Segurança');
  });

  it('keeps two accounts sharing headerMessageId as distinct rows with accountId preserved', () => {
    const rows = buildQueueRows(
      status({
        queue: [
          { headerMessageId: '<shared@example.com>', accountId: 'account-a', folderPath: '/Inbox', subject: 'A subject', sender: 'a@example.com' },
          { headerMessageId: '<shared@example.com>', accountId: 'account-b', folderPath: '/Archive', subject: 'B subject', sender: 'b@example.com' },
        ],
        records: [
          record({ headerMessageId: '<shared@example.com>', accountId: 'account-a', folderPath: '/Inbox', state: 'in_progress' }),
        ],
      }),
      NOW
    );

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ accountId: 'account-a', headerMessageId: '<shared@example.com>', tone: 'in_progress', folderPath: '/Inbox' });
    expect(rows[1]).toMatchObject({ accountId: 'account-b', headerMessageId: '<shared@example.com>', tone: 'pending', title: 'B subject', folderPath: '/Archive' });
  });
});

describe('elapsedText', () => {
  it('reads minutes, hours and days in pt-BR and never goes negative', () => {
    expect(elapsedText(MINUTES_AGO(0), NOW)).toBe('há menos de 1 min');
    expect(elapsedText(MINUTES_AGO(14), NOW)).toBe('há 14 min');
    expect(elapsedText(MINUTES_AGO(125), NOW)).toBe('há 2 h');
    expect(elapsedText(MINUTES_AGO(60 * 24 * 3), NOW)).toBe('há 3 d');
    expect(elapsedText(new Date(NOW.getTime() + 60000).toISOString(), NOW)).toBe('há menos de 1 min');
    expect(elapsedText('', NOW)).toBe('');
  });
});

describe('paginate', () => {
  it('splits items into pages and clamps the requested page into range', () => {
    const items = Array.from({ length: 45 }, (_, index) => index);

    expect(paginate(items, 1, 20)).toMatchObject({ page: 1, pageCount: 3, total: 45 });
    expect(paginate(items, 1, 20).items).toHaveLength(20);
    expect(paginate(items, 3, 20).items).toEqual([40, 41, 42, 43, 44]);
    expect(paginate(items, 9, 20).page).toBe(3);
    expect(paginate(items, -4, 20).page).toBe(1);
    expect(paginate([], 1, 20)).toMatchObject({ page: 1, pageCount: 1, total: 0, items: [] });
  });
});

describe('nextRunText', () => {
  it('says why the queue is not running, or when it runs next', () => {
    const opening = '2026-12-08T09:00:00.000Z';

    expect(nextRunText(status({ enabled: false }), NOW)).toBe('Análise automática desligada.');
    expect(nextRunText(status({ paused: true, nextRunAt: opening }), NOW)).toContain('pausada');
    expect(nextRunText(status({ nextRunAt: null }), NOW)).toBe('Nenhuma janela ativa configurada.');
    expect(nextRunText(status({ nextRunAt: MINUTES_AGO(1) }), NOW)).toBe('Em execução na janela ativa.');
    expect(nextRunText(status({ nextRunAt: opening }), NOW)).toMatch(/^Próxima execução: /);
  });
});
