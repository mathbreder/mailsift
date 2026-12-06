import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { describe, expect, it } from 'vitest';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

const POPUP_HTML = readFileSync(
  fileURLToPath(new URL('../../../src/ui/popup/popup.html', import.meta.url)),
  'utf8'
);
const document = parse(POPUP_HTML);

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function childrenOf(node: Node): Node[] {
  return 'childNodes' in node ? (node.childNodes as Node[]) : [];
}

function allElements(node: Node, out: Element[] = []): Element[] {
  if (isElement(node)) out.push(node);
  for (const child of childrenOf(node)) allElements(child, out);
  return out;
}

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((a) => a.name === name)?.value;
}

function visibleText(node: Node): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterTypes.TextNode).value;
  if (isElement(node) && attr(node, 'aria-hidden') === 'true') return '';
  return childrenOf(node).map(visibleText).join('');
}

function hasAccessibleName(element: Element): boolean {
  const ariaLabel = attr(element, 'aria-label');
  if (ariaLabel !== undefined && ariaLabel.trim() !== '') return true;
  if (attr(element, 'aria-labelledby') !== undefined) return true;
  return visibleText(element).trim() !== '';
}

const elements = allElements(document);
const byId = (id: string): Element => {
  const found = elements.find((el) => attr(el, 'id') === id);
  if (!found) throw new Error(`Element #${id} not found in popup.html`);
  return found;
};

const labelledIds = new Set(
  elements
    .filter((el) => el.tagName === 'label')
    .map((el) => attr(el, 'for'))
    .filter((value): value is string => value !== undefined)
);

function isWrappedInLabel(element: Element): boolean {
  let current = element.parentNode as Node | null | undefined;
  while (current) {
    if (isElement(current as Node) && (current as Element).tagName === 'label') return true;
    current = (current as { parentNode?: Node | null }).parentNode;
  }
  return false;
}

function hasLabel(element: Element): boolean {
  const ariaLabel = attr(element, 'aria-label');
  if (ariaLabel !== undefined && ariaLabel.trim() !== '') return true;
  if (attr(element, 'aria-labelledby') !== undefined) return true;
  const id = attr(element, 'id');
  if (id !== undefined && labelledIds.has(id)) return true;
  return isWrappedInLabel(element);
}

const NON_TEXT_INPUT_TYPES = new Set(['hidden', 'button', 'submit', 'reset']);

describe('popup.html buttons', () => {
  const buttons = elements.filter((el) => el.tagName === 'button');

  it('finds buttons to check', () => {
    expect(buttons.length).toBeGreaterThan(10);
  });

  it('gives every button an accessible name from visible text or aria-label', () => {
    const unnamed = buttons
      .filter((button) => !hasAccessibleName(button))
      .map((button) => attr(button, 'id') ?? attr(button, 'class') ?? '(sem id)');
    expect(unnamed).toEqual([]);
  });

  it('labels icon-only buttons explicitly instead of relying on title', () => {
    for (const id of ['refreshBtn', 'queueRefreshBtn']) {
      const ariaLabel = attr(byId(id), 'aria-label');
      expect(ariaLabel, `#${id} aria-label`).toBeTruthy();
    }
  });

  it('hides decorative emoji from assistive technology in button and state icons', () => {
    const decorativeIcons = elements.filter(
      (el) => el.tagName === 'span' && attr(el, 'aria-hidden') === 'true'
    );
    expect(decorativeIcons.length).toBeGreaterThan(0);
    const stateIcons = elements.filter((el) => (attr(el, 'class') ?? '').includes('state__icon'));
    for (const icon of stateIcons) {
      expect(attr(icon, 'aria-hidden'), 'state__icon aria-hidden').toBe('true');
    }
  });
});

