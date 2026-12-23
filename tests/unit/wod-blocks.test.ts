import { describe, it, expect } from 'vitest'
import { buildCoachScript, ESTIMATE, type CoachRow } from '../../server/coach/script'
import { logsOfResult, normalizeBlockResult, unitsOf } from '../../server/session/block-result'
import type { BlockResult } from '../../server/session/block-result-shape'
import { actualsFromPrescribed, deviatesFromPlan, logForSet, targetOfVariant } from '../../server/session/derive'
import { applySwaps, buildSnapshot, readSnapshot, type SnapshotRow } from '../../server/session/snapshot'
import { keepLiveBlocks, normalizeBlocks, readBlocks, type WorkoutBlock } from '../../server/workout/blocks'
import { normalizePrescription, type Prescription, type SetTarget } from '../../server/workout/prescription'

/** Block formats (spec 2026-12-23): validation, what the clock plays, and which sets a score means. */
const free = { kind: 'free' as const }
const reps = (n: number, load: SetTarget['load'] = free): SetTarget => ({ reps: n, load })
const times = <T,>(n: number, v: T): T[] => Array.from({ length: n }, () => v)
const rx = (position: number, name: string, sets: SetTarget[], extra: Partial<Prescription> = {}): CoachRow & SnapshotRow => ({
  position, workout_exercise_id: `row-${position}`, exercise_id: `ex-${position}`, exercise: { id: `ex-${position}`, name, load_type: 'weight', movement_pattern: 'other' }, superset_group: 'A', prescription: { sets, ...extra },
})
const play = (rows: CoachRow[], block: WorkoutBlock) => buildCoachScript(rows, null, undefined, null, { A: block })

/** The logs of a result as [position, set number, outcome, reps|calories, kilos]. */
function score(rows: Array<CoachRow & SnapshotRow>, block: WorkoutBlock, body: Record<string, unknown>) {
  const script = play(rows, block)
  const b = script.blocks[0]
  const v = normalizeBlockResult(body, b, script.steps)
  if (!v.ok) return v.message
  const r = logsOfResult(b, script, rows, v.value)
  return r.ok ? r.logs.map((l) => [l.position, l.set_number, l.outcome, l.calories ?? l.reps, l.weight_kg]) : r.message
}

describe('prescription: the CrossFit additions', () => {
  const one = (set: unknown, extra: object = {}) => normalizePrescription({ sets: [set], ...extra })
  it('calories, max and pairs are targets of their own', () => {
    expect(one({ calories: 20, women: { calories: 15 } })).toEqual({ ok: true, value: { sets: [{ calories: 20, women: { calories: 15 }, load: free }] } })
    expect(one({ max: 'reps' })).toEqual({ ok: true, value: { sets: [{ max: 'reps', load: free }] } })
    expect(one({ time_s: 120, max: 'calories' })).toMatchObject({ ok: true })
    expect(one({ reps: 5, max: 'reps' })).toMatchObject({ ok: true })
    expect(one({ reps: 10, load: { kind: 'kg', value: 60 }, women: { kg: 42.5 } })).toEqual({ ok: true, value: { sets: [{ reps: 10, women: { kg: 42.5 }, load: { kind: 'kg', value: 60 } }] } })
  })
  it('refuses what says two things or nothing', () => {
    for (const bad of [{}, { max: 'watts' }, { reps: 5, calories: 5 }, { calories: 0 }, { distance_m: 200, max: 'calories' }, { reps: 5, max: 'calories' }]) expect(one(bad)).toMatchObject({ ok: false, error: 'invalid_set_target' })
    // the second number needs a first one
    for (const women of [{ kg: 40 }, { calories: 15 }, 'x', { reps: 0 }]) expect(one({ reps: 10, women })).toMatchObject({ ok: false, error: 'invalid_women' })
    // the same number twice is no pair
    expect(one({ reps: 10, women: { reps: 10 } })).toEqual({ ok: true, value: { sets: [reps(10)] } })
  })
  it('once is start or end', () => {
    expect(one({ reps: 5 }, { once: 'start' })).toEqual({ ok: true, value: { sets: [reps(5)], once: 'start' } })
    expect(one({ reps: 5 }, { once: 'middle' })).toMatchObject({ ok: false, error: 'invalid_once' })
  })
})

