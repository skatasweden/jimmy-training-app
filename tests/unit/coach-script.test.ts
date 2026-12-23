import { describe, it, expect } from 'vitest'
import { buildCoachScript, ESTIMATE, type CoachRow } from '../../server/coach/script'
import { isEmptyExtraSet, logForSet } from '../../server/session/derive'
import { progressOf, rowOutcome, summarize } from '../../server/session/shared'
import { normalizeSetInput, parseSetNumber } from '../../server/session/validate'
import { readSnapshot } from '../../server/session/snapshot'
import type { WorkoutBlocks } from '../../server/workout/blocks'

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
      ['Bänkpress', 3, 'A', 3, 90], // alone in round 3 → still the rest after a round: the last row's
      ['Planka', 1, null, null, null],
    ])
    expect(s.warnings).toEqual([])
  })

  it('uneven supersets: every round rests as the last row says; a rest written on the set itself wins, also 0', () => {
    const uneven = (front: unknown, back: unknown) => buildCoachScript([
      row(0, 'Front', front, { superset_group: 'A' }), row(1, 'Back', back, { superset_group: 'A' }), row(2, 'Bänk', { sets: [kg(5, 60)] }),
    ])
    const rests = (s: ReturnType<typeof buildCoachScript>) => s.steps.filter((x) => x.position === 0).map((x) => x.rest_after_s)
    const five = Array.from({ length: 5 }, () => kg(5, 80))
    const three = five.slice(0, 3)
    expect(rests(uneven({ sets: five, rest_s: 0 }, { sets: three, rest_s: 120 }))).toEqual([0, 0, 0, 120, 120])
    expect(rests(uneven({ sets: five }, { sets: three, rest_s: 120 }))).toEqual([0, 0, 0, 120, 120])
    // the last row says its rest per set only: the one of its last set goes on
    expect(rests(uneven({ sets: five, rest_s: 0 }, { sets: [60, 90, 300].map((rest_s) => ({ ...kg(5, 80), rest_s })) }))).toEqual([0, 0, 0, 300, 300])
    expect(rests(uneven({ sets: five.map((x, i) => (i === 3 ? { ...x, rest_s: 0 } : i === 4 ? { ...x, rest_s: 45 } : x)) }, { sets: three, rest_s: 120 }))).toEqual([0, 0, 0, 0, 45])
    // nobody says a rest after the round: only the last row is asked for it (on Front it would split the superset)
    expect(uneven({ sets: five }, { sets: three }).warnings.map((w) => [w.code, w.position])).toEqual([['rest_missing', 1]])
  })

  it('any rest anywhere: between the exercises of a round and different after each round — played as written, no warning', () => {
    const sets = (rests: number[]) => rests.map((rest_s) => ({ ...kg(3, 80), rest_s }))
    const s = buildCoachScript([
      row(0, 'Front', { sets: sets([0, 15, 0]) }, { superset_group: 'A' }), row(1, 'Back', { sets: sets([60, 300, 60]) }, { superset_group: 'A' }), row(2, 'Planka', { sets: [timed(45)] }),
    ])
    expect(s.steps.map((x) => x.rest_after_s)).toEqual([0, 60, 15, 300, 0, 60, null])
    expect(s.warnings).toEqual([])
  })

  it('warnings: a superset letter only one row has, and a letter whose rows do not stand together', () => {
    const three = { sets: [kg(3, 80), kg(3, 80)], rest_s: 60 }
    const codes = (s: ReturnType<typeof buildCoachScript>) => s.warnings.map((w) => [w.code, w.position])
    const alone = buildCoachScript([row(0, 'Front', three, { superset_group: 'A1' }), row(1, 'Back', three, { superset_group: 'A2' })])
    expect(codes(alone)).toEqual([['superset_alone', 0], ['superset_alone', 1]])
    expect(alone.warnings[0].message).toContain('letter A1')
    // the same odd letter on both is a superset like any other
    expect(codes(buildCoachScript([row(0, 'Front', three, { superset_group: 'A1' }), row(1, 'Back', three, { superset_group: 'a1' })]))).toEqual([])
    // one row alone is right in a block with a format
    expect(codes(buildCoachScript([row(0, 'Burpee', { sets: [kg(5, 0)] }, { superset_group: 'A' })], null, undefined, null, { A: { format: 'amrap', duration_s: 60 } }))).toEqual([])

    const twice = [
      row(0, 'Front', three, { superset_group: 'A' }), row(1, 'Back', three, { superset_group: 'A' }), row(2, 'Planka', three),
      row(3, 'Chins', three, { superset_group: 'A' }), row(4, 'Dips', three, { superset_group: 'A' }),
    ]
    const split = buildCoachScript(twice)
    expect(codes(split)).toEqual([['superset_split', 3]])
    expect(split.warnings[0].message).toContain('Rows 0, 1, 3 and 4 share the letter A')
    expect(codes(buildCoachScript(twice, null, undefined, null, { A: { format: 'amrap', duration_s: 60, rest_s: 5 } }))).toEqual([['superset_split', 3]])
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
    expect(buildCoachScript([])).toEqual({ blocks: [], steps: [], totals: { steps: 0, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 0 }, plays: [], warnings: [] })
    expect(buildCoachScript([row(0, 'X', {})]).steps).toEqual([])
  })
})

