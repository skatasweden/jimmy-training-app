import type { TFunction } from 'i18next'
import type { ActualSetInput, CoachStep, PreviousSets, Range, SetLog, SnapshotRow, StepGuide } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'
import { formatNumber } from '@/lib/number'
import { effortParts, fmtSetLoad, fmtTarget } from '@/lib/prescription'
import { prefillFromPrescribed } from '@/lib/session'
import { setForVariant, type Variant } from '@/lib/variant'

/**
 * Presentation helpers for the coach script (server/coach/script.ts). The server decides the
 * order of the sets, the clocks and what a logged set amounts to; these turn a step into the words
 * and numbers the training page shows.
 */

/** The address of one set: the row and the set inside it. */
export const setKey = (position: number, setNumber: number) => `${position}:${setNumber}`

/** A clock face: 75 → "1:15", 5 → "0:05", 3700 → "1:01:40". Never negative. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** A length of time in words: "45 s", "4 min", "1:30 min". */
export function formatDuration(seconds: number, t: TFunction): string {
  if (seconds < 60) return t('sessions:coach.seconds', { n: seconds })
  if (seconds % 60 === 0) return t('sessions:coach.minutes', { n: seconds / 60 })
  return t('sessions:coach.minutes', { n: formatClock(seconds) })
}

export { formatNumber }

/** The target of one set without its load: "8", "6–8", "4 min", "400 m". */
export function targetOnly(set: SetTarget | null, t: TFunction): string {
  if (!set) return ''
  const plain = set.time_s !== undefined && !set.max && set.women?.time_s === undefined
  return plain ? formatDuration(set.time_s!, t) : fmtTarget(set, t as never)
}

/** What one set asks for, in one line: "8 × 60 kg", "6–8 × 75 % av 1RM", "4 min", "5 min · Lätt", "400 m", "5 × 80 kg · RPE 8". */
export function targetText(set: SetTarget | null, t: TFunction): string {
  if (!set) return ''
  const load = fmtSetLoad(set, t as never)
  const counted = set.reps !== undefined || !!set.reps_range
  return [`${targetOnly(set, t)}${load ? `${counted ? ' × ' : ' · '}${load}` : ''}`, ...effortParts({ sets: [set] }, t as never)].join(' · ')
}

/** What was actually done in one logged set: "8 × 62,5 kg", "3:20", "400 m". */
export function loggedText(log: Pick<SetLog, 'reps' | 'weight_kg' | 'time_s' | 'distance_m' | 'calories'>, t: TFunction, locale: string): string {
  const parts: string[] = []
  if (log.reps !== null) parts.push(String(log.reps))
  if (log.time_s !== null) parts.push(formatDuration(log.time_s, t))
  if (log.distance_m !== null) parts.push(t('workouts:summary.meters', { n: log.distance_m }))
  if (log.calories) parts.push(t('workouts:summary.calories', { n: log.calories }))
  if (log.weight_kg !== null) parts.push(`${formatNumber(log.weight_kg, locale)} kg`)
  return parts.join(' × ')
}

/**
 * The guide (server/coach/guide.ts) — a set's relative ask in the person's own numbers. The server
 * computes it; these only word it. A step without a guide shows the relative ask alone.
 */

const rangeText = (r: Range, one: (n: number) => string) => (r.min === r.max ? `≈ ${one(r.min)}` : `${one(r.min)}–${one(r.max)}`)

/** The level word of a zone set: "Lätt", "Hårt". null for anything that is not a zone. */
export function levelWord(guide: StepGuide | null | undefined, t: TFunction): string | null {
  return guide?.level ? t(`workouts:zone.${guide.level}`) : null
}

/**
 * The person's own targets for one step, each a small chip: "95 kg", "228–263 W",
 * "152–171 slag/min", "4:05–4:23 /km". A zone the person has no numbers for gets its effort range
 * ("Ansträngning 7–8 av 10") so the level word still has something to hold on to. [] = nothing to add.
 */
