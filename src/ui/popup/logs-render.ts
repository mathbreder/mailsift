/**
 * DOM rendering for the Logs tab: the log table and the diagnostic summary.
 *
 * Log text is untrusted (it can contain echoed server bodies or markup from
 * an error). Every value is written with `textContent` through
 * `createElement`, never `innerHTML`, so `<script>` or `<img onerror>` shows
 * up as plain text. The document is injected so the tests can check this with
 * a recording stand-in, because the Node test environment has no DOM.
 */

import type { DiagnosticSummary, LogGroup } from '../../shared/log-diagnostics.js';

/** The part of `Document` the renderer needs. */
export interface RenderDocument {
  createElement(tagName: string): HTMLElement;
}

export const RESOLVE_LABEL = 'Marcar como resolvido';

const EMPTY_TABLE_TEXT = 'Nenhuma linha para os filtros atuais.';

function el(doc: RenderDocument, tagName: string, className?: string, text?: string): HTMLElement {
  const node = doc.createElement(tagName);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Local date and time of an entry, or a dash when its timestamp is unreadable. */
export function formatLogTime(ms: number | null): string {
  if (ms === null) return '—';
  return new Date(ms).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/** Renders one line per group: time, severity, component and message, plus the repeat count. */
export function renderLogGroups(
  container: HTMLElement,
  groups: readonly LogGroup[],
  doc: RenderDocument
): void {
  container.textContent = '';
  if (groups.length === 0) {
    container.appendChild(el(doc, 'div', 'logs__empty', EMPTY_TABLE_TEXT));
    return;
  }
  for (const group of groups) {
    const row = el(doc, 'div', `logs__row logs__row--${group.severity.toLowerCase()}`);
    row.appendChild(el(doc, 'span', 'logs__time', formatLogTime(group.lastSeen)));
    row.appendChild(el(doc, 'span', 'logs__severity', group.severity));
    row.appendChild(el(doc, 'span', 'logs__component', group.component));
    row.appendChild(el(doc, 'span', 'logs__message', group.message));
    if (group.count > 1) {
      row.appendChild(
        el(doc, 'span', 'logs__repeat', `×${group.count} · desde ${formatLogTime(group.firstSeen)}`)
      );
    }
    container.appendChild(row);
  }
}

function renderErrorItem(
  doc: RenderDocument,
  group: LogGroup,
  onResolve: ((keys: string[]) => void) | null
): HTMLElement {
  const item = el(doc, 'div', 'logs__error-item');
  item.appendChild(el(doc, 'span', 'logs__component', group.component));
  item.appendChild(el(doc, 'span', 'logs__message', group.message));
  item.appendChild(
    el(doc, 'span', 'logs__repeat', `×${group.count} · última ${formatLogTime(group.lastSeen)}`)
  );
  if (onResolve !== null) {
    const button = el(doc, 'button', 'btn btn--small', RESOLVE_LABEL);
    button.setAttribute('type', 'button');
    button.addEventListener('click', () => onResolve([group.key]));
    item.appendChild(button);
  }
  return item;
}

/**
 * Renders the diagnostic summary: counts by severity and component, the
 * active errors (with a resolve action) and the historical errors (collapsed).
 */
export function renderDiagnosticSummary(
  container: HTMLElement,
  summary: DiagnosticSummary,
  doc: RenderDocument,
  onResolve: (keys: string[]) => void
): void {
  container.textContent = '';

  const { bySeverity } = summary;
  const counts = `${summary.total} linha(s) · INFO ${bySeverity.INFO} · WARN ${bySeverity.WARN} · ERROR ${bySeverity.ERROR}`;
  const unknown = bySeverity.UNKNOWN > 0 ? ` · sem formato ${bySeverity.UNKNOWN}` : '';
  container.appendChild(el(doc, 'div', 'logs__summary-counts', counts + unknown));

  const components = summary.byComponent.map((entry) => `${entry.component}: ${entry.count}`).join(' · ');
  container.appendChild(
    el(doc, 'div', 'logs__summary-components', components || 'Nenhum componente registrado.')
  );

  container.appendChild(
    el(doc, 'div', 'logs__summary-title', `Erros ativos (${summary.activeErrors.length})`)
  );
  if (summary.activeErrors.length === 0) {
    container.appendChild(el(doc, 'div', 'logs__summary-empty', 'Nenhum erro ativo.'));
  } else {
    for (const group of summary.activeErrors) {
      container.appendChild(renderErrorItem(doc, group, onResolve));
    }
  }

  const history = el(doc, 'details', 'logs__history');
  history.appendChild(
    el(doc, 'summary', undefined, `Histórico de erros (${summary.historicalErrors.length})`)
  );
  for (const group of summary.historicalErrors) {
    history.appendChild(renderErrorItem(doc, group, null));
  }
  container.appendChild(history);
}
