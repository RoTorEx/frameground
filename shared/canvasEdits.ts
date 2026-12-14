import type { FrameEntry, LayoutEntry } from '../server/types.ts'

export const DEFAULT_LAYOUT: LayoutEntry = { x: 200, y: 200, w: 800, h: 600 }
export const LAYOUT_FIELDS = ['x', 'y', 'w', 'h'] as const

export type LayoutPatch = Partial<LayoutEntry>

export interface LayoutChange {
  id: string
  patch: LayoutPatch
  expected?: LayoutPatch
}

interface DeletedFrame {
  frame: FrameEntry
  layout: LayoutEntry | null
}

export type CanvasEdit =
  | { type: 'layout'; changes: LayoutChange[] }
  | { type: 'rename'; id: string; name: string; expectedName?: string }
  | { type: 'delete'; id: string; expected?: DeletedFrame }
  // `comments`: the threads the deletion archived, unarchived again on restore.
  | ({ type: 'restore'; index: number; comments?: string[] } & DeletedFrame)

export interface CanvasEditResult {
  inverse: CanvasEdit | null
}
