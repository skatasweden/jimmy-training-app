import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, addMember, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * /api/organizations after "one account = one space" (spec 2026-11-22): three reads, and NO way
 * to create, join, rename or manage members of an organization through the API.
 */
describe('/api/organizations', () => {
  let owner: TestUser, athlete: TestUser, outsider: TestUser
  let orgId: string
  beforeAll(async () => {
    ;[owner, athlete, outsider] = await Promise.all([createTestUser('owner', 'Jimmy'), createTestUser('athlete', 'Alva'), createTestUser('outsider', 'Olle')])
    orgId = (await createOrgAs(owner, `Testorg ${crypto.randomUUID().slice(0, 8)}`)).id
    await addMember(orgId, athlete.id, 'athlete')
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, athlete, outsider].map((u) => deleteTestUser(u.id)))
  })

  it('GET / lists the spaces I am in with my role; somebody in none sees an empty list', async () => {
    const mine = (await (await api('GET', '/api/organizations', owner.token)).json()) as Array<{ id: string; role: string }>
    expect(mine.find((o) => o.id === orgId)?.role).toBe('owner')
    expect(await (await api('GET', '/api/organizations', outsider.token)).json()).toEqual([])
  })

  it('GET /:orgId and /my-role answer members and deny everybody else', async () => {
    const org = (await (await api('GET', `/api/organizations/${orgId}`, owner.token)).json()) as { id: string; is_personal: boolean }
    expect(org).toMatchObject({ id: orgId, is_personal: false })
    expect(((await (await api('GET', `/api/organizations/${orgId}/my-role`, athlete.token)).json()) as { role: string }).role).toBe('athlete')
    expect((await api('GET', `/api/organizations/${orgId}`, outsider.token)).status).toBe(403)
    expect((await api('GET', `/api/organizations/${orgId}/my-role`, outsider.token)).status).toBe(403)
  })

  it('there is no route to create, open, join, rename or manage members', async () => {
    expect((await api('POST', '/api/organizations', owner.token, { name: 'Ny' })).status).toBe(404)
    expect((await api('POST', `/api/organizations/${orgId}/join`, outsider.token)).status).toBe(404)
    expect((await api('PATCH', `/api/organizations/${orgId}`, owner.token, { name: 'x' })).status).toBe(404)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token, { role: 'coach' })).status).toBe(404)
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token)).status).toBe(404)
    // "open" and "members" are not routes any more: they fall into /:orgId[/…] and die there.
    expect((await api('GET', '/api/organizations/open', owner.token)).status).toBe(403)
    expect((await api('GET', `/api/organizations/${orgId}/members`, owner.token)).status).toBe(404)
  })
})
