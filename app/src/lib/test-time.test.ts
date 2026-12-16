import { describe, expect, it } from 'vitest'
import { isClock, parseTestValue } from './test-time'

describe('times typed and shown as a clock', () => {
  it('reads 7:45 and 1:02:03 as seconds, and a plain number as itself', () => {
    expect(parseTestValue('7:45')).toBe(465)
    expect(parseTestValue('1:02:03')).toBe(3723)
    expect(parseTestValue('17,8')).toBe(17.8)
    expect(parseTestValue('7:75')).toBeNull()
  })
  it('only long times in seconds are clocks', () => {
    expect(isClock(465, 's')).toBe(true)
    expect(isClock(17.8, 's')).toBe(false)
    expect(isClock(465, 'cm')).toBe(false)
  })
})
