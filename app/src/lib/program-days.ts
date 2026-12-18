/**
 * Frontend-only helpers for the program editors (slice 5): the `DayDraft` the builders hold,
 * conversion to/from the API day shape, cell grouping for the weekly grid, titles. No business
 * rule lives here — positions and slots are derived by the server from array order (D4).
 */
import { PROGRAM_LIMITS, type ProgramDay, type ProgramDayInput } from '@/hooks/usePrograms'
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

// ── Duplicating (spec 2026-12-18 §8.4) ──────────────────────────────────────────────────────────
// Pure draft transforms; the editor saves the result through the ONE days PUT like any other
// structural change. A copy is a new day: a fresh key and no id, so the server inserts it.

/** The same day as a new one: a fresh key, no id, everything else (workout ref, label, notes, valfritt, translations) kept. */
function copyOf(d: DayDraft, over: Partial<DayDraft> = {}): DayDraft {
  const { id: _id, ...rest } = d
  return { ...rest, ...(d.translations ? { translations: { ...d.translations } } : {}), ...over, key: newKey() }
}

/** A copy of the day (fresh key, no id, same workout ref/label/notes/is_optional/translations), right after the original. */
export function duplicateDay(drafts: DayDraft[], key: string): DayDraft[] {
  const i = drafts.findIndex((d) => d.key === key)
  if (i < 0) return drafts
  const next = [...drafts]
  next.splice(i + 1, 0, copyOf(drafts[i]!))
  return next
}

/** The days of `week` in array order (= slot order per cell). */
export function weekDays(drafts: DayDraft[], week: number): DayDraft[] {
  return drafts.filter((d) => d.week_number === week)
}

/**
 * Copies every day of week `from` into week `to` (same weekday, same slot order).
 * replace: week `to`'s own days are removed first. append: they stay; the copies follow them in each cell.
 * remap (optional): replaces each copy's workout ref (own copies). from === to → unchanged.
 */
export function copyWeek(
  drafts: DayDraft[],
  from: number,
  to: number,
  mode: 'replace' | 'append',
  remap?: (w: DayWorkoutRef) => DayWorkoutRef,
): DayDraft[] {
  if (from === to) return drafts
  const source = weekDays(drafts, from)
  if (source.length === 0) return drafts
  const copies = source.map((d) => copyOf(d, { week_number: to, workout: d.workout && remap ? remap(d.workout) : d.workout }))
  // Appending after everything keeps the target's own days first in each cell (array order = slot order).
  const kept = mode === 'replace' ? drafts.filter((d) => d.week_number !== to) : drafts
  return [...kept, ...copies]
}

/** True when `n` more days fit under PROGRAM_LIMITS.daysMax (400). */
export function canAddDays(drafts: DayDraft[], n: number): boolean {
  return drafts.length + Math.max(0, n) <= PROGRAM_LIMITS.daysMax
}

/**
 * The key an open day sheet should follow after the drafts changed. A save gives a new day its
 * server id as its key (the editor's adoption); the day stays at the same index, so the sheet
 * follows it there instead of closing. Anything else (removed, replaced) → null.
 */
export function followAdoptedKey(prev: DayDraft[], next: DayDraft[], key: string | null): string | null {
  if (key === null) return null
  if (next.some((d) => d.key === key)) return key
  const i = prev.findIndex((d) => d.key === key)
  const was = prev[i]
  const now = next[i]
  if (!was || !now || was.id || prev.length !== next.length) return null
  const adopted = !!now.id && now.key === now.id && !prev.some((d) => d.key === now.key)
    && (now.workout?.id ?? null) === (was.workout?.id ?? null) && now.week_number === was.week_number && now.weekday === was.weekday
  return adopted ? now.key : null
}
