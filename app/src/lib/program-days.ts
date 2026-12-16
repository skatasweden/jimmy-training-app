/**
 * Frontend-only helpers for the program editors (slice 5): the `DayDraft` the builders hold,
 * conversion to/from the API day shape, cell grouping for the weekly grid, titles. No business
 * rule lives here — positions and slots are derived by the server from array order (D4).
 */
import type { ProgramDay, ProgramDayInput } from '@/hooks/usePrograms'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import { cleanTranslationInput } from '@/components/language/TranslationFields'
import type { Translations } from '@/lib/content-name'

export interface DayWorkoutRef {
  id: string
  name: string
  est_duration_min: number | null
  exercise_count: number
  deleted: boolean
}

export interface DayDraft {
  /** Stable React key: the server id for existing days, a fresh uuid for new ones. */
  key: string
  id?: string
  workout: DayWorkoutRef | null
  /** weekly only (1..length_weeks); null in sequence mode */
  week_number: number | null
  /** weekly only (ISO 1 = Monday … 7 = Sunday); null in sequence mode */
  weekday: number | null
  label: string
  notes: string
  is_optional: boolean
  /** The label in other languages (each entry's `name`). Optional: the builders' own drafts start without. */
  translations?: Translations
}

/** ISO weekdays in display order (Monday first). Labels come from `programs:weekday.<n>`. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2))

export function draftFromDay(d: ProgramDay): DayDraft {
  return {
    key: d.id,
    id: d.id,
    workout: d.workout ? { id: d.workout.id, name: d.workout.name, est_duration_min: d.workout.est_duration_min, exercise_count: d.workout.exercise_count, deleted: d.workout.deleted } : null,
    week_number: d.week_number,
    weekday: d.weekday,
    label: d.label ?? '',
    notes: d.notes ?? '',
    is_optional: d.is_optional,
    translations: d.translations ?? {},
  }
}

/** A new workout day (sequence: no cell; weekly: pass the cell). */
export function newWorkoutDraft(w: WorkoutSummary, cell: { week_number: number; weekday: number } | null = null): DayDraft {
  return {
    key: newKey(),
    workout: { id: w.id, name: w.name, est_duration_min: w.est_duration_min, exercise_count: w.exercise_count, deleted: false },
    week_number: cell?.week_number ?? null,
    weekday: cell?.weekday ?? null,
    label: '',
    notes: '',
    is_optional: false,
  }
}

/** A rest marker: no workout, a label (default supplied by the caller — "Vila"). */
export function newRestDraft(label: string, cell: { week_number: number; weekday: number } | null = null): DayDraft {
  return { key: newKey(), workout: null, week_number: cell?.week_number ?? null, weekday: cell?.weekday ?? null, label, notes: '', is_optional: false }
}

/** Draft → the API body. Sequence drafts never carry week/weekday (the server refuses them there). */
export function dayFromDraft(d: DayDraft): ProgramDayInput {
  const out: ProgramDayInput = {
    workout_id: d.workout?.id ?? null,
    label: d.label.trim() || null,
    notes: d.notes.trim() || null,
    is_optional: d.is_optional,
    // Always sent: the save replaces the days, so a day sent without them would lose them.
    translations: d.label.trim() ? cleanTranslationInput(d.translations ?? {}) : {},
  }
  if (d.id) out.id = d.id
  if (d.week_number !== null && d.weekday !== null) {
    out.week_number = d.week_number
    out.weekday = d.weekday
  }
  return out
}

/** A day is valid when it has a workout or a label (server D5). Returns an error key or null. */
export function validateDayDraft(d: DayDraft): 'dayNeedsContent' | null {
  if (!d.workout && d.label.trim().length === 0) return 'dayNeedsContent'
  return null
}

/** The line shown for a day: label if given, else the workout name, else the rest fallback. */
export function dayTitle(d: DayDraft, restFallback: string): string {
  const label = d.label.trim()
  if (label) return label
  if (d.workout) return d.workout.name
  return restFallback
}

/** Cell key for the weekly grid. */
export const cellKey = (week: number, weekday: number) => `${week}:${weekday}`

/** Group weekly drafts by cell, preserving array order inside each cell (that order = slots). */
export function groupByCell(drafts: DayDraft[]): Map<string, DayDraft[]> {
  const m = new Map<string, DayDraft[]>()
  for (const d of drafts) {
    if (d.week_number === null || d.weekday === null) continue
    const k = cellKey(d.week_number, d.weekday)
    const list = m.get(k)
    if (list) list.push(d)
    else m.set(k, [d])
  }
  return m
}

/** Highest planned week among drafts (0 when none) — "remove last week" is offered only above it. */
export function maxPlannedWeek(drafts: DayDraft[]): number {
  let max = 0
  for (const d of drafts) if (d.week_number !== null && d.week_number > max) max = d.week_number
  return max
}
