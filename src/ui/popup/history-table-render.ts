/**
 * DOM rendering for one row of the history table and its expanded details.
 *
 * Subjects, senders, summaries and reasons come from emails and AI output, so
 * they are untrusted. Every such value is written with `textContent` through
 * `createElement`, never `innerHTML`, so `<img onerror>` in a subject shows up
 * as plain text. The document is injected so the tests can check this with a
 * recording stand-in, because the Node test environment has no DOM (same
 * approach as logs-render.ts).
 */

import type { HistoryEntry } from '../../infrastructure/ollama/ollama-history.js';
import type { SecurityHistoryEntry } from '../../infrastructure/ollama/security-verdict-history.js';
import { ALLOWED_SECURITY_CLASSIFICATIONS } from '../../domain/security-verdict.js';
import { INJECTION_STATE_EXPLANATIONS, INJECTION_STATE_LABELS } from './injection-state.js';
import { latestEntry, type HistoryTableGroup } from './history-table.js';
import { buildEvidenceView, buildSignalEvidenceView, EVIDENCE_NOT_RECORDED_TEXT, NO_SIGNALS_TEXT } from './security-evidence-view.js';
import {
  organizationalStatusText,
  securityStatusText,
  type HistoryRecord,
} from './history-table-view.js';

/** The part of `Document` the renderer needs. */
export interface RenderDocument {
  createElement(tagName: string): HTMLElement;
}

export const LEGACY_EXPLANATION_TEXT = 'Texto de versão anterior, não verificado contra as evidências';

export const NOT_RECORDED_ACCOUNT_TEXT = 'Não registrada no histórico';

export interface HistoryRowOptions {
  selected: boolean;
  /** Action buttons appended at the end of the expanded details. */
  actions: HTMLElement;
  onSelectChange: (key: string, checked: boolean) => void;
}

export interface RenderedHistoryRow {
  summary: HTMLTableRowElement;
  details: HTMLTableRowElement;
  checkbox: HTMLInputElement;
}

