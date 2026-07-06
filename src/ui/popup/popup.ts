/**
 * Popup logic for the classification history viewer.
 *
 * Communicates with the background script via runtime messages,
 * because popup pages in Thunderbird cannot access storage.local
 * directly.
 */

import type { HistoryEntry } from '../../infrastructure/ollama/ollama-history.js';
import type { SecurityHistoryEntry } from '../../infrastructure/ollama/security-verdict-history.js';
import { settingsRepo, getProviderDefaults, type AiSettings, type AiProvider } from '../../infrastructure/settings/settings.js';
import {
  autoAnalysisSettingsRepo,
  type AutoAnalysisSettings,
  type MonitoredFolder,
} from '../../infrastructure/settings/auto-analysis-settings.js';
import {
  listAccountsWithFolders,
  getInboxFolders,
  flattenFolders,
} from '../../infrastructure/scheduling/mail-folder-discovery.js';
import { automaticActionsSettingsRepo } from '../../infrastructure/settings/automatic-actions-settings.js';
import type { AutomaticActionsSettings } from '../../domain/automatic-actions.js';
import {
  threatIntelSettingsRepo,
  type ThreatIntelSettings,
} from '../../infrastructure/settings/threat-intel-settings.js';
import type { SecurityClassification } from '../../domain/security-verdict.js';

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
  | { ok: true; entries?: HistoryEntry[]; securityEntries?: SecurityHistoryEntry[] }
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
  | { type: 'security:reanalyze'; messageId: number };

/**
 * Sends a message to the background script and waits for a response.
 */
