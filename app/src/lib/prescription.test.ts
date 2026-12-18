import { describe, it, expect, beforeEach } from 'vitest'
import i18n from '../locales'
import type { WorkoutRow } from '@/hooks/useWorkouts'
import { DEFAULT_ZONE, draftFromRow, isExpressible, newDraft, prescriptionFromDraft, rewriteDraft, rowFromDraft, summarizePrescription, summarizeTargets, supersetLabels, validateDraft, zoneOfDraft } from './prescription'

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
    expect(d.sets[0]).toEqual({ value: '5', max: '', load: '80', rpe: '8', rir: '', rest: '' })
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
    d.sets[0] = { value: '120', max: '', load: '', rpe: '7,5', rir: '', rest: '' }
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

  it('a zone reads as its level word; watts and % of FTP as numbers; whole minutes as minutes', () => {
    const zone = (time_s: number, value: number) => ({ time_s, load: { kind: 'zone' as const, value } })
    expect(summarizePrescription({ sets: [zone(600, 1)], rest_s: 0 }, t)).toBe('1 × 10 min @ Mycket lätt · utan vila')
    expect(summarizePrescription({ sets: [zone(240, 4), zone(240, 4), zone(240, 4)], rest_s: 180 }, t)).toBe('3 × 4 min @ Hårt · vila 180 s')
    expect(summarizePrescription({ sets: [{ time_s: 1200, load: { kind: 'watts', value: 200 } }, { time_s: 1200, load: { kind: 'watts', value: 220 } }] }, t)).toBe('2 × 20 min @ 200/220 W')
    expect(summarizePrescription({ sets: [{ time_s: 1200, load: { kind: 'percent_ftp', value: 90 } }, { time_s: 1200, load: { kind: 'percent_ftp', value: 90 } }] }, t)).toBe('2 × 20 min @ 90 % av FTP')
    expect(summarizePrescription({ sets: [{ time_s: 480, load: { kind: 'percent_ftp', value: 95 } }, { time_s: 480, load: { kind: 'percent_ftp', value: 100 } }] }, t)).toBe('2 × 8 min @ 95/100 % av FTP')
    // only whole minutes from two up are minutes
    expect([60, 90, 120, 150].map((time_s) => summarizePrescription({ sets: [{ time_s, load: { kind: 'free' } }] }, t))).toEqual(['1 × 60 s', '1 × 90 s', '1 × 2 min', '1 × 150 s'])
    // a zone outside 1–5 has no word (the server never stores one)
    expect(summarizePrescription({ sets: [zone(300, 9)] }, t)).toBe('1 × 5 min')
  })

  it('a load value is written the way the reader writes numbers: a decimal comma in Swedish, a point in English', async () => {
    const half = { sets: [{ reps: 5, load: { kind: 'percent_rm' as const, value: 82.5 } }, { reps: 5, load: { kind: 'percent_rm' as const, value: 82.5 } }, { reps: 5, load: { kind: 'percent_rm' as const, value: 82.5 } }] }
    const ftp = { sets: [{ time_s: 1200, load: { kind: 'percent_ftp' as const, value: 87.5 } }, { time_s: 1200, load: { kind: 'percent_ftp' as const, value: 87.5 } }] }
    expect(summarizePrescription(half, t)).toBe('3 × 5 @ 82,5 % av 1RM')
    expect(summarizePrescription(ftp, t)).toBe('2 × 20 min @ 87,5 % av FTP')
    expect(summarizePrescription({ sets: [{ reps: 5, load: { kind: 'kg', value: 62.5 } }] }, t)).toBe('1 × 5 @ 62,5 kg')
    expect(summarizePrescription({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 82.5 } }] }, t)).toBe('2 × 5 @ 80/82,5 kg')
    expect(summarizePrescription({ sets: [{ reps: 3, load: { kind: 'rpe', value: 7.5 } }] }, t)).toBe('1 × 3 @ RPE 7,5')
    expect(summarizePrescription({ sets: [{ reps: 8, load: { kind: 'bodyweight' }, rpe: 8.5 }] }, t)).toBe('1 × 8 @ Kroppsvikt · RPE 8,5')
    await i18n.changeLanguage('en')
    expect(summarizePrescription(half, t)).toBe('3 × 5 @ 82.5 % of 1RM')
    expect(summarizePrescription({ sets: [{ reps: 5, load: { kind: 'kg', value: 62.5 } }] }, t)).toBe('1 × 5 @ 62.5 kg')
    // what is saved is a number, whatever it reads as
    expect(rowFromDraft(draftFromRow(row({ prescription: half }))).prescription.sets[0].load.value).toBe(82.5)
  })

  it('sets that repeat as a block are the block and how many times it runs — "5 min lätt, 30 s hårt"', () => {
    const zone = (time_s: number, value: number) => ({ time_s, load: { kind: 'zone' as const, value } })
    const fartlek = { sets: Array.from({ length: 6 }, () => [zone(300, 2), zone(30, 4)]).flat(), rest_s: 0 }
    expect(summarizePrescription(fartlek, t)).toBe('6 × (5 min @ Lätt + 30 s @ Hårt) · utan vila')
    expect(summarizeTargets(fartlek, t)).toBe('6 × (5 min + 30 s)')
    // the same time in two zones is a block too; without a repeat the sets are listed
    expect(summarizePrescription({ sets: [zone(60, 2), zone(60, 5), zone(60, 2), zone(60, 5)] }, t)).toBe('2 × (60 s @ Lätt + 60 s @ Max)')
    expect(summarizePrescription({ sets: [zone(300, 2), zone(30, 4), zone(300, 3)] }, t)).toBe('5 min/30 s/5 min @ Lätt/Hårt/Måttligt')
    expect(summarizePrescription({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 3, load: { kind: 'kg', value: 85 } }, { reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 3, load: { kind: 'kg', value: 85 } }] }, t)).toBe('2 × (5 @ 80 kg + 3 @ 85 kg)')
    expect([summarizeTargets({ sets: [{ reps: 6, load: { kind: 'kg', value: 80 } }, { reps: 6, load: { kind: 'kg', value: 85 } }] }, t), summarizeTargets({ sets: [{ reps: 8, load: { kind: 'free' } }, { reps: 8, load: { kind: 'free' } }, { reps: 6, load: { kind: 'free' } }] }, t), summarizeTargets({ sets: [] }, t)]).toEqual(['2 × 6', '8/8/6', ''])
  })

  it('a zone row round-trips per set, and a zone that was never picked is "Lätt" — the server refuses a zone without a number', () => {
    const d = draftFromRow(row({ prescription: { sets: [{ time_s: 300, load: { kind: 'zone', value: 2 } }, { time_s: 30, load: { kind: 'zone', value: 4 } }], rest_s: 0 } }))
    expect([d.load_kind, d.target_kind, d.uniform]).toEqual(['zone', 'time_s', false])
    expect(d.sets.map((s) => s.load)).toEqual(['2', '4'])
    expect(rowFromDraft(d).prescription).toEqual({ sets: [{ time_s: 300, load: { kind: 'zone', value: 2 } }, { time_s: 30, load: { kind: 'zone', value: 4 } }], rest_s: 0 })
    // switching a kilo row to zone: the kilos are not a zone → the default
    const fresh = newDraft({ id: 'e2', name: 'Löpning', load_type: 'time' })
    fresh.load_kind = 'zone'
    fresh.sets[0] = { value: '600', max: '', load: '80', rpe: '', rir: '', rest: '' }
    expect(prescriptionFromDraft(fresh).sets[0]).toEqual({ time_s: 600, load: { kind: 'zone', value: DEFAULT_ZONE } })
    expect([zoneOfDraft(''), zoneOfDraft('5'), zoneOfDraft('0'), zoneOfDraft('2,5'), zoneOfDraft(' 3 ')]).toEqual([2, 5, 2, 2, 3])
    // watts and % of FTP are typed numbers like kilos
    fresh.load_kind = 'percent_ftp'
    fresh.sets[0].load = '92,5'
    expect(prescriptionFromDraft(fresh).sets[0].load).toEqual({ kind: 'percent_ftp', value: 92.5 })
    fresh.load_kind = 'watts'
    fresh.sets[0].load = ''
    expect(prescriptionFromDraft(fresh).sets[0].load).toEqual({ kind: 'watts' })
  })

  it('a row whose sets mix target or load kinds is kept as stored: never folded onto the first set\'s kinds, sent back untouched', () => {
    // an AI wrote: 20 min at 75 % of max heart rate, 45 s all out, 400 m hard
    const mixed = { sets: [{ time_s: 1200, load: { kind: 'percent_max_hr' as const, value: 75 } }, { time_s: 45, load: { kind: 'zone' as const, value: 5 } }, { distance_m: 400, load: { kind: 'zone' as const, value: 4 } }], rest_s: 60 }
    expect(isExpressible(mixed)).toBe(false)
    const d = draftFromRow(row({ prescription: mixed }))
    expect(d.raw).toBe(mixed)
    expect(validateDraft(d)).toBeNull()
    expect(rowFromDraft(d).prescription).toBe(mixed)
    expect(rowFromDraft({ ...d, superset_group: 'B' })).toEqual({ id: 'r1', exercise_id: 'e1', superset_group: 'B', prescription: mixed })
    expect(summarizePrescription(prescriptionFromDraft(d), t)).toBe('20 min/45 s/400 m @ 75 % av maxpuls/Max/Hårt · vila 60 s')

    // one kind of target, two kinds of load (easy, then % of FTP): not three easy sets
    const zoneThenFtp = { sets: [{ time_s: 600, load: { kind: 'zone' as const, value: 2 } }, { time_s: 1200, load: { kind: 'percent_ftp' as const, value: 90 } }] }
    expect(rowFromDraft(draftFromRow(row({ prescription: zoneThenFtp }))).prescription).toBe(zoneThenFtp)
    // a top set by RPE with a back-off set in percent: used to be saved as "RPE 85" and refused
    const topSet = { sets: [{ reps: 5, load: { kind: 'rpe' as const, value: 8 } }, { reps: 5, load: { kind: 'percent_top_set' as const, value: 85 } }] }
    expect(rowFromDraft(draftFromRow(row({ prescription: topSet }))).prescription).toBe(topSet)
    // the row has ONE rm_reps and ONE free text: sets that differ there are not expressible either
    expect(isExpressible({ sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80, rm_reps: 1 } }, { reps: 5, load: { kind: 'percent_rm', value: 80, rm_reps: 3 } }] })).toBe(false)
    expect(isExpressible({ sets: [{ reps: 5, load: { kind: 'free', text: 'lätt' } }, { reps: 5, load: { kind: 'free', text: 'tungt' } }] })).toBe(false)
    // same kinds, different values: the builder's own "varied" row
    expect(isExpressible({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 3, load: { kind: 'kg', value: 90 } }] })).toBe(true)
    expect(draftFromRow(row({})).raw).toBeUndefined()

    // starting over: every set becomes the first one, in the editor's own model
    const again = rewriteDraft(d)
    expect(again.raw).toBeUndefined()
    expect(rowFromDraft(again).prescription).toEqual({ sets: [1, 2, 3].map(() => ({ time_s: 1200, load: { kind: 'percent_max_hr', value: 75 } })), rest_s: 60 })
  })

  describe('per-set rest (spec 2026-12-18 §9) — an API-written rest after a set survives every builder save', () => {
    const zone = (time_s: number, value: number, rest_s?: number) => ({ time_s, load: { kind: 'zone' as const, value }, ...(rest_s === undefined ? {} : { rest_s }) })

    it('a uniform per-set rest round-trips', () => {
      const p = { sets: [1, 2, 3, 4].map(() => zone(240, 4, 180)) }
      const d = draftFromRow(row({ prescription: p }))
      expect(d.uniform).toBe(true)
      expect(d.sets[0].rest).toBe('180')
      expect(d.raw).toBeUndefined()
      expect(rowFromDraft(d).prescription).toEqual(p)
    })

    it('varied per-set rests with a row rest round-trip, and the row is varied', () => {
      const p = { sets: [{ reps: 5, load: { kind: 'kg' as const, value: 80 }, rest_s: 120 }, { reps: 5, load: { kind: 'kg' as const, value: 80 }, rest_s: 120 }, { reps: 5, load: { kind: 'kg' as const, value: 80 }, rest_s: 180 }], rest_s: 90 }
      const d = draftFromRow(row({ prescription: p }))
      expect(d.uniform).toBe(false)
      expect(rowFromDraft(d).prescription).toEqual(p)
    })

    it('zone intervals "5 min easy / 30 s hard" × 6 with rest 0 on every set round-trip — expressible, varied, not raw', () => {
      const p = { sets: Array.from({ length: 6 }, () => [zone(300, 2, 0), zone(30, 4, 0)]).flat() }
      const d = draftFromRow(row({ prescription: p }))
      expect(d.raw).toBeUndefined()
      expect(d.uniform).toBe(false)
      expect(rowFromDraft(d).prescription).toEqual(p)
    })

    it('editing one set of a varied row keeps every rest', () => {
      const p = { sets: [{ reps: 5, load: { kind: 'kg' as const, value: 80 }, rest_s: 120 }, { reps: 5, load: { kind: 'kg' as const, value: 80 }, rest_s: 120 }, { reps: 5, load: { kind: 'kg' as const, value: 80 }, rest_s: 180 }], rest_s: 90 }
      const d = draftFromRow(row({ prescription: p }))
      const edited = { ...d, sets: d.sets.map((s, i) => (i === 0 ? { ...s, value: '6' } : s)) }
      const out = rowFromDraft(edited).prescription
      expect(out.sets.map((s) => s.rest_s)).toEqual([120, 120, 180])
      expect(out.sets[0].reps).toBe(6)
      expect(out.rest_s).toBe(90)
    })

    it('validateDraft refuses a rest that is not 0–1800 seconds, per set and per row', () => {
      const d = newDraft({ id: 'e1', name: 'Knäböj', load_type: 'weight' })
      d.sets[0].value = '5'
      expect(validateDraft(d)).toBeNull()
      for (const bad of ['1801', 'x']) expect(validateDraft({ ...d, sets: [{ ...d.sets[0], rest: bad }] })).toBe('restInvalid')
      expect(validateDraft({ ...d, rest_s: '2000' })).toBe('restInvalid')
      for (const ok of ['', '0']) {
        expect(validateDraft({ ...d, sets: [{ ...d.sets[0], rest: ok }] })).toBeNull()
        expect(validateDraft({ ...d, rest_s: ok })).toBeNull()
      }
    })
  })

  it('supersetLabels numbers rows within a group in list order', () => {
    expect(supersetLabels([null, 'a', 'B', 'A', '', 'b'])).toEqual([null, 'A1', 'B1', 'A2', null, 'B2'])
    // a group typed with a digit at the end gets a separator: "A2" row 1 is "A2-1", never "A21"
    expect(supersetLabels(['A2', 'A2', 'AA', 'AA'])).toEqual(['A2-1', 'A2-2', 'AA1', 'AA2'])
  })
})
