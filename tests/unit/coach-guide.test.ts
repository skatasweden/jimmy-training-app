import { describe, it, expect } from 'vitest'
import type { EffectiveAbilities } from '../../server/ability/metrics'
import { abilityNeeds, guidesOfRow, loggedSetsByRow, needsNothing, roundToPlate } from '../../server/coach/guide'
import { buildCoachScript, COACH_WARNINGS, type CoachRow } from '../../server/coach/script'

const SQUAT = 'ex-squat'
const RUN = 'ex-run'
const row = (position: number, exercise_id: string, sets: unknown[], extra: Partial<CoachRow> = {}): CoachRow => ({
  position, exercise_id, exercise: { name: exercise_id, load_type: 'weight', movement_pattern: 'other' }, superset_group: null,
  prescription: { sets, rest_s: 60 } as never, ...extra,
})
const pct = (reps: number, value: number, rm_reps?: number) => ({ reps, load: { kind: 'percent_rm', value, ...(rm_reps ? { rm_reps } : {}) } })
const zone = (time_s: number, value: number) => ({ time_s, load: { kind: 'zone', value } })
const ALL: EffectiveAbilities = { max_hr_bpm: 190, ftp_w: 250, threshold_pace_s_per_km: 250, one_rm_kg: { [SQUAT]: { value: 120, source: 'entered' } } }
const NONE = { zone: null, level: null, kg: null, watts: null, bpm: null, pace_s_per_km: null, rpe: null }
const done = (set_number: number, weight_kg: number, exercise_id = SQUAT) => ({ exercise_id, set_number, outcome: 'done', weight_kg })

