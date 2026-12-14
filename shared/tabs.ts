import type { FrameEntry, TabEntry } from '../server/types.ts'

export const TAB_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
export const TAB_NAME_MAX = 80

export function isTabId(value: unknown): value is string {
  return typeof value === 'string' && TAB_ID_PATTERN.test(value)
}

/**
 * A tab id already stored in frames.json. New ids are kebab-case
 * (`isTabId`), but agents edit frames.json by hand and may write ids such as
 * "Settings". Those are kept rather than dropped, so an unrelated edit never
 * deletes a tab and moves its frames.
 */
export function isStoredTabId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64 || value !== value.trim()) return false
  for (const ch of value) {
    if (ch.charCodeAt(0) < 0x20 || '/\\?#%'.includes(ch)) return false
  }
  return true
}

/** The tab that holds a project's frames when its first tab is added. */
export const DEFAULT_TAB = { id: 'page-1', name: 'Page 1' } as const

/**
 * The tab a frame shows on. A frame without a tab, or with one that no longer
 * exists, shows on the first tab. Null when the project has no tabs.
 */
export function frameTabId(tabs: readonly TabEntry[] | undefined, frame: Pick<FrameEntry, 'tab'>): string | null {
  if (!tabs || tabs.length === 0) return null
  return frame.tab !== undefined && tabs.some(tab => tab.id === frame.tab) ? frame.tab : tabs[0].id
}

/** The tab to show: the requested one if it exists, otherwise the first. */
export function resolveActiveTab(tabs: readonly TabEntry[] | undefined, requested: string | null): string | null {
  if (!tabs || tabs.length === 0) return null
  return requested !== null && tabs.some(tab => tab.id === requested) ? requested : tabs[0].id
}

/** A tab id made from its name: lowercase words joined by dashes, unique among `taken`. */
export function tabIdFromName(name: string, taken: Iterable<string>): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '') || 'tab'
  const used = new Set(taken)
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  return id
}
