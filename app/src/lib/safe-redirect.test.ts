import { describe, it, expect } from 'vitest'
import { safeRedirectPath } from './safe-redirect'

describe('safeRedirectPath', () => {
  it('honours same-origin relative paths only', () => {
    expect(safeRedirectPath('/o/abc/coach?x=1')).toBe('/o/abc/coach?x=1')
    expect(safeRedirectPath('/konto')).toBe('/konto')
  })
  it('falls back for anything that could leave the origin or is malformed', () => {
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', 'konto', '', null, undefined, '/x\r\nLocation: y']) {
      expect(safeRedirectPath(bad as string)).toBe('/')
    }
    expect(safeRedirectPath('//evil.com', '/fallback')).toBe('/fallback')
  })
})
