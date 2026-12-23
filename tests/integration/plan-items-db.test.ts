import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)

/**
 * DB-layer protection for the plan queue (spec §2.1): shape guard (weekly needs a date, sequence
 * must not have one), org guards, terminal immutability, no direct hard delete of history, and
 * the plan_version bump trigger. Probed with the service role — exactly what the guards defend
 * against (a buggy engine write).
 *
 * `assignment_create_with_plan` (the RPC that copies program_days into the queue on create) is
 * wired into POST /api/assignments in Task 3, not here — so the two seed items below are inserted
 * directly with the service-role client rather than relying on the route to have copied them.
 * Task 3's engine change is covered by tests/integration/assignments.test.ts.
 *
 * The assignment row itself is also seeded directly with the service-role client instead of via
 * POST /api/assignments: that route still reads the (now dropped) cursor_sequence_index column
 * through ASSIGNMENT_COLUMNS/readAssignment (server/assignment/shared.ts, read.ts) until Task 3
 * lands, so it 500s post-migration. Keeping this file independent of that not-yet-built engine
 * change is exactly the point — the assignment insert itself needs no engine decisions.
 */
describe('assignment_plan_items — DB protection', () => {
  let owner: TestUser, alva: TestUser
  let orgId: string
  let passA: string
  let seqAssignment: string
  let seqItems: Array<{ id: string; position: number; status: string }>
  let weeklyAssignment: string
  let weeklyItems: Array<{ id: string; position: number; status: string }>
  let foreignOrgId: string
  let foreignWorkoutId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, alva] = await Promise.all([createTestUser('pidb-owner', 'Jimmy'), createTestUser('pidb-alva', 'Alva')])
    orgId = (await createOrgAs(owner, `PlanDb ${stamp}`)).id
    await addMember(orgId, alva.id, 'athlete')
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${EX}` })).json()) as { id: string }).id
    passA = ((await (await post(`/api/workouts/${orgId}`, owner.token, { name: 'Pass A', rows: [{ exercise_id: ex, prescription: P }] })).json()) as { id: string }).id
    const prog = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: 'Grund', days: [{ workout_id: passA }, { workout_id: passA }] })).json()) as { id: string }).id
    const asgRow = await admin
      .from('program_assignments')
      .insert({ org_id: orgId, program_id: prog, athlete_user_id: alva.id, assigned_by: owner.id })
      .select('id')
      .single()
    if (asgRow.error) throw new Error(`seed program_assignments: ${asgRow.error.message}`)
    seqAssignment = (asgRow.data as { id: string }).id
    // Task 3 wires assignment_create_with_plan into POST /api/assignments; until then, seed the
    // queue directly with the service role so the trigger/RPC assertions below don't depend on it.
    const seeded = await admin
      .from('assignment_plan_items')
      .insert([
        { org_id: orgId, assignment_id: seqAssignment, position: 1, source: 'program' },
        { org_id: orgId, assignment_id: seqAssignment, position: 2, source: 'program' },
      ])
      .select('id, position, status')
    if (seeded.error) throw new Error(`seed assignment_plan_items: ${seeded.error.message}`)
    seqItems = (seeded.data as typeof seqItems).sort((a, b) => a.position - b.position)

    // weekly-mode fixture (fix round 1, finding 5): the seq fixture above is shape-degenerate
    // (NULL program_day_id/workout_id/scheduled_date throughout) — a real weekly item needs a
    // scheduled_date and a real workout_id to exercise the shape/org guards meaningfully.
    const weeklyProg = ((await (
      await post(`/api/programs/${orgId}`, owner.token, {
        name: 'Veckor', schedule_mode: 'weekly', length_weeks: 1,
        days: [{ workout_id: passA, week_number: 1, weekday: 1 }],
      })
    ).json()) as { id: string }).id
    const weeklyAsgRow = await admin
      .from('program_assignments')
      .insert({ org_id: orgId, program_id: weeklyProg, athlete_user_id: alva.id, assigned_by: owner.id, start_date: '2026-08-24', status: 'paused' }) // one ACTIVE program per person
      .select('id')
      .single()
    if (weeklyAsgRow.error) throw new Error(`seed weekly program_assignments: ${weeklyAsgRow.error.message}`)
    weeklyAssignment = (weeklyAsgRow.data as { id: string }).id
    const weeklySeeded = await admin
      .from('assignment_plan_items')
      .insert([{ org_id: orgId, assignment_id: weeklyAssignment, workout_id: passA, position: 1, scheduled_date: '2026-08-24', source: 'program' }])
      .select('id, position, status')
    if (weeklySeeded.error) throw new Error(`seed weekly assignment_plan_items: ${weeklySeeded.error.message}`)
    weeklyItems = weeklySeeded.data as typeof weeklyItems

    // a workout that belongs to a DIFFERENT org, to probe plan_item_workout_org_mismatch
    const fo = await createOrgAs(owner, `PlanDb C ${stamp}`)
    foreignOrgId = fo.id
    const fex = ((await (await post(`/api/exercises/${foreignOrgId}`, owner.token, { name: `Marklyft ${EX}` })).json()) as { id: string }).id
    foreignWorkoutId = ((await (await post(`/api/workouts/${foreignOrgId}`, owner.token, { name: 'Foreign', rows: [{ exercise_id: fex, prescription: P }] })).json()) as { id: string }).id
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await deleteOrg(foreignOrgId)
    await Promise.all([owner, alva].map((u) => deleteTestUser(u.id)))
  })

  it('seeded queue items read back with positions 1..N, planned, source=program', () => {
    expect(seqItems.map((i) => i.position)).toEqual([1, 2])
    expect(seqItems.every((i) => i.status === 'planned')).toBe(true)
  })

  it('shape guard: a sequence item may not carry a scheduled_date', async () => {
    const r = await admin.from('assignment_plan_items').update({ scheduled_date: '2026-08-24' }).eq('id', seqItems[0].id)
    expect(r.error?.message ?? '').toContain('plan_item_shape')
  })

  it('shape guard: a weekly item may not go without a scheduled_date', async () => {
    const r = await admin.from('assignment_plan_items').update({ scheduled_date: null }).eq('id', weeklyItems[0].id)
    expect(r.error?.message ?? '').toContain('plan_item_shape')
  })

  it('org guard: a workout from a foreign org is refused (plan_item_workout_org_mismatch)', async () => {
    const r = await admin.from('assignment_plan_items').update({ workout_id: foreignWorkoutId }).eq('id', weeklyItems[0].id)
    expect(r.error?.message ?? '').toContain('plan_item_workout_org_mismatch')
  })

  it('org guard: an item bound to a foreign org / foreign workout is refused', async () => {
    const other = await createOrgAs(owner, `PlanDb B ${stamp}`)
    const cross = await admin.from('assignment_plan_items').insert({ org_id: other.id, assignment_id: seqAssignment, position: 99 })
    expect(cross.error?.message ?? '').toContain('plan_item_org_mismatch')
    await deleteOrg(other.id)
  })

  it('plan_version bumps on every item write; terminal guard freezes a finished item; history refuses direct DELETE', async () => {
    const before = (await admin.from('program_assignments').select('plan_version').eq('id', seqAssignment).single()).data as { plan_version: number }
    const fin = await admin.rpc('plan_item_finish', {
      p_item_id: seqItems[0].id, p_org_id: orgId, p_assignment_id: seqAssignment,
      p_status: 'skipped', p_skip_note: 'Sjuk', p_session_id: null,
    })
    expect(fin.error).toBeNull()
    const after = (await admin.from('program_assignments').select('plan_version').eq('id', seqAssignment).single()).data as { plan_version: number }
    expect(after.plan_version).toBeGreaterThan(before.plan_version)

    // skipped may never become done/planned again, and its note is frozen
    const back = await admin.from('assignment_plan_items').update({ status: 'planned', status_changed_at: null }).eq('id', seqItems[0].id)
    expect(back.error?.message ?? '').toContain('plan_item_terminal')
    const flip = await admin.from('assignment_plan_items').update({ status: 'done' }).eq('id', seqItems[0].id)
    expect(flip.error?.message ?? '').toContain('plan_item_terminal')
    // …but a position move (renumbering, DV1) passes
    const move = await admin.from('assignment_plan_items').update({ position: 9 }).eq('id', seqItems[0].id)
    expect(move.error).toBeNull()
    const del = await admin.from('assignment_plan_items').delete().eq('id', seqItems[0].id)
    expect(del.error?.message ?? '').toContain('plan_item_terminal')
  })

  it('plan_item_finish refuses a non-planned item (item_not_planned) and auto-completes on the last required item', async () => {
    const again = await admin.rpc('plan_item_finish', {
      p_item_id: seqItems[0].id, p_org_id: orgId, p_assignment_id: seqAssignment,
      p_status: 'done', p_skip_note: null, p_session_id: null,
    })
    expect(again.error?.message ?? '').toContain('item_not_planned')
    const last = await admin.rpc('plan_item_finish', {
      p_item_id: seqItems[1].id, p_org_id: orgId, p_assignment_id: seqAssignment,
      p_status: 'done', p_skip_note: null, p_session_id: null,
    })
    expect(last.error).toBeNull()
    const a = (await admin.from('program_assignments').select('status, ended_at').eq('id', seqAssignment).single()).data as { status: string; ended_at: string | null }
    expect(a.status).toBe('completed')
    expect(a.ended_at).not.toBeNull()
  })

  it('plan_apply_items: stale version raises plan_changed', async () => {
    const r = await admin.rpc('plan_apply_items', { p_assignment_id: seqAssignment, p_org_id: orgId, p_expected_version: 0, p_items: [] })
    expect(r.error?.message ?? '').toContain('plan_changed')
  })

  it('plan_apply_items on a weekly assignment: a finished row {id, position, status} + a new planned row succeeds (regression, fix round 1 finding 1)', async () => {
    const fin = await admin.rpc('plan_item_finish', {
      p_item_id: weeklyItems[0].id, p_org_id: orgId, p_assignment_id: weeklyAssignment,
      p_status: 'done', p_skip_note: null, p_session_id: null,
    })
    expect(fin.error).toBeNull()
    const before = (await admin.from('program_assignments').select('plan_version').eq('id', weeklyAssignment).single()).data as { plan_version: number }

    const r = await admin.rpc('plan_apply_items', {
      p_assignment_id: weeklyAssignment,
      p_org_id: orgId,
      p_expected_version: before.plan_version,
      p_items: [
        { id: weeklyItems[0].id, position: 1, status: 'done' },
        { position: 2, workout_id: passA, scheduled_date: '2026-08-31', is_optional: false, label: null, notes: null, source: 'program' },
      ],
    })
    expect(r.error).toBeNull()
    expect(r.data).toBe(true)

    const { data: items } = await admin
      .from('assignment_plan_items')
      .select('position, status, scheduled_date')
      .eq('assignment_id', weeklyAssignment)
      .order('position')
    expect(items?.map((i) => [i.position, i.status])).toEqual([
      [1, 'done'],
      [2, 'planned'],
    ])
    expect((items ?? [])[1]?.scheduled_date).toBe('2026-08-31')
  })
})
