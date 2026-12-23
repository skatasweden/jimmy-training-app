import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import i18n from '../locales'
import { chained, comingText, formatClock, formatDuration, formatNumber, guideChips, kgBasis, levelWord, loggedText, previousText, setFields, setKey, startingValues, targetOnly, targetText } from './coach'
import type { CoachStep, SetLog, SnapshotRow, StepGuide } from '@/hooks/useSessions'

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

  it('targetText says how hard the set should feel, when that is not the load itself', () => {
    expect(targetText({ reps: 5, load: { kind: 'kg', value: 80 }, rpe: 8 }, t)).toBe('5 × 80 kg · RPE 8')
    expect(targetText({ reps: 5, load: { kind: 'free' }, rir: 2 }, t)).toBe('5 · RIR 2')
    expect(targetText({ reps: 5, load: { kind: 'rpe', value: 8 } }, t).match(/RPE/g)).toHaveLength(1)
  })

  it('comingText: short enough to stand beside others, with the kilos the person will lift', async () => {
    await i18n.changeLanguage('sv')
    const pct = row({ prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80 }, rpe: 8 }, { reps: 5, load: { kind: 'percent_rm', value: 80 }, rpe: 8 }] } })
    const at = (r: SnapshotRow, set_number: number, kg: number | null = null) => step({ set_number, set: r.prescription.sets[set_number - 1], work_s: null, guide: kg === null ? null : { zone: null, level: null, kg, watts: null, bpm: null, pace_s_per_km: null, rpe: null, from: {} } })
    expect(comingText(pct, at(pct, 1), [], null, t)).toBe('5 × 80 % av 1RM')
    expect(comingText(pct, at(pct, 1, 92.5), [], null, t)).toBe('5 × 92,5 kg')
    expect(comingText(pct, at(pct, 2, 92.5), [log({ weight_kg: 90 })], null, t)).toBe('5 × 90 kg') // what was on the bar the round before
    const free = row({ prescription: { sets: [{ reps: 5, load: { kind: 'free' } }] } })
    expect(comingText(free, at(free, 1), [], null, t)).toBe('5 reps')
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

  it('startingValues: a count nobody has given for "max" on a clock is never taken from the set before, the kilos are', () => {
    const max = { time_s: 20, max: 'reps' as const, load: { kind: 'kg' as const, value: 24 } }
    const timed = row({ prescription: { sets: [max, max] } })
    const before = [log({ set_number: 1, reps: 12, weight_kg: 28, time_s: 20 })]
    expect(startingValues(timed, 2, before)).toMatchObject({ reps: null, weight_kg: 28, time_s: 20 })
    expect(startingValues(timed, 3, before)).toMatchObject({ reps: null, weight_kg: 28, time_s: 20 }) // an added set
    expect(startingValues(timed, 1, before)).toMatchObject({ reps: 12 }) // its own
    // without a clock the person sees the number before "Klar"
    const { time_s: _clock, ...free } = max
    expect(startingValues(row({ prescription: { sets: [free, free] } }), 2, before)).toMatchObject({ reps: 12 })
  })

  it('startingValues after a swap: the old exercise\'s kilos and reps do not come along, nor the plan\'s kilos written for it', () => {
    const planned = row().exercise
    const goblet = { id: 'gob', name: 'Goblet squat', load_type: 'weight', movement_pattern: 'squat' }
    const pct = { reps: 5, load: { kind: 'percent_rm' as const, value: 80 } }
    const swapped = (sets: SnapshotRow['prescription']['sets']) => row({ exercise_id: 'gob', exercise: goblet, swapped_from: planned, prescription: { sets } })
    const before = [log({ set_number: 1, reps: 4, weight_kg: 100 }), log({ set_number: 2, reps: 4, weight_kg: 100 })]
    expect(startingValues(swapped([pct, pct, pct]), 3, before)).toEqual({ reps: 5 })
    expect(startingValues(swapped([pct, pct, pct]), 3, before, 30)).toEqual({ reps: 5, weight_kg: 30 })
    expect(startingValues(swapped(row().prescription.sets), 2, before.slice(0, 1))).toEqual({ reps: 5 })
    expect(startingValues(swapped([pct, pct]), 3, before).weight_kg).toBeUndefined() // an extra set
    // what was done with the new one does come along, and a logged set shows what was logged
    expect(startingValues(swapped([pct, pct, pct]), 3, [log({ set_number: 2, exercise_id: 'gob', weight_kg: 24 })])).toMatchObject({ weight_kg: 24 })
    expect(startingValues(swapped([pct, pct, pct]), 2, before)).toMatchObject({ reps: 4, weight_kg: 100 })
  })

  it('a share of a max starts the kilos on the number the server worked out; a typed weight still wins; a % load always has a kilo field', () => {
    const pct = row({ prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80 } }, { reps: 5, load: { kind: 'percent_rm', value: 80 } }] } })
    expect(startingValues(pct, 1, [])).toEqual({ reps: 5 })
    expect(startingValues(pct, 1, [], 95)).toEqual({ reps: 5, weight_kg: 95 })
    expect(startingValues(pct, 2, [log({ set_number: 1, weight_kg: 100 })], 95)).toMatchObject({ weight_kg: 100 })
    expect(startingValues(pct, 1, [log({ set_number: 1, weight_kg: 90 })], 95)).toMatchObject({ weight_kg: 90 })
    // kilos the plan gives are not replaced by a guide
    expect(startingValues(row(), 1, [], 95)).toEqual({ reps: 5, weight_kg: 80 })
    const chins = row({ exercise: { id: 'ex', name: 'Chins', load_type: 'bodyweight', movement_pattern: 'pull_v' } })
    expect(setFields(chins, { reps: 5, load: { kind: 'percent_rm', value: 80 } })).toEqual(['reps', 'weight_kg'])
    expect(setFields(chins, { reps: 5, load: { kind: 'percent_top_set', value: 85 } })).toEqual(['reps', 'weight_kg'])
  })

  it('the guide in words: the level word, the person\'s targets as chips, where the kilos come from — and nothing without a guide', () => {
    const guide = (over: Partial<StepGuide>): StepGuide => ({ zone: null, level: null, kg: null, watts: null, bpm: null, pace_s_per_km: null, rpe: null, from: {}, ...over })
    const zone = (g: StepGuide | null) => step({ set: { time_s: 30, load: { kind: 'zone', value: 4 } }, guide: g })
    const hard = guide({ zone: 4, level: 'hard', watts: { min: 228, max: 263 }, bpm: { min: 152, max: 171 }, pace_s_per_km: { min: 245, max: 263 }, rpe: { min: 7, max: 8 } })
    expect(targetText(zone(hard).set, t)).toBe('30 s · Hårt')
    expect(targetOnly(zone(hard).set, t)).toBe('30 s')
    expect(levelWord(hard, t)).toBe('Hårt')
    expect(guideChips(zone(hard), t, 'sv')).toEqual(['228–263 W', '152–171 slag/min', '4:05–4:23 /km'])
    // only a max heart rate → only beats; no ability at all → the effort the zone stands for
    expect(guideChips(zone(guide({ zone: 4, level: 'hard', bpm: { min: 152, max: 171 }, rpe: { min: 7, max: 8 } })), t, 'sv')).toEqual(['152–171 slag/min'])
    expect(guideChips(zone(guide({ zone: 4, level: 'hard', rpe: { min: 7, max: 8 } })), t, 'sv')).toEqual(['Ansträngning 7–8 av 10'])
    // one number, not a range: % of FTP, % of max heart rate
    expect(guideChips(step({ set: { time_s: 1200, load: { kind: 'percent_ftp', value: 90 } }, guide: guide({ watts: { min: 225, max: 225 } }) }), t, 'sv')).toEqual(['≈ 225 W'])
    expect(guideChips(step({ set: { time_s: 240, load: { kind: 'percent_max_hr', value: 90 } }, guide: guide({ bpm: { min: 171, max: 171 } }) }), t, 'sv')).toEqual(['≈ 171 slag/min'])
    // absolute watts already say their watts
    expect(guideChips(step({ set: { time_s: 600, load: { kind: 'watts', value: 200 } }, guide: guide({ watts: { min: 200, max: 200 } }) }), t, 'sv')).toEqual([])
    // kilos, and what they are a share of
    const entered = guide({ kg: 95, from: { one_rm_kg: { value: 120, source: 'entered' } } })
    expect(guideChips(step({ set: { reps: 5, load: { kind: 'percent_rm', value: 80 } }, guide: entered }), t, 'sv')).toEqual(['95 kg'])
    expect(guideChips(step({ set: { reps: 5, load: { kind: 'percent_rm', value: 80 } }, guide: guide({ kg: 92.5 }) }), t, 'en')).toEqual(['92.5 kg'])
    expect(kgBasis(entered, t, 'sv')).toBe('Ditt max 120 kg')
    // a lighter start: the number is a lowered max, so it is never called "Ditt max"
    expect(kgBasis(guide({ kg: 80, from: { one_rm_kg: { value: 100, source: 'entered', lighter_start: true } } }), t, 'sv')).toBe('Lättare start, räknat på 100 kg')
    expect(kgBasis(guide({ kg: 92.5, from: { one_rm_kg: { value: 116.5, source: 'estimated' } } }), t, 'sv')).toBe('Beräknat max 116,5 kg')
    expect(kgBasis(guide({ kg: 77.5, from: { top_set_kg: { value: 90, source: 'logged' }, one_rm_kg: { value: 120, source: 'entered' } } }), t, 'sv')).toBe('Toppset 90 kg')
    // no guide → nothing at all
    expect([levelWord(null, t), guideChips(zone(null), t, 'sv'), guideChips(null, t, 'sv'), kgBasis(null, t, 'sv'), kgBasis(hard, t, 'sv')]).toEqual([null, [], [], null, null])
  })

  it('previousText: what was done last time, in one line', () => {
    const prev = (sets: Array<Partial<{ reps: number | null; weight_kg: number | null; time_s: number | null; distance_m: number | null }>>) =>
      ({ session_id: 's0', date: '2026-11-12T10:00:00Z', sets: sets.map((s) => ({ reps: null, weight_kg: null, time_s: null, distance_m: null, ...s })) })
    expect(previousText(prev([{ reps: 6, weight_kg: 80 }, { reps: 6, weight_kg: 80 }, { reps: 6, weight_kg: 80 }, { reps: 6, weight_kg: 80 }]), t, 'sv')).toBe('6 × 80 kg · 4 set')
    expect(previousText(prev([{ reps: 6, weight_kg: 82.5 }]), t, 'sv')).toBe('6 × 82,5 kg')
    expect(previousText(prev([{ reps: 6, weight_kg: 80 }, { reps: 6, weight_kg: 82.5 }, { reps: 5, weight_kg: 85 }]), t, 'sv')).toBe('6 × 80 kg, 6 × 82,5 kg, 5 × 85 kg')
    expect(previousText(prev([{ reps: 5, weight_kg: 60 }, { reps: 5, weight_kg: 70 }, { reps: 5, weight_kg: 80 }, { reps: 3, weight_kg: 90 }, { reps: 1, weight_kg: 100 }]), t, 'sv')).toBe('5 × 60 kg, 5 × 70 kg, 5 × 80 kg, 3 × 90 kg …')
    expect(previousText(prev([{ time_s: 45 }, { time_s: 45 }, { time_s: 45 }]), t, 'sv')).toBe('45 s · 3 set')
    // an interval row (times that differ, nothing else) says nothing useful; nor does nothing
    expect(previousText(prev([{ time_s: 300 }, { time_s: 30 }, { time_s: 300 }, { time_s: 30 }]), t, 'sv')).toBeNull()
    expect([previousText(prev([]), t, 'sv'), previousText(null, t, 'sv'), previousText(prev([{}]), t, 'sv')]).toEqual([null, null, null])
  })

  it('chained: timed steps hand over to each other without a tap; a step that is not timed waits for the athlete', () => {
    expect(chained(step(), step({ index: 1, set_number: 2 }))).toBe(true)
    expect(chained(step(), step({ index: 1, position: 1 }))).toBe(true) // warm-up → intervals → cool-down
    expect(chained(step(), step({ index: 1, set_number: 2, work_s: null }))).toBe(false)
    expect(chained(step({ work_s: null }), step({ index: 1, set_number: 2 }))).toBe(false)
  })
})