/** server/coach/guide.ts — a relative ask in the person's own numbers. */
describe('coach guide', () => {
  it('percent_rm → kilos from the exercise\'s 1RM, rounded to 2.5 kg; nothing without the 1RM', () => {
    expect(roundToPlate(96)).toBe(95)
    expect(roundToPlate(96.3)).toBe(97.5)
    const r = row(0, SQUAT, [pct(5, 80), pct(5, 82), pct(3, 72.9)])
    expect(guidesOfRow(r, ALL)).toEqual([
      { ...NONE, kg: 95, from: { one_rm_kg: { value: 120, source: 'entered' } } }, // 96 → 95
      { ...NONE, kg: 97.5, from: { one_rm_kg: { value: 120, source: 'entered' } } }, // 98.4 → 97.5
      { ...NONE, kg: 87.5, from: { one_rm_kg: { value: 120, source: 'entered' } } }, // 87.48 → 87.5
    ])
    expect(guidesOfRow(r, {})).toEqual([null, null, null])
    expect(guidesOfRow(r, null)).toEqual([null, null, null])
    expect(guidesOfRow(r, { one_rm_kg: { other: { value: 100, source: 'entered' } } })).toEqual([null, null, null])
    expect(guidesOfRow(row(0, SQUAT, [{ reps: 5, load: { kind: 'percent_rm' } }]), ALL)).toEqual([null]) // no percentage given
  })

  it('an estimated 1RM is used the same way and says where it came from; "% of 3RM" goes through Epley turned around', () => {
    const est: EffectiveAbilities = { one_rm_kg: { [SQUAT]: { value: 110, source: 'estimated' } } }
    expect(guidesOfRow(row(0, SQUAT, [pct(5, 80)]), est)).toEqual([{ ...NONE, kg: 87.5, from: { one_rm_kg: { value: 110, source: 'estimated' } } }]) // 88 → 87.5
    expect(guidesOfRow(row(0, SQUAT, [pct(3, 90, 3)]), est)[0]?.kg).toBe(90) // 3RM of 110 = 100 → 90
    expect(guidesOfRow(row(0, SQUAT, [pct(15, 90, 15)]), est)).toEqual([null]) // no formula covers a 15RM
  })

  it('percent_top_set → a share of the row\'s heaviest resolved set (a kg load or a resolved percent_rm)', () => {
    const backoff = (value: number) => ({ reps: 8, load: { kind: 'percent_top_set', value } })
    expect(guidesOfRow(row(0, SQUAT, [{ reps: 3, load: { kind: 'kg', value: 100 } }, backoff(90), backoff(80)]), {}).map((g) => g?.kg ?? null)).toEqual([null, 90, 80])
    const viaRm = guidesOfRow(row(0, SQUAT, [pct(3, 90), backoff(85)]), ALL)
    expect(viaRm[0]?.kg).toBe(107.5) // 108 → 107.5
    expect(viaRm[1]).toEqual({ ...NONE, kg: 92.5, from: { top_set_kg: { value: 107.5, source: 'prescribed' }, one_rm_kg: { value: 120, source: 'entered' } } }) // 91.4 → 92.5
    // an RPE top set has no kilos until it is lifted …
    const rpeTop = row(0, SQUAT, [{ reps: 3, load: { kind: 'rpe', value: 8 } }, backoff(90)])
    expect(guidesOfRow(rpeTop, ALL)).toEqual([null, null])
    // … then the back-off is a share of what was logged
    expect(guidesOfRow(rpeTop, ALL, [done(1, 102.5)])[1]).toEqual({ ...NONE, kg: 92.5, from: { top_set_kg: { value: 102.5, source: 'logged' } } }) // 92.25 → 92.5
  })

  it('percent_top_set in a session: each set counts as lifted when it is logged, as planned until then', () => {
    const backoff = (value: number) => ({ reps: 8, load: { kind: 'percent_top_set', value } })
    const kg = (reps: number, value: number) => ({ reps, load: { kind: 'kg', value } })
    const r = row(0, SQUAT, [kg(5, 60), kg(3, 100), backoff(80), backoff(80)]) // warm-up, top set, two back-off sets
    const kgs = (logged: Parameters<typeof guidesOfRow>[2]) => guidesOfRow(r, {}, logged).map((g) => g?.kg ?? null)
    expect(kgs([])).toEqual([null, null, 80, 80])
    // the warm-up is lifted, the top set is still to come → the plan's top set stands
    expect(kgs([done(1, 60)])).toEqual([null, null, 80, 80])
    expect(guidesOfRow(r, {}, [done(1, 60)])[2]?.from).toEqual({ top_set_kg: { value: 100, source: 'prescribed' } })
    // the top set skipped, or logged without kilos → still the plan
    expect(kgs([done(1, 60), { exercise_id: SQUAT, set_number: 2, outcome: 'skipped', weight_kg: null }])).toEqual([null, null, 80, 80])
    expect(kgs([done(1, 60), { exercise_id: SQUAT, set_number: 2, outcome: 'adjusted', weight_kg: null }])).toEqual([null, null, 80, 80])
    // the top set lifted lighter or heavier than planned → the back-off follows what was lifted
    expect(kgs([done(1, 60), done(2, 90)])).toEqual([null, null, 72.5, 72.5]) // 72 → 72.5
    expect(guidesOfRow(r, {}, [done(1, 60), done(2, 90)])[3]?.from).toEqual({ top_set_kg: { value: 90, source: 'logged' } })
    expect(kgs([done(2, 110)])).toEqual([null, null, 87.5, 87.5]) // 88 → 87.5
    // a logged back-off set never becomes the top set; an extra set beyond the plan can
    expect(kgs([done(3, 150)])).toEqual([null, null, 80, 80])
    expect(kgs([done(5, 120)])).toEqual([null, null, 95, 95]) // 96 → 95
    // a planned top set resolved from the 1RM stands until it is lifted
    const viaRm = row(0, SQUAT, [kg(5, 60), pct(3, 90), backoff(85)])
    expect(guidesOfRow(viaRm, ALL, [done(1, 60)])[2]).toEqual({ ...NONE, kg: 92.5, from: { top_set_kg: { value: 107.5, source: 'prescribed' }, one_rm_kg: { value: 120, source: 'entered' } } })
  })

  it('a warm-up never stands in for a top set without kilos: the back-off waits until the top set is lifted', () => {
    const kg = (reps: number, value: number) => ({ reps, load: { kind: 'kg', value } })
    const rpe = { reps: 3, load: { kind: 'rpe', value: 8 } }
    const backoff = (value: number) => ({ reps: 5, load: { kind: 'percent_top_set', value } })
    const unticked = (set_number: number, outcome: string) => ({ exercise_id: SQUAT, set_number, outcome, weight_kg: null })
    const kgs = (sets: unknown[], logged: Parameters<typeof guidesOfRow>[2] = [], a: EffectiveAbilities = {}) => guidesOfRow(row(0, SQUAT, sets), a, logged).map((g) => g?.kg ?? null)
    const topped = [kg(5, 60), rpe, backoff(85)]
    expect(kgs(topped)).toEqual([null, null, null])
    expect(kgs(topped, [done(1, 60)])).toEqual([null, null, null])
    // ticked without kilos, or skipped: nobody knows what the top set was
    expect(kgs(topped, [done(1, 60), unticked(2, 'done')])).toEqual([null, null, null])
    expect(kgs(topped, [done(1, 60), unticked(2, 'skipped')])).toEqual([null, null, null])
    expect(kgs(topped, [done(1, 60), done(2, 100)])).toEqual([null, null, 85])
    // 50 % / 85 % of 1RM without a saved max, the warm-up logged; with the max the plan stands
    const ofMax = [pct(5, 50), pct(3, 85), backoff(85)]
    expect(kgs(ofMax, [done(1, 60)])).toEqual([null, null, null])
    expect(kgs(ofMax, [done(1, 60)], ALL)).toEqual([60, 102.5, 87.5])
    // a set without kilos BEFORE the heaviest known one, after the back-off, or with the body alone takes nothing away
    expect(kgs([{ reps: 10, load: { kind: 'free', text: 'lätt' } }, kg(3, 100), backoff(80)])).toEqual([null, null, 80])
    expect(kgs([kg(3, 100), backoff(80), rpe])).toEqual([null, 80, null])
    expect(kgs([kg(3, 100), { reps: 10, load: { kind: 'bodyweight' } }, backoff(80), backoff(70)])).toEqual([null, null, 80, 70])
  })

  it('a swapped exercise: what was lifted, or planned in kilos, in the old one is no top set for the new one', () => {
    const backoff = { reps: 8, load: { kind: 'percent_top_set', value: 85 } }
    const GOBLET = 'ex-goblet'
    const swapped = (sets: unknown[]) => ({ ...row(0, GOBLET, sets), swapped_from: { id: SQUAT, name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' } })
    const top = swapped([{ reps: 3, load: { kind: 'rpe', value: 8 } }, backoff])
    expect(guidesOfRow(top, {}, [done(1, 100)])).toEqual([null, null]) // 100 kg was the back squat
    expect(guidesOfRow(top, {}, [done(1, 30, GOBLET)])[1]).toMatchObject({ kg: 25, from: { top_set_kg: { value: 30, source: 'logged' } } })
    const planned = swapped([{ reps: 3, load: { kind: 'kg', value: 100 } }, backoff])
    expect(guidesOfRow(planned, {})).toEqual([null, null])
    expect(guidesOfRow(planned, {}, [done(1, 30, GOBLET)])[1]?.kg).toBe(25)
  })

  it('a lighter start says so on every guide worked out from the lowered max', () => {
    const lowered: EffectiveAbilities = { one_rm_kg: { [SQUAT]: { value: 100, source: 'entered', lighter_start: true } } }
    const guides = guidesOfRow(row(0, SQUAT, [pct(3, 80), { reps: 8, load: { kind: 'percent_top_set', value: 90 } }]), lowered)
    expect(guides.map((g) => [g?.kg, g?.from.one_rm_kg])).toEqual([[80, { value: 100, source: 'entered', lighter_start: true }], [72.5, { value: 100, source: 'entered', lighter_start: true }]])
  })

  it('loggedSetsByRow: the logs of a session grouped per row position', () => {
    const log = (position: number, set_number: number, weight_kg: number | null) => ({ position, exercise_id: SQUAT, set_number, outcome: 'done', weight_kg })
    const by = loggedSetsByRow([log(0, 1, 100), log(1, 1, null), log(0, 2, 90)])
    expect(by.get(0)?.map((l) => l.set_number)).toEqual([1, 2])
    expect(by.get(1)?.length).toBe(1)
    expect(loggedSetsByRow([]).size).toBe(0)
  })

  it('zone → the level word and an RPE range always; watts, beats/min and pace for the abilities the person has', () => {
    expect(guidesOfRow(row(0, RUN, [zone(300, 2), zone(30, 4)]), {})).toEqual([
      { ...NONE, zone: 2, level: 'easy', rpe: { min: 3, max: 4 }, from: {} },
      { ...NONE, zone: 4, level: 'hard', rpe: { min: 7, max: 8 }, from: {} },
    ])
    expect(guidesOfRow(row(0, RUN, [zone(30, 4)]), ALL)).toEqual([{
      zone: 4, level: 'hard', kg: null, watts: { min: 228, max: 263 }, bpm: { min: 152, max: 171 }, pace_s_per_km: { min: 245, max: 263 }, rpe: { min: 7, max: 8 },
      from: { ftp_w: 250, max_hr_bpm: 190, threshold_pace_s_per_km: 250 },
    }])
    expect(guidesOfRow(row(0, RUN, [zone(30, 4)]), { ftp_w: 250 })[0]).toMatchObject({ watts: { min: 228, max: 263 }, bpm: null, pace_s_per_km: null, from: { ftp_w: 250 } })
  })

  it('percent_ftp and watts → watts (min = max); percent_max_hr → beats/min; absolute and effort loads have no guide', () => {
    const r = row(0, RUN, [
      { time_s: 240, load: { kind: 'percent_ftp', value: 105 } }, { time_s: 240, load: { kind: 'watts', value: 210 } }, { time_s: 240, load: { kind: 'percent_max_hr', value: 90 } },
      { reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'rpe', value: 8 } }, { reps: 5, load: { kind: 'bodyweight' } }, { reps: 5, load: { kind: 'free', text: 'tungt' } },
    ])
    expect(guidesOfRow(r, ALL)).toEqual([
      { ...NONE, watts: { min: 263, max: 263 }, from: { ftp_w: 250 } }, // 262.5 → 263
      { ...NONE, watts: { min: 210, max: 210 }, from: {} },
      { ...NONE, bpm: { min: 171, max: 171 }, from: { max_hr_bpm: 190 } },
      null, null, null, null,
    ])
    expect(guidesOfRow(r, {}).map((g) => g?.watts ?? null)).toEqual([null, { min: 210, max: 210 }, null, null, null, null, null])
  })

  it('abilityNeeds: only what the rows ask for', () => {
    expect(abilityNeeds([row(0, SQUAT, [pct(5, 80)]), row(1, 'ex-bench', [{ reps: 5, load: { kind: 'kg', value: 60 } }])])).toEqual({ one_rm_exercise_ids: [SQUAT], max_hr_bpm: false, ftp_w: false, threshold_pace_s_per_km: false, zones: false })
    expect(abilityNeeds([row(0, RUN, [zone(60, 3)])])).toEqual({ one_rm_exercise_ids: [], max_hr_bpm: true, ftp_w: true, threshold_pace_s_per_km: true, zones: true })
    expect(abilityNeeds([row(0, RUN, [{ time_s: 60, load: { kind: 'percent_ftp', value: 90 } }, { time_s: 60, load: { kind: 'percent_max_hr', value: 80 } }])])).toMatchObject({ max_hr_bpm: true, ftp_w: true, threshold_pace_s_per_km: false })
    expect(needsNothing(abilityNeeds([row(0, SQUAT, [{ reps: 5, load: { kind: 'kg', value: 60 } }, { reps: 5, load: { kind: 'watts', value: 200 } }])]))).toBe(true)
    expect(needsNothing(abilityNeeds([row(0, SQUAT, [pct(5, 80)])]))).toBe(false)
  })
})

/** server/coach/script.ts — the script carries the guides, and warns when timed locomotion says nothing about how hard. */
describe('coach script with abilities', () => {
  it('every step has a guide (null when there is nothing to add); without abilities the same script has no personal numbers', () => {
    const rows = [row(0, SQUAT, [pct(5, 80), pct(5, 85)]), row(1, RUN, [zone(300, 2), zone(30, 4)], { prescription: { sets: [zone(300, 2), zone(30, 4)], rest_s: 0 } as never })]
    const mine = buildCoachScript(rows, ALL)
    expect(mine.steps.map((s) => [s.position, s.set_number, s.guide?.kg ?? null, s.guide?.level ?? null, s.guide?.watts ?? null])).toEqual([
      [0, 1, 95, null, null], [0, 2, 102.5, null, null], [1, 1, null, 'easy', { min: 140, max: 188 }], [1, 2, null, 'hard', { min: 228, max: 263 }],
    ])
    const plain = buildCoachScript(rows)
    expect(plain.steps.map((s) => s.guide?.kg ?? s.guide?.level ?? null)).toEqual([null, null, 'easy', 'hard'])
    expect(plain.steps[2].guide).toMatchObject({ watts: null, bpm: null, pace_s_per_km: null, rpe: { min: 3, max: 4 } })
    // the clocks are the same with and without abilities
    expect(mine.steps.map((s) => [s.work_s, s.rest_after_s])).toEqual(plain.steps.map((s) => [s.work_s, s.rest_after_s]))
    expect(mine.totals).toEqual(plain.totals)
  })

  it('a superset keeps each row\'s own guides in the rounds', () => {
    const s = buildCoachScript([
      row(0, SQUAT, [pct(5, 80), pct(5, 90)], { superset_group: 'A' }),
      row(1, RUN, [zone(60, 3), zone(60, 5)], { superset_group: 'A' }),
    ], ALL)
    expect(s.steps.map((x) => [x.position, x.set_number, x.guide?.kg ?? x.guide?.zone])).toEqual([[0, 1, 95], [1, 1, 3], [0, 2, 107.5], [1, 2, 5]])
  })

  it('intensity_missing: timed locomotion whose load is bodyweight or free without text and has no rpe / rir — and not when the set says how hard', () => {
    expect(COACH_WARNINGS).toContain('intensity_missing')
    const loco = (sets: unknown[]) => row(0, RUN, sets, { exercise: { name: 'Löpning', load_type: 'time', movement_pattern: 'locomotion' } })
    const codes = (r: CoachRow) => buildCoachScript([r]).warnings.map((w) => w.code)
    expect(codes(loco([{ time_s: 300, load: { kind: 'free' } }]))).toEqual(['intensity_missing'])
    expect(codes(loco([{ time_s: 300, load: { kind: 'bodyweight' } }]))).toEqual(['intensity_missing'])
    expect(codes(loco([zone(300, 2), { time_s: 30, load: { kind: 'free' } }]))).toEqual(['intensity_missing'])
    const w = buildCoachScript([loco([{ time_s: 300, load: { kind: 'free' } }])]).warnings[0]
    expect(w).toMatchObject({ code: 'intensity_missing', position: 0, exercise: 'Löpning' })
    expect(w.message).toContain("kind: 'zone'")
    // says how hard → no warning
    expect(codes(loco([zone(300, 2), zone(30, 4)]))).toEqual([])
    expect(codes(loco([{ time_s: 300, load: { kind: 'free', text: 'lugnt' } }]))).toEqual([])
    expect(codes(loco([{ time_s: 300, load: { kind: 'percent_max_hr', value: 70 } }]))).toEqual([])
    expect(codes(loco([{ time_s: 300, load: { kind: 'rpe', value: 4 } }]))).toEqual([])
    // … also with the set's own rpe / rir beside a free (or absent) load
    expect(codes(loco([{ time_s: 1800, rpe: 6, load: { kind: 'free' } }]))).toEqual([])
    expect(codes(loco([{ time_s: 1800, rpe: 6 }]))).toEqual([])
    expect(codes(loco([{ time_s: 1800, rir: 3, load: { kind: 'bodyweight' } }]))).toEqual([])
    expect(codes(loco([{ time_s: 1800 }]))).toEqual(['intensity_missing'])
    // not timed, or not locomotion → not this warning
    expect(codes(loco([{ distance_m: 5000, load: { kind: 'free' } }]))).not.toContain('intensity_missing')
    expect(codes(row(0, 'ex-plank', [{ time_s: 45, load: { kind: 'bodyweight' } }], { exercise: { name: 'Planka', load_type: 'time', movement_pattern: 'core' } }))).toEqual([])
    expect(codes(row(0, 'ex-plank', [{ time_s: 45, load: { kind: 'bodyweight' } }], { exercise: { name: 'Planka', load_type: 'time' } }))).toEqual([])
  })
})