export function guideChips(step: Pick<CoachStep, 'set' | 'guide'> | null, t: TFunction, locale: string): string[] {
  const g = step?.guide
  if (!g) return []
  const chips: string[] = []
  if (g.kg !== null) chips.push(`${formatNumber(g.kg, locale)} kg`) // exact: the plate-rounded weight to load, never an estimate
  // an absolute `watts` load already says its watts
  if (g.watts && step?.set.load?.kind !== 'watts') chips.push(t('sessions:coach.guide.watts', { range: rangeText(g.watts, String) }))
  if (g.bpm) chips.push(t('sessions:coach.guide.bpm', { range: rangeText(g.bpm, String) }))
  if (g.pace_s_per_km) chips.push(t('sessions:coach.guide.pace', { range: rangeText(g.pace_s_per_km, formatClock) }))
  if (chips.length === 0 && g.rpe) chips.push(t('sessions:coach.guide.effort', { range: rangeText(g.rpe, String).replace('≈ ', '') }))
  return chips
}

/** Where the kilos of a guide come from: "Ditt max 120 kg", "Lättare start, räknat på 100 kg", "Beräknat max 116,5 kg" (old sessions), "Toppset 100 kg". null without kilos. */
export function kgBasis(guide: StepGuide | null | undefined, t: TFunction, locale: string): string | null {
  if (!guide || guide.kg === null) return null
  const top = guide.from.top_set_kg
  if (top) return t('sessions:coach.guide.topSet', { kg: formatNumber(top.value, locale) })
  const max = guide.from.one_rm_kg
  if (!max) return null
  return t(max.lighter_start ? 'sessions:coach.guide.lighterStart' : max.source === 'entered' ? 'sessions:coach.guide.yourMax' : 'sessions:coach.guide.estimatedMax', { kg: formatNumber(max.value, locale) })
}

/**
 * What the person did the last time they logged this exercise, as one quiet line: "6 × 80 kg · 4
 * set" when every set was the same, else the sets one after another (at most four, then "…").
 * Sets that only have a time and differ from each other (an interval row) say nothing useful → null.
 */
export function previousText(prev: PreviousSets | null | undefined, t: TFunction, locale: string): string | null {
  const sets = prev?.sets ?? []
  const lines = sets.map((s) => loggedText(s, t, locale)).filter(Boolean)
  if (lines.length === 0) return null
  const same = lines.every((l) => l === lines[0])
  if (same) return lines.length === 1 ? lines[0] : t('sessions:coach.previousSame', { set: lines[0], count: lines.length })
  if (sets.every((s) => s.reps === null && s.weight_kg === null && s.distance_m === null && !s.calories)) return null
  return lines.length > 4 ? `${lines.slice(0, 4).join(', ')} …` : lines.join(', ')
}

/** The values a set is logged with, and how each is stepped. */
export type SetField = 'reps' | 'weight_kg' | 'time_s' | 'distance_m' | 'calories'
export const FIELD_STEP: Record<SetField, number> = { reps: 1, weight_kg: 2.5, time_s: 5, distance_m: 50, calories: 1 }

/** Which values the athlete fills in for a set of this row: the target (reps, time, distance or calories), what "as many as possible" came to, and kilos when the exercise is loaded. */
export function setFields(row: SnapshotRow, set: SetTarget | null): SetField[] {
  const like = set ?? row.prescription.sets?.[0] ?? null
  const fields: SetField[] = []
  if (like?.time_s !== undefined) fields.push('time_s')
  else if (like?.distance_m !== undefined) fields.push('distance_m')
  else if (like?.calories !== undefined) fields.push('calories')
  else if (!like?.max) fields.push('reps')
  if (like?.max && !fields.includes(like.max)) fields.push(like.max)
  const kind = like?.load?.kind
  // a share of a max or of the top set is kilos too, whatever the exercise says it is loaded with
  if (kind === 'kg' || kind === 'percent_rm' || kind === 'percent_top_set' || row.exercise.load_type === 'weight') fields.push('weight_kg')
  return fields
}

/**
 * What the module of a set starts from: what was logged for it; else — when the sets just before it in
 * the same row ask for the same thing and one is ticked — what was done there (a lighter bar stays
 * on for the sets after it, and kilos typed against a % load come along); else the plan — where a share
 * of a max starts on the kilos the server worked out for this person (`guideKg`), so nobody has to
 * do the sum at the bar. An extra set (beyond the plan) starts like the last set that was done.
 * A pair ("60/42,5 kg") starts on the person's number once they have said which (`variant`), else
 * empty: the app never guesses.
 * After a swap nothing of the old exercise comes along: not its logged sets, not the kilos the plan
 * wrote for it. Nor does the count of "as many as possible" on a clock: the clock logs the set, so a
 * number from the set before would be written for this one without anybody having counted.
 */
