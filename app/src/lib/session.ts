import type { TFunction } from 'i18next'
import type { ActualSetInput, Outcome, SessionListItem, SetLog, SnapshotRow } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'

/**
 * Presentation helpers for sessions (server/session/*). Nothing here decides what a verdict writes
 * — the server does (derive.ts); these turn DTOs into Swedish lines and prefill the adjust form
 * from the prescription the athlete sees.
 */

/** "Klar" / "Justerad" / "Hoppade över" / "—". */
export function verdictLabel(outcome: Outcome | null, t: TFunction): string {
  return t(`sessions:verdict.${outcome ?? 'unanswered'}`)
}

/** The row's verdict from the logs (all sets of a row share it). */
export function verdictOf(logs: SetLog[], position: number): Outcome | null {
  return logs.find((l) => l.position === position)?.outcome ?? null
}

/** "5 av 6 klara" — done + adjusted count as performed. */
export function summaryLabel(s: SessionListItem['summary'], t: TFunction): string {
  return t('sessions:session.progress', { done: s.done + s.adjusted, total: s.rows_total })
}

/** The session's display name: the day label, else the workout name, else "Fritt pass". */
export function sessionTitle(s: Pick<SessionListItem, 'workout' | 'day' | 'program'>, t: TFunction): string {
  return s.day?.label || s.workout.name || t('sessions:session.adhoc')
}

/** Local time-of-day "14:05". */
export function formatTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

/** "tors 20 aug 2026". */
export function formatDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))
}

/** Which actual columns a row uses (from the prescription's first set, else the exercise load type). */
export type ActualField = 'reps' | 'weight_kg' | 'time_s' | 'distance_m'
export function actualFields(row: SnapshotRow): ActualField[] {
  const first = row.prescription.sets?.[0]
  const fields: ActualField[] = []
  if (first?.time_s !== undefined) fields.push('time_s')
  else if (first?.distance_m !== undefined) fields.push('distance_m')
  else fields.push('reps')
  const kind = first?.load?.kind
  if (kind === 'kg' || row.exercise.load_type === 'weight') fields.push('weight_kg')
  return fields
}

/** Prefill of ONE actual set from its prescribed target (mirrors the server's "done" copy — the athlete then edits). */
export function prefillFromPrescribed(s: SetTarget | null | undefined): ActualSetInput {
  if (!s) return {}
  const out: ActualSetInput = {}
  if (s.reps !== undefined) out.reps = s.reps
  else if (s.reps_range) out.reps = s.reps_range.min
  if (s.time_s !== undefined) out.time_s = s.time_s
  if (s.distance_m !== undefined) out.distance_m = s.distance_m
  if (s.load?.kind === 'kg' && s.load.value !== undefined) out.weight_kg = s.load.value
  if (s.rpe !== undefined) out.rpe = s.rpe
  else if (s.load?.kind === 'rpe' && s.load.value !== undefined) out.rpe = s.load.value
  if (s.rir !== undefined) out.rir = s.rir
  else if (s.load?.kind === 'rir' && s.load.value !== undefined) out.rir = s.load.value
  return out
}

/** One line for a performed set: "8 × 82,5 kg · RPE 9" — only what was logged. */
export function actualsLabel(l: Pick<SetLog, 'reps' | 'weight_kg' | 'time_s' | 'distance_m' | 'rpe' | 'rir'>, t: TFunction): string {
  const parts: string[] = []
  const main: string[] = []
  if (l.reps !== null) main.push(String(l.reps))
  if (l.time_s !== null) main.push(t('workouts:summary.seconds', { n: l.time_s }))
  if (l.distance_m !== null) main.push(t('workouts:summary.meters', { n: l.distance_m }))
  if (l.weight_kg !== null) main.push(`${l.weight_kg} kg`)
  if (main.length > 0) parts.push(main.join(' × '))
  if (l.rpe !== null) parts.push(`RPE ${l.rpe}`)
  if (l.rir !== null) parts.push(`RIR ${l.rir}`)
  return parts.join(' · ')
}

/** Parses a decimal typed with comma or dot; empty/NaN → null. */
export function parseNum(s: string): number | null {
  const t = s.trim().replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
