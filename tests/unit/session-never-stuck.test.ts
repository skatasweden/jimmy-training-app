import { describe, it, expect } from 'vitest'
import { buildCoachScript, rowsInOrder, type CoachRow } from '../../server/coach/script'
import { logForSet } from '../../server/session/derive'
import { applySwaps, readRowOrder, readSnapshot } from '../../server/session/snapshot'
import { finishTimes, STALE_S } from '../../server/session/times'

const row = (position: number, group: string | null = null, sets = 2): CoachRow => ({
  position, exercise_id: `ex${position}`, exercise: { name: `Ex ${position}`, load_type: 'weight' }, superset_group: group,
  prescription: { sets: Array.from({ length: sets }, () => ({ reps: 5, load: { kind: 'free' as const } })), rest_s: 60 },
})

/** The pure parts of "the player never stops you" (2026-12-17, the owner's list §10). */
describe('the person\'s order (scenario 3) — the coach script stays the one definition of order', () => {
  it('moves whole blocks: a superset stays together, the last step has no rest wherever it lands', () => {
    const rows = [row(0), row(1, 'a'), row(2, 'a'), row(3)]
    expect(rowsInOrder(rows)).toEqual([0, 1, 2, 3])
    expect(rowsInOrder(rows, [3, 0, 1, 2])).toEqual([3, 0, 1, 2])
    expect(rowsInOrder(rows, [2, 3, 0, 1])).toEqual([1, 2, 3, 0]) // the superset takes the place of its earliest row
    const script = buildCoachScript(rows, null, undefined, [3, 0, 1, 2])
    expect(script.steps.map((s) => `${s.position}:${s.set_number}`).slice(0, 3)).toEqual(['3:1', '3:2', '0:1'])
    expect(script.steps.at(-1)?.rest_after_s).toBeNull()
    expect(script.steps.find((s) => s.position === 3 && s.set_number === 2)?.rest_after_s).toBe(60)
  })
  it('a row the list does not name keeps its place after the named ones; garbage reads as the plan', () => {
    expect(rowsInOrder([row(0), row(1), row(2)], [2])).toEqual([2, 0, 1])
    expect(readRowOrder(null)).toBeNull()
    expect(readRowOrder('x')).toBeNull()
    expect(readRowOrder([2, 'a', 1])).toEqual([2, 1])
  })
  it('a swap shows the exercise done and keeps the planned one as swapped_from; the snapshot itself is untouched', () => {
    const snap = readSnapshot({ rows: [{ position: 0, workout_exercise_id: 'w', exercise_id: 'a', exercise: { id: 'a', name: 'A', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets: [] } }] })
    const out = applySwaps(snap, { 0: { id: 'b', name: 'B', load_type: 'weight', movement_pattern: 'push' } })
    expect(out.rows[0]).toMatchObject({ exercise_id: 'b', exercise: { name: 'B' }, swapped_from: { id: 'a' } })
    expect(snap.rows[0].exercise_id).toBe('a')
    expect(applySwaps(snap, 'junk')).toBe(snap)
  })
  it('the planned kilos stay with the planned exercise: a swapped row has none, "done as prescribed" stores none, and the stored snapshot keeps them', () => {
    const kg = (reps: number, value: number) => ({ reps, load: { kind: 'kg', value } })
    const sets = [{ ...kg(5, 100), women: { kg: 70 } }, { ...kg(5, 100), women: { kg: 70, reps: 4 } }, { reps: 5, load: { kind: 'percent_rm', value: 80 } }, { reps: 8, rpe: 8, load: { kind: 'bodyweight' } }]
    const planned = (position: number) => ({ position, workout_exercise_id: `w${position}`, exercise_id: 'a', exercise: { id: 'a', name: 'A', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets, rest_s: 60 } })
    const snap = readSnapshot({ rows: [planned(0), planned(1)] })
    const out = applySwaps(snap, { 0: { id: 'b', name: 'B', load_type: 'weight', movement_pattern: 'push' } })
    expect(out.rows[0].prescription).toEqual({ rest_s: 60, sets: [{ reps: 5, load: { kind: 'free' } }, { reps: 5, women: { reps: 4 }, load: { kind: 'free' } }, sets[2], sets[3]] })
    expect(logForSet(out.rows[0], 1, { skipped: false, patch: {} })).toMatchObject({ exercise_id: 'b', outcome: 'done', reps: 5, weight_kg: null })
    expect(out.rows[1].prescription.sets).toEqual(sets)
    expect(snap.rows[0].prescription.sets).toEqual(sets)
  })
})

describe('a session open for days (scenario 10): the right date and a reasonable time', () => {
  const now = new Date('2026-12-17T12:00:00Z')
  const at = (iso: string, time_s: number | null = null) => ({ logged_at: iso, time_s })

  it('a fresh session is left alone', () => {
    expect(finishTimes('2026-12-17T11:00:00Z', [at('2026-12-17T11:50:00Z')], now)).toEqual({ started_at: null, completed_at: null })
  })
  it('finished days later: it ends at its last logged set', () => {
    expect(finishTimes('2026-12-14T18:00:00Z', [at('2026-12-14T18:10:00Z'), at('2026-12-14T18:40:00Z')], now)).toEqual({ started_at: null, completed_at: '2026-12-14T18:40:00.000Z' })
  })
  it('started in the evening, trained the next morning: it starts when the first set began', () => {
    const r = finishTimes('2026-12-16T20:00:00Z', [at('2026-12-17T07:04:00Z', 240), at('2026-12-17T07:30:00Z')], new Date('2026-12-17T07:40:00Z'))
    expect(r).toEqual({ started_at: '2026-12-17T07:00:00.000Z', completed_at: null })
  })
  it('open for days with nothing logged: it ends where it started', () => {
    expect(finishTimes('2026-12-10T08:00:00Z', [], now)).toEqual({ started_at: null, completed_at: '2026-12-10T08:00:00.000Z' })
    expect(STALE_S).toBe(4 * 3600)
  })
  it('the rest skipped at the finish ("Till avslutet") is not training: it does not date the session to now', () => {
    const skippedNow = { logged_at: '2026-12-17T11:59:00Z', time_s: null, outcome: 'skipped' }
    expect(finishTimes('2026-12-14T18:00:00Z', [at('2026-12-14T18:40:00Z'), skippedNow], now)).toEqual({ started_at: null, completed_at: '2026-12-14T18:40:00.000Z' })
  })
})
