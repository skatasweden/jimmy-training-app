import { describe, it, expect } from 'vitest'
import { LOAD_KINDS, normalizePrescription, PRESCRIPTION_LIMITS } from '../../server/workout/prescription'

/** server/workout/prescription.ts — the ONE prescription validator (slice 4). */
describe('prescription schema', () => {
  it('load kinds are the freerider set from DOMAIN-MODEL §6', () => {
    expect(LOAD_KINDS).toEqual(['kg', 'percent_rm', 'percent_top_set', 'rpe', 'rir', 'bodyweight', 'percent_max_hr', 'free'])
  })

  it('normalises a classic strength prescription and drops unknown keys', () => {
    const r = normalizePrescription({
      sets: [{ reps: 5, load: { kind: 'kg', value: 100.456, junk: 1 }, rest_s: 120, evil: true }],
      rest_s: 90, tempo: ' 3-1-1-0 ', notes: '  Djupt.  ', hacked: 'x',
    })
    expect(r).toEqual({ ok: true, value: { sets: [{ reps: 5, load: { kind: 'kg', value: 100.46 }, rest_s: 120 }], rest_s: 90, tempo: '3-1-1-0', notes: 'Djupt.' } })
  })

  it('exactly one target per set: reps | reps_range | time_s | distance_m', () => {
    expect(normalizePrescription({ sets: [{ load: { kind: 'kg' } }] })).toEqual({ ok: false, error: 'invalid_set_target' })
    expect(normalizePrescription({ sets: [{ reps: 5, time_s: 30, load: { kind: 'kg' } }] })).toEqual({ ok: false, error: 'invalid_set_target' })
    expect(normalizePrescription({ sets: [{ reps_range: { min: 8, max: 6 }, load: { kind: 'kg' } }] })).toEqual({ ok: false, error: 'invalid_set_target' })
    expect(normalizePrescription({ sets: [{ reps: '5', load: { kind: 'kg' } }] })).toEqual({ ok: false, error: 'invalid_set_target' })
    expect(normalizePrescription({ sets: [{ reps: 0, load: { kind: 'kg' } }] })).toEqual({ ok: false, error: 'invalid_set_target' })
    const ok = normalizePrescription({ sets: [
      { reps_range: { min: 6, max: 8 }, load: { kind: 'rir', value: 2 } },
      { time_s: 30, load: { kind: 'percent_max_hr', value: 90 } },
      { distance_m: 1000, load: { kind: 'bodyweight' } },
    ] })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.sets[0]).toEqual({ reps_range: { min: 6, max: 8 }, load: { kind: 'rir', value: 2 } })
      expect(ok.value.sets[1]).toEqual({ time_s: 30, load: { kind: 'percent_max_hr', value: 90 } })
      expect(ok.value.sets[2]).toEqual({ distance_m: 1000, load: { kind: 'bodyweight' } })
    }
  })

  it('load kinds: percent_rm defaults rm_reps=1 and keeps 3; free keeps trimmed text; bodyweight has no value; a missing load is free', () => {
    const r = normalizePrescription({ sets: [
      { reps: 2, load: { kind: 'percent_rm', value: 85 } },
      { reps: 2, load: { kind: 'percent_rm', value: 87, rm_reps: 3 } },
      { reps: 10, load: { kind: 'free', text: '  tungt  ' } },
      { reps: 10, load: { kind: 'bodyweight', value: 40 } },
      { reps: 10 },
      { reps: 8, load: { kind: 'percent_top_set', value: 75 } },
    ] })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.sets[0].load).toEqual({ kind: 'percent_rm', value: 85, rm_reps: 1 })
      expect(r.value.sets[1].load).toEqual({ kind: 'percent_rm', value: 87, rm_reps: 3 })
      expect(r.value.sets[2].load).toEqual({ kind: 'free', text: 'tungt' })
      expect(r.value.sets[3].load).toEqual({ kind: 'bodyweight' })
      expect(r.value.sets[4].load).toEqual({ kind: 'free' })
      expect(r.value.sets[5].load).toEqual({ kind: 'percent_top_set', value: 75 })
    }
    expect(normalizePrescription({ sets: [{ reps: 2, load: { kind: 'nope' } }] })).toEqual({ ok: false, error: 'invalid_load' })
    expect(normalizePrescription({ sets: [{ reps: 2, load: { kind: 'kg', value: -1 } }] })).toEqual({ ok: false, error: 'invalid_load' })
    expect(normalizePrescription({ sets: [{ reps: 2, load: { kind: 'kg', value: PRESCRIPTION_LIMITS.kgMax + 1 } }] })).toEqual({ ok: false, error: 'invalid_load' })
    expect(normalizePrescription({ sets: [{ reps: 2, load: { kind: 'percent_rm', value: 80, rm_reps: 0 } }] })).toEqual({ ok: false, error: 'invalid_load' })
    expect(normalizePrescription({ sets: [{ reps: 2, load: { kind: 'rpe', value: 8.3 } }] })).toEqual({ ok: false, error: 'invalid_load' })
    expect(normalizePrescription({ sets: [{ reps: 2, load: { kind: 'free', text: 'x'.repeat(81) } }] })).toEqual({ ok: false, error: 'invalid_load' })
    expect(normalizePrescription({ sets: [{ reps: 2, load: 'kg' }] })).toEqual({ ok: false, error: 'invalid_load' })
  })

  it('RPE in halves, RIR integers, rest within cap — per set and per prescription', () => {
    const ok = normalizePrescription({ sets: [{ reps: 6, load: { kind: 'kg', value: 60 }, rpe: 8.5, rir: 1, rest_s: 0 }], rest_s: 1800 })
    expect(ok.ok).toBe(true)
    expect(normalizePrescription({ sets: [{ reps: 6, load: { kind: 'kg' }, rpe: 8.25 }] })).toEqual({ ok: false, error: 'invalid_rpe' })
    expect(normalizePrescription({ sets: [{ reps: 6, load: { kind: 'kg' }, rpe: 11 }] })).toEqual({ ok: false, error: 'invalid_rpe' })
    expect(normalizePrescription({ sets: [{ reps: 6, load: { kind: 'kg' }, rir: 1.5 }] })).toEqual({ ok: false, error: 'invalid_rir' })
    expect(normalizePrescription({ sets: [{ reps: 6, load: { kind: 'kg' }, rest_s: 1801 }] })).toEqual({ ok: false, error: 'invalid_rest' })
    expect(normalizePrescription({ sets: [{ reps: 6, load: { kind: 'kg' } }], rest_s: -1 })).toEqual({ ok: false, error: 'invalid_rest' })
  })

  it('sets: required, 1..50; tempo regex; notes cap', () => {
    expect(normalizePrescription(null)).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizePrescription({})).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizePrescription({ sets: [] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizePrescription({ sets: Array.from({ length: 51 }, () => ({ reps: 1, load: { kind: 'kg' } })) })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizePrescription({ sets: [{ reps: 1, load: { kind: 'kg' } }], tempo: '3 sec down' })).toEqual({ ok: false, error: 'invalid_tempo' })
    expect(normalizePrescription({ sets: [{ reps: 1, load: { kind: 'kg' } }], tempo: '' }).ok).toBe(true)
    expect(normalizePrescription({ sets: [{ reps: 1, load: { kind: 'kg' } }], notes: 'x'.repeat(1001) })).toEqual({ ok: false, error: 'invalid_notes' })
    const fifty = normalizePrescription({ sets: Array.from({ length: 50 }, () => ({ reps: 1, load: { kind: 'kg' } })) })
    expect(fifty.ok).toBe(true)
  })
})
