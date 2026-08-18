import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { requirePlatformAdmin, isPlatformAdmin } from '../../server/middleware/platform-admin'
import type { AuthVariables } from '../../server/middleware/auth'

/** G9: platform authority is fail-closed until an allow-list exists — including for the local service bypass. */
describe('requirePlatformAdmin (fail-closed stub)', () => {
  for (const userId of ['aaaaaaaa-0000-0000-0000-000000000001', null]) {
    it(`denies userId=${userId} with 403 uniform`, async () => {
      const app = new Hono<{ Variables: AuthVariables }>()
      app.use('*', async (c, next) => { c.set('userId', userId); c.set('userEmail', ''); c.set('authVia', 'jwt'); await next() })
      app.get('/admin', requirePlatformAdmin(), (c) => c.json({ ok: true }))
      const res = await app.request('/admin')
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    })
  }
  it('isPlatformAdmin is false for everyone (incl. null)', async () => {
    expect(await isPlatformAdmin(null)).toBe(false)
    expect(await isPlatformAdmin('x')).toBe(false)
  })
})
