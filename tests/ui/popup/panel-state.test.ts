import { describe, expect, it } from 'vitest';
import { resolvePanelVisibility } from '../../../src/ui/popup/panel-state';

const PANELS = ['history', 'queue', 'settings', 'logs'] as const;

function visiblePanels(visibility: Map<string, boolean>): string[] {
  return [...visibility.entries()].filter(([, visible]) => visible).map(([id]) => id);
}

describe('resolvePanelVisibility', () => {
  it('makes only the requested panel visible for a valid tab', () => {
    const visibility = resolvePanelVisibility('queue', PANELS);

    expect(visibility.get('queue')).toBe(true);
    expect(visibility.get('history')).toBe(false);
    expect(visibility.get('settings')).toBe(false);
    expect(visibility.get('logs')).toBe(false);
  });

  it('returns an entry for every panel id, in the given order', () => {
    const visibility = resolvePanelVisibility('logs', PANELS);

    expect([...visibility.keys()]).toEqual([...PANELS]);
  });

  it('falls back to the first panel when the tab id is unknown', () => {
    const visibility = resolvePanelVisibility('unknown', PANELS);

    expect(visiblePanels(visibility)).toEqual(['history']);
  });

  it('falls back to the first panel for an empty tab id', () => {
    const visibility = resolvePanelVisibility('', PANELS);

    expect(visiblePanels(visibility)).toEqual(['history']);
  });

  it('keeps exactly one panel visible for every valid tab', () => {
    for (const tab of PANELS) {
      const visibility = resolvePanelVisibility(tab, PANELS);

      expect(visiblePanels(visibility)).toEqual([tab]);
    }
  });

  it('returns an empty map when there are no panels', () => {
    const visibility = resolvePanelVisibility('history', []);

    expect(visibility.size).toBe(0);
  });
});
