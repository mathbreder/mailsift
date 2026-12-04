/**
 * Decides which popup panel is visible for the active tab.
 *
 * Exactly one panel is visible at a time. An unknown tab id falls back to
 * the first entry of `panelIds`, which is the popup's default panel.
 */
export function resolvePanelVisibility<T extends string>(
  activeTab: string,
  panelIds: readonly T[],
): Map<T, boolean> {
  const resolved = panelIds.includes(activeTab as T) ? (activeTab as T) : panelIds[0];
  const visibility = new Map<T, boolean>();
  for (const id of panelIds) {
    visibility.set(id, id === resolved);
  }
  return visibility;
}