async function sendToBackground(msg: BackgroundMessage): Promise<HistoryResponse> {
  const response = await browser.runtime.sendMessage(msg);
  return response as HistoryResponse;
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

// ── Grouping ────────────────────────────────────────────────

/** A shared shape both history entry types have, used for header display. */
interface EntryHeader {
  timestamp: string;
  emailSubject: string;
  emailFrom: string;
}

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

/**
 * Picks the most recent entry across both types for header display
 * (subject/sender/time), since either type may have run more recently.
 */
function pickHeadEntry(group: HistoryGroup): EntryHeader {
  const candidates: EntryHeader[] = [...group.orgEntries, ...group.securityEntries];
  return candidates.reduce((latest, e) => (e.timestamp > latest.timestamp ? e : latest));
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

function riskBadge(classification: string): string {
  return '<span class="badge badge--risk-' + classification + '">' + classification + '</span>';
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

function renderGroup(group: HistoryGroup): HTMLElement {
  const div = document.createElement('div');
  div.className = 'entry';
  div.dataset.key = group.key;

  const latestOrg = group.orgEntries[group.orgEntries.length - 1] as HistoryEntry | undefined;
  const latestSecurity = group.securityEntries[group.securityEntries.length - 1] as
    | SecurityHistoryEntry
    | undefined;
  const headEntry = pickHeadEntry(group);

  const time = formatTime(headEntry.timestamp);
  const subject = headEntry.emailSubject || '(sem assunto)';
  const sender = truncate(headEntry.emailFrom || '(remetente desconhecido)', 40);

  const badges: string[] = [];
  if (latestOrg) {
    badges.push(successBadge(latestOrg.success));
    if (latestOrg.success && latestOrg.priority) badges.push(priorityBadge(latestOrg.priority));
  }
  if (latestSecurity) {
    badges.push(successBadge(latestSecurity.success));
    if (latestSecurity.success && latestSecurity.classification) {
      badges.push(riskBadge(latestSecurity.classification));
    }
  }

  div.innerHTML =
    '<div class="entry__summary">' +
    '  <div class="entry__subject">' + escapeHtml(subject) + '</div>' +
    '  <div class="entry__meta">' +
    '    <span>' + time + '</span>' +
    '    <span>' + escapeHtml(sender) + '</span>' +
    '  </div>' +
    '  <div class="entry__badge">' + badges.join('') + '</div>' +
    '</div>' +
    '<div class="entry__details">' +
    (latestOrg
      ? '<div class="detail__block-label">Classificação organizacional</div>' + renderDetails(latestOrg)
      : '') +
    (latestSecurity
      ? '<div class="detail__block-label">Análise de segurança</div>' + renderSecurityDetails(latestSecurity)
      : '') +
    renderRunHistory(group) +
    '</div>';

  const summary = div.querySelector('.entry__summary') as HTMLElement;
  summary.addEventListener('click', function () {
    div.classList.toggle('entry--open');
  });

  (div.querySelector('.entry__details') as HTMLElement).appendChild(
    renderGroupActions(group, headEntry)
  );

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

function renderSecurityDetails(entry: SecurityHistoryEntry): string {
  if (!entry.success) {
    return (
      '<div class="detail__row">' +
      '  <span class="detail__label">Erro (segurança)</span>' +
      '  <span class="detail__value" style="color:var(--danger)">' + escapeHtml(entry.error ?? 'Falha desconhecida') + '</span>' +
      '</div>'
    );
  }

  const reasons = (entry.reasons ?? [])
    .map(function (r: string) { return '<li>' + escapeHtml(r) + '</li>'; })
    .join('');

  var ret = '';
  ret += '<div class="detail__row"><span class="detail__label">Classificação</span><span class="detail__value">' + (entry.classification ? riskBadge(entry.classification) : '—') + '</span></div>';
  ret += '<div class="detail__row"><span class="detail__label">Score de risco</span><span class="detail__value">' + (entry.riskScore ?? '—') + '/100</span></div>';
  ret += '<div class="detail__row"><span class="detail__label">Confiança</span><span class="detail__value">' + escapeHtml(entry.confidence ?? '—') + '</span></div>';
  if (entry.summary) {
    ret += '<div class="detail__row"><span class="detail__label">Resumo</span><span class="detail__value">' + escapeHtml(entry.summary) + '</span></div>';
  }
  if (reasons) {
    ret += '<div class="detail__row"><span class="detail__label">Motivos</span><ul class="detail__value">' + reasons + '</ul></div>';
  }
  return ret;
}

function renderRunHistory(group: HistoryGroup): string {
  const total = group.orgEntries.length + group.securityEntries.length;
  if (total <= 1) return '';

  const runs = [
    ...group.orgEntries.map((e) => ({ timestamp: e.timestamp, label: 'Classificação', success: e.success })),
    ...group.securityEntries.map((e) => ({ timestamp: e.timestamp, label: 'Segurança', success: e.success })),
  ].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const rows = runs
    .map((r) => '<li>' + formatTime(r.timestamp) + ' — ' + r.label + ' ' + (r.success ? '✓' : '✗') + '</li>')
    .join('');

  return (
    '<div>' +
    '  <div class="detail__block-label">Histórico de execuções</div>' +
    '  <ul class="detail__value">' + rows + '</ul>' +
    '</div>'
  );
}

function renderGroupActions(group: HistoryGroup, headEntry: EntryHeader): HTMLElement {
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
    await deleteGroupEntries(
      group.orgEntries.map((entry) => entry.id),
      group.securityEntries.map((entry) => entry.id)
    );
    await loadHistory();
  });
  wrap.appendChild(removeBtn);

  return wrap;
}

function updateCount(): void {
  const items = historyList.querySelectorAll('.entry').length;
  entryCount.textContent = items > 0 ? items + ' e-mail(s)' : '';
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
    const [entries, securityEntries] = await Promise.all([readEntries(), readSecurityEntries()]);
    const groups = groupHistoryEntries(entries, securityEntries);

    // Clear rendered entries
    historyList.innerHTML = '';

    if (groups.length === 0) {
      loadingState.hidden = true;
      emptyState.hidden = false;
      errorState.hidden = true;
      historyList.hidden = true;
      entryCount.textContent = '';
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const group of groups) {
      fragment.appendChild(renderGroup(group));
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
  await clearAllSecurity();
  await loadHistory();
});

refreshBtn.addEventListener('click', loadHistory);
retryBtn.addEventListener('click', loadHistory);

// ── Tab system ──────────────────────────────────────────────

const tabHistory = $('tabHistory');
const tabSettings = $('tabSettings');
const historySection = $('historySection');
const settingsSection = $('settingsSection');

function switchTab(tab: 'history' | 'settings'): void {
  tabHistory.classList.toggle('tab-btn--active', tab === 'history');
  tabSettings.classList.toggle('tab-btn--active', tab === 'settings');
  historySection.classList.toggle('tab-content--active', tab === 'history');
  settingsSection.classList.toggle('tab-content--active', tab === 'settings');
}

tabHistory.addEventListener('click', () => switchTab('history'));
tabSettings.addEventListener('click', () => switchTab('settings'));

// ── Settings ────────────────────────────────────────────────

const providerEl = $('settingsProvider') as HTMLSelectElement;
const baseUrlEl = $('settingsBaseUrl') as HTMLInputElement;
const modelEl = $('settingsModel') as HTMLInputElement;
const modelListEl = $('modelList') as HTMLDataListElement;
const modelStatusEl = $('modelStatus');
const apiKeyField = $('apiKeyField');
const apiKeyEl = $('settingsApiKey') as HTMLInputElement;
const toggleApiKeyBtn = $('toggleApiKey') as HTMLButtonElement;
const timeoutEl = $('settingsTimeout') as HTMLInputElement;
const transportField = $('transportField');
const transportEl = $('settingsTransport') as HTMLSelectElement;
const saveStatusEl = $('saveStatus');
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
let threatIntelSaveTimeoutId: ReturnType<typeof setTimeout> | null = null;

/** Must match `optional_permissions` in both manifest files. */
const THREAT_INTEL_ORIGINS = ['https://www.virustotal.com/*', 'https://urlscan.io/*'];

const myEmailInputEl = $('settingsMyEmailInput') as HTMLInputElement;
const addMyEmailBtn = $('addMyEmailBtn') as HTMLButtonElement;
const myEmailsListEl = $('myEmailsList') as HTMLDivElement;

let currentSettings: AiSettings | null = null;
let saveTimeoutId: ReturnType<typeof setTimeout> | null = null;
let myEmails: string[] = [];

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
  transportField.hidden = provider !== 'ollama';
}

/**
 * Checks whether the ollamaBridge Experiment API is available.
 * When true, API calls go through the privileged parent process
 * (no CORS). When false, direct fetch is used (Standard mode,
 * requires OLLAMA_ORIGINS).
 */
function hasBridge(): boolean {
  return typeof (browser as unknown as { ollamaBridge?: unknown }).ollamaBridge !== 'undefined';
}

async function fetchOllamaModels(baseUrl: string): Promise<void> {
  modelStatusEl.textContent = 'Buscando modelos…';
  modelListEl.innerHTML = '';
  try {
    let models: Array<{ name: string; size?: number }> = [];

    if (hasBridge()) {
      const result = await (browser as any).ollamaBridge.listModels();
      if (!result.ok) {
        modelStatusEl.textContent = `Erro: ${result.error}`;
        return;
      }
      models = result.models ?? [];
    } else {
      const normalizedUrl = baseUrl.replace(/\/+$/, '');
      const url = `${normalizedUrl}/api/tags`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!response.ok) {
        modelStatusEl.textContent = 'Erro ao conectar ao Ollama';
        return;
      }
      const data = await response.json() as { models?: Array<{ name: string; size?: number }> };
      models = data.models ?? [];
    }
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
    transportMode: transportEl.value as 'standard' | 'integrated',
    myEmails: [...myEmails],
  };
}

