import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const STAMP = crypto.randomUUID().slice(0, 6)
const json = async <T,>(res: Response) => (await res.json()) as T

interface Step { index: number; position: number; set_number: number; work_s: number | null; rest_after_s: number | null; group: string | null; round: number | null }
interface Coach { steps: Step[]; totals: { steps: number; timed_steps: number; work_s: number; rest_s: number }; warnings: Array<{ code: string; position: number }> }
interface Log { position: number; set_number: number; outcome: string; reps: number | null; weight_kg: number | null; time_s: number | null }
interface Session {
  id: string; status: string; logs: Log[]; coach: Coach
  progress: Array<{ position: number; sets_planned: number; sets_logged: number; outcome: string | null }>
  summary: { rows_total: number; rows_logged: number; done: number; adjusted: number; skipped: number }
}

/**
 * The digital coach: a workout answers its coach script (steps + clocks + warnings), a session
 * carries the script of its snapshot, and sets are logged one at a time.
 */
describe('coach script + logging one set at a time', () => {
  let user: TestUser
  let orgId: string
  let squat: string, run: string
  let workoutId: string
  let sessionId: string
  const base = () => `/api/sessions/${orgId}/${sessionId}`

  beforeAll(async () => {
    user = await createTestUser('coach-sets', 'Alva')
    orgId = (await createOrgAs(user, `Coach ${STAMP}`)).id
    squat = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, user.token, { name: `Knäböj ${STAMP}`, load_type: 'weight' }))).id
    run = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, user.token, { name: `Löpning ${STAMP}`, load_type: 'time' }))).id
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await deleteTestUser(user.id)
  })

  it('a workout answers its coach script on write and read: timed work, rests, totals — and warnings when the clocks are missing', async () => {
    const created = await api('POST', `/api/workouts/${orgId}`, user.token, {
      name: 'Ben + intervaller',
      rows: [
        { exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 85 } }], rest_s: 120 } },
        { exercise_id: run, prescription: { sets: [{ time_s: 240, load: { kind: 'free' } }, { time_s: 240, load: { kind: 'free' } }], rest_s: 180 } },
      ],
    })
    expect(created.status).toBe(201)
    const w = await json<{ id: string; coach: Coach }>(created)
    workoutId = w.id
    expect(w.coach.steps.map((s) => [s.position, s.set_number, s.work_s, s.rest_after_s])).toEqual([[0, 1, null, 120], [0, 2, null, 120], [1, 1, 240, 180], [1, 2, 240, null]])
    expect(w.coach.totals).toMatchObject({ steps: 4, timed_steps: 2, work_s: 480, rest_s: 420 })
    expect(w.coach.warnings).toEqual([])
    const read = await json<{ coach: Coach }>(await api('GET', `/api/workouts/${orgId}/${workoutId}`, user.token))
    expect(read.coach.steps).toHaveLength(4)

    const sloppy = await json<{ coach: Coach }>(await api('POST', `/api/workouts/${orgId}`, user.token, {
      name: 'Slarvigt', rows: [{ exercise_id: run, prescription: { sets: [{ reps: 4, load: { kind: 'free' } }, { reps: 4, load: { kind: 'free' } }], notes: '4 min hårt, 3 min vila' } }],
    }))
    expect(sloppy.coach.warnings.map((x) => x.code).sort()).toEqual(['rest_missing', 'timed_exercise_without_time', 'timing_in_notes'])
  })

  it('a session carries the coach script of its snapshot and the progress of every row', async () => {
    const started = await api('POST', `/api/sessions/${orgId}`, user.token, { workout_id: workoutId })
    expect(started.status).toBe(201)
    const s = await json<Session>(started)
    sessionId = s.id
    expect(s.coach.steps).toHaveLength(4)
    expect(s.progress).toEqual([{ position: 0, sets_planned: 2, sets_logged: 0, outcome: null }, { position: 1, sets_planned: 2, sets_logged: 0, outcome: null }])
  })

  it('PUT …/sets/:n logs one set: {} as prescribed (done), a changed value (adjusted), skipped; the other sets stay; DELETE un-logs it', async () => {
    let s = await json<Session>(await api('PUT', `${base()}/rows/0/sets/1`, user.token, {}))
    expect(s.logs).toMatchObject([{ position: 0, set_number: 1, outcome: 'done', reps: 5, weight_kg: 80 }])
    expect(s.progress[0]).toEqual({ position: 0, sets_planned: 2, sets_logged: 1, outcome: 'adjusted' })

    s = await json<Session>(await api('PUT', `${base()}/rows/0/sets/2`, user.token, { weight_kg: 82.5, reps: 4 }))
    expect(s.logs.map((l) => [l.set_number, l.outcome, l.reps, l.weight_kg])).toEqual([[1, 'done', 5, 80], [2, 'adjusted', 4, 82.5]])
    expect(s.summary).toMatchObject({ rows_logged: 1, done: 0, adjusted: 1 })

    // re-logging set 2 as prescribed replaces it → the whole row is now done
    s = await json<Session>(await api('PUT', `${base()}/rows/0/sets/2`, user.token, {}))
    expect(s.progress[0]).toEqual({ position: 0, sets_planned: 2, sets_logged: 2, outcome: 'done' })
    expect(s.summary).toMatchObject({ rows_logged: 1, done: 1, adjusted: 0 })

    // a timed set held shorter than planned, then one skipped, then an extra set
    s = await json<Session>(await api('PUT', `${base()}/rows/1/sets/1`, user.token, { time_s: 200 }))
    expect(s.logs.find((l) => l.position === 1)).toMatchObject({ outcome: 'adjusted', time_s: 200 })
    s = await json<Session>(await api('PUT', `${base()}/rows/1/sets/2`, user.token, { skipped: true }))
    s = await json<Session>(await api('PUT', `${base()}/rows/1/sets/3`, user.token, { time_s: 60 }))
    expect(s.logs.filter((l) => l.position === 1).map((l) => [l.set_number, l.outcome, l.time_s])).toEqual([[1, 'adjusted', 200], [2, 'skipped', null], [3, 'adjusted', 60]])

    s = await json<Session>(await api('DELETE', `${base()}/rows/1/sets/3`, user.token))
    expect(s.logs.filter((l) => l.position === 1).map((l) => l.set_number)).toEqual([1, 2])
    expect(s.logs.filter((l) => l.position === 0)).toHaveLength(2) // the other row is untouched
  })

  it('refusals: a bad value 400, an unknown row / set number 404, and nothing can be logged once the session is completed (409)', async () => {
    expect((await api('PUT', `${base()}/rows/0/sets/1`, user.token, { reps: 'five' })).status).toBe(400)
    expect((await api('PUT', `${base()}/rows/9/sets/1`, user.token, {})).status).toBe(404)
    expect((await api('PUT', `${base()}/rows/0/sets/0`, user.token, {})).status).toBe(404)
    expect((await api('PUT', `${base()}/rows/0/sets/51`, user.token, {})).status).toBe(404)
    // a set number above the plan is an extra set: it has nothing to copy, so it must carry a value
    const empty = await api('PUT', `${base()}/rows/0/sets/9`, user.token, {})
    expect(empty.status).toBe(400)
    expect(await json<{ error: string }>(empty)).toEqual({ error: 'invalid_sets' })
    expect((await api('PUT', `${base()}/rows/0/sets/9`, user.token, { skipped: true })).status).toBe(400)
    expect((await json<Session>(await api('GET', base(), user.token))).logs.some((l) => l.set_number === 9)).toBe(false)
    expect((await api('PUT', `${base()}/rows/0/sets/1`, null, {})).status).toBe(401)
    // a body that is not valid JSON is refused — never read as "no body" (the set as prescribed, a bare complete)
    const raw = (method: 'PUT' | 'POST', path: string, body: string) =>
      SELF.fetch(`http://app.local${path}`, { method, headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' }, body })
    await api('DELETE', `${base()}/rows/0/sets/2`, user.token)
    const brokenSet = await raw('PUT', `${base()}/rows/0/sets/2`, '{"reps": 3')
    expect(brokenSet.status).toBe(400)
    expect(await json<{ error: string }>(brokenSet)).toEqual({ error: 'invalid_body' })
    const brokenComplete = await raw('POST', `${base()}/complete`, '{"rpe_session": 7, "athlete_notes": "tough')
    expect(brokenComplete.status).toBe(400)
    const still = await json<Session>(await api('GET', base(), user.token))
    expect(still.status).toBe('in_progress')
    expect(still.logs.some((l) => l.position === 0 && l.set_number === 2)).toBe(false)
    expect((await raw('PUT', `${base()}/rows/0/sets/2`, '')).status).toBe(200) // an empty body is the set as prescribed
    expect((await api('POST', `${base()}/complete`, user.token, {})).status).toBe(200)
    expect((await api('PUT', `${base()}/rows/0/sets/1`, user.token, {})).status).toBe(409)
    expect((await api('DELETE', `${base()}/rows/0/sets/1`, user.token)).status).toBe(409)
  })

  it('sets of the same row logged at the same time all survive (an AI sends "I did all four sets" as four calls at once)', async () => {
    const set = { reps: 5, load: { kind: 'kg', value: 80 } }
    const w = await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, user.token, {
      name: `Fyra set ${STAMP}`, rows: [{ exercise_id: squat, prescription: { sets: [set, set, set, set], rest_s: 120 } }],
    }))
    const s = await json<Session>(await api('POST', `/api/sessions/${orgId}`, user.token, { workout_id: w.id }))
    const path = `/api/sessions/${orgId}/${s.id}`
    const read = async () => (await json<Session>(await api('GET', path, user.token))).logs.map((l) => l.set_number)
    for (let round = 0; round < 3; round++) {
      const logged = await Promise.all([1, 2, 3, 4].map((n) => api('PUT', `${path}/rows/0/sets/${n}`, user.token, {})))
      expect(logged.map((r) => r.status)).toEqual([200, 200, 200, 200])
      expect(await read()).toEqual([1, 2, 3, 4])
      // un-logging two sets at the same time leaves the other two
      const removed = await Promise.all([2, 4].map((n) => api('DELETE', `${path}/rows/0/sets/${n}`, user.token)))
      expect(removed.map((r) => r.status)).toEqual([200, 200])
      expect(await read()).toEqual([1, 3])
      // re-logging a set that is already there replaces it, never doubles it
      const again = await Promise.all([1, 1, 3].map((n) => api('PUT', `${path}/rows/0/sets/${n}`, user.token, { reps: 4 })))
      expect(again.map((r) => r.status)).toEqual([200, 200, 200])
      expect(await read()).toEqual([1, 3])
      await Promise.all([1, 3].map((n) => api('DELETE', `${path}/rows/0/sets/${n}`, user.token)))
    }
    expect((await api('POST', `${path}/abandon`, user.token)).status).toBe(200)
  })
})
