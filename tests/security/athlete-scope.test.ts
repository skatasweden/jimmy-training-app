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
    expect((await apiUpload(`/api/workouts/${orgId}/${w.id}/cover`, ath1.token, PNG_1X1)).status).toBe(403)
    expect((await api('DELETE', `/api/workouts/${orgId}/${w.id}/cover`, ath1.token)).status).toBe(403)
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
    expect((await apiUpload(`/api/programs/${orgId}/${p.id}/cover`, ath1.token, PNG_1X1)).status).toBe(403)
    expect((await api('DELETE', `/api/programs/${orgId}/${p.id}/cover`, ath1.token)).status).toBe(403)
    const still = (await (await api('GET', `/api/programs/${orgId}/${p.id}`, owner.token)).json()) as { name: string; days: unknown[] }
    expect(still.name).toBe('Scope program')
    expect(still.days).toHaveLength(1)
  })

  it('athlete owns their assignment: self-assign, read/pause/advance own; another athlete\'s row is 404 on every verb; cannot assign others (403) or PATCH (403) (G6, slice 6)', async () => {
    const w = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Scope assign pass' })).json()) as { id: string }
    const p = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Scope assign', days: [{ workout_id: w.id }, { workout_id: w.id }] })).json()) as { id: string; days: Array<{ id: string }> }
    // ath1 follows; ath2 gets a coach assignment
    const mine = await api('POST', `/api/assignments/${orgId}/self`, ath1.token, { program_id: p.id })
    expect(mine.status).toBe(201)
    const a1 = ((await mine.json()) as { id: string; athlete_user_id: string }).id
    const a2 = ((await (await api('POST', `/api/assignments/${orgId}`, owner.token, { program_id: p.id, athlete_user_id: ath2.id })).json()) as { id: string }).id
    // own: read, pause, resume, advance
    expect((await api('GET', `/api/assignments/${orgId}/${a1}`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/assignments/${orgId}/${a1}/pause`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/assignments/${orgId}/${a1}/resume`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/assignments/${orgId}/${a1}/advance`, ath1.token, { program_day_id: p.days[0].id })).status).toBe(200)
    // list + mine show only own rows
    const list = (await (await api('GET', `/api/assignments/${orgId}`, ath1.token)).json()) as Array<{ athlete_user_id: string }>
    expect(list.length).toBeGreaterThan(0)
    expect(list.every((x) => x.athlete_user_id === ath1.id)).toBe(true)
    const mineList = (await (await api('GET', `/api/assignments/${orgId}/mine`, ath1.token)).json()) as Array<{ id: string }>
    expect(mineList.map((x) => x.id)).toEqual([a1])
    // the plan queue: own reads/writes work
    const item1 = ((await (await api('GET', `/api/assignments/${orgId}/${a1}/plan`, ath1.token)).json()) as { next: { id: string } }).next.id
    expect((await api('GET', `/api/assignments/${orgId}/${a1}/plan`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/assignments/${orgId}/${a1}/plan/items/${item1}/skip`, ath1.token, { reason: 'Vila' })).status).toBe(200)
    const item2 = ((await (await api('GET', `/api/assignments/${orgId}/${a2}/plan`, owner.token)).json()) as { next: { id: string } }).next.id
    // ath2's row: does not exist for ath1
    for (const [m, path, body] of [
      ['GET', `/api/assignments/${orgId}/${a2}`],
      ['POST', `/api/assignments/${orgId}/${a2}/pause`],
      ['POST', `/api/assignments/${orgId}/${a2}/complete`],
      ['POST', `/api/assignments/${orgId}/${a2}/cancel`],
      ['POST', `/api/assignments/${orgId}/${a2}/advance`, { program_day_id: p.days[0].id }],
      // the plan queue
      ['GET', `/api/assignments/${orgId}/${a2}/plan`],
      ['POST', `/api/assignments/${orgId}/${a2}/plan/reorder`, { item_ids: [item2], plan_version: 1 }],
      ['POST', `/api/assignments/${orgId}/${a2}/plan/items`, { workout_id: w.id }],
      ['POST', `/api/assignments/${orgId}/${a2}/plan/items/${item2}/skip`],
      ['POST', `/api/assignments/${orgId}/${a2}/plan/items/${item2}/done`],
      ['POST', `/api/assignments/${orgId}/${a2}/plan/items/${item2}/move`, { scheduled_date: '2026-08-26' }],
      ['DELETE', `/api/assignments/${orgId}/${a2}/plan/items/${item2}`],
    ] as Array<['GET' | 'POST' | 'DELETE', string, unknown?]>) {
      const res = await api(m, path, ath1.token, body)
      expect(res.status, `${m} ${path}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    expect((await api('GET', `/api/assignments/${orgId}?athlete_user_id=${ath2.id}`, ath1.token)).status).toBe(404)
    // skipped-history read: ath1 asking for ath2's skips → 404 (requireSelfOrCoach-equivalent on the query param)
    expect((await api('GET', `/api/assignments/${orgId}/skipped?athlete_user_id=${ath2.id}`, ath1.token)).status).toBe(404)
    // role gates: assign others / PATCH are coach verbs
    expect((await api('POST', `/api/assignments/${orgId}`, ath1.token, { program_id: p.id, athlete_user_id: ath2.id })).status).toBe(403)
    expect((await api('POST', `/api/assignments/${orgId}`, ath1.token, { program_id: p.id, athlete_user_id: ath1.id })).status).toBe(403)
    expect((await api('PATCH', `/api/assignments/${orgId}/${a1}`, ath1.token, { notes: 'x' })).status).toBe(403)
    expect((await api('PATCH', `/api/assignments/${orgId}/${a2}`, ath1.token, { notes: 'x' })).status).toBe(403)
    // ath2's row untouched
    const still = (await (await api('GET', `/api/assignments/${orgId}/${a2}`, ath2.token)).json()) as { status: string }
    expect(still.status).toBe('active')
  })

  it('athlete owns their session: start/log/complete own; another athlete\'s session is 404 on every verb; the coach reads but cannot write (403) (G6, slice 7)', async () => {
    const w = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Scope session pass', rows: [] })).json()) as { id: string }
    // ath1 + ath2 each start an ad hoc session
    const s1 = (await (await api('POST', `/api/sessions/${orgId}`, ath1.token, { workout_id: w.id })).json()) as { id: string; athlete_user_id: string }
    expect(s1.athlete_user_id).toBe(ath1.id)
    const s2 = ((await (await api('POST', `/api/sessions/${orgId}`, ath2.token, { workout_id: w.id })).json()) as { id: string }).id
    // own: read, list = own only, mine
    expect((await api('GET', `/api/sessions/${orgId}/${s1.id}`, ath1.token)).status).toBe(200)
    const list = (await (await api('GET', `/api/sessions/${orgId}`, ath1.token)).json()) as Array<{ athlete_user_id: string }>
    expect(list.length).toBeGreaterThan(0)
    expect(list.every((x) => x.athlete_user_id === ath1.id)).toBe(true)
    expect((await api('GET', `/api/sessions/${orgId}?athlete_user_id=${ath2.id}`, ath1.token)).status).toBe(404)
    // ath2's session: does not exist for ath1
    for (const [m, path, body] of [
      ['GET', `/api/sessions/${orgId}/${s2}`],
      ['PUT', `/api/sessions/${orgId}/${s2}/rows/0`, { outcome: 'done' }],
      ['POST', `/api/sessions/${orgId}/${s2}/complete`, {}],
      ['POST', `/api/sessions/${orgId}/${s2}/abandon`],
      ['POST', `/api/sessions/${orgId}/${s2}/correct`],
    ] as Array<['GET' | 'POST' | 'PUT', string, unknown?]>) {
      const res = await api(m, path, ath1.token, body)
      expect(res.status, `${m} ${path}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    // the coach reads both, writes neither
    expect((await api('GET', `/api/sessions/${orgId}/${s1.id}`, owner.token)).status).toBe(200)
    expect((await api('GET', `/api/sessions/${orgId}/${s2}`, owner.token)).status).toBe(200)
    for (const [m, path, body] of [
      ['PUT', `/api/sessions/${orgId}/${s2}/rows/0`, { outcome: 'done' }],
      ['POST', `/api/sessions/${orgId}/${s2}/complete`, {}],
      ['POST', `/api/sessions/${orgId}/${s2}/abandon`],
      ['POST', `/api/sessions/${orgId}/${s2}/correct`],
    ] as Array<['POST' | 'PUT', string, unknown?]>) {
      const res = await api(m, path, owner.token, body)
      expect(res.status, `${m} ${path}`).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    }
    // ath2's session untouched; both clean up their own
    const still = (await (await api('GET', `/api/sessions/${orgId}/${s2}`, ath2.token)).json()) as { status: string }
    expect(still.status).toBe('in_progress')
    expect((await api('POST', `/api/sessions/${orgId}/${s1.id}/abandon`, ath1.token)).status).toBe(200)
    expect((await api('POST', `/api/sessions/${orgId}/${s2}/abandon`, ath2.token)).status).toBe(200)
  })

  it("favourites are the member's own: X stars a pass, Y's list is empty, Y's DELETE never touches X's row (G6, slice 7b)", async () => {
    const w = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Scope fav pass', rows: [] })).json()) as { id: string }
    expect((await api('PUT', `/api/favorites/${orgId}/${w.id}`, ath1.token)).status).toBe(200)
    const y = (await (await api('GET', `/api/favorites/${orgId}/mine`, ath2.token)).json()) as Array<{ workout_id: string }>
    expect(y.map((f) => f.workout_id)).not.toContain(w.id)
    expect((await api('DELETE', `/api/favorites/${orgId}/${w.id}`, ath2.token)).status).toBe(200) // idempotent no-op on Y's own (absent) row
    const x = (await (await api('GET', `/api/favorites/${orgId}/mine`, ath1.token)).json()) as Array<{ workout_id: string }>
    expect(x.map((f) => f.workout_id)).toContain(w.id)
    // the coach's list is the coach's own — never another member's
    expect(((await (await api('GET', `/api/favorites/${orgId}/mine`, owner.token)).json()) as Array<{ workout_id: string }>).map((f) => f.workout_id)).not.toContain(w.id)
  })

  it('athlete cannot remove another athlete (403) but may leave (204)', async () => {
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${ath2.id}`, ath1.token)).status).toBe(403)
    expect(((await (await api('GET', `/api/organizations/${orgId}/my-role`, ath2.token)).json()) as { role: string }).role).toBe('athlete')
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${ath1.id}`, ath1.token)).status).toBe(204)
    expect((await api('GET', `/api/organizations/${orgId}`, ath1.token)).status).toBe(403)
  })
})
