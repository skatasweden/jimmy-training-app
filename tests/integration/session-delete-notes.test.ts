import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

type S = { id: string; status: string; started_at: string; completed_at: string | null; athlete_notes: string | null; rpe_session: number | null; corrects_session_id: string | null }
type Abilities = { exercises: Array<{ exercise: { id: string }; estimated: { one_rm_kg: number } | null }> }
type Person = { content: { stats: { sessions_completed: number } } | null }
const json = async <T>(r: Response) => (await r.json()) as T

/**
 * Logged sessions (2026-12-16, the owner's list §2): delete from history and undo it — the
 * statistics and the estimated max follow at once; the note and RPE change directly; a
 * correction keeps the original's date.
 */
describe('sessions: delete, restore, note, correction date', () => {
  let me: TestUser
  let orgId: string, exId: string, workoutId: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const base = () => `/api/sessions/${orgId}`

  async function trainOnce(kg: number): Promise<S> {
    const s = await json<S>(await api('POST', base(), me.token, { workout_id: workoutId }))
    expect((await api('PUT', `${base()}/${s.id}/rows/0/sets/1`, me.token, { reps: 5, weight_kg: kg })).status).toBe(200)
    const done = await api('POST', `${base()}/${s.id}/complete`, me.token, { athlete_notes: 'hemlig', rpe_session: 8 })
    expect(done.status).toBe(200)
    return json<S>(done)
  }
  const estimate = async () => (await json<Abilities>(await api('GET', `/api/abilities/${orgId}`, me.token))).exercises.find((e) => e.exercise.id === exId)?.estimated?.one_rm_kg ?? null
  const sessionsDone = async () => (await json<Person>(await api('GET', `/api/social/people/${me.id}`, me.token))).content?.stats.sessions_completed ?? -1

  beforeAll(async () => {
    me = await createTestUser('sess-del')
    orgId = (await createOrgAs(me, `Del ${stamp}`)).id
    exId = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, me.token, { name: `Bänk ${stamp}`, load_type: 'weight' }))).id
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, me.token, {
      name: 'Pass', rows: [{ exercise_id: exId, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 60 } }] } }],
    }))).id
  })
  afterAll(async () => { await deleteOrg(orgId); await deleteTestUser(me.id) })

  it('a deleted session stops counting at once, and counts again when restored', async () => {
    const s = await trainOnce(100)
    expect(await sessionsDone()).toBe(1)
    expect(await estimate()).toBe(116.5)

    const del = await api('DELETE', `${base()}/${s.id}`, me.token)
    expect(del.status).toBe(200)
    expect(await sessionsDone()).toBe(0)
    expect(await estimate()).toBeNull()
    expect((await api('GET', `${base()}/${s.id}`, me.token)).status).toBe(404)
    const deleted = await json<S[]>(await api('GET', `${base()}/deleted`, me.token))
    expect(deleted.map((d) => d.id)).toContain(s.id)

    const back = await api('POST', `${base()}/${s.id}/restore`, me.token)
    expect(back.status).toBe(200)
    expect(await sessionsDone()).toBe(1)
    expect(await estimate()).toBe(116.5)
    expect((await json<S[]>(await api('GET', `${base()}/deleted`, me.token))).map((d) => d.id)).not.toContain(s.id)
  })

  it('a session still going cannot be deleted — it says to abandon it', async () => {
    const s = await json<S>(await api('POST', base(), me.token, { workout_id: workoutId }))
    const r = await api('DELETE', `${base()}/${s.id}`, me.token)
    expect(r.status).toBe(409)
    expect((await json<{ message: string }>(r)).message).toMatch(/abandon/)
    await api('POST', `${base()}/${s.id}/abandon`, me.token)
  })

  it('the note and the effort change directly; the date and the sets stay', async () => {
    const s = await trainOnce(80)
    const r = await api('PATCH', `${base()}/${s.id}`, me.token, { athlete_notes: 'ny anteckning', rpe_session: 6.5 })
    expect(r.status).toBe(200)
    const after = await json<S>(r)
    expect(after.athlete_notes).toBe('ny anteckning')
    expect(after.rpe_session).toBe(6.5)
    expect(after.started_at).toBe(s.started_at)
    expect(after.completed_at).toBe(s.completed_at)
    expect((await api('PATCH', `${base()}/${s.id}`, me.token, { rpe_session: 11 })).status).toBe(400)
  })

  it('a correction keeps the original\'s date', async () => {
    const s = await trainOnce(90)
    await new Promise((r) => setTimeout(r, 1100))
    const corr = await json<S>(await api('POST', `${base()}/${s.id}/correct`, me.token))
    expect(corr.started_at).toBe(s.started_at)
    expect((await api('PUT', `${base()}/${corr.id}/rows/0/sets/1`, me.token, { reps: 5, weight_kg: 92.5 })).status).toBe(200)
    const done = await json<S>(await api('POST', `${base()}/${corr.id}/complete`, me.token, {}))
    expect(done.started_at).toBe(s.started_at)
    expect(done.completed_at).toBe(s.completed_at)
    // the replaced original is not restorable — only the correction is the session now
    expect((await api('POST', `${base()}/${s.id}/restore`, me.token)).status).toBe(409)
  })

  it('a correction that was thrown away does not hide the original: deleted, it is listed and comes back', async () => {
    const s = await trainOnce(95)
    const corr = await json<S>(await api('POST', `${base()}/${s.id}/correct`, me.token))
    expect((await api('POST', `${base()}/${corr.id}/discard`, me.token)).status).toBe(200)
    const deleted = async () => (await json<S[]>(await api('GET', `${base()}/deleted`, me.token))).map((d) => d.id)
    expect((await api('DELETE', `${base()}/${s.id}`, me.token)).status).toBe(200)
    expect(await deleted()).toContain(s.id)
    expect((await api('POST', `${base()}/${s.id}/restore`, me.token)).status).toBe(200)

    // once a later correction has replaced the original, the thrown-away one cannot come back as a second copy
    const second = await json<S>(await api('POST', `${base()}/${s.id}/correct`, me.token))
    expect((await api('POST', `${base()}/${second.id}/complete`, me.token, {})).status).toBe(200)
    const late = await api('POST', `${base()}/${corr.id}/restore`, me.token)
    expect(late.status).toBe(409)
    expect((await json<{ error: string }>(late)).error).toBe('session_replaced')
    const ids = await deleted()
    expect(ids).not.toContain(s.id)
    expect(ids).not.toContain(corr.id)
  })

  it('correcting a session marked as a test keeps the mark', async () => {
    const s = await trainOnce(98)
    expect((await api('PATCH', `${base()}/${s.id}`, me.token, { is_test: true })).status).toBe(200)
    const before = await sessionsDone()
    const corr = await json<S & { is_test: boolean }>(await api('POST', `${base()}/${s.id}/correct`, me.token))
    expect(corr.is_test).toBe(true)
    const done = await json<S & { is_test: boolean }>(await api('POST', `${base()}/${corr.id}/complete`, me.token, {}))
    expect(done.is_test).toBe(true)
    expect(await sessionsDone()).toBe(before)
  })

  it('the history pages: offset skips, a bad one is refused', async () => {
    const list = async (q: string) => (await json<S[]>(await api('GET', `${base()}/mine?${q}`, me.token))).map((x) => x.id)
    const all = await list('limit=100')
    expect(all.length).toBeGreaterThan(3)
    expect([...(await list('limit=2')), ...(await list('limit=2&offset=2'))]).toEqual(all.slice(0, 4))
    expect(await list(`offset=${all.length}`)).toEqual([])
    expect((await api('GET', `${base()}/mine?offset=-1`, me.token)).status).toBe(400)
  })

  it('the open API: an imported session lands on the day it was trained; delete and restore by key', async () => {
    const key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${orgId}`, me.token, { label: 'Claude', scopes: ['read', 'write'] }))).key
    const imp = await api('POST', '/api/v1/sessions?date=2026-12-01', key, { workout_id: workoutId, rows: [{ position: 0, outcome: 'done' }] })
    expect(imp.status).toBe(201)
    const s = (await json<{ data: S }>(imp)).data
    expect(s.started_at.slice(0, 10)).toBe('2026-12-01')
    expect(s.completed_at?.slice(0, 10)).toBe('2026-12-01')
    expect((await api('PATCH', `/api/v1/sessions/${s.id}`, key, { rpe_session: 7 })).status).toBe(200)
    expect((await api('DELETE', `/api/v1/sessions/${s.id}`, key)).status).toBe(200)
    const deleted = await json<{ data: Array<{ id: string }> }>(await api('GET', '/api/v1/sessions/deleted', key))
    expect(deleted.data.map((d) => d.id)).toContain(s.id)
    const back = await api('POST', `/api/v1/sessions/${s.id}/restore`, key)
    expect(back.status).toBe(200)
    expect((await json<{ data: S }>(back)).data.rpe_session).toBe(7)
  })
})
