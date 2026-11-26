import { describe, it, expect } from 'vitest'
import { timeAgo } from './time-ago'

const NOW = Date.parse('2026-11-26T12:00:00Z')
const ago = (s: number) => new Date(NOW - s * 1000).toISOString()
const plain = (s: string) => s.replace(/ /g, ' ')

describe('timeAgo', () => {
  it('says now under a minute, then minutes, hours, days and weeks — one short form for every unit', () => {
    expect(timeAgo(ago(10), 'sv', NOW)).toBe('nu')
    expect(plain(timeAgo(ago(5 * 60), 'sv', NOW))).toBe('5 min')
    expect(plain(timeAgo(ago(3 * 3600), 'sv', NOW))).toBe('3 tim')
    expect(plain(timeAgo(ago(2 * 86400), 'sv', NOW))).toBe('2 d')
    expect(plain(timeAgo(ago(14 * 86400), 'sv', NOW))).toBe('2 v')
    expect(timeAgo(ago(10), 'en', NOW)).toBe('now')
    expect(plain(timeAgo(ago(3 * 3600), 'en', NOW))).toBe('3 h')
    expect(plain(timeAgo(ago(14 * 86400), 'en', NOW))).toBe('2 w')
  })
  it('the number and the unit never break apart', () => {
    expect(timeAgo(ago(5 * 60), 'sv', NOW)).toBe('5 min')
  })
  it('older than four weeks is the date', () => {
    expect(timeAgo('2026-01-03T10:00:00Z', 'sv', NOW)).toMatch(/2026/)
  })
})
