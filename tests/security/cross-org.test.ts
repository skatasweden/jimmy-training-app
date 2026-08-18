import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { PNG_1X1 } from '../helpers/media'

/** Cross-org denial (Definition of Done): a full member of org A must get uniform 403/404 on org B. */
describe('cross-org denial', () => {
  let a: TestUser, b: TestUser, orgA: string, orgB: string, exB: string
  beforeAll(async () => {
    ;[a, b] = await Promise.all([createTestUser('xa'), createTestUser('xb')])
    orgA = (await createOrgAs(a, 'Org A')).id
    orgB = (await createOrgAs(b, 'Org B')).id
    exB = ((await (await api('POST', `/api/exercises/${orgB}`, b.token, { name: 'B lift' })).json()) as { id: string }).id
  })
  afterAll(async () => { await deleteOrg(orgA); await deleteOrg(orgB); await deleteTestUser(a.id); await deleteTestUser(b.id) })

  it('owner of A gets 403 {forbidden} on every B route', async () => {
    const probes: Array<['GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/organizations/${orgB}`],
      ['GET', `/api/organizations/${orgB}/my-role`],
      ['PATCH', `/api/organizations/${orgB}`, { name: 'pwned' }],
      ['GET', `/api/organizations/${orgB}/members`],
      ['PATCH', `/api/organizations/${orgB}/members/${b.id}`, { role: 'athlete' }],
      ['DELETE', `/api/organizations/${orgB}/members/${b.id}`],
      // slice 3 — the exercise library
      ['GET', `/api/exercises/${orgB}`],
      ['POST', `/api/exercises/${orgB}`, { name: 'A plants an exercise in B' }],
      ['GET', `/api/exercises/${orgB}/${exB}`],
      ['PATCH', `/api/exercises/${orgB}/${exB}`, { name: 'pwned' }],
      ['DELETE', `/api/exercises/${orgB}/${exB}`],
      ['GET', `/api/exercises/${orgB}/${exB}/media-urls`],
      ['DELETE', `/api/exercises/${orgB}/${exB}/media/image`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    }
    const up = await apiUpload(`/api/exercises/${orgB}/${exB}/media/image`, a.token, PNG_1X1)
    expect(up.status).toBe(403)
    // B untouched
    expect(((await (await api('GET', `/api/organizations/${orgB}`, b.token)).json()) as { name: string }).name).toBe('Org B')
  })

  it('an owner of A cannot address B\'s member inside A (G3 bind → 404 uniform)', async () => {
    const r1 = await api('PATCH', `/api/organizations/${orgA}/members/${b.id}`, a.token, { role: 'owner' })
    expect(r1.status).toBe(404)
    expect(await r1.json()).toEqual({ error: 'not_found' })
    const r2 = await api('DELETE', `/api/organizations/${orgA}/members/${b.id}`, a.token)
    expect(r2.status).toBe(404)
    // b still owner of B
    expect(((await (await api('GET', `/api/organizations/${orgB}/my-role`, b.token)).json()) as { role: string }).role).toBe('owner')
  })

  it("an owner of A cannot address B's exercise inside A on any verb (G3 bind → 404 uniform)", async () => {
    const probes: Array<['GET' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/exercises/${orgA}/${exB}`],
      ['PATCH', `/api/exercises/${orgA}/${exB}`, { name: 'pwned' }],
      ['DELETE', `/api/exercises/${orgA}/${exB}`],
      ['GET', `/api/exercises/${orgA}/${exB}/media-urls`],
      ['DELETE', `/api/exercises/${orgA}/${exB}/media/image`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    expect((await apiUpload(`/api/exercises/${orgA}/${exB}/media/image`, a.token, PNG_1X1)).status).toBe(404)
    // B's exercise is untouched
    const still = (await (await api('GET', `/api/exercises/${orgB}/${exB}`, b.token)).json()) as { name: string; media: { image: unknown } }
    expect(still.name).toBe('B lift')
    expect(still.media.image).toBeNull()
    // and A's list never contains it
    const listA = (await (await api('GET', `/api/exercises/${orgA}`, a.token)).json()) as Array<{ id: string }>
    expect(listA.find((e) => e.id === exB)).toBeUndefined()
  })

  it('a non-existent org id answers exactly like a foreign one (no existence oracle)', async () => {
    const res = await api('GET', '/api/organizations/00000000-0000-0000-0000-000000000000', a.token)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
  })
})
