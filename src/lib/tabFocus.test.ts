import { describe, test, expect } from 'vitest'
import { editFocus } from './tabFocus.ts'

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
