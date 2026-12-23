import { describe, it, expect } from 'vitest'
import { estimateAllFormulas, estimateOneRm, ONE_RM_FORMULAS, oneRmRaw, repMaxFromOneRm } from '../../server/ability/formulas'
import { effectiveOneRm, estimatesFromSets, suggestionFor, type LoggedSet } from '../../server/ability/learn'
import {
  ABILITY_METRICS, METRIC_SPECS, PERSON_METRICS, normalizeExerciseMaxInput, normalizeMetricInput, normalizeMetricValue,
} from '../../server/ability/metrics'
import { buildOnboarding } from '../../server/ability/onboarding'
import type { AbilitiesDto } from '../../server/ability/read'
import { levelOfZone, resolveZone, ZONE_LEVELS, ZONES, zoneOfLevel, zoneTable } from '../../server/ability/zones'

/** server/ability/formulas.ts — Erik's four 1RM formulas. */
describe('1RM formulas', () => {
  it('the four formulas on a known set (100 kg × 5), rounded to 0.5 kg', () => {
    expect(ONE_RM_FORMULAS).toEqual(['epley', 'brzycki', 'lombardi', 'oconner'])
    expect(estimateOneRm(100, 5, 'epley')).toBe(116.5) // 100 × (1 + 5/30) = 116.67
    expect(estimateOneRm(100, 5, 'brzycki')).toBe(112.5) // 100 × 36 / 32
    expect(estimateOneRm(100, 5, 'lombardi')).toBe(117.5) // 100 × 5^0.10 = 117.46
    expect(estimateOneRm(100, 5, 'oconner')).toBe(112.5) // 100 × 1.125
    expect(estimateOneRm(100, 5)).toBe(116.5) // Epley is the system's formula
    expect(estimateAllFormulas(100, 5)).toEqual({ epley: 116.5, brzycki: 112.5, lombardi: 117.5, oconner: 112.5 })
  })

  it('more known numbers: 80 × 10 and 142.5 × 3', () => {
    expect(estimateAllFormulas(80, 10)).toEqual({ epley: 106.5, brzycki: 106.5, lombardi: 100.5, oconner: 100 })
    // epley 142.5 × 1.1 = 156.75 → 157; brzycki 142.5 × 36/34 = 150.88 → 151; lombardi 142.5 × 3^0.1 = 159.05 → 159; oconner 142.5 × 1.075 = 153.19 → 153
    expect(estimateAllFormulas(142.5, 3)).toEqual({ epley: 157, brzycki: 151, lombardi: 159, oconner: 153 })
  })

  it('one rep is the max itself in every formula; reps outside 1–12, fractions and weights ≤ 0 have no estimate', () => {
    for (const f of ONE_RM_FORMULAS) expect(estimateOneRm(101.25, 1, f)).toBe(101.25)
    expect(estimateOneRm(60, 12)).toBe(84)
    expect([estimateOneRm(60, 13), estimateOneRm(60, 0), estimateOneRm(60, 2.5), estimateOneRm(0, 5), estimateOneRm(-5, 5), estimateOneRm(Number.NaN, 5)]).toEqual([null, null, null, null, null, null])
    expect(estimateAllFormulas(60, 13)).toBeNull()
    expect(oneRmRaw(100, 5)).toBeCloseTo(116.667, 3)
  })

  it('repMaxFromOneRm turns Epley around: the 3RM of a 110 kg max is 100 kg', () => {
    expect(repMaxFromOneRm(110, 3)).toBeCloseTo(100, 6)
    expect(repMaxFromOneRm(110, 1)).toBe(110)
    expect(repMaxFromOneRm(110, 13)).toBeNull()
  })
})