describe('texts in every language (1.16.0)', () => {
  const rows = [rx(0, 'Thruster', [reps(10)])]
  const goal = { format: 'for_time', goal: 'under 10 min' }
  it('a goal, a version, a note and a load in words carry their translations, trimmed; an empty one is left out', () => {
    const block = { ...goal, goal_translations: { en: ' under 10 min ', fi: 'alle 10 min', de: ' ' }, versions: [{ level: 'scaled', text: 'Ringrodd', text_translations: { fi: 'Rengassoutu' } }] }
    expect(normalizeBlocks({ A: block }, rows)).toEqual({ ok: true, value: { A: { ...goal, goal_translations: { en: 'under 10 min', fi: 'alle 10 min' }, versions: [{ level: 'scaled', text: 'Ringrodd', text_translations: { fi: 'Rengassoutu' } }] } } })
    const p = { sets: [{ reps: 5, load: { kind: 'free', text: 'tungt', text_translations: { en: 'heavy' } } }], notes: 'Varannan arm.', notes_translations: { en: 'Alternate arms.' } }
    expect(normalizePrescription(p)).toEqual({ ok: true, value: p })
    expect(normalizePrescription({ ...p, notes_translations: {} })).toMatchObject({ ok: true, value: { notes: 'Varannan arm.' } })
  })
  it('refuses Swedish (it is the original), a text of the wrong kind or length, and a translation of nothing', () => {
    for (const tr of [{ sv: 'x' }, { english: 'x' }, { en: 5 }, { en: 'x'.repeat(200) }, 'x']) expect(normalizeBlocks({ A: { ...goal, goal_translations: tr } }, rows).ok).toBe(false)
    expect(normalizeBlocks({ A: { format: 'for_time', goal_translations: { en: 'x' } } }, rows).ok).toBe(false)
    expect(normalizePrescription({ sets: [reps(5)], notes_translations: { en: 'x' } })).toMatchObject({ ok: false, error: 'invalid_text_translations' })
    expect(normalizePrescription({ sets: [{ reps: 5, load: { kind: 'free', text_translations: { en: 'x' } } }] })).toMatchObject({ ok: false, error: 'invalid_text_translations' })
  })
})

