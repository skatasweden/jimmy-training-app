import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { env } from 'cloudflare:test'
import { api, createTestUser, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * G1 positive leg: a real GoTrue access token passes the wall; the local service-role bearer
 * passes locally (isLocal) and is 401 on user-scoped routes (no user identity). Uses
 * GET /api/user/profile — a route that exists from Task 5 on; until then this file is red.
 */
describe('auth middleware — JWT path', () => {
  let u: TestUser
  beforeAll(async () => { u = await createTestUser('jwt') })
  afterAll(async () => { await deleteTestUser(u.id) })

  it('valid JWT → 200 and the caller identity is the token subject', async () => {
    const res = await api('GET', '/api/user/profile', u.token)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { id: string }).id).toBe(u.id)
  })

  it('local service-role bearer passes the wall but has no user → 401 on /api/user/*', async () => {
    const res = await api('GET', '/api/user/profile', env.SUPABASE_SERVICE_KEY)
    expect(res.status).toBe(401)
  })
})
