import { beforeAll, describe, expect, it } from 'vitest'
import i18n from '@/locales'
import type { Prescription, SetTarget, WorkoutBlock } from '@/hooks/useWorkouts'
import { formatLine, resultLine, rowAsk, rowBlocks, scoredByAmount } from './wod'
import { draftFromRow, isExpressible, prescriptionFromDraft, summarizePrescription } from './prescription'
import { prefillFromPrescribed } from './session'
import { setForVariant } from './variant'

const t = ((k: string, o?: Record<string, unknown>) => i18n.t(k, o as never)) as never as (k: string, o?: Record<string, unknown>) => string
const kg = (reps: number, value: number, women?: SetTarget['women']): SetTarget => ({ reps, load: { kind: 'kg', value }, ...(women ? { women } : {}) })
const row = (position: number, prescription: Prescription, superset_group: string | null = 'A') => ({ position, superset_group, prescription })
const rounds = (n: number, set: SetTarget) => ({ sets: Array.from({ length: n }, () => set) })
const run: SetTarget = { distance_m: 400, load: { kind: 'free' } }

describe('a block with a clock, in words', () => {
  beforeAll(async () => { await i18n.changeLanguage('sv') })

  it('the format in one line', () => {
    const five = [row(0, rounds(5, run)), row(1, rounds(5, kg(15, 43)))]
    const line = (f: WorkoutBlock, rows = five) => formatLine(f, rows, t)
    expect(line({ format: 'for_time', time_cap_s: 1200 })).toBe('På tid · 5 varv · tidstak 20 min')
    expect(line({ format: 'for_time' }, [row(0, rounds(1, run))])).toBe('På tid')
    expect(line({ format: 'amrap', duration_s: 720 })).toBe('AMRAP 12 min')
    expect(line({ format: 'amrap', duration_s: 180, windows: 5, rest_s: 60 })).toBe('5 × AMRAP 3 min · vila 1 min emellan')
    expect(line({ format: 'emom', every_s: 60 })).toBe('EMOM 5 min')
    expect(line({ format: 'emom', every_s: 60, alternate: true })).toBe('EMOM 10 min · 5 varv · en övning i taget')
    expect(line({ format: 'emom', every_s: 60, alternate: true, rest_s: 60 })).toBe('EMOM 15 min · 5 varv · en övning i taget · vila 1 min mellan varven')
    expect(line({ format: 'emom', every_s: 120 })).toBe('Varannan minut · 5 gånger')
    expect(line({ format: 'emom', every_s: 150 })).toBe('Ny start var 2:30 min · 5 gånger')
  })

  it('what a row asks for, the way a whiteboard writes it', () => {
    expect(rowAsk({ sets: [kg(21, 43, { kg: 30 }), kg(15, 43, { kg: 30 }), kg(9, 43, { kg: 30 })] }, t)).toEqual({ target: '21-15-9', load: '43/30 kg' })
    expect(rowAsk({ sets: [21, 15].map((n) => ({ reps: n, women: { reps: n - 6 }, load: { kind: 'bodyweight' as const } })) }, t).target).toBe('21/15 · 15/9')
    expect(rowAsk({ sets: [kg(21, 43, { kg: 30 }), kg(15, 43, { kg: 30 }), kg(9, 43, { kg: 30 })] }, t, 'women')).toEqual({ target: '21-15-9', load: '30 kg' })
    expect(rowAsk({ sets: [{ calories: 15, women: { calories: 12 }, load: { kind: 'free' } }] }, t)).toEqual({ target: '15/12 kcal', load: null })
    expect(rowAsk({ sets: Array.from({ length: 10 }, (_, i) => ({ reps: 10 - i, load: { kind: 'bodyweight' as const } })) }, t)).toEqual({ target: '10-9-8 … 1', load: null })
    expect(rowAsk({ sets: [{ time_s: 40, max: 'reps', load: { kind: 'bodyweight' } }] }, t).target).toBe('40 s max reps')
    expect(rowAsk({ sets: [{ reps: 5, max: 'reps', load: { kind: 'percent_rm', value: 85, rm_reps: 1 } }] }, t)).toEqual({ target: '5+', load: '85 % av 1RM' })
  })

  it('how hard and how slow is said too: RPE and RIR per set, and the tempo', () => {
    const threes = (over: Array<Partial<SetTarget>>, tempo?: string) => ({ sets: over.map((o) => ({ ...kg(3, 100), ...o })), ...(tempo ? { tempo } : {}) })
    expect(rowAsk(threes([{ rpe: 8 }, { rpe: 8 }, { rpe: 8 }], '3-1-1-0'), t)).toEqual({ target: '3', load: '100 kg', effort: 'RPE 8 · tempo 3-1-1-0' })
    expect(rowAsk(threes([{}, {}, { rir: 0 }]), t).effort).toBe('RIR –/–/0')
    // an effort that is the load is said once
    expect(rowAsk({ sets: [{ reps: 3, load: { kind: 'rpe', value: 8 }, rpe: 8 }] }, t)).toEqual({ target: '3', load: 'RPE 8' })
  })

  it('what it came to', () => {
    const rows = [row(0, rounds(3, run)), row(1, rounds(3, kg(10, 43)))]
    expect(resultLine({ format: 'for_time' }, rows, { time_s: 754, level: 'rx' }, t)).toBe('12:34 · Rx')
    expect(resultLine({ format: 'for_time' }, rows, { capped: true, time_s: 600, rounds: 2, reps: 5 }, t)).toBe('Hann inte klart · 2 varv + 5 reps')
    expect(resultLine({ format: 'amrap', duration_s: 600 }, rows, { rounds: 7 }, t)).toBe('7 varv')
    expect(resultLine({ format: 'amrap', duration_s: 600 }, rows, { rounds: 0, reps: 9 }, t)).toBe('9 reps')
    expect(resultLine({ format: 'emom', every_s: 60 }, rows, { rounds: 2 }, t)).toBe('2 av 3 varv')
    const open = [row(0, rounds(1, run)), row(1, { sets: [{ max: 'calories', load: { kind: 'free' } }] })]
    expect(scoredByAmount({ format: 'amrap', duration_s: 180, windows: 3 }, open)).toBe(true)
    expect(resultLine({ format: 'amrap', duration_s: 180, windows: 3 }, open, { amounts: { 1: [20, 18, 16] } }, t)).toBe('54 kcal')
  })

  it('only a block with a format is gathered — an ordinary superset stays row by row', () => {
    const rows = [row(0, rounds(1, run), null), row(1, rounds(1, run)), row(2, rounds(1, run)), row(3, rounds(1, run), 'B'), row(4, rounds(1, run), 'B')]
    expect(rowBlocks(rows, { A: { format: 'for_time' } }).map((b) => [b.group, !!b.format, b.rows.map((r) => r.position)])).toEqual([[null, false, [0]], ['A', true, [1, 2]], ['B', false, [3]], ['B', false, [4]]])
    expect(rowBlocks(rows, undefined)).toHaveLength(5)
    // a page that asks for them gets the supersets too, each as one
    expect(rowBlocks(rows, { A: { format: 'for_time' } }, { supersets: true }).map((b) => [b.group, !!b.format, b.rows.map((r) => r.position)])).toEqual([[null, false, [0]], ['A', true, [1, 2]], ['B', false, [3, 4]]])
  })

  it('a pair is never guessed: both numbers are shown and nothing is filled in until one is chosen', () => {
    const set = kg(10, 60, { kg: 42.5, reps: 8 })
    expect(summarizePrescription({ sets: [set, set] }, t)).toBe('2 × 10/8 @ 60/42,5 kg')
    expect(prefillFromPrescribed(set)).toEqual({})
    expect(prefillFromPrescribed(setForVariant(set, 'men'))).toEqual({ reps: 10, weight_kg: 60 })
    expect(prefillFromPrescribed(setForVariant(set, 'women'))).toEqual({ reps: 8, weight_kg: 42.5 })
  })

  it('the builder keeps what it has no field for: a pair, "max", and a buy-in done once', () => {
    const paired: Prescription = { sets: [kg(10, 60, { kg: 42.5 })] }
    expect(isExpressible(paired)).toBe(false)
    expect(isExpressible({ sets: [{ max: 'reps', load: { kind: 'bodyweight' } }] })).toBe(false)
    const asRow = (prescription: Prescription) => ({ id: 'r1', position: 0, exercise_id: 'e1', superset_group: 'A', prescription, exercise: null })
    expect(prescriptionFromDraft(draftFromRow(asRow(paired)))).toEqual(paired)
    const buyIn: Prescription = { sets: [{ calories: 20, load: { kind: 'free' } }], once: 'start' }
    expect(prescriptionFromDraft(draftFromRow(asRow(buyIn)))).toEqual(buyIn)
  })
})
