import { describe, it, expect } from 'vitest'
import { insertAt, mergeOrder } from '../../server/assignment-plan/order'

const row = (id: string, position: number, status: 'planned' | 'done' | 'skipped' = 'planned') => ({ id, position, status })

describe('mergeOrder — finished items keep their RANK (plan DV1)', () => {
  it('re-slots planned items in the requested order around fixed finished ranks', () => {
    const items = [row('d1', 1, 'done'), row('p1', 2), row('s1', 3, 'skipped'), row('p2', 4), row('p3', 5)]
    // athlete drags p3 before p1
    expect(mergeOrder(items, ['p3', 'p1', 'p2'])).toEqual(['d1', 'p3', 's1', 'p1', 'p2'])
  })
  it('null on an id-set mismatch (stale client list) — missing, extra or finished ids', () => {
    const items = [row('d1', 1, 'done'), row('p1', 2), row('p2', 3)]
    expect(mergeOrder(items, ['p1'])).toBeNull()               // missing p2
    expect(mergeOrder(items, ['p1', 'p2', 'x'])).toBeNull()    // unknown id
    expect(mergeOrder(items, ['p1', 'd1', 'p2'])).toBeNull()   // finished id in the planned list
    expect(mergeOrder(items, ['p1', 'p1', 'p2'])).toBeNull()   // duplicate
  })
})

describe('insertAt', () => {
  it('inserts after the anchor, or at the end without one / with an unknown one', () => {
    expect(insertAt(['a', 'b', 'c'], 'x', 'a')).toEqual(['a', 'x', 'b', 'c'])
    expect(insertAt(['a', 'b'], 'x', null)).toEqual(['a', 'b', 'x'])
    expect(insertAt(['a', 'b'], 'x', 'nope')).toEqual(['a', 'b', 'x'])
  })
})
