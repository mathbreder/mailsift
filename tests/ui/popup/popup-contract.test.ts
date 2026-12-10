import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { describe, expect, it } from 'vitest';
import { resolvePanelVisibility } from '../../../src/ui/popup/panel-state';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const POPUP_HTML = read('../../../src/ui/popup/popup.html');
const POPUP_TS = read('../../../src/ui/popup/popup.ts');
const POPUP_CSS = read('../../../src/ui/popup/popup.css');

function allElements(node: Node, out: Element[] = []): Element[] {
  if ('tagName' in node) out.push(node);
  if ('childNodes' in node) for (const child of node.childNodes as Node[]) allElements(child, out);
  return out;
}

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((a) => a.name === name)?.value;
}

const elements = allElements(parse(POPUP_HTML));
const tabs = elements.filter((el) => attr(el, 'role') === 'tab');
const panels = elements.filter((el) => attr(el, 'role') === 'tabpanel');

describe('popup tabs: isolation contract between popup.html and popup.ts', () => {
  it('pairs every tab with exactly one panel through aria-controls and aria-labelledby', () => {
    expect(tabs.length).toBe(4);
    expect(panels.length).toBe(tabs.length);
    for (const tab of tabs) {
      const panel = panels.filter((p) => attr(p, 'id') === attr(tab, 'aria-controls'));
      expect(panel).toHaveLength(1);
      expect(attr(panel[0], 'aria-labelledby')).toBe(attr(tab, 'id'));
    }
  });

  it('starts with only the history tab selected and every other panel hidden', () => {
    const selected = tabs.filter((tab) => attr(tab, 'aria-selected') === 'true');
    expect(selected.map((tab) => attr(tab, 'data-tab'))).toEqual(['history']);

    const visible = panels.filter((panel) => !panel.attrs.some((a) => a.name === 'hidden'));
    expect(visible.map((panel) => attr(panel, 'id'))).toEqual(['historySection']);
  });

  it('uses real buttons for tabs, so the keyboard reaches them', () => {
    expect(tabs.every((tab) => tab.tagName === 'button')).toBe(true);
    expect(tabs.some((tab) => attr(tab, 'tabindex') === '-1')).toBe(false);
  });

  it('registers the same four panels in popup.ts as the markup declares', () => {
    const fromScript = [...POPUP_TS.matchAll(/^\s+(history|queue|settings|logs): (\w+Section),$/gm)].map((m) => m[2]);
    const fromMarkup = panels.map((panel) => attr(panel, 'id'));

    expect(new Set(fromScript)).toEqual(new Set(fromMarkup));
    expect(fromScript).toHaveLength(4);
  });

  it('keeps one visible panel across any sequence of tab switches', () => {
    const ids = ['history', 'queue', 'settings', 'logs'] as const;
    const sequence = ['logs', 'settings', 'history', 'queue', 'queue', 'logs', 'unknown', 'settings'];
    for (const tab of sequence) {
      const visibility = resolvePanelVisibility(tab, ids);
      const visible = ids.filter((id) => visibility.get(id));
      expect(visible).toHaveLength(1);
      expect(visible[0]).toBe(ids.includes(tab as (typeof ids)[number]) ? tab : 'history');
    }
  });
});

describe('popup rollout failure contract', () => {
  it('keeps a failed rollback visible and separates retry from explicit restoration', () => {
    expect(POPUP_TS).toContain('rollbackPersistenceMessage(locale, persistence)');
    expect(POPUP_TS).toContain("type: action === 'restore' ? 'security-rollout:restore' : 'security-rollout:save'");
    expect(POPUP_TS).toContain("rollbackPersistence === 'persisted' || rollbackPersistence === 'restore-failed'");
    expect(POPUP_TS).toContain("rollbackPersistence = response && !response.ok ? response.rollbackPersistence ?? fallbackStatus : fallbackStatus");
    expect(POPUP_TS).toContain("rollbackPersistence = response.rollbackPersistence ?? (currentRollout.complementDisabled ? 'persisted' : 'inactive')");
  });
});

