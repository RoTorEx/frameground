import type { CanvasEdit } from '../../shared/canvasEdits.ts'

/**
 * The frame an undone or redone edit touched, and the tab it ends up on when
 * the edit itself says so. `tab` is undefined when the frame stays where it
 * is (look it up on the canvas), and null when it lands on "no tab" (the
 * first tab).
 */
export function editFocus(edit: CanvasEdit): { frameId: string; tab?: string | null } | null {
  switch (edit.type) {
    case 'layout':
      return edit.changes.length > 0 ? { frameId: edit.changes[0].id } : null
    case 'rename':
      return { frameId: edit.id }
    case 'move':
      return { frameId: edit.id, tab: edit.tab }
    case 'delete':
      return edit.expected ? { frameId: edit.id, tab: edit.expected.frame.tab ?? null } : { frameId: edit.id }
    case 'restore':
      return { frameId: edit.frame.id, tab: edit.frame.tab ?? null }
  }
}

/** The tab id under a screen point, if the point is over a tab in the tab bar. */
export function tabAtPoint(x: number, y: number): string | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const tab = el.closest<HTMLElement>('[data-tab-id]')
    if (tab) return tab.dataset.tabId ?? null
  }
  return null
}

/**
 * Shows or hides a frame node for the active tab. A hidden frame is also
 * deselected: React Flow deletes every selected node on Backspace, hidden or
 * not, so a frame left selected on another tab would be deleted unseen.
 */
export function withTabVisibility<T extends { hidden?: boolean; selected?: boolean }>(node: T, hidden: boolean): T {
  const deselect = hidden && !!node.selected
  if ((node.hidden ?? false) === hidden && !deselect) return node
  return deselect ? { ...node, hidden, selected: false } : { ...node, hidden }
}
