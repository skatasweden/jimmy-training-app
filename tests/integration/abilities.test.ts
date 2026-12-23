import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const STAMP = crypto.randomUUID().slice(0, 6)
const json = async <T,>(res: Response) => (await res.json()) as T

interface Range { min: number; max: number }
interface Abilities {
  metrics: Record<string, { value: number; source: string; measured_on: string | null; note: string | null; updated_at: string } | null>
  exercises: Array<{
    exercise: { id: string; name: string }
    entered: { one_rm_kg: number; source: string; basis: { weight_kg: number; reps: number; formula: string } | null; measured_on: string | null; note: string | null } | null
    estimated: { one_rm_kg: number; formula: string; from: { weight_kg: number; reps: number; session_id: string; date: string }; alternatives: Record<string, number> } | null
    effective_one_rm_kg: number
    suggestion: { one_rm_kg: number; reason: string } | null
  }>
  zones: Array<{ zone: number; level: string; bpm: Range | null; watts: Range | null; pace_s_per_km: Range | null; rpe: Range }>
}
interface Guide { zone: number | null; level: string | null; kg: number | null; watts: Range | null; bpm: Range | null; pace_s_per_km: Range | null; rpe: Range | null; from: Record<string, unknown> }
interface Step { position: number; set_number: number; guide: Guide | null }
interface Coach { steps: Step[]; warnings: Array<{ code: string; position: number }> }
interface Workout { id: string; coach: Coach }
interface Session {
  id: string; status: string; coach: Coach
  snapshot: { abilities: Record<string, unknown> | null }
  logs: Array<{ position: number; set_number: number; outcome: string; reps: number | null; weight_kg: number | null }>
  previous: Record<string, { session_id: string; date: string; sets: Array<{ reps: number | null; weight_kg: number | null; time_s: number | null; distance_m: number | null }> }>
}

/**
 * Abilities (spec 2026-11-23): the /api/abilities routes, the guides a workout answers for its
 * caller, what a session freezes at start, "done as prescribed" in resolved kilos, `previous`,
 * and what the system learns from the logs.
 */
