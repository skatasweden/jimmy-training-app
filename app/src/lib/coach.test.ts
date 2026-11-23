import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import i18n from '../locales'
import { chained, formatClock, formatDuration, formatNumber, loggedText, setFields, setKey, startingValues, targetText } from './coach'
import type { CoachStep, SetLog, SnapshotRow } from '@/hooks/useSessions'

const t = i18n.getFixedT('sv') as TFunction

const row = (over: Partial<SnapshotRow> = {}): SnapshotRow => ({
  position: 0, workout_exercise_id: 'we', exercise_id: 'ex', exercise: { id: 'ex', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 3, load: { kind: 'kg', value: 90 } }] }, ...over,
})
const log = (over: Partial<SetLog> = {}): SetLog => ({
  id: 'l', exercise_id: 'ex', workout_exercise_id: 'we', position: 0, set_number: 1, outcome: 'done', reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null,
  adjustment_note: null, prescribed: null, logged_at: '', ...over,
})
const step = (over: Partial<CoachStep> = {}): CoachStep => ({
  index: 0, position: 0, set_number: 1, set_count: 2, group: null, round: null, exercise: { id: 'ex', name: 'Löpning' }, set: { time_s: 240, load: { kind: 'free' } }, work_s: 240, rest_after_s: 180, guide: null, ...over,
})

/** lib/coach.ts — how a coach step is shown; the order and the clocks come from the server. */
describe('coach presentation helpers', () => {
  it('clock faces and durations', () => {
    expect([formatClock(5), formatClock(75), formatClock(600), formatClock(3700), formatClock(-3), formatClock(59.6)]).toEqual(['0:05', '1:15', '10:00', '1:01:40', '0:00', '1:00'])
    expect([formatDuration(45, t), formatDuration(240, t), formatDuration(90, t)]).toEqual(['45 s', '4 min', '1:30 min'])
    expect([formatNumber(62.5, 'sv'), formatNumber(62.5, 'en'), formatNumber(1250, 'sv')]).toEqual(['62,5', '62.5', '1250'])
    expect(setKey(2, 3)).toBe('2:3')
  })

  it('targetText: what one set asks for; loggedText: what was done', () => {
    expect(targetText({ reps: 8, load: { kind: 'kg', value: 60 } }, t)).toBe('8 × 60 kg')
    expect(targetText({ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 75 } }, t)).toBe('6–8 × 75 % av 1RM')
    expect(targetText({ time_s: 240, load: { kind: 'free' } }, t)).toBe('4 min')
    expect(targetText({ time_s: 45, load: { kind: 'bodyweight' } }, t)).toBe('45 s · Kroppsvikt')
    expect(targetText({ distance_m: 400, load: { kind: 'free', text: 'lugnt' } }, t)).toBe('400 m · lugnt')
    expect(targetText(null, t)).toBe('')
    expect(loggedText(log({ reps: 8, weight_kg: 62.5 }), t, 'sv')).toBe('8 × 62,5 kg')
    expect(loggedText(log({ reps: null, weight_kg: null, time_s: 200 }), t, 'sv')).toBe('3:20 min')
  })

  it('setFields follows the set (or the first set) and the exercise load type', () => {
    expect(setFields(row(), row().prescription.sets[0])).toEqual(['reps', 'weight_kg'])
    expect(setFields(row({ exercise: { id: 'ex', name: 'Utfall', load_type: 'bodyweight', movement_pattern: 'squat' } }), { reps: 10, load: { kind: 'bodyweight' } })).toEqual(['reps'])
    expect(setFields(row({ exercise: { id: 'ex', name: 'Plank', load_type: 'time', movement_pattern: 'core' } }), { time_s: 40, load: { kind: 'bodyweight' } })).toEqual(['time_s'])
    expect(setFields(row({ exercise: { id: 'ex', name: 'Rodd', load_type: 'distance', movement_pattern: 'locomotion' } }), { distance_m: 500, load: { kind: 'free' } })).toEqual(['distance_m'])
    expect(setFields(row(), null)).toEqual(['reps', 'weight_kg']) // an extra set: like the row's first set
  })

  it('startingValues: the logged values; else the set before when it asks for the same thing; else the plan', () => {
    expect(startingValues(row(), 1, [])).toEqual({ reps: 5, weight_kg: 80 })
    // set 1 was done lighter → set 2 (same ask) starts from it; set 3 asks for something else → the plan
    const lighter = [log({ set_number: 1, weight_kg: 75, outcome: 'adjusted' })]
    expect(startingValues(row(), 2, lighter)).toMatchObject({ reps: 5, weight_kg: 75 })
    expect(startingValues(row(), 3, [...lighter, log({ set_number: 2, weight_kg: 75 })])).toEqual({ reps: 3, weight_kg: 90 })
    // a skipped set before is not carried; an own log wins over everything
    expect(startingValues(row(), 2, [log({ set_number: 1, outcome: 'skipped', reps: null, weight_kg: null })])).toEqual({ reps: 5, weight_kg: 80 })
    expect(startingValues(row(), 2, [...lighter, log({ set_number: 2, reps: 4, weight_kg: 70 })])).toMatchObject({ reps: 4, weight_kg: 70 })
    // kilos typed against a % load come along; a timed set cut short does not shorten the next one
    const pct = row({ prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80 } }, { reps: 5, load: { kind: 'percent_rm', value: 80 } }] } })
    expect(startingValues(pct, 2, [log({ set_number: 1, weight_kg: 100 })])).toMatchObject({ reps: 5, weight_kg: 100 })
    const hold = row({ prescription: { sets: [{ time_s: 45, load: { kind: 'bodyweight' } }, { time_s: 45, load: { kind: 'bodyweight' } }] } })
    expect(startingValues(hold, 2, [log({ set_number: 1, reps: null, weight_kg: null, time_s: 12, outcome: 'adjusted' })]).time_s).toBe(45)
    // an extra set (beyond the plan) starts from the last one
    expect(startingValues(row(), 4, [log({ set_number: 3, reps: 3, weight_kg: 90 })])).toMatchObject({ reps: 3, weight_kg: 90 })
  })

  it('chained: timed steps hand over to each other without a tap; a step that is not timed waits for the athlete', () => {
    expect(chained(step(), step({ index: 1, set_number: 2 }))).toBe(true)
    expect(chained(step(), step({ index: 1, position: 1 }))).toBe(true) // warm-up → intervals → cool-down
    expect(chained(step(), step({ index: 1, set_number: 2, work_s: null }))).toBe(false)
    expect(chained(step({ work_s: null }), step({ index: 1, set_number: 2 }))).toBe(false)
  })
})
