import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import i18n from '../locales'
import { actualFields, actualsLabel, prefillFromPrescribed, sessionTitle, summaryLabel, verdictOf } from './session'
import type { SetLog, SnapshotRow } from '@/hooks/useSessions'

const t = i18n.getFixedT('sv') as TFunction

const row = (over: Partial<SnapshotRow> = {}): SnapshotRow => ({
  position: 0, workout_exercise_id: 'we', exercise_id: 'ex', exercise: { id: 'ex', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }, ...over,
})
const log = (over: Partial<SetLog>): SetLog => ({
  id: 'l', exercise_id: 'ex', workout_exercise_id: 'we', position: 0, set_number: 1, outcome: 'done', reps: null, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '', ...over,
})

describe('lib/session (slice 7)', () => {
  it('prefillFromPrescribed mirrors the server done-copy (reps / range→min / kg only / rpe+rir from set or load)', () => {
    expect(prefillFromPrescribed({ reps: 5, load: { kind: 'kg', value: 80 } })).toEqual({ reps: 5, weight_kg: 80 })
    expect(prefillFromPrescribed({ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 75 }, rir: 2 })).toEqual({ reps: 6, rir: 2 })
    expect(prefillFromPrescribed({ time_s: 40, load: { kind: 'rpe', value: 8 } })).toEqual({ time_s: 40, rpe: 8 })
    expect(prefillFromPrescribed({ distance_m: 500, load: { kind: 'free' } })).toEqual({ distance_m: 500 })
    expect(prefillFromPrescribed(null)).toEqual({})
  })

  it('actualFields follows the first set + the exercise load type', () => {
    expect(actualFields(row())).toEqual(['reps', 'weight_kg'])
    expect(actualFields(row({ exercise: { id: 'ex', name: 'Utfall', load_type: 'bodyweight', movement_pattern: 'squat' }, prescription: { sets: [{ reps: 10, load: { kind: 'bodyweight' } }] } }))).toEqual(['reps'])
    expect(actualFields(row({ exercise: { id: 'ex', name: 'Plank', load_type: 'time', movement_pattern: 'core' }, prescription: { sets: [{ time_s: 40, load: { kind: 'bodyweight' } }] } }))).toEqual(['time_s'])
    expect(actualFields(row({ exercise: { id: 'ex', name: 'Rodd', load_type: 'distance', movement_pattern: 'locomotion' }, prescription: { sets: [{ distance_m: 500, load: { kind: 'free' } }] } }))).toEqual(['distance_m'])
    expect(actualFields(row({ prescription: { sets: [] } }))).toEqual(['reps', 'weight_kg'])
  })

  it('labels: verdictOf, summaryLabel, sessionTitle, actualsLabel', () => {
    expect(verdictOf([log({ position: 1, outcome: 'skipped' })], 1)).toBe('skipped')
    expect(verdictOf([], 0)).toBeNull()
    expect(summaryLabel({ rows_total: 6, rows_logged: 5, done: 3, adjusted: 2, skipped: 0 }, t)).toBe('5 av 6 klara')
    const base = { workout: { id: 'w', name: 'Pass A', slug: 'a', description: null, est_duration_min: null }, program: null }
    expect(sessionTitle({ ...base, day: { id: 'd', label: 'Dag 2 — Ben', notes: null, sequence_index: 2, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null } }, t)).toBe('Dag 2 — Ben')
    expect(sessionTitle({ ...base, day: null }, t)).toBe('Pass A')
    expect(sessionTitle({ ...base, workout: { ...base.workout, name: '' }, day: null }, t)).toBe('Fritt pass')
    expect(actualsLabel(log({ reps: 8, weight_kg: 82.5, rpe: 9 }), t)).toBe('8 × 82.5 kg · RPE 9')
    expect(actualsLabel(log({ time_s: 40 }), t)).toBe('40 s')
    expect(actualsLabel(log({ distance_m: 500, rir: 1 }), t)).toBe('500 m · RIR 1')
    expect(actualsLabel(log({}), t)).toBe('')
  })
})
