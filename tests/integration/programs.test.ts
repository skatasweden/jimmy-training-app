import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

interface DayDto {
  id: string
  workout_id: string | null
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  workout: { id: string; name: string; est_duration_min: number | null; exercise_count: number; deleted: boolean } | null
}
interface Dto {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  schedule_mode: 'sequence' | 'weekly'
  length_weeks: number | null
  is_template: boolean
  days: DayDto[]
  created_by: string | null
  updated_at: string
}
interface SummaryDto { id: string; name: string; schedule_mode: string; length_weeks: number | null; is_template: boolean; day_count: number }

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const put = (path: string, token: string, body: unknown) => api('PUT', path, token, body)

/**
 * Slice 5 — programs (docs/ROADMAP.md row 5): meta CRUD + soft delete for owner/coach, the mode
 * invariant (sequence | weekly), the atomic whole-list day engine (stable ids, workout binding,
 * server-owned positions/slots), duplicate, read for every member.
 */
describe('programs', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let orgId: string
  let passA: string, passB: string, passC: string, retired: string
  let grund: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('pr-owner', 'Jimmy'), createTestUser('pr-coach', 'Coach'), createTestUser('pr-ath', 'Alva')])
    orgId = (await createOrgAs(owner, `Program ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, athlete.id, 'athlete')
    const ex = ((await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${EX}` })).json()) as { id: string }).id
    const mk = async (name: string, rows = 1, est: number | null = null) => ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, {
      name, est_duration_min: est, rows: Array.from({ length: rows }, () => ({ exercise_id: ex, prescription: P })),
    })).json()) as { id: string }).id
    passA = await mk('Pass A', 2, 45)
    passB = await mk('Pass B', 1)
    passC = await mk('Pass C', 0)
    retired = await mk('Gammalt pass')
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('POST creates a sequence program with defaults, a slug and created_by; server-owned keys from the body are dropped (G5)', async () => {
    const res = await api('POST', `/api/programs/${orgId}`, owner.token, {
      name: '  Grund  ', description: 'Bas.', is_template: true,
      org_id: '00000000-0000-0000-0000-000000000000', slug: 'hacked', created_by: coach.id, deleted_at: '2020-01-01',
    })
    expect(res.status).toBe(201)
    const p = (await res.json()) as Dto
    grund = p.id
    expect(p.name).toBe('Grund')
    expect(p.slug).toBe('grund')
    expect(p.org_id).toBe(orgId)
    expect(p.description).toBe('Bas.')
    expect(p.schedule_mode).toBe('sequence')
    expect(p.length_weeks).toBeNull()
    expect(p.is_template).toBe(true)
    expect(p.days).toEqual([])
    expect(p.created_by).toBe(owner.id)
    const { data } = await admin.from('programs').select('deleted_at, slug').eq('id', grund).single()
    expect(data?.deleted_at).toBeNull()
    expect(data?.slug).toBe('grund')
  })

  it('a second program with the same name gets a suffixed slug; weekly defaults to 4 weeks', async () => {
    const res = await api('POST', `/api/programs/${orgId}`, coach.token, { name: 'Grund', schedule_mode: 'weekly' })
    expect(res.status).toBe(201)
    const p = (await res.json()) as Dto
    expect(p.slug).toMatch(/^grund-[0-9a-f]{4}$/)
    expect(p.schedule_mode).toBe('weekly')
    expect(p.length_weeks).toBe(4)
    expect(p.is_template).toBe(false)
    expect((await api('DELETE', `/api/programs/${orgId}/${p.id}`, coach.token)).status).toBe(204)
  })

  it('validation 400s use fixed identifiers; nothing half-created', async () => {
    const cases: Array<[unknown, string]> = [
      [{ name: '' }, 'invalid_name'],
      [{ name: 'x'.repeat(121) }, 'invalid_name'],
      [{ name: 'B', schedule_mode: 'monthly' }, 'invalid_schedule_mode'],
      [{ name: 'B', length_weeks: 4 }, 'invalid_length_weeks'],
      [{ name: 'B', schedule_mode: 'weekly', length_weeks: 0 }, 'invalid_length_weeks'],
      [{ name: 'B', is_template: 'ja' }, 'invalid_is_template'],
      [{ name: 'B', description: 'x'.repeat(4001) }, 'invalid_description'],
      [{ name: 'B', days: 'nope' }, 'invalid_days'],
      [{ name: 'B', days: [{ workout_id: 'nope' }] }, 'invalid_workout'],
      [{ name: 'B', days: [{}] }, 'invalid_day'],
      [{ name: 'B', days: [{ workout_id: passA, week_number: 1, weekday: 1 }] }, 'invalid_day_shape'],
      [{ name: 'B', schedule_mode: 'weekly', days: [{ workout_id: passA }] }, 'invalid_week'],
      [{ name: 'B', schedule_mode: 'weekly', length_weeks: 2, days: [{ workout_id: passA, week_number: 3, weekday: 1 }] }, 'invalid_week'],
      [{ name: 'B', schedule_mode: 'weekly', days: [{ workout_id: passA, week_number: 1, weekday: 0 }] }, 'invalid_weekday'],
      [{ name: 'B', days: [{ id: crypto.randomUUID(), workout_id: passA }] }, 'invalid_day_id'],
      [{ name: 'B', days: [{ workout_id: '00000000-0000-4000-8000-000000000000' }] }, 'invalid_workout'],
      [{ name: 'B', days: [{ workout_id: passA, label: 'x'.repeat(81) }] }, 'invalid_label'],
    ]
    for (const [body, error] of cases) {
      const res = await api('POST', `/api/programs/${orgId}`, owner.token, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await res.json()).toEqual({ error })
    }
    expect((await api('POST', `/api/programs/${orgId}`, owner.token, 'not json' as unknown)).status).toBe(400)
    const list = (await (await api('GET', `/api/programs/${orgId}`, owner.token)).json()) as SummaryDto[]
    expect(list.filter((p) => p.name === 'B')).toHaveLength(0)
  })

  it('POST weekly with days creates the program AND its days with server-owned slots and the workout summary embedded', async () => {
    const res = await api('POST', `/api/programs/${orgId}`, owner.token, {
      name: 'Vecka med dagar', schedule_mode: 'weekly', length_weeks: 2, days: [
        { workout_id: passA, week_number: 1, weekday: 1, label: 'Ben' },
        { workout_id: passB, week_number: 1, weekday: 1 },
        { label: 'Vila', week_number: 1, weekday: 2, notes: 'Promenad.' },
        { workout_id: passC, week_number: 2, weekday: 7, is_optional: true },
      ],
    })
    expect(res.status).toBe(201)
    const p = (await res.json()) as Dto
    expect(p.days.map((d) => [d.week_number, d.weekday, d.slot, d.sequence_index])).toEqual([[1, 1, 1, null], [1, 1, 2, null], [1, 2, 1, null], [2, 7, 1, null]])
    expect(p.days[0].workout).toEqual({ id: passA, name: 'Pass A', translations: {}, est_duration_min: 45, exercise_count: 2, deleted: false, cover_url: null })
    expect(p.days[0].label).toBe('Ben')
    expect(p.days[2]).toMatchObject({ workout_id: null, workout: null, label: 'Vila', notes: 'Promenad.', is_optional: false })
    expect(p.days[3].is_optional).toBe(true)
    expect(p.days[3].workout?.exercise_count).toBe(0)
    for (const d of p.days) expect(d.id).toMatch(/^[0-9a-f-]{36}$/)
    expect((await api('DELETE', `/api/programs/${orgId}/${p.id}`, owner.token)).status).toBe(204)
  })

  it('list: summaries with day_count, ordered by name, search + mode filter, unknown mode → [], hostile q is harmless', async () => {
    const withDays = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Zeta count', schedule_mode: 'weekly', days: [{ workout_id: passA, week_number: 1, weekday: 1 }, { label: 'Vila', week_number: 1, weekday: 2 }] })).json()) as Dto
    const list = (await (await api('GET', `/api/programs/${orgId}`, athlete.token)).json()) as SummaryDto[]
    expect(list.map((p) => p.name)).toEqual([...list.map((p) => p.name)].sort((a, b) => a.localeCompare(b)))
    expect(list.find((p) => p.id === withDays.id)).toMatchObject({ day_count: 2, schedule_mode: 'weekly', length_weeks: 4 })
    expect(list.find((p) => p.id === grund)?.day_count).toBe(0)
    const q = (await (await api('GET', `/api/programs/${orgId}?q=zeta`, owner.token)).json()) as SummaryDto[]
    expect(q.map((p) => p.id)).toEqual([withDays.id])
    const weekly = (await (await api('GET', `/api/programs/${orgId}?mode=weekly`, owner.token)).json()) as SummaryDto[]
    expect(weekly.map((p) => p.id)).toEqual([withDays.id])
    const seq = (await (await api('GET', `/api/programs/${orgId}?mode=sequence`, owner.token)).json()) as SummaryDto[]
    expect(seq.map((p) => p.id)).toContain(grund)
    expect(seq.map((p) => p.id)).not.toContain(withDays.id)
    expect(await (await api('GET', `/api/programs/${orgId}?mode=monthly`, owner.token)).json()).toEqual([])
    const hostile = await api('GET', `/api/programs/${orgId}?q=${encodeURIComponent("%_,)(or.name.eq.x\\")}`, owner.token)
    expect(hostile.status).toBe(200)
    expect(await hostile.json()).toEqual([])
    expect((await api('DELETE', `/api/programs/${orgId}/${withDays.id}`, owner.token)).status).toBe(204)
  })

  it('GET one → 404 for unknown / malformed id (uniform)', async () => {
    expect((await api('GET', `/api/programs/${orgId}/00000000-0000-4000-8000-000000000000`, owner.token)).status).toBe(404)
    expect((await api('GET', `/api/programs/${orgId}/not-a-uuid`, owner.token)).status).toBe(404)
  })

  it('PATCH: allow-list (slug/org_id/deleted_at/days ignored), name stays required, slug stable across rename', async () => {
    const res = await api('PATCH', `/api/programs/${orgId}/${grund}`, coach.token, {
      name: 'Grund — höst', is_template: false, slug: 'pwned', org_id: '00000000-0000-0000-0000-000000000000', deleted_at: '2020-01-01', days: [{ workout_id: passA }],
    })
    expect(res.status).toBe(200)
    const p = (await res.json()) as Dto
    expect(p.name).toBe('Grund — höst')
    expect(p.slug).toBe('grund')
    expect(p.is_template).toBe(false)
    expect(p.days).toEqual([])
    expect(p.org_id).toBe(orgId)
    expect((await api('PATCH', `/api/programs/${orgId}/${grund}`, coach.token, { name: '' })).status).toBe(400)
    expect(await (await api('PATCH', `/api/programs/${orgId}/${grund}`, coach.token, { slug: 'x' })).json()).toEqual({ error: 'no_valid_fields' })
    const cleared = (await (await api('PATCH', `/api/programs/${orgId}/${grund}`, coach.token, { description: '' })).json()) as Dto
    expect(cleared.description).toBeNull()
  })

  it('PATCH mode: switch allowed on an empty program (weekly gets default length, back to sequence clears it); length on a sequence program → 400', async () => {
    const toWeekly = await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { schedule_mode: 'weekly' })
    expect(toWeekly.status).toBe(200)
    expect((await toWeekly.json()) as Dto).toMatchObject({ schedule_mode: 'weekly', length_weeks: 4 })
    const longer = (await (await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { length_weeks: 8 })).json()) as Dto
    expect(longer.length_weeks).toBe(8)
    // same mode re-sent is a no-op 200
    expect((await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { schedule_mode: 'weekly' })).status).toBe(200)
    const back = (await (await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { schedule_mode: 'sequence' })).json()) as Dto
    expect(back).toMatchObject({ schedule_mode: 'sequence', length_weeks: null })
    const bad = await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { length_weeks: 6 })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({ error: 'invalid_length_weeks' })
  })

  it('PUT days (sequence): replaces the list atomically, keeps ids of surviving days, assigns ids to new days, renumbers by array order, rest markers round-trip', async () => {
    const first = await put(`/api/programs/${orgId}/${grund}/days`, coach.token, { days: [
      { workout_id: passA, label: 'Ben' },
      { workout_id: passB },
    ] })
    expect(first.status).toBe(200)
    const p1 = (await first.json()) as Dto
    expect(p1.days.map((d) => d.sequence_index)).toEqual([1, 2])
    const [dayA, dayB] = p1.days
    expect(dayA.workout_id).toBe(passA)
    expect(dayB.workout_id).toBe(passB)

    // reorder (B first), edit A's label + notes in place, add a rest marker, drop nothing
    const second = await put(`/api/programs/${orgId}/${grund}/days`, coach.token, { days: [
      { id: dayB.id, workout_id: passB, is_optional: true },
      { id: dayA.id, workout_id: passA, label: 'Ben — tungt', notes: 'Fokus teknik.' },
      { label: 'Vila' },
    ] })
    expect(second.status).toBe(200)
    const p2 = (await second.json()) as Dto
    expect(p2.days.map((d) => d.sequence_index)).toEqual([1, 2, 3])
    expect(p2.days[0].id).toBe(dayB.id)
    expect(p2.days[0].is_optional).toBe(true)
    expect(p2.days[1].id).toBe(dayA.id)
    expect(p2.days[1]).toMatchObject({ label: 'Ben — tungt', notes: 'Fokus teknik.' })
    expect(p2.days[2].id).not.toBe(dayA.id)
    expect(p2.days[2]).toMatchObject({ workout_id: null, workout: null, label: 'Vila', sequence_index: 3 })
    expect(new Date(p2.updated_at).getTime()).toBeGreaterThanOrEqual(new Date(p1.updated_at).getTime())

    // drop day A, keep the others → 2 days, ids stable, renumbered
    const third = (await (await put(`/api/programs/${orgId}/${grund}/days`, coach.token, { days: [
      { id: p2.days[0].id, workout_id: passB },
      { id: p2.days[2].id, label: 'Vila' },
    ] })).json()) as Dto
    expect(third.days.map((d) => d.id)).toEqual([p2.days[0].id, p2.days[2].id])
    expect(third.days.map((d) => d.sequence_index)).toEqual([1, 2])
    const { count } = await admin.from('program_days').select('id', { count: 'exact', head: true }).eq('program_id', grund)
    expect(count).toBe(2)

    // empty list is allowed
    const empty = (await (await put(`/api/programs/${orgId}/${grund}/days`, coach.token, { days: [] })).json()) as Dto
    expect(empty.days).toEqual([])
    const got = (await (await api('GET', `/api/programs/${orgId}/${grund}`, athlete.token)).json()) as Dto
    expect(got.days).toEqual([])
  })

  it('PUT days: refuses a foreign day id, a soft-deleted workout, an unknown workout, the wrong shape and a bad body — nothing changes', async () => {
    const other = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Other', days: [{ workout_id: passA }] })).json()) as Dto
    const otherDayId = other.days[0].id
    const before = (await (await put(`/api/programs/${orgId}/${grund}/days`, owner.token, { days: [{ workout_id: passA }] })).json()) as Dto
    expect(before.days).toHaveLength(1)

    const foreignDay = await put(`/api/programs/${orgId}/${grund}/days`, owner.token, { days: [{ id: otherDayId, workout_id: passB }] })
    expect(foreignDay.status).toBe(400)
    expect(await foreignDay.json()).toEqual({ error: 'invalid_day_id' })
    const stillOther = (await (await api('GET', `/api/programs/${orgId}/${other.id}`, owner.token)).json()) as Dto
    expect(stillOther.days[0].workout_id).toBe(passA)

    expect((await api('DELETE', `/api/workouts/${orgId}/${retired}`, owner.token)).status).toBe(204)
    const dead = await put(`/api/programs/${orgId}/${grund}/days`, owner.token, { days: [{ workout_id: retired }] })
    expect(dead.status).toBe(400)
    expect(await dead.json()).toEqual({ error: 'invalid_workout' })

    expect((await put(`/api/programs/${orgId}/${grund}/days`, owner.token, { days: [{ workout_id: '00000000-0000-4000-8000-000000000000' }] })).status).toBe(400)
    const shape = await put(`/api/programs/${orgId}/${grund}/days`, owner.token, { days: [{ workout_id: passA, week_number: 1, weekday: 1 }] })
    expect(await shape.json()).toEqual({ error: 'invalid_day_shape' })
    expect(await (await put(`/api/programs/${orgId}/${grund}/days`, owner.token, { nope: 1 })).json()).toEqual({ error: 'invalid_days' })
    expect((await put(`/api/programs/${orgId}/${grund}/days`, owner.token, [] as unknown)).status).toBe(400)

    const after = (await (await api('GET', `/api/programs/${orgId}/${grund}`, owner.token)).json()) as Dto
    expect(after.days.map((d) => d.id)).toEqual(before.days.map((d) => d.id))
    expect((await api('DELETE', `/api/programs/${orgId}/${other.id}`, owner.token)).status).toBe(204)
  })

  it('PATCH mode → 409 mode_locked while days exist; the DB trigger refuses it too; length cannot shrink below a planned week', async () => {
    const locked = await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { schedule_mode: 'weekly' })
    expect(locked.status).toBe(409)
    expect(await locked.json()).toEqual({ error: 'mode_locked' })
    // renaming still works while locked
    expect((await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { name: 'Grund' })).status).toBe(200)
    // direct service-role probe: the protection trigger holds even without the engine
    const { error: trg } = await admin.from('programs').update({ schedule_mode: 'weekly', length_weeks: 4 }).eq('id', grund)
    expect(trg?.message ?? '').toContain('program_mode_locked')
    // and a day of the wrong shape is refused by the guard trigger
    const { error: shape } = await admin.from('program_days').insert({ program_id: grund, workout_id: passA, week_number: 1, weekday: 1 })
    expect(shape?.message ?? '').toContain('program_day_mode_mismatch')
    // a mixed-shape row is refused by the CHECK regardless of mode
    const { error: mixed } = await admin.from('program_days').insert({ program_id: grund, workout_id: passA, sequence_index: 9, week_number: 1, weekday: 1 })
    expect(mixed).not.toBeNull()

    // weekly program: shrinking length below the highest planned week → 400
    const w = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Krymp', schedule_mode: 'weekly', length_weeks: 6, days: [{ workout_id: passA, week_number: 5, weekday: 3 }] })).json()) as Dto
    const shrink = await api('PATCH', `/api/programs/${orgId}/${w.id}`, owner.token, { length_weeks: 4 })
    expect(shrink.status).toBe(400)
    expect(await shrink.json()).toEqual({ error: 'invalid_length_weeks' })
    expect(((await (await api('PATCH', `/api/programs/${orgId}/${w.id}`, owner.token, { length_weeks: 5 })).json()) as Dto).length_weeks).toBe(5)
    // and a PUT into week 6 is now refused (week > length)
    expect(await (await put(`/api/programs/${orgId}/${w.id}/days`, owner.token, { days: [{ workout_id: passA, week_number: 6, weekday: 1 }] })).json()).toEqual({ error: 'invalid_week' })
    expect((await api('DELETE', `/api/programs/${orgId}/${w.id}`, owner.token)).status).toBe(204)
  })

  it('PUT days (weekly): moving a day between cells keeps its id; slots re-derive from array order', async () => {
    const w = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Flytt', schedule_mode: 'weekly', length_weeks: 2, days: [
      { workout_id: passA, week_number: 1, weekday: 1 }, { workout_id: passB, week_number: 1, weekday: 1 },
    ] })).json()) as Dto
    const [a, b] = w.days
    expect([a.slot, b.slot]).toEqual([1, 2])
    const moved = (await (await put(`/api/programs/${orgId}/${w.id}/days`, owner.token, { days: [
      { id: b.id, workout_id: passB, week_number: 1, weekday: 1 },
      { id: a.id, workout_id: passA, week_number: 2, weekday: 4 },
    ] })).json()) as Dto
    expect(moved.days.map((d) => [d.id, d.week_number, d.weekday, d.slot])).toEqual([[b.id, 1, 1, 1], [a.id, 2, 4, 1]])
    expect((await api('DELETE', `/api/programs/${orgId}/${w.id}`, owner.token)).status).toBe(204)
  })

  it('a retired workout already planned stays in the read, flagged deleted; duplicate skips it', async () => {
    const tmp = ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Snart borta' })).json()) as { id: string }).id
    const p = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Med borttaget', days: [{ workout_id: tmp }, { workout_id: passA }, { label: 'Vila' }] })).json()) as Dto
    expect((await api('DELETE', `/api/workouts/${orgId}/${tmp}`, owner.token)).status).toBe(204)
    const got = (await (await api('GET', `/api/programs/${orgId}/${p.id}`, owner.token)).json()) as Dto
    expect(got.days[0].workout).toEqual(expect.objectContaining({ id: tmp, name: 'Snart borta', deleted: true }))
    const dup = (await (await api('POST', `/api/programs/${orgId}/${p.id}/duplicate`, owner.token)).json()) as Dto
    expect(dup.days.map((d) => [d.workout_id, d.label, d.sequence_index])).toEqual([[passA, null, 1], [null, 'Vila', 2]])
    for (const id of [p.id, dup.id]) expect((await api('DELETE', `/api/programs/${orgId}/${id}`, owner.token)).status).toBe(204)
  })

  it('a deleted workout does not lock the day editor: a day that already has it may stay, a new or changed day may not get it', async () => {
    const mk = async (name: string) => ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name })).json()) as { id: string }).id
    const gone = await mk('Tas bort')
    const p = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Med hål', days: [{ workout_id: passA }, { workout_id: gone }] })).json()) as Dto
    expect((await api('DELETE', `/api/workouts/${orgId}/${gone}`, owner.token)).status).toBe(204)
    const days = p.days.map((d) => ({ id: d.id, workout_id: d.workout_id }))
    // adding a day, and moving the ones that are there, works — the editor always sends the full list
    const added = await put(`/api/programs/${orgId}/${p.id}/days`, owner.token, { days: [days[1], days[0], { workout_id: passB }] })
    expect(added.status).toBe(200)
    const after = (await added.json()) as Dto
    expect(after.days.map((d) => d.workout_id)).toEqual([gone, passA, passB])
    expect(after.days[0].workout?.deleted).toBe(true)
    // … but the deleted workout is not handed to a new day, or to a day that had another one
    for (const bad of [[...days, { workout_id: gone }], [{ id: days[0].id, workout_id: gone }, days[1]]]) {
      const res = await put(`/api/programs/${orgId}/${p.id}/days`, owner.token, { days: bad })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid_workout' })
    }
    expect((await api('DELETE', `/api/programs/${orgId}/${p.id}`, owner.token)).status).toBe(204)
  })

  it('a rest day is workout_id null: it is called "Vila" in the app\'s languages when no label came with it', async () => {
    const res = await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Med vila', days: [{ workout_id: passA }, { workout_id: null }] })
    expect(res.status).toBe(201)
    const p = (await res.json()) as Dto
    expect(p.days[1]).toMatchObject({ workout_id: null, label: 'Vila', translations: { en: { name: 'Rest' }, fi: { name: 'Lepo' } } })
    expect((await api('DELETE', `/api/programs/${orgId}/${p.id}`, owner.token)).status).toBe(204)
  })

  it('duplicate → 201 "(kopia)" with a fresh slug, same mode/length/template, all live days copied with NEW ids', async () => {
    const src = (await (await api('POST', `/api/programs/${orgId}`, coach.token, { name: 'Vecka 4', schedule_mode: 'weekly', length_weeks: 3, is_template: true, days: [
      { workout_id: passA, week_number: 1, weekday: 1, label: 'Ben', notes: 'Hårt.' }, { workout_id: passB, week_number: 1, weekday: 1, is_optional: true }, { label: 'Vila', week_number: 3, weekday: 7 },
    ] })).json()) as Dto
    const res = await api('POST', `/api/programs/${orgId}/${src.id}/duplicate`, coach.token)
    expect(res.status).toBe(201)
    const dup = (await res.json()) as Dto
    expect(dup.id).not.toBe(src.id)
    expect(dup.name).toBe('Vecka 4 (kopia)')
    expect(dup.slug).not.toBe(src.slug)
    expect(dup).toMatchObject({ schedule_mode: 'weekly', length_weeks: 3, is_template: true, created_by: coach.id })
    expect(dup.days).toHaveLength(3)
    const strip = (d: DayDto) => ({ workout_id: d.workout_id, week_number: d.week_number, weekday: d.weekday, slot: d.slot, label: d.label, notes: d.notes, is_optional: d.is_optional })
    expect(dup.days.map(strip)).toEqual(src.days.map(strip))
    expect(dup.days.map((d) => d.id)).not.toContain(src.days[0].id)
    for (const id of [src.id, dup.id]) expect((await api('DELETE', `/api/programs/${orgId}/${id}`, coach.token)).status).toBe(204)
  })

  it('athlete reads the list and a program but cannot create / patch / put days / delete / duplicate (G4)', async () => {
    expect((await api('GET', `/api/programs/${orgId}`, athlete.token)).status).toBe(200)
    expect((await api('GET', `/api/programs/${orgId}/${grund}`, athlete.token)).status).toBe(200)
    expect((await api('POST', `/api/programs/${orgId}`, athlete.token, { name: 'Mitt' })).status).toBe(403)
    expect((await api('PATCH', `/api/programs/${orgId}/${grund}`, athlete.token, { name: 'x' })).status).toBe(403)
    expect((await put(`/api/programs/${orgId}/${grund}/days`, athlete.token, { days: [] })).status).toBe(403)
    expect((await api('DELETE', `/api/programs/${orgId}/${grund}`, athlete.token)).status).toBe(403)
    expect((await api('POST', `/api/programs/${orgId}/${grund}/duplicate`, athlete.token)).status).toBe(403)
    const still = (await (await api('GET', `/api/programs/${orgId}/${grund}`, owner.token)).json()) as Dto
    expect(still.days).toHaveLength(1)
  })

  it('unauthenticated → 401 on every verb', async () => {
    expect((await api('GET', `/api/programs/${orgId}`, null)).status).toBe(401)
    expect((await api('POST', `/api/programs/${orgId}`, null, { name: 'x' })).status).toBe(401)
    expect((await api('GET', `/api/programs/${orgId}/${grund}`, null)).status).toBe(401)
  })

  it('soft delete: 204, hidden from list, every verb answers 404 afterwards, days kept in the DB, deleting again → 404', async () => {
    const res = await api('DELETE', `/api/programs/${orgId}/${grund}`, owner.token)
    expect(res.status).toBe(204)
    const list = (await (await api('GET', `/api/programs/${orgId}`, owner.token)).json()) as SummaryDto[]
    expect(list.find((p) => p.id === grund)).toBeUndefined()
    expect((await api('GET', `/api/programs/${orgId}/${grund}`, owner.token)).status).toBe(404)
    expect((await api('PATCH', `/api/programs/${orgId}/${grund}`, owner.token, { name: 'x' })).status).toBe(404)
    expect((await put(`/api/programs/${orgId}/${grund}/days`, owner.token, { days: [] })).status).toBe(404)
    expect((await api('POST', `/api/programs/${orgId}/${grund}/duplicate`, owner.token)).status).toBe(404)
    expect((await api('DELETE', `/api/programs/${orgId}/${grund}`, owner.token)).status).toBe(404)
    const { data } = await admin.from('programs').select('deleted_at').eq('id', grund).single()
    expect(data?.deleted_at).not.toBeNull()
    const { count } = await admin.from('program_days').select('id', { count: 'exact', head: true }).eq('program_id', grund)
    expect(count).toBe(1)
    // the RPC itself refuses a soft-deleted program (second lock)
    const { data: rpc } = await admin.rpc('program_replace_days', { p_program_id: grund, p_org_id: orgId, p_days: [] })
    expect(rpc).toBe(false)
  })
})
