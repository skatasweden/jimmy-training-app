import type { TFunction } from 'i18next'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'
import type { ContentNames } from '@/hooks/useContentName'

/**
 * Presentation helpers for the server-computed plan (server/assignment-plan/next.ts). Nothing
 * here decides what is "next" — the server did; these only turn the DTO into Swedish sentences.
 */

/** ISO weekday 1–7 → locale key (assignments:weekday.N). */
export function weekdayKey(weekday: number): string {
  return `weekday.${weekday}`
}

/** The item's display name: label if set, else the workout name, else the rest fallback. */
export function itemName(item: PlanItem, t: TFunction, n: Pick<ContentNames, 'workout' | 'day'>): string {
  if (item.label) return n.day(item) ?? item.label
  if (item.workout) return n.workout(item.workout)
  return t('assignments:day.rest')
}

/** Meta line under an item: "3 övningar · 45 min" — empty for rest markers. */
export function itemMeta(item: PlanItem, t: TFunction): string {
  if (!item.workout) return ''
  const parts = [t('assignments:day.exercises', { count: item.workout.exercise_count })]
  if (item.workout.est_duration_min) parts.push(t('assignments:day.minutes', { n: item.workout.est_duration_min }))
  return parts.join(' · ')
}

/** "12 av 48 klara" / "Börjar fre 27 nov." / "Klart" — the one-line position label. */
export function progressLabel(plan: Plan | null, t: TFunction, locale: string): string {
  if (!plan || plan.total_required === 0) return ''
  if (plan.phase === 'ended') return t('assignments:progress.ended')
  if (plan.phase === 'upcoming') return t('assignments:progress.upcoming', { date: plan.next_date ? formatShortDate(plan.next_date, locale) : '' })
  return t('assignments:queue.progress', { done: plan.done_count, total: plan.total_required })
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