/** server/ability/zones.ts — one scale, converted per person. */
describe('zones', () => {
  it('five zones; easy / moderate / hard are 2 / 3 / 4; the words and the numbers map both ways', () => {
    expect(ZONES.map((z) => [z.zone, z.level])).toEqual([[1, 'very_easy'], [2, 'easy'], [3, 'moderate'], [4, 'hard'], [5, 'max']])
    expect(ZONE_LEVELS.map(zoneOfLevel)).toEqual([1, 2, 3, 4, 5])
    expect([1, 2, 3, 4, 5].map(levelOfZone)).toEqual([...ZONE_LEVELS])
    expect([zoneOfLevel('eazy'), zoneOfLevel(2), zoneOfLevel(undefined), levelOfZone(0), levelOfZone(6), levelOfZone(2.5), levelOfZone('2')]).toEqual([null, null, null, null, null, null, null])
  })

  it('without abilities a zone is its RPE range and nothing else', () => {
    expect(resolveZone(2)).toEqual({ bpm: null, watts: null, pace_s_per_km: null, rpe: { min: 3, max: 4 } })
    expect(resolveZone(5, {})).toEqual({ bpm: null, watts: null, pace_s_per_km: null, rpe: { min: 9, max: 10 } })
    expect(resolveZone(0)).toBeNull()
    expect(resolveZone(6)).toBeNull()
  })

  it('each ability adds its own unit: max heart rate → beats/min, FTP → watts, threshold pace → pace (the fast end is the smaller number)', () => {
    expect(resolveZone(4, { max_hr_bpm: 190 })).toEqual({ bpm: { min: 152, max: 171 }, watts: null, pace_s_per_km: null, rpe: { min: 7, max: 8 } })
    expect(resolveZone(4, { ftp_w: 250 })).toEqual({ bpm: null, watts: { min: 228, max: 263 }, pace_s_per_km: null, rpe: { min: 7, max: 8 } }) // 227.5 → 228, 262.5 → 263
    // threshold 4:10 /km = 250 s: 102 % of the speed = 245 s, 95 % = 263 s
    expect(resolveZone(4, { threshold_pace_s_per_km: 250 })).toEqual({ bpm: null, watts: null, pace_s_per_km: { min: 245, max: 263 }, rpe: { min: 7, max: 8 } })
    expect(resolveZone(2, { max_hr_bpm: 190, ftp_w: 250, threshold_pace_s_per_km: 250 })).toEqual({
      bpm: { min: 114, max: 133 }, watts: { min: 140, max: 188 }, pace_s_per_km: { min: 284, max: 321 }, rpe: { min: 3, max: 4 },
    })
  })

  it('the zone table is the five zones in the person\'s units', () => {
    const t = zoneTable({ ftp_w: 200 })
    expect(t.map((z) => [z.zone, z.level, z.watts, z.bpm])).toEqual([
      [1, 'very_easy', { min: 80, max: 110 }, null], [2, 'easy', { min: 112, max: 150 }, null], [3, 'moderate', { min: 152, max: 180 }, null],
      [4, 'hard', { min: 182, max: 210 }, null], [5, 'max', { min: 212, max: 260 }, null],
    ])
    expect(zoneTable().every((z) => z.bpm === null && z.watts === null && z.pace_s_per_km === null && z.rpe.min >= 1)).toBe(true)
  })
})

