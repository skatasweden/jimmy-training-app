import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

type Log = { position: number; set_number: number; outcome: string; reps: number | null; calories: number | null; weight_kg: number | null }
type Block = { group: string | null; format: { format: string } | null; rounds: number | null; phases: unknown[]; clock_s: number | null }
type W = { id: string; blocks: Record<string, unknown>; rows: Array<{ id: string; exercise_id: string; superset_group: string | null; prescription: unknown }>; coach: { blocks: Block[]; warnings: unknown[] } }
type S = { id: string; status: string; logs: Log[]; block_results: Record<string, Record<string, unknown>>; snapshot: { blocks: Record<string, unknown> }; coach: { blocks: Block[] } }
const json = async <T>(r: Response) => (await r.json()) as T

/**
 * CrossFit block formats end to end (spec 2026-12-23): a workout with an AMRAP and a for-time
 * block is written, copied, followed, trained and scored — in the app, through /api/v1 and MCP.
 */
describe('workout formats: for time, amrap, emom', () => {
  let me: TestUser, friend: TestUser
  let space: string, friendSpace: string, key: string
  let pull: string, thruster: string, row: string
  let workoutId: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const free = { kind: 'free' }
  const w = () => `/api/workouts/${space}`
  const s = () => `/api/sessions/${space}`
  const v1 = (method: string, path: string, body?: unknown) =>
    SELF.fetch(`http://localhost/api/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const rows = () => [
    { exercise_id: thruster, superset_group: 'a', prescription: { sets: [21, 15, 9].map((reps) => ({ reps, load: { kind: 'kg', value: 42.5 }, women: { kg: 30 } })) } },
    { exercise_id: pull, superset_group: 'a', prescription: { sets: [21, 15, 9].map((reps) => ({ reps, load: { kind: 'bodyweight' } })) } },
    { exercise_id: row, superset_group: 'b', prescription: { sets: [{ calories: 12, women: { calories: 9 }, load: free }] } },
    { exercise_id: pull, superset_group: 'b', prescription: { sets: [{ reps: 5, load: free }] } },
  ]
  const blocks = { A: { format: 'for_time', time_cap_s: 600, goal: 'Under 8 min' }, B: { format: 'amrap', duration_s: 420 } }

  beforeAll(async () => {
    me = await createTestUser('wod')
    friend = await createTestUser('wod-friend')
    space = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', me.token))).org.id
    friendSpace = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', friend.token))).org.id
    key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${space}`, me.token, { label: 'wod', scopes: ['read', 'write'] }))).key
    const ex = async (name: string, load_type: string) => (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, me.token, { name: `${name} ${stamp}`, load_type }))).id
    pull = await ex('Räckhäv', 'bodyweight')
    thruster = await ex('Thruster', 'weight')
    row = await ex('Rodd', 'distance')
    const r = await api('POST', w(), me.token, { name: 'Fran och en AMRAP', rows: rows(), blocks })
    expect(r.status).toBe(201)
    const made = await json<W>(r)
    workoutId = made.id
    expect(made.blocks).toEqual(blocks)
    expect(made.coach.warnings).toEqual([])
    expect(made.coach.blocks.map((b) => [b.group, b.format?.format, b.rounds, b.phases.length, b.clock_s])).toEqual([['A', 'for_time', 3, 3, 600], ['B', 'amrap', null, 1, 420]])
  })
  afterAll(async () => { await deleteOrg(space); await deleteOrg(friendSpace); await deleteTestUser(me.id); await deleteTestUser(friend.id) })

  it('rows without blocks keep the ones still in use; a block without its rows is refused with a reason', async () => {
    const copy = await json<W>(await api('POST', `${w()}/${workoutId}/duplicate`, me.token))
    expect(copy.blocks).toEqual(blocks)
    const kept = copy.rows.filter((x) => x.superset_group === 'A').map((x) => ({ id: x.id, exercise_id: x.exercise_id, superset_group: 'A', prescription: x.prescription }))
    const fewer = await json<W>(await api('PUT', `${w()}/${copy.id}/rows`, me.token, { rows: kept }))
    expect(fewer.blocks).toEqual({ A: blocks.A })
    const none = await json<W>(await api('PUT', `${w()}/${copy.id}/rows`, me.token, { rows: kept, blocks: {} }))
    expect(none.blocks).toEqual({})
    const bad = await api('PUT', `${w()}/${copy.id}/rows`, me.token, { rows: kept, blocks: { C: { format: 'for_time' } } })
    expect(bad.status).toBe(400)
    expect(await json(bad)).toMatchObject({ error: 'invalid_blocks', message: expect.stringContaining('superset_group "C"') })
    const v = await v1('PUT', `/workouts/${copy.id}/rows`, { rows: kept, blocks: { A: { format: 'emom' } } })
    expect(v.status).toBe(400)
    expect(await json(v)).toMatchObject({ error: { code: 'validation_error', details: { reason: 'invalid_blocks' } } })
  })

  it('a public program shows the format, and following it copies the blocks', async () => {
    const p = await json<{ id: string }>(await api('POST', `/api/programs/${space}`, me.token, { name: `Passbank ${stamp}`, schedule_mode: 'sequence', days: [{ workout_id: workoutId }] }))
    expect((await v1('PATCH', `/programs/${p.id}`, { visibility: 'public' })).status).toBe(200)
    const pub = await json<{ data: { days: Array<{ workout: { blocks: unknown; rows: unknown[] } }> } }>(await v1('GET', `/explore/programs/${p.id}`))
    expect(pub.data.days[0].workout.blocks).toEqual(blocks)
    const followed = await api('POST', `/api/explore/programs/${p.id}/follow`, friend.token)
    expect(followed.status).toBeLessThan(300)
    const list = await json<{ workouts?: Array<{ id: string }> } | Array<{ id: string }>>(await api('GET', `/api/workouts/${friendSpace}`, friend.token))
    const mine = Array.isArray(list) ? list : list.workouts ?? []
    expect(mine).toHaveLength(1)
    const own = await json<W>(await api('GET', `/api/workouts/${friendSpace}/${mine[0].id}`, friend.token))
    expect(own.blocks).toEqual(blocks)
  })

  it('a session: the format is frozen, a score writes its sets, writing it again replaces them, and it can be taken back', async () => {
    const started = await api('POST', s(), me.token, { workout_id: workoutId })
    expect(started.status).toBe(201)
    const session = await json<S>(started)
    expect(session.snapshot.blocks).toEqual(blocks)
    expect(session.block_results).toEqual({})
    const put = (group: string, body: unknown) => api('PUT', `${s()}/${session.id}/blocks/${group}/result`, me.token, body)
    const of = (x: S, positions: number[]) => x.logs.filter((l) => positions.includes(l.position)).map((l) => [l.position, l.set_number, l.outcome, l.calories ?? l.reps, l.weight_kg])

    const done = await json<S>(await put('a', { time_s: 412, variant: 'women', splits_s: [190, 140, 82] }))
    expect(done.block_results).toEqual({ A: { time_s: 412, variant: 'women', splits_s: [190, 140, 82], rounds: 3 } })
    expect(of(done, [0, 1])).toEqual([[0, 1, 'done', 21, 30], [0, 2, 'done', 15, 30], [0, 3, 'done', 9, 30], [1, 1, 'done', 21, null], [1, 2, 'done', 15, null], [1, 3, 'done', 9, null]])

    const capped = await json<S>(await put('A', { capped: true, rounds: 2, reps: 4, variant: 'men' }))
    expect(capped.block_results.A).toEqual({ capped: true, rounds: 2, reps: 4, time_s: 600, variant: 'men' })
    expect(of(capped, [0, 1])).toEqual([[0, 1, 'done', 21, 42.5], [0, 2, 'done', 15, 42.5], [0, 3, 'adjusted', 4, 42.5], [1, 1, 'done', 21, null], [1, 2, 'done', 15, null], [1, 3, 'skipped', null, null]])

    const amrap = await json<S>(await put('B', { rounds: 4, reps: 10, variant: 'men' }))
    expect(of(amrap, [2, 3])).toEqual([[2, 1, 'done', 12, null], [2, 2, 'done', 12, null], [2, 3, 'done', 12, null], [2, 4, 'done', 12, null], [2, 5, 'adjusted', 10, null], [3, 1, 'done', 5, null], [3, 2, 'done', 5, null], [3, 3, 'done', 5, null], [3, 4, 'done', 5, null]])
    expect(of(amrap, [0]).length).toBe(3) // the other block is untouched

    for (const [group, body, status, error] of [['B', { rounds: 4, reps: 40 }, 400, 'invalid_block_result'], ['B', [], 400, 'invalid_body'], ['Q', { rounds: 1 }, 404, 'not_found']] as const) {
      const r = await put(group, body)
      expect(r.status).toBe(status)
      expect((await json<{ error: string }>(r)).error).toBe(error)
    }
    const gone = await json<S>(await api('DELETE', `${s()}/${session.id}/blocks/B/result`, me.token))
    expect(Object.keys(gone.block_results)).toEqual(['A'])
    expect(of(gone, [2, 3])).toEqual([])

    // the same through the open API, short form
    const v = await v1('PUT', `/sessions/${session.id}/blocks/B/result?view=compact`, { rounds: 5 })
    expect(v.status).toBe(200)
    expect((await json<{ data: { sets_left: number; next: unknown } }>(v)).data).toMatchObject({ sets_left: 0, next: null })

    expect((await api('POST', `${s()}/${session.id}/complete`, me.token, {})).status).toBe(200)
    expect((await put('A', { time_s: 100 })).status).toBe(409)
    const read = await json<S>(await api('GET', `${s()}/${session.id}`, me.token))
    expect(read.block_results).toMatchObject({ A: { capped: true }, B: { rounds: 5 } })

    // a correction starts from the scores
    const fix = await json<S>(await api('POST', `${s()}/${session.id}/correct`, me.token))
    expect(fix.block_results).toEqual(read.block_results)
    expect(fix.logs.length).toBe(read.logs.length)
    expect((await api('POST', `${s()}/${fix.id}/discard`, me.token)).status).toBe(200)
  })

  it('ordinary sets have no result, and calories are logged like any value', async () => {
    const plain = await json<W>(await v1('POST', '/workouts', { name: 'Rodd', rows: [{ exercise_id: row, prescription: { sets: [{ calories: 20, load: free }], rest_s: 0 } }] }).then(async (r) => new Response(JSON.stringify((await json<{ data: W }>(r)).data))))
    const session = await json<S>(await api('POST', s(), me.token, { workout_id: plain.id }))
    const r = await json<S>(await api('PUT', `${s()}/${session.id}/rows/0/sets/1`, me.token, { calories: 23 }))
    expect(r.logs[0]).toMatchObject({ outcome: 'adjusted', calories: 23, reps: null })
    expect((await api('PUT', `${s()}/${session.id}/blocks/A/result`, me.token, { time_s: 60 })).status).toBe(404)
    expect((await api('POST', `${s()}/${session.id}/discard`, me.token)).status).toBe(200)
  })
})
