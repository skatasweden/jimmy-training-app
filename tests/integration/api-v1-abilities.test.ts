import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface One<T> { data: T }
interface ErrorBody { code: string; details?: { reason?: string; session_id?: string } }
interface Range { min: number; max: number }
interface Abilities {
  metrics: Record<string, { value: number; source: string; note: string | null } | null>
  exercises: Array<{ exercise: { id: string; name: string }; entered: { one_rm_kg: number; source: string; basis: unknown } | null; estimated: unknown; effective_one_rm_kg: number; suggestion: unknown }>
  zones: Array<{ zone: number; level: string; watts: Range | null; bpm: Range | null; rpe: Range }>
}
interface Onboarding {
  complete: boolean
  intro: string
  questions: Array<{ id: string; ask: { sv: string; en: string }; answered: boolean; current: unknown; save: { method: string; path: string; body_example: unknown } | null; tips: string[] }>
  then: string[]
}
interface Session {
  id: string
  status: string
  rpe_session: number | null
  logs: Array<{ position: number; set_number: number; outcome: string; reps: number | null; weight_kg: number | null }>
  coach: { steps: Array<{ position: number; set_number: number; guide: { kg: number | null } | null }> }
  snapshot: { abilities: { one_rm_kg?: Record<string, { value: number; source: string }> } | null }
}

const json = async <T,>(res: Response) => (await res.json()) as T

async function v1(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, key: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const h: Record<string, string> = { Authorization: `Bearer ${key}`, ...headers }
  if (body !== undefined) h['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
}

async function spaceOf(user: TestUser): Promise<string> {
  return (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))).org.id
}

async function mint(user: TestUser, spaceId: string, scopes: string[]): Promise<{ key: string; id: string }> {
  const m = await json<{ key: string; record: { id: string } }>(await api('POST', `/api/api-keys/${spaceId}`, user.token, { label: scopes.join(' '), scopes }))
  return { key: m.key, id: m.record.id }
}

/**
 * /api/v1 1.4.0 (spec 2026-11-23 §4.6): abilities, onboarding and the live session — the same
 * engines as the app, reached with the account's key. One happy path and the rule each route
 * protects.
 */
