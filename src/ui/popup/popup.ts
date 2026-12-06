/**
 * Popup logic for the classification history viewer.
 *
 * Communicates with the background script via runtime messages,
 * because popup pages in Thunderbird cannot access storage.local
 * directly.
 */

import type { HistoryEntry } from '../../infrastructure/ollama/ollama-history.js';
import type { SecurityHistoryEntry } from '../../infrastructure/ollama/security-verdict-history.js';
import { resolveAiPolicy, type PrivacyMode } from '../../domain/privacy-mode.js';
import { settingsRepo, getProviderDefaults, type AiSettings, type AiProvider } from '../../infrastructure/settings/settings.js';
import {
  autoAnalysisSettingsRepo,
  type AutoAnalysisSettings,
  type MonitoredFolder,
} from '../../infrastructure/settings/auto-analysis-settings.js';
import type { QueuedEmail } from '../../infrastructure/scheduling/auto-analysis-queue.js';
import { resolvePanelVisibility } from './panel-state.js';
import {
  groupAnalyses,
  type AnalysisListItem,
  type AnalysisStateView,
} from './analysis-groups.js';
import { filterHistoryRows, pickHeadEntry, type HistoryHeader } from './history-table.js';
import {
  DEFAULT_FILTERS,
  DEFAULT_SORT,
  ORGANIZATIONAL_FILTER_OPTIONS,
  SECURITY_FILTER_OPTIONS,
  buildHistoryRecord,
  filterHistoryByStatus,
  nextSort,
  pageSelectionState,
  paginateRows,
  pruneSelection,
  removalConfirmationText,
  runAfterConfirmation,
  setPageSelected,
  sortHistoryRows,
  type FilterOption,
  type HistoryFilters,
  type HistoryRecord,
  type HistorySort,
  type OrganizationalFilter,
  type SecurityFilter,
  type SortKey,
} from './history-table-view.js';
import {
  HISTORY_TABLE_COLUMN_COUNT,
  renderHistoryRow,
  type RenderedHistoryRow,
} from './history-table-render.js';
import { senderProfileRepo } from '../../infrastructure/memory/sender-profile-repository.js';
import type { TrustFlagIndex } from '../../domain/sender-profile.js';
import type { AutoAnalysisSession } from '../../infrastructure/scheduling/auto-analysis-session.js';
import {
  listAccountsWithFolders,
  getInboxFolders,
  flattenFolders,
  getAccountFolders,
} from '../../infrastructure/scheduling/mail-folder-discovery.js';
import { automaticActionsSettingsRepo } from '../../infrastructure/settings/automatic-actions-settings.js';
import type { AutomaticActionsSettings } from '../../domain/automatic-actions.js';
import {
  threatIntelSettingsRepo,
  type ThreatIntelSettings,
} from '../../infrastructure/settings/threat-intel-settings.js';
import type { SecurityClassification } from '../../domain/security-verdict.js';
import {
  readLogBuffer,
  clearLogBuffer,
  readLogResolutions,
  markLogErrorsResolved,
} from '../../shared/logger.js';
import { parseLogLine } from '../../shared/log-line.js';
import {
  filterLogRows,
  groupLogRows,
  listComponents,
  summarizeDiagnostics,
  toResolutionMap,
  type LogFilter,
  type SeverityFilter,
  type TimeRange,
} from '../../shared/log-diagnostics.js';
import { renderDiagnosticSummary, renderLogGroups } from './logs-render.js';
import { buildLogExport, redactSettingsForExport } from '../../shared/redaction.js';
import {
  authVerificationSettingsRepo,
  type AuthVerificationSettings,
} from '../../infrastructure/settings/auth-verification-settings.js';

// ── DOM refs ────────────────────────────────────────────────

const $ = (id: string): HTMLElement =>
  document.getElementById(id) ?? document.body;

const loadingState = $('loadingState');
const emptyState = $('emptyState');
const errorState = $('errorState');
const errorMessage = $('errorMessage');
const historyList = $('historyList') as HTMLDivElement;
const historySearch = $('historySearch') as HTMLInputElement;
const historyTableBody = $('historyTableBody') as HTMLTableSectionElement;
const entryCount = $('entryCount');
const clearBtn = $('clearBtn') as HTMLButtonElement;
const refreshBtn = $('refreshBtn') as HTMLButtonElement;
const retryBtn = $('retryBtn') as HTMLButtonElement;
const historyInProgressList = $('historyInProgressList');
const historyInProgressCount = $('historyInProgressCount');
const historyPendingList = $('historyPendingList');
const historyPendingCount = $('historyPendingCount');
const historyPastContent = $('historyPastContent');
const historyPastEmpty = $('historyPastEmpty');
const historySecurityFilter = $('historySecurityFilter') as HTMLSelectElement;
const historyOrgFilter = $('historyOrgFilter') as HTMLSelectElement;
const historySelectPage = $('historySelectPage') as HTMLInputElement;
const historySelectionCount = $('historySelectionCount');
const historyBulkDeleteBtn = $('historyBulkDeleteBtn') as HTMLButtonElement;
const historyPager = $('historyPager');
const historyPrevPage = $('historyPrevPage') as HTMLButtonElement;
const historyNextPage = $('historyNextPage') as HTMLButtonElement;
const historyPageLabel = $('historyPageLabel');
const queueLoadingState = $('queueLoadingState');
const queueErrorState = $('queueErrorState');
const queueErrorMessage = $('queueErrorMessage');
const queueCards = $('queueCards');
const queuePendingCount = $('queuePendingCount');
const queueInProgressCount = $('queueInProgressCount');
const queueProgress = $('queueProgress');
const queueRefreshBtn = $('queueRefreshBtn') as HTMLButtonElement;
const queueRetryBtn = $('queueRetryBtn') as HTMLButtonElement;

// ── Background communication ────────────────────────────────
interface QueueStatusRecord extends AnalysisStateView {
  attempts: number;
}

interface QueueStatusPayload {
  queue: QueuedEmail[];
  records: QueueStatusRecord[];
  session: AutoAnalysisSession;
  batchLimitPerRun: number;
}

type BackgroundResponse =
  | {
      ok: true;
      entries?: HistoryEntry[];
      securityEntries?: SecurityHistoryEntry[];
      settings?: AiSettings;
      queueStatus?: QueueStatusPayload;
    }
  | { ok: false; error: string };

/** Messages this popup sends to the background (subset of ExtensionMessage). */
type BackgroundMessage =
  | { type: 'history:getAll' }
  | { type: 'history:delete'; id: string }
  | { type: 'history:clear' }
  | { type: 'history:deleteGroup'; orgIds: string[]; securityIds: string[] }
  | { type: 'security:getAll' }
  | { type: 'security:clear' }
  | { type: 'security:markSender'; emailFrom: string; marked: 'trusted' | 'blocked' }
  | { type: 'security:reanalyze'; messageId: number }
  | { type: 'queue:getStatus' }
  | { type: 'settings:get' };

/**
 * Sends a message to the background script and waits for a response.
 */
async function sendToBackground(msg: BackgroundMessage): Promise<BackgroundResponse> {
  const response = await browser.runtime.sendMessage(msg);
  return response as BackgroundResponse;
}

async function readEntries(): Promise<HistoryEntry[]> {
  const response = await sendToBackground({ type: 'history:getAll' });
  if (!response.ok) throw new Error(response.error);
  return response.entries ?? [];
}

async function readSecurityEntries(): Promise<SecurityHistoryEntry[]> {
  const response = await sendToBackground({ type: 'security:getAll' });
  if (!response.ok) throw new Error(response.error);
  return response.securityEntries ?? [];
}

async function deleteGroupEntries(orgIds: string[], securityIds: string[]): Promise<void> {
  const response = await sendToBackground({ type: 'history:deleteGroup', orgIds, securityIds });
  if (!response.ok) throw new Error(response.error);
}

