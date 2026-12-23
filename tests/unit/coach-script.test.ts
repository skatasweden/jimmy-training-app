import { describe, it, expect } from 'vitest'
import { buildCoachScript, ESTIMATE, type CoachRow } from '../../server/coach/script'
import { isEmptyExtraSet, logForSet } from '../../server/session/derive'
import { progressOf, rowOutcome, summarize } from '../../server/session/shared'
import { normalizeSetInput, parseSetNumber } from '../../server/session/validate'
import { readSnapshot } from '../../server/session/snapshot'

const row = (position: number, name: string, prescription: unknown, extra: Partial<CoachRow> = {}): CoachRow => ({
  position, exercise_id: `ex-${position}`, exercise: { name, load_type: 'weight' }, superset_group: null, prescription: prescription as never, ...extra,
})
const kg = (reps: number, value: number) => ({ reps, load: { kind: 'kg', value } })
const timed = (time_s: number, rest_s?: number) => ({ time_s, load: { kind: 'free' }, ...(rest_s === undefined ? {} : { rest_s }) })

/** server/coach/script.ts — the ONE definition of how a workout is played. */
describe('coach script', () => {
  it('a straight row: one step per set in order, the row rest after each, no rest after the last step of the workout', () => {
    const s = buildCoachScript([row(0, 'Knäböj', { sets: [kg(5, 80), kg(5, 85), kg(5, 90)], rest_s: 120 })])
    expect(s.steps.map((x) => [x.index, x.position, x.set_number, x.set_count, x.work_s, x.rest_after_s])).toEqual([
      [0, 0, 1, 3, null, 120], [1, 0, 2, 3, null, 120], [2, 0, 3, 3, null, null],
    ])
    expect(s.steps[1].set).toEqual(kg(5, 85))
    expect(s.steps[0].group).toBeNull()
    expect(s.totals).toEqual({ steps: 3, timed_steps: 0, work_s: 0, rest_s: 240, estimated_s: 3 * ESTIMATE.untimedSetS + 240 })
    expect(s.warnings).toEqual([])
  })

  it('intervals: time_s is timed work, a set rest overrides the row rest, the rest between two rows is the first row\'s', () => {
    const s = buildCoachScript([
      row(0, 'Löpning', { sets: [timed(600)], rest_s: 60 }),
      row(1, 'Löpning', { sets: [timed(240), timed(240, 90), timed(240)], rest_s: 180 }),
    ])
    expect(s.steps.map((x) => [x.position, x.set_number, x.work_s, x.rest_after_s])).toEqual([
      [0, 1, 600, 60], [1, 1, 240, 180], [1, 2, 240, 90], [1, 3, 240, null],
    ])
    expect(s.totals).toMatchObject({ steps: 4, timed_steps: 4, work_s: 1320, rest_s: 330, estimated_s: 1650 })
    expect(s.warnings).toEqual([])
  })

  it('a superset runs in rounds; inside a round a missing rest means go straight on, the round rest is the last row\'s; uneven set counts drop out', () => {
    const s = buildCoachScript([
      row(0, 'Bänkpress', { sets: [kg(8, 60), kg(8, 60), kg(8, 60)] }, { superset_group: 'a' }),
      row(1, 'Rodd', { sets: [kg(10, 40), kg(10, 40)], rest_s: 90 }, { superset_group: 'A' }),
      row(2, 'Planka', { sets: [timed(45)], rest_s: 30 }),
    ])
    expect(s.steps.map((x) => [x.exercise.name, x.set_number, x.group, x.round, x.rest_after_s])).toEqual([
      ['Bänkpress', 1, 'A', 1, 0], ['Rodd', 1, 'A', 1, 90],
      ['Bänkpress', 2, 'A', 2, 0], ['Rodd', 2, 'A', 2, 90],
      ['Bänkpress', 3, 'A', 3, null], // alone in round 3 → its own (missing) rest
      ['Planka', 1, null, null, null],
    ])
    expect(s.warnings.map((w) => [w.code, w.position])).toEqual([['rest_missing', 0]])
  })

  it('warnings: missing rest, a duration written in notes, a timed exercise prescribed in reps — and none when the fields are used', () => {
    const bad = buildCoachScript([
      row(0, 'Planka', { sets: [{ reps: 1, load: { kind: 'bodyweight' } }, { reps: 1, load: { kind: 'bodyweight' } }], notes: 'Håll 45 sek, vila 30 sek' }, { exercise: { name: 'Planka', load_type: 'time' } }),
      row(1, 'Knäböj', { sets: [kg(5, 80)], notes: 'Knäna ut' }),
    ])
    expect(bad.warnings.map((w) => w.code)).toEqual(['rest_missing', 'timed_exercise_without_time', 'timing_in_notes'])
    expect(bad.warnings.every((w) => w.position === 0 && w.exercise === 'Planka' && w.message.length > 20)).toBe(true)
    // 400 m on an exercise measured in time is a complete ask
    const metres = buildCoachScript([
      row(0, 'Löpning', { sets: [{ distance_m: 400, load: { kind: 'free' } }, { distance_m: 400, load: { kind: 'free' } }], rest_s: 90 }, { exercise: { name: 'Löpning', load_type: 'time' } }),
    ])
    expect(metres.warnings).toEqual([])
    const good = buildCoachScript([
      row(0, 'Planka', { sets: [timed(45), timed(45)], rest_s: 30, notes: 'Spänn magen' }, { exercise: { name: 'Planka', load_type: 'time' } }),
      row(1, 'Knäböj', { sets: [kg(5, 80)], notes: 'Knäna ut' }),
    ])
    expect(good.warnings).toEqual([])
  })

  it('an empty or malformed workout gives an empty script', () => {
    expect(buildCoachScript([])).toEqual({ blocks: [], steps: [], totals: { steps: 0, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 0 }, warnings: [] })
    expect(buildCoachScript([row(0, 'X', {})]).steps).toEqual([])
  })
})

