import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { env } from 'cloudflare:test'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

interface FavDto { workout_id: string; created_at: string; workout: { id: string; name: string; exercise_count: number; est_duration_min: number | null } }
const json = async <T,>(res: Response) => (await res.json()) as T
const NIL = '00000000-0000-0000-0000-000000000000'

/**
 * Slice 7b — favourite workouts (docs/ROADMAP.md row 7b): idempotent PUT/DELETE keyed on the
 * workout, the caller's own list with the workout summary, the ad hoc start through slice 7's
 * engine, the DB cross-org guard and the cascade.
 */
describe('favorites', () => {
  let owner: TestUser, alva: TestUser, orgId: string, passA: string, passB: string
  beforeAll(async () => {
    ;[owner, alva] = await Promise.all([createTestUser('fav-own'), createTestUser('fav-alva', 'Alva')])
    orgId = (await createOrgAs(owner, 'Fav Org')).id
    await addMember(orgId, alva.id, 'athlete')
    const ex = await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Fav squat ${EX}` }))
    const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
    passA = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Ben', est_duration_min: 45, rows: [{ exercise_id: ex.id, prescription: P }] }))).id
    passB = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Armar', rows: [] }))).id
  })
  afterAll(async () => { await deleteOrg(orgId); await Promise.all([owner, alva].map((u) => deleteTestUser(u.id))) })

  it('PUT stars (idempotent), mine lists live workouts by name with the summary, DELETE unstars (idempotent); coaches may favourite too', async () => {
    expect(await json(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))).toEqual([])
    const p1 = await api('PUT', `/api/favorites/${orgId}/${passA}`, alva.token)
    expect(p1.status).toBe(200)
    expect(await json(p1)).toEqual({ workout_id: passA, favorite: true })
    expect((await api('PUT', `/api/favorites/${orgId}/${passA}`, alva.token)).status).toBe(200) // idempotent
    expect((await api('PUT', `/api/favorites/${orgId}/${passB}`, alva.token)).status).toBe(200)
    const mine = await json<FavDto[]>(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))
    expect(mine.map((f) => f.workout.name)).toEqual(['Armar', 'Ben'])
    expect(mine[1].workout_id).toBe(passA)
    expect(mine[1].workout.exercise_count).toBe(1)
    expect(mine[1].workout.est_duration_min).toBe(45)
    expect(mine[1].created_at).toBeTruthy()
    const d = await api('DELETE', `/api/favorites/${orgId}/${passB}`, alva.token)
    expect(d.status).toBe(200)
    expect(await json(d)).toEqual({ workout_id: passB, favorite: false })
    expect((await api('DELETE', `/api/favorites/${orgId}/${passB}`, alva.token)).status).toBe(200) // idempotent
    expect((await json<FavDto[]>(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))).map((f) => f.workout_id)).toEqual([passA])
    // the owner's list is THEIR own (empty) — and a coach may star a pass as well
    expect(await json(await api('GET', `/api/favorites/${orgId}/mine`, owner.token))).toEqual([])
    expect((await api('PUT', `/api/favorites/${orgId}/${passA}`, owner.token)).status).toBe(200)
    expect((await json<FavDto[]>(await api('GET', `/api/favorites/${orgId}/mine`, owner.token))).map((f) => f.workout_id)).toEqual([passA])
    // only one row per (org, member, workout) in the DB
    const rows = await admin.from('workout_favorites').select('athlete_user_id').eq('org_id', orgId).eq('workout_id', passA)
    expect(rows.data).toHaveLength(2)
  })

  it('a foreign / missing / malformed / soft-deleted workout is 404; a deleted workout leaves the list; the service bypass has no self (403)', async () => {
    expect((await api('PUT', `/api/favorites/${orgId}/${NIL}`, alva.token)).status).toBe(404)
    expect((await api('DELETE', `/api/favorites/${orgId}/${NIL}`, alva.token)).status).toBe(404)
    expect((await api('PUT', `/api/favorites/${orgId}/not-a-uuid`, alva.token)).status).toBe(404)
    const passC = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Rygg', rows: [] }))).id
    expect((await api('PUT', `/api/favorites/${orgId}/${passC}`, alva.token)).status).toBe(200)
    expect((await api('DELETE', `/api/workouts/${orgId}/${passC}`, owner.token)).status).toBe(204) // soft delete
    expect((await json<FavDto[]>(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))).map((f) => f.workout_id)).not.toContain(passC)
    expect((await api('PUT', `/api/favorites/${orgId}/${passC}`, alva.token)).status).toBe(404)
    expect((await api('DELETE', `/api/favorites/${orgId}/${passC}`, alva.token)).status).toBe(200) // unstar is allowed (cleanup)
    const svc = env.SUPABASE_SERVICE_KEY // the local service-role bearer passes the wall as "owner" but has no self
    expect((await api('GET', `/api/favorites/${orgId}/mine`, svc)).status).toBe(403)
    expect((await api('PUT', `/api/favorites/${orgId}/${passA}`, svc)).status).toBe(403)
    expect((await api('DELETE', `/api/favorites/${orgId}/${passA}`, svc)).status).toBe(403)
  })

  it('programs: a star on your own or a public one (idempotent), listed by name with what the program is; one that is no longer public or was deleted drops out', async () => {
    const outside = (await createOrgAs(owner, 'Fav Utsida')).id
    try {
      const mk = async (org: string, name: string, visibility = 'private') => {
        const id = (await json<{ id: string }>(await api('POST', `/api/programs/${org}`, owner.token, { name, days: [{ workout_id: null }] }))).id
        if (visibility === 'public') expect((await api('PATCH', `/api/programs/${org}/${id}`, owner.token, { visibility })).status).toBe(200)
        return id
      }
      const mine = await mk(orgId, 'Ö mitt eget')
      const pub = await mk(outside, 'Allas', 'public')
      const secret = await mk(outside, 'Hemligt')
      const list = async (token = alva.token) => json<Array<{ program_id: string; created_at: string; own: boolean; program: { id: string; name: string; day_count: number; creator: { org_id: string }; rating: { count: number } } }>>(await api('GET', `/api/favorites/${orgId}/programs`, token))
      const star = (id: string, method: 'PUT' | 'DELETE' = 'PUT') => api(method, `/api/favorites/${orgId}/programs/${id}`, alva.token)
      expect(await list()).toEqual([])
      const p = await star(mine)
      expect(p.status).toBe(200)
      expect(await json(p)).toEqual({ program_id: mine, favorite: true })
      expect((await star(mine)).status).toBe(200) // idempotent
      expect((await star(pub)).status).toBe(200)
      const both = await list()
      expect(both.map((f) => [f.program_id, f.own, f.program.name])).toEqual([[pub, false, 'Allas'], [mine, true, 'Ö mitt eget']])
      expect(both[0].program).toMatchObject({ id: pub, day_count: 1, creator: { org_id: outside }, rating: { count: 0 } })
      expect(both[0].created_at).toBeTruthy()
      expect(await list(owner.token)).toEqual([]) // each person their own
      // not somebody's private program, not one that is missing
      for (const id of [secret, NIL, 'not-a-uuid']) expect((await star(id)).status, id).toBe(404)
      // no longer public → out of the list, and the star can still be removed; public again → back
      expect((await api('PATCH', `/api/programs/${outside}/${pub}`, owner.token, { visibility: 'private' })).status).toBe(200)
      expect((await list()).map((f) => f.program_id)).toEqual([mine])
      expect((await star(pub)).status).toBe(404)
      expect((await api('PATCH', `/api/programs/${outside}/${pub}`, owner.token, { visibility: 'public' })).status).toBe(200)
      expect((await list()).map((f) => f.program_id)).toEqual([pub, mine])
      const d = await star(pub, 'DELETE')
      expect(d.status).toBe(200)
      expect(await json(d)).toEqual({ program_id: pub, favorite: false })
      expect((await star(pub, 'DELETE')).status).toBe(200) // idempotent
      expect((await star('not-a-uuid', 'DELETE')).status).toBe(404)
      expect((await api('DELETE', `/api/programs/${orgId}/${mine}`, owner.token)).status).toBe(204)
      expect(await list()).toEqual([])
      const svc = env.SUPABASE_SERVICE_KEY
      for (const [method, path] of [['GET', ''], ['PUT', `/${pub}`], ['DELETE', `/${pub}`]] as const) expect((await api(method, `/api/favorites/${orgId}/programs${path}`, svc)).status).toBe(403)
    } finally {
      await deleteOrg(outside)
    }
  })

  it('a favourite starts as an ad hoc session (no assignment, no program); the DB guard refuses a cross-org row; the org cascade removes favourites', async () => {
    const s = await api('POST', `/api/sessions/${orgId}`, alva.token, { workout_id: passA })
    expect(s.status).toBe(201)
    const dto = await json<{ id: string; assignment_id: string | null; program: unknown; workout: { id: string } }>(s)
    expect(dto.assignment_id).toBeNull()
    expect(dto.program).toBeNull()
    expect(dto.workout.id).toBe(passA)
    expect((await api('POST', `/api/sessions/${orgId}/${dto.id}/abandon`, alva.token)).status).toBe(200)
    // cross-org guard at the DB (service role, bypassing the server bind)
    const other = (await createOrgAs(owner, 'Fav Other')).id
    const bad = await admin.from('workout_favorites').insert({ org_id: other, athlete_user_id: alva.id, workout_id: passA })
    expect(bad.error?.message).toContain('favorite_workout_org_mismatch')
    await deleteOrg(other)
    // cascade
    const tmp = (await createOrgAs(owner, 'Fav Cascade')).id
    const w = (await json<{ id: string }>(await api('POST', `/api/workouts/${tmp}`, owner.token, { name: 'X', rows: [] }))).id
    expect((await api('PUT', `/api/favorites/${tmp}/${w}`, owner.token)).status).toBe(200)
    await deleteOrg(tmp)
    const left = await admin.from('workout_favorites').select('id').eq('org_id', tmp)
    expect(left.data).toEqual([])
  })
})
