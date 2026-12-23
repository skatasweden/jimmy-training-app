import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface RowDto {
  id: string
  position: number
  exercise_id: string
  superset_group: string | null
  prescription: { sets: Array<Record<string, unknown>>; rest_s?: number; tempo?: string; notes?: string }
  exercise: { id: string; name: string; load_type: string; movement_pattern: string; deleted: boolean } | null
}
interface Dto {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  est_duration_min: number | null
  tags: string[]
  rows: RowDto[]
  created_by: string | null
  updated_at: string
}
interface SummaryDto { id: string; name: string; exercise_count: number; tags: string[] }

const P5x80 = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 120 }
const P3x8 = { sets: [{ reps: 8, load: { kind: 'rir', value: 2 } }, { reps: 8, load: { kind: 'rir', value: 2 } }, { reps: 8, load: { kind: 'rir', value: 1 } }] }

const put = (path: string, token: string, body: unknown) => api('PUT', path, token, body)

/**
 * Slice 4 — workouts (docs/ROADMAP.md row 4): meta CRUD + soft delete for owner/coach, the atomic
 * whole-list row engine (stable ids, exercise binding), duplicate, read for every member.
 */
describe('workouts', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let orgId: string
  let squat: string, bench: string, row: string, retired: string
  let passA: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('wo-owner', 'Jimmy'), createTestUser('wo-coach', 'Coach'), createTestUser('wo-ath', 'Alva')])
    orgId = (await createOrgAs(owner, `Pass ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, athlete.id, 'athlete')
    const mk = async (name: string, load_type = 'weight') => ((await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `${name} ${stamp}`, load_type })).json()) as { id: string }).id
    squat = await mk('Knäböj')
    bench = await mk('Bänkpress')
    row = await mk('Rodd', 'time')
    retired = await mk('Gammal övning')
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('POST creates a workout with defaults, a slug and created_by; server-owned keys from the body are dropped (G5)', async () => {
    const res = await api('POST', `/api/workouts/${orgId}`, owner.token, {
      name: '  Pass A  ', description: 'Benpass.', est_duration_min: 60, tags: ['styrka', ' ben ', 'styrka'],
      org_id: '00000000-0000-0000-0000-000000000000', slug: 'hacked', created_by: coach.id, deleted_at: '2020-01-01',
    })
    expect(res.status).toBe(201)
    const w = (await res.json()) as Dto
    passA = w.id
    expect(w.name).toBe('Pass A')
    expect(w.slug).toBe('pass-a')
    expect(w.org_id).toBe(orgId)
    expect(w.description).toBe('Benpass.')
    expect(w.est_duration_min).toBe(60)
    expect(w.tags).toEqual(['styrka', 'ben'])
    expect(w.rows).toEqual([])
    expect(w.created_by).toBe(owner.id)
    const { data } = await admin.from('workouts').select('deleted_at, slug').eq('id', passA).single()
    expect(data?.deleted_at).toBeNull()
    expect(data?.slug).toBe('pass-a')
  })

  it('a second workout with the same name gets a suffixed slug; defaults apply', async () => {
    const res = await api('POST', `/api/workouts/${orgId}`, coach.token, { name: 'Pass A' })
    expect(res.status).toBe(201)
    const w = (await res.json()) as Dto
    expect(w.slug).toMatch(/^pass-a-[0-9a-f]{4}$/)
    expect(w.description).toBeNull()
    expect(w.est_duration_min).toBeNull()
    expect(w.tags).toEqual([])
    expect((await api('DELETE', `/api/workouts/${orgId}/${w.id}`, coach.token)).status).toBe(204)
  })

  it('validation 400s use fixed identifiers', async () => {
    const cases: Array<[unknown, string]> = [
      [{ name: '' }, 'invalid_name'],
      [{ name: 'x'.repeat(121) }, 'invalid_name'],
      [{ name: 'B', est_duration_min: 0 }, 'invalid_est_duration_min'],
      [{ name: 'B', tags: 'styrka' }, 'invalid_tags'],
      [{ name: 'B', description: 'x'.repeat(4001) }, 'invalid_description'],
      [{ name: 'B', rows: 'nope' }, 'invalid_rows'],
      [{ name: 'B', rows: [{ exercise_id: 'nope', prescription: P5x80 }] }, 'invalid_exercise'],
      [{ name: 'B', rows: [{ exercise_id: squat }] }, 'invalid_sets'],
      [{ name: 'B', rows: [{ exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'lbs' } }] } }] }, 'invalid_load'],
      [{ name: 'B', rows: [{ exercise_id: squat, superset_group: 'A-1', prescription: P5x80 }] }, 'invalid_superset_group'],
      [{ name: 'B', rows: [{ id: crypto.randomUUID(), exercise_id: squat, prescription: P5x80 }] }, 'invalid_row_id'],
      [{ name: 'B', rows: [{ exercise_id: '00000000-0000-4000-8000-000000000000', prescription: P5x80 }] }, 'invalid_exercise'],
    ]
    for (const [body, error] of cases) {
      const res = await api('POST', `/api/workouts/${orgId}`, owner.token, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await res.json()).toMatchObject({ error })
    }
    // a wrong row is named: which row, which set, which field, which exercise
    const at = async (rows: unknown) => ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'B', rows })).json()) as { message?: string }).message
    const good = { exercise_id: squat, prescription: P5x80 }
    expect(await at([good, good, { ...good, prescription: { sets: [P5x80.sets[0], { reps: '5' }] } }])).toBe('rows[2].prescription.sets[1].reps: a whole number, 1–999.')
    expect(await at([good, { ...good, exercise_id: '00000000-0000-4000-8000-000000000000' }])).toBe('rows[1].exercise_id (00000000-0000-4000-8000-000000000000): not in the exercise list.')
    expect((await api('POST', `/api/workouts/${orgId}`, owner.token, 'not json' as unknown)).status).toBe(400)
    // nothing half-created
    const list = (await (await api('GET', `/api/workouts/${orgId}`, owner.token)).json()) as SummaryDto[]
    expect(list.filter((w) => w.name === 'B')).toHaveLength(0)
  })

  it('POST with rows creates the workout AND its rows in order with the exercise summary embedded', async () => {
    const res = await api('POST', `/api/workouts/${orgId}`, owner.token, {
      name: 'Med rader', rows: [
        { exercise_id: squat, prescription: P5x80 },
        { exercise_id: bench, superset_group: 'a', prescription: P3x8 },
        { exercise_id: row, superset_group: 'A', prescription: { sets: [{ time_s: 120, load: { kind: 'rpe', value: 8 } }], notes: 'Hårt.' } },
      ],
    })
    expect(res.status).toBe(201)
    const w = (await res.json()) as Dto
    expect(w.rows.map((r) => r.position)).toEqual([0, 1, 2])
    expect(w.rows.map((r) => r.exercise_id)).toEqual([squat, bench, row])
    expect(w.rows.map((r) => r.superset_group)).toEqual([null, 'A', 'A'])
    expect(w.rows[0].prescription).toEqual({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 120 })
    expect(w.rows[2].prescription).toEqual({ sets: [{ time_s: 120, load: { kind: 'rpe', value: 8 } }], notes: 'Hårt.' })
    expect(w.rows[0].exercise).toEqual({ id: squat, name: `Knäböj ${stamp}`, load_type: 'weight', movement_pattern: 'other', deleted: false })
    expect(w.rows[2].exercise?.load_type).toBe('time')
    for (const r of w.rows) expect(r.id).toMatch(/^[0-9a-f-]{36}$/)
    expect((await api('DELETE', `/api/workouts/${orgId}/${w.id}`, owner.token)).status).toBe(204)
  })

  it('list: summaries with exercise_count, ordered by name, search + tag filter, hostile q is harmless', async () => {
    const withRows = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Zeta count', tags: ['kondition'], rows: [{ exercise_id: squat, prescription: P5x80 }, { exercise_id: bench, prescription: P5x80 }] })).json()) as Dto
    const list = (await (await api('GET', `/api/workouts/${orgId}`, athlete.token)).json()) as SummaryDto[]
    expect(list.map((w) => w.name)).toEqual([...list.map((w) => w.name)].sort((a, b) => a.localeCompare(b)))
    expect(list.find((w) => w.id === withRows.id)?.exercise_count).toBe(2)
    expect(list.find((w) => w.id === passA)?.exercise_count).toBe(0)
    const q = (await (await api('GET', `/api/workouts/${orgId}?q=zeta`, owner.token)).json()) as SummaryDto[]
    expect(q.map((w) => w.id)).toEqual([withRows.id])
    const tag = (await (await api('GET', `/api/workouts/${orgId}?tag=kondition`, owner.token)).json()) as SummaryDto[]
    expect(tag.map((w) => w.id)).toEqual([withRows.id])
    const none = (await (await api('GET', `/api/workouts/${orgId}?tag=finnsinte`, owner.token)).json()) as SummaryDto[]
    expect(none).toEqual([])
    const hostile = await api('GET', `/api/workouts/${orgId}?q=${encodeURIComponent("%_,)(or.name.eq.x\\")}`, owner.token)
    expect(hostile.status).toBe(200)
    expect(await hostile.json()).toEqual([])
    expect((await api('DELETE', `/api/workouts/${orgId}/${withRows.id}`, owner.token)).status).toBe(204)
  })

  it('GET one → 404 for unknown / malformed id (uniform)', async () => {
    expect((await api('GET', `/api/workouts/${orgId}/00000000-0000-4000-8000-000000000000`, owner.token)).status).toBe(404)
    expect((await api('GET', `/api/workouts/${orgId}/not-a-uuid`, owner.token)).status).toBe(404)
  })

  it('PATCH: allow-list (slug/org_id/deleted_at/rows ignored), name stays required, slug stable across rename', async () => {
    const res = await api('PATCH', `/api/workouts/${orgId}/${passA}`, coach.token, {
      name: 'Pass A — ben', est_duration_min: 75, tags: ['ben'], slug: 'pwned', org_id: '00000000-0000-0000-0000-000000000000', deleted_at: '2020-01-01', rows: [{ exercise_id: squat, prescription: P5x80 }],
    })
    expect(res.status).toBe(200)
    const w = (await res.json()) as Dto
    expect(w.name).toBe('Pass A — ben')
    expect(w.slug).toBe('pass-a')
    expect(w.est_duration_min).toBe(75)
    expect(w.tags).toEqual(['ben'])
    expect(w.rows).toEqual([])
    expect(w.org_id).toBe(orgId)
    expect((await api('PATCH', `/api/workouts/${orgId}/${passA}`, coach.token, { name: '' })).status).toBe(400)
    expect((await api('PATCH', `/api/workouts/${orgId}/${passA}`, coach.token, { slug: 'x' })).status).toBe(400)
    expect(await (await api('PATCH', `/api/workouts/${orgId}/${passA}`, coach.token, { slug: 'x' })).json()).toEqual({ error: 'no_valid_fields' })
    const cleared = (await (await api('PATCH', `/api/workouts/${orgId}/${passA}`, coach.token, { est_duration_min: null, description: '' })).json()) as Dto
    expect(cleared.est_duration_min).toBeNull()
    expect(cleared.description).toBeNull()
  })

  it('PUT rows: replaces the list atomically, keeps ids of surviving rows, assigns ids to new rows, renumbers by array order', async () => {
    const first = await put(`/api/workouts/${orgId}/${passA}/rows`, coach.token, { rows: [
      { exercise_id: squat, prescription: P5x80 },
      { exercise_id: bench, prescription: P3x8 },
    ] })
    expect(first.status).toBe(200)
    const w1 = (await first.json()) as Dto
    expect(w1.rows).toHaveLength(2)
    const [squatRow, benchRow] = w1.rows
    expect(squatRow.exercise_id).toBe(squat)
    expect(benchRow.exercise_id).toBe(bench)

    // reorder (bench first), edit bench's prescription in place, add a row, drop nothing
    const second = await put(`/api/workouts/${orgId}/${passA}/rows`, coach.token, { rows: [
      { id: benchRow.id, exercise_id: bench, superset_group: 'b', prescription: { sets: [{ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 80, rm_reps: 3 }, rpe: 8 }], tempo: '3-1-1' } },
      { id: squatRow.id, exercise_id: squat, prescription: P5x80 },
      { exercise_id: row, prescription: { sets: [{ distance_m: 500, load: { kind: 'free', text: 'lugnt' } }] } },
    ] })
    expect(second.status).toBe(200)
    const w2 = (await second.json()) as Dto
    expect(w2.rows.map((r) => r.position)).toEqual([0, 1, 2])
    expect(w2.rows[0].id).toBe(benchRow.id)
    expect(w2.rows[1].id).toBe(squatRow.id)
    expect(w2.rows[2].id).not.toBe(benchRow.id)
    expect(w2.rows[0].superset_group).toBe('B')
    expect(w2.rows[0].prescription).toEqual({ sets: [{ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 80, rm_reps: 3 }, rpe: 8 }], tempo: '3-1-1' })
    expect(w2.rows[2].prescription).toEqual({ sets: [{ distance_m: 500, load: { kind: 'free', text: 'lugnt' } }] })
    expect(new Date(w2.updated_at).getTime()).toBeGreaterThanOrEqual(new Date(w1.updated_at).getTime())

    // drop the squat row, keep the others → 2 rows, ids stable
    const third = (await (await put(`/api/workouts/${orgId}/${passA}/rows`, coach.token, { rows: [
      { id: w2.rows[0].id, exercise_id: bench, prescription: P3x8 },
      { id: w2.rows[2].id, exercise_id: row, prescription: { sets: [{ time_s: 60, load: { kind: 'bodyweight' } }] } },
    ] })).json()) as Dto
    expect(third.rows.map((r) => r.id)).toEqual([w2.rows[0].id, w2.rows[2].id])
    const { count } = await admin.from('workout_exercises').select('id', { count: 'exact', head: true }).eq('workout_id', passA)
    expect(count).toBe(2)

    // empty list is allowed (a workout with no rows)
    const empty = (await (await put(`/api/workouts/${orgId}/${passA}/rows`, coach.token, { rows: [] })).json()) as Dto
    expect(empty.rows).toEqual([])
    // GET agrees
    const got = (await (await api('GET', `/api/workouts/${orgId}/${passA}`, athlete.token)).json()) as Dto
    expect(got.rows).toEqual([])
  })

  it('PUT rows: refuses a foreign row id, a soft-deleted exercise, an unknown exercise and a bad body — nothing changes', async () => {
    const other = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Other', rows: [{ exercise_id: squat, prescription: P5x80 }] })).json()) as Dto
    const otherRowId = other.rows[0].id
    const before = (await (await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { rows: [{ exercise_id: squat, prescription: P5x80 }] })).json()) as Dto
    expect(before.rows).toHaveLength(1)

    const foreignRow = await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { rows: [{ id: otherRowId, exercise_id: bench, prescription: P5x80 }] })
    expect(foreignRow.status).toBe(400)
    expect(await foreignRow.json()).toEqual({ error: 'invalid_row_id' })
    const stillOther = (await (await api('GET', `/api/workouts/${orgId}/${other.id}`, owner.token)).json()) as Dto
    expect(stillOther.rows[0].exercise_id).toBe(squat)

    expect((await api('DELETE', `/api/exercises/${orgId}/${retired}`, owner.token)).status).toBe(204)
    const dead = await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { rows: [{ exercise_id: retired, prescription: P5x80 }] })
    expect(dead.status).toBe(400)
    expect(await dead.json()).toEqual({ error: 'invalid_exercise', message: `rows[0].exercise_id (${retired}): not in the exercise list.` })

    expect((await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { rows: [{ exercise_id: '00000000-0000-4000-8000-000000000000', prescription: P5x80 }] })).status).toBe(400)
    expect((await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { nope: 1 })).status).toBe(400)
    expect(await (await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { nope: 1 })).json()).toEqual({ error: 'invalid_rows', message: 'rows: a list of at most 60 rows.' })
    expect((await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, [] as unknown)).status).toBe(400)

    const after = (await (await api('GET', `/api/workouts/${orgId}/${passA}`, owner.token)).json()) as Dto
    expect(after.rows.map((r) => r.id)).toEqual(before.rows.map((r) => r.id))
    expect((await api('DELETE', `/api/workouts/${orgId}/${other.id}`, owner.token)).status).toBe(204)
  })

  it('a retired exercise already in a workout stays in the read, flagged deleted', async () => {
    // The API refuses to delete an exercise a workout uses (409 exercise_in_use), so this state
    // only arises from outside (e.g. the 2026-11-22 merge) — produce it with the service role.
    const tmp = ((await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Snart borta ${stamp}` })).json()) as { id: string }).id
    const w = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Med borttagen', rows: [{ exercise_id: tmp, prescription: P5x80 }, { exercise_id: squat, prescription: P5x80 }] })).json()) as Dto
    expect((await api('DELETE', `/api/exercises/${orgId}/${tmp}`, owner.token)).status).toBe(409)
    expect((await admin.from('exercises').update({ deleted_at: new Date().toISOString() }).eq('id', tmp)).error).toBeNull()
    const got = (await (await api('GET', `/api/workouts/${orgId}/${w.id}`, owner.token)).json()) as Dto
    expect(got.rows[0].exercise).toEqual(expect.objectContaining({ id: tmp, name: `Snart borta ${stamp}`, deleted: true }))
    // duplicate skips the retired row (a copy binds live exercises only)
    const dup = (await (await api('POST', `/api/workouts/${orgId}/${w.id}/duplicate`, owner.token)).json()) as Dto
    expect(dup.rows.map((r) => r.exercise_id)).toEqual([squat])
    for (const id of [w.id, dup.id]) expect((await api('DELETE', `/api/workouts/${orgId}/${id}`, owner.token)).status).toBe(204)
  })

  it('duplicate → 201 "(kopia)" with a fresh slug, all live rows copied with NEW ids and identical prescriptions', async () => {
    await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { rows: [
      { exercise_id: squat, superset_group: 'A', prescription: P5x80 },
      { exercise_id: bench, superset_group: 'A', prescription: P3x8 },
    ] })
    const res = await api('POST', `/api/workouts/${orgId}/${passA}/duplicate`, coach.token)
    expect(res.status).toBe(201)
    const dup = (await res.json()) as Dto
    const src = (await (await api('GET', `/api/workouts/${orgId}/${passA}`, coach.token)).json()) as Dto
    expect(dup.id).not.toBe(passA)
    expect(dup.name).toBe(`${src.name} (kopia)`)
    expect(dup.slug).not.toBe(src.slug)
    expect(dup.est_duration_min).toBe(src.est_duration_min)
    expect(dup.tags).toEqual(src.tags)
    expect(dup.created_by).toBe(coach.id)
    expect(dup.rows).toHaveLength(2)
    expect(dup.rows.map((r) => r.exercise_id)).toEqual(src.rows.map((r) => r.exercise_id))
    expect(dup.rows.map((r) => r.superset_group)).toEqual(['A', 'A'])
    expect(dup.rows.map((r) => r.prescription)).toEqual(src.rows.map((r) => r.prescription))
    expect(dup.rows.map((r) => r.id)).not.toContain(src.rows[0].id)
    expect((await api('DELETE', `/api/workouts/${orgId}/${dup.id}`, coach.token)).status).toBe(204)
  })

  it('athlete reads the list and a workout but cannot create / patch / put rows / delete / duplicate (G4)', async () => {
    expect((await api('GET', `/api/workouts/${orgId}`, athlete.token)).status).toBe(200)
    expect((await api('GET', `/api/workouts/${orgId}/${passA}`, athlete.token)).status).toBe(200)
    expect((await api('POST', `/api/workouts/${orgId}`, athlete.token, { name: 'Mitt' })).status).toBe(403)
    expect((await api('PATCH', `/api/workouts/${orgId}/${passA}`, athlete.token, { name: 'x' })).status).toBe(403)
    expect((await put(`/api/workouts/${orgId}/${passA}/rows`, athlete.token, { rows: [] })).status).toBe(403)
    expect((await api('DELETE', `/api/workouts/${orgId}/${passA}`, athlete.token)).status).toBe(403)
    expect((await api('POST', `/api/workouts/${orgId}/${passA}/duplicate`, athlete.token)).status).toBe(403)
    const still = (await (await api('GET', `/api/workouts/${orgId}/${passA}`, owner.token)).json()) as Dto
    expect(still.rows).toHaveLength(2)
  })

  it('unauthenticated → 401 on every verb', async () => {
    expect((await api('GET', `/api/workouts/${orgId}`, null)).status).toBe(401)
    expect((await api('POST', `/api/workouts/${orgId}`, null, { name: 'x' })).status).toBe(401)
    expect((await api('GET', `/api/workouts/${orgId}/${passA}`, null)).status).toBe(401)
  })

  it('soft delete: 204, hidden from list, every verb answers 404 afterwards, rows kept in the DB, deleting again → 404', async () => {
    const res = await api('DELETE', `/api/workouts/${orgId}/${passA}`, owner.token)
    expect(res.status).toBe(204)
    const list = (await (await api('GET', `/api/workouts/${orgId}`, owner.token)).json()) as SummaryDto[]
    expect(list.find((w) => w.id === passA)).toBeUndefined()
    expect((await api('GET', `/api/workouts/${orgId}/${passA}`, owner.token)).status).toBe(404)
    expect((await api('PATCH', `/api/workouts/${orgId}/${passA}`, owner.token, { name: 'x' })).status).toBe(404)
    expect((await put(`/api/workouts/${orgId}/${passA}/rows`, owner.token, { rows: [] })).status).toBe(404)
    expect((await api('POST', `/api/workouts/${orgId}/${passA}/duplicate`, owner.token)).status).toBe(404)
    expect((await api('DELETE', `/api/workouts/${orgId}/${passA}`, owner.token)).status).toBe(404)
    const { data } = await admin.from('workouts').select('deleted_at').eq('id', passA).single()
    expect(data?.deleted_at).not.toBeNull()
    const { count } = await admin.from('workout_exercises').select('id', { count: 'exact', head: true }).eq('workout_id', passA)
    expect(count).toBe(2)
    // the RPC itself refuses a soft-deleted workout (second lock)
    const { data: rpc } = await admin.rpc('workout_replace_rows', { p_workout_id: passA, p_org_id: orgId, p_rows: [] })
    expect(rpc).toBe(false)
  })
})
