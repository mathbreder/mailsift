/**
 * DOM wiring of the "Qual modelo usar?" comparison (#88). The rules and the texts
 * live in model-comparison-view.ts. This module reads the controls, shows input
 * errors and writes the table with textContent only, so catalog text never
 * becomes markup.
 */

import type { DisplayLocale } from '../../domain/security-display-text.js';
import {
  buildComparisonRows,
  comparisonTexts,
  STATIC_TEXTS,
  parseLocalModelCatalog,
  parseMiBInput,
  summarizeRows,
  type ComparisonFilters,
  type ComparisonRow,
  type ComparisonTexts,
  type HardwareProfile,
  type LocalModelCatalog,
} from './model-comparison-view.js';

function applyStaticTexts(locale: DisplayLocale): void {
  const root = document.getElementById('modelCompare');
  if (!root) return;
  const table = STATIC_TEXTS[locale];
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = el.dataset.i18n ?? '';
    if (key in table) el.textContent = table[key] ?? '';
  }
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-placeholder]')) {
    const key = el.dataset.i18nPlaceholder ?? '';
    if (key in table && el instanceof HTMLInputElement) el.placeholder = table[key] ?? '';
  }
}

function inputEl(id: string): HTMLInputElement | null {
  const el = document.getElementById(id);
  return el instanceof HTMLInputElement ? el : null;
}

function selectEl(id: string): HTMLSelectElement | null {
  const el = document.getElementById(id);
  return el instanceof HTMLSelectElement ? el : null;
}

function formatPercent(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function formatSeconds(ms: number | null): string {
  return ms === null ? '—' : `${(ms / 1000).toFixed(1)} s`;
}

function formatMiB(mib: number | null): string {
  return mib === null ? '—' : `${mib} MiB`;
}

function buildRow(row: ComparisonRow, texts: ComparisonTexts): HTMLTableRowElement {
  const tr = document.createElement('tr');
  tr.dataset.compareKey = row.key;

  const name = document.createElement('td');
  name.textContent = row.displayName;
  if (row.originalFileName !== null) {
    const original = document.createElement('div');
    original.className = 'compare-table__note';
    original.textContent = `${texts.originalFileName}: ${row.originalFileName}`;
    name.appendChild(original);
  }
  if (row.quantization !== null) {
    const quant = document.createElement('span');
    quant.className = 'compare-table__quant';
    quant.textContent = row.quantization;
    name.appendChild(document.createElement('br'));
    name.appendChild(quant);
  }

  const runtime = document.createElement('td');
  runtime.textContent = row.runtime === 'ollama' ? 'Ollama' : 'llama.cpp';

  const data = document.createElement('td');
  const badge = document.createElement('span');
  badge.className = `compare-table__badge compare-table__badge--${row.dataStatus}`;
  badge.textContent = texts.dataStatus[row.dataStatus];
  data.appendChild(badge);
  if (row.dataNote !== '') {
    const note = document.createElement('div');
    note.className = 'compare-table__note';
    note.textContent = row.dataNote;
    data.appendChild(note);
  }

  const weights = document.createElement('td');
  weights.textContent = formatMiB(row.weightsMiB);

  const schema = document.createElement('td');
  schema.textContent = formatPercent(row.schemaValidRate);

  const accuracy = document.createElement('td');
  accuracy.textContent = formatPercent(row.accuracy);

  const accuracyAllRequests = document.createElement('td');
  accuracyAllRequests.textContent = formatPercent(row.accuracyAllRequests);

  const latency = document.createElement('td');
  latency.textContent = formatSeconds(row.warmP50Ms);

  const reading = document.createElement('td');
  if (row.tierLabel !== null) {
    const tier = document.createElement('div');
    tier.className = 'compare-table__tier';
    tier.textContent = row.tierLabel;
    reading.appendChild(tier);
  }
  const list = document.createElement('ul');
  list.className = 'compare-table__notes';
  for (const text of [...row.hardwareNotes, ...row.caveats]) {
    const li = document.createElement('li');
    li.textContent = text;
    list.appendChild(li);
  }
  reading.appendChild(list);
  const tierNote = document.createElement('div');
  tierNote.className = 'compare-table__note';
  tierNote.textContent = texts.tierNote;
  reading.appendChild(tierNote);

  tr.append(name, runtime, data, weights, schema, accuracy, accuracyAllRequests, latency, reading);
  return tr;
}

function readHardware(
  ramInput: HTMLInputElement | null,
  vramInput: HTMLInputElement | null,
  sharedInput: HTMLInputElement | null
): { hardware: HardwareProfile; error: string } {
  const ramText = ramInput?.value ?? '';
  const vramText = vramInput?.value ?? '';
  const ram = parseMiBInput(ramText);
  const vram = parseMiBInput(vramText);
  const problems: string[] = [];
  if (ramText.trim() !== '' && ram === null) problems.push('RAM disponível: use um número inteiro de MiB.');
  if (vramText.trim() !== '' && vram === null) problems.push('VRAM dedicada: use um número inteiro de MiB, ou deixe vazio.');
  return {
    hardware: { ramMiB: ram, vramMiB: vram, sharedMemory: sharedInput?.checked ?? false },
    error: problems.join(' '),
  };
}

export function initModelComparison(rawCatalog: unknown, locale: DisplayLocale): void {
  const body = document.getElementById('compareTableBody');
  const summary = document.getElementById('compareSummary');
  const errorEl = document.getElementById('compareHardwareError');
  if (!body || !summary || !errorEl) return;

  applyStaticTexts(locale);
  const texts = comparisonTexts(locale);
  const catalog: LocalModelCatalog | null = parseLocalModelCatalog(rawCatalog);
  if (catalog === null) {
    summary.textContent = texts.unavailable;
    return;
  }

  const ramInput = inputEl('compareRamInput');
  const vramInput = inputEl('compareVramInput');
  const sharedInput = inputEl('compareSharedInput');
  const runtimeFilter = selectEl('compareRuntimeFilter');
  const measuredOnly = inputEl('compareMeasuredOnly');
  const fitsVramOnly = inputEl('compareFitsVramOnly');

  const render = (): void => {
    const { hardware, error } = readHardware(ramInput, vramInput, sharedInput);
    errorEl.textContent = error;
    const filters: ComparisonFilters = {
      runtime: (runtimeFilter?.value as ComparisonFilters['runtime']) ?? 'all',
      measuredOnly: measuredOnly?.checked ?? false,
      fitsVramOnly: fitsVramOnly?.checked ?? false,
    };
    const rows = buildComparisonRows(catalog, hardware, filters, texts);
    body.replaceChildren(...rows.map((row) => buildRow(row, texts)));
    summary.textContent = rows.length === 0 ? texts.noMatch : summarizeRows(rows, texts);
  };

  for (const control of [ramInput, vramInput, sharedInput, runtimeFilter, measuredOnly, fitsVramOnly]) {
    control?.addEventListener('input', render);
    control?.addEventListener('change', render);
  }
  render();
}
