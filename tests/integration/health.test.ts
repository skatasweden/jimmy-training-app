import { describe, it, expect } from 'vitest'
import { SELF } from 'cloudflare:test'

/**
 * Runs INSIDE workerd through the real entry (worker/src/index.ts) — proves the one-process
 * contract: the Worker boots from wrangler.toml + .dev.vars and answers /api/health.
 */
describe('GET /api/health', () => {
  it('answers 200 with the service name and no secrets', async () => {
    const res = await SELF.fetch('http://app.local/api/health')
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.ok).toBe(true)
    expect(body.service).toBe('finsksisu-app')
    expect(JSON.stringify(body)).not.toMatch(/supabase|eyJ|key/i)
  })

  it('unknown /api paths behind the wall are 401, unknown non-api paths 404', async () => {
    // Behind authMiddleware → uniform 401 (fail-closed until slice 1 verifies JWTs).
    expect((await SELF.fetch('http://app.local/api/does-not-exist')).status).toBe(401)
    // Not under /api and not an asset (assets are not part of the test fetcher) → Hono 404.
    expect((await SELF.fetch('http://app.local/nope')).status).toBe(404)
  })
})
