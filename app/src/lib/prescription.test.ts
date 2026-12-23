import { describe, it, expect, beforeEach } from 'vitest'
import i18n from '../locales'
import type { Prescription, SetTarget, WorkoutRow } from '@/hooks/useWorkouts'
import { DEFAULT_ZONE, draftFromRow, draftProblem, isExpressible, newDraft, prescriptionFromDraft, rewriteDraft, rowFromDraft, sameRest, summarizePrescription, summarizeTargets, supersetLabels, validateDraft, withSetCount, zoneOfDraft, type RowDraft, type SetDraft } from './prescription'

const t = (k: string, o?: Record<string, unknown>) => String(i18n.t(k, o as never))

const row = (over: Partial<WorkoutRow>): WorkoutRow => ({
  id: 'r1', position: 0, exercise_id: 'e1', superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] },
  exercise: { id: 'e1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat', deleted: false },
  ...over,
})

describe('prescription helpers (slice 4)', () => {
  it('a note and a load in words keep their translations through the builder, and are said in the chosen language', async () => {
    const prescription = { sets: [{ reps: 5, load: { kind: 'free' as const, text: 'tungt', text_translations: { fi: 'raskas' } } }], notes: 'Varannan arm.', notes_translations: { en: 'Alternate arms.' } }
    const d = draftFromRow(row({ prescription }))
    expect(d.raw).toBeUndefined()
    expect(prescriptionFromDraft(d)).toEqual(prescription)
    // the editor clears a translation together with a changed original
    expect(prescriptionFromDraft({ ...d, notes: 'Byt arm.', notes_translations: undefined })).toEqual({ sets: prescription.sets, notes: 'Byt arm.' })
    const before = i18n.language
    await i18n.changeLanguage('fi')
    expect(summarizePrescription(prescription, (k) => k)).toContain('raskas')
    await i18n.changeLanguage(before)
  })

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
    fresh.sets[0] = { value: '600', max: '', load: '80', rpe: '', rir: '' }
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

  it('supersetLabels numbers rows within a group in list order; a letter on one row alone is no superset', () => {
    expect(supersetLabels([null, 'a', 'B', 'A', '', 'b'])).toEqual([null, 'A1', 'B1', 'A2', null, 'B2'])
    expect(supersetLabels(['A1', 'A2', 'C'])).toEqual([null, null, null])
  })
})