describe('popup.ts: safe rendering of untrusted text', () => {
  const sinks = [...POPUP_TS.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1].trim());

  it('only assigns innerHTML to clear a container or to escaped queue progress markup', () => {
    const allowed = sinks.filter((value) => value === "''" || value.startsWith('renderQueueProgress('));
    expect(sinks.length).toBeGreaterThan(0);
    expect(allowed).toEqual(sinks);
  });

  it('escapes every dynamic value interpolated into the queue progress markup', () => {
    const start = POPUP_TS.indexOf('function renderQueueProgress');
    const body = POPUP_TS.slice(start, POPUP_TS.indexOf('function renderQueueStatus'));
    const escaped = body.match(/escapeHtml\((?:[^()]|\([^()]*\))*\)/g) ?? [];
    const withoutEscaped = body.replace(/escapeHtml\((?:[^()]|\([^()]*\))*\)/g, "'E'");

    expect(escaped.length).toBeGreaterThanOrEqual(2);
    expect(withoutEscaped.replace(/\+\s*lastProcessedLine/g, '')).not.toMatch(/\+\s*[A-Za-z_]/);
  });

  it('never uses other markup or code sinks in any popup module', () => {
    const sources = [
      POPUP_TS,
      read('../../../src/ui/popup/history-table-render.ts'),
      read('../../../src/ui/popup/logs-render.ts'),
      read('../../../src/ui/popup/security-evidence-view.ts'),
    ].join('\n');

    expect(sources).not.toMatch(/insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function\(|dangerouslySetInnerHTML/);
  });

  it('keeps the history renderers free of innerHTML assignments', () => {
    expect(read('../../../src/ui/popup/history-table-render.ts')).not.toMatch(/\.innerHTML\s*=/);
    expect(read('../../../src/ui/popup/logs-render.ts')).not.toMatch(/\.innerHTML\s*=/);
  });
});

describe('popup.ts: policy changes use the background serialization boundary', () => {
  it('routes privacy and automatic-action writes through background messages', () => {
    expect(POPUP_TS).toContain("type: 'settings:save'");
    expect(POPUP_TS).toContain("type: 'automatic-actions:save'");
    expect(POPUP_TS).not.toMatch(/settingsRepo\.save|automaticActionsSettingsRepo\.save/);
  });

  it('exposes labeled rollout and rollback controls with an announced status region', () => {
    const rollout = elements.find((el) => attr(el, 'id') === 'securityRolloutMode');
    const rollback = elements.find((el) => attr(el, 'id') === 'securityRollbackBtn');
    const status = elements.find((el) => attr(el, 'id') === 'securityRolloutStatus');
    const modes = elements.filter((el) => el.tagName === 'option' && el.parentNode === rollout).map((el) => attr(el, 'value'));
    expect(rollout).toBeDefined();
    expect(attr(rollout!, 'aria-describedby')).toContain('securityRolloutStatus');
    expect(rollback?.tagName).toBe('button');
    expect(attr(status!, 'role')).toBe('status');
    expect(attr(status!, 'aria-live')).toBe('polite');
    expect(modes).toEqual(['shadow', 'comparison', 'advisory', 'production']);
  });

  it('prevents stale concurrent mode and rollback saves from the popup', () => {
    const start = POPUP_TS.indexOf('async function saveRollout');
    const end = POPUP_TS.indexOf("securityRolloutEl.addEventListener('change'", start);
    const save = POPUP_TS.slice(start, end);

    expect(save).toMatch(/if \(rolloutSaveInFlight\) return/);
    expect(save).toMatch(/securityRolloutEl\.disabled = true/);
    expect(save).toMatch(/securityRollbackBtn\.disabled = true/);
    expect(save).toMatch(/finally\s*\{[\s\S]*securityRolloutEl\.disabled = false[\s\S]*securityRollbackBtn\.disabled = false/);
  });
});

describe('narrow popup (480px or less): which history columns stay', () => {
  const narrow = POPUP_CSS.slice(POPUP_CSS.indexOf('@media (max-width: 480px)'));
  const narrowBlock = narrow.slice(0, narrow.indexOf('\n}\n'));

  it('hides only the secondary columns inside the narrow breakpoint', () => {
    expect(narrowBlock).toMatch(/\.history-table__col--secondary\s*\{\s*display:\s*none;/);
    expect(POPUP_CSS.replace(narrowBlock, '')).not.toMatch(/\.history-table__col--secondary\s*\{[^}]*display:\s*none/);
  });

  it('does not hide the date, subject, security or selection columns at any width', () => {
    for (const column of ['select', 'date', 'subject', 'security']) {
      const rule = new RegExp(`\\.history-table__${column}\\s*\\{[^}]*display:\\s*none`);
      expect(POPUP_CSS).not.toMatch(rule);
    }
  });

  it('lets the tab bar scroll sideways instead of clipping tabs', () => {
    expect(narrowBlock).toMatch(/\.tab-nav\s*\{\s*overflow-x:\s*auto;/);
  });
});