function applySettings(settings: AiSettings): void {
  providerEl.value = settings.provider;
  baseUrlEl.value = settings.baseUrl;
  modelEl.value = settings.model;
  apiKeyEl.value = settings.apiKey ?? '';
  timeoutEl.value = String(settings.timeout);
  transportEl.value = settings.transportMode;
  myEmails = [...(settings.myEmails ?? [])];
  renderMyEmails();
  updateFieldVisibility(settings.provider);
  currentSettings = settings;
  if (settings.provider === 'ollama') {
    fetchOllamaModels(settings.baseUrl);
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
  triggerAutoSave();
  if (provider === 'ollama') {
    fetchOllamaModels(baseUrlEl.value);
  }
});

baseUrlEl.addEventListener('input', () => {
  triggerAutoSave();
});

modelEl.addEventListener('input', triggerAutoSave);
apiKeyEl.addEventListener('input', triggerAutoSave);
timeoutEl.addEventListener('input', triggerAutoSave);
transportEl.addEventListener('change', triggerAutoSave);

toggleApiKeyBtn.addEventListener('click', () => {
  if (apiKeyEl.type === 'password') {
    apiKeyEl.type = 'text';
    toggleApiKeyBtn.textContent = '🙈';
  } else {
    apiKeyEl.type = 'password';
    toggleApiKeyBtn.textContent = '👁️';
  }
});

testBtn.addEventListener('click', async () => {
  const settings = getFormValues();
  testBtn.disabled = true;
  testBtn.textContent = 'Testando…';
  testResultEl.textContent = '';
  testResultEl.className = 'settings__test-result';
  try {
    let reachable = false;
    let detail = '';
    if (settings.provider === 'ollama' && hasBridge()) {
      const result = await (browser as any).ollamaBridge.healthCheck();
      reachable = result.reachable;
      detail = reachable ? 'conectado' : 'sem resposta';
    } else if (settings.provider === 'ollama') {
      const url = `${settings.baseUrl.replace(/\/+$/, '')}/api/tags`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), (settings.timeout || 300) * 1000);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      reachable = response.ok;
      if (response.ok) {
        const data = await response.json() as { models?: unknown[] };
        detail = `modelos: ${(data.models ?? []).length}`;
      } else {
        detail = `HTTP ${response.status}`;
      }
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

    for (const folder of flattenFolders(account.folders)) {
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
});
