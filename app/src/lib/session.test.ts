import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import i18n from '../locales'
import { prefillFromPrescribed, sessionTitle, summaryLabel } from './session'
import type { SnapshotRow } from '@/hooks/useSessions'

const N = { workout: (w: { name: string } | null | undefined) => w?.name ?? '', day: (d: { label: string | null } | null | undefined) => d?.label ?? null }

const t = i18n.getFixedT('sv') as TFunction

const row = (over: Partial<SnapshotRow> = {}): SnapshotRow => ({
  position: 0, workout_exercise_id: 'we', exercise_id: 'ex', exercise: { id: 'ex', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }, ...over,
})

describe('lib/session (slice 7)', () => {
  it('prefillFromPrescribed mirrors the server done-copy (reps / range→min / kg only / rpe+rir from set or load)', () => {
    expect(prefillFromPrescribed({ reps: 5, load: { kind: 'kg', value: 80 } })).toEqual({ reps: 5, weight_kg: 80 })
    expect(prefillFromPrescribed({ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 75 }, rir: 2 })).toEqual({ reps: 6, rir: 2 })
    expect(prefillFromPrescribed({ time_s: 40, load: { kind: 'rpe', value: 8 } })).toEqual({ time_s: 40, rpe: 8 })
    expect(prefillFromPrescribed({ distance_m: 500, load: { kind: 'free' } })).toEqual({ distance_m: 500 })
    expect(prefillFromPrescribed(null)).toEqual({})
  })

  it('labels: summaryLabel, sessionTitle', () => {
    expect(summaryLabel({ rows_total: 6, rows_logged: 5, done: 3, adjusted: 2, skipped: 0 }, t)).toBe('5 av 6 klara')
    const base = { workout: { id: 'w', name: 'Pass A', slug: 'a', description: null, est_duration_min: null }, program: null }
    expect(sessionTitle({ ...base, day: { id: 'd', label: 'Dag 2 — Ben', notes: null, sequence_index: 2, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null } }, t, N)).toBe('Dag 2 — Ben')
    expect(sessionTitle({ ...base, day: null }, t, N)).toBe('Pass A')
    expect(sessionTitle({ ...base, workout: { ...base.workout, name: '' }, day: null }, t, N)).toBe('Fritt pass')
  })
})