/** Date and time of an analysis in pt-BR, or the raw text when it cannot be read. */
export function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function el(doc: RenderDocument, tagName: string, className?: string, text?: string): HTMLElement {
  const node = doc.createElement(tagName);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(doc: RenderDocument, text: string, className: string): HTMLElement {
  return el(doc, 'span', 'badge ' + className, text);
}

function riskClassFor(classification: string): string {
  return (ALLOWED_SECURITY_CLASSIFICATIONS as readonly string[]).includes(classification)
    ? 'badge--risk-' + classification
    : 'badge--risk-unknown';
}

function detailRow(doc: RenderDocument, label: string, value: string | Node, valueClass = ''): HTMLElement {
  const row = el(doc, 'div', 'detail__row');
  row.appendChild(el(doc, 'span', 'detail__label', label));
  const valueEl = el(doc, 'div', ('detail__value ' + valueClass).trim());
  if (typeof value === 'string') {
    valueEl.textContent = value;
  } else {
    valueEl.appendChild(value);
  }
  row.appendChild(valueEl);
  return row;
}

function appendOrgDetails(doc: RenderDocument, container: HTMLElement, entry: HistoryEntry): void {
  if (!entry.success) {
    container.appendChild(detailRow(doc, 'Erro', entry.error ?? 'Falha desconhecida', 'detail__value--error'));
    return;
  }

  const categories = el(doc, 'div', 'detail__categories');
  for (const category of entry.categories ?? []) {
    categories.appendChild(badge(doc, category, 'badge--category'));
  }

  container.appendChild(detailRow(doc, 'Assunto', entry.emailSubject || '(sem assunto)'));
  container.appendChild(detailRow(doc, 'Remetente', entry.emailFrom || '—'));
  container.appendChild(detailRow(doc, 'Modelo', entry.model));
  if (entry.summary) {
    container.appendChild(detailRow(doc, 'Resumo', entry.summary));
  }
  container.appendChild(detailRow(doc, 'Categorias', categories.childNodes.length > 0 ? categories : '—'));
  if (entry.priority) {
    container.appendChild(detailRow(doc, 'Prioridade', badge(doc, entry.priority, 'badge--priority-' + entry.priority)));
  }
  container.appendChild(detailRow(doc, 'Ação sugerida', entry.suggestedAction ?? '—'));
  container.appendChild(detailRow(doc, 'Risco', entry.risk ?? '—'));
}

function appendSecurityDetails(doc: RenderDocument, container: HTMLElement, entry: SecurityHistoryEntry): void {
  if (!entry.success) {
    container.appendChild(
      detailRow(doc, 'Erro (segurança)', entry.error ?? 'Falha desconhecida', 'detail__value--error')
    );
    return;
  }

  container.appendChild(
    detailRow(
      doc,
      'Classificação',
      entry.classification ? badge(doc, entry.classification, riskClassFor(entry.classification)) : '—'
    )
  );
  container.appendChild(detailRow(doc, 'Score de risco', (entry.riskScore ?? '—') + '/100'));
  container.appendChild(detailRow(doc, 'Confiança', entry.confidence ?? '—'));
  if (entry.summary) {
    container.appendChild(detailRow(doc, 'Resumo', entry.summary));
  }
  const reasons = entry.reasons ?? [];
  if (entry.explanationsVersion !== 2 && (entry.summary || reasons.length > 0)) {
    container.appendChild(detailRow(doc, 'Origem do texto', LEGACY_EXPLANATION_TEXT));
  }
  if (reasons.length > 0) {
    const list = el(doc, 'ul', 'detail__list');
    for (const reason of reasons) {
      list.appendChild(el(doc, 'li', undefined, reason));
    }
    container.appendChild(detailRow(doc, 'Motivos', list));
  }
  appendEvidenceDetails(doc, container, entry);
}

/**
 * Structured evidence, one row per kind. Every value comes from the stored
 * `coverage` and `analysisConfidence`; a missing or malformed value is shown as
 * "Não registrado no histórico". Signals are grouped by category from the stored
 * codes, categories and severities; entries saved before they were recorded show
 * the not-recorded text. Everything is set through `textContent`.
 */
function appendEvidenceDetails(doc: RenderDocument, container: HTMLElement, entry: SecurityHistoryEntry): void {
  const view = buildEvidenceView(entry);
  const signalView = buildSignalEvidenceView(entry);
  container.appendChild(el(doc, 'div', 'detail__block-label', 'Evidências de segurança'));
  container.appendChild(detailRow(doc, 'Autenticação', view.authentication));
  container.appendChild(detailRow(doc, 'Links', view.links));
  container.appendChild(detailRow(doc, 'Anexos', view.attachments));
  container.appendChild(detailRow(doc, 'Falha de autenticação', signalView.authenticationFailure));
  container.appendChild(detailRow(doc, 'Sinais detectados', signalGroupsValue(doc, signalView.signalGroups)));
  container.appendChild(detailRow(doc, 'Cobertura da análise', view.coverageLevel));
  container.appendChild(detailRow(doc, 'Confiança da análise', view.analysisConfidence));
}

function signalGroupsValue(
  doc: RenderDocument,
  groups: ReturnType<typeof buildSignalEvidenceView>['signalGroups']
): string | HTMLElement {
  if (!groups) return EVIDENCE_NOT_RECORDED_TEXT;
  if (groups.length === 0) return NO_SIGNALS_TEXT;
  const list = el(doc, 'ul', 'detail__list');
  for (const group of groups) {
    const codes = group.items.map((item) => item.code + ' (' + item.severity + ')').join(', ');
    list.appendChild(el(doc, 'li', undefined, group.label + ' (' + group.count + '): ' + codes));
  }
  return list;
}

function appendRunHistory(doc: RenderDocument, container: HTMLElement, group: HistoryTableGroup): void {
  const total = group.orgEntries.length + group.securityEntries.length;
  if (total <= 1) return;

  const runs = [
    ...group.orgEntries.map((e) => ({ timestamp: e.timestamp, label: 'Classificação', success: e.success })),
    ...group.securityEntries.map((e) => ({ timestamp: e.timestamp, label: 'Segurança', success: e.success })),
  ].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const block = el(doc, 'div');
  block.appendChild(el(doc, 'div', 'detail__block-label', 'Histórico de execuções'));
  const list = el(doc, 'ul', 'detail__list');
  for (const run of runs) {
    list.appendChild(
      el(doc, 'li', undefined, formatHistoryTime(run.timestamp) + ' — ' + run.label + ' ' + (run.success ? '✓' : '✗'))
    );
  }
  block.appendChild(list);
  container.appendChild(block);
}

/** Expanded details: the full sender, account, statuses and both analyses. */
export function renderHistoryDetails(
  doc: RenderDocument,
  group: HistoryTableGroup,
  record: HistoryRecord,
  actions: HTMLElement
): HTMLElement {
  const details = el(doc, 'div', 'history-table__details');

  details.appendChild(detailRow(doc, 'Remetente', record.sender || '(remetente desconhecido)'));
  details.appendChild(detailRow(doc, 'Conta', NOT_RECORDED_ACCOUNT_TEXT));
  details.appendChild(detailRow(doc, 'Status organizacional', organizationalStatusText(record)));
  details.appendChild(detailRow(doc, 'Status de segurança', securityStatusText(record) + scoreSuffix(record)));
  if (record.injectionState !== 'none') {
    const state = record.injectionState;
    const stateBox = el(doc, 'div');
    stateBox.appendChild(injectionBadge(doc, state));
    stateBox.appendChild(el(doc, 'div', 'detail__note', INJECTION_STATE_EXPLANATIONS[state]));
    details.appendChild(detailRow(doc, 'Prompt injection', stateBox));
  }

  const latestOrg = latestEntry(group.orgEntries);
  const latestSecurity = latestEntry(group.securityEntries);
  if (latestOrg) {
    details.appendChild(el(doc, 'div', 'detail__block-label', 'Classificação organizacional'));
    appendOrgDetails(doc, details, latestOrg);
  }
  if (latestSecurity) {
    details.appendChild(el(doc, 'div', 'detail__block-label', 'Análise de segurança'));
    appendSecurityDetails(doc, details, latestSecurity);
  }
  appendRunHistory(doc, details, group);
  details.appendChild(actions);
  return details;
}

function scoreSuffix(record: Pick<HistoryRecord, 'riskScore'>): string {
  return record.riskScore === null ? '' : ' · ' + record.riskScore;
}

function injectionBadge(doc: RenderDocument, state: 'caveat' | 'blocked'): HTMLElement {
  const node = badge(doc, INJECTION_STATE_LABELS[state], 'badge--injection-' + state);
  node.setAttribute('data-injection', state);
  return node;
}

function securityCell(doc: RenderDocument, record: HistoryRecord): HTMLTableCellElement {
  const text = securityStatusText(record) + scoreSuffix(record);
  const cell = el(doc, 'td', 'history-table__security') as HTMLTableCellElement;
  cell.title = text;
  const label =
    record.securityStatus === 'classified'
      ? badge(doc, text, riskClassFor(record.securityClassification))
      : el(doc, 'span', 'history-table__security-label', text);
  cell.appendChild(label);
  if (record.injectionState !== 'none') {
    cell.setAttribute('data-injection', record.injectionState);
    cell.title = text + ' — ' + INJECTION_STATE_LABELS[record.injectionState];
    cell.appendChild(injectionBadge(doc, record.injectionState));
  }
  if (record.addressTrustLabel) {
    cell.appendChild(badge(doc, record.addressTrustLabel, 'badge--address'));
  }
  return cell;
}

function textCell(doc: RenderDocument, text: string, className: string): HTMLTableCellElement {
  const cell = el(doc, 'td', className, text) as HTMLTableCellElement;
  cell.title = text;
  return cell;
}

/**
 * Renders one history row (summary plus hidden details). Columns: selection,
 * date, subject and security status are always shown. Sender, account and
 * organizational status are secondary: CSS hides them on narrow popups, and
 * the details row always shows them in full.
 */
export function renderHistoryRow(
  doc: RenderDocument,
  record: HistoryRecord,
  group: HistoryTableGroup,
  options: HistoryRowOptions
): RenderedHistoryRow {
  const summary = el(doc, 'tr', 'history-table__row') as HTMLTableRowElement;
  summary.tabIndex = 0;
  summary.setAttribute('data-key', record.key);
  summary.setAttribute('aria-expanded', 'false');
  if (record.injectionState !== 'none') {
    summary.setAttribute('data-injection', record.injectionState);
    summary.classList.toggle('history-table__row--injection-' + record.injectionState, true);
  }

  const checkbox = doc.createElement('input') as HTMLInputElement;
  checkbox.type = 'checkbox';
  checkbox.checked = options.selected;
  checkbox.setAttribute('aria-label', 'Selecionar esta análise');
  checkbox.addEventListener('click', (event) => event.stopPropagation());
  checkbox.addEventListener('change', () => options.onSelectChange(record.key, checkbox.checked));
  const selectCell = el(doc, 'td', 'history-table__select') as HTMLTableCellElement;
  selectCell.appendChild(checkbox);

  summary.appendChild(selectCell);
  summary.appendChild(
    textCell(doc, record.timestamp ? formatHistoryTime(record.timestamp) : '—', 'history-table__date')
  );
  summary.appendChild(textCell(doc, record.subject || '(sem assunto)', 'history-table__subject'));
  summary.appendChild(securityCell(doc, record));
  summary.appendChild(
    textCell(doc, record.sender || '(remetente desconhecido)', 'history-table__col--secondary history-table__sender')
  );
  summary.appendChild(
    textCell(doc, '—', 'history-table__col--secondary history-table__account')
  );
  summary.appendChild(
    textCell(doc, organizationalStatusText(record), 'history-table__col--secondary history-table__organizational')
  );

  const detailsCell = el(doc, 'td') as HTMLTableCellElement;
  detailsCell.colSpan = HISTORY_TABLE_COLUMN_COUNT;
  detailsCell.appendChild(renderHistoryDetails(doc, group, record, options.actions));
  const details = el(doc, 'tr', 'history-table__detail') as HTMLTableRowElement;
  details.hidden = true;
  details.appendChild(detailsCell);

  const toggle = (): void => {
    const expanded = summary.getAttribute('aria-expanded') !== 'true';
    summary.setAttribute('aria-expanded', String(expanded));
    summary.classList.toggle('history-table__row--open', expanded);
    details.hidden = !expanded;
  };
  summary.addEventListener('click', toggle);
  summary.addEventListener('keydown', (event) => {
    if (event.target !== summary) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle();
    }
  });

  return { summary, details, checkbox };
}

/** Number of columns in the history table, used by the details cell. */
export const HISTORY_TABLE_COLUMN_COUNT = 7;
