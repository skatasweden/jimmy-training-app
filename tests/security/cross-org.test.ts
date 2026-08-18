import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { PNG_1X1 } from '../helpers/media'

/** Cross-org denial (Definition of Done): a full member of org A must get uniform 403/404 on org B. */
describe('cross-org denial', () => {
  let a: TestUser, b: TestUser, orgA: string, orgB: string, exB: string, exA: string, woB: string, woA: string, rowB: string
  const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
  beforeAll(async () => {
    ;[a, b] = await Promise.all([createTestUser('xa'), createTestUser('xb')])
    orgA = (await createOrgAs(a, 'Org A')).id
    orgB = (await createOrgAs(b, 'Org B')).id
    exB = ((await (await api('POST', `/api/exercises/${orgB}`, b.token, { name: 'B lift' })).json()) as { id: string }).id
    exA = ((await (await api('POST', `/api/exercises/${orgA}`, a.token, { name: 'A lift' })).json()) as { id: string }).id
    // slice 4 — a workout in each org; B's has one row
    const wb = (await (await api('POST', `/api/workouts/${orgB}`, b.token, { name: 'B pass', rows: [{ exercise_id: exB, prescription: P }] })).json()) as { id: string; rows: Array<{ id: string }> }
    woB = wb.id
    rowB = wb.rows[0].id
    woA = ((await (await api('POST', `/api/workouts/${orgA}`, a.token, { name: 'A pass' })).json()) as { id: string }).id
  })
  afterAll(async () => { await deleteOrg(orgA); await deleteOrg(orgB); await deleteTestUser(a.id); await deleteTestUser(b.id) })

  it('owner of A gets 403 {forbidden} on every B route', async () => {
    const probes: Array<['GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', string, unknown?]> = [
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
      // slice 4 — workouts
      ['GET', `/api/workouts/${orgB}`],
      ['POST', `/api/workouts/${orgB}`, { name: 'A plants a workout in B' }],
      ['GET', `/api/workouts/${orgB}/${woB}`],
      ['PATCH', `/api/workouts/${orgB}/${woB}`, { name: 'pwned' }],
      ['PUT', `/api/workouts/${orgB}/${woB}/rows`, { rows: [] }],
      ['DELETE', `/api/workouts/${orgB}/${woB}`],
      ['POST', `/api/workouts/${orgB}/${woB}/duplicate`],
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

  it("an owner of A cannot address B's workout inside A on any verb (G3 bind → 404), nor plant B's exercise / row id in A's rows (400)", async () => {
    const probes: Array<['GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/workouts/${orgA}/${woB}`],
      ['PATCH', `/api/workouts/${orgA}/${woB}`, { name: 'pwned' }],
      ['PUT', `/api/workouts/${orgA}/${woB}/rows`, { rows: [] }],
      ['DELETE', `/api/workouts/${orgA}/${woB}`],
      ['POST', `/api/workouts/${orgA}/${woB}/duplicate`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    // B's exercise id inside A's rows → 400 invalid_exercise (create + replace); nothing written
    const plantCreate = await api('POST', `/api/workouts/${orgA}`, a.token, { name: 'Steal', rows: [{ exercise_id: exB, prescription: P }] })
    expect(plantCreate.status).toBe(400)
    expect(await plantCreate.json()).toEqual({ error: 'invalid_exercise' })
    const plantRows = await api('PUT', `/api/workouts/${orgA}/${woA}/rows`, a.token, { rows: [{ exercise_id: exA, prescription: P }, { exercise_id: exB, prescription: P }] })
    expect(plantRows.status).toBe(400)
    expect(await plantRows.json()).toEqual({ error: 'invalid_exercise' })
    // B's ROW id inside A's workout → 400 invalid_row_id; B's row untouched
    const plantRowId = await api('PUT', `/api/workouts/${orgA}/${woA}/rows`, a.token, { rows: [{ id: rowB, exercise_id: exA, prescription: P }] })
    expect(plantRowId.status).toBe(400)
    expect(await plantRowId.json()).toEqual({ error: 'invalid_row_id' })
    const stillB = (await (await api('GET', `/api/workouts/${orgB}/${woB}`, b.token)).json()) as { name: string; rows: Array<{ id: string; exercise_id: string }> }
    expect(stillB.name).toBe('B pass')
    expect(stillB.rows).toEqual([expect.objectContaining({ id: rowB, exercise_id: exB })])
    const stillA = (await (await api('GET', `/api/workouts/${orgA}/${woA}`, a.token)).json()) as { rows: unknown[] }
    expect(stillA.rows).toEqual([])
    const listA = (await (await api('GET', `/api/workouts/${orgA}`, a.token)).json()) as Array<{ id: string }>
    expect(listA.find((w) => w.id === woB)).toBeUndefined()
  })

  it('a non-existent org id answers exactly like a foreign one (no existence oracle)', async () => {
    const res = await api('GET', '/api/organizations/00000000-0000-0000-0000-000000000000', a.token)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
  })
})
