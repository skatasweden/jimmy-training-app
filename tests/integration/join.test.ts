import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * Slice 2 — open organization + "Följ" (docs/ROADMAP.md row 2):
 *   organizations.join_mode ('invite' | 'open', default 'invite'), owner toggles it via PATCH,
 *   GET /api/organizations/open lists open orgs the caller is NOT in,
 *   POST /api/organizations/:orgId/join → athlete membership through the ONE addMembership() engine.
 */
describe('open organization + join', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let openOrgId: string
  let closedOrgId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 8)

  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('owner', 'Jimmy'), createTestUser('coach', 'Coach C'), createTestUser('athlete', 'Alva')])
    openOrgId = (await createOrgAs(owner, `Öppen ${stamp}`)).id
    closedOrgId = (await createOrgAs(owner, `Stängd ${stamp}`)).id
    created.push(openOrgId, closedOrgId)
    // the coach is a member of the open org (invite path — service-role seam) so join_mode gating can be tested per role
    await admin.from('organization_memberships').insert({ org_id: openOrgId, user_id: coach.id, role: 'coach' })
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('a new org is invite-only by default and exposes join_mode', async () => {
    const org = (await (await api('GET', `/api/organizations/${openOrgId}`, owner.token)).json()) as { join_mode: string }
    expect(org.join_mode).toBe('invite')
  })

  it('join on an invite-only org is denied fail-closed (403) and creates no membership', async () => {
    expect((await api('POST', `/api/organizations/${openOrgId}/join`, athlete.token)).status).toBe(403)
    expect((await api('GET', `/api/organizations/${openOrgId}/my-role`, athlete.token)).status).toBe(403)
  })

  it('PATCH join_mode: owner may open the org; coach 403; invalid value 400; logs org_updated', async () => {
    expect((await api('PATCH', `/api/organizations/${openOrgId}`, coach.token, { join_mode: 'open' })).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${openOrgId}`, owner.token, { join_mode: 'public' })).status).toBe(400)
    const res = await api('PATCH', `/api/organizations/${openOrgId}`, owner.token, { join_mode: 'open' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { join_mode: string }).join_mode).toBe('open')
    const events = (await (await api('GET', '/api/user/events', owner.token)).json()) as Array<{ event_type: string; org_id: string; details: Record<string, unknown> }>
    const ev = events.find((e) => e.event_type === 'org_updated' && e.org_id === openOrgId)
    expect(ev?.details).toEqual({ join_mode: { old: 'invite', new: 'open' } })
  })

  it('GET /open lists open orgs I am NOT in (id/name/slug only); members and closed orgs are excluded', async () => {
    const forAthlete = (await (await api('GET', '/api/organizations/open', athlete.token)).json()) as Array<Record<string, unknown>>
    const hit = forAthlete.find((o) => o.id === openOrgId)
    expect(hit).toBeTruthy()
    expect(Object.keys(hit!).sort()).toEqual(['id', 'name', 'slug'])
    expect(forAthlete.find((o) => o.id === closedOrgId)).toBeUndefined()
    // the owner is already a member → the open org is not offered to them
    const forOwner = (await (await api('GET', '/api/organizations/open', owner.token)).json()) as Array<{ id: string }>
    expect(forOwner.find((o) => o.id === openOrgId)).toBeUndefined()
    expect((await api('GET', '/api/organizations/open', null)).status).toBe(401)
  })

  it('POST join on an open org → 201, athlete membership, membership_joined event; the athlete lands in the org', async () => {
    const res = await api('POST', `/api/organizations/${openOrgId}/join`, athlete.token)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ org_id: openOrgId, role: 'athlete', created: true })
    const role = (await (await api('GET', `/api/organizations/${openOrgId}/my-role`, athlete.token)).json()) as { role: string }
    expect(role.role).toBe('athlete')
    const events = (await (await api('GET', '/api/user/events', athlete.token)).json()) as Array<{ event_type: string; org_id: string; performed_by_display_name: string | null; details: Record<string, unknown> }>
    const ev = events.find((e) => e.event_type === 'membership_joined')
    expect(ev?.org_id).toBe(openOrgId)
    expect(ev?.details).toEqual({ role: 'athlete', source: 'join' })
    // and the org no longer shows up as joinable
    const open = (await (await api('GET', '/api/organizations/open', athlete.token)).json()) as Array<{ id: string }>
    expect(open.find((o) => o.id === openOrgId)).toBeUndefined()
  })

  it('re-join is idempotent: 200, still exactly one membership row, role unchanged', async () => {
    const res = await api('POST', `/api/organizations/${openOrgId}/join`, athlete.token)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ org_id: openOrgId, role: 'athlete', created: false })
    const { count } = await admin.from('organization_memberships').select('id', { count: 'exact', head: true }).eq('org_id', openOrgId).eq('user_id', athlete.id)
    expect(count).toBe(1)
    // a coach who "joins" their own open org keeps their coach role (no downgrade)
    const coachRes = await api('POST', `/api/organizations/${openOrgId}/join`, coach.token)
    expect(coachRes.status).toBe(200)
    expect(((await coachRes.json()) as { role: string }).role).toBe('coach')
  })

  it('after joining, the athlete reads the org but still cannot list members (D6 holds)', async () => {
    expect((await api('GET', `/api/organizations/${openOrgId}`, athlete.token)).status).toBe(200)
    expect((await api('GET', `/api/organizations/${openOrgId}/members`, athlete.token)).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${openOrgId}`, athlete.token, { name: 'Alva tar över' })).status).toBe(403)
  })

  it('join on an unknown or soft-deleted org → uniform 404; unauthenticated → 401', async () => {
    expect((await api('POST', '/api/organizations/00000000-0000-0000-0000-000000000000/join', athlete.token)).status).toBe(404)
    expect((await api('POST', `/api/organizations/${openOrgId}/join`, null)).status).toBe(401)
    const ghost = await createOrgAs(owner, `Spöke ${stamp}`)
    created.push(ghost.id)
    await admin.from('organizations').update({ join_mode: 'open', deleted_at: new Date().toISOString() }).eq('id', ghost.id)
    expect((await api('POST', `/api/organizations/${ghost.id}/join`, athlete.token)).status).toBe(404)
    const open = (await (await api('GET', '/api/organizations/open', athlete.token)).json()) as Array<{ id: string }>
    expect(open.find((o) => o.id === ghost.id)).toBeUndefined()
  })

  it('closing the org again (join_mode=invite) stops new joins but keeps existing members', async () => {
    expect((await api('PATCH', `/api/organizations/${openOrgId}`, owner.token, { join_mode: 'invite' })).status).toBe(200)
    const late = await createTestUser('late', 'Sen')
    try {
      expect((await api('POST', `/api/organizations/${openOrgId}/join`, late.token)).status).toBe(403)
    } finally {
      await deleteTestUser(late.id)
    }
    const role = (await (await api('GET', `/api/organizations/${openOrgId}/my-role`, athlete.token)).json()) as { role: string }
    expect(role.role).toBe('athlete')
  })
})
