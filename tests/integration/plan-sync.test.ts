import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

interface ItemDto { id: string; position: number; status: string; source: string; program_day_id: string | null; workout: { id: string; name: string } | null; label: string | null; scheduled_date: string | null; skip_note: string | null }
interface PlanDto { plan_version: number; next: ItemDto | null; upcoming: ItemDto[]; optional: ItemDto[]; finished: ItemDto[] }
interface DayDto { id: string; workout_id: string | null; label: string | null }

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)

describe('template sync — coach edits reach every follower (D5)', () => {
  let owner: TestUser, alva: TestUser
  let orgId: string
  let passA: string, passB: string, passC: string
  let program: string
  let days: DayDto[]
  let assignment: string
  const stamp = crypto.randomUUID().slice(0, 6)

  const plan = async () => (await (await api('GET', `/api/assignments/${orgId}/${assignment}/plan`, alva.token)).json()) as PlanDto
  const allPlanned = (p: PlanDto) => [p.next, ...p.upcoming, ...p.optional].filter(Boolean) as ItemDto[]

  beforeAll(async () => {
    ;[owner, alva] = await Promise.all([createTestUser('sy-owner', 'Jimmy'), createTestUser('sy-alva', 'Alva')])
    orgId = (await createOrgAs(owner, `Sync ${stamp}`)).id
    await addMember(orgId, alva.id, 'athlete')
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${EX}` })).json()) as { id: string }).id
    const mk = async (name: string) => ((await (await post(`/api/workouts/${orgId}`, owner.token, { name, rows: [{ exercise_id: ex, prescription: P }] })).json()) as { id: string }).id
    passA = await mk('Pass A'); passB = await mk('Pass B'); passC = await mk('Pass C')
    const created = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Grund', days: [{ workout_id: passA, label: 'Ett' }, { workout_id: passB, label: 'Två' }, { workout_id: passA, label: 'Tre' }],
    })).json()) as { id: string; days: DayDto[] }
    program = created.id
    days = created.days
    assignment = ((await (await post(`/api/assignments/${orgId}`, owner.token, { program_id: program, athlete_user_id: alva.id })).json()) as { id: string }).id
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, alva].map((u) => deleteTestUser(u.id)))
  })

  it('field updates reach planned items; done/skipped are frozen; removed days delete their planned item; new days insert after their template predecessor; athlete items untouched', async () => {
    // Alva: does day 1, skips day 2, adds her own item, reorders nothing else
    let p = await plan()
    const [i1, i2, i3] = allPlanned(p)
    expect((await post(`/api/assignments/${orgId}/${assignment}/plan/items/${i1.id}/done`, alva.token)).status).toBe(200)
    expect((await post(`/api/assignments/${orgId}/${assignment}/plan/items/${i2.id}/skip`, alva.token, { reason: 'Sjuk' })).status).toBe(200)
    const added = await post(`/api/assignments/${orgId}/${assignment}/plan/items`, alva.token, { workout_id: passC, after_item_id: i3.id })
    expect(added.status).toBe(200)

    // Jimmy: renames day 3's workout binding (A→C), removes nothing yet, appends a new day after day 3
    const put = await api('PUT', `/api/programs/${orgId}/${program}/days`, owner.token, {
      days: [
        { id: days[0].id, workout_id: passA, label: 'Ett' },
        { id: days[1].id, workout_id: passB, label: 'Två' },
        { id: days[2].id, workout_id: passC, label: 'Tre v2' },
        { workout_id: passB, label: 'Fyra (ny)' },
      ],
    })
    expect(put.status).toBe(200)

    p = await plan()
    // day-3 item updated in place (workout + label), still planned, athlete's own item still present
    const day3Item = allPlanned(p).find((i) => i.program_day_id === days[2].id) as ItemDto
    expect(day3Item.workout?.id).toBe(passC)
    expect(day3Item.label).toBe('Tre v2')
    const athleteItem = allPlanned(p).find((i) => i.source === 'athlete')
    expect(athleteItem?.workout?.id).toBe(passC)
    // the NEW day landed directly after day 3's item (before the athlete's own — she anchored hers after i3? she anchored after i3 too;
    // template insertion goes directly after its predecessor's item, athlete item keeps its slot after that)
    const orderedIds = allPlanned(p).map((i) => i.label ?? i.workout?.name)
    expect(orderedIds).toContain('Fyra (ny)')
    expect(orderedIds.indexOf('Fyra (ny)')).toBe(orderedIds.indexOf('Tre v2') + 1)
    // frozen history: the done and skipped items are untouched
    expect(p.finished.find((i) => i.id === i1.id)?.status).toBe('done')
    expect(p.finished.find((i) => i.id === i2.id)?.skip_note).toBe('Sjuk')

    // DV1 pinned: finished items keep their absolute rank; before removing anything, the done
    // item is rank 1 and the skipped item is rank 2 (nothing precedes them yet).
    const i1PosBefore = p.finished.find((i) => i.id === i1.id)!.position
    const i2PosBefore = p.finished.find((i) => i.id === i2.id)!.position
    expect(i1PosBefore).toBe(1)
    expect(i2PosBefore).toBe(2)

    // Jimmy removes day 1 (whose item is done) and day 3 (planned)
    const put2 = await api('PUT', `/api/programs/${orgId}/${program}/days`, owner.token, {
      days: [
        { id: days[1].id, workout_id: passB, label: 'Två' },
      ],
    })
    expect(put2.status).toBe(200)
    p = await plan()
    // done item survives (program_day_id may go NULL via FK, the row stays); planned day-3 item is gone
    expect(p.finished.find((i) => i.id === i1.id)?.status).toBe('done')
    expect(allPlanned(p).some((i) => i.id === day3Item.id)).toBe(false)
    // athlete item still there
    expect(allPlanned(p).some((i) => i.source === 'athlete')).toBe(true)

    // DV1: positions form one full 1..N sequence over finished + planned, no gaps; the finished
    // items' absolute rank (both relative to each other and to their planned neighbour) is
    // unchanged from before the removal — only planned items were re-slotted by sync.
    const allItems = [...p.finished, ...allPlanned(p)]
    const positions = allItems.map((i) => i.position).sort((a, b) => a - b)
    expect(positions).toEqual(Array.from({ length: allItems.length }, (_, idx) => idx + 1))
    const i1After = p.finished.find((i) => i.id === i1.id)!
    const i2After = p.finished.find((i) => i.id === i2.id)!
    expect(i1After.position).toBe(i1PosBefore) // done item's rank unchanged
    expect(i2After.position).toBe(i2PosBefore) // skipped item's rank unchanged
    expect(i1After.position).toBeLessThan(i2After.position) // relative order preserved
    const athleteAfter = allPlanned(p).find((i) => i.source === 'athlete')!
    expect(athleteAfter.position).toBeGreaterThan(i2After.position) // planned neighbour still ordered after the finished history
  })

  it('two consecutive brand-new template days anchor to EACH OTHER, not to the end, even past an athlete-added item (CRITICAL regression)', async () => {
    const p3 = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: `Konsekutiv ${stamp}`,
      days: [{ workout_id: passA, label: 'D1' }, { workout_id: passB, label: 'D2' }, { workout_id: passA, label: 'D3' }],
    })).json()) as { id: string; days: DayDto[] }
    const assign3 = ((await (await post(`/api/assignments/${orgId}`, owner.token, { program_id: p3.id, athlete_user_id: alva.id })).json()) as { id: string }).id
    const plan3 = async () => (await (await api('GET', `/api/assignments/${orgId}/${assign3}/plan`, alva.token)).json()) as PlanDto

    let pp = await plan3()
    const d3item = allPlanned(pp)[2]
    // Alva adds her own item at the very end
    expect((await post(`/api/assignments/${orgId}/${assign3}/plan/items`, alva.token, { workout_id: passC, after_item_id: d3item.id })).status).toBe(200)

    // Jimmy appends TWO new days after day 3, in one PUT
    const put3 = await api('PUT', `/api/programs/${orgId}/${p3.id}/days`, owner.token, {
      days: [
        { id: p3.days[0].id, workout_id: passA, label: 'D1' },
        { id: p3.days[1].id, workout_id: passB, label: 'D2' },
        { id: p3.days[2].id, workout_id: passA, label: 'D3' },
        { workout_id: passB, label: 'D4 (ny)' },
        { workout_id: passA, label: 'D5 (ny)' },
      ],
    })
    expect(put3.status).toBe(200)

    pp = await plan3()
    const orderedLabels = allPlanned(pp).map((i) => i.label ?? i.workout?.name)
    // both new days land between D3 and the athlete's own item, in template order — the second
    // new day anchors after the FIRST new day (a 'new' slot), not after the last existing item
    expect(orderedLabels).toEqual(['D1', 'D2', 'D3', 'D4 (ny)', 'D5 (ny)', 'Pass C'])
    expect(allPlanned(pp).at(-1)?.source).toBe('athlete')
  })

  it('a brand-new template day whose predecessor item is already finished goes to the END, not adjacent to the finished item (rule 3, untested branch)', async () => {
    const p4 = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: `Avslutad-foregangare ${stamp}`,
      days: [{ workout_id: passA, label: 'E1' }, { workout_id: passB, label: 'E2' }, { workout_id: passA, label: 'E3' }],
    })).json()) as { id: string; days: DayDto[] }
    const assign4 = ((await (await post(`/api/assignments/${orgId}`, owner.token, { program_id: p4.id, athlete_user_id: alva.id })).json()) as { id: string }).id
    const plan4 = async () => (await (await api('GET', `/api/assignments/${orgId}/${assign4}/plan`, alva.token)).json()) as PlanDto

    let pp = await plan4()
    const [e1item, e2item] = allPlanned(pp)
    // Alva finishes E2's item before Jimmy edits the template
    expect((await post(`/api/assignments/${orgId}/${assign4}/plan/items/${e2item.id}/done`, alva.token)).status).toBe(200)

    // Jimmy inserts a brand-new day directly after E2 in the template array (between E2 and E3)
    const put4 = await api('PUT', `/api/programs/${orgId}/${p4.id}/days`, owner.token, {
      days: [
        { id: p4.days[0].id, workout_id: passA, label: 'E1' },
        { id: p4.days[1].id, workout_id: passB, label: 'E2' },
        { workout_id: passB, label: 'E4 (ny, efter avslutad E2)' },
        { id: p4.days[2].id, workout_id: passA, label: 'E3' },
      ],
    })
    expect(put4.status).toBe(200)

    pp = await plan4()
    // E2's item is frozen (done), untouched by the insertion
    expect(pp.finished.find((i) => i.id === e2item.id)?.status).toBe('done')
    // the new day is NOT adjacent to E2 (the finished item) — it lands at the END of the planned
    // queue, after E3, because rule 3 only anchors after a PLANNED predecessor
    const orderedLabels = allPlanned(pp).map((i) => i.label ?? i.workout?.name)
    expect(orderedLabels).toEqual(['E1', 'E3', 'E4 (ny, efter avslutad E2)'])
    expect(allPlanned(pp).find((i) => i.id === e1item.id)).toBeDefined()
  })

  it('weekly: sync recomputes dates from the template EXCEPT where the athlete moved the item', async () => {
    const weekly = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Veckor', schedule_mode: 'weekly', length_weeks: 2,
      days: [{ workout_id: passA, week_number: 1, weekday: 1 }, { workout_id: passB, week_number: 1, weekday: 4 }],
    })).json()) as { id: string; days: DayDto[] }
    const wa = (await (await post(`/api/assignments/${orgId}/self?date=2026-08-24`, alva.token, { program_id: weekly.id, start_date: '2026-08-24' })).json()) as { id: string; plan: PlanDto }
    const items = [wa.plan.next, ...wa.plan.upcoming].filter(Boolean) as ItemDto[]
    // Alva moves Thursday's item to Wednesday
    expect((await post(`/api/assignments/${orgId}/${wa.id}/plan/items/${items[1].id}/move`, alva.token, { scheduled_date: '2026-08-26' })).status).toBe(200)
    // Jimmy moves BOTH template days one weekday forward
    const put = await api('PUT', `/api/programs/${orgId}/${weekly.id}/days`, owner.token, {
      days: [
        { id: weekly.days[0].id, workout_id: passA, week_number: 1, weekday: 2 },
        { id: weekly.days[1].id, workout_id: passB, week_number: 1, weekday: 5 },
      ],
    })
    expect(put.status).toBe(200)
    const p = (await (await api('GET', `/api/assignments/${orgId}/${wa.id}/plan?date=2026-08-24`, alva.token)).json()) as PlanDto
    const all = [p.next, ...p.upcoming].filter(Boolean) as ItemDto[]
    const monItem = all.find((i) => i.workout?.id === passA) as ItemDto
    const thuItem = all.find((i) => i.workout?.id === passB) as ItemDto
    expect(monItem.scheduled_date).toBe('2026-08-25') // followed the template (Mon→Tue)
    expect(thuItem.scheduled_date).toBe('2026-08-26') // the athlete's move survives (overridden)
  })

  it('a program edit never finishes the program: with the last day removed it stays open, and a day added later reaches the plan', async () => {
    const p = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: `Byt sista dagen ${stamp}`, days: [{ workout_id: passA }, { workout_id: passB }],
    })).json()) as { id: string; days: DayDto[] }
    const id = ((await (await post(`/api/assignments/${orgId}/self`, alva.token, { program_id: p.id })).json()) as { id: string }).id
    const read = async () => (await (await api('GET', `/api/assignments/${orgId}/${id}`, alva.token)).json()) as { status: string; plan: PlanDto }
    expect((await post(`/api/assignments/${orgId}/${id}/plan/items/${(await read()).plan.next!.id}/done`, alva.token)).status).toBe(200)
    // the editor saves at once when a day is removed
    const first = { id: p.days[0].id, workout_id: passA }
    expect((await api('PUT', `/api/programs/${orgId}/${p.id}/days`, owner.token, { days: [first] })).status).toBe(200)
    expect(await read()).toMatchObject({ status: 'active', plan: { next: null } })
    expect((await api('PUT', `/api/programs/${orgId}/${p.id}/days`, owner.token, { days: [first, { workout_id: passC }] })).status).toBe(200)
    expect(await read()).toMatchObject({ status: 'active', plan: { next: { workout: { id: passC } } } })
    // the same for a program that is paused (following another one paused it)
    expect((await post(`/api/assignments/${orgId}/${id}/pause`, alva.token)).status).toBe(200)
    expect((await api('PUT', `/api/programs/${orgId}/${p.id}/days`, owner.token, { days: [] })).status).toBe(200)
    expect((await read()).status).toBe('paused')
  })
})