describe('normalizeBlocks', () => {
  const rows = [rx(0, 'Thruster', [reps(10)]), rx(1, 'Pull-up', [reps(10)])]
  const ok = (block: unknown) => normalizeBlocks({ A: block }, rows)
  it('keeps the settings of the format and drops the defaults', () => {
    expect(normalizeBlocks({ a: { format: 'amrap', duration_s: 720, windows: 1, rest_s: 0, goal: ' 8+ varv ', effort_percent: 85 } }, rows)).toEqual({ ok: true, value: { A: { format: 'amrap', duration_s: 720, goal: '8+ varv', effort_percent: 85 } } })
    expect(ok({ format: 'for_time' })).toEqual({ ok: true, value: { A: { format: 'for_time' } } })
    expect(ok({ format: 'emom', every_s: 60, alternate: true, rest_s: 60 })).toEqual({ ok: true, value: { A: { format: 'emom', every_s: 60, alternate: true, rest_s: 60 } } })
    expect(ok({ format: 'for_time', versions: [{ level: 'scaled', text: 'b' }, { level: 'rx', text: 'a' }] })).toMatchObject({ value: { A: { versions: [{ level: 'rx', text: 'a' }, { level: 'scaled', text: 'b' }] } } })
    expect(normalizeBlocks(undefined, rows)).toEqual({ ok: true, value: {} })
    expect(ok(null)).toEqual({ ok: true, value: {} })
  })
  it('says what is wrong instead of dropping it', () => {
    const wrong: Array<[unknown, string]> = [
      [{ format: 'tabata' }, 'format is one of'], [{ format: 'amrap' }, 'duration_s is required'], [{ format: 'emom' }, 'every_s is required'],
      [{ format: 'for_time', duration_s: 60 }, 'does not belong to for_time'], [{ format: 'amrap', duration_s: 12.5 }, 'whole seconds'],
      [{ format: 'amrap', duration_s: 60, windows: 40 }, 'windows is 1'], [{ format: 'for_time', goal: 'x'.repeat(200) }, 'goal'],
      [{ format: 'for_time', versions: [{ level: 'pro', text: 'x' }] }, 'versions'],
    ]
    for (const [block, message] of wrong) {
      const r = ok(block)
      expect(r.ok ? '' : r.message).toContain(message)
    }
    const other = normalizeBlocks({ B: { format: 'for_time' } }, rows)
    expect(other.ok ? '' : other.message).toContain('no row has superset_group "B"')
    const buyIn = [rx(0, 'Rodd', [reps(1)], { once: 'start' }), rx(1, 'Burpee', [reps(5)])]
    expect(normalizeBlocks({ A: { format: 'emom', every_s: 60 } }, buyIn).ok).toBe(false)
    expect(normalizeBlocks({ A: { format: 'for_time' } }, buyIn).ok).toBe(true)
    expect(normalizeBlocks({ A: { format: 'for_time' } }, [buyIn[0]]).ok).toBe(false)
  })
  it('stored blocks are read defensively, and die with their letter', () => {
    expect(readBlocks({ A: { format: 'amrap', duration_s: 60 }, B: { format: 'amrap' }, C: 'x', D: { format: 'for_time' } })).toEqual({ A: { format: 'amrap', duration_s: 60 }, D: { format: 'for_time' } })
    expect(readBlocks(null)).toEqual({})
    expect(keepLiveBlocks({ A: { format: 'for_time' }, B: { format: 'for_time' } }, rows)).toEqual({ A: { format: 'for_time' } })
  })
})

