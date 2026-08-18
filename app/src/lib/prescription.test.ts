import { describe, it, expect, beforeEach } from 'vitest'
import i18n from '../locales'
import type { WorkoutRow } from '@/hooks/useWorkouts'
import { draftFromRow, newDraft, prescriptionFromDraft, rowFromDraft, summarizePrescription, supersetLabels, validateDraft } from './prescription'

const t = (k: string, o?: Record<string, unknown>) => String(i18n.t(k, o as never))

const row = (over: Partial<WorkoutRow>): WorkoutRow => ({
  id: 'r1', position: 0, exercise_id: 'e1', superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] },
  exercise: { id: 'e1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat', deleted: false },
  ...over,
})

describe('prescription helpers (slice 4)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('summarises uniform and varied prescriptions', () => {
    expect(summarizePrescription({ sets: [{ reps: 8, load: { kind: 'kg', value: 80 } }, { reps: 8, load: { kind: 'kg', value: 80 } }, { reps: 8, load: { kind: 'kg', value: 80 } }], rest_s: 90 }, t)).toBe('3 × 8 @ 80 kg · vila 90 s')
    expect(summarizePrescription({ sets: [{ reps: 8, load: { kind: 'rir', value: 2 } }, { reps: 8, load: { kind: 'rir', value: 2 } }, { reps: 8, load: { kind: 'rir', value: 1 } }] }, t)).toBe('3 × 8 @ RIR 2/2/1')
    expect(summarizePrescription({ sets: [{ reps: 2, load: { kind: 'percent_rm', value: 85, rm_reps: 3 } }], tempo: '3-1-1' }, t)).toBe('1 × 2 @ 85 % av 3RM · tempo 3-1-1')
    expect(summarizePrescription({ sets: [{ time_s: 30, load: { kind: 'percent_max_hr', value: 90 }, rpe: 9 }, { time_s: 30, load: { kind: 'percent_max_hr', value: 90 }, rpe: 9 }] }, t)).toBe('2 × 30 s @ 90 % av maxpuls · RPE 9')
    expect(summarizePrescription({ sets: [{ reps_range: { min: 6, max: 8 }, load: { kind: 'bodyweight' }, rir: 2 }] }, t)).toBe('1 × 6–8 @ Kroppsvikt · RIR 2')
    expect(summarizePrescription({ sets: [{ distance_m: 500, load: { kind: 'free', text: 'lugnt' } }] }, t)).toBe('1 × 500 m @ lugnt')
    expect(summarizePrescription({ sets: [{ reps: 10, load: { kind: 'free' } }] }, t)).toBe('1 × 10')
    expect(summarizePrescription({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 3, load: { kind: 'kg', value: 85 } }] }, t)).toBe('5/3 @ 80/85 kg')
    expect(summarizePrescription({ sets: [{ reps: 8, load: { kind: 'percent_rm', value: 70, rm_reps: 3 } }, { reps: 8, load: { kind: 'percent_rm', value: 75, rm_reps: 3 } }] }, t)).toBe('2 × 8 @ 70/75 % av 3RM')
  })

  it('draft ⇄ row round-trips a uniform prescription and preserves the id', () => {
    const d = draftFromRow(row({ superset_group: 'A', prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 }, rpe: 8 }, { reps: 5, load: { kind: 'kg', value: 80 }, rpe: 8 }], rest_s: 120, notes: 'Djupt.' } }))
    expect(d.uniform).toBe(true)
    expect(d.set_count).toBe(2)
    expect(d.target_kind).toBe('reps')
    expect(d.load_kind).toBe('kg')
    expect(d.sets[0]).toEqual({ value: '5', max: '', load: '80', rpe: '8', rir: '' })
    expect(rowFromDraft(d)).toEqual({ id: 'r1', exercise_id: 'e1', superset_group: 'A', prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 }, rpe: 8 }, { reps: 5, load: { kind: 'kg', value: 80 }, rpe: 8 }], rest_s: 120, notes: 'Djupt.' } })
  })

  it('draft ⇄ row round-trips a varied prescription (values differ per set) and percent_rm keeps rm_reps', () => {
    const d = draftFromRow(row({ prescription: { sets: [
      { reps: 8, load: { kind: 'percent_rm', value: 70, rm_reps: 3 }, rir: 2 },
      { reps: 8, load: { kind: 'percent_rm', value: 75, rm_reps: 3 }, rir: 1 },
    ] } }))
    expect(d.uniform).toBe(false)
    expect(d.rm_reps).toBe('3')
    expect(rowFromDraft(d).prescription.sets).toEqual([
      { reps: 8, load: { kind: 'percent_rm', value: 70, rm_reps: 3 }, rir: 2 },
      { reps: 8, load: { kind: 'percent_rm', value: 75, rm_reps: 3 }, rir: 1 },
    ])
  })

  it('newDraft picks target/load from the exercise load type; uniform expands the template N times; comma decimals parse', () => {
    const d = newDraft({ id: 'e2', name: 'Rodd', load_type: 'time' })
    expect(d.target_kind).toBe('time_s')
    expect(d.load_kind).toBe('free')
    expect(d.id).toBeUndefined()
    d.set_count = 4
    d.sets[0] = { value: '120', max: '', load: '', rpe: '7,5', rir: '' }
    d.load_text = 'lugnt'
    const p = prescriptionFromDraft(d)
    expect(p.sets).toHaveLength(4)
    expect(p.sets[3]).toEqual({ time_s: 120, load: { kind: 'free', text: 'lugnt' }, rpe: 7.5 })
    expect(rowFromDraft(d).id).toBeUndefined()
    const kg = newDraft({ id: 'e1', name: 'Knäböj', load_type: 'weight' })
    expect(kg).toEqual(expect.objectContaining({ target_kind: 'reps', load_kind: 'kg', set_count: 3, uniform: true }))
  })

  it('validateDraft: every used set needs a target; ranges need max ≥ min; zero sets refused', () => {
    const d = newDraft({ id: 'e1', name: 'Knäböj', load_type: 'weight' })
    expect(validateDraft(d)).toBe('targetRequired')
    d.sets[0].value = '5'
    expect(validateDraft(d)).toBeNull()
    d.target_kind = 'reps_range'
    d.sets[0].max = '4'
    expect(validateDraft(d)).toBe('rangeInvalid')
    d.sets[0].max = '8'
    expect(validateDraft(d)).toBeNull()
    d.set_count = 0
    expect(validateDraft(d)).toBe('setsRequired')
  })

  it('supersetLabels numbers rows within a group in list order', () => {
    expect(supersetLabels([null, 'a', 'B', 'A', '', 'b'])).toEqual([null, 'A1', 'B1', 'A2', null, 'B2'])
  })
})
