import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

type S = {
  id: string; status: string; started_at: string; assignment_id: string | null; plan_item_id: string | null; is_test: boolean
  logs: unknown[]; row_order: number[]; day: { plan_item_id: string | null; label: string | null } | null; program: { id: string } | null
  snapshot: { rows: Array<{ exercise_id: string; prescription: { sets: Array<{ reps: number }> } }> }
  coach: { steps: Array<{ guide: { kg: number } | null }> }
}
type Plan = { next: { id: string } | null; finished: Array<{ session_id: string | null }> }
const json = async <T>(r: Response) => (await r.json()) as T

/** "Starta om passet" (spec 2026-12-23 supersets §D): the open session is thrown away and the same workout starts again. */
describe('sessions: restart', () => {
  let me: TestUser
  let space: string, squat: string, bench: string, workoutId: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const base = () => `/api/sessions/${space}`
  const pct = (reps: number) => ({ reps, load: { kind: 'percent_rm', value: 80 } })
  const restart = (id: string) => api('POST', `${base()}/${id}/restart`, me.token)
  const discard = (id: string) => api('POST', `${base()}/${id}/discard`, me.token)
  const start = async (body: unknown): Promise<S> => {
    const r = await api('POST', base(), me.token, body)
    expect(r.status).toBe(201)
    return json<S>(r)
  }

  beforeAll(async () => {
    me = await createTestUser('restart')
    space = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', me.token))).org.id
    const ex = async (name: string) => (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, me.token, { name: `${name} ${stamp}`, load_type: 'weight' }))).id
    squat = await ex('Knäböj')
    bench = await ex('Bänk')
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, me.token, {
      name: 'Styrka', rows: [{ exercise_id: squat, prescription: { sets: [pct(5), pct(5)], rest_s: 60 } }, { exercise_id: bench, prescription: { sets: [{ reps: 5, load: { kind: 'free' } }], rest_s: 60 } }],
    }))).id
  })
  afterAll(async () => { await deleteOrg(space); await deleteTestUser(me.id) })

  it('starts the same plan item from the beginning; the old session is thrown away like a discard; finishing the new one ticks the plan', async () => {
    const program = await json<{ id: string }>(await api('POST', `/api/programs/${space}`, me.token, { name: `Prog ${stamp}`, days: [{ workout_id: workoutId, label: 'Dag 1' }, { workout_id: workoutId }] }))
    const assignment = await json<{ id: string }>(await api('POST', `/api/assignments/${space}`, me.token, { program_id: program.id, athlete_user_id: me.id }))
    const plan = async () => json<Plan>(await api('GET', `/api/assignments/${space}/${assignment.id}/plan`, me.token))
    const old = await start({ assignment_id: assignment.id, plan_item_id: (await plan()).next!.id })
    await admin.from('workout_sessions').update({ is_test: true, started_at: '2026-12-01T10:00:00Z' }).eq('id', old.id)
    await api('PUT', `${base()}/${old.id}/rows/0/sets/1`, me.token, { reps: 5, weight_kg: 80 })
    await api('PUT', `${base()}/${old.id}/order`, me.token, { order: [1, 0] })
    await api('PUT', `${base()}/${old.id}/rows/1/exercise`, me.token, { exercise_id: squat })

    const r = await restart(old.id)
    expect(r.status).toBe(201)
    const s = await json<S>(r)
    expect(s.id).not.toBe(old.id)
    expect(s).toMatchObject({ status: 'in_progress', logs: [], row_order: [0, 1], is_test: true, assignment_id: assignment.id, plan_item_id: old.plan_item_id, day: old.day, program: old.program })
    expect(s.snapshot.rows.map((x) => x.exercise_id)).toEqual([squat, bench])
    expect(Date.now() - Date.parse(s.started_at)).toBeLessThan(60_000)

    expect((await api('GET', `${base()}/${old.id}`, me.token)).status).toBe(404)
    expect((await json<Array<{ id: string; status: string }>>(await api('GET', `${base()}/deleted`, me.token))).find((d) => d.id === old.id)?.status).toBe('abandoned')

    expect((await api('POST', `${base()}/${s.id}/complete`, me.token, {})).status).toBe(200)
    expect((await plan()).finished.map((i) => i.session_id)).toEqual([s.id])
  })

  it('takes the workout as it is now, with the kilos of today; a deleted workout starts again as it was', async () => {
    const w = await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, me.token, { name: 'Ändras', rows: [{ exercise_id: squat, prescription: { sets: [pct(5)], rest_s: 60 } }] }))
    const first = await start({ workout_id: w.id })
    expect(first.coach.steps[0].guide).toBeNull()
    expect((await api('PUT', `/api/workouts/${space}/${w.id}/rows`, me.token, { rows: [{ exercise_id: squat, prescription: { sets: [pct(3), pct(3)], rest_s: 60 } }] })).status).toBe(200)
    expect((await api('PUT', `/api/abilities/${space}/exercises/${squat}`, me.token, { one_rm_kg: 100 })).status).toBe(200)
    const second = await json<S>(await restart(first.id))
    expect(second.snapshot.rows[0].prescription.sets.map((x) => x.reps)).toEqual([3, 3])
    expect(second.coach.steps.map((x) => x.guide?.kg)).toEqual([80, 80])

    expect((await api('DELETE', `/api/workouts/${space}/${w.id}`, me.token)).status).toBe(204)
    const third = await restart(second.id)
    expect(third.status).toBe(201)
    const t = await json<S>(third)
    expect(t.snapshot.rows[0].prescription.sets.map((x) => x.reps)).toEqual([3, 3])
    expect((await discard(t.id)).status).toBe(200)
  })

  it('refuses a session that is not in progress, a correction, and somebody else', async () => {
    const s = await start({ workout_id: workoutId })
    const other = await createTestUser('restart-other')
    expect((await api('POST', `${base()}/${s.id}/restart`, other.token)).status).toBe(403)
    await deleteTestUser(other.id)
    expect((await api('POST', `${base()}/${s.id}/complete`, me.token, {})).status).toBe(200)
    const done = await restart(s.id)
    expect(done.status).toBe(409)
    expect(await json(done)).toMatchObject({ error: 'not_in_progress' })
    const corr = await json<S>(await api('POST', `${base()}/${s.id}/correct`, me.token))
    const no = await restart(corr.id)
    expect(no.status).toBe(409)
    expect(await json(no)).toMatchObject({ error: 'is_correction' })
    expect((await discard(corr.id)).status).toBe(200)
    expect((await restart(corr.id)).status).toBe(404)
    expect((await restart(crypto.randomUUID())).status).toBe(404)
  })
})
