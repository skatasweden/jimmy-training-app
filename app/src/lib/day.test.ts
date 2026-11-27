import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { localDay } from './day'

describe('localDay', () => {
  // CI runs in UTC, where the local day and the UTC day are the same — pin a zone east of UTC so a
  // regression to toISOString() (the UTC day) fails everywhere
  beforeAll(() => { vi.stubEnv('TZ', 'Europe/Stockholm') })
  afterAll(() => { vi.unstubAllEnvs() })

  it('runs in Swedish time', () => {
    expect(new Date(2026, 10, 28, 0, 30).getTimezoneOffset()).toBe(-60)
  })
  it('is the local calendar day, also just after midnight', () => {
    expect(localDay(new Date(2026, 10, 28, 0, 30))).toBe('2026-11-28')
  })
  it('pads month and day', () => {
    expect(localDay(new Date(2026, 0, 5, 12))).toBe('2026-01-05')
  })
})
