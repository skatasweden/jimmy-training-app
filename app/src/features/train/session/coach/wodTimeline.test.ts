import { describe, expect, it } from 'vitest'
import type { CoachBlock, CoachPhase } from '@/hooks/useSessions'
import type { WorkoutBlock } from '@/hooks/useWorkouts'
import { resultOfRun, roundsPerWindow, wodView, type WodRun } from './wodTimeline'

const T0 = 1_000_000
const work = (seconds: number | null, round: number, steps: number[]): CoachPhase => ({ kind: 'work', seconds, round, steps })
const rest = (seconds: number, round: number): CoachPhase => ({ kind: 'rest', seconds, round, steps: [] })
const block = (format: WorkoutBlock, rounds: number | null, phases: CoachPhase[]): CoachBlock => ({ index: 0, group: 'A', positions: [0, 1], steps: [0, 1], format, rounds, phases, clock_s: null })
const run = (over: Partial<WodRun> = {}): WodRun => ({ group: 'A', startAt: T0, pausedAt: null, marks: [], endedAt: null, ...over })
const at = (s: number) => T0 + s * 1000

const race = block({ format: 'for_time', time_cap_s: 600 }, 3, [work(null, 1, [0, 1]), work(null, 2, [2, 3]), work(null, 3, [4, 5])])
const amrap = block({ format: 'amrap', duration_s: 180, windows: 2, rest_s: 60 }, null, [work(180, 1, [0, 1]), rest(60, 2), work(180, 2, [0, 1])])
const emom = block({ format: 'emom', every_s: 60, alternate: true }, 2, [work(60, 1, [0]), work(60, 1, [1]), work(60, 2, [2]), work(60, 2, [3])])

describe('the clock around a block', () => {
  it('counts in, then a race counts up and the person says when a round is done', () => {
    expect(wodView(race, run({ startAt: at(10) }), at(3))).toMatchObject({ stage: 'lead', seconds: 7, steps: [0, 1], turnIn: 7 })
    expect(wodView(race, run(), at(75.4))).toMatchObject({ stage: 'work', seconds: 75, countUp: true, round: 1, steps: [0, 1], turnIn: 525 })
    expect(wodView(race, run({ marks: [80_000] }), at(100))).toMatchObject({ round: 2, roundsDone: 1, steps: [2, 3] })
  })

  it('a race without a cap never turns by itself; one with a cap stops at it', () => {
    const open = { ...race, format: { format: 'for_time' as const } }
    expect(wodView(open, run(), at(5000))).toMatchObject({ stage: 'work', turnIn: null, progress: 0 })
    expect(wodView(race, run({ marks: [80_000, 300_000] }), at(700))).toMatchObject({ stage: 'done', seconds: 600, elapsed: 600_000, capped: true, roundsDone: 2 })
  })

  it('a rest between rounds is counted down and belongs to the time', () => {
    const withRest = { ...race, format: { format: 'for_time' as const, rest_s: 90 } }
    expect(wodView(withRest, run({ marks: [60_000] }), at(100))).toMatchObject({ stage: 'rest', seconds: 50, countUp: false, steps: [2, 3], round: 2 })
    expect(wodView(withRest, run({ marks: [60_000] }), at(151))).toMatchObject({ stage: 'work', seconds: 151 })
  })

  it('an AMRAP in windows: rounds are counted per window, the rest between runs by itself', () => {
    const r = run({ marks: [50_000, 110_000, 300_000] })
    expect(wodView(amrap, run({ marks: [50_000, 110_000] }), at(120))).toMatchObject({ stage: 'work', window: 1, windows: 2, roundsDone: 2, round: 3, seconds: 60 })
    expect(wodView(amrap, r, at(200))).toMatchObject({ stage: 'rest', seconds: 40, steps: [0, 1] })
    expect(wodView(amrap, r, at(310))).toMatchObject({ stage: 'work', window: 2, roundsDone: 1 })
    expect(wodView(amrap, r, at(5000))).toMatchObject({ stage: 'done', seconds: 420 })
    expect(roundsPerWindow(amrap, r.marks)).toEqual([2, 1])
    expect(resultOfRun(amrap, r, at(5000))).toEqual({ windows: [{ rounds: 2, reps: 0 }, { rounds: 1, reps: 0 }] })
  })

  it('an alternating EMOM says what comes next, and ended early keeps only the rounds that had passed', () => {
    expect(wodView(emom, run(), at(65))).toMatchObject({ stage: 'work', seconds: 55, round: 1, rounds: 2, steps: [1], next: [2], turn: 'work:1' })
    expect(resultOfRun(emom, run({ endedAt: 150_000 }), at(900))).toEqual({ rounds: 1 })
    expect(resultOfRun(emom, run({ endedAt: 240_000 }), at(900))).toEqual({ rounds: 2 })
  })

  it('a pause stops the time, wherever the phone was in the meantime', () => {
    expect(wodView(race, run({ pausedAt: at(30) }), at(4000))).toMatchObject({ stage: 'work', seconds: 30 })
  })

  it('the score of a race: the time and the splits — or how far it got', () => {
    expect(resultOfRun(race, run({ marks: [100_000, 220_000, 350_400], endedAt: 350_400 }), at(400))).toEqual({ time_s: 350, splits_s: [100, 120, 130] })
    expect(resultOfRun(race, run({ marks: [100_000], endedAt: 180_000 }), at(400))).toEqual({ capped: true, time_s: 180, rounds: 1 })
  })
})
