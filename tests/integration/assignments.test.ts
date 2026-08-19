import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface DayDto { id: string; workout_id: string | null; sequence_index: number | null; week_number: number | null; weekday: number | null; slot: number; label: string | null }
interface ScheduleDto {
  mode: 'sequence' | 'weekly'
  phase: 'upcoming' | 'active' | 'ended'
  next: DayDto | null
  next_date: string | null
  today: DayDto[]
  progress: { done: number; total: number }
  week: number | null
  weekday: number | null
  cursor: number | null
}
interface Dto {
  id: string
  org_id: string
  program_id: string
  athlete_user_id: string
  assigned_by: string | null
  status: 'active' | 'paused' | 'completed' | 'cancelled'
  start_date: string
  cursor_sequence_index: number
  notes: string | null
  ended_at: string | null
  program: { id: string; name: string; schedule_mode: string; length_weeks: number | null; deleted: boolean } | null
  athlete: { user_id: string; display_name: string }
  schedule: ScheduleDto | null
  days?: DayDto[]
}

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)
const NIL = '00000000-0000-0000-0000-000000000000'

/**
 * Slice 6 — assignments + the next-workout engine (docs/ROADMAP.md row 6): coach assign +
 * self-assign through ONE engine, the one-open rule, the status machine, the cursor engine
 * (advance), the computed schedule on every read, and the program locks (mode + delete).
 */
