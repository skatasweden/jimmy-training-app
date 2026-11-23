import type { TFunction } from 'i18next'
import type { ActualSetInput, CoachStep, SetLog, SnapshotRow } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'
import { fmtLoad, fmtTarget } from '@/lib/prescription'
import { prefillFromPrescribed } from '@/lib/session'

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

/** A number the way it is typed here: "62,5" in Swedish, "62.5" in English; no thousands separator. */
export function formatNumber(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(n)
}

/** What one set asks for, in one line: "8 × 60 kg", "6–8 × 75 % av 1RM", "4 min", "400 m". */
export function targetText(set: SetTarget | null, t: TFunction): string {
  if (!set) return ''
  const target = set.time_s !== undefined ? formatDuration(set.time_s, t) : fmtTarget(set, t as never)
  const load = fmtLoad(set.load ?? { kind: 'free' }, t as never)
  if (!load) return target
  return set.time_s !== undefined || set.distance_m !== undefined ? `${target} · ${load}` : `${target} × ${load}`
}

/** What was actually done in one logged set: "8 × 62,5 kg", "3:20", "400 m". */
export function loggedText(log: SetLog, t: TFunction, locale: string): string {
  const parts: string[] = []
  if (log.reps !== null) parts.push(String(log.reps))
  if (log.time_s !== null) parts.push(formatDuration(log.time_s, t))
  if (log.distance_m !== null) parts.push(t('workouts:summary.meters', { n: log.distance_m }))
  if (log.weight_kg !== null) parts.push(`${formatNumber(log.weight_kg, locale)} kg`)
  return parts.join(' × ')
}

/** The values a set is logged with, and how each is stepped. */
export type SetField = 'reps' | 'weight_kg' | 'time_s' | 'distance_m'
export const FIELD_STEP: Record<SetField, number> = { reps: 1, weight_kg: 2.5, time_s: 5, distance_m: 50 }

/** Which values the athlete fills in for a set of this row: the target (reps, time or distance) and kilos when the exercise is loaded. */
export function setFields(row: SnapshotRow, set: SetTarget | null): SetField[] {
  const like = set ?? row.prescription.sets?.[0] ?? null
  const fields: SetField[] = []
  if (like?.time_s !== undefined) fields.push('time_s')
  else if (like?.distance_m !== undefined) fields.push('distance_m')
  else fields.push('reps')
  if (like?.load?.kind === 'kg' || row.exercise.load_type === 'weight') fields.push('weight_kg')
  return fields
}

/**
 * What the editor of a set starts from: what was logged for it; else — when the set before it in
 * the same row asks for the same thing and is ticked — what was done there (a lighter bar stays
 * on for the next set, and kilos typed against a % load come along); else the plan. An extra set
 * (beyond the plan) starts like the last set that was done.
 */
export function startingValues(row: SnapshotRow, setNumber: number, logs: SetLog[]): ActualSetInput {
  const mine = logs.filter((l) => l.position === row.position)
  const own = mine.find((l) => l.set_number === setNumber)
  if (own && own.outcome !== 'skipped') return { reps: own.reps, weight_kg: own.weight_kg, time_s: own.time_s, distance_m: own.distance_m }
  const sets = row.prescription.sets ?? []
  const planned = sets[setNumber - 1] ?? null
  if (!planned) {
    // an extra set: like the last set that was done, else like the last planned one
    const last = [...mine].filter((l) => l.outcome !== 'skipped').sort((a, b) => b.set_number - a.set_number)[0]
    const like = prefillFromPrescribed(sets[sets.length - 1])
    return last ? { reps: last.reps ?? like.reps, weight_kg: last.weight_kg ?? like.weight_kg, time_s: like.time_s ?? last.time_s, distance_m: last.distance_m ?? like.distance_m } : like
  }
  const plan = prefillFromPrescribed(planned)
  const before = mine.find((l) => l.set_number === setNumber - 1)
  const sameAsk = JSON.stringify(planned) === JSON.stringify(sets[setNumber - 2] ?? null)
  if (!before || before.outcome === 'skipped' || !sameAsk) return plan
  return { reps: before.reps ?? plan.reps, weight_kg: before.weight_kg ?? plan.weight_kg, time_s: plan.time_s ?? before.time_s, distance_m: before.distance_m ?? plan.distance_m }
}

/**
 * Two timed steps run as one chain — the clock hands over from one to the next without a tap — so a
 * whole interval workout (warm-up, bouts, cool-down) plays by itself with the phone in a pocket.
 * A step that is not timed always waits for the athlete.
 */
export function chained(a: CoachStep, b: CoachStep): boolean {
  return a.work_s !== null && b.work_s !== null
}