describe('a rest of its own on a set (written through the API or in the editor)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })
  const heavy = (rests: Array<number | undefined>, rest_s?: number): Prescription => ({
    sets: rests.map((r) => ({ reps: 3, load: { kind: 'percent_rm', value: 80, rm_reps: 1 }, ...(r === undefined ? {} : { rest_s: r }) })), ...(rest_s === undefined ? {} : { rest_s }),
  })
  const saved = (p: Prescription) => rowFromDraft(draftFromRow(row({ prescription: p }))).prescription

  it('survives the editor untouched, in every shape it can be written', () => {
    for (const p of [heavy([180, 300, 180]), heavy([180, 180, 180]), heavy([180, 300, undefined]), heavy([undefined, 300, undefined], 60), heavy([0, 0, 0, 0], 90), heavy([60, 60], 60)]) expect(saved(p)).toEqual(p)
    // also on a row the editor cannot express: the same object, not a copy
    const mixed: Prescription = { sets: [{ time_s: 60, load: { kind: 'zone', value: 2 }, rest_s: 30 }, { distance_m: 400, load: { kind: 'zone', value: 4 }, rest_s: 90 }] }
    expect(saved(mixed)).toBe(mixed)
    // it says nothing about the sets: 3 × 3 @ 80 % is still one line for all of them
    expect(draftFromRow(row({ prescription: heavy([180, 300, 180]) })).uniform).toBe(true)
  })

  it('one value for all replaces the sets\' own; the row keeps its targets, also when they are mixed', () => {
    const d = draftFromRow(row({ prescription: heavy([180, 300, 180]) }))
    expect([d.rests_varied, sameRest(d)]).toEqual([true, '180'])
    expect(prescriptionFromDraft({ ...d, rest_s: '90', set_rests: undefined, rests_varied: undefined })).toEqual(heavy([undefined, undefined, undefined], 90))
    expect([sameRest(draftFromRow(row({ prescription: heavy([45, 45]) }))), draftFromRow(row({ prescription: heavy([45, 45]) })).rests_varied]).toEqual(['45', undefined])
    const mixed: Prescription = { sets: [{ time_s: 60, load: { kind: 'zone', value: 2 }, rest_s: 30 }, { distance_m: 400, load: { kind: 'zone', value: 4 } }], notes: 'Lugnt.' }
    expect(prescriptionFromDraft({ ...draftFromRow(row({ prescription: mixed })), rest_s: '45', set_rests: undefined })).toEqual({ sets: [{ time_s: 60, load: { kind: 'zone', value: 2 } }, { distance_m: 400, load: { kind: 'zone', value: 4 } }], notes: 'Lugnt.', rest_s: 45 })
  })

  it('is what the summary says — not the row\'s value, and never silence', () => {
    const summary = (p: Prescription) => summarizePrescription(p, t).split(' · ').slice(1).join(' · ')
    expect(summary(heavy([180, 180, 180], 60))).toBe('vila 180 s')
    expect(summary(heavy([60, 120, 180]))).toBe('vila 60/120/180 s')
    expect(summary(heavy([180, 300, undefined]))).toBe('vila 180/300 s')
    expect(summary(heavy([undefined, 300, undefined], 60))).toBe('vila 60/300/60 s')
    expect(summary(heavy([0, 0, undefined]))).toBe('utan vila')
    expect(summary(heavy([undefined, undefined]))).toBe('')
    expect(summary(heavy([60, undefined, 60, 60]))).toBe('vila 60/–/60/60 s')
    // the rests that are really played, when the caller knows them (the last set of the workout has none)
    expect(summarizePrescription(heavy([undefined, 300, undefined], 60), t, [60, 300, null])).toBe('3 × 3 @ 80 % av 1RM · vila 60/300 s')
    expect(summarizePrescription(heavy([undefined], 60), t, [null])).toBe('1 × 3 @ 80 % av 1RM')
    // a block that repeats says its rests once
    const zone = (time_s: number, value: number, rest_s: number) => ({ time_s, load: { kind: 'zone' as const, value }, rest_s })
    expect(summarizePrescription({ sets: [zone(300, 2, 0), zone(30, 4, 60), zone(300, 2, 0), zone(30, 4, 60)] }, t)).toBe('2 × (5 min @ Lätt + 30 s @ Hårt) · vila 0/60 s')
  })
})

describe('RPE and RIR on some of the sets', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })
  const five = (over: Array<Partial<SetTarget>>): Prescription => ({ sets: over.map((o) => ({ reps: 5, load: { kind: 'kg', value: 80 }, ...o })) })

  it('says which set it belongs to', () => {
    expect(summarizePrescription(five([{}, {}, { rpe: 10 }]), t)).toBe('3 × 5 @ 80 kg · RPE –/–/10')
    expect(summarizePrescription(five([{}, { rir: 2 }, { rir: 0 }]), t)).toBe('3 × 5 @ 80 kg · RIR –/2/0')
    expect(summarizePrescription(five([{ rpe: 8.5 }, { rpe: 8.5 }]), t)).toBe('2 × 5 @ 80 kg · RPE 8,5')
  })
})