async function clearAll(): Promise<void> {
  const response = await sendToBackground({ type: 'history:clear' });
  if (!response.ok) throw new Error(response.error);
}

async function clearAllSecurity(): Promise<void> {
  const response = await sendToBackground({ type: 'security:clear' });
  if (!response.ok) throw new Error(response.error);
}

async function markSender(emailFrom: string, marked: 'trusted' | 'blocked'): Promise<void> {
  const response = await sendToBackground({ type: 'security:markSender', emailFrom, marked });
  if (!response.ok) throw new Error(response.error);
}

async function reanalyzeSecurity(messageId: number): Promise<void> {
  const response = await sendToBackground({ type: 'security:reanalyze', messageId });
  if (!response.ok) throw new Error(response.error);
}

async function readQueueStatus(): Promise<QueueStatusPayload> {
  const response = await sendToBackground({ type: 'queue:getStatus' });
  if (!response.ok) throw new Error(response.error);
  if (!response.queueStatus) throw new Error('Resposta sem dados da fila.');
  return response.queueStatus;
}

async function readQueueStatusSafely(): Promise<{ status: QueueStatusPayload } | { error: string }> {
  try {
    return { status: await readQueueStatus() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Erro desconhecido' };
  }
}

async function loadQueueStatus(): Promise<void> {
  queueLoadingState.hidden = false;
  queueErrorState.hidden = true;
  queueCards.hidden = true;
  queueErrorMessage.textContent = '';

  try {
    renderQueueStatus(await readQueueStatus());
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Erro desconhecido';
    showQueueError(msg);
  }
}

function analysisStatusLabel(status: AnalysisListItem['status']): string {
  return status === 'in_progress' ? 'Em andamento' : 'Pendente';
}

function renderAnalysisItem(item: AnalysisListItem): HTMLElement {
  const wrap = el('div', 'analysis-item');
  wrap.appendChild(el('div', 'analysis-item__id', item.headerMessageId));

  const meta = el('div', 'analysis-item__meta');
  meta.appendChild(el('span', 'analysis-item__path', item.folderPath));
  const statusClass = item.status === 'in_progress' ? 'badge--status-in-progress' : 'badge--status-pending';
  meta.appendChild(badge(analysisStatusLabel(item.status), statusClass));
  wrap.appendChild(meta);

  if (item.updatedAt) {
    wrap.appendChild(el('div', 'analysis-item__submeta', 'Atualizado em ' + formatTime(item.updatedAt)));
  }
  return wrap;
}

function renderAnalysisGroup(
  list: HTMLElement,
  countEl: HTMLElement,
  items: AnalysisListItem[],
  emptyText: string,
  unavailableMessage: string | null
): void {
  countEl.textContent = items.length > 0 ? String(items.length) : '';
  if (unavailableMessage !== null) {
    list.replaceChildren(el('p', 'history-group__empty', 'Não foi possível carregar a fila: ' + unavailableMessage));
    return;
  }
  if (items.length === 0) {
    list.replaceChildren(el('p', 'history-group__empty', emptyText));
    return;
  }
  list.replaceChildren(...items.map((item) => renderAnalysisItem(item)));
}

function renderQueueProgress(session: AutoAnalysisSession, batchLimitPerRun: number): string {
  const processed = session.processedCount;
  const lastProcessedLine = session.lastProcessedAt
    ? '<div class="queue-progress__submeta">Última execução em ' + escapeHtml(formatTime(session.lastProcessedAt)) + '</div>'
    : '<div class="queue-progress__submeta">Nenhum item processado nesta sessão.</div>';

  return (
    '<div class="queue-progress">' +
    '  <div class="queue-progress__value">' +
    escapeHtml(`${processed} / ${batchLimitPerRun}`) +
    '</div>' +
    '  <div class="queue-progress__label">processados hoje</div>' +
    lastProcessedLine +
    '</div>'
  );
}

function renderQueueStatus(status: QueueStatusPayload): void {
  const groups = groupAnalyses({ queue: status.queue, records: status.records, past: [] });

  queueLoadingState.hidden = true;
  queueErrorState.hidden = true;
  queueCards.hidden = false;
  queuePendingCount.textContent = String(groups.pending.length);
  queueInProgressCount.textContent = String(groups.inProgress.length);
  queueProgress.innerHTML = renderQueueProgress(status.session, status.batchLimitPerRun);
}

function showQueueError(msg: string): void {
  queueLoadingState.hidden = true;
  queueErrorState.hidden = false;
  queueCards.hidden = true;
  queueErrorMessage.textContent = msg;
}

// ── Grouping ────────────────────────────────────────────────

/** One email's combined organizational + security history. */
interface HistoryGroup {
  key: string;
  messageId?: number;
  orgEntries: HistoryEntry[];
  securityEntries: SecurityHistoryEntry[];
  latestTimestamp: string;
}

/**
 * Groups organizational and security entries by messageId. Entries
 * without a messageId (saved before this field existed) each get their
 * own group, keyed by their own id — same as today's ungrouped list.
 */
function groupHistoryEntries(
  orgEntries: readonly HistoryEntry[],
  securityEntries: readonly SecurityHistoryEntry[]
): HistoryGroup[] {
  const groups = new Map<string, HistoryGroup>();

  function getOrCreate(messageId: number | undefined, fallbackId: string): HistoryGroup {
    const key = messageId !== undefined ? `m:${messageId}` : `e:${fallbackId}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, messageId, orgEntries: [], securityEntries: [], latestTimestamp: '' };
      groups.set(key, group);
    }
    return group;
  }

  for (const entry of orgEntries) {
    getOrCreate(entry.messageId, entry.id).orgEntries.push(entry);
  }
  for (const entry of securityEntries) {
    getOrCreate(entry.messageId, entry.id).securityEntries.push(entry);
  }

  for (const group of groups.values()) {
    group.orgEntries.sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    group.securityEntries.sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const timestamps = [...group.orgEntries, ...group.securityEntries].map((e) => e.timestamp);
    group.latestTimestamp = timestamps.reduce((max, t) => (t > max ? t : max));
  }

  return Array.from(groups.values()).sort(
    (a, b) => new Date(b.latestTimestamp).getTime() - new Date(a.latestTimestamp).getTime()
  );
}

// ── Formatting helpers ──────────────────────────────────────

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

/** Creates an element and sets its text with textContent (never innerHTML). */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(text: string, className: string): HTMLSpanElement {
  return el('span', 'badge ' + className, text);
}

const noMatchCell = el('td', undefined, 'Nenhum resultado para a busca ou os filtros.');
noMatchCell.colSpan = HISTORY_TABLE_COLUMN_COUNT;
const noMatchRow = el('tr', 'history-table__empty');
noMatchRow.hidden = true;
noMatchRow.appendChild(noMatchCell);

function fillSelect<T extends string>(select: HTMLSelectElement, options: readonly FilterOption<T>[]): void {
  select.replaceChildren(
    ...options.map((option) => {
      const node = el('option', undefined, option.label) as HTMLOptionElement;
      node.value = option.value;
      return node;
    })
  );
}

/** Table state: the records of the past analyses and the view over them. */
interface HistoryTableState {
  groups: Map<string, HistoryGroup>;
  records: HistoryRecord[];
  query: string;
  filters: HistoryFilters;
  sort: HistorySort;
  page: number;
  selected: Set<string>;
  pageRows: RenderedHistoryRow[];
}

const tableState: HistoryTableState = {
  groups: new Map(),
  records: [],
  query: '',
  filters: { ...DEFAULT_FILTERS },
  sort: DEFAULT_SORT,
  page: 1,
  selected: new Set(),
  pageRows: [],
};

function renderGroupActions(group: HistoryGroup, headEntry: HistoryHeader): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'entry__actions';

  const trustBtn = document.createElement('button');
  trustBtn.className = 'btn btn--small';
  trustBtn.textContent = 'Marcar remetente confiável';
  trustBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await markSender(headEntry.emailFrom, 'trusted');
    await loadHistory();
  });
  wrap.appendChild(trustBtn);

  const blockBtn = document.createElement('button');
  blockBtn.className = 'btn btn--small btn--danger';
  blockBtn.textContent = 'Bloquear remetente';
  blockBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await markSender(headEntry.emailFrom, 'blocked');
    await loadHistory();
  });
  wrap.appendChild(blockBtn);

  const reanalyzeBtn = document.createElement('button');
  reanalyzeBtn.className = 'btn btn--small';
  reanalyzeBtn.textContent = 'Reanalisar segurança';
  reanalyzeBtn.disabled = group.messageId === undefined;
  reanalyzeBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (group.messageId === undefined) return;
    reanalyzeBtn.disabled = true;
    reanalyzeBtn.textContent = 'Reanalisando…';
    await reanalyzeSecurity(group.messageId);
    await loadHistory();
  });
  wrap.appendChild(reanalyzeBtn);

  const removeBtn = document.createElement('button');
  removeBtn.className = 'btn btn--small btn--danger';
  removeBtn.textContent = 'Remover';
  removeBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await runAfterConfirmation({
      message: removalConfirmationText('one', 1),
      confirm: (message) => window.confirm(message),
      run: () => removeGroups([group.key]),
    });
  });
  wrap.appendChild(removeBtn);

  return wrap;
}

/** Removes the given analyses one by one, then reloads. Errors go to the error state. */
async function removeGroups(keys: readonly string[]): Promise<void> {
  try {
    for (const key of keys) {
      const group = tableState.groups.get(key);
      if (!group) continue;
      await deleteGroupEntries(
        group.orgEntries.map((entry) => entry.id),
        group.securityEntries.map((entry) => entry.id)
      );
    }
  } catch (error) {
    showError(error instanceof Error ? error.message : 'Erro desconhecido');
    return;
  }
  await loadHistory();
}

function buildRecords(groups: HistoryGroup[], byAddress: TrustFlagIndex): HistoryRecord[] {
  tableState.groups = new Map(groups.map((group) => [group.key, group] as const));
  return groups.map((group) => buildHistoryRecord(group, byAddress));
}

function resetTable(): void {
  tableState.records = [];
  tableState.groups = new Map();
  tableState.selected = new Set();
  tableState.pageRows = [];
  historyTableBody.replaceChildren();
}

function isFiltered(): boolean {
  return (
    tableState.query.trim() !== '' ||
    tableState.filters.security !== 'all' ||
    tableState.filters.organizational !== 'all'
  );
}

/**
 * Renders the current page of the table: filter by search and status, sort,
 * then paginate. Only the rows of the page are built into the DOM.
 */
function renderHistoryTable(): void {
  const matched = filterHistoryRows(tableState.records, tableState.query);
  const filtered = filterHistoryByStatus(matched, tableState.filters);
  const sorted = sortHistoryRows(filtered, tableState.sort);
  const page = paginateRows(sorted, tableState.page);
  tableState.page = page.page;

  const rows: RenderedHistoryRow[] = [];
  for (const record of page.items) {
    const group = tableState.groups.get(record.key);
    if (!group) continue;
    const actions = renderGroupActions(group, pickHeadEntry(group));
    rows.push(
      renderHistoryRow(document, record, group, {
        selected: tableState.selected.has(record.key),
        actions,
        onSelectChange: handleRowSelection,
      })
    );
  }
  tableState.pageRows = rows;

  historyTableBody.replaceChildren(...rows.flatMap((row) => [row.summary, row.details]), noMatchRow);
  noMatchRow.hidden = sorted.length > 0;
  updateCount(sorted.length, tableState.records.length, isFiltered());
  updatePager(page.page, page.pageCount, page.total);
  updateSortHeaders();
  updateSelectionUi();
}

function updatePager(page: number, pageCount: number, total: number): void {
  historyPager.hidden = total === 0;
  historyPrevPage.disabled = page <= 1;
  historyNextPage.disabled = page >= pageCount;
  historyPageLabel.textContent = 'Página ' + page + ' de ' + pageCount;
}

function updateSortHeaders(): void {
  for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-history-sort]'))) {
    const key = button.getAttribute('data-history-sort');
    const header = button.parentElement;
    const indicator = button.querySelector('.history-table__sort-indicator');
    const active = key === tableState.sort.key;
    header?.setAttribute(
      'aria-sort',
      active ? (tableState.sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'
    );
    if (indicator) {
      indicator.textContent = active ? (tableState.sort.direction === 'asc' ? '↑' : '↓') : '';
    }
  }
}

function updateSelectionUi(): void {
  const pageKeys = tableState.pageRows.map((row) => row.summary.getAttribute('data-key') ?? '');
  const state = pageSelectionState(tableState.selected, pageKeys);
  historySelectPage.checked = state === 'all';
  historySelectPage.indeterminate = state === 'some';
  historySelectPage.disabled = pageKeys.length === 0;

  for (const row of tableState.pageRows) {
    row.checkbox.checked = tableState.selected.has(row.summary.getAttribute('data-key') ?? '');
  }

  const count = tableState.selected.size;
  historySelectionCount.textContent =
    count === 0 ? 'Nenhuma análise selecionada' : count === 1 ? '1 análise selecionada' : count + ' análises selecionadas';
  historyBulkDeleteBtn.disabled = count === 0;
}

function handleRowSelection(key: string, checked: boolean): void {
  tableState.selected = setPageSelected(tableState.selected, [key], checked);
  updateSelectionUi();
}

function updateCount(visible: number, total: number, filtered: boolean): void {
  if (total === 0) {
    entryCount.textContent = '';
    return;
  }
  entryCount.textContent = filtered ? visible + ' de ' + total + ' e-mail(s)' : total + ' e-mail(s)';
}

function showLoading(): void {
  loadingState.hidden = false;
  emptyState.hidden = true;
  errorState.hidden = true;
  historyList.hidden = true;
  entryCount.textContent = '';
}

function showError(msg: string): void {
  loadingState.hidden = true;
  emptyState.hidden = true;
  errorState.hidden = false;
  historyList.hidden = true;
  errorMessage.textContent = msg;
  entryCount.textContent = '';
}

// ── Load & render ───────────────────────────────────────────

async function loadHistory(): Promise<void> {
  showLoading();

  try {
    const [entries, securityEntries, trustIndexes, queue] = await Promise.all([
      readEntries(),
      readSecurityEntries(),
      senderProfileRepo.getTrustIndexes(),
      readQueueStatusSafely(),
    ]);
    const past = groupHistoryEntries(entries, securityEntries);
    const queueError = 'error' in queue ? queue.error : null;
    const analyses =
      'status' in queue
        ? groupAnalyses({ queue: queue.status.queue, records: queue.status.records, past })
        : groupAnalyses({ queue: [], records: [], past });
    const hasAnyAnalysis =
      analyses.inProgress.length + analyses.pending.length + analyses.past.length > 0;

    renderAnalysisGroup(
      historyInProgressList,
      historyInProgressCount,
      analyses.inProgress,
      'Nenhuma análise em andamento.',
      queueError
    );
    renderAnalysisGroup(
      historyPendingList,
      historyPendingCount,
      analyses.pending,
      'Nenhum e-mail pendente na fila.',
      queueError
    );

    tableState.records = buildRecords(analyses.past, trustIndexes.byAddress);
    tableState.selected = pruneSelection(
      tableState.selected,
      new Set(tableState.records.map((record) => record.key))
    );
    renderHistoryTable();
    historyPastContent.hidden = analyses.past.length === 0;
    historyPastEmpty.hidden = analyses.past.length > 0;

    const showList = hasAnyAnalysis || queueError !== null;
    if (!showList) {
      resetTable();
      entryCount.textContent = '';
    }
    loadingState.hidden = true;
    emptyState.hidden = showList;
    errorState.hidden = true;
    historyList.hidden = !showList;
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Erro desconhecido';
    showError(msg);
  }
}


// ── Event handlers ──────────────────────────────────────────

clearBtn.addEventListener('click', async () => {
  await runAfterConfirmation({
    message: removalConfirmationText('all', tableState.records.length),
    confirm: (message) => window.confirm(message),
    run: async () => {
      showLoading();
      try {
        await clearAll();
        await clearAllSecurity();
      } catch (error) {
        showError(error instanceof Error ? error.message : 'Erro desconhecido');
        return;
      }
      await loadHistory();
    },
  });
});

refreshBtn.addEventListener('click', loadHistory);
retryBtn.addEventListener('click', loadHistory);

historySearch.addEventListener('input', () => {
  tableState.query = historySearch.value;
  tableState.page = 1;
  renderHistoryTable();
});

fillSelect(historySecurityFilter, SECURITY_FILTER_OPTIONS);
fillSelect(historyOrgFilter, ORGANIZATIONAL_FILTER_OPTIONS);

historySecurityFilter.addEventListener('change', () => {
  tableState.filters = { ...tableState.filters, security: historySecurityFilter.value as SecurityFilter };
  tableState.page = 1;
  renderHistoryTable();
});

historyOrgFilter.addEventListener('change', () => {
  tableState.filters = {
    ...tableState.filters,
    organizational: historyOrgFilter.value as OrganizationalFilter,
  };
  tableState.page = 1;
  renderHistoryTable();
});

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-history-sort]'))) {
  button.addEventListener('click', () => {
    const key = button.getAttribute('data-history-sort') as SortKey;
    tableState.sort = nextSort(tableState.sort, key);
    tableState.page = 1;
    renderHistoryTable();
  });
}

historySelectPage.addEventListener('change', () => {
  const pageKeys = tableState.pageRows.map((row) => row.summary.getAttribute('data-key') ?? '');
  tableState.selected = setPageSelected(tableState.selected, pageKeys, historySelectPage.checked);
  updateSelectionUi();
});

historyPrevPage.addEventListener('click', () => {
  tableState.page -= 1;
  renderHistoryTable();
});

historyNextPage.addEventListener('click', () => {
  tableState.page += 1;
  renderHistoryTable();
});

historyBulkDeleteBtn.addEventListener('click', async () => {
  const keys = [...tableState.selected];
  await runAfterConfirmation({
    message: removalConfirmationText('selected', keys.length),
    confirm: (message) => window.confirm(message),
    run: () => removeGroups(keys),
  });
});

// ── Tab system ──────────────────────────────────────────────

const tabHistory = $('tabHistory');
const tabQueue = $('tabQueue');
const tabSettings = $('tabSettings');
const tabLogs = $('tabLogs');
const historySection = $('historySection');
const queueSection = $('queueSection');
const settingsSection = $('settingsSection');
const logsSection = $('logsSection');

type PopupTab = 'history' | 'queue' | 'settings' | 'logs';

const tabButtons: Record<PopupTab, HTMLElement> = {
  history: tabHistory,
  queue: tabQueue,
  settings: tabSettings,
  logs: tabLogs,
};

const panels: Record<PopupTab, HTMLElement> = {
  history: historySection,
  queue: queueSection,
  settings: settingsSection,
  logs: logsSection,
};

const panelIds = Object.keys(panels) as PopupTab[];

function switchTab(tab: PopupTab): void {
  const visibility = resolvePanelVisibility(tab, panelIds);
  for (const id of panelIds) {
    const visible = visibility.get(id) === true;
    panels[id].hidden = !visible;
    panels[id].classList.toggle('tab-content--active', visible);
    tabButtons[id].classList.toggle('tab-btn--active', visible);
    tabButtons[id].setAttribute('aria-selected', String(visible));
  }
  if (tab === 'queue') {
    void loadQueueStatus();
  }
  if (tab === 'logs') {
    startLogsAutoRefresh();
  } else {
    stopLogsAutoRefresh();
  }
}

tabHistory.addEventListener('click', () => switchTab('history'));
tabQueue.addEventListener('click', () => switchTab('queue'));
tabSettings.addEventListener('click', () => switchTab('settings'));
tabLogs.addEventListener('click', () => switchTab('logs'));

// ── Logs page ───────────────────────────────────────────────

const logsFilterEl = $('logsFilter') as HTMLInputElement;
const logsSeverityEl = $('logsSeverity') as HTMLSelectElement;
const logsComponentEl = $('logsComponent') as HTMLSelectElement;
const logsRangeEl = $('logsRange') as HTMLSelectElement;
const logsSummaryEl = $('logsSummary');
const logsOutputEl = $('logsOutput');
const logsCountEl = $('logsCount');
const logsRefreshBtn = $('logsRefreshBtn') as HTMLButtonElement;
const logsExportBtn = $('logsExportBtn') as HTMLButtonElement;
const logsClearBtn = $('logsClearBtn') as HTMLButtonElement;

const LOGS_AUTO_REFRESH_MS = 3000;

let allLogLines: string[] = [];
let logResolutions = new Map<string, number>();
let knownLogComponents = '';
let logsRefreshTimer: number | undefined;

async function loadLogs(): Promise<void> {
  const [lines, resolutions] = await Promise.all([readLogBuffer(), readLogResolutions()]);
  allLogLines = lines;
  logResolutions = toResolutionMap(resolutions);
  renderLogs();
}

function currentLogFilter(): LogFilter {
  return {
    severity: logsSeverityEl.value as SeverityFilter,
    component: logsComponentEl.value,
    range: logsRangeEl.value as TimeRange,
    text: logsFilterEl.value,
  };
}

/** Rebuilds the component options only when the set changes, so an open list is not reset. */
function syncComponentOptions(components: string[]): void {
  const signature = components.join('\n');
  if (signature === knownLogComponents) return;
  knownLogComponents = signature;
  const selected = logsComponentEl.value;
  logsComponentEl.textContent = '';
  for (const value of ['all', ...components]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value === 'all' ? 'Todos os componentes' : value;
    logsComponentEl.appendChild(option);
  }
  logsComponentEl.value = selected === 'all' || components.includes(selected) ? selected : 'all';
}

async function resolveLogErrors(keys: string[]): Promise<void> {
  await markLogErrorsResolved(keys);
  await loadLogs();
}

function startLogsAutoRefresh(): void {
  if (logsRefreshTimer !== undefined) return;
  void loadLogs();
  logsRefreshTimer = window.setInterval(() => void loadLogs(), LOGS_AUTO_REFRESH_MS);
}

function stopLogsAutoRefresh(): void {
  if (logsRefreshTimer === undefined) return;
  window.clearInterval(logsRefreshTimer);
  logsRefreshTimer = undefined;
}

function renderLogs(): void {
  const now = Date.now();
  const rows = allLogLines.map(parseLogLine);
  const visible = filterLogRows(rows, currentLogFilter(), now);
  const groups = groupLogRows(visible);
  const wasAtBottom =
    logsOutputEl.scrollHeight - logsOutputEl.scrollTop - logsOutputEl.clientHeight < 24;
  renderLogGroups(logsOutputEl, groups, document);
  renderDiagnosticSummary(
    logsSummaryEl,
    summarizeDiagnostics(rows, now, logResolutions),
    document,
    (keys) => void resolveLogErrors(keys)
  );
  syncComponentOptions(listComponents(rows));
  logsCountEl.textContent = `${visible.length} de ${rows.length} linha(s) · ${groups.length} entrada(s)`;
  if (wasAtBottom) {
    logsOutputEl.scrollTop = logsOutputEl.scrollHeight;
  }
}

async function clearLogs(): Promise<void> {
  if (!window.confirm('Apagar todos os logs salvos?')) return;
  await clearLogBuffer();
  await loadLogs();
}

logsFilterEl.addEventListener('input', renderLogs);
logsSeverityEl.addEventListener('change', renderLogs);
logsComponentEl.addEventListener('change', renderLogs);
logsRangeEl.addEventListener('change', renderLogs);
logsRefreshBtn.addEventListener('click', loadLogs);
logsExportBtn.addEventListener('click', exportLogs);
logsClearBtn.addEventListener('click', clearLogs);
queueRefreshBtn.addEventListener('click', loadQueueStatus);
queueRetryBtn.addEventListener('click', loadQueueStatus);

// ── Settings ────────────────────────────────────────────────

const providerEl = $('settingsProvider') as HTMLSelectElement;
const baseUrlEl = $('settingsBaseUrl') as HTMLInputElement;
const modelEl = $('settingsModel') as HTMLInputElement;
const modelListEl = $('modelList') as HTMLDataListElement;
const modelStatusEl = $('modelStatus');
const apiKeyField = $('apiKeyField');
const privacyModeEl = $('settingsPrivacyMode') as HTMLSelectElement;
const externalConsentField = $('externalConsentField');
const externalConsentEl = $('settingsExternalConsent') as HTMLInputElement;
const privacyModeStatusEl = $('privacyModeStatus');
const apiKeyEl = $('settingsApiKey') as HTMLInputElement;
const toggleApiKeyBtn = $('toggleApiKey') as HTMLButtonElement;
const timeoutEl = $('settingsTimeout') as HTMLInputElement;
const saveStatusEl = $('saveStatus');
const saveBtn = $('saveBtn') as HTMLButtonElement;
const exportBtn = $('exportBtn') as HTMLButtonElement;
const exportLogsBtn = $('exportLogsBtn') as HTMLButtonElement;
const importBtn = $('importBtn') as HTMLButtonElement;
const testBtn = $('testConnectionBtn') as HTMLButtonElement;
const testResultEl = $('testResult');
const autoAnalysisEnabledEl = $('autoAnalysisEnabled') as HTMLInputElement;
const autoAnalysisFieldsEl = $('autoAnalysisFields');
const autoAnalysisStartTimeEl = $('autoAnalysisStartTime') as HTMLInputElement;
const autoAnalysisEndTimeEl = $('autoAnalysisEndTime') as HTMLInputElement;
const autoAnalysisBatchLimitEl = $('autoAnalysisBatchLimit') as HTMLInputElement;
const autoAnalysisIntervalEl = $('autoAnalysisInterval') as HTMLInputElement;
const autoAnalysisFolderTreeEl = $('autoAnalysisFolderTree') as HTMLDivElement;

let autoAnalysisSaveTimeoutId: ReturnType<typeof setTimeout> | null = null;

const autoActionsMoveEnabledEl = $('autoActionsMoveEnabled') as HTMLInputElement;
const autoActionsMoveFieldsEl = $('autoActionsMoveFields');
const autoActionsMarkJunkEnabledEl = $('autoActionsMarkJunkEnabled') as HTMLInputElement;
const autoActionsMarkJunkFieldsEl = $('autoActionsMarkJunkFields');
let autoActionsSaveTimeoutId: ReturnType<typeof setTimeout> | null = null;

const threatIntelEnabledEl = $('threatIntelEnabled') as HTMLInputElement;
const threatIntelFieldsEl = $('threatIntelFields');
const threatIntelApiKeyEl = $('threatIntelApiKey') as HTMLInputElement;
const authTrustedServersEl = $('authTrustedServers') as HTMLInputElement;
let threatIntelSaveTimeoutId: ReturnType<typeof setTimeout> | null = null;

/** Must match `optional_permissions` in both manifest files. */
const THREAT_INTEL_ORIGINS = ['https://www.virustotal.com/*', 'https://urlscan.io/*'];

const myEmailInputEl = $('settingsMyEmailInput') as HTMLInputElement;
const addMyEmailBtn = $('addMyEmailBtn') as HTMLButtonElement;
const myEmailsListEl = $('myEmailsList') as HTMLDivElement;

let currentSettings: AiSettings | null = null;
let saveTimeoutId: ReturnType<typeof setTimeout> | null = null;
let myEmails: string[] = [];

// ── Auto-analysis bar (start/stop) ──────────────────────────

const autoAnalysisDotEl = $('autoAnalysisDot');
const autoAnalysisStatusTextEl = $('autoAnalysisStatusText');
const autoAnalysisToggleBtnEl = $('autoAnalysisToggleBtn') as HTMLButtonElement;

function renderAutoAnalysisBar(settings: AutoAnalysisSettings): void {
  const active = settings.enabled;
  autoAnalysisDotEl.className = 'auto-bar__dot ' + (active ? 'auto-bar__dot--active' : 'auto-bar__dot--inactive');
  autoAnalysisStatusTextEl.textContent = active ? 'Análise automática: ativa' : 'Análise automática: inativa';
  autoAnalysisToggleBtnEl.textContent = active ? 'Parar' : 'Iniciar';
  autoAnalysisToggleBtnEl.className = 'btn btn--small btn--auto-toggle ' +
    (active ? 'btn--auto-toggle-started' : 'btn--auto-toggle-stopped');
}

autoAnalysisToggleBtnEl.addEventListener('click', async () => {
  const current = await autoAnalysisSettingsRepo.get();
  const newEnabled = !current.enabled;
  await autoAnalysisSettingsRepo.save({ ...current, enabled: newEnabled });
  autoAnalysisEnabledEl.checked = newEnabled;
  autoAnalysisFieldsEl.hidden = !newEnabled;
  renderAutoAnalysisBar({ ...current, enabled: newEnabled });
  showSaveStatus('success', newEnabled ? 'Análise automática iniciada ✓' : 'Análise automática parada ✓');
});

// ── "My emails" list ────────────────────────────────────────

function renderMyEmails(): void {
  myEmailsListEl.innerHTML = '';
  for (const email of myEmails) {
    const chip = document.createElement('span');
    chip.className = 'settings__email-chip';

    const label = document.createElement('span');
    label.textContent = email;
    chip.appendChild(label);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'settings__email-remove';
    removeBtn.title = 'Remover';
    removeBtn.setAttribute('aria-label', 'Remover ' + email);
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => {
      myEmails = myEmails.filter((e) => e !== email);
      renderMyEmails();
      triggerAutoSave();
    });
    chip.appendChild(removeBtn);

    myEmailsListEl.appendChild(chip);
  }
}

function addMyEmail(): void {
  const value = myEmailInputEl.value.trim().toLowerCase();
  if (!value) return;
  if (!myEmails.includes(value)) {
    myEmails.push(value);
    renderMyEmails();
    triggerAutoSave();
  }
  myEmailInputEl.value = '';
}

addMyEmailBtn.addEventListener('click', addMyEmail);
myEmailInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addMyEmail();
  }
});

function updateFieldVisibility(provider: AiProvider): void {
  const needsApiKey = provider === 'openrouter' || provider === 'deepseek';
  apiKeyField.hidden = !needsApiKey;
}

async function fetchOllamaModels(): Promise<void> {
  modelStatusEl.textContent = 'Buscando modelos…';
  modelListEl.innerHTML = '';
  try {
    const result = await (browser as any).ollamaBridge.listModels();
    if (!result.ok) {
      modelStatusEl.textContent = `Erro: ${result.error}`;
      return;
    }
    const models: Array<{ name: string; size?: number }> = result.models ?? [];
    if (models.length === 0) {
      modelStatusEl.textContent = 'Nenhum modelo encontrado';
      return;
    }
    interface ModelInfo { name: string; params: number | null }
    const parsed: ModelInfo[] = models.map(m => {
      const match = m.name.match(/:(\d+(?:\.\d+)?)b/i);
      const params = match ? parseFloat(match[1]) : null;
      return { name: m.name, params };
    });
    parsed.sort((a, b) => {
      if (a.params !== null && b.params !== null) return b.params - a.params;
      if (a.params !== null) return -1;
      if (b.params !== null) return 1;
      return a.name.localeCompare(b.name);
    });
    for (const m of parsed) {
      const opt = document.createElement('option');
      opt.value = m.name;
      modelListEl.appendChild(opt);
    }
    const best = parsed.find(m => m.params !== null && m.params <= 9);
    if (best && !currentSettings?.model) {
      modelEl.value = best.name;
      triggerAutoSave();
    }
    modelStatusEl.textContent = `${models.length} modelo(s) disponível(is)`;
  } catch {
    modelStatusEl.textContent = 'Erro ao conectar ao Ollama';
  }
}

function getFormValues(): AiSettings {
  return {
    provider: providerEl.value as AiProvider,
    baseUrl: baseUrlEl.value.trim(),
    model: modelEl.value.trim(),
    apiKey: apiKeyEl.value.trim() || undefined,
    timeout: parseInt(timeoutEl.value, 10) || 300,
    myEmails: [...myEmails],
    privacyMode: privacyModeEl.value as PrivacyMode,
    externalAiConsent: externalConsentEl.checked,
    securityAiEnabled: currentSettings?.securityAiEnabled,
    runtime: currentSettings?.runtime,
    llamacppBaseUrl: currentSettings?.llamacppBaseUrl,
  };
}

const PRIVACY_BLOCK_MESSAGES: Record<string, string> = {
  offline_mode: 'Modo offline: nenhuma chamada de IA é feita; só a análise determinística roda.',
  external_provider_in_local_mode: 'Modo local: o provedor externo selecionado está bloqueado. Use Ollama ou mude para IA externa.',
  external_consent_missing: 'Marque a autorização para enviar e-mails ao provedor externo.',
};

function updatePrivacyModeUi(): void {
  externalConsentField.hidden = privacyModeEl.value !== 'external';
  const policy = resolveAiPolicy({
    provider: providerEl.value,
    privacyMode: privacyModeEl.value,
    externalAiConsent: externalConsentEl.checked,
  });
  privacyModeStatusEl.textContent = policy.blockReason ? PRIVACY_BLOCK_MESSAGES[policy.blockReason] ?? '' : '';
}

function applySettings(settings: AiSettings): void {
  providerEl.value = settings.provider;
  baseUrlEl.value = settings.baseUrl;
  modelEl.value = settings.model;
  apiKeyEl.value = settings.apiKey ?? '';
  timeoutEl.value = String(settings.timeout);
  myEmails = [...(settings.myEmails ?? [])];
  renderMyEmails();
  updateFieldVisibility(settings.provider);
  const policy = resolveAiPolicy(settings);
  privacyModeEl.value = policy.mode;
  externalConsentEl.checked = policy.externalAiConsent;
  updatePrivacyModeUi();
  currentSettings = settings;
  if (settings.provider === 'ollama') {
    fetchOllamaModels();
  }
}

function showSaveStatus(type: 'success' | 'error', msg: string): void {
  saveStatusEl.textContent = msg;
  saveStatusEl.className = 'settings__status settings__status--' + type;
}

function triggerAutoSave(): void {
  if (saveTimeoutId) clearTimeout(saveTimeoutId);
  saveTimeoutId = setTimeout(async () => {
    const values = getFormValues();
    try {
      await settingsRepo.save(values);
      currentSettings = values;
      showSaveStatus('success', 'Salvo ✓');
    } catch {
      showSaveStatus('error', 'Erro ao salvar ✗');
    }
  }, 500);
}

providerEl.addEventListener('change', () => {
  const provider = providerEl.value as AiProvider;
  const defaults = getProviderDefaults(provider);
  baseUrlEl.value = defaults.baseUrl;
  modelEl.value = '';
  apiKeyEl.value = '';
  updateFieldVisibility(provider);
  updatePrivacyModeUi();
  triggerAutoSave();
  if (provider === 'ollama') {
    fetchOllamaModels();
  }
});

baseUrlEl.addEventListener('input', () => {
  triggerAutoSave();
});

privacyModeEl.addEventListener('change', () => {
  if (privacyModeEl.value !== 'external') {
    externalConsentEl.checked = false;
  }
  updatePrivacyModeUi();
  triggerAutoSave();
});
externalConsentEl.addEventListener('change', () => {
  updatePrivacyModeUi();
  triggerAutoSave();
});

modelEl.addEventListener('input', triggerAutoSave);
apiKeyEl.addEventListener('input', triggerAutoSave);
timeoutEl.addEventListener('input', triggerAutoSave);

toggleApiKeyBtn.addEventListener('click', () => {
  if (apiKeyEl.type === 'password') {
    apiKeyEl.type = 'text';
    toggleApiKeyBtn.textContent = '🙈';
  } else {
    apiKeyEl.type = 'password';
    toggleApiKeyBtn.textContent = '👁️';
  }
});

// ── Export / Import / Save ──────────────────────────────────

async function exportSettings(): Promise<void> {
  try {
    const [aiSettings, autoAnalysisSettings, automaticActionsSettings, threatIntelSettings, authVerificationSettings] =
      await Promise.all([
        settingsRepo.get(),
        autoAnalysisSettingsRepo.get(),
        automaticActionsSettingsRepo.get(),
        threatIntelSettingsRepo.get(),
        authVerificationSettingsRepo.get(),
      ]);

    const exportData = {
      exportedAt: new Date().toISOString(),
      version: '1.0',
      aiSettings: redactSettingsForExport(aiSettings),
      autoAnalysisSettings,
      automaticActionsSettings,
      threatIntelSettings: redactSettingsForExport(threatIntelSettings),
      authVerificationSettings,
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `thunderbird-ollama-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showSaveStatus('success', 'Configurações exportadas ✓');
  } catch (error) {
    showSaveStatus('error', 'Erro ao exportar ✗');
  }
}

async function exportLogs(): Promise<void> {
  try {
    const lines = await readLogBuffer();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const blob = new Blob([buildLogExport(lines)], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mailsift-logs-${stamp}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showSaveStatus('success', `Logs exportados (${lines.length} linhas) ✓`);
  } catch (error) {
    showSaveStatus('error', 'Erro ao exportar logs ✗');
  }
}

async function importSettings(): Promise<void> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        showSaveStatus('error', 'Arquivo JSON inválido ✗');
        return;
      }

      if (!data.aiSettings || !data.autoAnalysisSettings || !data.automaticActionsSettings || !data.threatIntelSettings) {
        showSaveStatus('error', 'Arquivo de configurações inválido — campos obrigatórios ausentes ✗');
        return;
      }

      const [currentAi, currentThreatIntel] = await Promise.all([
        settingsRepo.get(),
        threatIntelSettingsRepo.get(),
      ]);

      await Promise.all([
        settingsRepo.save({
          ...data.aiSettings,
          apiKey: data.aiSettings.apiKey ?? currentAi.apiKey,
        }),
        autoAnalysisSettingsRepo.save(data.autoAnalysisSettings),
        automaticActionsSettingsRepo.save(data.automaticActionsSettings),
        threatIntelSettingsRepo.save({
          ...data.threatIntelSettings,
          virusTotalApiKey:
            data.threatIntelSettings.virusTotalApiKey ?? currentThreatIntel.virusTotalApiKey,
        }),
        data.authVerificationSettings
          ? authVerificationSettingsRepo.save(data.authVerificationSettings)
          : Promise.resolve(),
      ]);

      // Reload all settings in the UI
      await loadSettings();
      await loadAutoAnalysisSettings();
      await loadAutomaticActionsSettings();
      await loadThreatIntelSettings();
      await loadAuthSettings();

      showSaveStatus('success', 'Configurações importadas ✓');
    } catch (error) {
      showSaveStatus('error', 'Erro ao importar ✗');
    }
  });

  input.click();
}

