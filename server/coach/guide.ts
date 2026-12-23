/**
 * The guide — a set's relative ask turned into the person's own numbers (spec 2026-11-23 §4.5).
 * Part of the coach script (script.ts calls this; nothing else decides what a set asks for). Pure.
 *
 *   zone             the level word, an RPE range always, and watts / beats per minute / pace
 *                    ranges for the abilities the person has (server/ability/zones.ts)
 *   percent_ftp      watts (min = max) when the FTP is known
 *   watts            the watts themselves (min = max) — no ability needed
 *   percent_max_hr   beats per minute (min = max) when the max heart rate is known
 *   percent_rm       kilos = % × the 1RM in use for the exercise (the one the person approved; an
 *                    estimate from the logs is never used by itself), rounded to 2.5 kg. `rm_reps`
 *                    above 1 ("% of 3RM") goes through Epley turned around; above 12 reps there is
 *                    no number.
 *   percent_top_set  kilos = % × the row's top set: the heaviest of the row's other sets, each
 *                    counted as what was LOGGED for it (a session in progress) or, while it is not
 *                    lifted, what the plan resolves it to (a `kg` load or a resolved `percent_rm`).
 *                    So a logged warm-up never stands in for a top set still to come, and a top
 *                    set lifted lighter than planned pulls the back-off down. When a set nobody
 *                    knows the kilos of (an RPE top set, not lifted yet) stands between the heaviest
 *                    known set and the back-off, that set is the top set: no kilos until it is
 *                    logged with some. Rounded to 2.5 kg.
 *
 * Every other load (kg, rpe, rir, bodyweight, free) already says what to do → no guide. A relative
 * ask whose ability is missing has no guide either: the page then shows the relative ask alone.
 */
import { repMaxFromOneRm } from '../ability/formulas.js'
import type { EffectiveAbilities, OneRmInUse } from '../ability/metrics.js'
import { levelOfZone, resolveZone, type Range, type ZoneLevel } from '../ability/zones.js'
import type { Prescription, SetTarget } from '../workout/prescription.js'

export interface StepGuide {
  /** load.kind = zone: the zone (1–5) and its level word. */
  zone: number | null
  level: ZoneLevel | null
  /** Kilos to put on the bar (percent_rm / percent_top_set), rounded to 2.5. */
  kg: number | null
  watts: Range | null
  bpm: Range | null
  /** Seconds per km; `min` is the fastest end. */
  pace_s_per_km: Range | null
  rpe: Range | null
  /** Which of the person's numbers the guide was computed from. */
  from: {
    one_rm_kg?: OneRmInUse
    ftp_w?: number
    max_hr_bpm?: number
    threshold_pace_s_per_km?: number
    /** percent_top_set: the top set the percentage was taken of. */
    top_set_kg?: { value: number; source: 'logged' | 'prescribed' }
  }
}

/** What the guide needs of a row — the same rows the coach script is built from. */
export interface GuideRow {
  position: number
  exercise_id: string
  prescription: Prescription
  /** Set on a session row whose exercise was swapped: the plan's own kilos were meant for the old exercise. */
  swapped_from?: unknown
}

/** Plates: kilos from a percentage land on the nearest 2.5 kg. */
export const KG_STEP = 2.5

export function roundToPlate(kg: number): number {
  return Math.round(kg / KG_STEP) * KG_STEP
}

function setsOf(p: Prescription | null | undefined): SetTarget[] {
  return Array.isArray(p?.sets) ? p.sets : []
}

interface TopSet {
  value: number
  source: 'logged' | 'prescribed'
  /** Its place in the row (0-based). */
  at: number
  /** Set when the plan's top set was itself resolved from the 1RM. */
  oneRm?: OneRmInUse
}

const EMPTY: Omit<StepGuide, 'from'> ={ zone: null, level: null, kg: null, watts: null, bpm: null, pace_s_per_km: null, rpe: null }

/** percent_rm → kilos (before the top-set pass), or null when the 1RM is unknown / the load has no value. */
function kgOfPercentRm(row: GuideRow, set: SetTarget, abilities: EffectiveAbilities): { kg: number; oneRm: OneRmInUse } | null {
  const oneRm = abilities.one_rm_kg?.[row.exercise_id]
  const percent = set.load?.value
  if (!oneRm || typeof percent !== 'number') return null
  const base = repMaxFromOneRm(oneRm.value, set.load.rm_reps ?? 1)
  if (base === null) return null
  const kg = roundToPlate((base * percent) / 100)
  return kg > 0 ? { kg, oneRm } : null
}

/** One logged set of a row, as far as the guide needs it. */
export interface LoggedSet {
  /** The exercise it was done in: a set logged before a swap keeps the old one. */
  exercise_id: string
  set_number: number
  outcome: string
  weight_kg: number | null
}

/**
 * The guides of ONE row, one per set (same order). `logged` = the sets already logged in this row
 * of a session in progress: for percent_top_set a lifted set counts as what was lifted, a set not
 * lifted yet (or skipped) as what the plan asks for. Sets logged in another exercise (before a swap)
 * say nothing about this one.
 */