describe('what the server refuses is said before it is sent', () => {
  const base = () => {
    const d = draftFromRow(row({ prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 85 } }], rest_s: 60 } }))
    return { ...d, sets: d.sets.map((s) => ({ ...s })) }
  }
  const withSet = (over: Partial<SetDraft>, row: Partial<RowDraft> = {}) => { const d = { ...base(), ...row }; d.sets[1] = { ...d.sets[1], ...over }; return draftProblem(d) }

  it('each value has its own word, and the set it is in', () => {
    expect(draftProblem(base())).toBeNull()
    expect(draftProblem({ ...base(), tempo: '3 1 1 0' })).toEqual({ key: 'tempoInvalid' })
    expect(draftProblem({ ...base(), tempo: 'långsamt' })).toEqual({ key: 'tempoInvalid' })
    expect(draftProblem({ ...base(), tempo: '3-1-X-0' })).toBeNull()
    expect(draftProblem({ ...base(), rest_s: '2400' })).toEqual({ key: 'restInvalid' })
    expect(draftProblem({ ...base(), rest_s: '1 min' })).toEqual({ key: 'restInvalid' })
    expect(draftProblem({ ...base(), rests_varied: true, set_rests: ['', '1801'] })).toEqual({ key: 'restInvalid', set: 1 })
    expect(withSet({ rpe: '7,3' })).toEqual({ key: 'rpeInvalid', set: 1 })
    expect(withSet({ rpe: '7,5' })).toBeNull()
    expect(withSet({ rir: '11' })).toEqual({ key: 'rirInvalid', set: 1 })
    expect(withSet({ value: '1200' })).toEqual({ key: 'targetTooHigh', set: 1 })
    expect(withSet({ value: '1200' }, { target_kind: 'time_s' })).toBeNull()
    expect(withSet({ load: '80' }, { load_kind: 'rpe' })?.key).toBe('loadInvalid')
    expect(withSet({ load: '1001' })).toEqual({ key: 'loadInvalid', set: 1 })
    expect(withSet({ load: '80kg' })).toEqual({ key: 'loadInvalid', set: 1 })
    expect(withSet({ load: '0' }, { load_kind: 'watts' })).toEqual({ key: 'loadInvalid', set: 1 })
    expect(draftProblem({ ...base(), load_kind: 'percent_rm', rm_reps: '21' })).toEqual({ key: 'rmInvalid' })
    expect(validateDraft({ ...base(), tempo: '3 1 1 0' })).toBe('tempoInvalid')
  })

  it('a row the editor cannot express is only asked about its rest', () => {
    const mixed = draftFromRow(row({ prescription: { sets: [{ time_s: 60, load: { kind: 'zone', value: 2 } }, { distance_m: 400, load: { kind: 'zone', value: 4 } }] } }))
    expect(draftProblem(mixed)).toBeNull()
    expect(draftProblem({ ...mixed, rest_s: '9999' })).toEqual({ key: 'restInvalid' })
  })

  it('every word is written', () => {
    for (const k of ['targetTooHigh', 'loadInvalid', 'rmInvalid', 'rpeInvalid', 'rirInvalid', 'restInvalid', 'tempoInvalid']) expect(t(`workouts:errors.${k}`)).not.toContain('errors.')
  })
})

describe('the number of sets', () => {
  it('going down and up again keeps what the sets held; a new set is like the last one', () => {
    const d = draftFromRow(row({ prescription: { sets: [[8, 60], [6, 70], [4, 80], [2, 90]].map(([reps, value]) => ({ reps, load: { kind: 'kg' as const, value } })), rest_s: 60 } }))
    const typed = withSetCount(withSetCount(d, 0), 5)
    expect(rowFromDraft(typed).prescription.sets.map((s) => [s.reps, s.load.value])).toEqual([[8, 60], [6, 70], [4, 80], [2, 90], [2, 90]])
    expect(rowFromDraft(withSetCount(d, 2)).prescription.sets).toHaveLength(2)
    const rests = draftFromRow(row({ prescription: { sets: [60, 300].map((rest_s) => ({ reps: 3, load: { kind: 'free' as const }, rest_s })) } }))
    expect(rowFromDraft(withSetCount(rests, 3)).prescription.sets.map((s) => s.rest_s)).toEqual([60, 300, 300])
  })
})
