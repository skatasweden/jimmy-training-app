import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { env } from 'cloudflare:test'
import { api, createTestUser, deleteTestUser, type TestUser } from '../helpers/users'

describe('/api/user', () => {
  let u: TestUser
  beforeAll(async () => { u = await createTestUser('user', 'Ulla Test') })
  afterAll(async () => { await deleteTestUser(u.id) })

  it('GET /profile returns the trigger-created profile (display_name from signup metadata)', async () => {
    const res = await api('GET', '/api/user/profile', u.token)
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.id).toBe(u.id)
    expect(body.display_name).toBe('Ulla Test')
    expect(body.email).toBe(u.email)
    expect(body.locale).toBe('sv')
  })

  it('PATCH /profile updates only allow-listed fields and writes a profile_updated event', async () => {
    const res = await api('PATCH', '/api/user/profile', u.token, {
      display_name: '  Ulla Ny  ',
      locale: 'en',
      is_active: false,       // NOT writable (G5)
      email: 'evil@x.local',  // NOT writable
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.display_name).toBe('Ulla Ny')
    expect(body.locale).toBe('en')
    expect(body.is_active).toBe(true)
    expect(body.email).toBe(u.email)

    const events = (await (await api('GET', '/api/user/events', u.token)).json()) as Array<Record<string, unknown>>
    const ev = events.find((e) => e.event_type === 'profile_updated')
    expect(ev).toBeTruthy()
    expect((ev!.details as Record<string, unknown>).display_name).toEqual({ old: 'Ulla Test', new: 'Ulla Ny' })
  })

  it('PATCH /profile rejects a bad locale / empty display name / no fields with 400', async () => {
    expect((await api('PATCH', '/api/user/profile', u.token, { locale: 'Deutsch' })).status).toBe(400)
    expect((await api('PATCH', '/api/user/profile', u.token, { locale: '' })).status).toBe(400)
    expect((await api('PATCH', '/api/user/profile', u.token, { display_name: '   ' })).status).toBe(400)
    expect((await api('PATCH', '/api/user/profile', u.token, { is_active: false })).status).toBe(400)
  })

  it('POST /login-event logs a login row visible in GET /events (latest first)', async () => {
    expect((await api('POST', '/api/user/login-event', u.token)).status).toBe(200)
    const events = (await (await api('GET', '/api/user/events', u.token)).json()) as Array<Record<string, unknown>>
    expect(events[0].event_type).toBe('login')
    expect(events.length).toBeLessThanOrEqual(50)
  })

  it('GET /gdpr-export is a JSON attachment with profile + memberships + events and logs the export', async () => {
    const res = await api('GET', '/api/user/gdpr-export', u.token)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="finsksisu-export-\d{4}-\d{2}-\d{2}\.json"$/)
    const body = (await res.json()) as Record<string, unknown>
    expect((body.profile as Record<string, unknown>).id).toBe(u.id)
    expect(Array.isArray(body.memberships)).toBe(true)
    expect(Array.isArray(body.events)).toBe(true)
    const events = (await (await api('GET', '/api/user/events', u.token)).json()) as Array<Record<string, unknown>>
    expect(events[0].event_type).toBe('gdpr_data_exported')
  })

  it('the local service-role bearer has no person → 401 on every /api/user route', async () => {
    for (const [m, p] of [['GET', '/api/user/profile'], ['GET', '/api/user/events'], ['POST', '/api/user/login-event'], ['GET', '/api/user/gdpr-export']] as const) {
      expect((await api(m, p, env.SUPABASE_SERVICE_KEY)).status, `${m} ${p}`).toBe(401)
    }
  })
})