describe('coach script: a block with a format', () => {
  it('for time, 21-15-9: one open phase per round, no rest by itself, no warnings', () => {
    const s = play([rx(0, 'Thruster', [21, 15, 9].map((n) => reps(n))), rx(1, 'Pull-up', [21, 15, 9].map((n) => reps(n)))], { format: 'for_time', time_cap_s: 600 })
    expect(s.steps.map((x) => [x.exercise.name, x.set_number, x.round, x.rest_after_s])).toEqual([
      ['Thruster', 1, 1, 0], ['Pull-up', 1, 1, 0], ['Thruster', 2, 2, 0], ['Pull-up', 2, 2, 0], ['Thruster', 3, 3, 0], ['Pull-up', 3, 3, null],
    ])
    expect(s.blocks).toHaveLength(1)
    expect(s.blocks[0]).toMatchObject({ index: 0, group: 'A', positions: [0, 1], steps: [0, 1, 2, 3, 4, 5], rounds: 3, clock_s: 600 })
    expect(s.blocks[0].phases).toEqual([
      { kind: 'work', seconds: null, round: 1, steps: [0, 1] }, { kind: 'work', seconds: null, round: 2, steps: [2, 3] }, { kind: 'work', seconds: null, round: 3, steps: [4, 5] },
    ])
    expect(s.warnings).toEqual([])
    expect(s.totals).toMatchObject({ steps: 6, rest_s: 0, estimated_s: Math.min(600, 6 * ESTIMATE.untimedSetS) })
  })
  it('for time with a buy-in, rest between rounds and a finisher', () => {
    const s = play([rx(0, 'Rodd', [{ distance_m: 1000, load: free }], { once: 'start' }), rx(1, 'Burpee', times(2, reps(10))), rx(2, 'Löpning', [{ distance_m: 400, load: free }], { once: 'end' })], { format: 'for_time', rest_s: 60 })
    expect(s.steps.map((x) => x.exercise.name)).toEqual(['Rodd', 'Burpee', 'Burpee', 'Löpning'])
    expect(s.blocks[0].phases).toEqual([
      { kind: 'work', seconds: null, round: 1, steps: [0, 1] }, { kind: 'rest', seconds: 60, round: 2, steps: [] }, { kind: 'work', seconds: null, round: 2, steps: [2, 3] },
    ])
    expect(s.blocks[0].clock_s).toBeNull()
  })
  it('amrap: one counted window with the round in it; windows repeat it', () => {
    const rows = [rx(0, 'Burpee', [reps(5)]), rx(1, 'Kettlebellsving', [reps(10)])]
    const one = play(rows, { format: 'amrap', duration_s: 720 })
    expect(one.blocks[0]).toMatchObject({ rounds: null, clock_s: 720, phases: [{ kind: 'work', seconds: 720, round: 1, steps: [0, 1] }] })
    expect(one.totals).toMatchObject({ work_s: 720, estimated_s: 720 })
    const three = play(rows, { format: 'amrap', duration_s: 240, windows: 3, rest_s: 120 })
    expect(three.blocks[0].phases.map((p) => [p.kind, p.seconds, p.round])).toEqual([['work', 240, 1], ['rest', 120, 2], ['work', 240, 2], ['rest', 120, 3], ['work', 240, 3]])
    expect(three.totals).toMatchObject({ work_s: 720, rest_s: 240, estimated_s: 960 })
  })
  it('emom: every row each interval, or one row per interval', () => {
    const rows = [rx(0, 'Clean', times(3, reps(3))), rx(1, 'Burpee', times(3, reps(5)))]
    expect(play(rows, { format: 'emom', every_s: 90 }).blocks[0]).toMatchObject({ rounds: 3, clock_s: 270, phases: [{ steps: [0, 1], seconds: 90 }, { steps: [2, 3] }, { steps: [4, 5] }] })
    const alt = play(rows, { format: 'emom', every_s: 60, alternate: true, rest_s: 60 }).blocks[0]
    expect(alt.phases.map((p) => [p.kind, p.steps, p.round])).toEqual([['work', [0], 1], ['work', [1], 1], ['rest', [], 2], ['work', [2], 2], ['work', [3], 2], ['rest', [], 3], ['work', [4], 3], ['work', [5], 3]])
    expect(alt.clock_s).toBe(8 * 60)
  })
  it('ordinary rows around it play as before, every row in exactly one block; the last set before the block keeps its rest', () => {
    const squat = { ...rx(0, 'Knäböj', times(2, reps(5)), { rest_s: 120 }), superset_group: null }
    const s = buildCoachScript([squat, rx(1, 'Burpee', [reps(5)])], null, undefined, null, { A: { format: 'amrap', duration_s: 300 } })
    expect(s.blocks.map((b) => [b.group, b.format?.format ?? null, b.positions, b.steps])).toEqual([[null, null, [0], [0, 1]], ['A', 'amrap', [1], [2]]])
    expect(s.steps.map((x) => x.rest_after_s)).toEqual([120, 120, null])
    expect(s.totals).toMatchObject({ rest_s: 240, estimated_s: 2 * ESTIMATE.untimedSetS + 240 + 300 })
  })
})