/** server/session — logging ONE set (derive.ts logForSet / isEmptyExtraSet, validate.ts, shared.ts rowOutcome). */
describe('one set at a time', () => {
  const snapRow = { position: 0, workout_exercise_id: 'we', exercise_id: 'ex', exercise: { id: 'ex', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets: [kg(5, 80), kg(5, 85)] } as never }

  it('{} is done as prescribed; a changed value is adjusted on top of the plan; skipped has no actuals; a set beyond the plan is an extra set', () => {
    expect(logForSet(snapRow, 1, { skipped: false, patch: {} })).toMatchObject({ set_number: 1, outcome: 'done', reps: 5, weight_kg: 80, prescribed: kg(5, 80) })
    expect(logForSet(snapRow, 2, { skipped: false, patch: { weight_kg: 82.5 } })).toMatchObject({ set_number: 2, outcome: 'adjusted', reps: 5, weight_kg: 82.5, prescribed: kg(5, 85) })
    expect(logForSet(snapRow, 2, { skipped: false, patch: { weight_kg: 85, reps: 5 } }).outcome).toBe('done')
    expect(logForSet(snapRow, 1, { skipped: true, patch: { reps: 3 } })).toMatchObject({ outcome: 'skipped', reps: null, weight_kg: null })
    expect(logForSet(snapRow, 3, { skipped: false, patch: { reps: 4, weight_kg: 70 } })).toMatchObject({ set_number: 3, outcome: 'adjusted', reps: 4, weight_kg: 70, prescribed: null })
  })

  it('only what the plan states can be deviated from: reps inside a range, kilos against a % load and an unprescribed RPE are done, not adjusted', () => {
    const range = { ...snapRow, prescription: { sets: [{ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 75 } }] } as never }
    expect(logForSet(range, 1, { skipped: false, patch: { reps: 8, weight_kg: 100, rpe: 8 } })).toMatchObject({ outcome: 'done', reps: 8, weight_kg: 100, rpe: 8 })
    expect(logForSet(range, 1, { skipped: false, patch: { reps: 5 } }).outcome).toBe('adjusted')
    expect(logForSet(range, 1, { skipped: false, patch: { reps: null } }).outcome).toBe('adjusted')
    const hold = { ...snapRow, prescription: { sets: [{ time_s: 60, load: { kind: 'bodyweight' }, rpe: 7 }] } as never }
    expect(logForSet(hold, 1, { skipped: false, patch: {} })).toMatchObject({ outcome: 'done', time_s: 60, rpe: 7 })
    expect(logForSet(hold, 1, { skipped: false, patch: { time_s: 45 } }).outcome).toBe('adjusted')
    expect(logForSet(hold, 1, { skipped: false, patch: { rpe: 9 } }).outcome).toBe('adjusted')
  })

  it('an extra set must say what was done: nothing to copy and no value (or "skipped") is empty; a planned set never is', () => {
    expect(isEmptyExtraSet(logForSet(snapRow, 3, { skipped: false, patch: {} }))).toBe(true)
    expect(isEmptyExtraSet(logForSet(snapRow, 3, { skipped: false, patch: { rpe: 8 } }))).toBe(true)
    expect(isEmptyExtraSet(logForSet(snapRow, 3, { skipped: true, patch: {} }))).toBe(true)
    expect(isEmptyExtraSet(logForSet(snapRow, 3, { skipped: false, patch: { reps: 4 } }))).toBe(false)
    expect(isEmptyExtraSet(logForSet(snapRow, 3, { skipped: false, patch: { time_s: 30 } }))).toBe(false)
    expect(isEmptyExtraSet(logForSet(snapRow, 1, { skipped: false, patch: {} }))).toBe(false)
    expect(isEmptyExtraSet(logForSet(snapRow, 1, { skipped: true, patch: {} }))).toBe(false)
  })

  it('normalizeSetInput keeps only the keys that were sent; bad values and bad set numbers are refused', () => {
    expect(normalizeSetInput({})).toEqual({ ok: true, value: { skipped: false, patch: {} } })
    expect(normalizeSetInput({ weight_kg: 62.5, rpe: null })).toEqual({ ok: true, value: { skipped: false, patch: { weight_kg: 62.5, rpe: null } } })
    expect(normalizeSetInput({ skipped: true })).toEqual({ ok: true, value: { skipped: true, patch: {} } })
    expect(normalizeSetInput({ reps: '5' }).ok).toBe(false)
    expect(normalizeSetInput({ skipped: 'yes' }).ok).toBe(false)
    expect([parseSetNumber('1'), parseSetNumber('50'), parseSetNumber('0'), parseSetNumber('51'), parseSetNumber('x'), parseSetNumber(undefined)]).toEqual([1, 50, null, null, null, null])
  })

  it('rowOutcome / progressOf / summarize: a row is done only when every planned set is done; partly logged or mixed rows are adjusted', () => {
    expect(rowOutcome(2, [])).toBeNull()
    expect(rowOutcome(2, ['done', 'done'])).toBe('done')
    expect(rowOutcome(2, ['done'])).toBe('adjusted')
    expect(rowOutcome(2, ['done', 'skipped'])).toBe('adjusted')
    expect(rowOutcome(2, ['skipped', 'skipped'])).toBe('skipped')
    expect(rowOutcome(2, ['done', 'done', 'adjusted'])).toBe('adjusted')
    expect(rowOutcome(0, ['done'])).toBe('done') // a set-less plan logs one row
    const snapshot = readSnapshot({ rows: [snapRow, { ...snapRow, position: 1 }, { ...snapRow, position: 2 }] })
    const logs = [{ position: 0, outcome: 'done' as const }, { position: 0, outcome: 'done' as const }, { position: 1, outcome: 'done' as const }]
    expect(progressOf(snapshot, logs)).toEqual([
      { position: 0, sets_planned: 2, sets_logged: 2, outcome: 'done' },
      { position: 1, sets_planned: 2, sets_logged: 1, outcome: 'adjusted' },
      { position: 2, sets_planned: 2, sets_logged: 0, outcome: null },
    ])
    expect(summarize(snapshot, logs)).toEqual({ rows_total: 3, rows_logged: 2, done: 1, adjusted: 1, skipped: 0 })
  })
})
