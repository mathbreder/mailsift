/**
 * Popup logic for the classification history viewer.
 *
 * Communicates with the background script via runtime messages,
 * because popup pages in Thunderbird cannot access storage.local
 * directly.
 */

import type { HistoryEntry } from '../../infrastructure/ollama/ollama-history.js';

// ── DOM refs ────────────────────────────────────────────────

const $ = (id: string): HTMLElement =>
  document.getElementById(id) ?? document.body;

const loadingState = $('loadingState');
const emptyState = $('emptyState');
const errorState = $('errorState');
const errorMessage = $('errorMessage');
const historyList = $('historyList') as HTMLDivElement;
const entryCount = $('entryCount');
const clearBtn = $('clearBtn') as HTMLButtonElement;
const refreshBtn = $('refreshBtn') as HTMLButtonElement;
const retryBtn = $('retryBtn') as HTMLButtonElement;

// ── Background communication ────────────────────────────────

type HistoryResponse =
  | { ok: true; entries?: HistoryEntry[] }
  | { ok: false; error: string };

/**
 * Sends a message to the background script and waits for a response.
 */
async function sendToBackground(msg: {
  type: string;
  id?: string;
}): Promise<HistoryResponse> {
  const response = await browser.runtime.sendMessage(msg);
  return response as HistoryResponse;
}

async function readEntries(): Promise<HistoryEntry[]> {
  const response = await sendToBackground({ type: 'history:getAll' });
  if (!response.ok) throw new Error(response.error);
  return response.entries ?? [];
}

async function deleteEntry(id: string): Promise<void> {
  const response = await sendToBackground({ type: 'history:delete', id });
  if (!response.ok) throw new Error(response.error);
}

async function clearAll(): Promise<void> {
  const response = await sendToBackground({ type: 'history:clear' });
  if (!response.ok) throw new Error(response.error);
}

// ── Formatting helpers ──────────────────────────────────────

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1) + '…';
}

function priorityBadge(p: string): string {
  return '<span class="badge badge--priority-' + p + '">' + p + '</span>';
}

