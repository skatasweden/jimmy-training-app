import { describe, it, expect } from 'vitest'
import { localDay } from './day'

describe('localDay', () => {
  it('is the local calendar day, also just after midnight', () => {
    expect(localDay(new Date(2026, 10, 28, 0, 30))).toBe('2026-11-28')
  })
  it('pads month and day', () => {
    expect(localDay(new Date(2026, 0, 5, 12))).toBe('2026-01-05')
  })
})
