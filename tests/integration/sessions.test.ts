import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

interface DayDto { id: string; workout_id: string | null; sequence_index: number | null }
interface LogDto {
  id: string; exercise_id: string; workout_exercise_id: string | null; position: number; set_number: number
  outcome: 'done' | 'adjusted' | 'skipped'; reps: number | null; weight_kg: number | null; time_s: number | null; distance_m: number | null
  rpe: number | null; rir: number | null; adjustment_note: string | null; prescribed: { reps?: number; load?: { kind: string; value?: number } } | null
}
interface SessionDto {
  id: string; org_id: string; athlete_user_id: string; assignment_id: string | null; program_day_id: string | null; plan_item_id: string | null; workout_id: string | null
  status: 'in_progress' | 'completed' | 'abandoned'; started_at: string; completed_at: string | null; athlete_notes: string | null; rpe_session: number | null
  corrects_session_id: string | null
  workout: { id: string; name: string }; day: { id: string; label: string | null; sequence_index: number | null; plan_item_id: string | null } | null; program: { id: string; name: string; schedule_mode: string } | null
  summary: { rows_total: number; rows_logged: number; done: number; adjusted: number; skipped: number }
  athlete: { user_id: string; display_name: string }
  snapshot?: { workout: { id: string; name: string }; rows: Array<{ position: number; workout_exercise_id: string; exercise_id: string; exercise: { name: string }; prescription: { sets: unknown[] } }> }
  logs?: LogDto[]
}
interface PlanItemDto { id: string; position: number; status: string; session_id: string | null; program_day_id: string | null; workout: { id: string; name: string } | null }
interface PlanDto { next: PlanItemDto | null; upcoming: PlanItemDto[]; finished: PlanItemDto[]; optional: PlanItemDto[]; plan_version: number }

const P2 = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 85 } }] }
const P1 = { sets: [{ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 75, rm_reps: 1 }, rir: 2 }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)
const put = (path: string, token: string | null, body?: unknown) => api('PUT', path, token, body)
const get = (path: string, token: string | null) => api('GET', path, token)
const NIL = '00000000-0000-0000-0000-000000000000'
const json = async <T,>(res: Response) => (await res.json()) as T

/**
 * Slice 7 — sessions + set logs (docs/ROADMAP.md row 7): start FROM A PLAN ITEM (the athlete's
 * queue, server/assignment-plan/ — not a cursor: any planned item may be started, out of order),
 * the per-exercise verdict (D6), complete through the atomic RPC (D8) which finishes THAT item,
 * abandon, correction (D11), the immutability + hard-delete triggers (D12/D13), and the read models.
 */
