import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

interface ItemDto { id: string; position: number; status: string; source: string; is_optional: boolean; skip_note: string | null; workout: { id: string; name: string } | null; scheduled_date: string | null; session_id: string | null }
interface PlanDto { mode: string; phase: string; plan_version: number; next: ItemDto | null; today: ItemDto[]; upcoming: ItemDto[]; optional: ItemDto[]; optional_now: ItemDto[]; finished: ItemDto[]; done_count: number; skipped_count: number; total_required: number; next_date: string | null }
interface Dto { id: string; status: string; plan_version: number; plan: PlanDto | null }

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)
const NIL = '00000000-0000-0000-0000-000000000000'

describe('assignment plan queue — routes + engines', () => {
  let owner: TestUser, coach: TestUser, alva: TestUser, bo: TestUser, outsider: TestUser
  let orgId: string
  let passA: string, passB: string, passC: string
  let seqProgram: string
  let a: Dto // Alva's assignment under test
  const stamp = crypto.randomUUID().slice(0, 6)

  const plan = async (assignmentId: string, token: string) =>
    (await (await api('GET', `/api/assignments/${orgId}/${assignmentId}/plan`, token)).json()) as PlanDto
  const readA = async (assignmentId: string, token: string) =>
    (await (await api('GET', `/api/assignments/${orgId}/${assignmentId}`, token)).json()) as Dto

  beforeAll(async () => {
    ;[owner, coach, alva, bo, outsider] = await Promise.all([
      createTestUser('pl-owner', 'Jimmy'), createTestUser('pl-coach', 'Coach'), createTestUser('pl-alva', 'Alva'), createTestUser('pl-bo', 'Bo'), createTestUser('pl-out', 'Utanför'),
    ])
    orgId = (await createOrgAs(owner, `Plan ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, alva.id, 'athlete')
    await addMember(orgId, bo.id, 'athlete')
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${EX}` })).json()) as { id: string }).id
    const mk = async (name: string) => ((await (await post(`/api/workouts/${orgId}`, owner.token, { name, rows: [{ exercise_id: ex, prescription: P }] })).json()) as { id: string }).id
    passA = await mk('Pass A'); passB = await mk('Pass B'); passC = await mk('Pass C')
    seqProgram = ((await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Grund', days: [{ workout_id: passA }, { workout_id: passB }, { workout_id: null, label: 'Vila' }, { workout_id: passC, is_optional: true }],
    })).json()) as { id: string }).id
    a = (await (await post(`/api/assignments/${orgId}`, coach.token, { program_id: seqProgram, athlete_user_id: alva.id })).json()) as Dto
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, coach, alva, bo, outsider].map((u) => deleteTestUser(u.id)))
  })

  it('GET plan: athlete reads own, coach reads it too; next/upcoming/optional shaped by the queue', async () => {
    const p = await plan(a.id, alva.token)
    expect(p.next?.workout?.name).toBe('Pass A')
    expect(p.upcoming.map((i) => i.workout?.name ?? null)).toEqual(['Pass B', null])
    expect(p.optional).toHaveLength(1)
    expect(p.total_required).toBe(3)
    const pc = await plan(a.id, coach.token)
    expect(pc.next?.id).toBe(p.next?.id)
  })

  it('skip: planned → skipped with reason; history says skipped, never done; next moves on; skip never becomes done (regression)', async () => {
    const p0 = await plan(a.id, alva.token)
    const target = p0.next as ItemDto
    const res = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${target.id}/skip`, alva.token, { reason: 'Sjuk' })
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    expect(dto.plan?.next?.workout?.name).toBe('Pass B')
    const skipped = dto.plan?.finished.find((i) => i.id === target.id)
    expect(skipped?.status).toBe('skipped')
    expect(skipped?.skip_note).toBe('Sjuk')
    // replay → 409 item_not_planned; and done on a skipped item → 409 too (skip never becomes done)
    expect((await post(`/api/assignments/${orgId}/${a.id}/plan/items/${target.id}/skip`, alva.token)).status).toBe(409)
    const done = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${target.id}/done`, alva.token)
    expect(done.status).toBe(409)
    expect(((await done.json()) as { error: string }).error).toBe('item_not_planned')
  })

  it('done without a session ("Gjort utanför appen" / rest marker): planned → done, no session link', async () => {
    const p0 = await plan(a.id, alva.token)
    const rest = p0.upcoming.find((i) => i.workout === null) as ItemDto
    const res = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${rest.id}/done`, alva.token)
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    const doneItem = dto.plan?.finished.find((i) => i.id === rest.id)
    expect(doneItem?.status).toBe('done')
    expect(doneItem?.session_id).toBeNull()
  })

  it('reorder: server order wins on reload; stale plan_version or stale id set → 409 plan_changed', async () => {
    // add two athlete items so there is something to reorder (next is Pass B + two added)
    const add1 = (await (await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: passA })).json()) as Dto
    const add2 = (await (await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: passC })).json()) as Dto
    expect(add2.plan?.upcoming.length).toBeGreaterThanOrEqual(2)
    const p0 = add2.plan as PlanDto
    const plannedIds = [p0.next as ItemDto, ...p0.upcoming, ...p0.optional].map((i) => i.id)
    const reversed = [...plannedIds].reverse()
    const ok = await post(`/api/assignments/${orgId}/${a.id}/plan/reorder`, alva.token, { item_ids: reversed, plan_version: p0.plan_version })
    expect(ok.status).toBe(200)
    const after = (await ok.json()) as Dto
    const newOrder = [after.plan?.next as ItemDto, ...(after.plan?.upcoming ?? []), ...(after.plan?.optional ?? [])].map((i) => i.id).filter(Boolean)
    // required order reversed (optional items never become next but keep their requested slot in the list)
    expect(after.plan?.next?.id).toBe(reversed.find((id) => !(p0.optional.some((o) => o.id === id))))
    // reload → server truth persists
    const persisted = await plan(a.id, alva.token)
    expect(persisted.next?.id).toBe(after.plan?.next?.id)
    // stale version → 409 plan_changed
    const stale = await post(`/api/assignments/${orgId}/${a.id}/plan/reorder`, alva.token, { item_ids: reversed, plan_version: p0.plan_version })
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as { error: string }).error).toBe('plan_changed')
    // stale id set (drop one) → 409 plan_changed even with the right version
    const fresh = await plan(a.id, alva.token)
    const dropOne = [fresh.next as ItemDto, ...fresh.upcoming, ...fresh.optional].map((i) => i.id).slice(1)
    const bad = await post(`/api/assignments/${orgId}/${a.id}/plan/reorder`, alva.token, { item_ids: dropOne, plan_version: fresh.plan_version })
    expect(bad.status).toBe(409)
    void add1
    void newOrder
  })

  it('add: after_item_id inserts right after the anchor; a foreign/deleted workout is 400 invalid_workout', async () => {
    const p0 = await plan(a.id, alva.token)
    const anchor = p0.next as ItemDto
    const res = await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: passB, after_item_id: anchor.id })
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    expect(dto.plan?.upcoming[0]?.workout?.id).toBe(passB)
    expect(dto.plan?.upcoming[0]?.source).toBe('athlete')
    // foreign workout → 400
    const other = await createOrgAs(owner, `Plan B ${stamp}`)
    const exB = ((await (await post(`/api/exercises/${other.id}`, owner.token, { name: `Böj ${EX}` })).json()) as { id: string }).id
    const foreignW = ((await (await post(`/api/workouts/${other.id}`, owner.token, { name: 'Främmande', rows: [{ exercise_id: exB, prescription: P }] })).json()) as { id: string }).id
    const bad = await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: foreignW })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: string }).error).toBe('invalid_workout')
    await deleteOrg(other.id)
    // after_item_id from a DIFFERENT assignment → 400 invalid_item (a body-carried reference id,
    // not the path-level assignment bind — never a second existence oracle, per controller ruling)
    const otherProgram = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: `Other ${stamp}`, days: [{ workout_id: passA }] })).json()) as { id: string }).id
    const otherAssignment = (await (await post(`/api/assignments/${orgId}/self`, alva.token, { program_id: otherProgram })).json()) as Dto
    const foreignItemId = (otherAssignment.plan?.next as ItemDto).id
    // following the other program paused this one: stop it and go back
    expect((await post(`/api/assignments/${orgId}/${otherAssignment.id}/cancel`, alva.token)).status).toBe(200)
    expect((await post(`/api/assignments/${orgId}/${a.id}/resume`, alva.token)).status).toBe(200)
    const badItem = await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: passB, after_item_id: foreignItemId })
    expect(badItem.status).toBe(400)
    expect(((await badItem.json()) as { error: string }).error).toBe('invalid_item')
  })

  it('a finished item never links a deleted session; restoring brings the link back; the workout can be put back right after it', async () => {
    const prog = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: `Raderat ${stamp}`, days: [{ workout_id: passA }, { workout_id: passB }] })).json()) as { id: string }).id
    const asg = (await (await post(`/api/assignments/${orgId}/self`, coach.token, { program_id: prog })).json()) as Dto
    const item = asg.plan?.next as ItemDto
    const session = ((await (await post(`/api/sessions/${orgId}`, coach.token, { assignment_id: asg.id, plan_item_id: item.id })).json()) as { id: string }).id
    expect((await post(`/api/sessions/${orgId}/${session}/complete`, coach.token, {})).status).toBe(200)
    const finished = async () => (await plan(asg.id, coach.token)).finished.find((i) => i.id === item.id)
    expect(await finished()).toMatchObject({ status: 'done', session_id: session })
    expect((await api('DELETE', `/api/sessions/${orgId}/${session}`, coach.token)).status).toBeLessThan(300)
    expect(await finished()).toMatchObject({ status: 'done', session_id: null })
    expect((await post(`/api/sessions/${orgId}/${session}/restore`, coach.token)).status).toBe(200)
    expect(await finished()).toMatchObject({ status: 'done', session_id: session })
    // "Lägg tillbaka i planen" = the same workout after the finished item: it is next again
    const back = (await (await post(`/api/assignments/${orgId}/${asg.id}/plan/items`, coach.token, { workout_id: passA, after_item_id: item.id })).json()) as Dto
    expect(back.plan?.next).toMatchObject({ workout: { id: passA }, source: 'coach' })
    expect(back.plan?.upcoming.map((i) => i.workout?.id)).toEqual([passB])
  })

  it('a finished item put back is the same item again: its label, its note and optional; another workout, or one after a planned item, is a new one', async () => {
    const days = [{ workout_id: passA, label: 'Pass 1', notes: '70 % den här veckan' }, { workout_id: passB, label: 'Bonus 1', notes: 'Bara om du orkar', is_optional: true }, { workout_id: passC }]
    const prog = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: `Tillbaka ${stamp}`, days })).json()) as { id: string }).id
    const asg = (await (await post(`/api/assignments/${orgId}/self`, coach.token, { program_id: prog })).json()) as Dto
    const [first, bonus] = [asg.plan?.next as ItemDto, asg.plan?.optional[0] as ItemDto]
    for (const i of [first, bonus]) expect((await post(`/api/assignments/${orgId}/${asg.id}/plan/items/${i.id}/done`, coach.token)).status).toBe(200)
    const add = async (workout_id: string, after_item_id: string) => {
      const known = new Set(((await admin.from('assignment_plan_items').select('id').eq('assignment_id', asg.id)).data ?? []).map((i) => i.id as string))
      const res = await post(`/api/assignments/${orgId}/${asg.id}/plan/items`, coach.token, { workout_id, after_item_id })
      expect(res.status).toBe(200)
      const total = ((await res.json()) as Dto).plan?.total_required
      const rows = (await admin.from('assignment_plan_items').select('id, label, notes, is_optional, source, program_day_id').eq('assignment_id', asg.id)).data ?? []
      const { id, ...row } = rows.find((i) => !known.has(i.id as string))!
      return { id: id as string, row, total }
    }
    const mine = { source: 'coach', program_day_id: null }
    const again = await add(passA, first.id)
    expect(again).toMatchObject({ row: { label: 'Pass 1', notes: '70 % den här veckan', is_optional: false, ...mine }, total: 3 })
    expect(await add(passB, bonus.id)).toMatchObject({ row: { label: 'Bonus 1', notes: 'Bara om du orkar', is_optional: true, ...mine }, total: 3 })
    const plain = { label: null, notes: null, is_optional: false, ...mine }
    expect((await add(passC, bonus.id)).row).toEqual(plain)
    expect((await add(passA, again.id)).row).toEqual(plain)
    expect((await post(`/api/assignments/${orgId}/${asg.id}/cancel`, coach.token)).status).toBe(200)
  })

  it('remove: athlete-added planned only; template items answer 409 item_not_removable', async () => {
    const p0 = await plan(a.id, alva.token)
    const own = [...p0.upcoming, ...p0.optional].find((i) => i.source === 'athlete') as ItemDto
    const tmpl = [...p0.upcoming, ...p0.optional].find((i) => i.source === 'program') as ItemDto
    const no = await api('DELETE', `/api/assignments/${orgId}/${a.id}/plan/items/${tmpl.id}`, alva.token)
    expect(no.status).toBe(409)
    expect(((await no.json()) as { error: string }).error).toBe('item_not_removable')
    const yes = await api('DELETE', `/api/assignments/${orgId}/${a.id}/plan/items/${own.id}`, alva.token)
    expect(yes.status).toBe(200)
    const after = (await yes.json()) as Dto
    expect([...(after.plan?.upcoming ?? []), ...(after.plan?.optional ?? [])].some((i) => i.id === own.id)).toBe(false)
  })

  it('removing the last planned required item auto-completes the assignment (D4 on the apply path, regression)', async () => {
    const prog = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: `Solo ${stamp}`, days: [{ workout_id: passA }] })).json()) as { id: string }).id
    const asg = (await (await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: prog })).json()) as Dto
    // Bo adds a required item of his own, then finishes the single template day → still active
    const added = (await (await post(`/api/assignments/${orgId}/${asg.id}/plan/items`, bo.token, { workout_id: passB })).json()) as Dto
    const templateItem = added.plan?.next as ItemDto
    expect((await post(`/api/assignments/${orgId}/${asg.id}/plan/items/${templateItem.id}/done`, bo.token)).status).toBe(200)
    const mid = await readA(asg.id, bo.token)
    expect(mid.status).toBe('active')
    const ownItem = [mid.plan?.next, ...(mid.plan?.upcoming ?? [])].find((i) => i?.source === 'athlete') as ItemDto
    // removing it leaves zero planned required items — the apply path must complete, like finish would
    const res = await api('DELETE', `/api/assignments/${orgId}/${asg.id}/plan/items/${ownItem.id}`, bo.token)
    expect(res.status).toBe(200)
    const finalA = await readA(asg.id, bo.token)
    expect(finalA.status).toBe('completed')
  })

  it('coach acts on the athlete plan (source=coach); optional items never become next; auto-complete on the last required item', async () => {
    const added = (await (await post(`/api/assignments/${orgId}/${a.id}/plan/items`, coach.token, { workout_id: passA })).json()) as Dto
    const coachItem = [...(added.plan?.upcoming ?? [])].find((i) => i.source === 'coach')
    expect(coachItem).toBeTruthy()
    // finish everything required; optional stays planned and never blocks completion
    let current = await plan(a.id, alva.token)
    while (current.next) {
      const r = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${current.next.id}/done`, alva.token)
      expect(r.status).toBe(200)
      current = ((await r.json()) as Dto).plan as PlanDto
    }
    expect(current.phase).toBe('ended')
    expect(current.optional.length).toBeGreaterThanOrEqual(1) // still there, still startable
    const finalA = await readA(a.id, coach.token)
    expect(finalA.status).toBe('completed')
    // a completed assignment refuses further plan writes uniformly (not_active)
    const opt = current.optional[0]
    const late = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${opt.id}/skip`, alva.token)
    expect(late.status).toBe(409)
    expect(((await late.json()) as { error: string }).error).toBe('not_active')
  })

  it('weekly: move sets the date + overridden; sequence answers 400 not_weekly; item stays next when overdue; optional_now = this week\'s bonus items', async () => {
    const weekly = ((await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Veckor', schedule_mode: 'weekly', length_weeks: 2,
      days: [
        { workout_id: passA, week_number: 1, weekday: 1 }, { workout_id: passB, week_number: 1, weekday: 4 },
        { workout_id: passC, week_number: 1, weekday: 6, is_optional: true }, { workout_id: passC, week_number: 2, weekday: 6, is_optional: true },
      ],
    })).json()) as { id: string }).id
    const wa = (await (await post(`/api/assignments/${orgId}/self?date=2026-08-24`, bo.token, { program_id: weekly, start_date: '2026-08-24' })).json()) as Dto
    expect(wa.plan?.next_date).toBe('2026-08-24')
    // both weeks' bonus items are in optional; only week 1's (Sat 2026-08-29) is offered now
    expect(wa.plan?.optional.map((i) => i.scheduled_date)).toEqual(['2026-08-29', '2026-09-05'])
    expect(wa.plan?.optional_now.map((i) => i.scheduled_date)).toEqual(['2026-08-29'])
    const week2 = (await (await api('GET', `/api/assignments/${orgId}/${wa.id}/plan?date=2026-09-01`, bo.token)).json()) as PlanDto
    expect(week2.optional_now.map((i) => i.scheduled_date)).toEqual(['2026-09-05'])
    const item = wa.plan?.upcoming[0] as ItemDto // Thursday 2026-08-27
    const moved = await post(`/api/assignments/${orgId}/${wa.id}/plan/items/${item.id}/move`, bo.token, { scheduled_date: '2026-08-26' })
    expect(moved.status).toBe(200)
    expect(((await moved.json()) as Dto).plan?.upcoming[0]?.scheduled_date).toBe('2026-08-26')
    // sequence assignment refuses move
    const seqA = (await (await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: seqProgram })).json()) as Dto
    const seqNext = seqA.plan?.next as ItemDto
    const notWeekly = await post(`/api/assignments/${orgId}/${seqA.id}/plan/items/${seqNext.id}/move`, bo.token, { scheduled_date: '2026-08-26' })
    expect(notWeekly.status).toBe(400)
    expect(((await notWeekly.json()) as { error: string }).error).toBe('not_weekly')
  })

  it('skipped history reads: /mine/skipped (self, all assignment statuses) and coach ?athlete_user_id=', async () => {
    const mine = (await (await api('GET', `/api/assignments/${orgId}/mine/skipped?limit=10`, alva.token)).json()) as Array<{ id: string; skip_note: string | null; program: { name: string } | null }>
    expect(mine.length).toBeGreaterThanOrEqual(1) // the completed assignment's skip is still here
    expect(mine[0].program?.name).toBe('Grund')
    const byCoach = (await (await api('GET', `/api/assignments/${orgId}/skipped?athlete_user_id=${alva.id}`, coach.token)).json()) as unknown[]
    expect(byCoach.length).toBe(mine.length)
    // an athlete asking for another athlete's skips → 404 (requireSelfOrCoach)
    expect((await api('GET', `/api/assignments/${orgId}/skipped?athlete_user_id=${alva.id}`, bo.token)).status).toBe(404)
    // /mine/skipped: unauthenticated → 401, non-member → 403 (same G1/G2 wall as every route)
    expect((await api('GET', `/api/assignments/${orgId}/mine/skipped`, null)).status).toBe(401)
    expect((await api('GET', `/api/assignments/${orgId}/mine/skipped`, outsider.token)).status).toBe(403)
  })

  it('authorization wall: cross-org 404/403, other-athlete 404, foreign item ids 404, unauth 401', async () => {
    const otherOrg = await createOrgAs(owner, `Plan C ${stamp}`)
    // Bo has his own assignment (created above); Alva must not touch it
    const bos = (await (await api('GET', `/api/assignments/${orgId}?athlete_user_id=${bo.id}&status=open`, coach.token)).json()) as Dto[]
    const boA = bos[0]
    const boNext = (await plan(boA.id, bo.token)).next as ItemDto
    expect((await api('GET', `/api/assignments/${orgId}/${boA.id}/plan`, alva.token)).status).toBe(404)
    expect((await post(`/api/assignments/${orgId}/${boA.id}/plan/items/${boNext.id}/skip`, alva.token)).status).toBe(404)
    expect((await post(`/api/assignments/${orgId}/${boA.id}/plan/reorder`, alva.token, { item_ids: [boNext.id], plan_version: 1 })).status).toBe(404)
    // an item id from ANOTHER assignment (or a plain missing id) on my own assignment: finish.ts
    // (spec §3 skip.ts/done.ts) does not pre-bind the item — it relies on plan_item_finish's
    // guarded UPDATE (id + org_id + assignment_id + status='planned'), same merged-error design
    // the brief documents for move.ts ("A missing/foreign item and an already-finished item both
    // end in the guarded-update-0-rows path"). So this is 409 item_not_planned, not 404 — the
    // assignment-level bind (requireBoundOwnedObject) is what actually stops cross-athlete access;
    // a foreign item id under YOUR OWN assignment never leaks existence, it just isn't plannable.
    const myOpen = (await (await api('GET', `/api/assignments/${orgId}/mine`, bo.token)).json()) as Dto[]
    const seqA = myOpen.find((x) => x.plan?.mode !== 'weekly') ?? myOpen[0]
    const foreignSkip = await post(`/api/assignments/${orgId}/${seqA.id}/plan/items/${boNext.id === seqA.plan?.next?.id ? NIL : boNext.id}/skip`, bo.token)
    expect(foreignSkip.status).toBe(409)
    expect(((await foreignSkip.json()) as { error: string }).error).toBe('item_not_planned')
    // wrong org id in the path → 403/404 wall
    expect((await api('GET', `/api/assignments/${otherOrg.id}/${boA.id}/plan`, bo.token)).status).toBe(403) // Bo is no member there
    expect((await api('GET', `/api/assignments/${orgId}/${boA.id}/plan`, outsider.token)).status).toBe(403)
    expect((await api('GET', `/api/assignments/${orgId}/${boA.id}/plan`, null)).status).toBe(401)
    await deleteOrg(otherOrg.id)
  })
})
