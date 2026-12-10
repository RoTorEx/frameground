import type { Viewport } from '@xyflow/react'

// Each tab's viewport is remembered in this browser, so a reload opens every
// tab where you left it. It is per-viewer state, so it stays out of the
// project files.
function key(projectId: string, tab: string | null): string {
  return `frameground:viewport:${projectId}:${tab ?? ''}`
}

export function readViewport(projectId: string, tab: string | null): Viewport | undefined {
  try {
    const raw = localStorage.getItem(key(projectId, tab))
    if (!raw) return undefined
    const v = JSON.parse(raw) as Partial<Viewport>
    return [v.x, v.y, v.zoom].every(n => typeof n === 'number' && Number.isFinite(n)) ? v as Viewport : undefined
  } catch {
    return undefined
  }
}

export function writeViewport(projectId: string, tab: string | null, viewport: Viewport): void {
  try {
    localStorage.setItem(key(projectId, tab), JSON.stringify(viewport))
  } catch { /* storage unavailable: the viewport just isn't remembered */ }
}