describe('sessions', () => {
  let owner: TestUser, coach: TestUser, alva: TestUser, bo: TestUser
  let orgId: string
  let squat: string, lunge: string
  let passA: string, passB: string, passRows: Array<{ id: string; position: number }>
  let seqProgram: string, seqDays: DayDto[]
  let weeklyProgram: string
  let queueProgram: string
  let alvaSeq: string
  const stamp = crypto.randomUUID().slice(0, 6)

  const plan = async (assignmentId: string, token = alva.token): Promise<PlanDto> => json<PlanDto>(await get(`/api/assignments/${orgId}/${assignmentId}/plan`, token))

  beforeAll(async () => {
    ;[owner, coach, alva, bo] = await Promise.all([
      createTestUser('se-owner', 'Jimmy'), createTestUser('se-coach', 'Coach'), createTestUser('se-alva', 'Alva'), createTestUser('se-bo', 'Bo'),
    ])
    orgId = (await createOrgAs(owner, `Sessions ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, alva.id, 'athlete')
    await addMember(orgId, bo.id, 'athlete')
    squat = (await json<{ id: string }>(await post(`/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${EX}`, load_type: 'weight' }))).id
    lunge = (await json<{ id: string }>(await post(`/api/exercises/${orgId}`, owner.token, { name: `Utfall ${EX}`, load_type: 'bodyweight' }))).id
    const wa = await json<{ id: string; rows: Array<{ id: string; position: number }> }>(await post(`/api/workouts/${orgId}`, owner.token, {
      name: 'Pass A', rows: [{ exercise_id: squat, prescription: P2 }, { exercise_id: lunge, prescription: P1, superset_group: 'A' }],
    }))
    passA = wa.id
    passRows = wa.rows
    passB = (await json<{ id: string }>(await post(`/api/workouts/${orgId}`, owner.token, { name: 'Pass B', rows: [{ exercise_id: squat, prescription: P2 }] }))).id
    const seq = await json<{ id: string; days: DayDto[] }>(await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Grund', days: [{ workout_id: passA, label: 'Dag 1 — Ben' }, { workout_id: null, label: 'Vila' }, { workout_id: passB }],
    }))
    seqProgram = seq.id
    seqDays = seq.days
    const weekly = await json<{ id: string }>(await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Veckor', schedule_mode: 'weekly', length_weeks: 1, days: [{ workout_id: passA, week_number: 1, weekday: 1 }],
    }))
    weeklyProgram = weekly.id
    // an all-workout, no-rest-marker, 5-day sequence program — dedicated to the plan-queue tests
    // (out-of-order start, non-planned refusal, race tolerance) so they never fight over which
    // item is a rest marker or exhaust the queue into an auto-completed assignment.
    queueProgram = (await json<{ id: string }>(await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Kö', days: Array.from({ length: 5 }, () => ({ workout_id: passA })),
    }))).id
    alvaSeq = (await json<{ id: string }>(await post(`/api/assignments/${orgId}/self`, alva.token, { program_id: seqProgram }))).id
  })
  afterAll(async () => {
    await deleteOrg(orgId) // cascades sessions + logs + plan items (the hard-delete guard lets cascades through)
    await Promise.all([owner, coach, alva, bo].map((u) => deleteTestUser(u.id)))
  })

  let s1: string
  let s1ItemId: string

  it('start from the next plan item: 201, snapshot freezes workout + rows (template ids) + day (+ plan_item_id) + program; athlete = caller (G5); server keys dropped', async () => {
    const p0 = await plan(alvaSeq)
    s1ItemId = p0.next!.id
    const res = await post(`/api/sessions/${orgId}`, alva.token, {
      assignment_id: alvaSeq, plan_item_id: s1ItemId,
      athlete_user_id: bo.id, status: 'completed', prescription_snapshot: { pwned: true }, org_id: NIL, completed_at: '2020-01-01',
    })
    expect(res.status).toBe(201)
    const s = await json<SessionDto>(res)
    s1 = s.id
    expect(s.org_id).toBe(orgId)
    expect(s.athlete_user_id).toBe(alva.id)
    expect(s.athlete.display_name).toBe('Alva')
    expect(s.assignment_id).toBe(alvaSeq)
    expect(s.program_day_id).toBe(seqDays[0].id)
    expect(s.plan_item_id).toBe(s1ItemId)
    expect(s.workout_id).toBe(passA)
    expect(s.status).toBe('in_progress')
    expect(s.completed_at).toBeNull()
    expect(s.workout.name).toBe('Pass A')
    expect(s.day?.label).toBe('Dag 1 — Ben')
    expect(s.day?.sequence_index).toBe(1)
    expect(s.day?.plan_item_id).toBe(s1ItemId)
    expect(s.program).toEqual({ id: seqProgram, name: 'Grund', schedule_mode: 'sequence' })
    expect(s.snapshot?.rows.map((r) => [r.position, r.workout_exercise_id, r.exercise_id, r.exercise.name, r.prescription.sets.length])).toEqual([
      [0, passRows[0].id, squat, `Knäböj ${EX}`, 2], [1, passRows[1].id, lunge, `Utfall ${EX}`, 1],
    ])
    expect(s.summary).toEqual({ rows_total: 2, rows_logged: 0, done: 0, adjusted: 0, skipped: 0 })
    expect(s.logs).toEqual([])
  })

  it('a second start while one is in progress → 409 session_in_progress + the open session id (D3)', async () => {
    const res = await post(`/api/sessions/${orgId}`, alva.token, { assignment_id: alvaSeq, plan_item_id: s1ItemId })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'session_in_progress', session_id: s1 })
    const adhoc = await post(`/api/sessions/${orgId}`, alva.token, { workout_id: passB })
    expect(adhoc.status).toBe(409)
  })

  it('start refusals: rest day 400, foreign/unknown item 404, bad body 400, non-own assignment 404, paused 409, deleted workout 409', async () => {
    // Bo has no open session — use him for the refusals
    const boSeq = (await json<{ id: string }>(await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: seqProgram }))).id
    const boPlan0 = await plan(boSeq, bo.token)
    // starting a non-next item is allowed — probe the rest marker (day 2) directly, out of order
    const restItem = [boPlan0.next, ...boPlan0.upcoming].find((i) => i?.program_day_id === seqDays[1].id) as PlanItemDto
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boSeq, plan_item_id: restItem.id }))).error)).toBe('rest_day')
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boSeq, plan_item_id: NIL }))).error)).toBe('not_found')
    expect((await post(`/api/sessions/${orgId}`, bo.token, {})).status).toBe(400)
    expect((await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boSeq, plan_item_id: boPlan0.next!.id, workout_id: passB })).status).toBe(400)
    expect((await post(`/api/sessions/${orgId}`, bo.token, 'x')).status).toBe(400)
    // Alva's assignment from Bo → uniform 404 (G6 in the engine)
    const foreign = await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: alvaSeq, plan_item_id: s1ItemId })
    expect(foreign.status).toBe(404)
    expect(await foreign.json()).toEqual({ error: 'not_found' })
    // a coach cannot start on Bo's behalf either — the assignment is Bo's, so 404 from the coach's point of view
    expect((await post(`/api/sessions/${orgId}`, coach.token, { assignment_id: boSeq, plan_item_id: boPlan0.next!.id })).status).toBe(404)
    // paused → 409 not_active
    expect((await post(`/api/assignments/${orgId}/${boSeq}/pause`, bo.token)).status).toBe(200)
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boSeq, plan_item_id: boPlan0.next!.id }))).error)).toBe('not_active')
    expect((await post(`/api/assignments/${orgId}/${boSeq}/resume`, bo.token)).status).toBe(200)
    // deleted workout on the day → 409 workout_unavailable (soft delete Pass B, then restore via service role)
    expect((await api('DELETE', `/api/workouts/${orgId}/${passB}`, owner.token)).status).toBe(204)
    const boPlan1 = await plan(boSeq, bo.token)
    const passBItem = boPlan1.upcoming.find((i) => i.workout?.id === passB || i.program_day_id === seqDays[2].id) as PlanItemDto
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boSeq, plan_item_id: passBItem.id }))).error)).toBe('workout_unavailable')
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}`, bo.token, { workout_id: passB }))).error)).toBe('invalid_workout')
    await admin.from('workouts').update({ deleted_at: null }).eq('id', passB)
    expect((await post(`/api/assignments/${orgId}/${boSeq}/cancel`, bo.token)).status).toBe(200)
  })

  it('the plan queue (bo, dedicated 5-item program): starting a non-next item is allowed; completing it finishes THAT item and next stays; a non-planned item refuses (409); race tolerance — skip meanwhile, then complete still succeeds', async () => {
    // fresh queue: bo has no open session and no open assignment on queueProgram yet
    const boQueue = (await json<{ id: string }>(await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: queueProgram }))).id
    const p0 = await plan(boQueue, bo.token)
    expect(p0.upcoming.length).toBeGreaterThanOrEqual(2)

    // 1) out-of-order start is allowed and completes THAT item — the whole point of the queue
    const later = p0.upcoming[1]
    const s = await json<{ id: string }>(await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boQueue, plan_item_id: later.id }))
    expect((await post(`/api/sessions/${orgId}/${s.id}/complete`, bo.token, {})).status).toBe(200)
    const p1 = await plan(boQueue, bo.token)
    expect(p1.next?.id).toBe(p0.next?.id) // next did not move
    const finishedLater = p1.finished.find((i) => i.id === later.id)
    expect(finishedLater?.status).toBe('done')
    expect(finishedLater?.session_id).toBe(s.id)

    // 2) a non-planned item refuses to start (409 item_not_planned) — skip the (still untouched) next item
    const nextItem = p1.next!
    expect((await post(`/api/assignments/${orgId}/${boQueue}/plan/items/${nextItem.id}/skip`, bo.token, { reason: 'Testar' })).status).toBe(200)
    const refused = await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boQueue, plan_item_id: nextItem.id })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'item_not_planned' })

    // 3) race tolerance: start a session from the new next item, skip it via the plan route while
    // the session is open (another tab), then complete — 200, the item stays 'skipped' untouched
    // (the RPC's tolerant branch: a logged workout is never lost to a race)
    const p2 = await plan(boQueue, bo.token)
    const raceItem = p2.next!
    const raceSession = await json<{ id: string }>(await post(`/api/sessions/${orgId}`, bo.token, { assignment_id: boQueue, plan_item_id: raceItem.id }))
    expect((await post(`/api/assignments/${orgId}/${boQueue}/plan/items/${raceItem.id}/skip`, bo.token, { reason: 'Ombokad' })).status).toBe(200)
    const raceDone = await post(`/api/sessions/${orgId}/${raceSession.id}/complete`, bo.token, {})
    expect(raceDone.status).toBe(200)
    expect((await json<SessionDto>(raceDone)).status).toBe('completed')
    const { data: raceRow } = await admin.from('assignment_plan_items').select('status, session_id').eq('id', raceItem.id).single()
    expect(raceRow?.status).toBe('skipped')
    expect(raceRow?.session_id).toBeNull()
  })

  it('verdicts: done copies the prescription, adjusted takes the athlete\'s sets, skipped logs nulls; re-tapping replaces; coach → 403; bad position 404', async () => {
    const done = await put(`/api/sessions/${orgId}/${s1}/rows/0`, alva.token, { outcome: 'done' })
    expect(done.status).toBe(200)
    let s = await json<SessionDto>(done)
    expect(s.logs?.map((l) => [l.position, l.set_number, l.outcome, l.reps, l.weight_kg, l.exercise_id, l.workout_exercise_id])).toEqual([
      [0, 1, 'done', 5, 80, squat, passRows[0].id], [0, 2, 'done', 5, 85, squat, passRows[0].id],
    ])
    expect(s.logs?.[0].prescribed).toEqual({ reps: 5, load: { kind: 'kg', value: 80 } })
    expect(s.summary).toEqual({ rows_total: 2, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 })

    // done on the range/percent row: reps = min, weight null, rir copied
    s = await json<SessionDto>(await put(`/api/sessions/${orgId}/${s1}/rows/1`, alva.token, { outcome: 'done' }))
    const l1 = s.logs?.filter((l) => l.position === 1) ?? []
    expect(l1.map((l) => [l.reps, l.weight_kg, l.rir])).toEqual([[6, null, 2]])

    // adjusted replaces the whole row: 3 sets, third has no plan
    const adj = await put(`/api/sessions/${orgId}/${s1}/rows/0`, alva.token, {
      outcome: 'adjusted', adjustment_note: 'Tog 3 set', sets: [{ reps: 5, weight_kg: 80 }, { reps: 4, weight_kg: 82.5, rpe: 9 }, { reps: 3, weight_kg: 82.5 }],
    })
    expect(adj.status).toBe(200)
    s = await json<SessionDto>(adj)
    const l0 = s.logs?.filter((l) => l.position === 0) ?? []
    expect(l0.map((l) => [l.set_number, l.outcome, l.reps, l.weight_kg, l.rpe, l.adjustment_note, l.prescribed?.load?.value ?? null])).toEqual([
      [1, 'adjusted', 5, 80, null, 'Tog 3 set', 80], [2, 'adjusted', 4, 82.5, 9, 'Tog 3 set', 85], [3, 'adjusted', 3, 82.5, null, 'Tog 3 set', null],
    ])
    expect(s.summary).toEqual({ rows_total: 2, rows_logged: 2, done: 1, adjusted: 1, skipped: 0 })

    // skipped replaces again
    s = await json<SessionDto>(await put(`/api/sessions/${orgId}/${s1}/rows/1`, alva.token, { outcome: 'skipped', adjustment_note: 'Ont i knät' }))
    expect(s.logs?.filter((l) => l.position === 1).map((l) => [l.outcome, l.reps, l.adjustment_note])).toEqual([['skipped', null, 'Ont i knät']])
    expect(s.summary.skipped).toBe(1)

    // validation
    expect((await put(`/api/sessions/${orgId}/${s1}/rows/0`, alva.token, { outcome: 'adjusted' })).status).toBe(400)
    expect((await put(`/api/sessions/${orgId}/${s1}/rows/0`, alva.token, { outcome: 'maybe' })).status).toBe(400)
    // a position outside the snapshot → 404
    expect((await put(`/api/sessions/${orgId}/${s1}/rows/9`, alva.token, { outcome: 'done' })).status).toBe(404)
    expect((await put(`/api/sessions/${orgId}/${s1}/rows/abc`, alva.token, { outcome: 'done' })).status).toBe(404)
    // the coach reads the session but cannot write a verdict (self-only, D15)
    expect((await get(`/api/sessions/${orgId}/${s1}`, coach.token)).status).toBe(200)
    const coachWrite = await put(`/api/sessions/${orgId}/${s1}/rows/0`, coach.token, { outcome: 'done' })
    expect(coachWrite.status).toBe(403)
    expect(await coachWrite.json()).toEqual({ error: 'forbidden' })
  })

  it('complete finishes the started plan item (D8): the plan shows it done with this session id; RPE + note stored; a second complete → 409', async () => {
    const before = await plan(alvaSeq)
    expect(before.next?.id).toBe(s1ItemId)
    const res = await post(`/api/sessions/${orgId}/${s1}/complete`, alva.token, { athlete_notes: ' Bra pass ', rpe_session: 7.5, status: 'abandoned' })
    expect(res.status).toBe(200)
    const s = await json<SessionDto>(res)
    expect(s.status).toBe('completed')
    expect(s.completed_at).not.toBeNull()
    expect(s.athlete_notes).toBe('Bra pass')
    expect(s.rpe_session).toBe(7.5)
    const after = await plan(alvaSeq)
    expect(after.finished.some((i) => i.id === s1ItemId && i.status === 'done' && i.session_id === s1)).toBe(true)
    expect(after.next?.id).not.toBe(s1ItemId)
    // terminal: no more verdicts, no second complete, no abandon
    expect((await put(`/api/sessions/${orgId}/${s1}/rows/0`, alva.token, { outcome: 'done' })).status).toBe(409)
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}/${s1}/complete`, alva.token, {}))).error)).toBe('not_in_progress')
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}/${s1}/abandon`, alva.token))).error)).toBe('invalid_transition')
  })

  it('weekly + ad hoc sessions complete without touching any plan item beyond their own; abandon keeps the logs', async () => {
    const wk = (await json<{ id: string }>(await post(`/api/assignments/${orgId}/self`, alva.token, { program_id: weeklyProgram }))).id
    const wp0 = await plan(wk)
    const ws = await json<SessionDto>(await post(`/api/sessions/${orgId}`, alva.token, { assignment_id: wk, plan_item_id: wp0.next!.id }))
    expect(ws.program?.schedule_mode).toBe('weekly')
    expect((await put(`/api/sessions/${orgId}/${ws.id}/rows/0`, alva.token, { outcome: 'done' })).status).toBe(200)
    expect((await post(`/api/sessions/${orgId}/${ws.id}/complete`, alva.token, {})).status).toBe(200)
    const wp1 = await plan(wk)
    expect(wp1.finished.some((i) => i.id === wp0.next!.id && i.status === 'done')).toBe(true)
    // ad hoc → abandon
    const ad = await json<SessionDto>(await post(`/api/sessions/${orgId}`, alva.token, { workout_id: passB }))
    expect(ad.assignment_id).toBeNull()
    expect(ad.plan_item_id).toBeNull()
    expect(ad.program).toBeNull()
    expect(ad.day).toBeNull()
    expect((await put(`/api/sessions/${orgId}/${ad.id}/rows/0`, alva.token, { outcome: 'skipped' })).status).toBe(200)
    const ab = await json<SessionDto>(await post(`/api/sessions/${orgId}/${ad.id}/abandon`, alva.token))
    expect(ab.status).toBe('abandoned')
    expect(ab.logs?.length).toBe(2)
    expect(ab.completed_at).toBeNull()
    // abandoned: no verdicts, no complete, no correction
    expect((await put(`/api/sessions/${orgId}/${ad.id}/rows/0`, alva.token, { outcome: 'done' })).status).toBe(409)
    expect((await post(`/api/sessions/${orgId}/${ad.id}/complete`, alva.token, {})).status).toBe(409)
    expect((await post(`/api/sessions/${orgId}/${ad.id}/correct`, alva.token)).status).toBe(409)
    // the DB refuses a late insert into an abandoned session too
    const late = await admin.from('set_logs').insert({ session_id: ad.id, exercise_id: squat, position: 5, set_number: 1, outcome: 'done' })
    expect(late.error?.message).toContain('session_not_in_progress')
    // Alva has no open session now → a start works again
    const again = await json<SessionDto>(await post(`/api/sessions/${orgId}`, alva.token, { workout_id: passB }))
    expect((await post(`/api/sessions/${orgId}/${again.id}/abandon`, alva.token)).status).toBe(200)
  })

  it('immutability + hard-delete triggers (D12/D13): service-role UPDATE/INSERT/DELETE on a completed session\'s logs and record fields fail; soft delete allowed; direct DELETE refused', async () => {
    const { data: logs } = await admin.from('set_logs').select('id, session_id, exercise_id').eq('session_id', s1)
    expect((logs ?? []).length).toBeGreaterThan(0)
    const upd = await admin.from('set_logs').update({ reps: 99 }).eq('id', logs![0].id)
    expect(upd.error?.message).toContain('session_completed_immutable')
    const ins = await admin.from('set_logs').insert({ session_id: s1, exercise_id: squat, position: 0, set_number: 9, outcome: 'done' })
    expect(ins.error?.message).toContain('session_completed_immutable')
    const del = await admin.from('set_logs').delete().eq('id', logs![0].id)
    expect(del.error?.message).toMatch(/hard_delete_blocked|session_completed_immutable/) // both guards refuse; the first to fire wins
    // 2026-12-16: the note and the effort may change on a finished session (server/session/notes.ts); its times may not
    const notes = await admin.from('workout_sessions').update({ athlete_notes: 'changed later' }).eq('id', s1)
    expect(notes.error).toBeNull()
    const times = await admin.from('workout_sessions').update({ started_at: '2020-01-01T00:00:00Z' }).eq('id', s1)
    expect(times.error?.message).toContain('session_completed_immutable')
    const status = await admin.from('workout_sessions').update({ status: 'in_progress', completed_at: null }).eq('id', s1)
    expect(status.error?.message).toContain('session_completed_immutable')
    const hard = await admin.from('workout_sessions').delete().eq('id', s1)
    expect(hard.error?.message).toContain('hard_delete_blocked')
    // soft delete is the ONE allowed change — and revert it (history must still show s1)
    const soft = await admin.from('workout_sessions').update({ deleted_at: new Date().toISOString() }).eq('id', s1)
    expect(soft.error).toBeNull()
    expect((await get(`/api/sessions/${orgId}/${s1}`, alva.token)).status).toBe(404)
    await admin.from('workout_sessions').update({ deleted_at: null }).eq('id', s1)
    expect((await get(`/api/sessions/${orgId}/${s1}`, alva.token)).status).toBe(200)
    // a logged exercise cannot be hard-deleted (FK NO ACTION)
    const exDel = await admin.from('exercises').delete().eq('id', squat)
    expect(exDel.error).not.toBeNull()
  })

  it('read models: mine (newest first, summaries, no logs), coach list with filters, athlete list = own only, single read, limits', async () => {
    const mine = await json<SessionDto[]>(await get(`/api/sessions/${orgId}/mine`, alva.token))
    expect(mine.length).toBe(4) // s1, the weekly session, the ad hoc + its abandoned successor
    expect(mine.every((x) => x.athlete_user_id === alva.id)).toBe(true)
    expect(mine[0].logs).toBeUndefined()
    expect(mine[0].snapshot).toBeUndefined()
    expect(mine[0].workout.name).toBeTruthy()
    for (let i = 1; i < mine.length; i++) expect(mine[i - 1].started_at >= mine[i].started_at).toBe(true)
    const completedOnly = await json<SessionDto[]>(await get(`/api/sessions/${orgId}/mine?status=completed`, alva.token))
    expect(completedOnly.every((x) => x.status === 'completed')).toBe(true)
    expect((await get(`/api/sessions/${orgId}/mine?status=open`, alva.token)).status).toBe(400)
    expect((await get(`/api/sessions/${orgId}/mine?limit=0`, alva.token)).status).toBe(400)
    expect((await json<SessionDto[]>(await get(`/api/sessions/${orgId}/mine?limit=2`, alva.token))).length).toBe(2)
    // coach list: everything; filters
    const all = await json<SessionDto[]>(await get(`/api/sessions/${orgId}`, coach.token))
    expect(all.length).toBeGreaterThanOrEqual(mine.length)
    const alvaOnly = await json<SessionDto[]>(await get(`/api/sessions/${orgId}?athlete_user_id=${alva.id}`, coach.token))
    expect(alvaOnly.length).toBe(mine.length)
    const byAssignment = await json<SessionDto[]>(await get(`/api/sessions/${orgId}?assignment_id=${alvaSeq}`, coach.token))
    expect(byAssignment.every((x) => x.assignment_id === alvaSeq)).toBe(true)
    expect(byAssignment.length).toBe(1) // s1 (the correction test below adds a second, later)
    expect((await get(`/api/sessions/${orgId}?athlete_user_id=nope`, coach.token)).status).toBe(400)
    // athlete list = own only; a foreign athlete filter → uniform 404
    const boList = await json<SessionDto[]>(await get(`/api/sessions/${orgId}`, bo.token))
    expect(boList.every((x) => x.athlete_user_id === bo.id)).toBe(true)
    expect((await get(`/api/sessions/${orgId}?athlete_user_id=${alva.id}`, bo.token)).status).toBe(404)
    // single read: coach + self ok, another athlete 404, unknown 404
    const one = mine[0].id
    expect((await get(`/api/sessions/${orgId}/${one}`, coach.token)).status).toBe(200)
    expect((await get(`/api/sessions/${orgId}/${one}`, alva.token)).status).toBe(200)
    expect((await get(`/api/sessions/${orgId}/${one}`, bo.token)).status).toBe(404)
    expect((await get(`/api/sessions/${orgId}/${NIL}`, alva.token)).status).toBe(404)
    expect((await get(`/api/sessions/${orgId}/not-a-uuid`, alva.token)).status).toBe(404)
  })

  it('correction (D11): a new in-progress session with the copied logs + plan_item_id; completing it soft-deletes the source and re-points the plan item\'s session link at the correction (fix round 1, IMPORTANT 2 — the original is soft-deleted, the queue must never link a 404); the coach cannot correct', async () => {
    const before = await json<SessionDto>(await get(`/api/sessions/${orgId}/${s1}`, alva.token))
    expect((await post(`/api/sessions/${orgId}/${s1}/correct`, coach.token)).status).toBe(403)
    const res = await post(`/api/sessions/${orgId}/${s1}/correct`, alva.token)
    expect(res.status).toBe(201)
    const c = await json<SessionDto>(res)
    expect(c.status).toBe('in_progress')
    expect(c.corrects_session_id).toBe(s1)
    expect(c.assignment_id).toBe(alvaSeq)
    expect(c.plan_item_id).toBe(s1ItemId)
    expect(c.snapshot).toEqual(before.snapshot)
    expect(c.logs?.map((l) => [l.position, l.set_number, l.outcome, l.reps, l.weight_kg])).toEqual(before.logs?.map((l) => [l.position, l.set_number, l.outcome, l.reps, l.weight_kg]))
    expect(c.logs?.every((l) => !before.logs?.some((b) => b.id === l.id))).toBe(true) // fresh ids
    // a second correction while this one is open → 409 session_in_progress
    expect(((await json<{ error: string }>(await post(`/api/sessions/${orgId}/${s1}/correct`, alva.token))).error)).toBe('session_in_progress')
    // the source is untouched while the correction is open
    expect((await get(`/api/sessions/${orgId}/${s1}`, alva.token)).status).toBe(200)
    const planBefore = await plan(alvaSeq)
    // fix a row, complete → the source is superseded; the plan item stays 'done' (already finished by
    // the original) but its session_id is re-pointed at the correction (fix round 1, IMPORTANT 2) —
    // the original is about to be soft-deleted, and the queue must never link to a 404.
    expect((await put(`/api/sessions/${orgId}/${c.id}/rows/1`, alva.token, { outcome: 'done' })).status).toBe(200)
    const done = await json<SessionDto>(await post(`/api/sessions/${orgId}/${c.id}/complete`, alva.token, { athlete_notes: 'rättad' }))
    expect(done.status).toBe('completed')
    expect(done.summary.skipped).toBe(0)
    expect((await get(`/api/sessions/${orgId}/${s1}`, alva.token)).status).toBe(404)
    const { data: src } = await admin.from('workout_sessions').select('deleted_at, status').eq('id', s1).single()
    expect(src?.status).toBe('completed')
    expect(src?.deleted_at).not.toBeNull()
    const planAfter = await plan(alvaSeq)
    const itemFinished = planAfter.finished.find((i) => i.id === s1ItemId)
    expect(itemFinished?.status).toBe('done')
    expect(itemFinished?.session_id).toBe(c.id) // re-pointed at the CORRECTION, not the soft-deleted original
    expect(planAfter.finished.length).toBe(planBefore.finished.length)
    // the queue link resolves — the athlete can actually open the session it points to
    expect((await get(`/api/sessions/${orgId}/${itemFinished!.session_id}`, alva.token)).status).toBe(200)
    // history: the correction is listed, the source is not
    const mine = await json<SessionDto[]>(await get(`/api/sessions/${orgId}/mine`, alva.token))
    expect(mine.some((x) => x.id === c.id)).toBe(true)
    expect(mine.some((x) => x.id === s1)).toBe(false)
  })

  it('unauthenticated → 401; a non-member → 403 on every verb', async () => {
    expect((await get(`/api/sessions/${orgId}/mine`, null)).status).toBe(401)
    const outsider = await createTestUser('se-out')
    try {
      for (const [m, p, body] of [
        ['GET', `/api/sessions/${orgId}`], ['GET', `/api/sessions/${orgId}/mine`], ['POST', `/api/sessions/${orgId}`, { workout_id: passB }],
        ['GET', `/api/sessions/${orgId}/${s1}`], ['PUT', `/api/sessions/${orgId}/${s1}/rows/0`, { outcome: 'done' }],
        ['POST', `/api/sessions/${orgId}/${s1}/complete`, {}], ['POST', `/api/sessions/${orgId}/${s1}/abandon`], ['POST', `/api/sessions/${orgId}/${s1}/correct`],
      ] as Array<['GET' | 'POST' | 'PUT', string, unknown?]>) {
        const res = await api(m, p, outsider.token, body)
        expect(res.status, `${m} ${p}`).toBe(403)
      }
    } finally {
      await deleteTestUser(outsider.id)
    }
  })
})
