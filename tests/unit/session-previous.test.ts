import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { listSessions, readPrevious } from '../../server/session/read'

type Row = Record<string, unknown>

/**
 * A stand-in for PostgREST that, like the real one, never answers more than `maxRows` rows of a
 * read (supabase/config.toml max_rows = 1000) and honours `.order()` + `.range()`.
 */
function pagedSupabase(tables: Record<string, Row[]>, maxRows: number): { client: SupabaseClient; ranges: Array<[number, number]> } {
  const ranges: Array<[number, number]> = []
  function from(table: string) {
    const orders: string[] = []
    let window: [number, number] | null = null
    let limit: number | null = null
    const run = () => {
      let rows = [...(tables[table] ?? [])]
      rows.sort((a, b) => {
        for (const k of orders) {
          const d = k.startsWith('-') ? -1 : 1
          const key = k.replace(/^-/, '')
          if (a[key] !== b[key]) return (a[key] as number | string) < (b[key] as number | string) ? -d : d
        }
        return 0
      })
      if (window) rows = rows.slice(window[0], window[1] + 1)
      if (limit !== null) rows = rows.slice(0, limit)
      return { data: rows.slice(0, maxRows), error: null }
    }
    const builder: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'is', 'lt', 'neq', 'in']) builder[m] = () => builder
    builder.order = (k: string, o?: { ascending?: boolean }) => { orders.push(o?.ascending === false ? `-${k}` : k); return builder }
    builder.limit = (n: number) => { limit = n; return builder }
    builder.range = (a: number, b: number) => { window = [a, b]; ranges.push([a, b]); return builder }
    builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve)
    return builder
  }
  return { client: { from } as unknown as SupabaseClient, ranges }
}

/** server/session/read.ts readPrevious — "Förra gången" survives PostgREST's 1000-row cap. */
describe('previous sets', () => {
  // 30 completed sessions of the same 36-set workout: 3 exercises × 12 sets = 1080 logs, more than one answer holds
  const sessions = Array.from({ length: 30 }, (_, i) => ({ id: `s${String(i).padStart(2, '0')}`, completed_at: `2026-10-${String(i + 1).padStart(2, '0')}T10:00:00Z` }))
  const exercises = ['squat', 'bench', 'row']
  const logs = sessions.flatMap((s, si) => exercises.flatMap((exercise_id, position) =>
    Array.from({ length: 12 }, (_, n) => ({ session_id: s.id, exercise_id, position, set_number: n + 1, reps: 5, weight_kg: String(50 + si), time_s: null, distance_m: null }))))
  const current = {
    prescription_snapshot: { rows: exercises.map((exercise_id, position) => ({ position, exercise_id, prescription: { sets: [] } })) },
    athlete_user_id: 'u', started_at: '2026-11-23T10:00:00Z', corrects_session_id: null,
  }

  it('every exercise gets the whole of its latest session, also the ones late in the workout', async () => {
    const { client, ranges } = pagedSupabase({ workout_sessions: sessions, set_logs: logs }, 1000)
    const previous = await readPrevious(client, 'o', current)
    expect(Object.keys(previous).sort()).toEqual(['bench', 'row', 'squat'])
    for (const id of exercises) {
      expect(previous[id], id).toMatchObject({ session_id: 's29', date: '2026-10-30T10:00:00Z' })
      expect(previous[id]!.sets, id).toHaveLength(12)
      expect(previous[id]!.sets[0], id).toEqual({ reps: 5, weight_kg: 79, time_s: null, distance_m: null, calories: null })
    }
    expect(ranges).toEqual([[0, 999], [1000, 1999]]) // read in pages, stopped at the short one
  })

  it('an exercise that is in the workout twice: each row gets the sets of its own row last time', async () => {
    const set = (session_id: string, position: number, n: number, reps: number, kg: number) => ({ session_id, exercise_id: 'squat', position, set_number: n, reps, weight_kg: kg, time_s: null, distance_m: null, calories: null })
    const warm = [set('s0', 1, 1, 10, 40), set('s0', 1, 2, 10, 40)]
    const main = [set('s0', 4, 1, 5, 100), set('s0', 4, 2, 5, 100)]
    const today = (positions: number[]) => ({ ...current, prescription_snapshot: { rows: positions.map((position) => ({ position, exercise_id: 'squat', prescription: { sets: [] } })) } })
    const read = async (positions: number[], set_logs: Row[]) => (await readPrevious(pagedSupabase({ workout_sessions: [{ id: 's0', completed_at: '2026-10-01T10:00:00Z' }], set_logs }, 1000).client, 'o', today(positions))).squat
    const both = await read([0, 3], [...warm, ...main])
    expect(both.sets).toHaveLength(4)
    expect(Object.fromEntries(Object.entries(both.by_row!).map(([p, sets]) => [p, sets.map((s) => s.weight_kg)]))).toEqual({ 0: [40, 40], 3: [100, 100] })
    // once in the workout, or in another number of rows last time: all the sets, as before
    expect(await read([0], [...warm, ...main])).not.toHaveProperty('by_row')
    expect(await read([0, 3], main)).not.toHaveProperty('by_row')
  })

  it('a short history is one read; no exercises or no earlier session is no read of the logs at all', async () => {
    const few = pagedSupabase({ workout_sessions: sessions.slice(0, 2), set_logs: logs.filter((l) => l.session_id <= 's01') }, 1000)
    expect((await readPrevious(few.client, 'o', current)).row).toMatchObject({ session_id: 's01' })
    expect(few.ranges).toEqual([[0, 999]])
    const none = pagedSupabase({ workout_sessions: [], set_logs: logs }, 1000)
    expect(await readPrevious(none.client, 'o', current)).toEqual({})
    expect(none.ranges).toEqual([])
    expect(await readPrevious(none.client, 'o', { ...current, prescription_snapshot: { rows: [] } })).toEqual({})
  })
})

/** server/session/read.ts listSessions — the summary of a long list survives the same cap. */
describe('the history list', () => {
  it('60 sessions of 24 logged sets (1440 rows): every one reads as done', async () => {
    const rows = Array.from({ length: 6 }, (_, position) => ({ position, exercise_id: `e${position}`, exercise: { name: '' }, prescription: { sets: Array.from({ length: 4 }, () => ({ reps: 5 })) } }))
    const workout_sessions = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, athlete_user_id: 'u', status: 'completed', started_at: `2026-10-01T10:00:${String(i).padStart(2, '0')}Z`, prescription_snapshot: { rows } }))
    const set_logs = workout_sessions.flatMap((s) => rows.flatMap((r) => r.prescription.sets.map((_, n) => ({ id: `${s.id}-${r.position}-${n}`, session_id: s.id, position: r.position, outcome: 'done' }))))
    const list = await listSessions(pagedSupabase({ workout_sessions, set_logs, user_profiles: [] }, 1000).client, 'o', { limit: 100 }, 'u')
    expect(list).toHaveLength(60)
    expect(list!.every((s) => s.summary.done === 6 && s.summary.rows_logged === 6)).toBe(true)
  })
})