/** server/ability/learn.ts — what the logs say. */
describe('learning from the logs', () => {
  const set = (exercise_id: string, weight_kg: number, reps: number, date: string, session_id = `s-${date}`): LoggedSet => ({ exercise_id, weight_kg, reps, session_id, date })

  it('the estimate is the best Epley value per exercise, with the set it came from and the other formulas for that set', () => {
    const est = estimatesFromSets([
      set('squat', 100, 5, '2026-11-12T17:00:00Z'), // 116.67
      set('squat', 110, 2, '2026-11-14T17:00:00Z'), // 117.33 ← best
      set('squat', 60, 12, '2026-11-15T17:00:00Z'), // 84
      set('bench', 80, 1, '2026-11-10T17:00:00Z'), // 80 — a single is the max itself
      set('bench', 70, 3, '2026-11-11T17:00:00Z'), // 77
    ])
    expect(est.get('squat')).toEqual({
      one_rm_kg: 117.5, formula: 'epley',
      from: { weight_kg: 110, reps: 2, session_id: 's-2026-11-14T17:00:00Z', date: '2026-11-14T17:00:00Z' },
      alternatives: { brzycki: 113, lombardi: 118, oconner: 115.5 },
    })
    expect(est.get('bench')).toMatchObject({ one_rm_kg: 80, from: { weight_kg: 80, reps: 1 }, alternatives: { brzycki: 80, lombardi: 80, oconner: 80 } })
    expect([...est.keys()].sort()).toEqual(['bench', 'squat'])
  })

  it('sets the formulas do not cover are ignored; the newest of two equal sets is kept', () => {
    const est = estimatesFromSets([set('row', 50, 15, '2026-11-01T10:00:00Z'), set('row', 0, 5, '2026-11-02T10:00:00Z')])
    expect(est.size).toBe(0)
    const tie = estimatesFromSets([set('x', 100, 5, '2026-11-01T10:00:00Z', 'old'), set('x', 100, 5, '2026-11-08T10:00:00Z', 'new')])
    expect(tie.get('x')?.from.session_id).toBe('new')
  })

  it('effective = entered ?? estimated', () => {
    expect(effectiveOneRm(120, 130)).toEqual({ value: 120, source: 'entered' })
    expect(effectiveOneRm(null, 130)).toEqual({ value: 130, source: 'estimated' })
    expect(effectiveOneRm(null, null)).toBeNull()
  })

  it('a suggestion needs both values and at least 2.5 % more in the logs — never one to lower', () => {
    expect(suggestionFor(100, 116.5)).toEqual({ one_rm_kg: 116.5, reason: 'logged_more' })
    expect(suggestionFor(100, 102.5)).toEqual({ one_rm_kg: 102.5, reason: 'logged_more' }) // exactly 2.5 %
    expect(suggestionFor(100, 102)).toBeNull()
    expect(suggestionFor(120, 100)).toBeNull()
    // 1.12.0: nothing approved yet — the estimate is offered, never used by itself
    expect(suggestionFor(null, 100)).toEqual({ one_rm_kg: 100, reason: 'no_max_yet' })
    expect(suggestionFor(100, null)).toBeNull()
  })
})