describe('assignments', () => {
  let owner: TestUser, coach: TestUser, alva: TestUser, bo: TestUser, outsider: TestUser
  let orgId: string
  let passA: string, passB: string
  let seqProgram: string, seqDays: DayDto[]
  let weeklyProgram: string
  let emptyProgram: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, coach, alva, bo, outsider] = await Promise.all([
      createTestUser('as-owner', 'Jimmy'), createTestUser('as-coach', 'Coach'), createTestUser('as-alva', 'Alva'), createTestUser('as-bo', 'Bo'), createTestUser('as-out', 'Utanför'),
    ])
    orgId = (await createOrgAs(owner, `Assign ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, alva.id, 'athlete')
    await addMember(orgId, bo.id, 'athlete')
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: 'Knäböj' })).json()) as { id: string }).id
    const mk = async (name: string) => ((await (await post(`/api/workouts/${orgId}`, owner.token, { name, rows: [{ exercise_id: ex, prescription: P }] })).json()) as { id: string }).id
    passA = await mk('Pass A')
    passB = await mk('Pass B')
    const seq = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Grund', days: [{ workout_id: passA }, { workout_id: passB }, { workout_id: null, label: 'Vila' }, { workout_id: passA, is_optional: true }],
    })).json()) as { id: string; days: DayDto[] }
    seqProgram = seq.id
    seqDays = seq.days
    weeklyProgram = ((await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Veckor', schedule_mode: 'weekly', length_weeks: 2,
      days: [{ workout_id: passA, week_number: 1, weekday: 1 }, { workout_id: passB, week_number: 1, weekday: 4 }, { workout_id: passA, week_number: 2, weekday: 1 }],
    })).json()) as { id: string }).id
    emptyProgram = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: 'Tomt' })).json()) as { id: string }).id
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, coach, alva, bo, outsider].map((u) => deleteTestUser(u.id)))
  })

  let alvaSeq: string

  it('coach assigns: 201 with defaults, computed schedule, program summary + athlete name; server-owned keys from the body are dropped (G5)', async () => {
    const res = await post(`/api/assignments/${orgId}`, coach.token, {
      program_id: seqProgram, athlete_user_id: alva.id, notes: '  Kör lugnt.  ',
      org_id: NIL, status: 'completed', cursor_sequence_index: 3, assigned_by: alva.id, ended_at: '2020-01-01',
    })
    expect(res.status).toBe(201)
    const a = (await res.json()) as Dto
    alvaSeq = a.id
    expect(a.org_id).toBe(orgId)
    expect(a.program_id).toBe(seqProgram)
    expect(a.athlete_user_id).toBe(alva.id)
    expect(a.assigned_by).toBe(coach.id)
    expect(a.status).toBe('active')
    expect(a.cursor_sequence_index).toBe(0)
    expect(a.notes).toBe('Kör lugnt.')
    expect(a.ended_at).toBeNull()
    expect(a.start_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(a.program?.name).toBe('Grund')
    expect(a.program?.schedule_mode).toBe('sequence')
    expect(a.athlete.display_name).toBe('Alva')
    expect(a.schedule?.mode).toBe('sequence')
    expect(a.schedule?.phase).toBe('active')
    expect(a.schedule?.next?.id).toBe(seqDays[0].id)
    expect(a.schedule?.progress).toEqual({ done: 0, total: 4 })
    expect(a.days?.length).toBe(4)
  })

  it('a second open assignment on the same program → 409 already_assigned; a different program is fine', async () => {
    const dup = await post(`/api/assignments/${orgId}`, owner.token, { program_id: seqProgram, athlete_user_id: alva.id })
    expect(dup.status).toBe(409)
    expect(((await dup.json()) as { error: string }).error).toBe('already_assigned')
    const other = await post(`/api/assignments/${orgId}`, owner.token, { program_id: emptyProgram, athlete_user_id: alva.id })
    expect(other.status).toBe(201)
    const o = (await other.json()) as Dto
    expect(o.schedule?.phase).toBe('ended') // empty program: 0/0 (D6)
    expect(o.schedule?.progress).toEqual({ done: 0, total: 0 })
    // cleanup for later "mine" assertions: cancel it
    expect((await post(`/api/assignments/${orgId}/${o.id}/cancel`, owner.token)).status).toBe(200)
  })

  it('validation: bad body / program / athlete / start_date / notes → 400 with fixed identifiers', async () => {
    const cases: Array<[unknown, string]> = [
      [null, 'invalid_body'],
      [{ athlete_user_id: alva.id }, 'invalid_program'],
      [{ program_id: 'nope', athlete_user_id: alva.id }, 'invalid_program'],
      [{ program_id: NIL, athlete_user_id: alva.id }, 'invalid_program'],
      [{ program_id: weeklyProgram }, 'invalid_athlete'],
      [{ program_id: weeklyProgram, athlete_user_id: outsider.id }, 'invalid_athlete'], // not a member
      [{ program_id: weeklyProgram, athlete_user_id: alva.id, start_date: '2026-02-30' }, 'invalid_start_date'],
      [{ program_id: weeklyProgram, athlete_user_id: alva.id, start_date: '19/8/2026' }, 'invalid_start_date'],
      [{ program_id: weeklyProgram, athlete_user_id: alva.id, notes: 'x'.repeat(1001) }, 'invalid_notes'],
    ]
    for (const [body, err] of cases) {
      const res = await post(`/api/assignments/${orgId}`, owner.token, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(((await res.json()) as { error: string }).error).toBe(err)
    }
  })

  it('a soft-deleted program cannot be assigned (400 invalid_program)', async () => {
    const tmp = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: 'Tillfälligt' })).json()) as { id: string }).id
    expect((await api('DELETE', `/api/programs/${orgId}/${tmp}`, owner.token)).status).toBe(204)
    const res = await post(`/api/assignments/${orgId}`, owner.token, { program_id: tmp, athlete_user_id: alva.id })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('invalid_program')
  })

  let boWeekly: string

  it('self-assign: any member follows a program (assigned_by = self); notes/athlete in the body are ignored; weekly schedule anchored on start_date', async () => {
    const res = await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: weeklyProgram, start_date: '2026-08-19', athlete_user_id: alva.id, notes: 'nope' })
    expect(res.status).toBe(201)
    const a = (await res.json()) as Dto
    boWeekly = a.id
    expect(a.athlete_user_id).toBe(bo.id)
    expect(a.assigned_by).toBe(bo.id)
    expect(a.notes).toBeNull()
    expect(a.start_date).toBe('2026-08-19')
    expect(a.program?.schedule_mode).toBe('weekly')
    // read with an explicit date: Thursday of week 1
    const read = (await (await api('GET', `/api/assignments/${orgId}/${a.id}?date=2026-08-20`, bo.token)).json()) as Dto
    expect(read.schedule?.week).toBe(1)
    expect(read.schedule?.weekday).toBe(4)
    expect(read.schedule?.today.length).toBe(1)
    expect(read.schedule?.next?.week_number).toBe(1)
    expect(read.schedule?.next_date).toBe('2026-08-20')
    expect(read.schedule?.progress).toEqual({ done: 1, total: 2 })
    // a week later, Tuesday: nothing today, next is week 2 Monday? no — that was yesterday; nothing left → ended
    const later = (await (await api('GET', `/api/assignments/${orgId}/${a.id}?date=2026-08-25`, bo.token)).json()) as Dto
    expect(later.schedule?.phase).toBe('ended')
    // coaches can self-assign too (they train)
    const c = await post(`/api/assignments/${orgId}/self`, coach.token, { program_id: emptyProgram })
    expect(c.status).toBe(201)
    expect((await post(`/api/assignments/${orgId}/${((await c.json()) as Dto).id}/cancel`, coach.token)).status).toBe(200)
    // self twice → 409
    expect((await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: weeklyProgram })).status).toBe(409)
    // invalid date param → 400
    expect((await api('GET', `/api/assignments/${orgId}/${a.id}?date=igår`, bo.token)).status).toBe(400)
  })

  it('coach list: every assignment, filters by athlete / program / status(open); athlete list: own rows only', async () => {
    const all = (await (await api('GET', `/api/assignments/${orgId}`, coach.token)).json()) as Dto[]
    expect(all.length).toBeGreaterThanOrEqual(3)
    expect(all.some((a) => a.athlete_user_id === alva.id)).toBe(true)
    expect(all.some((a) => a.athlete_user_id === bo.id)).toBe(true)
    // open first
    const firstTerminal = all.findIndex((a) => a.status === 'completed' || a.status === 'cancelled')
    const lastOpen = all.map((a) => a.status).lastIndexOf('active')
    if (firstTerminal >= 0) expect(lastOpen).toBeLessThan(firstTerminal)

    const byAlva = (await (await api('GET', `/api/assignments/${orgId}?athlete_user_id=${alva.id}&status=open`, coach.token)).json()) as Dto[]
    expect(byAlva.map((a) => a.id)).toEqual([alvaSeq])
    const byProgram = (await (await api('GET', `/api/assignments/${orgId}?program_id=${weeklyProgram}`, coach.token)).json()) as Dto[]
    expect(byProgram.map((a) => a.id)).toEqual([boWeekly])
    const cancelled = (await (await api('GET', `/api/assignments/${orgId}?status=cancelled`, coach.token)).json()) as Dto[]
    expect(cancelled.length).toBeGreaterThanOrEqual(2)
    expect((await api('GET', `/api/assignments/${orgId}?status=weird`, coach.token)).status).toBe(400)

    // athlete: only own, whatever the filter says
    const mineList = (await (await api('GET', `/api/assignments/${orgId}`, alva.token)).json()) as Dto[]
    expect(mineList.every((a) => a.athlete_user_id === alva.id)).toBe(true)
    expect(mineList.length).toBeGreaterThanOrEqual(2)
    expect((await api('GET', `/api/assignments/${orgId}?athlete_user_id=${bo.id}`, alva.token)).status).toBe(404)
    // mine = open only, with schedule
    const mine = (await (await api('GET', `/api/assignments/${orgId}/mine?date=2026-08-19`, alva.token)).json()) as Dto[]
    expect(mine.map((a) => a.id)).toEqual([alvaSeq])
    expect(mine[0].schedule?.next?.id).toBe(seqDays[0].id)
    expect(mine[0].days).toBeUndefined()
  })

  it('advance: the cursor engine — happy path, rest marker, cursor_moved, invalid ids, auto-complete on the last day', async () => {
    const path = `/api/assignments/${orgId}/${alvaSeq}/advance`
    // wrong day (day 2 while next is day 1) → 409
    let res = await post(path, alva.token, { program_day_id: seqDays[1].id })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('cursor_moved')
    // not a uuid → 400
    expect((await post(path, alva.token, { program_day_id: 'x' })).status).toBe(400)
    expect((await post(path, alva.token, null)).status).toBe(400)
    // day 1 done
    res = await post(path, alva.token, { program_day_id: seqDays[0].id })
    expect(res.status).toBe(200)
    let a = (await res.json()) as Dto
    expect(a.cursor_sequence_index).toBe(1)
    expect(a.schedule?.next?.id).toBe(seqDays[1].id)
    expect(a.schedule?.progress).toEqual({ done: 1, total: 4 })
    // replaying day 1 → cursor_moved
    expect((await post(path, alva.token, { program_day_id: seqDays[0].id })).status).toBe(409)
    // the coach may advance too (day 2), then the rest marker (day 3)
    a = (await (await post(path, coach.token, { program_day_id: seqDays[1].id })).json()) as Dto
    expect(a.cursor_sequence_index).toBe(2)
    expect(a.schedule?.next?.workout_id).toBeNull()
    expect(a.schedule?.next?.label).toBe('Vila')
    a = (await (await post(path, alva.token, { program_day_id: seqDays[2].id })).json()) as Dto
    expect(a.cursor_sequence_index).toBe(3)
    expect(a.status).toBe('active')
    // paused → not_active
    expect((await post(`/api/assignments/${orgId}/${alvaSeq}/pause`, alva.token)).status).toBe(200)
    res = await post(path, alva.token, { program_day_id: seqDays[3].id })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('not_active')
    expect((await post(`/api/assignments/${orgId}/${alvaSeq}/resume`, alva.token)).status).toBe(200)
    // last day → completed in the same update
    a = (await (await post(path, alva.token, { program_day_id: seqDays[3].id })).json()) as Dto
    expect(a.cursor_sequence_index).toBe(4)
    expect(a.status).toBe('completed')
    expect(a.ended_at).not.toBeNull()
    expect(a.schedule?.phase).toBe('ended')
    expect(a.schedule?.progress).toEqual({ done: 4, total: 4 })
    // completed → no more advancing, no more transitions
    expect((await post(path, alva.token, { program_day_id: seqDays[3].id })).status).toBe(409)
    expect((await post(`/api/assignments/${orgId}/${alvaSeq}/pause`, alva.token)).status).toBe(409)
    // and mine no longer lists it
    const mine = (await (await api('GET', `/api/assignments/${orgId}/mine`, alva.token)).json()) as Dto[]
    expect(mine.map((x) => x.id)).not.toContain(alvaSeq)
    // a fresh assignment on the same program is allowed again (terminal rows do not block)
    const again = await post(`/api/assignments/${orgId}/self`, alva.token, { program_id: seqProgram })
    expect(again.status).toBe(201)
    alvaSeq = ((await again.json()) as Dto).id
  })

  it('advance on a weekly assignment → 400 not_sequence', async () => {
    const res = await post(`/api/assignments/${orgId}/${boWeekly}/advance`, bo.token, { program_day_id: seqDays[0].id })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('not_sequence')
  })

  it('status machine: pause/resume/complete/cancel with 409 invalid_transition on illegal moves; ended_at set on terminal', async () => {
    const id = boWeekly
    const p = `/api/assignments/${orgId}/${id}`
    expect((await post(`${p}/resume`, bo.token)).status).toBe(409) // active → resume
    let a = (await (await post(`${p}/pause`, bo.token)).json()) as Dto
    expect(a.status).toBe('paused')
    expect(a.ended_at).toBeNull()
    expect((await post(`${p}/pause`, bo.token)).status).toBe(409)
    a = (await (await post(`${p}/resume`, coach.token)).json()) as Dto
    expect(a.status).toBe('active')
    a = (await (await post(`${p}/pause`, bo.token)).json()) as Dto
    a = (await (await post(`${p}/complete`, bo.token)).json()) as Dto // paused → completed OK
    expect(a.status).toBe('completed')
    expect(a.ended_at).not.toBeNull()
    for (const t of ['pause', 'resume', 'complete', 'cancel']) expect((await post(`${p}/${t}`, bo.token)).status, t).toBe(409)
    // unknown transition → 404
    expect((await post(`${p}/restart`, bo.token)).status).toBe(404)
    // cancel path on a fresh one
    const fresh = (await (await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: weeklyProgram })).json()) as Dto
    a = (await (await post(`/api/assignments/${orgId}/${fresh.id}/cancel`, bo.token)).json()) as Dto
    expect(a.status).toBe('cancelled')
    expect(a.ended_at).not.toBeNull()
  })

  it('PATCH: coach edits start_date + notes (allow-list; status/cursor ignored → no_valid_fields when alone); athlete 403', async () => {
    const p = `/api/assignments/${orgId}/${alvaSeq}`
    let res = await api('PATCH', p, coach.token, { start_date: '2026-09-01', notes: 'Ny plan', status: 'completed', cursor_sequence_index: 9, athlete_user_id: bo.id })
    expect(res.status).toBe(200)
    const a = (await res.json()) as Dto
    expect(a.start_date).toBe('2026-09-01')
    expect(a.notes).toBe('Ny plan')
    expect(a.status).toBe('active')
    expect(a.cursor_sequence_index).toBe(0)
    expect(a.athlete_user_id).toBe(alva.id)
    res = await api('PATCH', p, coach.token, { status: 'completed' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('no_valid_fields')
    expect((await api('PATCH', p, coach.token, { start_date: 'x' })).status).toBe(400)
    expect((await api('PATCH', p, coach.token, { notes: null })).status).toBe(200)
    expect((await api('PATCH', p, alva.token, { notes: 'mitt' })).status).toBe(403)
  })

  it('athlete boundary: Bo cannot read / act on Alva\'s assignment (404), cannot assign to others (403); 401 without a token', async () => {
    expect((await api('GET', `/api/assignments/${orgId}/${alvaSeq}`, bo.token)).status).toBe(404)
    expect((await post(`/api/assignments/${orgId}/${alvaSeq}/pause`, bo.token)).status).toBe(404)
    expect((await post(`/api/assignments/${orgId}/${alvaSeq}/advance`, bo.token, { program_day_id: seqDays[0].id })).status).toBe(404)
    expect((await post(`/api/assignments/${orgId}`, bo.token, { program_id: seqProgram, athlete_user_id: bo.id })).status).toBe(403)
    expect((await api('GET', `/api/assignments/${orgId}`, null)).status).toBe(401)
    expect((await api('GET', `/api/assignments/${orgId}/mine`, null)).status).toBe(401)
    expect((await post(`/api/assignments/${orgId}/self`, null, { program_id: seqProgram })).status).toBe(401)
    // outsider (not a member) → 403 everywhere
    expect((await api('GET', `/api/assignments/${orgId}/mine`, outsider.token)).status).toBe(403)
    expect((await post(`/api/assignments/${orgId}/self`, outsider.token, { program_id: seqProgram })).status).toBe(403)
    // missing id → 404
    expect((await api('GET', `/api/assignments/${orgId}/${NIL}`, coach.token)).status).toBe(404)
  })

  it('program locks: mode change 409 mode_locked while assignments exist (server + trigger); soft delete 409 program_in_use while open, allowed once terminal', async () => {
    // a program with NO days but an assignment: the server refuses the mode switch …
    const prog = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: 'Låst' })).json()) as { id: string }).id
    const asg = (await (await post(`/api/assignments/${orgId}`, owner.token, { program_id: prog, athlete_user_id: alva.id })).json()) as Dto
    let res = await api('PATCH', `/api/programs/${orgId}/${prog}`, owner.token, { schedule_mode: 'weekly' })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('mode_locked')
    // … and so does the trigger (direct service-role probe)
    const direct = await admin.from('programs').update({ schedule_mode: 'weekly', length_weeks: 4 }).eq('id', prog)
    expect(direct.error?.message ?? '').toContain('program_mode_locked')
    // renaming still works
    expect((await api('PATCH', `/api/programs/${orgId}/${prog}`, owner.token, { name: 'Låst 2' })).status).toBe(200)
    // delete refused while open
    res = await api('DELETE', `/api/programs/${orgId}/${prog}`, owner.token)
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('program_in_use')
    // paused still counts as open
    expect((await post(`/api/assignments/${orgId}/${asg.id}/pause`, owner.token)).status).toBe(200)
    expect((await api('DELETE', `/api/programs/${orgId}/${prog}`, owner.token)).status).toBe(409)
    // cancelled → delete allowed; the terminal assignment still reads with program.deleted = true
    expect((await post(`/api/assignments/${orgId}/${asg.id}/cancel`, owner.token)).status).toBe(200)
    expect((await api('DELETE', `/api/programs/${orgId}/${prog}`, owner.token)).status).toBe(204)
    const read = (await (await api('GET', `/api/assignments/${orgId}/${asg.id}`, alva.token)).json()) as Dto
    expect(read.program?.deleted).toBe(true)
    expect(read.program?.name).toBe('Låst 2')
    expect(read.schedule).not.toBeNull()
  })

  it('DB protection: a cross-org program on an assignment row is refused by the trigger; the one-open index refuses a duplicate directly', async () => {
    const other = await createOrgAs(owner, `Assign B ${stamp}`)
    const foreignProgram = ((await (await post(`/api/programs/${other.id}`, owner.token, { name: 'B-program' })).json()) as { id: string }).id
    const cross = await admin.from('program_assignments').insert({ org_id: orgId, program_id: foreignProgram, athlete_user_id: alva.id })
    expect(cross.error?.message ?? '').toContain('assignment_program_org_mismatch')
    const dup = await admin.from('program_assignments').insert({ org_id: orgId, program_id: seqProgram, athlete_user_id: alva.id })
    expect(dup.error?.code).toBe('23505')
    const bad = await admin.from('program_assignments').insert({ org_id: orgId, program_id: emptyProgram, athlete_user_id: bo.id, status: 'completed' }) // ended_at missing
    expect(bad.error?.code).toBe('23514')
    await deleteOrg(other.id)
  })

  it('org delete cascades assignments', async () => {
    const tmpOrg = await createOrgAs(owner, `Assign C ${stamp}`)
    const prog = ((await (await post(`/api/programs/${tmpOrg.id}`, owner.token, { name: 'C' })).json()) as { id: string }).id
    const asg = (await (await post(`/api/assignments/${tmpOrg.id}/self`, owner.token, { program_id: prog })).json()) as Dto
    await deleteOrg(tmpOrg.id)
    const { data } = await admin.from('program_assignments').select('id').eq('id', asg.id)
    expect(data ?? []).toEqual([])
  })
})
