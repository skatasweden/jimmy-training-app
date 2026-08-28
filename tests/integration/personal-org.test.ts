import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * Personal space (spec 2026-08-28 §1): ONE idempotent engine ensurePersonalOrg behind
 * POST /api/user/personal-org. Exactly one live personal org per user; never open; never a
 * second member; is_personal immutable.
 */
describe('personal org', () => {
  let user: TestUser, other: TestUser
  const created: string[] = []

  beforeAll(async () => {
    ;[user, other] = await Promise.all([createTestUser('po-user', 'Pia Personal'), createTestUser('po-other', 'Olle Other')])
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([user, other].map((u) => deleteTestUser(u.id)))
  })

  it('POST /api/user/personal-org creates the org + owner membership once, then is idempotent', async () => {
    const res = await api('POST', '/api/user/personal-org', user.token)
    expect(res.status).toBe(201)
    const body = (await res.json()) as { org: { id: string; is_personal: boolean; join_mode: string; slug: string; name: string }; role: string; created: boolean }
    created.push(body.org.id)
    expect(body.role).toBe('owner')
    expect(body.created).toBe(true)
    expect(body.org.is_personal).toBe(true)
    expect(body.org.join_mode).toBe('invite')
    expect(body.org.slug).toBe(`u-${user.id.replace(/-/g, '')}`)
    expect(body.org.name).toBe('Pia Personal')

    const again = await api('POST', '/api/user/personal-org', user.token)
    expect(again.status).toBe(200)
    const b2 = (await again.json()) as { org: { id: string }; created: boolean }
    expect(b2.created).toBe(false)
    expect(b2.org.id).toBe(body.org.id)

    const { count } = await admin.from('organizations').select('id', { count: 'exact', head: true }).eq('created_by', user.id).eq('is_personal', true).is('deleted_at', null)
    expect(count).toBe(1)
    // audit: org_created logged with is_personal
    const events = (await (await api('GET', '/api/user/events', user.token)).json()) as Array<{ event_type: string; org_id: string; details: Record<string, unknown> }>
    const ev = events.find((e) => e.event_type === 'org_created' && e.org_id === body.org.id)
    expect(ev?.details.is_personal).toBe(true)
  })

  it('the list and detail DTOs expose is_personal; my-role is owner', async () => {
    const list = (await (await api('GET', '/api/organizations', user.token)).json()) as Array<{ id: string; is_personal: boolean; role: string }>
    const mine = list.find((o) => o.is_personal)
    expect(mine).toBeTruthy()
    expect(mine!.role).toBe('owner')
    const org = (await (await api('GET', `/api/organizations/${mine!.id}`, user.token)).json()) as { is_personal: boolean }
    expect(org.is_personal).toBe(true)
  })

  it('a personal org can never be opened: PATCH join_mode → 400 personal_org; direct SQL hits the CHECK', async () => {
    const orgId = created[0]!
    const res = await api('PATCH', `/api/organizations/${orgId}`, user.token, { join_mode: 'open' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('personal_org')
    const { error } = await admin.from('organizations').update({ join_mode: 'open' }).eq('id', orgId)
    expect(error?.message ?? '').toContain('organizations_personal_not_open')
    // renaming stays allowed
    expect((await api('PATCH', `/api/organizations/${orgId}`, user.token, { name: 'Pias rum' })).status).toBe(200)
  })

  it('a personal org never gains a second member: join → 403, direct insert → trigger error', async () => {
    const orgId = created[0]!
    expect((await api('POST', `/api/organizations/${orgId}/join`, other.token)).status).toBe(403)
    const { error } = await admin.from('organization_memberships').insert({ org_id: orgId, user_id: other.id, role: 'athlete' })
    expect(error?.message ?? '').toContain('personal_org_members_locked')
    const { count } = await admin.from('organization_memberships').select('id', { count: 'exact', head: true }).eq('org_id', orgId)
    expect(count).toBe(1)
  })

  it('is_personal is immutable and a personal org is never listed under /open', async () => {
    const orgId = created[0]!
    const { error } = await admin.from('organizations').update({ is_personal: false }).eq('id', orgId)
    expect(error?.message ?? '').toContain('org_is_personal_immutable')
    const open = (await (await api('GET', '/api/organizations/open', other.token)).json()) as Array<{ id: string }>
    expect(open.find((o) => o.id === orgId)).toBeUndefined()
  })

  it('a normal org create is unaffected (is_personal false) and 401 without a token', async () => {
    const res = await api('POST', '/api/organizations', other.token, { name: `Vanlig ${crypto.randomUUID().slice(0, 6)}` })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { org: { id: string; is_personal: boolean } }
    created.push(body.org.id)
    expect(body.org.is_personal).toBe(false)
    expect((await api('POST', '/api/user/personal-org', null)).status).toBe(401)
  })
})