/** server/ability/metrics.ts — the closed list and the write validation. */
describe('ability metrics', () => {
  it('the closed list, with unit and range for each', () => {
    expect(ABILITY_METRICS).toEqual(['one_rm_kg', 'max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg'])
    expect(PERSON_METRICS).toEqual(['max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg'])
    expect(Object.fromEntries(ABILITY_METRICS.map((m) => [m, [METRIC_SPECS[m].min, METRIC_SPECS[m].max, METRIC_SPECS[m].unit]]))).toEqual({
      one_rm_kg: [1, 1000, 'kg'], max_hr_bpm: [80, 240, 'beats/min'], ftp_w: [30, 700, 'watts'],
      threshold_pace_s_per_km: [120, 900, 's/km'], vo2max: [10, 100, 'ml/kg/min'], body_weight_kg: [20, 300, 'kg'],
    })
  })

  it('a value is a JSON number inside the range, rounded to the metric\'s decimals', () => {
    expect(normalizeMetricValue('max_hr_bpm', 187.6)).toBe(188)
    expect(normalizeMetricValue('body_weight_kg', 81.26)).toBe(81.3)
    expect(normalizeMetricValue('one_rm_kg', 102.555)).toBe(102.56)
    expect([normalizeMetricValue('max_hr_bpm', 79), normalizeMetricValue('max_hr_bpm', 241), normalizeMetricValue('ftp_w', 29), normalizeMetricValue('ftp_w', 701)]).toEqual([null, null, null, null])
    expect([normalizeMetricValue('ftp_w', '250'), normalizeMetricValue('ftp_w', null), normalizeMetricValue('ftp_w', Number.NaN)]).toEqual([null, null, null])
  })

  it('a metric write: value + optional day and note', () => {
    expect(normalizeMetricInput('ftp_w', { value: 250, measured_on: '2026-11-20', note: '  20 min-test  ' })).toEqual({
      ok: true, value: { value: 250, source: 'entered', basis: null, measured_on: '2026-11-20', note: '20 min-test' },
    })
    expect(normalizeMetricInput('ftp_w', { value: 250 })).toEqual({ ok: true, value: { value: 250, source: 'entered', basis: null, measured_on: null, note: null } })
    expect(normalizeMetricInput('ftp_w', {})).toEqual({ ok: false, error: 'invalid_value' })
    expect(normalizeMetricInput('ftp_w', { value: 250, measured_on: '2026-02-30' })).toEqual({ ok: false, error: 'invalid_measured_on' })
    expect(normalizeMetricInput('ftp_w', { value: 250, measured_on: '20 nov' })).toEqual({ ok: false, error: 'invalid_measured_on' })
    expect(normalizeMetricInput('ftp_w', { value: 250, note: 'x'.repeat(281) })).toEqual({ ok: false, error: 'invalid_note' })
  })

  it('an exercise max: the number itself, or a heavy set the server puts through the formula — exactly one of them', () => {
    expect(normalizeExerciseMaxInput({ one_rm_kg: 140 })).toEqual({ ok: true, value: { value: 140, source: 'entered', basis: null, measured_on: null, note: null } })
    expect(normalizeExerciseMaxInput({ from_set: { weight_kg: 100, reps: 5 } })).toEqual({
      ok: true, value: { value: 116.5, source: 'from_set', basis: { weight_kg: 100, reps: 5, formula: 'epley' }, measured_on: null, note: null },
    })
    expect(normalizeExerciseMaxInput({ from_set: { weight_kg: 100, reps: 5, formula: 'brzycki' }, measured_on: '2026-11-12' })).toMatchObject({
      ok: true, value: { value: 112.5, basis: { formula: 'brzycki' }, measured_on: '2026-11-12' },
    })
    expect(normalizeExerciseMaxInput({})).toEqual({ ok: false, error: 'invalid_body' })
    expect(normalizeExerciseMaxInput({ one_rm_kg: 140, from_set: { weight_kg: 100, reps: 5 } })).toEqual({ ok: false, error: 'invalid_body' })
    expect(normalizeExerciseMaxInput({ one_rm_kg: 0 })).toEqual({ ok: false, error: 'invalid_value' })
    expect(normalizeExerciseMaxInput({ one_rm_kg: 1001 })).toEqual({ ok: false, error: 'invalid_value' })
    for (const from_set of [{ weight_kg: 100, reps: 13 }, { weight_kg: 100, reps: 0 }, { weight_kg: 0, reps: 5 }, { weight_kg: 100, reps: 5, formula: 'wathan' }, { weight_kg: 900, reps: 12 }, 'heavy']) {
      expect(normalizeExerciseMaxInput({ from_set }), JSON.stringify(from_set)).toEqual({ ok: false, error: 'invalid_from_set' })
    }
  })
})

/** server/ability/onboarding.ts — what an AI is told about the numbers that are already there. */
describe('onboarding', () => {
  it('a max the logs only estimate is never called the max in use: the AI is told to have it approved and to save it', () => {
    const estimated = { one_rm_kg: 116.5, formula: 'epley' as const, from: { weight_kg: 100, reps: 5, session_id: 's1', date: '2026-11-12T10:00:00Z' }, alternatives: { brzycki: 112.5, lombardi: 117.5, oconner: 112.5 } }
    const abilities: AbilitiesDto = {
      metrics: Object.fromEntries(PERSON_METRICS.map((m) => [m, null])) as AbilitiesDto['metrics'],
      exercises: [{ exercise: { id: 'e1', name: 'Knäböj' }, entered: null, estimated, effective_one_rm_kg: 116.5, in_use_one_rm_kg: null, suggestion: { one_rm_kg: 116.5, reason: 'no_max_yet' } }],
      zones: [],
    }
    const o = buildOnboarding(abilities)
    const strength = o.questions.find((q) => q.id === 'strength')!
    expect(strength).toMatchObject({ answered: false, current: [{ exercise: { id: 'e1' }, one_rm_kg: 116.5, source: 'estimated' }] })
    const tips = strength.tips.join(' ')
    expect(tips).not.toContain('used as it is')
    expect(tips).toContain('It is NOT in use')
    expect(tips).toContain('{ "one_rm_kg": <the number> }')
    expect(o.then.join(' ')).toContain('in_use_one_rm_kg')
    expect(o.then.join(' ')).not.toContain('effective_one_rm_kg')
  })
})