describe('coach script: rest written on the rows of a block with a clock', () => {
  const rows = (last: Partial<Prescription>, sets = times(3, reps(5))) => [rx(0, 'Front squat', times(3, reps(5))), rx(1, 'Back squat', sets, last)]
  const codes = (s: ReturnType<typeof play>) => s.warnings.map((w) => [w.code, w.position])
  it('is not played, and says so once', () => {
    const s = play(rows({ rest_s: 60 }), { format: 'for_time' })
    expect(s.steps.map((x) => x.rest_after_s)).toEqual([0, 0, 0, 0, 0, null])
    expect(codes(s)).toEqual([['rest_ignored', 1]])
    expect(s.warnings[0].message).toContain('for_time')
    expect(codes(play(rows({}, times(3, { ...reps(5), rest_s: 90 })), { format: 'amrap', duration_s: 720 }))).toEqual([['rest_ignored', 1]])
  })
  it('whichever row it is on: once per block, on the first row that has one', () => {
    const run = rx(2, 'Löpning', [{ distance_m: 400, load: free }], { once: 'end', rest_s: 0 })
    expect(codes(play([...rows({ rest_s: 60 }), run], { format: 'for_time' }))).toEqual([['rest_ignored', 1]])
    const buyIn = [rx(0, 'Rodd', [{ distance_m: 1000, load: free }], { once: 'start', rest_s: 120 }), rx(1, 'Burpee', times(2, reps(10)))]
    expect(codes(play(buyIn, { format: 'for_time' }))).toEqual([['rest_ignored', 0]])
    const both = [rx(0, 'Front squat', times(3, { ...reps(5), rest_s: 30 })), rx(1, 'Back squat', times(3, reps(5)), { rest_s: 60 })]
    for (const block of [{ format: 'amrap', duration_s: 720 }, { format: 'emom', every_s: 60 }] as WorkoutBlock[]) expect(codes(play(both, block))).toEqual([['rest_ignored', 0]])
    expect(codes(play(both, { format: 'for_time', rest_s: 60 }))).toEqual([])
  })
  it('no warning when the block has its own rest, or the rows say 0 or nothing', () => {
    expect(play(rows({ rest_s: 60 }), { format: 'for_time', rest_s: 60 }).warnings).toEqual([])
    expect(play(rows({ rest_s: 0 }), { format: 'for_time' }).warnings).toEqual([])
    expect(play(rows({}), { format: 'for_time' }).warnings).toEqual([])
  })
})