export function guidesOfRow(row: GuideRow, abilities: EffectiveAbilities | null | undefined, logged: readonly LoggedSet[] = []): Array<StepGuide | null> {
  const a = abilities ?? {}
  const sets = setsOf(row.prescription)
  const guides: Array<StepGuide | null> = sets.map((set) => {
    const load = set.load ?? { kind: 'free' as const }
    const value = load.value
    switch (load.kind) {
      case 'zone': {
        const targets = typeof value === 'number' ? resolveZone(value, a) : null
        if (!targets) return null
        const from: StepGuide['from'] = {}
        if (targets.watts) from.ftp_w = a.ftp_w
        if (targets.bpm) from.max_hr_bpm = a.max_hr_bpm
        if (targets.pace_s_per_km) from.threshold_pace_s_per_km = a.threshold_pace_s_per_km
        return { ...EMPTY, zone: value as number, level: levelOfZone(value), ...targets, from }
      }
      case 'watts':
        return typeof value === 'number' ? { ...EMPTY, watts: { min: value, max: value }, from: {} } : null
      case 'percent_ftp': {
        if (typeof value !== 'number' || typeof a.ftp_w !== 'number') return null
        const w = Math.round((a.ftp_w * value) / 100)
        return { ...EMPTY, watts: { min: w, max: w }, from: { ftp_w: a.ftp_w } }
      }
      case 'percent_max_hr': {
        if (typeof value !== 'number' || typeof a.max_hr_bpm !== 'number') return null
        const bpm = Math.round((a.max_hr_bpm * value) / 100)
        return { ...EMPTY, bpm: { min: bpm, max: bpm }, from: { max_hr_bpm: a.max_hr_bpm } }
      }
      case 'percent_rm': {
        const r = kgOfPercentRm(row, set, a)
        return r ? { ...EMPTY, kg: r.kg, from: { one_rm_kg: r.oneRm } } : null
      }
      default:
        return null
    }
  })

  // The top set of the row: the heaviest of its sets that are not themselves a share of the top set
  // — each one as lifted when it is logged with kilos, else as the plan resolves it.
  const lifted = new Map<number, number>()
  for (const l of logged) {
    if (l.exercise_id === row.exercise_id && l.outcome !== 'skipped' && typeof l.weight_kg === 'number' && l.weight_kg > 0) lifted.set(l.set_number, l.weight_kg)
  }
  const candidates: TopSet[] = []
  /** Sets with a weight nobody knows yet: not lifted with kilos, and the plan gives none. */
  const unknown = new Set<number>()
  for (let i = 0; i < sets.length; i++) {
    const load = sets[i].load
    if (load?.kind === 'percent_top_set') continue
    const kg = lifted.get(i + 1)
    const planned = guides[i]?.kg
    if (kg !== undefined) candidates.push({ value: kg, source: 'logged', at: i })
    else if (load?.kind === 'kg' && typeof load.value === 'number' && !row.swapped_from) candidates.push({ value: load.value, source: 'prescribed', at: i })
    else if (load?.kind === 'percent_rm' && typeof planned === 'number') candidates.push({ value: planned, source: 'prescribed', at: i, oneRm: guides[i]?.from.one_rm_kg })
    else if (load?.kind !== 'bodyweight') unknown.add(i)
  }
  // an extra set beyond the plan can be the top set too
  for (const [setNumber, kg] of lifted) if (setNumber > sets.length) candidates.push({ value: kg, source: 'logged', at: setNumber - 1 })
  const top = candidates.reduce<TopSet | null>((best, c) => (c.value > 0 && (!best || c.value > best.value) ? c : best), null)
  if (!top) return guides
  let waiting = false // a set after the heaviest known one is the real top set, and its kilos are not known yet
  for (let i = 0; i < sets.length; i++) {
    if (i > top.at && unknown.has(i)) waiting = true
    const load = sets[i].load
    if (waiting || load?.kind !== 'percent_top_set' || typeof load.value !== 'number') continue
    const kg = roundToPlate((top.value * load.value) / 100)
    if (kg <= 0) continue
    guides[i] = { ...EMPTY, kg, from: { top_set_kg: { value: top.value, source: top.source }, ...(top.oneRm ? { one_rm_kg: top.oneRm } : {}) } }
  }
  return guides
}

/** Which abilities the guides of these rows can use — what a session freezes, what a read fetches. */
export interface AbilityNeeds {
  /** Exercises with a percent_rm load (percent_top_set resolves through the same row). */
  one_rm_exercise_ids: string[]
  max_hr_bpm: boolean
  ftp_w: boolean
  threshold_pace_s_per_km: boolean
  /** A row runs on an effort zone — the person's own zone ranges apply. */
  zones: boolean
}

export function abilityNeeds(rows: GuideRow[]): AbilityNeeds {
  const exercises = new Set<string>()
  const needs: AbilityNeeds = { one_rm_exercise_ids: [], max_hr_bpm: false, ftp_w: false, threshold_pace_s_per_km: false, zones: false }
  for (const row of rows) {
    for (const set of setsOf(row.prescription)) {
      switch (set.load?.kind) {
        case 'percent_rm': exercises.add(row.exercise_id); break
        case 'percent_ftp': needs.ftp_w = true; break
        case 'percent_max_hr': needs.max_hr_bpm = true; break
        case 'zone': needs.max_hr_bpm = needs.ftp_w = needs.threshold_pace_s_per_km = needs.zones = true; break
        default: break
      }
    }
  }
  needs.one_rm_exercise_ids = [...exercises]
  return needs
}

export function needsNothing(n: AbilityNeeds): boolean {
  return n.one_rm_exercise_ids.length === 0 && !n.max_hr_bpm && !n.ftp_w && !n.threshold_pace_s_per_km
}

/** The logged sets of a session per row position — what buildCoachScript hands each row's guides. */
export function loggedSetsByRow(logs: ReadonlyArray<LoggedSet & { position: number }>): Map<number, LoggedSet[]> {
  const out = new Map<number, LoggedSet[]>()
  for (const l of logs) {
    const list = out.get(l.position)
    if (list) list.push(l)
    else out.set(l.position, [l])
  }
  return out
}
