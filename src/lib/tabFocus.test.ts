import { describe, test, expect } from 'vitest'
import { editFocus, withTabVisibility } from './tabFocus.ts'

const layout = { x: 0, y: 0, w: 100, h: 100 }

describe('editFocus', () => {
  test('a move names the tab the frame lands on', () => {
    expect(editFocus({ type: 'move', id: 'a', tab: 'two' })).toEqual({ frameId: 'a', tab: 'two' })
    expect(editFocus({ type: 'move', id: 'a', tab: null })).toEqual({ frameId: 'a', tab: null })
  })

  test('layout and rename edits leave the frame on its tab', () => {
    expect(editFocus({ type: 'layout', changes: [{ id: 'a', patch: { x: 1 } }] })).toEqual({ frameId: 'a' })
    expect(editFocus({ type: 'layout', changes: [] })).toBeNull()
    expect(editFocus({ type: 'rename', id: 'a', name: 'A' })).toEqual({ frameId: 'a' })
  })

  test('restore and delete use the tab stored with the frame', () => {
    const frame = { id: 'a', name: 'A', file: 'a.html', tab: 'two' }
    expect(editFocus({ type: 'restore', index: 0, frame, layout })).toEqual({ frameId: 'a', tab: 'two' })
    expect(editFocus({ type: 'restore', index: 0, frame: { id: 'a', name: 'A', file: 'a.html' }, layout: null }))
      .toEqual({ frameId: 'a', tab: null })
    expect(editFocus({ type: 'delete', id: 'a', expected: { frame, layout } })).toEqual({ frameId: 'a', tab: 'two' })
    expect(editFocus({ type: 'delete', id: 'a' })).toEqual({ frameId: 'a' })
  })
})

describe('withTabVisibility', () => {
  test('hiding a selected frame deselects it, so Backspace cannot delete it unseen', () => {
    expect(withTabVisibility({ id: 'a', selected: true }, true)).toEqual({ id: 'a', selected: false, hidden: true })
  })

  test('showing a frame keeps its selection', () => {
    expect(withTabVisibility({ id: 'a', selected: true, hidden: true }, false)).toEqual({ id: 'a', selected: true, hidden: false })
  })

  test('returns the same node when nothing changes', () => {
    const shown = { id: 'a', selected: true }
    const hidden = { id: 'b', hidden: true, selected: false }
    expect(withTabVisibility(shown, false)).toBe(shown)
    expect(withTabVisibility(hidden, true)).toBe(hidden)
  })
})