function successBadge(ok: boolean): string {
  return ok
    ? '<span class="badge badge--success">✓</span>'
    : '<span class="badge badge--fail">✗</span>';
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ── Render ──────────────────────────────────────────────────

function renderEntry(entry: HistoryEntry): HTMLElement {
  const div = document.createElement('div');
  div.className = 'entry';
  div.dataset.id = entry.id;

  const time = formatTime(entry.timestamp);
  const subject = entry.emailSubject || '(sem assunto)';
  const sender = truncate(entry.emailFrom || '(remetente desconhecido)', 40);

  div.innerHTML =
    '<div class="entry__summary">' +
    '  <div class="entry__subject">' + escapeHtml(subject) + '</div>' +
    '  <div class="entry__meta">' +
    '    <span>' + time + '</span>' +
    '    <span>' + escapeHtml(sender) + '</span>' +
    '  </div>' +
    '  <div class="entry__badge">' +
    '    ' + successBadge(entry.success) +
    (entry.success && entry.priority ? priorityBadge(entry.priority) : '') +
    '  </div>' +
    '</div>' +
    '<div class="entry__details">' +
    renderDetails(entry) +
    '  <div style="display:flex;gap:6px;margin-top:4px">' +
    '    <button class="btn btn--small btn--danger entry__delete">Remover</button>' +
    '  </div>' +
    '</div>';

  // Toggle expand on summary click
  const summary = div.querySelector('.entry__summary') as HTMLElement;
  summary.addEventListener('click', function () {
    div.classList.toggle('entry--open');
  });

  // Delete button
  const delBtn = div.querySelector('.entry__delete') as HTMLButtonElement;
  delBtn.addEventListener('click', async function (e: Event) {
    e.stopPropagation();
    await deleteEntry(entry.id);
    div.remove();
    updateCount();
    checkEmpty();
  });

  return div;
}

function renderDetails(entry: HistoryEntry): string {
  if (!entry.success) {
    return (
      '<div class="detail__row">' +
      '  <span class="detail__label">Erro</span>' +
      '  <span class="detail__value" style="color:var(--danger)">' + escapeHtml(entry.error ?? 'Falha desconhecida') + '</span>' +
      '</div>'
    );
  }

  const cats = (entry.categories ?? [])
    .map(function (c: string) { return '<span class="badge badge--category">' + escapeHtml(c) + '</span>'; })
    .join('');

  const action = entry.suggestedAction ?? '—';
  const risk = entry.risk ?? '—';
  const summary = entry.summary ?? '';

  let rawHtml = '';
  if (entry.raw) {
    rawHtml =
      '<div>' +
      '  <div class="detail__block-label">Prompt enviado ao Ollama</div>' +
      '  <div class="detail__block">' + escapeHtml(entry.raw.prompt) + '</div>' +
      '</div>' +
      '<div>' +
      '  <div class="detail__block-label">Resposta do Ollama</div>' +
      '  <div class="detail__block">' + escapeHtml(entry.raw.response) + '</div>' +
      '</div>';
  }

  var ret = '';
  ret += '<div class="detail__row"><span class="detail__label">Assunto</span><span class="detail__value">' + escapeHtml(entry.emailSubject || '(sem assunto)') + '</span></div>';
  ret += '<div class="detail__row"><span class="detail__label">Remetente</span><span class="detail__value">' + escapeHtml(entry.emailFrom || '—') + '</span></div>';
  ret += '<div class="detail__row"><span class="detail__label">Modelo</span><span class="detail__value">' + escapeHtml(entry.model) + '</span></div>';
  if (summary) {
    ret += '<div class="detail__row"><span class="detail__label">Resumo</span><span class="detail__value">' + escapeHtml(summary) + '</span></div>';
  }
  ret += '<div class="detail__row"><span class="detail__label">Categorias</span><div class="detail__categories">' + (cats || '<span style="color:var(--text-muted)">—</span>') + '</div></div>';
  if (entry.priority) {
    ret += '<div class="detail__row"><span class="detail__label">Prioridade</span><span class="detail__value">' + priorityBadge(entry.priority) + '</span></div>';
  }
  ret += '<div class="detail__row"><span class="detail__label">Ação sugerida</span><span class="detail__value">' + escapeHtml(action) + '</span></div>';
  ret += '<div class="detail__row"><span class="detail__label">Risco</span><span class="detail__value">' + escapeHtml(risk) + '</span></div>';
  ret += rawHtml;
  return ret;
}

function updateCount(): void {
  const items = historyList.querySelectorAll('.entry').length;
  entryCount.textContent = items > 0 ? items + ' registro(s)' : '';
}

function checkEmpty(): void {
  const items = historyList.querySelectorAll('.entry').length;
  emptyState.hidden = items > 0;
  historyList.hidden = items === 0;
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
    const entries = await readEntries();

    // Clear rendered entries
    historyList.innerHTML = '';

    if (entries.length === 0) {
      loadingState.hidden = true;
      emptyState.hidden = false;
      errorState.hidden = true;
      historyList.hidden = true;
      entryCount.textContent = '';
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const entry of entries) {
      fragment.appendChild(renderEntry(entry));
    }
    historyList.appendChild(fragment);

    loadingState.hidden = true;
    emptyState.hidden = true;
    errorState.hidden = true;
    historyList.hidden = false;
    updateCount();
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Erro desconhecido';
    showError(msg);
  }
}

// ── Event handlers ──────────────────────────────────────────

clearBtn.addEventListener('click', async function () {
  historyList.innerHTML = '';
  showLoading();
  await clearAll();
  await loadHistory();
});

refreshBtn.addEventListener('click', loadHistory);
retryBtn.addEventListener('click', loadHistory);

// ── Init ────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', loadHistory);
