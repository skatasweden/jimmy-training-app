import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { env } from 'cloudflare:test'
import { admin, api, addMember, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

describe('/api/organizations', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let orgId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 8)
  const baseName = `Testorg ${stamp}`
  const baseSlug = `testorg-${stamp}`
  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('owner', 'Jimmy'), createTestUser('coach', 'Coach C'), createTestUser('athlete', 'Alva')])
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('POST creates the org with an owner membership atomically and logs org_created', async () => {
    const res = await api('POST', '/api/organizations', owner.token, { name: `  ${baseName} ` })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { org: { id: string; name: string; slug: string }; role: string }
    expect(body.role).toBe('owner')
    expect(body.org.name).toBe(baseName)
    expect(body.org.slug).toBe(baseSlug)
    orgId = body.org.id
    created.push(orgId)
    const role = (await (await api('GET', `/api/organizations/${orgId}/my-role`, owner.token)).json()) as { role: string }
    expect(role.role).toBe('owner')
    const events = (await (await api('GET', '/api/user/events', owner.token)).json()) as Array<{ event_type: string; org_id: string }>
    expect(events.find((e) => e.event_type === 'org_created')?.org_id).toBe(orgId)
  })

  it('a second org with the same name gets a suffixed unique slug', async () => {
    const second = await createOrgAs(owner, baseName)
    created.push(second.id)
    expect(second.slug).toMatch(new RegExp(`^${baseSlug}-[0-9a-f]{4}$`))
  })

  it('POST validates the name (empty / too long / missing → 400)', async () => {
    expect((await api('POST', '/api/organizations', owner.token, { name: '   ' })).status).toBe(400)
    expect((await api('POST', '/api/organizations', owner.token, { name: 'x'.repeat(81) })).status).toBe(400)
    expect((await api('POST', '/api/organizations', owner.token, {})).status).toBe(400)
  })

  it('GET / lists my orgs with my role; a non-member sees an empty list', async () => {
    const mine = (await (await api('GET', '/api/organizations', owner.token)).json()) as Array<{ id: string; role: string; name: string }>
    expect(mine.map((o) => o.id)).toContain(orgId)
    expect(mine.find((o) => o.id === orgId)?.role).toBe('owner')
    expect(await (await api('GET', '/api/organizations', athlete.token)).json()).toEqual([])
  })

  it('PATCH /:orgId updates name only (slug/created_by ignored — G5) and logs org_updated', async () => {
    const res = await api('PATCH', `/api/organizations/${orgId}`, owner.token, { name: `${baseName} AB`, slug: 'hacked', created_by: athlete.id })
    expect(res.status).toBe(200)
    const org = (await res.json()) as { name: string; slug: string; created_by: string }
    expect(org.name).toBe(`${baseName} AB`)
    expect(org.slug).toBe(baseSlug)
    expect(org.created_by).toBe(owner.id)
    expect((await api('PATCH', `/api/organizations/${orgId}`, owner.token, { slug: 'x' })).status).toBe(400)
  })

  it('members: owner/coach can list with display names; athlete cannot (D6)', async () => {
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, athlete.id, 'athlete')
    const list = (await (await api('GET', `/api/organizations/${orgId}/members`, coach.token)).json()) as Array<{ user_id: string; role: string; display_name: string; email: string }>
    expect(list.map((m) => m.role).sort()).toEqual(['athlete', 'coach', 'owner'])
    expect(list.find((m) => m.user_id === athlete.id)?.display_name).toBe('Alva')
    expect((await api('GET', `/api/organizations/${orgId}/members`, athlete.token)).status).toBe(403)
  })

  it('a coach cannot rename the org (G4 — owner only)', async () => {
    expect((await api('PATCH', `/api/organizations/${orgId}`, coach.token, { name: 'Coach Renamed It' })).status).toBe(403)
  })

  it('the owner lists members and sees their own owner row', async () => {
    const res = await api('GET', `/api/organizations/${orgId}/members`, owner.token)
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{ user_id: string; role: string }>
    expect(list.find((m) => m.user_id === owner.id)?.role).toBe('owner')
  })

  it('role change: owner only; invalid role 400; unknown member 404; logs membership_updated', async () => {
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, coach.token, { role: 'coach' })).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token, { role: 'boss' })).status).toBe(400)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/00000000-0000-0000-0000-000000000000`, owner.token, { role: 'coach' })).status).toBe(404)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token, { role: 'coach' })).status).toBe(200)
    const role = (await (await api('GET', `/api/organizations/${orgId}/my-role`, athlete.token)).json()) as { role: string }
    expect(role.role).toBe('coach')
    const events = (await (await api('GET', '/api/user/events', athlete.token)).json()) as Array<{ event_type: string; details: Record<string, string> }>
    const ev = events.find((e) => e.event_type === 'membership_updated')
    expect(ev?.details).toEqual({ old_role: 'athlete', new_role: 'coach' })
    // back to athlete for the scope tests
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token, { role: 'athlete' })).status).toBe(200)
  })

  it('last-owner guard: the only owner can neither demote themself nor leave (409)', async () => {
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${owner.id}`, owner.token, { role: 'coach' })).status).toBe(409)
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${owner.id}`, owner.token)).status).toBe(409)
    // promote the coach to owner → the original owner may now step down
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${coach.id}`, owner.token, { role: 'owner' })).status).toBe(200)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${owner.id}`, owner.token, { role: 'coach' })).status).toBe(200)
    // restore
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${owner.id}`, coach.token, { role: 'owner' })).status).toBe(200)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${coach.id}`, owner.token, { role: 'coach' })).status).toBe(200)
  })

  it('remove: owner removes the athlete → 204, membership gone, sessions revoked (refresh fails)', async () => {
    const res = await api('DELETE', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token)
    expect(res.status).toBe(204)
    // revoke_user_sessions kills the session → GoTrue rejects the old access token → uniform 401
    expect((await api('GET', `/api/organizations/${orgId}`, athlete.token)).status).toBe(401)
    const fresh = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const refreshed = await fresh.auth.refreshSession({ refresh_token: athlete.refreshToken })
    expect(refreshed.error).toBeTruthy()
    // The event lives on the REMOVED user's timeline (performed_by = owner); their session is gone, so read it with the service role.
    const { data: removedEvents } = await admin
      .from('user_events')
      .select('event_type, performed_by, details')
      .eq('user_id', athlete.id)
      .eq('event_type', 'membership_removed')
    expect(removedEvents?.length).toBe(1)
    expect(removedEvents?.[0].performed_by).toBe(owner.id)
    expect(removedEvents?.[0].details).toEqual({ role: 'athlete', left: false })
  })

  it('leave: a coach removes themself → 204 and no longer sees the org', async () => {
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${coach.id}`, coach.token)).status).toBe(204)
    expect((await api('GET', `/api/organizations/${orgId}/my-role`, coach.token)).status).toBe(403)
  })
})
