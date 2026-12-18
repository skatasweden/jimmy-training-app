import { describe, expect, it } from 'vitest'
import type { Exercise } from '@/hooks/useExercises'
import { insertAt, isLibraryDrag, libraryDragId, resolveStudioDrop, ROWS_END_ID, type LibraryDragData, type StudioDragEvent } from './studio-drop'

const exercise = { id: 'e9', name: 'Marklyft' } as Exercise
const data: LibraryDragData = { kind: 'library', exercise, name: 'Marklyft', image: null }
const keys = ['k1', 'k2', 'k3']
/** Rows are 72px tall from y = 100: k1 100–172, k2 172–244, k3 244–316. */
const rowRect = (key: string) => ({ top: 100 + keys.indexOf(key) * 72, height: 72 })

function ev(over: string | null, pointerY: number | null, opts: { id?: string; payload?: unknown; card?: { top: number; height: number } } = {}): StudioDragEvent {
  const startY = 500
  return {
    active: { id: opts.id ?? libraryDragId('e9'), data: { current: 'payload' in opts ? opts.payload : data }, rect: { current: { translated: opts.card ?? null } } },
    over: over === null ? null : { id: over, rect: over === ROWS_END_ID ? { top: 320, height: 64 } : rowRect(over) },
    activatorEvent: pointerY === null ? null : new MouseEvent('pointerdown', { clientX: 900, clientY: startY }),
    delta: { x: -500, y: (pointerY ?? startY) - startY },
  }
}

describe('resolveStudioDrop (a library item into the rows)', () => {
  it('over a row: the upper half inserts before it, the lower half after it', () => {
    expect(resolveStudioDrop(ev('k2', 180), keys)).toEqual({ kind: 'insert', index: 1, exercise })
    expect(resolveStudioDrop(ev('k2', 207), keys)).toEqual({ kind: 'insert', index: 1, exercise }) // above the middle (208)
    expect(resolveStudioDrop(ev('k2', 209), keys)).toEqual({ kind: 'insert', index: 2, exercise })
    expect(resolveStudioDrop(ev('k1', 110), keys)?.index).toBe(0) // before the first row
    expect(resolveStudioDrop(ev('k3', 300), keys)?.index).toBe(3) // after the last row
  })

  it('between rows 2 and 3 = the lower half of row 2 or the upper half of row 3', () => {
    expect(resolveStudioDrop(ev('k2', 240), keys)?.index).toBe(2)
    expect(resolveStudioDrop(ev('k3', 250), keys)?.index).toBe(2)
  })

  it('over the end zone (under the list, or the empty card) → last', () => {
    expect(resolveStudioDrop(ev(ROWS_END_ID, 340), keys)?.index).toBe(3)
    expect(resolveStudioDrop(ev(ROWS_END_ID, 340), [])?.index).toBe(0)
  })

  it('without a pointer (no activator event) the dragged card\'s centre decides', () => {
    expect(resolveStudioDrop(ev('k2', null, { card: { top: 200, height: 60 } }), keys)?.index).toBe(2) // centre 230 > 208
    expect(resolveStudioDrop(ev('k2', null, { card: { top: 150, height: 60 } }), keys)?.index).toBe(1) // centre 180
  })

  it('nothing to insert: dropped outside the rows, over something else, a row being reordered, no payload', () => {
    expect(resolveStudioDrop(ev(null, 200), keys)).toBeNull()
    expect(resolveStudioDrop(ev('somewhere-else', 200), keys)).toBeNull()
    expect(resolveStudioDrop(ev('k2', 200, { id: 'k1' }), keys)).toBeNull() // SortableRows' own reorder
    expect(resolveStudioDrop(ev('k2', 200, { payload: { kind: 'other' } }), keys)).toBeNull()
  })
})

describe('the small helpers', () => {
  it('library drag ids', () => {
    expect(libraryDragId('e1')).toBe('lib:e1')
    expect(isLibraryDrag('lib:e1')).toBe(true)
    expect(isLibraryDrag('k1')).toBe(false)
  })
  it('insertAt clamps and never mutates', () => {
    const list = ['a', 'b']
    expect(insertAt(list, 0, 'x')).toEqual(['x', 'a', 'b'])
    expect(insertAt(list, 1, 'x')).toEqual(['a', 'x', 'b'])
    expect(insertAt(list, 2, 'x')).toEqual(['a', 'b', 'x'])
    expect(insertAt(list, 9, 'x')).toEqual(['a', 'b', 'x'])
    expect(insertAt([], 0, 'x')).toEqual(['x'])
    expect(list).toEqual(['a', 'b'])
  })
})
