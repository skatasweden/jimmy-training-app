import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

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
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: 'Knäböj' })).json()) as { id: string }).id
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
})
