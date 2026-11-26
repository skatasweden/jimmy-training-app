import { describe, expect, it } from 'vitest'
import { breakAfterSlash } from './text'

describe('breakAfterSlash', () => {
  it('puts a break opportunity after every slash that is followed by text', () => {
    expect(breakAfterSlash('(cykel/löpning/rodd)')).toBe('(cykel/​löpning/​rodd)')
  })
  it('leaves names without slashes, and a slash before a space, alone', () => {
    expect(breakAfterSlash('Knäböj')).toBe('Knäböj')
    expect(breakAfterSlash('a / b')).toBe('a / b')
  })
})