/** `plays` — in words, how each block will be played: what a writer reads back to see that it became right. */
describe('coach script: plays', () => {
  const say = (rows: CoachRow[], formats: WorkoutBlocks = {}) => buildCoachScript(rows, null, undefined, null, formats).plays
  const x = (n: number, reps: number, rests: Array<number | undefined> = []) => Array.from({ length: n }, (_, i) => ({ ...kg(reps, 80), ...(rests[i] === undefined ? {} : { rest_s: rests[i] }) }))
  const A = { superset_group: 'A' }
  const last = row(9, 'Planka', { sets: [timed(45)] })

  it('a superset: the rounds, straight on or a rest between the exercises, and a rest that differs from round to round', () => {
    expect(say([row(0, 'Front squat', { sets: x(3, 3), rest_s: 0 }, A), row(1, 'Back squat', { sets: x(3, 3, [undefined, 300]), rest_s: 60 }, A), last])).toEqual([
      { positions: [0, 1], text: '3 rounds: 3 reps Front squat → straight on → 3 reps Back squat → rest 60 s (round 2: 300 s)' },
      { positions: [9], text: '1 set: 45 s Planka' },
    ])
    // the last set of the workout has no rest after it, so nothing is said about it
    expect(say([row(0, 'Front squat', { sets: x(3, 3, [0, 15, 0]) }, A), row(1, 'Back squat', { sets: x(3, 3, [60, 300, 60]) }, A)])[0].text)
      .toBe('3 rounds: 3 reps Front squat → straight on (round 2: rest 15 s) → 3 reps Back squat → rest 60 s (round 2: 300 s)')
    expect(say([row(0, 'Front squat', { sets: x(1, 3) }, A), row(1, 'Back squat', { sets: x(1, 3), rest_s: 60 }, A)])[0].text).toBe('1 round: 3 reps Front squat → straight on → 3 reps Back squat')
  })
  it('uneven sets: the exercise says which rounds it is in', () => {
    expect(say([row(0, 'Front squat', { sets: x(5, 3), rest_s: 0 }, A), row(1, 'Back squat', { sets: x(3, 3), rest_s: 120 }, A), last])[0].text)
      .toBe('5 rounds: 3 reps Front squat → straight on → 3 reps Back squat (rounds 1–3) → rest 120 s')
  })
  it('a straight row: its sets, amounts that change, and a rest that is not written', () => {
    expect(say([row(0, 'Knäböj', { sets: [kg(5, 80), kg(3, 90), kg(1, 100)], rest_s: 120 }), last])[0]).toEqual({ positions: [0], text: '3 sets: 5/3/1 reps Knäböj → rest 120 s' })
    expect(say([row(0, 'Löpning', { sets: [timed(300, 0), timed(30, 0), { distance_m: 400, load: { kind: 'free' }, rest_s: 90 }] }), last])[0].text).toBe('3 sets: 300 s / 30 s / 400 m Löpning → straight on (set 3: rest 90 s)')
    expect(say([row(0, 'Chins', { sets: [{ reps_range: { min: 6, max: 8 }, load: { kind: 'free' } }, { max: 'reps', load: { kind: 'free' } }] }), last])[0].text).toBe('2 sets: 6–8/max reps Chins → no rest set')
  })
  it('blocks with a clock: the format, what is done once, and the rest of the block', () => {
    const m = (distance_m: number) => ({ sets: [{ distance_m, load: { kind: 'free' } }] })
    expect(say([row(0, 'Rodd', { ...m(1000), once: 'start' }, A), row(1, 'Thruster', { sets: [kg(21, 40), kg(15, 40), kg(9, 40)] }, A), row(2, 'Löpning', { ...m(400), once: 'end' }, A)], { A: { format: 'for_time', time_cap_s: 600, rest_s: 60 } }))
      .toEqual([{ positions: [0, 1, 2], text: 'For time, 3 rounds, cap 600 s, rest 60 s between rounds: 1000 m Rodd (once, first) → 21/15/9 reps Thruster → 400 m Löpning (once, last)' }])
    const pair = [row(0, 'Burpee', { sets: x(1, 5) }, A), row(1, 'Rodd', { sets: [{ calories: 12, load: { kind: 'free' } }] }, A)]
    expect(say(pair, { A: { format: 'amrap', duration_s: 720 } })[0].text).toBe('AMRAP 720 s: 5 reps Burpee → 12 cal Rodd')
    expect(say(pair, { A: { format: 'amrap', duration_s: 240, windows: 3, rest_s: 120 } })[0].text).toBe('AMRAP 3 × 240 s, rest 120 s between: 5 reps Burpee → 12 cal Rodd')
    expect(say(pair, { A: { format: 'emom', every_s: 60 } })[0].text).toBe('Every 60 s, 1 round: 5 reps Burpee → 12 cal Rodd')
    expect(say(pair, { A: { format: 'emom', every_s: 60, alternate: true, rest_s: 30 } })[0].text).toBe('Every 60 s one exercise, 1 round, rest 30 s between rounds: 5 reps Burpee → 12 cal Rodd')
  })
  it('a buy-in or finisher without a format is played as an ordinary row, and said as one', () => {
    const run = (extra: object = {}, group: object = A) => row(2, 'Löpning', { sets: [{ distance_m: 400, load: { kind: 'free' } }], rest_s: 0, ...extra }, group)
    const s = buildCoachScript([row(0, 'Thruster', { sets: x(3, 3), rest_s: 0 }, A), row(1, 'Chins', { sets: x(3, 3), rest_s: 60 }, A), run({ once: 'end' })])
    expect(s.steps.map((st) => `${st.position}:${st.round}`)).toEqual(['0:1', '1:1', '2:1', '0:2', '1:2', '0:3', '1:3'])
    expect(s.plays[0].text).toBe(buildCoachScript([row(0, 'Thruster', { sets: x(3, 3), rest_s: 0 }, A), row(1, 'Chins', { sets: x(3, 3), rest_s: 60 }, A), run()]).plays[0].text)
    expect(s.plays[0].text).toContain('400 m Löpning (round 1)')
    expect(say([run({ once: 'start' }, {})])[0].text).toBe('1 set: 400 m Löpning')
  })
  it('the person\'s own order moves the blocks', () => {
    const s = buildCoachScript([row(0, 'Knäböj', { sets: x(1, 5), rest_s: 60 }), row(1, 'Bänk', { sets: x(1, 5), rest_s: 90 })], null, undefined, [1, 0])
    expect(s.plays).toEqual([{ positions: [1], text: '1 set: 5 reps Bänk → rest 90 s' }, { positions: [0], text: '1 set: 5 reps Knäböj' }])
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