describe('popup.html form fields', () => {
  const fields = elements.filter(
    (el) =>
      el.tagName === 'select' ||
      el.tagName === 'textarea' ||
      (el.tagName === 'input' && !NON_TEXT_INPUT_TYPES.has((attr(el, 'type') ?? 'text').toLowerCase()))
  );

  it('finds fields to check', () => {
    expect(fields.length).toBeGreaterThan(10);
  });

  it('gives every input, select and textarea a programmatic label', () => {
    const unlabelled = fields
      .filter((field) => !hasLabel(field))
      .map((field) => attr(field, 'id') ?? attr(field, 'class') ?? '(sem id)');
    expect(unlabelled).toEqual([]);
  });

  it('keeps element ids unique', () => {
    const ids = elements.map((el) => attr(el, 'id')).filter((id): id is string => id !== undefined);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

function isInside(element: Element, container: Element): boolean {
  let current = element.parentNode as Node | null | undefined;
  while (current) {
    if (current === container) return true;
    current = (current as { parentNode?: Node | null }).parentNode;
  }
  return false;
}

function textOf(element: Element): string {
  return visibleText(element).replace(/\s+/g, ' ').trim();
}

describe('popup.html automatic analysis tab', () => {
  const tab = byId('tabQueue');
  const queueSection = byId('queueSection');

  it('names the tab Análise automática in visible text and aria-label', () => {
    expect(textOf(tab)).toBe('Análise automática');
    expect(attr(tab, 'aria-label')).toBe('Análise automática');
  });

  it('does not expose the old Fila label on any tab', () => {
    const tabs = elements.filter((el) => attr(el, 'role') === 'tab');
    expect(tabs.map(textOf)).not.toContain('Fila');
    expect(tabs.map(textOf)).toEqual(['Histórico', 'Análise automática', 'Configurações', 'Logs']);
  });

  it('titles the section Análise automática', () => {
    const title = elements.find((el) => el.tagName === 'h1' && isInside(el, queueSection));
    expect(title).toBeDefined();
    expect(textOf(title as Element)).toBe('Análise automática');
  });

  it('keeps the start/stop bar and the scheduling options inside the tab', () => {
    for (const id of ['autoAnalysisBar', 'autoAnalysisToggleBtn', 'autoAnalysisEnabled', 'autoAnalysisFields']) {
      expect(isInside(byId(id), queueSection), `#${id} inside queueSection`).toBe(true);
    }
  });

  it('no longer renders the history-style lists in the tab', () => {
    for (const id of ['queueNextItems', 'queueInProgress', 'queueLastProcessed']) {
      expect(elements.some((el) => attr(el, 'id') === id), `#${id} removed`).toBe(false);
    }
  });

  it('keeps the auto-analysis options out of the settings section', () => {
    const settingsSection = byId('settingsSection');
    for (const id of ['autoAnalysisEnabled', 'autoAnalysisFields']) {
      expect(isInside(byId(id), settingsSection), `#${id} outside settingsSection`).toBe(false);
    }
  });
});

describe('popup.html history groups', () => {
  const historyList = byId('historyList');

  it('shows in progress, pending and past groups in that order inside the history list', () => {
    const groups = elements.filter(
      (el) => (attr(el, 'class') ?? '').split(' ').includes('history-group') && isInside(el, historyList)
    );
    const headings = groups.map((group) => {
      const heading = elements.find((el) => el.tagName === 'h2' && isInside(el, group));
      return heading ? textOf(heading) : '';
    });
    expect(headings).toEqual(['Em andamento', 'Pendentes', 'Anteriores']);
  });

  it('gives each group heading a level 2 and a labelled region', () => {
    for (const id of ['historyInProgressTitle', 'historyPendingTitle', 'historyPastTitle']) {
      expect(byId(id).tagName, `#${id} tag`).toBe('h2');
    }
    const regions = elements.filter((el) => el.tagName === 'section' && isInside(el, historyList));
    expect(regions).toHaveLength(3);
    for (const region of regions) {
      expect(attr(region, 'aria-labelledby'), 'group aria-labelledby').toBeTruthy();
    }
  });

  it('keeps the past table and search inside the past group only', () => {
    const past = byId('historyPastContent');
    expect(isInside(byId('historyTableBody'), past)).toBe(true);
    expect(isInside(byId('historySearch'), past)).toBe(true);
    expect(isInside(byId('historyInProgressList'), past)).toBe(false);
    expect(isInside(byId('historyPendingList'), past)).toBe(false);
  });

  it('provides list containers and counters for in progress and pending groups', () => {
    for (const id of ['historyInProgressList', 'historyInProgressCount', 'historyPendingList', 'historyPendingCount']) {
      expect(byId(id), `#${id}`).toBeDefined();
    }
  });
});

describe('popup.html status and scroll regions', () => {
  it('announces save, connection test and model status changes to assistive technology', () => {
    for (const id of ['saveStatus', 'testResult', 'modelStatus']) {
      expect(attr(byId(id), 'role'), `#${id} role`).toBe('status');
    }
  });

  it('makes the scrollable log output keyboard reachable', () => {
    expect(attr(byId('logsOutput'), 'tabindex')).toBe('0');
  });

  it('declares the Portuguese language and the design system before popup.css', () => {
    expect(attr(elements.find((el) => el.tagName === 'html') ?? elements[0], 'lang')).toBe('pt-BR');
    const stylesheets = elements
      .filter((el) => el.tagName === 'link' && attr(el, 'rel') === 'stylesheet')
      .map((el) => attr(el, 'href'));
    const designIndex = stylesheets.indexOf('./design-system.css');
    const popupIndex = stylesheets.indexOf('./popup.css');
    expect(designIndex).toBeGreaterThanOrEqual(0);
    expect(designIndex).toBeLessThan(popupIndex);
  });
});

describe('popup.html history table controls', () => {
  const historyPast = byId('historyPastContent');

  it.each([
    'historySecurityFilter',
    'historyOrgFilter',
    'historySelectPage',
    'historySelectionCount',
    'historyBulkDeleteBtn',
    'historyPager',
    'historyPrevPage',
    'historyNextPage',
    'historyPageLabel',
  ])('keeps #%s inside the Anteriores group', (id) => {
    expect(isInside(byId(id), historyPast)).toBe(true);
  });

  it('keeps the queue groups out of the table controls', () => {
    for (const id of ['historySecurityFilter', 'historyOrgFilter', 'historyBulkDeleteBtn', 'historyPager']) {
      expect(isInside(byId(id), byId('historyInProgressList'))).toBe(false);
      expect(isInside(byId(id), byId('historyPendingList'))).toBe(false);
    }
  });

  it('labels the select-all checkbox and both filters', () => {
    expect(hasAccessibleName(byId('historySelectPage'))).toBe(true);
    expect(hasAccessibleName(byId('historySecurityFilter'))).toBe(true);
    expect(hasAccessibleName(byId('historyOrgFilter'))).toBe(true);
  });

  it('offers sorting on date, subject and security risk only', () => {
    const sortButtons = elements
      .filter((el) => attr(el, 'data-history-sort') !== undefined)
      .map((el) => attr(el, 'data-history-sort'));

    expect(sortButtons).toEqual(['date', 'subject', 'risk']);
  });

  it('has the secondary columns marked for the narrow layout', () => {
    const secondary = elements.filter((el) => (attr(el, 'class') ?? '').includes('history-table__col--secondary'));

    expect(secondary.map(textOf)).toEqual(['Remetente', 'Conta', 'Status organizacional']);
  });
});

describe('popup.html settings sections', () => {
  const settingsSection = byId('settingsSection');
  const sections = elements.filter(
    (el) =>
      el.tagName === 'fieldset' &&
      (attr(el, 'class') ?? '').split(' ').includes('settings__section') &&
      isInside(el, settingsSection)
  );
  const legendOf = (fieldset: Element): string => {
    const legend = elements.find((el) => el.tagName === 'legend' && el.parentNode === fieldset);
    return legend ? textOf(legend) : '';
  };

  it('groups the settings in labelled sections in a logical order', () => {
    expect(sections.map(legendOf)).toEqual([
      'Segurança e privacidade',
      'Modelo local',
      'Ações automáticas',
      'Inteligência externa',
      'Dados e diagnósticos',
    ]);
  });

  it.each([
    ['Segurança e privacidade', ['settingsPrivacyMode', 'authTrustedServers', 'settingsMyEmailInput', 'addMyEmailBtn']],
    ['Modelo local', ['settingsBaseUrl', 'settingsModel', 'settingsTimeout', 'testConnectionBtn', 'testResult']],
    ['Ações automáticas', ['autoActionsMoveEnabled', 'autoActionsMarkJunkEnabled']],
    ['Inteligência externa', ['threatIntelEnabled', 'threatIntelApiKey']],
    ['Dados e diagnósticos', ['exportBtn', 'importBtn', 'exportLogsBtn']],
  ])('puts the expected controls in %s', (title, ids) => {
    const section = sections.find((fieldset) => legendOf(fieldset) === title) as Element;
    for (const id of ids) {
      expect(isInside(byId(id), section), `#${id} in ${title}`).toBe(true);
    }
  });

  it('keeps the connection test next to the model settings, before the save bar', () => {
    const order = elements.map((el) => attr(el, 'id'));
    expect(order.indexOf('testConnectionBtn')).toBeGreaterThan(order.indexOf('settingsModel'));
    expect(order.indexOf('testConnectionBtn')).toBeLessThan(order.indexOf('saveBtn'));
  });

  it('keeps the save button and its status together and last in tab order', () => {
    const interactive = elements
      .filter((el) => isInside(el, settingsSection) && ['button', 'input', 'select'].includes(el.tagName))
      .map((el) => attr(el, 'id'));
    expect(interactive[interactive.length - 1]).toBe('saveBtn');
    expect(attr(byId('saveStatus'), 'role')).toBe('status');
    expect(isInside(byId('saveStatus'), byId('saveBtn').parentNode as Element)).toBe(true);
    expect(elements.some((el) => (attr(el, 'tabindex') ?? '0') !== '0' && isInside(el, settingsSection))).toBe(false);
  });

  it('wraps every checkbox group in a fieldset with a legend instead of an orphan label', () => {
    const groups = elements.filter((el) => (attr(el, 'class') ?? '').split(' ').includes('auto-analysis__days'));
    expect(groups).toHaveLength(3);
    for (const group of groups) {
      const parent = group.parentNode as Element;
      expect(parent.tagName).toBe('fieldset');
      expect(elements.some((el) => el.tagName === 'legend' && el.parentNode === parent)).toBe(true);
    }
    const orphanLabels = elements.filter((el) => el.tagName === 'label' && attr(el, 'for') === undefined && !elements.some((i) => i.tagName === 'input' && isInside(i, el)));
    expect(orphanLabels.map(textOf)).toEqual([]);
  });

  it('wraps the monitored folders tree in a fieldset', () => {
    const parent = byId('autoAnalysisFolderTree').parentNode as Element;
    expect(parent.tagName).toBe('fieldset');
  });

  it('points described fields at existing elements', () => {
    const ids = new Set(elements.map((el) => attr(el, 'id')));
    const described = elements.filter((el) => attr(el, 'aria-describedby') !== undefined);
    expect(described.length).toBeGreaterThan(5);
    for (const el of described) {
      for (const ref of (attr(el, 'aria-describedby') as string).split(/\s+/)) {
        expect(ids.has(ref), `aria-describedby ${ref}`).toBe(true);
      }
    }
  });

  it('keeps the ids that popup.ts reads', () => {
    const ts = readFileSync(
      fileURLToPath(new URL('../../../src/ui/popup/popup.ts', import.meta.url)),
      'utf8'
    );
    const used = [...ts.matchAll(/\$\('([A-Za-z]+)'\)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(20);
    for (const id of used) expect(elements.some((el) => attr(el, 'id') === id), `#${id}`).toBe(true);
  });
});

describe('popup.css settings focus and tokens', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../../../src/ui/popup/popup.css', import.meta.url)),
    'utf8'
  );

  it('keeps a visible focus ring on collapsible account summaries', () => {
    expect(css).toMatch(/\.auto-analysis__folder-item--account:focus-visible\s*\{[^}]*outline:/);
  });

  it('marks invalid fields and keeps the save bar sticky', () => {
    expect(css).toMatch(/\.field__input\[aria-invalid='true'\]/);
    expect(css).toMatch(/\.settings__savebar\s*\{[^}]*position:\s*sticky/);
  });
});
