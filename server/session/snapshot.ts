/**
 * The prescription snapshot (D5) — what a session freezes at start: the workout + its rows AS
 * PRESCRIBED, the planned day and program (when started from an assignment). Built from the SAME
 * WorkoutDto the coach builder reads, so the athlete performs exactly what the coach saved.
 * Exercise description / media are NOT snapshotted (catalog truth, read live by the client).
 * The person's abilities ARE (spec 2026-11-23 §4.5): the effective 1RM / FTP / max heart rate /
 * threshold pace the workout's relative loads need, as they were at start — so an ability changed
 * later never changes what a started session asked for.
 * Pure — no DB.
 */
import type { EffectiveAbilities } from '../ability/metrics.js'
import type { ProgramDayDto } from '../program/shared.js'
import type { ScheduleMode } from '../program/validate.js'
import type { Prescription } from '../workout/prescription.js'
import type { WorkoutDto } from '../workout/shared.js'

export interface SnapshotRow {
  position: number
  /** The template row id (stable across saves) — the §6 session-indexed progression counts on it. */
  workout_exercise_id: string
  exercise_id: string
  exercise: { id: string; name: string; load_type: string; movement_pattern: string }
  superset_group: string | null
  prescription: Prescription
}

export interface Snapshot {
  workout: { id: string; name: string; slug: string; description: string | null; est_duration_min: number | null }
  rows: SnapshotRow[]
  day: {
    id: string
    label: string | null
    notes: string | null
    sequence_index: number | null
    week_number: number | null
    weekday: number | null
    is_optional: boolean
    /** slice "plan queue": the queue item this prescription was started from (history truth). */
    plan_item_id: string | null
    plan_position: number | null
  } | null
  program: { id: string; name: string; schedule_mode: ScheduleMode } | null
  /** The abilities frozen at start (only what the rows need). null = a session started before abilities existed. */
  abilities: EffectiveAbilities | null
}

export function buildSnapshot(
  workout: WorkoutDto,
  day: ProgramDayDto | null,
  program: { id: string; name: string; schedule_mode: ScheduleMode } | null,
  planItem: { id: string; position: number; label: string | null; notes: string | null; is_optional: boolean } | null = null,
  abilities: EffectiveAbilities | null = null,
): Snapshot {
  return {
    workout: { id: workout.id, name: workout.name, slug: workout.slug, description: workout.description ?? null, est_duration_min: workout.est_duration_min ?? null },
    rows: workout.rows.map((r) => ({
      position: r.position,
      workout_exercise_id: r.id,
      exercise_id: r.exercise_id,
      exercise: r.exercise
        ? { id: r.exercise.id, name: r.exercise.name, load_type: r.exercise.load_type, movement_pattern: r.exercise.movement_pattern }
        : { id: r.exercise_id, name: '', load_type: 'weight', movement_pattern: 'other' },
      superset_group: r.superset_group ?? null,
      prescription: r.prescription,
    })),
    day: day
      ? { id: day.id, label: planItem?.label ?? day.label, notes: planItem?.notes ?? day.notes, sequence_index: day.sequence_index, week_number: day.week_number, weekday: day.weekday, is_optional: planItem?.is_optional ?? day.is_optional, plan_item_id: planItem?.id ?? null, plan_position: planItem?.position ?? null }
      : planItem
        ? { id: planItem.id, label: planItem.label, notes: planItem.notes, sequence_index: null, week_number: null, weekday: null, is_optional: planItem.is_optional, plan_item_id: planItem.id, plan_position: planItem.position }
        : null,
    program: program ? { id: program.id, name: program.name, schedule_mode: program.schedule_mode } : null,
    abilities,
  }
}

/** Defensive reader for a stored snapshot (jsonb): rows sorted by position; a malformed blob → empty rows. */
export function readSnapshot(raw: unknown): Snapshot {
  const s = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<Snapshot>
  const rows = Array.isArray(s.rows) ? [...(s.rows as SnapshotRow[])].sort((a, b) => a.position - b.position) : []
  return {
    workout: s.workout ?? { id: '', name: '', slug: '', description: null, est_duration_min: null },
    rows,
    day: s.day ?? null,
    program: s.program ?? null,
    abilities: s.abilities && typeof s.abilities === 'object' && !Array.isArray(s.abilities) ? s.abilities : null,
  }
}