export function startingValues(row: SnapshotRow, setNumber: number, logs: SetLog[], guideKg: number | null = null, variant: Variant | null = null): ActualSetInput {
  const own = logs.find((l) => l.position === row.position && l.set_number === setNumber)
  if (own && own.outcome !== 'skipped') return { reps: own.reps, weight_kg: own.weight_kg, time_s: own.time_s, distance_m: own.distance_m, calories: own.calories }
  const mine = logs.filter((l) => l.position === row.position && l.exercise_id === row.exercise_id)
  const sets = (row.prescription.sets ?? []).map((s) => setForVariant(s, variant))
  const asPlanned = (s: SetTarget | null | undefined): ActualSetInput => {
    const { weight_kg, ...rest } = prefillFromPrescribed(s)
    return weight_kg === undefined || row.swapped_from ? rest : { ...rest, weight_kg }
  }
  const planned = sets[setNumber - 1] ?? null
  const ask = planned ?? sets[sets.length - 1]
  const uncounted = (v: ActualSetInput): ActualSetInput => (ask?.max && ask.time_s !== undefined ? { ...v, [ask.max]: null } : v)
  if (!planned) {
    // an extra set: like the last set that was done, else like the last planned one
    const last = [...mine].filter((l) => l.outcome !== 'skipped').sort((a, b) => b.set_number - a.set_number)[0]
    const like = asPlanned(sets[sets.length - 1])
    return last ? uncounted({ reps: last.reps ?? like.reps, weight_kg: last.weight_kg ?? like.weight_kg, time_s: like.time_s ?? last.time_s, distance_m: last.distance_m ?? like.distance_m, calories: last.calories ?? like.calories }) : like
  }
  const plan = asPlanned(planned)
  if (plan.weight_kg === undefined && guideKg !== null) plan.weight_kg = guideKg
  // the latest set done of the ones just before it that ask for the same: kilos changed in set 1 stand in every row after it at once
  let before: SetLog | undefined
  for (let n = setNumber - 1; n > 0 && !before && JSON.stringify(planned) === JSON.stringify(sets[n - 1]); n--) before = mine.find((l) => l.set_number === n && l.outcome !== 'skipped')
  if (!before) return plan
  return uncounted({ reps: before.reps ?? plan.reps, weight_kg: before.weight_kg ?? plan.weight_kg, time_s: plan.time_s ?? before.time_s, distance_m: before.distance_m ?? plan.distance_m, calories: before.calories ?? plan.calories })
}

/** Reps with nothing after them say what they are: "5 reps", not "5". */
export const nameReps = (text: string, reps: number | null | undefined, t: TFunction): string =>
  typeof reps === 'number' && text === String(reps) ? t('sessions:coach.repsCount', { count: reps }) : text

/** What a set asks the person to do, in the words of a gym: the body's own weight goes without saying — "12 reps", "8–12 reps", "45 s", "8 × 60 kg". */
export function askText(set: SetTarget | null, t: TFunction): string {
  if (!set) return ''
  const said: SetTarget = set.load.kind === 'bodyweight' ? { ...set, load: { kind: 'free' } } : set
  const text = targetText(said, t)
  if (set.max || text !== targetOnly(said, t)) return text
  return set.reps_range ? t('sessions:view.reps', { what: text }) : nameReps(text, set.reps, t)
}

/**
 * A set still to do, short enough to stand beside others ("3 × 62,5 kg + 5 reps"): the kilos the person
 * will lift when they are known, else as it is asked ("3 × 80 % av 1RM"). How hard it should feel (RPE,
 * RIR) is said when it is in hand.
 */
export function comingText(row: SnapshotRow, step: CoachStep, logs: SetLog[], variant: Variant | null, t: TFunction): string {
  const set: SetTarget = { ...setForVariant(step.set, variant), rpe: undefined, rir: undefined }
  const kg = startingValues(row, step.set_number, logs, step.guide?.kg ?? null, variant).weight_kg
  return askText(typeof kg === 'number' ? { ...set, load: { kind: 'kg', value: kg } } : set, t)
}

/**
 * Two timed steps run as one chain — the clock hands over from one to the next without a tap — so a
 * whole interval workout (warm-up, bouts, cool-down) plays by itself with the phone in a pocket.
 * A step that is not timed always waits for the athlete.
 */
export function chained(a: CoachStep, b: CoachStep): boolean {
  return a.work_s !== null && b.work_s !== null
}
