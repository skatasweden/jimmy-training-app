import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

type Log = { position: number; set_number: number; outcome: string; time_s: number | null; reps: number | null; exercise_id: string }
type Step = { position: number; set_number: number }
type Row = { position: number; exercise_id: string; exercise: { name: string }; swapped_from?: { id: string } | null }
type S = {
  id: string; status: string; started_at: string; completed_at: string | null
  logs: Log[]; row_order: number[]; snapshot: { rows: Row[] }; coach: { steps: Step[] }
  summary: { skipped: number; adjusted: number; done: number }
}
const json = async <T>(r: Response) => (await r.json()) as T

/**
 * The session player never stops you (2026-12-17, the owner's list §10) — the server side of the
 * twelve scenarios: skip the rest of an exercise (saved work kept, the rest skipped, never done),
 * the person's own order and a swapped exercise, more or fewer sets, a time corrected afterwards,
 * an old open session when starting a new one (discard → restore), a session open for days
 * (dated by its sets), and the same through /api/v1 and MCP.
 */
describe('sessions: the player never stops you', () => {
  let me: TestUser
  let space: string, key: string
  let runId: string, benchId: string, rowId: string, swapId: string, workoutId: string, circuitId: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const base = () => `/api/sessions/${space}`
  const interval = { time_s: 60, load: { kind: 'free' as const } }

  async function start(workout = workoutId): Promise<S> {
    const r = await api('POST', base(), me.token, { workout_id: workout })
    expect(r.status).toBe(201)
    return json<S>(r)
  }
  const discard = (id: string) => api('POST', `${base()}/${id}/discard`, me.token)
  const logged = (s: S, position: number) => s.logs.filter((l) => l.position === position).sort((a, b) => a.set_number - b.set_number)

  beforeAll(async () => {
    me = await createTestUser('never-stuck')
    space = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', me.token))).org.id
    key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${space}`, me.token, { label: 'stuck', scopes: ['read', 'write'] }))).key
    const ex = async (name: string, load_type: string) => (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, me.token, { name: `${name} ${stamp}`, load_type }))).id
    runId = await ex('Intervall', 'time')
    benchId = await ex('Bänk', 'weight')
    rowId = await ex('Rodd', 'weight')
    swapId = await ex('Hantelpress', 'weight')
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, me.token, {
      name: 'Intervaller + styrka',
      rows: [
        { exercise_id: runId, prescription: { sets: Array.from({ length: 8 }, () => interval), rest_s: 30 } },
        { exercise_id: benchId, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 60 } }, { reps: 5, load: { kind: 'kg', value: 60 } }, { reps: 5, load: { kind: 'kg', value: 60 } }], rest_s: 120 } },
        { exercise_id: rowId, prescription: { sets: [{ reps: 8, load: { kind: 'kg', value: 40 } }, { reps: 8, load: { kind: 'kg', value: 40 } }], rest_s: 90 } },
      ],
    }))).id
    circuitId = (await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, me.token, {
      name: 'Cirkel',
      rows: [
        { exercise_id: benchId, superset_group: 'a', prescription: { sets: Array.from({ length: 5 }, () => ({ reps: 10, load: { kind: 'kg', value: 20 } })), rest_s: 0 } },
        { exercise_id: rowId, superset_group: 'a', prescription: { sets: Array.from({ length: 5 }, () => ({ reps: 10, load: { kind: 'kg', value: 20 } })), rest_s: 60 } },
      ],
    }))).id
  })
  afterAll(async () => { await deleteOrg(space); await deleteTestUser(me.id) })

  it('scenario 1: interval 3 of 8 interrupted at 40 of 60 s, then "Nästa" — the work is saved, the rest skipped (never done), the next set is the next exercise', async () => {
    const s = await start()
    for (const n of [1, 2]) expect((await api('PUT', `${base()}/${s.id}/rows/0/sets/${n}`, me.token, {})).status).toBe(200)
    expect((await api('PUT', `${base()}/${s.id}/rows/0/sets/3`, me.token, { time_s: 40 })).status).toBe(200)
    const r = await api('POST', `${base()}/${s.id}/rows/0/skip-rest`, me.token)
    expect(r.status).toBe(200)
    const after = await json<S>(r)
    const rows = logged(after, 0)
    expect(rows.map((l) => l.outcome)).toEqual(['done', 'done', 'adjusted', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped'])
    expect(rows[2].time_s).toBe(40)
    expect(rows.slice(3).every((l) => l.time_s === null)).toBe(true)
    // the next set to do is the first of the next exercise
    const open = after.coach.steps.find((st) => !after.logs.some((l) => l.position === st.position && l.set_number === st.set_number))
    expect(open).toMatchObject({ position: 1, set_number: 1 })
    // a second "Nästa" (a double tap) changes nothing
    const again = await json<S>(await api('POST', `${base()}/${s.id}/rows/0/skip-rest`, me.token))
    expect(logged(again, 0).map((l) => l.outcome)).toEqual(rows.map((l) => l.outcome))
    expect((await discard(s.id)).status).toBe(200)
  })

  it('scenario 2: a whole exercise skipped (the rack is taken) and done later; skipped sets alone never feed the estimated max', async () => {
    const s = await start()
    const skipped = await json<S>(await api('POST', `${base()}/${s.id}/rows/1/skip-rest`, me.token))
    expect(logged(skipped, 1).map((l) => l.outcome)).toEqual(['skipped', 'skipped', 'skipped'])
    // coming back: a skipped set is logged over
    const back = await json<S>(await api('PUT', `${base()}/${s.id}/rows/1/sets/1`, me.token, {}))
    expect(logged(back, 1).map((l) => l.outcome)).toEqual(['done', 'skipped', 'skipped'])
    // undo of a skip = un-log it
    const undone = await json<S>(await api('DELETE', `${base()}/${s.id}/rows/1/sets/2`, me.token))
    expect(logged(undone, 1).map((l) => l.set_number)).toEqual([1, 3])
    expect((await discard(s.id)).status).toBe(200)

    const only = await start()
    await api('POST', `${base()}/${only.id}/rows/1/skip-rest`, me.token)
    expect((await api('POST', `${base()}/${only.id}/complete`, me.token, {})).status).toBe(200)
    const abilities = await json<{ exercises: Array<{ exercise: { id: string }; estimated: unknown; suggestion: unknown }> }>(await api('GET', `/api/abilities/${space}`, me.token))
    const bench = abilities.exercises.find((e) => e.exercise.id === benchId)
    expect(bench?.estimated ?? null).toBeNull()
    expect(bench?.suggestion ?? null).toBeNull()
  })

  it('scenario 3: the order and a swapped exercise are the session\'s; the coach script follows the order; the plan stays', async () => {
    const s = await start()
    expect(s.row_order).toEqual([0, 1, 2])
    const moved = await api('PUT', `${base()}/${s.id}/order`, me.token, { order: [1, 2, 0] })
    expect(moved.status).toBe(200)
    const m = await json<S>(moved)
    expect(m.row_order).toEqual([1, 2, 0])
    expect(m.coach.steps[0]).toMatchObject({ position: 1, set_number: 1 })
    expect(m.coach.steps.at(-1)).toMatchObject({ position: 0, set_number: 8 })
    expect((await api('PUT', `${base()}/${s.id}/order`, me.token, { order: [1, 1, 0] })).status).toBe(400)
    expect((await api('PUT', `${base()}/${s.id}/order`, me.token, { order: [1, 2] })).status).toBe(400)

    // a set done before the swap keeps its exercise; the sets after it count for the new one
    await api('PUT', `${base()}/${s.id}/rows/2/sets/1`, me.token, {})
    const sw = await api('PUT', `${base()}/${s.id}/rows/2/exercise`, me.token, { exercise_id: swapId })
    expect(sw.status).toBe(200)
    const swapped = await json<S>(sw)
    const row2 = swapped.snapshot.rows.find((r) => r.position === 2)!
    expect(row2.exercise_id).toBe(swapId)
    expect(row2.swapped_from?.id).toBe(rowId)
    const after = await json<S>(await api('PUT', `${base()}/${s.id}/rows/2/sets/2`, me.token, {}))
    expect(logged(after, 2).map((l) => l.exercise_id)).toEqual([rowId, swapId])
    expect((await api('PUT', `${base()}/${s.id}/rows/2/exercise`, me.token, { exercise_id: crypto.randomUUID() })).status).toBe(400)
    const unswapped = await json<S>(await api('PUT', `${base()}/${s.id}/rows/2/exercise`, me.token, { exercise_id: null }))
    expect(unswapped.snapshot.rows.find((r) => r.position === 2)!.exercise_id).toBe(rowId)

    // reset to the plan, then the record is frozen once completed
    expect((await json<S>(await api('PUT', `${base()}/${s.id}/order`, me.token, { order: null }))).row_order).toEqual([0, 1, 2])
    expect((await api('POST', `${base()}/${s.id}/complete`, me.token, {})).status).toBe(200)
    expect((await api('PUT', `${base()}/${s.id}/order`, me.token, { order: [2, 1, 0] })).status).toBe(409)
  })

  it('scenario 4: a circuit ended after round 3 of 5 — the whole block\'s open sets are skipped, rounds 1–3 kept; one exercise skipped in one round', async () => {
    const s = await start(circuitId)
    for (const n of [1, 2, 3]) {
      await api('PUT', `${base()}/${s.id}/rows/0/sets/${n}`, me.token, {})
      if (n !== 2) await api('PUT', `${base()}/${s.id}/rows/1/sets/${n}`, me.token, {})
    }
    await api('PUT', `${base()}/${s.id}/rows/1/sets/2`, me.token, { skipped: true }) // skipped in round 2
    const r = await json<S>(await api('POST', `${base()}/${s.id}/rows/0/skip-rest`, me.token, { block: true }))
    expect(logged(r, 0).map((l) => l.outcome)).toEqual(['done', 'done', 'done', 'skipped', 'skipped'])
    expect(logged(r, 1).map((l) => l.outcome)).toEqual(['done', 'skipped', 'done', 'skipped', 'skipped'])
    expect((await api('POST', `${base()}/${s.id}/rows/0/skip-rest`, me.token, { block: 'yes' })).status).toBe(400)
    expect((await discard(s.id)).status).toBe(200)
  })

  it('scenario 5: more sets than planned (an extra set carries what was done) and fewer (the rest skipped)', async () => {
    const s = await start()
    for (const n of [1, 2, 3]) await api('PUT', `${base()}/${s.id}/rows/1/sets/${n}`, me.token, {})
    const extra = await json<S>(await api('PUT', `${base()}/${s.id}/rows/1/sets/4`, me.token, { reps: 3, weight_kg: 60 }))
    expect(logged(extra, 1)).toHaveLength(4)
    await api('PUT', `${base()}/${s.id}/rows/2/sets/1`, me.token, {})
    const fewer = await json<S>(await api('POST', `${base()}/${s.id}/rows/2/skip-rest`, me.token))
    expect(logged(fewer, 2).map((l) => l.outcome)).toEqual(['done', 'skipped'])
    expect((await discard(s.id)).status).toBe(200)
  })

  it('scenario 6: a forgotten start or stop — the time of a logged set is corrected afterwards (logging it again replaces it)', async () => {
    const s = await start()
    await api('PUT', `${base()}/${s.id}/rows/0/sets/1`, me.token, { time_s: 180 }) // the clock ran on
    const fixed = await json<S>(await api('PUT', `${base()}/${s.id}/rows/0/sets/1`, me.token, { time_s: 60 }))
    expect(logged(fixed, 0)[0]).toMatchObject({ time_s: 60, outcome: 'done' })
    expect((await discard(s.id)).status).toBe(200)
  })

  it('scenario 9: an old session is still open when a new one starts — the answer names it; "Släng" throws it away (undoable), then the new one starts', async () => {
    const old = await start()
    const conflict = await api('POST', base(), me.token, { workout_id: workoutId })
    expect(conflict.status).toBe(409)
    expect(await json<{ error: string; session_id: string }>(conflict)).toMatchObject({ error: 'session_in_progress', session_id: old.id })
    const d = await discard(old.id)
    expect(d.status).toBe(200)
    expect(await json(d)).toEqual({ id: old.id, deleted: true })
    expect((await api('GET', `${base()}/${old.id}`, me.token)).status).toBe(404)
    expect((await discard(old.id)).status).toBe(404)
    const next = await start()
    expect((await discard(next.id)).status).toBe(200)
    // the thrown-away session can be brought back, and goes on where it was
    const restored = await api('POST', `${base()}/${old.id}/restore`, me.token)
    expect(restored.status).toBe(200)
    expect((await json<S>(restored)).status).toBe('in_progress')
    expect((await discard(old.id)).status).toBe(200)
  })

  it('a session thrown away or stopped by mistake is continued, saved and counted — unless another one is open', async () => {
    const thrown = await start()
    await api('PUT', `${base()}/${thrown.id}/rows/1/sets/1`, me.token, {})
    expect((await discard(thrown.id)).status).toBe(200)

    const open = await start()
    const busy = await api('POST', `${base()}/${thrown.id}/restore`, me.token)
    expect(busy.status).toBe(409)
    expect(await json(busy)).toMatchObject({ error: 'session_in_progress', session_id: open.id })
    // "Avbryt" leaves the session in the history: it can be continued from there too
    expect((await api('POST', `${base()}/${open.id}/abandon`, me.token)).status).toBe(200)
    const again = await api('POST', `${base()}/${open.id}/restore`, me.token)
    expect(again.status).toBe(200)
    expect((await json<S>(again)).status).toBe('in_progress')
    expect((await api('POST', `${base()}/${open.id}/restore`, me.token)).status).toBe(404) // nothing to restore
    expect((await discard(open.id)).status).toBe(200)

    const back = await json<S>(await api('POST', `${base()}/${thrown.id}/restore`, me.token))
    expect(logged(back, 1)).toHaveLength(1)
    expect((await api('PUT', `${base()}/${thrown.id}/rows/1/sets/2`, me.token, {})).status).toBe(200)
    const done = await json<S>(await api('POST', `${base()}/${thrown.id}/complete`, me.token, {}))
    expect(done.status).toBe('completed')
    expect(logged(done, 1)).toHaveLength(2)
  })

  it('after a swap the planned kilos are gone from what is left (nothing is asked about them), and a set done before it stays in its own exercise when it is corrected', async () => {
    type K = Omit<S, 'logs' | 'coach'> & { logs: Array<Log & { weight_kg: number | null }>; coach: { steps: Array<Step & { set: { load: { kind: string } } }> } }
    const s = await start()
    const set = async (n: number, body: unknown) => {
      const r = await api('PUT', `${base()}/${s.id}/rows/1/sets/${n}`, me.token, body)
      expect(r.status).toBe(200)
      return (await json<K>(r)).logs.filter((l) => l.position === 1).map((l) => [l.set_number, l.exercise_id, l.reps, l.weight_kg])
    }
    const swap = async (exercise_id: string | null) => json<K>(await api('PUT', `${base()}/${s.id}/rows/1/exercise`, me.token, { exercise_id }))
    await set(1, {})
    expect((await swap(swapId)).coach.steps.filter((st) => st.position === 1).map((st) => st.set.load.kind)).toEqual(['free', 'free', 'free'])
    // 60 kg was the plan of another exercise: neither stored nor compared with
    expect(await set(2, {})).toEqual([[1, benchId, 5, 60], [2, swapId, 5, null]])
    expect(await set(2, { weight_kg: 10 })).toEqual([[1, benchId, 5, 60], [2, swapId, 5, 10]])
    // correcting set 1 changes its reps, not its exercise; {} is that exercise's own plan
    expect(await set(1, { reps: 4, weight_kg: 60 })).toEqual([[1, benchId, 4, 60], [2, swapId, 5, 10]])
    expect(await set(1, {})).toEqual([[1, benchId, 5, 60], [2, swapId, 5, 10]])
    // the swap undone: the set done in between keeps its exercise too, without the planned kilos
    expect((await swap(null)).coach.steps.find((st) => st.position === 1)?.set.load.kind).toBe('kg')
    expect(await set(2, { reps: 6, weight_kg: 10 })).toEqual([[1, benchId, 5, 60], [2, swapId, 6, 10]])
    expect(await set(2, {})).toEqual([[1, benchId, 5, 60], [2, swapId, 5, null]])
    // a skipped set was never done in anything: logged over, it is the exercise in hand
    await api('PUT', `${base()}/${s.id}/rows/1/sets/3`, me.token, { skipped: true })
    await swap(swapId)
    expect((await set(3, {})).at(-1)).toEqual([3, swapId, 5, null])
    expect((await discard(s.id)).status).toBe(200)
  })

  it('a swapped-in exercise gets the person\'s own kilos when its max is saved, and {} logs them', async () => {
    for (const [ex, one_rm_kg] of [[benchId, 100], [swapId, 60]] as const) expect((await api('PUT', `/api/abilities/${space}/exercises/${ex}`, me.token, { one_rm_kg })).status).toBe(200)
    const pct = { reps: 5, load: { kind: 'percent_rm', value: 80 } }
    const w = await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, me.token, { name: 'Procent', rows: [{ exercise_id: benchId, prescription: { sets: [pct, pct, pct], rest_s: 60 } }] }))
    type G = Omit<S, 'coach'> & { coach: { steps: Array<Step & { guide: { kg: number } | null }> } }
    const kgs = (x: G) => x.coach.steps.map((st) => st.guide?.kg ?? null)
    const s = (await start(w.id)) as unknown as G
    expect(kgs(s)).toEqual([80, 80, 80])
    const swapped = await json<G>(await api('PUT', `${base()}/${s.id}/rows/0/exercise`, me.token, { exercise_id: swapId }))
    expect(kgs(swapped)).toEqual([47.5, 47.5, 47.5])
    expect(Object.keys(swapped.snapshot.rows[0].exercise).sort()).toEqual(['id', 'load_type', 'movement_pattern', 'name'])
    expect((await json<G>(await api('PUT', `${base()}/${s.id}/rows/0/sets/1`, me.token, {}))).logs[0]).toMatchObject({ exercise_id: swapId, weight_kg: 47.5 })
    // an exercise without a max has no kilos; back to the plan's own
    expect(kgs(await json<G>(await api('PUT', `${base()}/${s.id}/rows/0/exercise`, me.token, { exercise_id: rowId })))).toEqual([null, null, null])
    expect(kgs(await json<G>(await api('PUT', `${base()}/${s.id}/rows/0/exercise`, me.token, { exercise_id: null })))).toEqual([80, 80, 80])
    expect((await discard(s.id)).status).toBe(200)
  })

  it('scenario 10: a session open for days gets the day it was trained and a reasonable time', async () => {
    const s = await start()
    await api('PUT', `${base()}/${s.id}/rows/1/sets/1`, me.token, {})
    await api('PUT', `${base()}/${s.id}/rows/1/sets/2`, me.token, {})
    const threeDaysAgo = Date.now() - 3 * 86_400_000
    const startedAt = new Date(threeDaysAgo - 30 * 60_000).toISOString()
    await admin.from('workout_sessions').update({ started_at: startedAt }).eq('id', s.id)
    await admin.from('set_logs').update({ logged_at: new Date(threeDaysAgo - 10 * 60_000).toISOString() }).eq('session_id', s.id).eq('set_number', 1)
    await admin.from('set_logs').update({ logged_at: new Date(threeDaysAgo).toISOString() }).eq('session_id', s.id).eq('set_number', 2)
    const done = await json<S>(await api('POST', `${base()}/${s.id}/complete`, me.token, {}))
    expect(done.status).toBe('completed')
    expect(Date.parse(done.completed_at!)).toBe(threeDaysAgo)
    expect(Date.parse(done.started_at)).toBe(Date.parse(startedAt))
    const post = await api('GET', `/api/social/posts/${s.id}`, me.token)
    expect(post.status).toBe(200)
    expect((await json<{ stats: { duration_s: number } }>(post)).stats.duration_s).toBe(30 * 60)
  })

  it('/api/v1 and MCP do the same: skip-rest, order, swap, discard', async () => {
    const v1 = (method: 'POST' | 'PUT', path: string, body?: unknown) => api(method, `/api/v1${path}`, key, body)
    const s = await json<{ data: S }>(await v1('POST', '/sessions/start', { workout_id: workoutId }))
    const id = s.data.id
    const skip = await v1('POST', `/sessions/${id}/rows/0/skip-rest?view=compact`)
    expect(skip.status).toBe(200)
    expect((await json<{ data: { next: Step } }>(skip)).data.next).toMatchObject({ position: 1, set_number: 1 })
    expect((await json<{ data: S }>(await v1('PUT', `/sessions/${id}/order`, { order: [2, 1, 0] }))).data.row_order).toEqual([2, 1, 0])
    expect((await json<{ data: S }>(await v1('PUT', `/sessions/${id}/rows/1/exercise`, { exercise_id: swapId }))).data.snapshot.rows[1].exercise_id).toBe(swapId)

    const res = await SELF.fetch('http://app.local/api/v1/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'skip_rest_of_exercise', arguments: { session_id: id, position: 2 } } }),
    })
    expect(res.status).toBe(200)
    const out = (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } }
    expect(out.result.isError).toBe(false)
    expect((JSON.parse(out.result.content[0].text) as { data: { progress: Array<{ position: number; outcome: string }> } }).data.progress.find((p) => p.position === 2)?.outcome).toBe('skipped')

    expect((await v1('POST', `/sessions/${id}/discard`)).status).toBe(200)
  })

  it('the exercises of a workout can be replaced after it was trained and while it is being trained: what is logged stays, and the open session goes on', async () => {
    const sets = (n: number) => ({ sets: Array.from({ length: n }, () => ({ reps: 5, load: { kind: 'kg', value: 50 } })), rest_s: 60 })
    const w = await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, me.token, { name: 'Byts ut', rows: [{ exercise_id: benchId, prescription: sets(2) }, { exercise_id: rowId, prescription: sets(2) }] }))
    const v1 = (rows: unknown) => SELF.fetch(`https://app.test/api/v1/workouts/${w.id}/rows`, { method: 'PUT', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ rows }) })
    const done = await start(w.id)
    expect((await api('PUT', `${base()}/${done.id}/rows/0/sets/1`, me.token, {})).status).toBe(200)
    expect((await api('POST', `${base()}/${done.id}/complete`, me.token, {})).status).toBe(200)
    const before = await json<S>(await api('GET', `${base()}/${done.id}`, me.token))

    // an AI sends the whole list anew, without row ids
    const replaced = await v1([{ exercise_id: swapId, prescription: sets(3) }, { exercise_id: benchId, prescription: sets(2) }])
    expect(replaced.status, await replaced.clone().text()).toBe(200)
    const after = await json<S>(await api('GET', `${base()}/${done.id}`, me.token))
    const facts = (s: S) => s.logs.map((l) => [l.position, l.set_number, l.outcome, l.reps, l.exercise_id])
    expect(facts(after)).toEqual(facts(before))
    expect(after.snapshot).toEqual(before.snapshot)

    // … and once more in the middle of a session: ticking, skipping and finishing still work
    const open = await start(w.id)
    expect((await api('PUT', `${base()}/${open.id}/rows/0/sets/1`, me.token, {})).status).toBe(200)
    expect((await v1([{ exercise_id: rowId, prescription: sets(1) }])).status).toBe(200)
    expect((await api('PUT', `${base()}/${open.id}/rows/0/sets/2`, me.token, {})).status).toBe(200)
    expect((await api('POST', `${base()}/${open.id}/rows/0/skip-rest`, me.token)).status).toBe(200)
    const end = await json<S>(await api('POST', `${base()}/${open.id}/complete`, me.token, {}))
    expect(end.status).toBe('completed')
    expect(logged(end, 0).map((l) => [l.outcome, l.exercise_id])).toEqual([['done', swapId], ['done', swapId], ['skipped', swapId]])

    // the finished one can still be corrected
    const fix = await json<S>(await api('POST', `${base()}/${end.id}/correct`, me.token))
    expect((await api('PUT', `${base()}/${fix.id}/rows/1/sets/1`, me.token, { reps: 4 })).status).toBe(200)
    expect((await api('POST', `${base()}/${fix.id}/complete`, me.token, {})).status).toBe(200)
  })
})