describe('the sets a score means', () => {
  const fran = [rx(0, 'Thruster', [21, 15, 9].map((n) => ({ ...reps(n, { kind: 'kg', value: 42.5 }), women: { kg: 30 } }))), rx(1, 'Pull-up', [21, 15, 9].map((n) => reps(n, { kind: 'bodyweight' })))]
  const cindy = [rx(0, 'Pull-up', [reps(5)]), rx(1, 'Armhävning', [reps(10)]), rx(2, 'Knäböj', [reps(15)])]

  it('for time finished: everything as prescribed, in the numbers that were used', () => {
    expect(score(fran, { format: 'for_time' }, { time_s: 245, variant: 'women' })).toEqual([
      [0, 1, 'done', 21, 30], [0, 2, 'done', 15, 30], [0, 3, 'done', 9, 30], [1, 1, 'done', 21, null], [1, 2, 'done', 15, null], [1, 3, 'done', 9, null],
    ])
    // nobody said which number: the kilos stay empty, and it is still done
    expect((score(fran, { format: 'for_time' }, { time_s: 245 }) as unknown[][]).slice(0, 1)).toEqual([[0, 1, 'done', 21, null]])
    expect((score(fran, { format: 'for_time' }, { time_s: 245, variant: 'men', weights: { 0: 35 } }) as unknown[][])[0]).toEqual([0, 1, 'adjusted', 21, 35])
    expect(score(fran, { format: 'for_time' }, {})).toContain('time_s')
  })
  it('for time, capped: the full rounds, the reps into the next in order, the rest skipped', () => {
    expect(score(fran, { format: 'for_time', time_cap_s: 300 }, { capped: true, rounds: 1, reps: 18, variant: 'men' })).toEqual([
      [0, 1, 'done', 21, 42.5], [0, 2, 'done', 15, 42.5], [0, 3, 'skipped', null, null], [1, 1, 'done', 21, null], [1, 2, 'adjusted', 3, null], [1, 3, 'skipped', null, null],
    ])
    expect(score(fran, { format: 'for_time', time_cap_s: 300 }, { capped: true, rounds: 2, reps: 18 })).toEqual(expect.any(Array))
    expect(score(fran, { format: 'for_time', time_cap_s: 300 }, { capped: true, rounds: 2, reps: 19 })).toContain('more than what was left')
    const script = play(fran, { format: 'for_time', time_cap_s: 300 })
    expect(normalizeBlockResult({ capped: true, rounds: 1 }, script.blocks[0], script.steps)).toEqual({ ok: true, value: { capped: true, rounds: 1, time_s: 300 } })
  })
  it('an exercise swapped in a block with a clock: the planned kilos are not stored on the new one, typed ones are', () => {
    const swap = { 0: { id: 'wallball', name: 'Wall ball', load_type: 'weight', movement_pattern: 'squat' } }
    const rows = applySwaps(readSnapshot({ rows: [rx(0, 'Thruster', times(2, reps(10, { kind: 'kg', value: 43 })))] }), swap).rows
    expect(score(rows, { format: 'for_time' }, { time_s: 245 })).toEqual([[0, 1, 'done', 10, null], [0, 2, 'done', 10, null]])
    expect(score(rows, { format: 'for_time' }, { time_s: 245, weights: { 0: 9 } })).toEqual([[0, 1, 'done', 10, 9], [0, 2, 'done', 10, 9]])
  })
  it('a capped buy-in: nothing past it was reached', () => {
    const rows = [rx(0, 'Wall ball', [reps(50)], { once: 'start' }), rx(1, 'Burpee', times(2, reps(10)))]
    expect(score(rows, { format: 'for_time', time_cap_s: 60 }, { capped: true, reps: 40 })).toEqual([[0, 1, 'adjusted', 40, null], [1, 1, 'skipped', null, null], [1, 2, 'skipped', null, null]])
  })
  it('amrap: rounds past the listed one keep counting; the unfinished round is cut in order', () => {
    const logs = score(cindy, { format: 'amrap', duration_s: 1200 }, { rounds: 2, reps: 12 })
    expect(logs).toEqual([
      [0, 1, 'done', 5, null], [0, 2, 'done', 5, null], [0, 3, 'done', 5, null],
      [1, 1, 'done', 10, null], [1, 2, 'done', 10, null], [1, 3, 'adjusted', 7, null],
      [2, 1, 'done', 15, null], [2, 2, 'done', 15, null],
    ])
    expect(score(cindy, { format: 'amrap', duration_s: 1200 }, { rounds: 0, reps: 3 })).toEqual([[0, 1, 'adjusted', 3, null], [1, 1, 'skipped', null, null], [2, 1, 'skipped', null, null]])
    expect(score(cindy, { format: 'amrap', duration_s: 1200 }, { rounds: 2, reps: 30 })).toContain('whole round')
    expect(score(cindy, { format: 'amrap', duration_s: 1200 }, { rounds: 2, reps: 31 })).toContain('at most 29')
    expect(score(cindy, { format: 'amrap', duration_s: 1200 }, {})).toContain('rounds')
  })
  it('amrap ladder: each rung is its own set, the ones not reached are skipped', () => {
    const rows = [rx(0, 'Clean', [3, 6, 9].map((n) => reps(n))), rx(1, 'Toes-to-bar', [3, 6, 9].map((n) => reps(n)))]
    expect(score(rows, { format: 'amrap', duration_s: 420 }, { rounds: 1, reps: 8 })).toEqual([
      [0, 1, 'done', 3, null], [0, 2, 'done', 6, null], [0, 3, 'skipped', null, null], [1, 1, 'done', 3, null], [1, 2, 'adjusted', 2, null], [1, 3, 'skipped', null, null],
    ])
  })
  it('amrap windows: each has its own score, the totals are added up', () => {
    const block: WorkoutBlock = { format: 'amrap', duration_s: 240, windows: 3, rest_s: 120 }
    const script = play(cindy, block)
    expect(normalizeBlockResult({ windows: [{ rounds: 2, reps: 4 }, { rounds: 1, reps: 20 }] }, script.blocks[0], script.steps)).toEqual({ ok: true, value: { windows: [{ rounds: 2, reps: 4 }, { rounds: 1, reps: 20 }], rounds: 3, reps: 24 } })
    const logs = score(cindy, block, { windows: [{ rounds: 1, reps: 4 }, { rounds: 1, reps: 0 }] }) as unknown[][]
    expect(logs.filter((l) => l[0] === 0)).toEqual([[0, 1, 'done', 5, null], [0, 2, 'adjusted', 4, null], [0, 3, 'done', 5, null]])
  })
  it('an amrap scored by an amount: "5 × 3 min: 200 m run, then calories"', () => {
    const rows = [rx(0, 'Löpning', [{ distance_m: 200, load: free }]), rx(1, 'Rodd', [{ max: 'calories', load: free }])]
    const logs = score(rows, { format: 'amrap', duration_s: 180, windows: 3, rest_s: 60 }, { amounts: { 1: [22, 20, 19] } }) as unknown[][]
    expect(logs).toEqual([[0, 1, 'done', null, null], [0, 2, 'done', null, null], [0, 3, 'done', null, null], [1, 1, 'done', 22, null], [1, 2, 'done', 20, null], [1, 3, 'done', 19, null]])
  })
  it('an amrap in windows that ends in a finisher: the planned rounds are per window, not all together', () => {
    const rows = [rx(0, 'Löpning', [{ distance_m: 400, load: free }]), rx(1, 'Rodd', [{ max: 'calories', load: free }], { once: 'end' })]
    const block: WorkoutBlock = { format: 'amrap', duration_s: 180, windows: 3, rest_s: 60 }
    const all = [[0, 1, 'done', null, null], [0, 2, 'done', null, null], [0, 3, 'done', null, null], [1, 1, 'done', 20, null], [1, 2, 'done', 21, null], [1, 3, 'done', 22, null]]
    expect(score(rows, block, { windows: times(3, { rounds: 1, reps: 0 }), amounts: { 1: [20, 21, 22] } })).toEqual(all)
    expect(score(rows, block, { amounts: { 1: [20, 21, 22] } })).toEqual(all)
    expect(score(rows, block, { windows: [{ rounds: 2, reps: 0 }] })).toContain('rounds is at most 1')
    expect(score(rows, { format: 'amrap', duration_s: 180 }, { rounds: 2 })).toContain('rounds is at most 1')
  })
  it('an amrap in windows where one never reached the finisher: the amounts of the others are kept, from one box per window or a list of what was done', () => {
    const rows = [rx(0, 'Burpee', times(2, reps(10))), rx(1, 'Rodd', [{ max: 'calories', load: free }], { once: 'end' })]
    const block: WorkoutBlock = { format: 'amrap', duration_s: 180, windows: 3, rest_s: 60 }
    const rowed = (rounds: number[], amounts: Array<number | null>) => (score(rows, block, { windows: rounds.map((r) => ({ rounds: r, reps: 0 })), amounts: { 1: amounts } }) as unknown[][]).filter((l) => l[0] === 1).map((l) => [l[1], l[2], l[3]])
    expect(rowed([1, 2, 2], [null, 10, 9])).toEqual([[1, 'done', 10], [2, 'done', 9]])
    expect(rowed([2, 1, 2], [12, null, 9])).toEqual([[1, 'done', 12], [2, 'done', 9]])
    expect(rowed([2, 2, 2], [12, 10, 9])).toEqual([[1, 'done', 12], [2, 'done', 10], [3, 'done', 9]])
    expect(rowed([1, 2, 2], [10, 9])).toEqual([[1, 'done', 10], [2, 'done', 9]])
    expect(rowed([1, 1, 1], [null, null, null])).toEqual([[1, 'skipped', null]])
  })
  it('emom: the rounds done, kilos per set, the missed ones skipped', () => {
    const rows = [rx(0, 'Ryck', times(4, reps(2, { kind: 'free' })))]
    expect(score(rows, { format: 'emom', every_s: 60 }, { rounds: 3, weights: { 0: [60, 65, 70] }, amounts: { 0: [null, null, 1] } })).toEqual([[0, 1, 'done', 2, 60], [0, 2, 'done', 2, 65], [0, 3, 'adjusted', 1, 70], [0, 4, 'skipped', null, null]])
    expect((score(rows, { format: 'emom', every_s: 60 }, {}) as unknown[][]).every((l) => l[2] === 'done')).toBe(true)
    expect(score(rows, { format: 'emom', every_s: 60 }, { rounds: 5 })).toContain('at most 4')
  })
  it('refuses what does not belong to the block', () => {
    expect(score(cindy, { format: 'amrap', duration_s: 60 }, { rounds: 1, weights: { 7: 40 } })).toContain('no row of this block')
    expect(score(cindy, { format: 'amrap', duration_s: 60 }, { rounds: 1, variant: 'x' })).toContain('variant')
    expect(score(cindy, { format: 'amrap', duration_s: 60 }, { rounds: 1, windows: [{ rounds: 1 }] })).toContain('repeated')
    expect(score(cindy, { format: 'amrap', duration_s: 60 }, { rounds: 100 })).toContain('0–99')
  })
  it('units: reps, the low end of a range, calories; a run counts once', () => {
    expect([reps(7), { reps_range: { min: 8, max: 12 }, load: free }, { calories: 20, load: free }, { distance_m: 400, load: free }].map((s) => unitsOf(s))).toEqual([7, 8, 20, 1])
  })
})

