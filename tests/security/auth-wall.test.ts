import { describe, it, expect } from 'vitest'
import { SELF } from 'cloudflare:test'

/**
 * G1 regression: every /api/* route except the documented unauthenticated surfaces is closed to
 * anonymous callers, with a UNIFORM 401 body (G8 — no detail leaks). Slice 1 extends this file
 * with real JWT / api-key cases; the anonymous leg must stay red-if-broken forever.
 */
const PROBES = ['/api/organizations', '/api/exercises/x', '/api/v1/anything', '/api/user']

describe('auth wall (G1/G8)', () => {
  for (const path of PROBES) {
    it(`anonymous ${path} → 401 uniform`, async () => {
      for (const method of ['GET', 'POST', 'DELETE'] as const) {
        const res = await SELF.fetch(`http://app.local${path}`, { method })
        expect(res.status, `${method} ${path}`).toBe(401)
        expect(await res.json()).toEqual({ error: 'unauthorized' })
      }
    })
  }

  it('/api/health stays open (liveness) and never echoes configuration', async () => {
    const res = await SELF.fetch('http://app.local/api/health')
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toMatch(/54621|supabase\.co|service_role/i)
  })

  it('a bogus bearer token is also 401 (not 500)', async () => {
    const res = await SELF.fetch('http://app.local/api/organizations', {
      headers: { Authorization: 'Bearer not-a-jwt' },
    })
    expect(res.status).toBe(401)
  })

  it('service-role bearer is 403 when SUPABASE_URL is not local (prod posture), 401 for junk', async () => {
    const { buildApp } = await import('../../worker/src/index')
    const prodLike = buildApp({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_KEY: 'prod-service-key',
      PUBLIC_APP_URL: 'https://finsksisu.app',
    })
    const res = await prodLike.app.request('/api/user/profile', {
      headers: { Authorization: 'Bearer prod-service-key' },
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
  })

  it('a bogus JWT is 401 uniform (GoTrue rejects, no detail leaks)', async () => {
    const res = await SELF.fetch('http://app.local/api/user/profile', {
      headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.zzz' },
    })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
  })
})