async function saveAllSettings(): Promise<void> {
  try {
    const aiValues = getFormValues();
    const autoAnalysisValues = getAutoAnalysisFormValues();
    const automaticActionsValues = getAutomaticActionsFormValues();
    const threatIntelValues = getThreatIntelFormValues();
    const authValues = getAuthFormValues();

    await Promise.all([
      settingsRepo.save(aiValues),
      autoAnalysisSettingsRepo.save(autoAnalysisValues),
      automaticActionsSettingsRepo.save(automaticActionsValues),
      threatIntelSettingsRepo.save(threatIntelValues),
      authVerificationSettingsRepo.save(authValues),
    ]);
    showSaveStatus('success', 'Todas as configurações salvas ✓');
  } catch {
    showSaveStatus('error', 'Erro ao salvar configurações ✗');
  }
}

saveBtn.addEventListener('click', saveAllSettings);
exportBtn.addEventListener('click', exportSettings);
exportLogsBtn.addEventListener('click', exportLogs);
importBtn.addEventListener('click', importSettings);

testBtn.addEventListener('click', async () => {
  const settings = getFormValues();
  testBtn.disabled = true;
  testBtn.textContent = 'Testando…';
  testResultEl.textContent = '';
  testResultEl.className = 'settings__test-result';
  try {
    let reachable = false;
    let detail = '';
    if (settings.provider === 'ollama') {
      const result = await (browser as any).ollamaBridge.healthCheck();
      reachable = result.reachable;
      detail = reachable ? 'conectado' : 'sem resposta';
    } else {
      const url = `${settings.baseUrl.replace(/\/+$/, '')}/models`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), (settings.timeout || 300) * 1000);
      const response = await fetch(url, {
        method: 'GET',
        headers: settings.apiKey ? { 'Authorization': `Bearer ${settings.apiKey}` } : undefined,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      reachable = response.ok;
      detail = reachable ? 'conexão OK' : `HTTP ${response.status}`;
    }
    if (reachable) {
      testResultEl.textContent = `✓ Conexão OK (${detail})`;
      testResultEl.className = 'settings__test-result settings__test-result--success';
    } else {
      testResultEl.textContent = `✗ ${detail}`;
      testResultEl.className = 'settings__test-result settings__test-result--error';
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Erro desconhecido';
    testResultEl.textContent = `✗ ${msg}`;
    testResultEl.className = 'settings__test-result settings__test-result--error';
  } finally {
    testBtn.disabled = false;
    testBtn.textContent = 'Testar conexão';
  }
});

async function loadSettings(): Promise<void> {
  try {
    const settings = await settingsRepo.get();
    applySettings(settings);
    if (settings.provider !== 'ollama' && !settings.model) {
      const defaults: Record<string, string> = {
        openrouter: 'openai/gpt-4o-mini',
        deepseek: 'deepseek-chat',
      };
      if (defaults[settings.provider]) {
        modelEl.value = defaults[settings.provider];
        triggerAutoSave();
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Erro ao carregar configurações';
    showSaveStatus('error', msg);
  }
}

// ── Auto-analysis settings ───────────────────────────────────

function getSelectedDays(): number[] {
  const checkboxes = document.querySelectorAll<HTMLInputElement>('.auto-analysis__day');
  return Array.from(checkboxes)
    .filter((cb) => cb.checked)
    .map((cb) => Number(cb.value));
}

function setSelectedDays(days: readonly number[]): void {
  const checkboxes = document.querySelectorAll<HTMLInputElement>('.auto-analysis__day');
  checkboxes.forEach((cb) => {
    cb.checked = days.includes(Number(cb.value));
  });
}

function getSelectedFolders(): MonitoredFolder[] {
  const checkboxes = document.querySelectorAll<HTMLInputElement>(
    '.auto-analysis__folder-checkbox:not(:disabled)'
  );
  return Array.from(checkboxes)
    .filter((cb) => cb.checked)
    .map((cb) => ({
      accountId: cb.dataset.accountId ?? '',
      folderPath: cb.dataset.folderPath ?? '',
    }));
}

async function renderFolderTree(selectedFolders: readonly MonitoredFolder[]): Promise<void> {
  while (autoAnalysisFolderTreeEl.firstChild) {
    autoAnalysisFolderTreeEl.removeChild(autoAnalysisFolderTreeEl.firstChild);
  }
  const accounts = await listAccountsWithFolders();
  const inboxRefs = getInboxFolders(accounts);

  for (const account of accounts) {
    const accountLabel = document.createElement('div');
    accountLabel.className = 'auto-analysis__folder-item auto-analysis__folder-item--account';
    accountLabel.textContent = account.name;
    autoAnalysisFolderTreeEl.appendChild(accountLabel);

    for (const folder of flattenFolders(getAccountFolders(account))) {
      const isInbox = inboxRefs.some(
        (r) => r.accountId === account.id && r.folderPath === folder.path
      );
      const isSelected =
        isInbox ||
        selectedFolders.some(
          (f) => f.accountId === account.id && f.folderPath === folder.path
        );

      const item = document.createElement('label');
      item.className =
        'auto-analysis__folder-item' + (isInbox ? ' auto-analysis__folder-item--disabled' : '');

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'auto-analysis__folder-checkbox';
      checkbox.dataset.accountId = account.id;
      checkbox.dataset.folderPath = folder.path;
      checkbox.checked = isSelected;
      checkbox.disabled = isInbox;
      checkbox.addEventListener('change', triggerAutoAnalysisAutoSave);

      const text = document.createElement('span');
      text.textContent = folder.path + (isInbox ? ' (sempre incluída)' : '');

      item.appendChild(checkbox);
      item.appendChild(text);
      autoAnalysisFolderTreeEl.appendChild(item);
    }
  }
}

function applyAutoAnalysisSettings(settings: AutoAnalysisSettings): void {
  autoAnalysisEnabledEl.checked = settings.enabled;
  autoAnalysisFieldsEl.hidden = !settings.enabled;
  renderAutoAnalysisBar(settings);
  autoAnalysisStartTimeEl.value = settings.startTime;
  autoAnalysisEndTimeEl.value = settings.endTime;
  autoAnalysisBatchLimitEl.value = String(settings.batchLimitPerRun);
  autoAnalysisIntervalEl.value = String(settings.intervalBetweenAnalysesSeconds);
  setSelectedDays(settings.activeDays);
  renderFolderTree(settings.folders);
}

function getAutoAnalysisFormValues(): AutoAnalysisSettings {
  return {
    enabled: autoAnalysisEnabledEl.checked,
    startTime: autoAnalysisStartTimeEl.value || '08:00',
    endTime: autoAnalysisEndTimeEl.value || '18:00',
    activeDays: getSelectedDays(),
    batchLimitPerRun: parseInt(autoAnalysisBatchLimitEl.value, 10) || 20,
    intervalBetweenAnalysesSeconds: parseInt(autoAnalysisIntervalEl.value, 10) || 30,
    folders: getSelectedFolders(),
  };
}

function triggerAutoAnalysisAutoSave(): void {
  if (autoAnalysisSaveTimeoutId) clearTimeout(autoAnalysisSaveTimeoutId);
  autoAnalysisSaveTimeoutId = setTimeout(async () => {
    const values = getAutoAnalysisFormValues();
    try {
      await autoAnalysisSettingsRepo.save(values);
      showSaveStatus('success', 'Salvo ✓');
    } catch {
      showSaveStatus('error', 'Erro ao salvar ✗');
    }
  }, 500);
}

autoAnalysisEnabledEl.addEventListener('change', () => {
  autoAnalysisFieldsEl.hidden = !autoAnalysisEnabledEl.checked;
  triggerAutoAnalysisAutoSave();
  // Sync the status bar immediately without waiting for debounced save
  const settings = getAutoAnalysisFormValues();
  renderAutoAnalysisBar(settings);
});
autoAnalysisStartTimeEl.addEventListener('input', triggerAutoAnalysisAutoSave);
autoAnalysisEndTimeEl.addEventListener('input', triggerAutoAnalysisAutoSave);
autoAnalysisBatchLimitEl.addEventListener('input', triggerAutoAnalysisAutoSave);
autoAnalysisIntervalEl.addEventListener('input', triggerAutoAnalysisAutoSave);
document
  .querySelectorAll('.auto-analysis__day')
  .forEach((cb) => cb.addEventListener('change', triggerAutoAnalysisAutoSave));

async function loadAutoAnalysisSettings(): Promise<void> {
  try {
    const settings = await autoAnalysisSettingsRepo.get();
    applyAutoAnalysisSettings(settings);
  } catch (error) {
    const msg =
      error instanceof Error
        ? error.message
        : 'Erro ao carregar configurações de análise automática';
    showSaveStatus('error', msg);
  }
}

// ── Automatic actions settings ───────────────────────────────

function getSelectedClassifications(selector: string): SecurityClassification[] {
  const checkboxes = document.querySelectorAll<HTMLInputElement>(selector);
  return Array.from(checkboxes)
    .filter((cb) => cb.checked)
    .map((cb) => cb.value as SecurityClassification);
}

function setSelectedClassifications(
  selector: string,
  classifications: readonly SecurityClassification[]
): void {
  const checkboxes = document.querySelectorAll<HTMLInputElement>(selector);
  checkboxes.forEach((cb) => {
    cb.checked = classifications.includes(cb.value as SecurityClassification);
  });
}

function applyAutomaticActionsSettings(settings: AutomaticActionsSettings): void {
  autoActionsMoveEnabledEl.checked = settings.moveEnabled;
  autoActionsMoveFieldsEl.hidden = !settings.moveEnabled;
  setSelectedClassifications('.automatic-actions__move-classification', settings.moveClassifications);

  autoActionsMarkJunkEnabledEl.checked = settings.markJunkEnabled;
  autoActionsMarkJunkFieldsEl.hidden = !settings.markJunkEnabled;
  setSelectedClassifications(
    '.automatic-actions__markjunk-classification',
    settings.markJunkClassifications
  );
}

function getAutomaticActionsFormValues(): AutomaticActionsSettings {
  return {
    moveEnabled: autoActionsMoveEnabledEl.checked,
    moveClassifications: getSelectedClassifications('.automatic-actions__move-classification'),
    markJunkEnabled: autoActionsMarkJunkEnabledEl.checked,
    markJunkClassifications: getSelectedClassifications(
      '.automatic-actions__markjunk-classification'
    ),
  };
}

function triggerAutomaticActionsAutoSave(): void {
  if (autoActionsSaveTimeoutId) clearTimeout(autoActionsSaveTimeoutId);
  autoActionsSaveTimeoutId = setTimeout(async () => {
    const values = getAutomaticActionsFormValues();
    try {
      await automaticActionsSettingsRepo.save(values);
      showSaveStatus('success', 'Salvo ✓');
    } catch {
      showSaveStatus('error', 'Erro ao salvar ✗');
    }
  }, 500);
}

autoActionsMoveEnabledEl.addEventListener('change', () => {
  autoActionsMoveFieldsEl.hidden = !autoActionsMoveEnabledEl.checked;
  triggerAutomaticActionsAutoSave();
});
document
  .querySelectorAll('.automatic-actions__move-classification')
  .forEach((cb) => cb.addEventListener('change', triggerAutomaticActionsAutoSave));

autoActionsMarkJunkEnabledEl.addEventListener('change', () => {
  autoActionsMarkJunkFieldsEl.hidden = !autoActionsMarkJunkEnabledEl.checked;
  triggerAutomaticActionsAutoSave();
});
document
  .querySelectorAll('.automatic-actions__markjunk-classification')
  .forEach((cb) => cb.addEventListener('change', triggerAutomaticActionsAutoSave));

async function loadAutomaticActionsSettings(): Promise<void> {
  try {
    const settings = await automaticActionsSettingsRepo.get();
    applyAutomaticActionsSettings(settings);
  } catch (error) {
    const msg =
      error instanceof Error
        ? error.message
        : 'Erro ao carregar configurações de ações automáticas';
    showSaveStatus('error', msg);
  }
}

// ── Threat intel settings ────────────────────────────────────

function applyThreatIntelSettings(settings: ThreatIntelSettings): void {
  threatIntelEnabledEl.checked = settings.enabled;
  threatIntelFieldsEl.hidden = !settings.enabled;
  threatIntelApiKeyEl.value = settings.virusTotalApiKey ?? '';
}

function getThreatIntelFormValues(): ThreatIntelSettings {
  return {
    enabled: threatIntelEnabledEl.checked,
    virusTotalApiKey: threatIntelApiKeyEl.value.trim() || undefined,
  };
}

function getAuthFormValues(): AuthVerificationSettings {
  const trustedAuthServIds = authTrustedServersEl.value
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  return { trustedAuthServIds };
}

async function loadAuthSettings(): Promise<void> {
  try {
    const settings = await authVerificationSettingsRepo.get();
    authTrustedServersEl.value = settings.trustedAuthServIds.join(', ');
  } catch (error) {
    showSaveStatus('error', 'Erro ao carregar verificação de autenticação ✗');
  }
}

async function loadThreatIntelSettings(): Promise<void> {
  try {
    const settings = await threatIntelSettingsRepo.get();
    applyThreatIntelSettings(settings);
  } catch (error) {
    const msg =
      error instanceof Error ? error.message : 'Erro ao carregar configurações de inteligência externa';
    showSaveStatus('error', msg);
  }
}

/**
 * Toggling the checkbox requests/removes the optional host permission
 * directly here (needs the user's click gesture — cannot be proxied
 * through the background page). `enabled` is only ever saved as `true`
 * if the Thunderbird permission prompt was accepted.
 */
threatIntelEnabledEl.addEventListener('change', async () => {
  if (threatIntelEnabledEl.checked) {
    const granted = await browser.permissions.request({ origins: THREAT_INTEL_ORIGINS });
    if (!granted) {
      threatIntelEnabledEl.checked = false;
      return;
    }
  } else {
    await browser.permissions.remove({ origins: THREAT_INTEL_ORIGINS });
  }
  threatIntelFieldsEl.hidden = !threatIntelEnabledEl.checked;
  try {
    await threatIntelSettingsRepo.save(getThreatIntelFormValues());
    showSaveStatus('success', 'Salvo ✓');
  } catch {
    showSaveStatus('error', 'Erro ao salvar ✗');
  }
});

threatIntelApiKeyEl.addEventListener('input', () => {
  if (threatIntelSaveTimeoutId) clearTimeout(threatIntelSaveTimeoutId);
  threatIntelSaveTimeoutId = setTimeout(async () => {
    try {
      await threatIntelSettingsRepo.save(getThreatIntelFormValues());
      showSaveStatus('success', 'Salvo ✓');
    } catch {
      showSaveStatus('error', 'Erro ao salvar ✗');
    }
  }, 500);
});

// ── Init ────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  loadHistory();
  loadSettings();
  loadAutoAnalysisSettings();
  loadAutomaticActionsSettings();
  loadThreatIntelSettings();
  loadAuthSettings();
});
