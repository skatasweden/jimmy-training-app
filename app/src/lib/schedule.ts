import type { TFunction } from 'i18next'
import type { ProgramDay } from '@/hooks/usePrograms'
import type { Assignment, Schedule } from '@/hooks/useAssignments'

/**
 * Presentation helpers for the server-computed schedule (server/program-schedule/next.ts). Nothing
 * here decides what is "next" — the server did; these only turn the DTO into Swedish sentences.
 */

/** ISO weekday 1–7 → locale key (assignments:weekday.N). */
export function weekdayKey(weekday: number): string {
  return `weekday.${weekday}`
}

/** "Dag 3 av 12" / "Vecka 2 av 6" / "Klart" — the one-line position label. */
export function progressLabel(schedule: Schedule | null, t: TFunction): string {
  if (!schedule) return ''
  if (schedule.phase === 'ended') return t('assignments:progress.ended')
  if (schedule.mode === 'sequence') return t('assignments:progress.sequence', { done: schedule.progress.done + 1, total: schedule.progress.total })
  if (schedule.phase === 'upcoming') return t('assignments:progress.upcoming', { date: schedule.next_date ?? '' })
  return t('assignments:progress.weekly', { week: schedule.progress.done, total: schedule.progress.total })
}

/** The day's display name: label if set, else the workout name, else the rest fallback. */
export function dayName(day: ProgramDay, t: TFunction): string {
  if (day.label) return day.label
  if (day.workout) return day.workout.name
  return t('assignments:day.rest')
}

/** Meta line under a day: "3 övningar · 45 min" — empty for rest markers. */
export function dayMeta(day: ProgramDay, t: TFunction): string {
  if (!day.workout) return ''
  const parts = [t('assignments:day.exercises', { count: day.workout.exercise_count })]
  if (day.workout.est_duration_min) parts.push(t('assignments:day.minutes', { n: day.workout.est_duration_min }))
  return parts.join(' · ')
}

/** Local `YYYY-MM-DD` → "tors 20 aug" (sv) via Intl — display only. */
export function formatShortDate(iso: string, locale: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(date)
}

/** True while the assignment is being followed. */
export function isOpen(a: Pick<Assignment, 'status'>): boolean {
  return a.status === 'active' || a.status === 'paused'
}

/** Sequence plan view: which days are done (index ≤ cursor). */
export function isDayDone(day: ProgramDay, schedule: Schedule | null): boolean {
  return schedule?.mode === 'sequence' && day.sequence_index !== null && schedule.cursor !== null && day.sequence_index <= schedule.cursor
}
