/**
 * Popup logic for the classification history viewer.
 *
 * Communicates with the background script via runtime messages,
 * because popup pages in Thunderbird cannot access storage.local
 * directly.
 */

import type { HistoryEntry } from '../../infrastructure/ollama/ollama-history.js';
import { settingsRepo, getProviderDefaults, type AiSettings, type AiProvider } from '../../infrastructure/settings/settings.js';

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

// ── Init ────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  loadHistory();
  loadSettings();
});