describe('abilities', () => {
  let alva: TestUser, bo: TestUser, outsider: TestUser
  let orgId: string
  let squat: string, bench: string, run: string
  const base = () => `/api/abilities/${orgId}`
  let firstSession: string
  const guideOf = (c: Coach, position: number, set: number) => c.steps.find((s) => s.position === position && s.set_number === set)?.guide ?? null

  beforeAll(async () => {
    ;[alva, bo, outsider] = await Promise.all([createTestUser('abil-alva', 'Alva'), createTestUser('abil-bo', 'Bo'), createTestUser('abil-out', 'Ute')])
    orgId = (await createOrgAs(alva, `Abilities ${STAMP}`)).id
    await addMember(orgId, bo.id, 'athlete')
    const ex = async (body: Record<string, unknown>) => (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, alva.token, body))).id
    squat = await ex({ name: `Knäböj ${STAMP}`, load_type: 'weight', movement_pattern: 'squat' })
    bench = await ex({ name: `Bänkpress ${STAMP}`, load_type: 'weight', movement_pattern: 'push_h' })
    run = await ex({ name: `Löpning ${STAMP}`, load_type: 'time', movement_pattern: 'locomotion' })
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([alva, bo, outsider].map((u) => deleteTestUser(u.id)))
  })

  describe('the routes', () => {
    it('GET answers every metric (null), no exercises and the zone table in RPE only — before anything is entered', async () => {
      const res = await api('GET', base(), alva.token)
      expect(res.status).toBe(200)
      const a = await json<Abilities>(res)
      expect(a.metrics).toEqual({ max_hr_bpm: null, ftp_w: null, threshold_pace_s_per_km: null, vo2max: null, body_weight_kg: null })
      expect(a.exercises).toEqual([])
      expect(a.zones.map((z) => [z.zone, z.level, z.bpm, z.watts, z.pace_s_per_km, z.rpe])).toEqual([
        [1, 'very_easy', null, null, null, { min: 1, max: 2 }], [2, 'easy', null, null, null, { min: 3, max: 4 }], [3, 'moderate', null, null, null, { min: 5, max: 6 }],
        [4, 'hard', null, null, null, { min: 7, max: 8 }], [5, 'max', null, null, null, { min: 9, max: 10 }],
      ])
    })

    it('PUT a metric stores it and answers the fresh abilities: the zones now carry the person\'s own numbers', async () => {
      const res = await api('PUT', `${base()}/metrics/ftp_w`, alva.token, { value: 250, measured_on: '2026-11-20', note: ' 20 min-test ', user_id: bo.id, source: 'from_set' })
      expect(res.status).toBe(200)
      const a = await json<Abilities>(res)
      expect(a.metrics.ftp_w).toMatchObject({ value: 250, source: 'entered', measured_on: '2026-11-20', note: '20 min-test' })
      expect(a.zones[3]).toMatchObject({ zone: 4, watts: { min: 228, max: 263 }, bpm: null })
      await api('PUT', `${base()}/metrics/max_hr_bpm`, alva.token, { value: 190 })
      await api('PUT', `${base()}/metrics/threshold_pace_s_per_km`, alva.token, { value: 250 })
      await api('PUT', `${base()}/metrics/vo2max`, alva.token, { value: 52.34 })
      const all = await json<Abilities>(await api('PUT', `${base()}/metrics/body_weight_kg`, alva.token, { value: 81.26 }))
      expect([all.metrics.max_hr_bpm?.value, all.metrics.threshold_pace_s_per_km?.value, all.metrics.vo2max?.value, all.metrics.body_weight_kg?.value]).toEqual([190, 250, 52.3, 81.3])
      expect(all.zones[3]).toMatchObject({ bpm: { min: 152, max: 171 }, watts: { min: 228, max: 263 }, pace_s_per_km: { min: 245, max: 263 } })
    })

    it('a second PUT replaces the value — one row per metric', async () => {
      const a = await json<Abilities>(await api('PUT', `${base()}/metrics/ftp_w`, alva.token, { value: 260 }))
      expect(a.metrics.ftp_w).toMatchObject({ value: 260, measured_on: null, note: null })
      const { count } = await admin.from('athlete_abilities').select('id', { count: 'exact', head: true }).eq('org_id', orgId).eq('user_id', alva.id).eq('metric', 'ftp_w')
      expect(count).toBe(1)
      await api('PUT', `${base()}/metrics/ftp_w`, alva.token, { value: 250 })
    })

    it('refuses what is not a metric, a value outside the range and a bad body', async () => {
      const put = async (path: string, body: unknown) => { const r = await api('PUT', `${base()}${path}`, alva.token, body); return [r.status, (await json<{ error: string }>(r)).error] }
      expect(await put('/metrics/wingspan', { value: 1 })).toEqual([400, 'invalid_metric'])
      expect(await put('/metrics/one_rm_kg', { value: 100 })).toEqual([400, 'invalid_metric']) // a 1RM belongs to an exercise
      expect(await put('/metrics/max_hr_bpm', { value: 300 })).toEqual([400, 'invalid_value'])
      expect(await put('/metrics/max_hr_bpm', { value: '190' })).toEqual([400, 'invalid_value'])
      expect(await put('/metrics/max_hr_bpm', { value: 190, measured_on: 'igår' })).toEqual([400, 'invalid_measured_on'])
      expect(await put('/metrics/max_hr_bpm', [190])).toEqual([400, 'invalid_body'])
      expect((await api('DELETE', `${base()}/metrics/wingspan`, alva.token)).status).toBe(400)
    })

    it('PUT an exercise max: the number itself, or a heavy set the server puts through the formula', async () => {
      const entered = await json<Abilities>(await api('PUT', `${base()}/exercises/${squat}`, alva.token, { one_rm_kg: 120, note: 'tävling' }))
      expect(entered.exercises).toHaveLength(1)
      expect(entered.exercises[0]).toMatchObject({
        exercise: { id: squat, name: `Knäböj ${STAMP}` },
        entered: { one_rm_kg: 120, source: 'entered', basis: null, note: 'tävling' }, estimated: null, effective_one_rm_kg: 120, suggestion: null,
      })
      const fromSet = await json<Abilities>(await api('PUT', `${base()}/exercises/${bench}`, alva.token, { from_set: { weight_kg: 100, reps: 5 }, measured_on: '2026-11-12' }))
      const b = fromSet.exercises.find((e) => e.exercise.id === bench)
      expect(b).toMatchObject({ entered: { one_rm_kg: 116.5, source: 'from_set', basis: { weight_kg: 100, reps: 5, formula: 'epley' }, measured_on: '2026-11-12' }, effective_one_rm_kg: 116.5 })
      expect(fromSet.exercises.map((e) => e.exercise.name)).toEqual([`Bänkpress ${STAMP}`, `Knäböj ${STAMP}`]) // by name
      const brzycki = await json<Abilities>(await api('PUT', `${base()}/exercises/${bench}`, alva.token, { from_set: { weight_kg: 100, reps: 5, formula: 'brzycki' } }))
      expect(brzycki.exercises.find((e) => e.exercise.id === bench)?.entered).toMatchObject({ one_rm_kg: 112.5, basis: { formula: 'brzycki' }, measured_on: null })
    })

    it('an exercise max needs a real exercise and exactly one of one_rm_kg / from_set', async () => {
      const put = async (id: string, body: unknown) => { const r = await api('PUT', `${base()}/exercises/${id}`, alva.token, body); return [r.status, (await json<{ error: string }>(r)).error] }
      expect(await put(crypto.randomUUID(), { one_rm_kg: 100 })).toEqual([404, 'not_found'])
      expect(await put('not-a-uuid', { one_rm_kg: 100 })).toEqual([404, 'not_found'])
      expect(await put(squat, {})).toEqual([400, 'invalid_body'])
      expect(await put(squat, { one_rm_kg: 100, from_set: { weight_kg: 90, reps: 3 } })).toEqual([400, 'invalid_body'])
      expect(await put(squat, { one_rm_kg: 1500 })).toEqual([400, 'invalid_value'])
      expect(await put(squat, { from_set: { weight_kg: 90, reps: 20 } })).toEqual([400, 'invalid_from_set'])
      expect((await api('DELETE', `${base()}/exercises/${crypto.randomUUID()}`, alva.token)).status).toBe(404)
    })

    it('DELETE removes the value and answers the fresh abilities; removing what is not set is fine', async () => {
      const gone = await json<Abilities>(await api('DELETE', `${base()}/exercises/${bench}`, alva.token))
      expect(gone.exercises.map((e) => e.exercise.id)).toEqual([squat])
      expect((await api('DELETE', `${base()}/exercises/${bench}`, alva.token)).status).toBe(200)
      const noVo2 = await json<Abilities>(await api('DELETE', `${base()}/metrics/vo2max`, alva.token))
      expect(noVo2.metrics.vo2max).toBeNull()
      expect(noVo2.metrics.ftp_w?.value).toBe(250)
    })

    it('abilities are your own: another member of the space sees only theirs, an outsider and a signed-out caller get nothing', async () => {
      const bos = await json<Abilities>(await api('GET', base(), bo.token))
      expect(bos.metrics.ftp_w).toBeNull()
      expect(bos.exercises).toEqual([])
      const boWrite = await json<Abilities>(await api('PUT', `${base()}/metrics/ftp_w`, bo.token, { value: 180 }))
      expect(boWrite.metrics.ftp_w?.value).toBe(180)
      expect((await json<Abilities>(await api('GET', base(), alva.token))).metrics.ftp_w?.value).toBe(250) // Alva's is untouched
      expect((await api('GET', base(), outsider.token)).status).toBe(403)
      expect((await api('PUT', `${base()}/metrics/ftp_w`, outsider.token, { value: 200 })).status).toBe(403)
      expect((await api('GET', base(), null)).status).toBe(401)
      await api('DELETE', `${base()}/metrics/ftp_w`, bo.token)
    })

    it('the GDPR export carries the abilities, with the exercise name', async () => {
      const body = await json<{ abilities: Array<{ org_id: string; org_name: string | null; metric: string; exercise_id: string | null; exercise_name: string | null; value: number }> }>(await api('GET', '/api/user/gdpr-export', alva.token))
      expect(body.abilities.map((a) => a.metric).sort()).toEqual(['body_weight_kg', 'ftp_w', 'max_hr_bpm', 'one_rm_kg', 'threshold_pace_s_per_km'])
      expect(body.abilities.find((a) => a.metric === 'one_rm_kg')).toMatchObject({ org_id: orgId, org_name: `Abilities ${STAMP}`, exercise_id: squat, exercise_name: `Knäböj ${STAMP}`, value: 120 })
      expect(body.abilities.find((a) => a.metric === 'ftp_w')).toMatchObject({ exercise_id: null, exercise_name: null, value: 250 })
      const bos = await json<{ abilities: unknown[] }>(await api('GET', '/api/user/gdpr-export', bo.token))
      expect(bos.abilities).toEqual([])
    })
  })

  describe('workouts and sessions', () => {
    let workoutId: string
    const sessions = () => `/api/sessions/${orgId}`

    it('a workout written with relative loads answers its coach script in the caller\'s own numbers — on write and on read', async () => {
      const created = await api('POST', `/api/workouts/${orgId}`, alva.token, {
        name: `Ben + intervaller ${STAMP}`,
        rows: [
          { exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80 } }, { reps: 5, load: { kind: 'percent_rm', value: 85 } }], rest_s: 120 } },
          { exercise_id: bench, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }, { reps: 3, load: { kind: 'rpe', value: 8 } }, { reps: 8, load: { kind: 'percent_top_set', value: 90 } }], rest_s: 120 } },
          { exercise_id: run, prescription: { sets: [{ time_s: 300, load: { kind: 'zone', level: 'easy' } }, { time_s: 30, load: { kind: 'zone', level: 'hard' } }], rest_s: 0 } },
        ],
      })
      expect(created.status).toBe(201)
      const w = await json<Workout & { rows: Array<{ prescription: { sets: Array<{ load: Record<string, unknown> }> } }> }>(created)
      workoutId = w.id
      expect(w.rows[2].prescription.sets.map((s) => s.load)).toEqual([{ kind: 'zone', value: 2 }, { kind: 'zone', value: 4 }]) // the level word is stored as the zone
      expect(w.coach.warnings).toEqual([])
      expect(guideOf(w.coach, 0, 1)).toMatchObject({ kg: 95, from: { one_rm_kg: { value: 120, source: 'entered' } } })
      expect(guideOf(w.coach, 0, 2)?.kg).toBe(102.5)
      expect(guideOf(w.coach, 1, 1)).toBeNull() // absolute kilos need no guide
      expect(guideOf(w.coach, 1, 3)).toBeNull() // the top set is an RPE set after the 100 kg: no share of it before it is lifted
      expect(guideOf(w.coach, 2, 2)).toMatchObject({ zone: 4, level: 'hard', watts: { min: 228, max: 263 }, bpm: { min: 152, max: 171 }, pace_s_per_km: { min: 245, max: 263 }, rpe: { min: 7, max: 8 } })

      const read = await json<Workout>(await api('GET', `/api/workouts/${orgId}/${workoutId}`, alva.token))
      expect(guideOf(read.coach, 0, 1)?.kg).toBe(95)
      // Bo has entered nothing: the same workout stands in relative terms
      const bos = await json<Workout>(await api('GET', `/api/workouts/${orgId}/${workoutId}`, bo.token))
      expect(guideOf(bos.coach, 0, 1)).toBeNull()
      expect(guideOf(bos.coach, 2, 2)).toMatchObject({ level: 'hard', watts: null, bpm: null, pace_s_per_km: null, rpe: { min: 7, max: 8 } })
    })

    it('timed locomotion that does not say how hard gets the intensity_missing warning', async () => {
      const w = await json<Workout>(await api('POST', `/api/workouts/${orgId}`, alva.token, {
        name: `Otydligt ${STAMP}`, rows: [{ exercise_id: run, prescription: { sets: [{ time_s: 300, load: { kind: 'free' } }], rest_s: 0 } }],
      }))
      expect(w.coach.warnings.map((x) => [x.code, x.position])).toEqual([['intensity_missing', 0]])
    })

    it('starting a session freezes the abilities the workout needs; the session plays with them', async () => {
      const started = await api('POST', sessions(), alva.token, { workout_id: workoutId })
      expect(started.status).toBe(201)
      const s = await json<Session>(started)
      firstSession = s.id
      expect(s.snapshot.abilities).toEqual({ max_hr_bpm: 190, ftp_w: 250, threshold_pace_s_per_km: 250, one_rm_kg: { [squat]: { value: 120, source: 'entered' } } })
      expect(guideOf(s.coach, 0, 1)?.kg).toBe(95)
      expect(guideOf(s.coach, 2, 1)).toMatchObject({ level: 'easy', watts: { min: 140, max: 188 } })
      expect(s.previous).toEqual({}) // nothing logged before
    })

    it('an ability changed later does not change the started session — only what is read fresh', async () => {
      await api('PUT', `${base()}/exercises/${squat}`, alva.token, { one_rm_kg: 140 })
      await api('PUT', `${base()}/metrics/ftp_w`, alva.token, { value: 300 })
      const s = await json<Session>(await api('GET', `${sessions()}/${firstSession}`, alva.token))
      expect(s.snapshot.abilities).toMatchObject({ ftp_w: 250, one_rm_kg: { [squat]: { value: 120 } } })
      expect(guideOf(s.coach, 0, 1)?.kg).toBe(95)
      expect(guideOf(s.coach, 2, 2)?.watts).toEqual({ min: 228, max: 263 })
      const w = await json<Workout>(await api('GET', `/api/workouts/${orgId}/${workoutId}`, alva.token))
      expect(guideOf(w.coach, 0, 1)?.kg).toBe(112.5) // 140 × 80 % = 112 → 112.5
      expect(guideOf(w.coach, 2, 2)?.watts).toEqual({ min: 273, max: 315 })
    })

    it('done as prescribed logs the resolved kilos for a % load; other kilos against it are still done', async () => {
      let s = await json<Session>(await api('PUT', `${sessions()}/${firstSession}/rows/0/sets/1`, alva.token, {}))
      expect(s.logs).toMatchObject([{ position: 0, set_number: 1, outcome: 'done', reps: 5, weight_kg: 95 }])
      s = await json<Session>(await api('PUT', `${sessions()}/${firstSession}/rows/0/sets/2`, alva.token, { weight_kg: 105 }))
      expect(s.logs.find((l) => l.set_number === 2)).toMatchObject({ outcome: 'done', weight_kg: 105 })
    })

    it('a back-off set is a share of the top set that was actually lifted', async () => {
      // bench: 5 × 100 kg, then a top set by RPE logged at 110 kg, then 90 % of the top set
      await api('PUT', `${sessions()}/${firstSession}/rows/1/sets/1`, alva.token, {})
      let s = await json<Session>(await api('PUT', `${sessions()}/${firstSession}/rows/1/sets/2`, alva.token, { weight_kg: 110 }))
      expect(guideOf(s.coach, 1, 3)).toMatchObject({ kg: 100, from: { top_set_kg: { value: 110, source: 'logged' } } }) // 99 → 100
      s = await json<Session>(await api('PUT', `${sessions()}/${firstSession}/rows/1/sets/3`, alva.token, {}))
      expect(s.logs.filter((l) => l.position === 1).map((l) => [l.set_number, l.outcome, l.reps, l.weight_kg])).toEqual([[1, 'done', 5, 100], [2, 'done', 3, 110], [3, 'done', 8, 100]])
    })

    it('the whole-row verdict logs the resolved kilos too (a fresh session, the new 1RM)', async () => {
      expect((await api('POST', `${sessions()}/${firstSession}/complete`, alva.token, {})).status).toBe(200)
      const s = await json<Session>(await api('POST', sessions(), alva.token, { workout_id: workoutId }))
      expect(s.snapshot.abilities).toMatchObject({ ftp_w: 300, one_rm_kg: { [squat]: { value: 140, source: 'entered' } } })
      const done = await json<Session>(await api('PUT', `${sessions()}/${s.id}/rows/0`, alva.token, { outcome: 'done' }))
      expect(done.logs.map((l) => [l.set_number, l.outcome, l.weight_kg])).toEqual([[1, 'done', 112.5], [2, 'done', 120]]) // 112 → 112.5, 119 → 120

      // previous: what Alva did with each exercise in the session she completed before this one
      expect(Object.keys(s.previous).sort()).toEqual([bench, squat].sort())
      expect(s.previous[squat]).toMatchObject({ session_id: firstSession, sets: [{ reps: 5, weight_kg: 95, time_s: null, distance_m: null }, { reps: 5, weight_kg: 105, time_s: null, distance_m: null }] })
      expect(s.previous[bench].sets.map((x) => [x.reps, x.weight_kg])).toEqual([[5, 100], [3, 110], [8, 100]])
      expect(Date.parse(s.previous[squat].date)).not.toBeNaN()
      expect((await api('POST', `${sessions()}/${s.id}/abandon`, alva.token)).status).toBe(200)
      const after = await json<Session>(await api('GET', `${sessions()}/${s.id}`, alva.token))
      expect(after.previous).toEqual({}) // only a session in progress carries it
    })
  })

  describe('learning from the logs', () => {
    it('after a completed session the estimate appears: the best set through Epley, with the other formulas beside it', async () => {
      const a = await json<Abilities>(await api('GET', base(), alva.token))
      const b = a.exercises.find((e) => e.exercise.id === bench)
      // bench has no entered max. Logged: 5 × 100 (116.7), 3 × 110 (121), 8 × 100 (126.7) → the best set is 8 × 100
      expect(b).toMatchObject({
        entered: null,
        estimated: { one_rm_kg: 126.5, formula: 'epley', from: { weight_kg: 100, reps: 8 }, alternatives: { brzycki: 124, lombardi: 123, oconner: 120 } },
        effective_one_rm_kg: 126.5, in_use_one_rm_kg: null, suggestion: { one_rm_kg: 126.5, reason: 'no_max_yet' },
      })
      expect(b?.estimated?.from.session_id).toBe(firstSession)
      expect(Date.parse(b?.estimated?.from.date ?? '')).not.toBeNaN()
      // squat: entered 140, the logs (5 × 105 → 122.5) say less → no suggestion, the entered value stands
      expect(a.exercises.find((e) => e.exercise.id === squat)).toMatchObject({ entered: { one_rm_kg: 140 }, estimated: { one_rm_kg: 122.5 }, effective_one_rm_kg: 140, suggestion: null })
    })

    // 1.12.0 (the owner's list 2026-12-16 §5): an ability never changes without the person's yes —
    // the estimate is offered (suggestion no_max_yet, the question after the session), never used by itself.
    it('the estimate is NOT used when nothing is entered: a percent_rm load has no kilos until a max is approved', async () => {
      const w = await json<Workout>(await api('POST', `/api/workouts/${orgId}`, alva.token, {
        name: `Bänk procent ${STAMP}`, rows: [{ exercise_id: bench, prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80 } }], rest_s: 120 } }],
      }))
      expect(guideOf(w.coach, 0, 1)).toBeNull()
      const bos = await json<Workout>(await api('GET', `/api/workouts/${orgId}/${w.id}`, bo.token))
      expect(guideOf(bos.coach, 0, 1)).toBeNull() // Bo has logged nothing
    })

    it('a suggestion appears when the logs beat the entered value — and goes away when it is accepted; the system never changes the value itself', async () => {
      const low = await json<Abilities>(await api('PUT', `${base()}/exercises/${bench}`, alva.token, { one_rm_kg: 100 }))
      const b = low.exercises.find((e) => e.exercise.id === bench)
      expect(b).toMatchObject({ entered: { one_rm_kg: 100 }, estimated: { one_rm_kg: 126.5 }, effective_one_rm_kg: 100, suggestion: { one_rm_kg: 126.5, reason: 'logged_more' } })
      const accepted = await json<Abilities>(await api('PUT', `${base()}/exercises/${bench}`, alva.token, { one_rm_kg: b!.suggestion!.one_rm_kg }))
      expect(accepted.exercises.find((e) => e.exercise.id === bench)).toMatchObject({ entered: { one_rm_kg: 126.5 }, effective_one_rm_kg: 126.5, suggestion: null })
    })

    it('only completed sessions count: a set logged in a session still in progress (or abandoned) teaches nothing', async () => {
      const w = await json<Workout>(await api('POST', `/api/workouts/${orgId}`, alva.token, {
        name: `Tungt ${STAMP}`, rows: [{ exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 200 } }], rest_s: 120 } }],
      }))
      const s = await json<Session>(await api('POST', `/api/sessions/${orgId}`, alva.token, { workout_id: w.id }))
      await api('PUT', `/api/sessions/${orgId}/${s.id}/rows/0/sets/1`, alva.token, {})
      const during = await json<Abilities>(await api('GET', base(), alva.token))
      expect(during.exercises.find((e) => e.exercise.id === squat)?.estimated?.one_rm_kg).toBe(122.5)
      await api('POST', `/api/sessions/${orgId}/${s.id}/abandon`, alva.token)
      const after = await json<Abilities>(await api('GET', base(), alva.token))
      expect(after.exercises.find((e) => e.exercise.id === squat)?.estimated?.one_rm_kg).toBe(122.5)
    })

    it('a logged warm-up never stands in for the top set: the back-off stays a share of the planned top set until it is lifted', async () => {
      const backoff = { reps: 8, load: { kind: 'percent_top_set', value: 80 } }
      const w = await json<Workout>(await api('POST', `/api/workouts/${orgId}`, alva.token, {
        name: `Toppset ${STAMP}`,
        rows: [{ exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 60 } }, { reps: 3, load: { kind: 'kg', value: 100 } }, backoff, backoff], rest_s: 120 } }],
      }))
      expect(guideOf(w.coach, 0, 3)?.kg).toBe(80)
      const path = `/api/sessions/${orgId}`
      const started = await json<Session>(await api('POST', path, alva.token, { workout_id: w.id }))
      // the warm-up ticked: the sets to come still show 80 kg
      let s = await json<Session>(await api('PUT', `${path}/${started.id}/rows/0/sets/1`, alva.token, {}))
      expect(guideOf(s.coach, 0, 3)).toMatchObject({ kg: 80, from: { top_set_kg: { value: 100, source: 'prescribed' } } })
      // the top set skipped and a back-off ticked as prescribed: 80 kg is what is stored
      await api('PUT', `${path}/${started.id}/rows/0/sets/2`, alva.token, { skipped: true })
      s = await json<Session>(await api('PUT', `${path}/${started.id}/rows/0/sets/3`, alva.token, {}))
      expect(s.logs.map((l) => [l.set_number, l.outcome, l.weight_kg])).toEqual([[1, 'done', 60], [2, 'skipped', null], [3, 'done', 80]])
      // the top set lifted lighter than planned pulls the last back-off down
      s = await json<Session>(await api('PUT', `${path}/${started.id}/rows/0/sets/2`, alva.token, { weight_kg: 90 }))
      expect(guideOf(s.coach, 0, 4)).toMatchObject({ kg: 72.5, from: { top_set_kg: { value: 90, source: 'logged' } } })
      await api('POST', `${path}/${started.id}/abandon`, alva.token)
    })
  })
})
