/**
 * View model of the automatic analysis queue (#29).
 *
 * Pure: no DOM and no Thunderbird API, so the rules run under Node. It turns the
 * queue and the open or failed analysis records into rows with the subject and
 * sender (never the Message-ID), the stage being analyzed, attempts, elapsed
 * time and the actions each row allows. Email text reaches this module only as
 * a stored subject and sender, and the popup writes them with textContent.
 */

import type { QueuedEmail } from '../../infrastructure/scheduling/auto-analysis-queue.js';
import { TERMINAL_ANALYSIS_STATES } from '../../infrastructure/scheduling/auto-analysis-state.js';

export const QUEUE_PAGE_SIZE = 20;

/** A record as the background sends it: open or failed. */
export interface QueueRecordView extends QueuedEmail {
  state: string;
  attempts: number;
  updatedAt: string;
  securityState: string;
  securityAttempts: number;
}

export interface QueueStatusView {
  queue: readonly QueuedEmail[];
  records: readonly QueueRecordView[];
  paused: boolean;
  enabled: boolean;
  nextRunAt: string | null;
}

export type QueueRowTone = 'in_progress' | 'pending' | 'failed';

export interface QueueRowView {
  headerMessageId: string;
  accountId: string;
  title: string;
  sender: string;
  folderPath: string;
  tone: QueueRowTone;
  statusLabel: string;
  stageLabel: string;
  attemptsLabel: string;
  elapsedLabel: string;
  canPrioritize: boolean;
  canSkip: boolean;
  canRetry: boolean;
}

export const NO_SUBJECT_TEXT = 'E-mail sem assunto registrado';
export const NO_SENDER_TEXT = 'Remetente não registrado';

function isTerminal(state: string): boolean {
  return (TERMINAL_ANALYSIS_STATES as readonly string[]).includes(state);
}

function hasFailedStage(record: QueueRecordView): boolean {
  return record.state === 'failed' || record.securityState === 'failed';
}

function isInProgress(record: QueueRecordView): boolean {
  return record.state === 'in_progress' || record.securityState === 'in_progress';
}

/** Elapsed time since the last change, in pt-BR. Never negative. */
export function elapsedText(updatedAt: string, now: Date): string {
  const then = new Date(updatedAt).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.floor(Math.max(0, now.getTime() - then) / 60000);
  if (minutes < 1) return 'há menos de 1 min';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return `há ${Math.floor(hours / 24)} d`;
}

function stageLabelOf(record: QueueRecordView): string {
  if (isInProgress(record)) {
    return record.securityState === 'in_progress' ? 'Segurança em andamento' : 'Organizacional em andamento';
  }
  const pending: string[] = [];
  if (!isTerminal(record.state)) pending.push('Organizacional');
  if (!isTerminal(record.securityState)) pending.push('Segurança');
  if (pending.length === 0) return hasFailedStage(record) ? 'Etapa com falha' : 'Concluída';
  return pending.join(' e ');
}

function rowOf(record: QueueRecordView, queued: boolean, now: Date): QueueRowView {
  const failed = hasFailedStage(record);
  const tone: QueueRowTone = isInProgress(record) ? 'in_progress' : queued ? 'pending' : 'failed';
  const statusLabel = tone === 'in_progress' ? 'Em análise' : tone === 'pending' ? 'Na fila' : 'Falhou';
  return {
    headerMessageId: record.headerMessageId,
    accountId: record.accountId,
    title: record.subject && record.subject.trim() !== '' ? record.subject : NO_SUBJECT_TEXT,
    sender: record.sender && record.sender.trim() !== '' ? record.sender : NO_SENDER_TEXT,
    folderPath: record.folderPath,
    tone,
    statusLabel,
    stageLabel: stageLabelOf(record),
    attemptsLabel: `Tentativas: ${Math.max(record.attempts, record.securityAttempts)}`,
    elapsedLabel: elapsedText(record.updatedAt, now),
    canPrioritize: tone === 'pending',
    canSkip: tone === 'pending',
    canRetry: failed,
  };
}

function queueRowKey(accountId: string, headerMessageId: string): string {
  return JSON.stringify([accountId, headerMessageId]);
}

/**
 * Rows in processing order: the emails in analysis, then the queue in its
 * order, then failed emails that are not queued (newest change first). Each
 * message appears once per account.
 */
export function buildQueueRows(status: QueueStatusView, now: Date): QueueRowView[] {
  const recordById = new Map(
    status.records.map((record) => [queueRowKey(record.accountId, record.headerMessageId), record] as const)
  );
  const seen = new Set<string>();
  const rows: QueueRowView[] = [];

  const inProgress = status.records
    .filter((record) => isInProgress(record))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const record of inProgress) {
    const key = queueRowKey(record.accountId, record.headerMessageId);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(rowOf(record, false, now));
  }

  for (const item of status.queue) {
    const key = queueRowKey(item.accountId, item.headerMessageId);
    if (seen.has(key)) continue;
    seen.add(key);
    const record = recordById.get(key) ?? {
      ...item,
      state: 'not_analyzed',
      attempts: 0,
      updatedAt: '',
      securityState: 'not_analyzed',
      securityAttempts: 0,
    };
    rows.push(rowOf({ ...record, ...pickQueued(item) }, true, now));
  }

  const failed = status.records
    .filter((record) => hasFailedStage(record) && !seen.has(queueRowKey(record.accountId, record.headerMessageId)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const record of failed) {
    seen.add(queueRowKey(record.accountId, record.headerMessageId));
    rows.push(rowOf(record, false, now));
  }

  return rows;
}

function pickQueued(item: QueuedEmail): Partial<QueuedEmail> {
  return { subject: item.subject, sender: item.sender };
}

export interface Page<T> {
  items: T[];
  page: number;
  pageCount: number;
  total: number;
}

/** One page of `items`, with the page number clamped into range. */
export function paginate<T>(items: readonly T[], requestedPage: number, pageSize: number = QUEUE_PAGE_SIZE): Page<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);
  const start = (page - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), page, pageCount, total: items.length };
}

/** Line that says when the queue runs next, or why it does not run. */
export function nextRunText(status: Pick<QueueStatusView, 'enabled' | 'paused' | 'nextRunAt'>, now: Date): string {
  if (!status.enabled) return 'Análise automática desligada.';
  if (status.paused) return 'Fila pausada. Retome para continuar de onde parou.';
  if (status.nextRunAt === null) return 'Nenhuma janela ativa configurada.';
  const opening = new Date(status.nextRunAt);
  if (opening.getTime() <= now.getTime()) return 'Em execução na janela ativa.';
  return 'Próxima execução: ' + opening.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}
