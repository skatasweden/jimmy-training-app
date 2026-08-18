import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, apiUpload, addMember, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { PNG_1X1 } from '../helpers/media'

/** G4/G6 inside the tenant: an athlete cannot reach coach actions or read other members. */
describe('athlete scope', () => {
  let owner: TestUser, ath1: TestUser, ath2: TestUser, orgId: string
  beforeAll(async () => {
    ;[owner, ath1, ath2] = await Promise.all([createTestUser('own'), createTestUser('ath1'), createTestUser('ath2')])
    orgId = (await createOrgAs(owner, 'Scope Org')).id
    await addMember(orgId, ath1.id, 'athlete')
    await addMember(orgId, ath2.id, 'athlete')
  })
  afterAll(async () => { await deleteOrg(orgId); await Promise.all([owner, ath1, ath2].map((u) => deleteTestUser(u.id))) })

  it('athlete reads the org + own role but not the member list, cannot rename, cannot change roles', async () => {
    expect((await api('GET', `/api/organizations/${orgId}`, ath1.token)).status).toBe(200)
    expect(((await (await api('GET', `/api/organizations/${orgId}/my-role`, ath1.token)).json()) as { role: string }).role).toBe('athlete')
    expect((await api('GET', `/api/organizations/${orgId}/members`, ath1.token)).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}`, ath1.token, { name: 'x' })).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${ath1.id}`, ath1.token, { role: 'owner' })).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${ath2.id}`, ath1.token, { role: 'coach' })).status).toBe(403)
  })

  it('athlete reads the exercise catalog but cannot create / edit / delete / upload (G4, slice 3)', async () => {
    const ex = (await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: 'Scope lift' })).json()) as { id: string }
    expect((await api('GET', `/api/exercises/${orgId}`, ath1.token)).status).toBe(200)
    expect((await api('GET', `/api/exercises/${orgId}/${ex.id}`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/exercises/${orgId}`, ath1.token, { name: 'Mine' })).status).toBe(403)
    expect((await api('PATCH', `/api/exercises/${orgId}/${ex.id}`, ath1.token, { name: 'Renamed' })).status).toBe(403)
    expect((await api('DELETE', `/api/exercises/${orgId}/${ex.id}`, ath1.token)).status).toBe(403)
    expect((await apiUpload(`/api/exercises/${orgId}/${ex.id}/media/image`, ath1.token, PNG_1X1)).status).toBe(403)
    expect((await api('DELETE', `/api/exercises/${orgId}/${ex.id}/media/image`, ath1.token)).status).toBe(403)
    expect(((await (await api('GET', `/api/exercises/${orgId}/${ex.id}`, owner.token)).json()) as { name: string }).name).toBe('Scope lift')
  })

  it('athlete reads workouts but cannot create / patch / replace rows / delete / duplicate (G4, slice 4)', async () => {
    const ex = (await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: 'Scope row lift' })).json()) as { id: string }
    const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
    const w = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Scope pass', rows: [{ exercise_id: ex.id, prescription: P }] })).json()) as { id: string }
    expect((await api('GET', `/api/workouts/${orgId}`, ath1.token)).status).toBe(200)
    expect((await api('GET', `/api/workouts/${orgId}/${w.id}`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/workouts/${orgId}`, ath1.token, { name: 'Mitt pass' })).status).toBe(403)
    expect((await api('PATCH', `/api/workouts/${orgId}/${w.id}`, ath1.token, { name: 'Renamed' })).status).toBe(403)
    expect((await api('PUT', `/api/workouts/${orgId}/${w.id}/rows`, ath1.token, { rows: [] })).status).toBe(403)
    expect((await api('DELETE', `/api/workouts/${orgId}/${w.id}`, ath1.token)).status).toBe(403)
    expect((await api('POST', `/api/workouts/${orgId}/${w.id}/duplicate`, ath1.token)).status).toBe(403)
    const still = (await (await api('GET', `/api/workouts/${orgId}/${w.id}`, owner.token)).json()) as { name: string; rows: unknown[] }
    expect(still.name).toBe('Scope pass')
    expect(still.rows).toHaveLength(1)
  })

  it('athlete reads programs but cannot create / patch / replace days / delete / duplicate (G4, slice 5)', async () => {
    const w = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Scope program pass' })).json()) as { id: string }
    const p = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Scope program', days: [{ workout_id: w.id }] })).json()) as { id: string }
    expect((await api('GET', `/api/programs/${orgId}`, ath1.token)).status).toBe(200)
    expect((await api('GET', `/api/programs/${orgId}/${p.id}`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/programs/${orgId}`, ath1.token, { name: 'Mitt program' })).status).toBe(403)
    expect((await api('PATCH', `/api/programs/${orgId}/${p.id}`, ath1.token, { name: 'Renamed' })).status).toBe(403)
    expect((await api('PUT', `/api/programs/${orgId}/${p.id}/days`, ath1.token, { days: [] })).status).toBe(403)
    expect((await api('DELETE', `/api/programs/${orgId}/${p.id}`, ath1.token)).status).toBe(403)
    expect((await api('POST', `/api/programs/${orgId}/${p.id}/duplicate`, ath1.token)).status).toBe(403)
    const still = (await (await api('GET', `/api/programs/${orgId}/${p.id}`, owner.token)).json()) as { name: string; days: unknown[] }
    expect(still.name).toBe('Scope program')
    expect(still.days).toHaveLength(1)
  })

  it('athlete cannot remove another athlete (403) but may leave (204)', async () => {
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${ath2.id}`, ath1.token)).status).toBe(403)
    expect(((await (await api('GET', `/api/organizations/${orgId}/my-role`, ath2.token)).json()) as { role: string }).role).toBe('athlete')
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${ath1.id}`, ath1.token)).status).toBe(204)
    expect((await api('GET', `/api/organizations/${orgId}`, ath1.token)).status).toBe(403)
  })
})