describe('/api/v1 1.4.0 — abilities, onboarding, the live session', () => {
  let erik: TestUser, other: TestUser
  let space: string, otherSpace: string
  let key: string, keyId: string, otherKey: string
  let exerciseId: string, workoutId: string, sessionId: string, correctionId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[erik, other] = await Promise.all([createTestUser('v14-erik', 'Erik'), createTestUser('v14-other', 'Other')])
    ;[space, otherSpace] = await Promise.all([spaceOf(erik), spaceOf(other)])
    ;({ key, id: keyId } = await mint(erik, space, ['read', 'write']))
    otherKey = (await mint(other, otherSpace, ['read', 'write'])).key
    exerciseId = (await json<One<{ id: string }>>(await v1('POST', '/exercises', key, { name: `Knäböj ${stamp}`, movement_pattern: 'squat' }))).data.id
  })
  afterAll(async () => {
    await deleteOrg(space)
    await deleteOrg(otherSpace)
    await Promise.all([erik, other].map((u) => deleteTestUser(u.id)))
  })

  // ── abilities ──
  it('GET /abilities: nothing set → every metric null, no exercises, five zones with effort only', async () => {
    const res = await v1('GET', '/abilities', key)
    expect(res.status).toBe(200)
    const { data } = await json<One<Abilities>>(res)
    expect(data.metrics).toEqual({ max_hr_bpm: null, ftp_w: null, threshold_pace_s_per_km: null, vo2max: null, body_weight_kg: null })
    expect(data.exercises).toEqual([])
    expect(data.zones.map((z) => z.level)).toEqual(['very_easy', 'easy', 'moderate', 'hard', 'max'])
    expect(data.zones[3]).toMatchObject({ zone: 4, watts: null, bpm: null, rpe: { min: 7, max: 8 } })
  })

  it('GET /abilities is the key owner\'s own: another account sees nothing of it, and a workouts-only key is scope_denied', async () => {
    await v1('PUT', '/abilities/metrics/vo2max', key, { value: 52 })
    expect((await json<One<Abilities>>(await v1('GET', '/abilities', otherKey))).data.metrics.vo2max).toBeNull()
    const narrow = (await mint(erik, space, ['workouts:read'])).key
    const denied = await v1('GET', '/abilities', narrow)
    expect(denied.status).toBe(403)
    expect((await json<ErrorBody>(denied)).code).toBe('scope_denied')
  })

  it('PUT /abilities/metrics/:metric sets the value and answers the fresh abilities with the zones in the person\'s own watts', async () => {
    const res = await v1('PUT', '/abilities/metrics/ftp_w', key, { value: 250, note: 'test i oktober' })
    expect(res.status).toBe(200)
    const { data } = await json<One<Abilities>>(res)
    expect(data.metrics.ftp_w).toMatchObject({ value: 250, source: 'entered', note: 'test i oktober' })
    expect(data.zones[3]!.watts).toEqual({ min: 228, max: 263 })
  })

  it('PUT /abilities/metrics/:metric refuses an unknown metric, the per-exercise max and a value out of range; a read-only key cannot write', async () => {
    for (const [metric, body, reason] of [['strength', { value: 1 }, 'invalid_metric'], ['one_rm_kg', { value: 100 }, 'invalid_metric'], ['ftp_w', { value: 5000 }, 'invalid_value'], ['ftp_w', { value: '250' }, 'invalid_value']] as const) {
      const res = await v1('PUT', `/abilities/metrics/${metric}`, key, body)
      expect(res.status, `${metric} ${JSON.stringify(body)}`).toBe(400)
      expect(await json<ErrorBody>(res)).toMatchObject({ code: 'validation_error', details: { reason } })
    }
    const readOnly = (await mint(erik, space, ['sessions:read'])).key
    expect((await v1('GET', '/abilities', readOnly)).status).toBe(200)
    const denied = await v1('PUT', '/abilities/metrics/ftp_w', readOnly, { value: 260 })
    expect(denied.status).toBe(403)
    expect((await json<ErrorBody>(denied)).code).toBe('scope_denied')
  })

  it('DELETE /abilities/metrics/:metric removes the value (and is fine to repeat); an unknown metric is refused', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await v1('DELETE', '/abilities/metrics/vo2max', key)
      expect(res.status).toBe(200)
      expect((await json<One<Abilities>>(res)).data.metrics.vo2max).toBeNull()
    }
    const bad = await v1('DELETE', '/abilities/metrics/nope', key)
    expect(bad.status).toBe(400)
    expect((await json<ErrorBody>(bad)).details?.reason).toBe('invalid_metric')
  })

  it('PUT /abilities/exercises/:id works the max out from a heavy set and keeps the set as basis', async () => {
    const res = await v1('PUT', `/abilities/exercises/${exerciseId}`, key, { from_set: { weight_kg: 100, reps: 5 } })
    expect(res.status).toBe(200)
    const { data } = await json<One<Abilities>>(res)
    expect(data.exercises).toHaveLength(1)
    expect(data.exercises[0]).toMatchObject({
      exercise: { id: exerciseId }, effective_one_rm_kg: 116.5, estimated: null, suggestion: null,
      entered: { one_rm_kg: 116.5, source: 'from_set', basis: { weight_kg: 100, reps: 5, formula: 'epley' } },
    })
  })

  it('PUT /abilities/exercises/:id wants exactly one of one_rm_kg | from_set, and an exercise of the shared list', async () => {
    const both = await v1('PUT', `/abilities/exercises/${exerciseId}`, key, { one_rm_kg: 120, from_set: { weight_kg: 100, reps: 5 } })
    expect(both.status).toBe(400)
    expect((await json<ErrorBody>(both)).details?.reason).toBe('invalid_body')
    const reps = await v1('PUT', `/abilities/exercises/${exerciseId}`, key, { from_set: { weight_kg: 100, reps: 20 } })
    expect((await json<ErrorBody>(reps)).details?.reason).toBe('invalid_from_set')
    const unknown = await v1('PUT', `/abilities/exercises/${crypto.randomUUID()}`, key, { one_rm_kg: 120 })
    expect(unknown.status).toBe(404)
    expect((await json<ErrorBody>(unknown)).code).toBe('not_found')
  })

  it('DELETE /abilities/exercises/:id removes the entered max (repeatable); an unknown exercise is 404', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await v1('DELETE', `/abilities/exercises/${exerciseId}`, key)
      expect(res.status).toBe(200)
      expect((await json<One<Abilities>>(res)).data.exercises).toEqual([])
    }
    expect((await v1('DELETE', `/abilities/exercises/${crypto.randomUUID()}`, key)).status).toBe(404)
  })

  // ── onboarding ──
  it('GET /onboarding: the questions in order, each with how to save the answer; what is set is marked answered', async () => {
    const fresh = (await json<One<Onboarding>>(await v1('GET', '/onboarding', otherKey))).data
    expect(fresh.complete).toBe(false)
    expect(fresh.questions.map((q) => q.id)).toEqual(['training', 'body_weight', 'strength', 'max_hr', 'ftp', 'threshold_pace', 'vo2max'])
    expect(fresh.questions.every((q) => !q.answered && q.current === null && q.ask.sv.length > 0 && q.ask.en.length > 0)).toBe(true)
    expect(fresh.questions[0]!.save).toBeNull() // what and how often is for the AI's own planning — not stored
    expect(fresh.questions[2]!.save).toEqual({ method: 'PUT', path: '/abilities/exercises/{exercise_id}', body_example: { from_set: { weight_kg: 100, reps: 5 } } })
    expect(fresh.intro).toContain('ONE question at a time')
    expect(fresh.then.length).toBeGreaterThan(0)

    // Erik has an FTP since the test above
    const mine = (await json<One<Onboarding>>(await v1('GET', '/onboarding', key))).data
    expect(mine.complete).toBe(true)
    const ftp = mine.questions.find((q) => q.id === 'ftp')!
    expect(ftp).toMatchObject({ answered: true, current: { value: 250 }, save: { method: 'PUT', path: '/abilities/metrics/ftp_w' } })
    expect(mine.questions.find((q) => q.id === 'max_hr')!.answered).toBe(false)
  })

  it('GET /onboarding: every save in it is accepted by the API as written (the example bodies are real)', async () => {
    const { questions } = (await json<One<Onboarding>>(await v1('GET', '/onboarding', otherKey))).data
    for (const q of questions) {
      if (!q.save) continue
      const res = await v1('PUT', q.save.path.replace('{exercise_id}', exerciseId), otherKey, q.save.body_example)
      expect(res.status, q.id).toBe(200)
    }
    const after = (await json<One<Onboarding>>(await v1('GET', '/onboarding', otherKey))).data
    expect(after.complete).toBe(true)
    expect(after.questions.filter((q) => q.save).every((q) => q.answered)).toBe(true)
    expect(after.questions.find((q) => q.id === 'strength')!.current).toEqual([{ exercise: { id: exerciseId, name: `Knäböj ${stamp}` }, one_rm_kg: 116.5, source: 'entered' }])
  })

  // ── the live session ──
  it('POST /sessions/start: an ad hoc workout starts a session whose guides are the person\'s own kilos, frozen in the snapshot', async () => {
    await v1('PUT', `/abilities/exercises/${exerciseId}`, key, { one_rm_kg: 120 })
    const set = { reps: 5, load: { kind: 'percent_rm', value: 80 } }
    workoutId = (await json<One<{ id: string }>>(await v1('POST', '/workouts', key, { name: `Ben ${stamp}`, rows: [{ exercise_id: exerciseId, prescription: { sets: [set, set, set], rest_s: 120 } }] }))).data.id

    expect((await json<One<Session | null>>(await v1('GET', '/sessions/current', key))).data).toBeNull()
    const res = await v1('POST', '/sessions/start', key, { workout_id: workoutId })
    expect(res.status).toBe(201)
    const { data } = await json<One<Session>>(res)
    sessionId = data.id
    expect(data.status).toBe('in_progress')
    expect(data.coach.steps).toHaveLength(3)
    expect(data.coach.steps[0]!.guide?.kg).toBe(95) // 80 % of 120, rounded to 2.5
    expect(data.snapshot.abilities?.one_rm_kg?.[exerciseId]).toEqual({ value: 120, source: 'entered' })
  })

  it('POST /sessions/start: one session at a time — the conflict says which one is open; a foreign workout is refused', async () => {
    const again = await v1('POST', '/sessions/start', key, { workout_id: workoutId })
    expect(again.status).toBe(409)
    expect(await json<ErrorBody>(again)).toMatchObject({ code: 'resource_conflict', details: { reason: 'session_in_progress', session_id: sessionId } })
    const foreign = await v1('POST', '/sessions/start', otherKey, { workout_id: workoutId })
    expect(foreign.status).toBe(400)
    expect((await json<ErrorBody>(foreign)).details?.reason).toBe('invalid_workout')
    expect((await v1('POST', '/sessions/start', key, {})).status).toBe(400)
  })

  it('GET /sessions/current: the session in progress — and null for an account that has none', async () => {
    const mine = await json<One<Session | null>>(await v1('GET', '/sessions/current', key))
    expect(mine.data?.id).toBe(sessionId)
    const theirs = await v1('GET', '/sessions/current', otherKey)
    expect(theirs.status).toBe(200)
    expect((await json<One<Session | null>>(theirs)).data).toBeNull()
  })

  it('PUT …/sets/:setNumber: an empty body logs the set as prescribed with the resolved kilos; a body logs what differed', async () => {
    const asPlanned = await v1('PUT', `/sessions/${sessionId}/rows/0/sets/1`, key)
    expect(asPlanned.status).toBe(200)
    expect((await json<One<Session>>(asPlanned)).data.logs).toEqual([expect.objectContaining({ position: 0, set_number: 1, outcome: 'done', reps: 5, weight_kg: 95 })])

    const heavier = await v1('PUT', `/sessions/${sessionId}/rows/0/sets/2`, key, { weight_kg: 100, reps: 4 })
    expect(heavier.status).toBe(200)
    const { logs } = (await json<One<Session>>(heavier)).data
    expect(logs).toHaveLength(2)
    expect(logs[1]).toMatchObject({ set_number: 2, reps: 4, weight_kg: 100 })
  })

  it('PUT …/sets/:setNumber: a row that is not in the session is 404, a bad value 400, and nobody else can log in your session', async () => {
    expect((await v1('PUT', `/sessions/${sessionId}/rows/7/sets/1`, key, {})).status).toBe(404)
    expect((await v1('PUT', `/sessions/${sessionId}/rows/0/sets/0`, key, {})).status).toBe(404)
    const bad = await v1('PUT', `/sessions/${sessionId}/rows/0/sets/3`, key, { reps: -1 })
    expect(bad.status).toBe(400)
    expect((await json<ErrorBody>(bad)).code).toBe('validation_error')
    expect((await v1('PUT', `/sessions/${sessionId}/rows/0/sets/3`, otherKey, {})).status).toBe(404)
  })

  it('DELETE …/sets/:setNumber un-logs that one set; un-logging a set that is not logged changes nothing', async () => {
    const res = await v1('DELETE', `/sessions/${sessionId}/rows/0/sets/2`, key)
    expect(res.status).toBe(200)
    expect((await json<One<Session>>(res)).data.logs.map((l) => l.set_number)).toEqual([1])
    const again = await v1('DELETE', `/sessions/${sessionId}/rows/0/sets/2`, key)
    expect(again.status).toBe(200)
    expect((await json<One<Session>>(again)).data.logs.map((l) => l.set_number)).toEqual([1])
    expect((await v1('DELETE', `/sessions/${sessionId}/rows/0/sets/1`, otherKey)).status).toBe(404)
  })

  it('?view=compact answers the short form of a live-session write; the default stays the whole session; an unknown view is refused', async () => {
    const res = await v1('PUT', `/sessions/${sessionId}/rows/0/sets/2?view=compact`, key, { weight_kg: 100 })
    expect(res.status).toBe(200)
    const short = (await json<One<Record<string, unknown>>>(res)).data
    expect(short).toMatchObject({ id: sessionId, status: 'in_progress', set: { position: 0, set_number: 2, weight_kg: 100 } })
    expect(Object.keys(short).sort()).toEqual(['athlete_notes', 'completed_at', 'id', 'next', 'progress', 'rest_after_s', 'rpe_session', 'set', 'sets_left', 'started_at', 'status', 'summary'])
    const removed = await v1('DELETE', `/sessions/${sessionId}/rows/0/sets/2?view=compact`, key)
    expect((await json<One<Record<string, unknown>>>(removed)).data).toMatchObject({ set: null, next: { position: 0, set_number: 2, guide: { kg: expect.any(Number) } } })
    const bad = await v1('PUT', `/sessions/${sessionId}/rows/0/sets/2?view=tiny`, key, {})
    expect(bad.status).toBe(400)
    expect(await json<ErrorBody>(bad)).toMatchObject({ code: 'validation_error', details: { reason: 'invalid_view' } })
    const full = (await json<One<Session>>(await v1('GET', `/sessions/${sessionId}`, key))).data
    expect(full.logs.map((l) => l.set_number)).toEqual([1]) // nothing was written by the refused call
  })

  it('a body that is not valid JSON is refused, never read as "no body": the set is not logged and the session is not completed', async () => {
    const raw = (method: 'PUT' | 'POST', path: string, body: string) =>
      SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body })
    const set = await raw('PUT', `/sessions/${sessionId}/rows/0/sets/2`, '{"weight_kg": 100, "rpe": 9')
    expect(set.status).toBe(400)
    expect(await json<ErrorBody>(set)).toMatchObject({ code: 'validation_error', details: { reason: 'invalid_body' } })
    const done = await raw('POST', `/sessions/${sessionId}/complete`, '{"rpe_session": 7, "athlete_notes": "tough')
    expect(done.status).toBe(400)
    expect(await json<ErrorBody>(done)).toMatchObject({ code: 'validation_error', details: { reason: 'invalid_body' } })
    const still = (await json<One<Session>>(await v1('GET', `/sessions/${sessionId}`, key))).data
    expect(still.status).toBe('in_progress')
    expect(still.logs.map((l) => l.set_number)).toEqual([1])
    // only white space is still "no body"
    const blank = await raw('PUT', `/sessions/${sessionId}/rows/0/sets/2`, '  \n')
    expect(blank.status).toBe(200)
    expect((await v1('DELETE', `/sessions/${sessionId}/rows/0/sets/2`, key)).status).toBe(200)
  })

  it('POST /sessions/:id/complete finishes it; after that nothing is in progress and the record cannot be logged into', async () => {
    const res = await v1('POST', `/sessions/${sessionId}/complete`, key, { rpe_session: 7, athlete_notes: 'Tungt men bra' })
    expect(res.status).toBe(200)
    expect((await json<One<Session>>(res)).data).toMatchObject({ id: sessionId, status: 'completed', rpe_session: 7 })
    expect((await json<One<Session | null>>(await v1('GET', '/sessions/current', key))).data).toBeNull()

    const late = await v1('PUT', `/sessions/${sessionId}/rows/0/sets/2`, key, {})
    expect(late.status).toBe(409)
    expect(await json<ErrorBody>(late)).toMatchObject({ code: 'resource_conflict', details: { reason: 'not_in_progress' } })
    const twice = await v1('POST', `/sessions/${sessionId}/complete`, key, {})
    expect(twice.status).toBe(409)
    const bad = await v1('POST', `/sessions/${crypto.randomUUID()}/complete`, key, {})
    expect(bad.status).toBe(404)
  })

  it('POST /sessions/:id/correct (1.5.0): a finished session reopens as a correction with its logs, note and rating; completing it with only a new note replaces the original and keeps the rating', async () => {
    const original = (await json<One<Session>>(await v1('GET', `/sessions/${sessionId}`, key))).data
    expect((await v1('POST', `/sessions/${sessionId}/correct`, otherKey)).status).toBe(404)
    const res = await v1('POST', `/sessions/${sessionId}/correct`, key)
    expect(res.status).toBe(201)
    const c = (await json<One<Session>>(res)).data
    correctionId = c.id
    expect(c).toMatchObject({ status: 'in_progress', corrects_session_id: sessionId, athlete_notes: 'Tungt men bra', rpe_session: 7 })
    expect(c.logs.map((l) => [l.position, l.set_number, l.reps, l.weight_kg])).toEqual(original.logs.map((l) => [l.position, l.set_number, l.reps, l.weight_kg]))

    // one session at a time: a second correction names the open one; a session in progress cannot be corrected
    const twice = await v1('POST', `/sessions/${sessionId}/correct`, key)
    expect(twice.status).toBe(409)
    expect(await json<ErrorBody>(twice)).toMatchObject({ code: 'resource_conflict', details: { reason: 'session_in_progress', session_id: correctionId } })
    const open = await v1('POST', `/sessions/${correctionId}/correct`, key)
    expect(open.status).toBe(409)
    expect((await json<ErrorBody>(open)).details?.reason).toBe('invalid_transition')

    const done = await v1('POST', `/sessions/${correctionId}/complete`, key, { athlete_notes: 'Ändrad kommentar' })
    expect(done.status).toBe(200)
    expect((await json<One<Session>>(done)).data).toMatchObject({ id: correctionId, status: 'completed', athlete_notes: 'Ändrad kommentar', rpe_session: 7 })
    expect((await v1('GET', `/sessions/${sessionId}`, key)).status).toBe(404) // the original is replaced
    // null clears a field
    const again = (await json<One<Session>>(await v1('POST', `/sessions/${correctionId}/correct`, key))).data
    const cleared = await v1('POST', `/sessions/${again.id}/complete`, key, { rpe_session: null })
    expect((await json<One<Session>>(cleared)).data).toMatchObject({ athlete_notes: 'Ändrad kommentar', rpe_session: null })
    correctionId = again.id
  })

  it('POST /sessions/:id/abandon stops a session and keeps what was logged; a finished session cannot be abandoned', async () => {
    const started = (await json<One<Session>>(await v1('POST', '/sessions/start', key, { workout_id: workoutId }, { 'Idempotency-Key': `start-${stamp}` }))).data
    // the same Idempotency-Key replays the same session instead of refusing a second start
    const replay = await v1('POST', '/sessions/start', key, { workout_id: workoutId }, { 'Idempotency-Key': `start-${stamp}` })
    expect(replay.status).toBe(201)
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true')
    expect((await json<One<Session>>(replay)).data.id).toBe(started.id)

    await v1('PUT', `/sessions/${started.id}/rows/0/sets/1`, key, {})
    expect((await v1('POST', `/sessions/${started.id}/abandon`, otherKey)).status).toBe(404)
    const res = await v1('POST', `/sessions/${started.id}/abandon`, key)
    expect(res.status).toBe(200)
    const { data } = await json<One<Session>>(res)
    expect(data.status).toBe('abandoned')
    expect(data.logs).toHaveLength(1)

    const again = await v1('POST', `/sessions/${started.id}/abandon`, key)
    expect(again.status).toBe(409)
    expect((await json<ErrorBody>(again)).details?.reason).toBe('invalid_transition')
    expect((await v1('POST', `/sessions/${correctionId}/abandon`, key)).status).toBe(409) // the completed one
  })

  it('the completed session taught the system: with no entered max the logs give the estimate', async () => {
    await v1('DELETE', `/abilities/exercises/${exerciseId}`, key)
    const { data } = await json<One<Abilities>>(await v1('GET', '/abilities', key))
    // 95 kg × 5 → Epley 110.83 → 111
    expect(data.exercises[0]).toMatchObject({ exercise: { id: exerciseId }, entered: null, effective_one_rm_kg: 111 })
  })

  it('every 1.4.0 write with a key leaves an audit row with the real path', async () => {
    const { data: rows } = await admin.from('api_key_audit').select('method, path, status').eq('api_key_id', keyId)
    const seen = new Set((rows ?? []).map((r) => `${r.method} ${r.path.replace(/[0-9a-f-]{36}/g, ':id')} ${r.status}`))
    for (const expected of [
      'PUT /api/v1/abilities/metrics/ftp_w 200', 'DELETE /api/v1/abilities/metrics/vo2max 200',
      'PUT /api/v1/abilities/exercises/:id 200', 'DELETE /api/v1/abilities/exercises/:id 200',
      'POST /api/v1/sessions/start 201', 'PUT /api/v1/sessions/:id/rows/0/sets/1 200', 'DELETE /api/v1/sessions/:id/rows/0/sets/2 200',
      'POST /api/v1/sessions/:id/complete 200', 'POST /api/v1/sessions/:id/abandon 200',
      'POST /api/v1/sessions/:id/correct 201',
    ]) expect(seen.has(expected), expected).toBe(true)
  })
})
