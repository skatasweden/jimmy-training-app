import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { V1_VERSION } from '../../server/api-v1/openapi'

interface MintResponse { key: string; record: { id: string } }
interface Page<T> { data: T[]; pagination: { limit: number; offset: number; has_more: boolean } }
interface One<T> { data: T }
interface ErrorBody { error: string; code: string; message: string; details?: { reason?: string }; request_id: string }

const json = async <T,>(res: Response) => (await res.json()) as T
const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 60 } }, { reps: 5, load: { kind: 'kg', value: 65 } }], rest_s: 120 }

async function v1(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, key: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const h: Record<string, string> = { Authorization: `Bearer ${key}`, ...headers }
  if (body !== undefined) h['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
}

/**
 * Slice 8 — the /api/v1 facade over the same engines (spec D9–D14): the coach flow
 * exercise → workout → program → assignment → transitions, pagination, idempotency, the session
 * import, members, prompt + openapi, the audit row, and the management routes.
 */
describe('/api/v1 facade', () => {
  let owner: TestUser, alva: TestUser, vera: TestUser
  let orgId: string
  let key: string
  let keyId: string
  let exerciseId: string, workoutId: string, programId: string, assignmentId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, alva, vera] = await Promise.all([createTestUser('v1-owner', 'Jimmy'), createTestUser('v1-alva', 'Alva'), createTestUser('v1-vera', 'Vera')])
    orgId = (await createOrgAs(owner, `V1 ${stamp}`)).id
    await addMember(orgId, alva.id, 'athlete')
    await addMember(orgId, vera.id, 'athlete')
    const m = await json<MintResponse>(await api('POST', `/api/api-keys/${orgId}`, owner.token, { label: 'Claude', scopes: ['read', 'write'] }))
    key = m.key
    keyId = m.record.id
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, alva, vera].map((u) => deleteTestUser(u.id)))
  })

  it('POST /exercises → 201 { data }; the row is created_by the key owner and visible in-app', async () => {
    const res = await v1('POST', '/exercises', key, { name: `Knäböj ${stamp}`, movement_pattern: 'squat', load_type: 'weight', equipment: ['barbell'] })
    expect(res.status).toBe(201)
    const { data } = await json<One<{ id: string; created_by: string; org_id: string | null; slug: string }>>(res)
    exerciseId = data.id
    expect(data.created_by).toBe(owner.id)
    expect(data.org_id).toBeNull() // the shared exercise list
    expect((await api('GET', `/api/exercises/${orgId}/${exerciseId}`, owner.token)).status).toBe(200)
  })

  it('validation errors carry the engine code as details.reason', async () => {
    const res = await v1('POST', '/exercises', key, { name: `X ${stamp}`, movement_pattern: 'flying' })
    expect(res.status).toBe(400)
    const body = await json<ErrorBody>(res)
    expect(body).toMatchObject({ error: 'validation_error', code: 'validation_error', details: { reason: 'invalid_movement_pattern' } })
    expect(body.request_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('GET /exercises paginates with limit/offset/has_more', async () => {
    await v1('POST', '/exercises', key, { name: `Utfall ${stamp}` })
    await v1('POST', '/exercises', key, { name: `Marklyft ${stamp}` })
    const p1 = await json<Page<{ id: string }>>(await v1('GET', `/exercises?q=${stamp}&limit=2`, key))
    expect(p1.data).toHaveLength(2)
    expect(p1.pagination).toEqual({ limit: 2, offset: 0, has_more: true })
    const p2 = await json<Page<{ id: string }>>(await v1('GET', `/exercises?q=${stamp}&limit=2&offset=2`, key))
    expect(p2.data.length).toBeGreaterThanOrEqual(1)
    expect(p2.pagination.has_more).toBe(false)
    expect(new Set([...p1.data, ...p2.data].map((e) => e.id)).size).toBe(p1.data.length + p2.data.length)
    const capped = await json<Page<unknown>>(await v1('GET', '/exercises?limit=9999', key))
    expect(capped.pagination.limit).toBe(200)
  })

  it('PATCH / GET / DELETE exercises through the same engines (G5 allow-list holds)', async () => {
    const patched = await json<One<{ name: string; code: string | null }>>(await v1('PATCH', `/exercises/${exerciseId}`, key, { name: `Knäböj (back) ${stamp}`, code: '1100', org_id: '00000000-0000-0000-0000-000000000000' }))
    expect(patched.data.name).toBe(`Knäböj (back) ${stamp}`)
    expect(patched.data.code).toBeNull()
    const one = await json<One<{ id: string }>>(await v1('GET', `/exercises/${exerciseId}`, key))
    expect(one.data.id).toBe(exerciseId)
    const tmp = await json<One<{ id: string }>>(await v1('POST', '/exercises', key, { name: `Tillfällig ${stamp}` }))
    const del = await v1('DELETE', `/exercises/${tmp.data.id}`, key)
    expect(del.status).toBe(200)
    expect(await json<unknown>(del)).toEqual({ data: { id: tmp.data.id, deleted: true } })
    expect((await v1('GET', `/exercises/${tmp.data.id}`, key)).status).toBe(404)
  })

  it('POST /workouts with rows inline; PUT …/rows replaces; PATCH meta', async () => {
    const res = await v1('POST', '/workouts', key, { name: 'Ben A', rows: [{ exercise_id: exerciseId, prescription: P }] })
    expect(res.status).toBe(201)
    const { data } = await json<One<{ id: string; rows: Array<{ id: string; position: number; prescription: { sets: unknown[] } }> }>>(res)
    workoutId = data.id
    expect(data.rows).toHaveLength(1)
    expect(data.rows[0].prescription.sets).toHaveLength(2)
    const replaced = await json<One<{ rows: Array<{ id: string; superset_group: string | null }> }>>(await v1('PUT', `/workouts/${workoutId}/rows`, key, {
      rows: [{ id: data.rows[0].id, exercise_id: exerciseId, prescription: P, superset_group: 'A' }, { exercise_id: exerciseId, prescription: { sets: [{ time_s: 60, load: { kind: 'bodyweight' } }] }, superset_group: 'A' }],
    }))
    expect(replaced.data.rows).toHaveLength(2)
    expect(replaced.data.rows[0].id).toBe(data.rows[0].id)
    expect(replaced.data.rows.every((r) => r.superset_group === 'A')).toBe(true)
    const bad = await v1('PUT', `/workouts/${workoutId}/rows`, key, { rows: [{ exercise_id: exerciseId, prescription: { sets: [] } }] })
    expect(bad.status).toBe(400)
    expect((await json<ErrorBody>(bad)).code).toBe('validation_error')
    const meta = await json<One<{ est_duration_min: number }>>(await v1('PATCH', `/workouts/${workoutId}`, key, { est_duration_min: 45 }))
    expect(meta.data.est_duration_min).toBe(45)
    const list = await json<Page<{ id: string; exercise_count: number }>>(await v1('GET', '/workouts', key))
    expect(list.data.find((w) => w.id === workoutId)?.exercise_count).toBe(2)
  })

  it('POST /programs (weekly, days inline); mode lock → 409 resource_conflict mode_locked; PUT …/days', async () => {
    const res = await v1('POST', '/programs', key, {
      name: 'Grundblock', schedule_mode: 'weekly', length_weeks: 2,
      days: [{ week_number: 1, weekday: 1, workout_id: workoutId }, { week_number: 1, weekday: 4, workout_id: workoutId, label: 'Torsdag' }],
    })
    expect(res.status).toBe(201)
    const { data } = await json<One<{ id: string; days: Array<{ id: string; week_number: number; weekday: number }> }>>(res)
    programId = data.id
    expect(data.days).toHaveLength(2)
    const locked = await v1('PATCH', `/programs/${programId}`, key, { schedule_mode: 'sequence' })
    expect(locked.status).toBe(409)
    expect((await json<ErrorBody>(locked)).details?.reason).toBe('mode_locked')
    const days = await json<One<{ days: unknown[] }>>(await v1('PUT', `/programs/${programId}/days`, key, {
      days: [{ id: data.days[0].id, week_number: 1, weekday: 1, workout_id: workoutId }, { week_number: 2, weekday: 1, workout_id: workoutId }, { week_number: 2, weekday: 3, workout_id: null, label: 'Vila' }],
    }))
    expect(days.data.days).toHaveLength(3)
    const seqOnWeekly = await v1('PUT', `/programs/${programId}/days`, key, { days: [{ workout_id: workoutId }] })
    expect(seqOnWeekly.status).toBe(400)
  })

  it('GET /members (coach) → POST /assignments → GET → pause/resume/complete; delete program in use → 409', async () => {
    const members = await json<Page<{ user_id: string; role: string; email: string | null }>>(await v1('GET', '/members', key))
    const athlete = members.data.find((m) => m.user_id === alva.id)
    expect(athlete?.role).toBe('athlete')
    expect(athlete?.email).toBe(alva.email)
    const res = await v1('POST', '/assignments', key, { program_id: programId, athlete_user_id: alva.id })
    expect(res.status).toBe(201)
    const { data } = await json<One<{ id: string; status: string; assigned_by: string; schedule: unknown }>>(res)
    assignmentId = data.id
    expect(data.assigned_by).toBe(owner.id)
    expect(data.status).toBe('active')
    expect(data.schedule).not.toBeNull()
    const again = await v1('POST', '/assignments', key, { program_id: programId, athlete_user_id: alva.id })
    expect(again.status).toBe(409)
    expect((await json<ErrorBody>(again)).code).toBe('resource_conflict')
    const inUse = await v1('DELETE', `/programs/${programId}`, key)
    expect(inUse.status).toBe(409)
    expect((await json<ErrorBody>(inUse)).details?.reason).toBe('program_in_use')
    const one = await json<One<{ days: unknown[] }>>(await v1('GET', `/assignments/${assignmentId}`, key))
    expect(one.data.days).toHaveLength(3)
    const paused = await json<One<{ status: string }>>(await v1('POST', `/assignments/${assignmentId}/pause`, key))
    expect(paused.data.status).toBe('paused')
    const illegal = await v1('POST', `/assignments/${assignmentId}/pause`, key)
    expect(illegal.status).toBe(409)
    const resumed = await json<One<{ status: string }>>(await v1('POST', `/assignments/${assignmentId}/resume`, key))
    expect(resumed.data.status).toBe('active')
    const patched = await json<One<{ notes: string }>>(await v1('PATCH', `/assignments/${assignmentId}`, key, { notes: 'Lugnt tempo' }))
    expect(patched.data.notes).toBe('Lugnt tempo')
    const list = await json<Page<{ id: string }>>(await v1('GET', `/assignments?athlete_user_id=${alva.id}&status=active`, key))
    expect(list.data.map((a) => a.id)).toContain(assignmentId)
  })

  it('idempotency: same key + same body replays (Idempotency-Replayed), different body → 409, failure releases the claim', async () => {
    const idem = `idem-${stamp}-1`
    const r1 = await v1('POST', '/exercises', key, { name: `Idem ${stamp}` }, { 'Idempotency-Key': idem })
    expect(r1.status).toBe(201)
    const first = await json<One<{ id: string }>>(r1)
    const r2 = await v1('POST', '/exercises', key, { name: `Idem ${stamp}` }, { 'Idempotency-Key': idem })
    expect(r2.status).toBe(201)
    expect(r2.headers.get('Idempotency-Replayed')).toBe('true')
    expect((await json<One<{ id: string }>>(r2)).data.id).toBe(first.data.id)
    const { count } = await admin.from('exercises').select('id', { count: 'exact', head: true }).is('org_id', null).eq('name', `Idem ${stamp}`)
    expect(count).toBe(1)
    const r3 = await v1('POST', '/exercises', key, { name: `Idem 2 ${stamp}` }, { 'Idempotency-Key': idem })
    expect(r3.status).toBe(409)
    expect((await json<ErrorBody>(r3)).code).toBe('idempotency_conflict')
    // a failed write releases the claim → the corrected retry with the same key executes
    const idem2 = `idem-${stamp}-2`
    expect((await v1('POST', '/exercises', key, { name: `Bad ${stamp}`, movement_pattern: 'nope' }, { 'Idempotency-Key': idem2 })).status).toBe(400)
    expect((await v1('POST', '/exercises', key, { name: `Good ${stamp}` }, { 'Idempotency-Key': idem2 })).status).toBe(201)
    // the ledger row carries the resource id and is scoped to the org
    const { data: row } = await admin.from('api_idempotency_keys').select('resource_id, response_status').eq('org_id', orgId).eq('idempotency_key', idem).single()
    expect(row).toMatchObject({ resource_id: first.data.id, response_status: 201 })
    expect((await v1('POST', '/exercises', key, { name: 'x' }, { 'Idempotency-Key': 'k'.repeat(201) })).status).toBe(400)
  })

  it('POST /sessions imports a completed session for the key owner through start → verdict → complete', async () => {
    const alvaKey = (await json<MintResponse>(await api('POST', `/api/api-keys/${orgId}`, alva.token, { label: 'Alva', scopes: ['sessions:read', 'sessions:write'] }))).key
    const res = await v1('POST', '/sessions', alvaKey, {
      workout_id: workoutId,
      rows: [
        { position: 0, outcome: 'adjusted', sets: [{ reps: 5, weight_kg: 60 }, { reps: 4, weight_kg: 65, rpe: 9 }], adjustment_note: 'Tungt' },
        { position: 1, outcome: 'done' },
      ],
      athlete_notes: 'Bra pass', rpe_session: 8,
    })
    expect(res.status).toBe(201)
    const { data } = await json<One<{ id: string; status: string; athlete_user_id: string; summary: { done: number; adjusted: number }; logs: Array<{ position: number; outcome: string; weight_kg: number | null }>; rpe_session: number }>>(res)
    expect(data.status).toBe('completed')
    expect(data.athlete_user_id).toBe(alva.id)
    expect(data.summary).toMatchObject({ done: 1, adjusted: 1 })
    expect(data.logs.filter((l) => l.position === 0).map((l) => l.weight_kg)).toEqual([60, 65])
    expect(data.rpe_session).toBe(8)
    // immutable afterwards (the slice 7 trigger) — and readable through v1
    const one = await json<One<{ id: string; logs: unknown[] }>>(await v1('GET', `/sessions/${data.id}`, alvaKey))
    expect(one.data.logs).toHaveLength(3)
    const list = await json<Page<{ id: string }>>(await v1('GET', `/sessions?status=completed&from=2020-01-01T00:00:00Z`, alvaKey))
    expect(list.data.map((s) => s.id)).toContain(data.id)
    expect((await json<Page<unknown>>(await v1('GET', `/sessions?to=2020-01-01T00:00:00Z`, alvaKey))).data).toEqual([])
    // a bad row aborts the import and abandons the started session (no in-progress row lingers)
    const bad = await v1('POST', '/sessions', alvaKey, { workout_id: workoutId, rows: [{ position: 0, outcome: 'flew' }] })
    expect(bad.status).toBe(400)
    const { data: open } = await admin.from('workout_sessions').select('id').eq('org_id', orgId).eq('athlete_user_id', alva.id).eq('status', 'in_progress')
    expect(open ?? []).toEqual([])
    // the coach key lists it; the coach key cannot write another athlete's session (own only)
    const coachList = await json<Page<{ id: string }>>(await v1('GET', `/sessions?athlete_user_id=${alva.id}`, key))
    expect(coachList.data.map((s) => s.id)).toContain(data.id)
  })

  it('POST /sessions import resolves the frozen program_day_id to the day\'s planned item; plan_item_id is the additive alternative; a day with no planned item left → 409 item_not_planned', async () => {
    const alvaKey = (await json<MintResponse>(await api('POST', `/api/api-keys/${orgId}`, alva.token, { label: 'Alva import', scopes: ['sessions:read', 'sessions:write'] }))).key
    const prog = await json<One<{ id: string; days: Array<{ id: string }> }>>(await v1('POST', '/programs', key, {
      name: 'V1 Import', days: [{ workout_id: workoutId }, { workout_id: workoutId }],
    }))
    const days = prog.data.days
    const asg = await json<One<{ id: string }>>(await v1('POST', '/assignments', key, { program_id: prog.data.id, athlete_user_id: alva.id }))
    const assignmentIdV1 = asg.data.id
    const rows = [{ position: 0, outcome: 'done' }, { position: 1, outcome: 'done' }]

    // (a) legacy shape — assignment_id + program_day_id — MUST STILL PASS unchanged: resolved
    // server-side to the day's (only) planned item.
    const viaDay = await v1('POST', '/sessions', alvaKey, { assignment_id: assignmentIdV1, program_day_id: days[0].id, rows })
    expect(viaDay.status).toBe(201)
    expect((await json<One<{ status: string }>>(viaDay)).data.status).toBe('completed')
    const { data: itemsAfterA } = await admin.from('assignment_plan_items').select('id, program_day_id, status').eq('assignment_id', assignmentIdV1).order('position')
    const item1 = itemsAfterA!.find((i) => i.program_day_id === days[0].id)!
    const item2 = itemsAfterA!.find((i) => i.program_day_id === days[1].id)!
    expect(item1.status).toBe('done')
    expect(item2.status).toBe('planned')

    // (b) additive shape — assignment_id + plan_item_id.
    const viaItem = await v1('POST', '/sessions', alvaKey, { assignment_id: assignmentIdV1, plan_item_id: item2.id, rows })
    expect(viaItem.status).toBe(201)
    expect((await json<One<{ status: string }>>(viaItem)).data.status).toBe('completed')
    const { data: itemsAfterB } = await admin.from('assignment_plan_items').select('id, status').eq('id', item2.id)
    expect(itemsAfterB![0].status).toBe('done')

    // (c) both items of the assignment are now done — the day's item is no longer PLANNED.
    const reimport = await v1('POST', '/sessions', alvaKey, { assignment_id: assignmentIdV1, program_day_id: days[0].id, rows: [] })
    expect(reimport.status).toBe(409)
    expect((await json<ErrorBody>(reimport)).details?.reason).toBe('item_not_planned')
  })

  it('POST /sessions import: plan_item_id: null is treated as absent — program_day_id resolution still fires', async () => {
    const alvaKey = (await json<MintResponse>(await api('POST', `/api/api-keys/${orgId}`, alva.token, { label: 'Alva null pin', scopes: ['sessions:read', 'sessions:write'] }))).key
    const prog = await json<One<{ id: string; days: Array<{ id: string }> }>>(await v1('POST', '/programs', key, { name: 'V1 Null Pin', days: [{ workout_id: workoutId }] }))
    const asg = await json<One<{ id: string }>>(await v1('POST', '/assignments', key, { program_id: prog.data.id, athlete_user_id: alva.id }))
    const res = await v1('POST', '/sessions', alvaKey, {
      assignment_id: asg.data.id, plan_item_id: null, program_day_id: prog.data.days[0].id,
      rows: [{ position: 0, outcome: 'done' }, { position: 1, outcome: 'done' }],
    })
    expect(res.status).toBe(201)
    expect((await json<One<{ status: string }>>(res)).data.status).toBe('completed')
  })

  it('POST /sessions import: a foreign assignment_id always 404s regardless of the day\'s plan state (ownership binds before day-resolution)', async () => {
    const veraKey = (await json<MintResponse>(await api('POST', `/api/api-keys/${orgId}`, vera.token, { label: 'Vera', scopes: ['sessions:read', 'sessions:write'] }))).key
    const prog = await json<One<{ id: string; days: Array<{ id: string }> }>>(await v1('POST', '/programs', key, {
      name: 'V1 Foreign', days: [{ workout_id: workoutId }, { workout_id: workoutId }],
    }))
    const veraDays = prog.data.days
    const veraAsg = await json<One<{ id: string }>>(await v1('POST', '/assignments', key, { program_id: prog.data.id, athlete_user_id: vera.id }))
    const veraAssignmentId = veraAsg.data.id
    // Vera completes day 1 herself so it's exhausted; day 2 stays planned.
    const veraCompletes = await v1('POST', '/sessions', veraKey, {
      assignment_id: veraAssignmentId, program_day_id: veraDays[0].id,
      rows: [{ position: 0, outcome: 'done' }, { position: 1, outcome: 'done' }],
    })
    expect(veraCompletes.status).toBe(201)

    const alvaKey = (await json<MintResponse>(await api('POST', `/api/api-keys/${orgId}`, alva.token, { label: 'Alva foreign probe', scopes: ['sessions:read', 'sessions:write'] }))).key
    // Alva tries Vera's assignment against the still-planned day.
    const stillPlanned = await v1('POST', '/sessions', alvaKey, { assignment_id: veraAssignmentId, program_day_id: veraDays[1].id, rows: [] })
    expect(stillPlanned.status).toBe(404)
    expect((await json<ErrorBody>(stillPlanned)).code).toBe('not_found')
    // ...and against the already-exhausted day — same uniform 404, never the 409 that would leak
    // whether the day still had a planned item (the ownership bind runs before day-resolution).
    const exhausted = await v1('POST', '/sessions', alvaKey, { assignment_id: veraAssignmentId, program_day_id: veraDays[0].id, rows: [] })
    expect(exhausted.status).toBe(404)
    expect((await json<ErrorBody>(exhausted)).code).toBe('not_found')
  })

  it('frozen v1 fields survive the cursor drop: cursor_sequence_index + schedule are derived, plan is additive', async () => {
    const a = (await (await v1('GET', `/assignments/${assignmentId}`, key)).json()) as { data: { cursor_sequence_index: number; schedule: { mode: string } | null; plan: { next: unknown } | null; plan_version: number } }
    expect(typeof a.data.cursor_sequence_index).toBe('number')
    expect(a.data.schedule?.mode).toBeTruthy()
    expect(a.data.plan).toBeTruthy()
    expect(a.data.plan_version).toBeGreaterThanOrEqual(1)
  })

  it('GET /me, GET /openapi.json, GET /prompt — generated from the same constants; JWT may read the prompt with ?org_id=', async () => {
    const me = await json<One<{ organization: { id: string; name: string }; key: { scopes: string[] } }>>(await v1('GET', '/me', key))
    expect(me.data.organization).toMatchObject({ id: orgId, name: `V1 ${stamp}` })
    const doc = await json<{ openapi: string; info: { version: string }; servers: Array<{ url: string }>; paths: Record<string, unknown> }>(await v1('GET', '/openapi.json', key))
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.info.version).toBe(V1_VERSION)
    expect(doc.servers[0].url).toBe('http://app.local/api/v1')
    expect(doc.paths['/exercises/{id}']).toBeDefined()
    const prompt = await v1('GET', '/prompt', key)
    expect(prompt.headers.get('content-type')).toContain('text/plain')
    const text = await prompt.text()
    expect(text).toContain(orgId)
    expect(text).toContain(`V1 ${stamp}`)
    expect(text).toContain('http://app.local/api/v1/openapi.json')
    expect(text).toContain('idempotency_conflict')
    expect(text).toContain('percent_rm')
    const viaJwt = await api('GET', `/api/v1/prompt?org_id=${orgId}`, owner.token)
    expect(viaJwt.status).toBe(200)
    expect(await viaJwt.text()).toBe(text)
    expect((await api('GET', `/api/v1/prompt?org_id=${orgId}`, alva.token)).status).toBe(200) // any member may read the prompt
  })

  it('every key write leaves an api_key_audit row (method, path, status, resource id); reads do not', async () => {
    const { data: rows } = await admin.from('api_key_audit').select('method, path, status, resource_id, user_id').eq('api_key_id', keyId).order('created_at', { ascending: true })
    expect(rows && rows.length).toBeGreaterThan(5)
    const created = rows!.find((r) => r.method === 'POST' && r.path === '/api/v1/exercises' && r.status === 201)
    expect(created).toBeDefined()
    expect(created?.resource_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(created?.user_id).toBe(owner.id)
    expect(rows!.some((r) => r.method === 'PATCH' && r.status === 409)).toBe(true) // the mode-lock 409 is audited too
    expect(rows!.every((r) => r.method !== 'GET')).toBe(true)
  })

  it('unknown v1 routes answer the envelope 404; a retired route would answer 410 (lifecycle middleware unit-tested)', async () => {
    const res = await v1('GET', '/nope', key)
    expect(res.status).toBe(404)
    expect((await json<ErrorBody>(res)).code).toBe('not_found')
  })

  it('GDPR export lists the person\'s keys (metadata, never the hash)', async () => {
    const res = await api('GET', '/api/user/gdpr-export', owner.token)
    expect(res.status).toBe(200)
    const body = await json<{ api_keys: Array<Record<string, unknown>> }>(res)
    expect(body.api_keys.length).toBeGreaterThan(0)
    expect(body.api_keys[0]).toMatchObject({ org_id: orgId, label: 'Claude', org_name: `V1 ${stamp}` })
    expect(body.api_keys.every((k) => !('token_hash' in k))).toBe(true)
  })
})