describe('a pair and "as many as possible" when one set is logged', () => {
  const pair: SetTarget = { reps: 10, load: { kind: 'kg', value: 60 }, women: { kg: 42.5 } }
  it('either number is the plan; without one the kilos stay empty', () => {
    expect(targetOfVariant(pair, 'women')).toEqual({ reps: 10, load: { kind: 'kg', value: 42.5 } })
    expect(targetOfVariant(pair, 'men')).toEqual({ reps: 10, load: { kind: 'kg', value: 60 } })
    expect(actualsFromPrescribed(pair)).toMatchObject({ reps: 10, weight_kg: null })
    const row = rx(0, 'Marklyft', [pair])
    expect(logForSet(row, 1, { skipped: false, patch: {} })).toMatchObject({ outcome: 'done', reps: 10, weight_kg: null })
    expect(logForSet(row, 1, { skipped: false, patch: { weight_kg: 42.5 } })).toMatchObject({ outcome: 'done', weight_kg: 42.5 })
    expect(logForSet(row, 1, { skipped: false, patch: { weight_kg: 50 } })).toMatchObject({ outcome: 'adjusted', weight_kg: 50 })
  })
  it('5+ is met by five or more', () => {
    const plus: SetTarget = { reps: 5, max: 'reps', load: free }
    const did = (n: number) => deviatesFromPlan({ ...actualsFromPrescribed(plus), reps: n }, plus)
    expect([4, 5, 9].map(did)).toEqual([true, false, false])
    const cals: SetTarget = { time_s: 120, max: 'calories', load: free }
    expect(deviatesFromPlan({ ...actualsFromPrescribed(cals), calories: 31 }, cals)).toBe(false)
  })
})

describe('the session snapshot', () => {
  it('freezes the blocks; an older snapshot has none', () => {
    const blocks = { A: { format: 'amrap' as const, duration_s: 600 } }
    const workout = { id: 'w', org_id: 'o', slug: 's', name: 'n', description: null, translations: {}, est_duration_min: null, tags: [], cover: null, cover_url: null, rows: [], blocks, coach: buildCoachScript([]), created_by: null, created_at: '', updated_at: '' }
    expect(readSnapshot(buildSnapshot(workout, null, null)).blocks).toEqual(blocks)
    expect(readSnapshot({ rows: [] }).blocks).toEqual({})
    const result: BlockResult = { time_s: 5 }
    expect(result.time_s).toBe(5)
  })
})
