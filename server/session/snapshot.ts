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
import type { EffectiveAbilities, OneRmInUse } from '../ability/metrics.js'
import type { ProgramDayDto } from '../program/shared.js'
import type { ScheduleMode } from '../program/validate.js'
import type { Translations } from '../lib/translations.js'
import { readBlocks, type WorkoutBlocks } from '../workout/blocks.js'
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
  /**
   * Set when the person swapped the exercise during the session (2026-12-17): the exercise the
   * plan asked for. `exercise_id` / `exercise` are then the one that is done instead. Never stored
   * in the snapshot itself — applySwaps() adds it from `workout_sessions.row_swaps` on read.
   */
  swapped_from?: { id: string; name: string; load_type: string; movement_pattern: string } | null
}

/**
 * One swapped exercise as `workout_sessions.row_swaps` keeps it (per snapshot row position).
 * `one_rm_kg` = the person's max in it when they swapped, when the row's % loads need one: the
 * abilities frozen at start only know the planned exercises.
 */
export interface SwappedExercise { id: string; name: string; load_type: string; movement_pattern: string; one_rm_kg?: OneRmInUse }

export interface Snapshot {
  /** `translations`: the name/description in other languages (absent in a session started before 2026-12-23). */
  workout: { id: string; name: string; slug: string; description: string | null; translations?: Translations; est_duration_min: number | null }
  rows: SnapshotRow[]
  /** How each superset block runs (server/workout/blocks.ts), as it was at start. {} = ordinary sets. */
  blocks: WorkoutBlocks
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
    workout: { id: workout.id, name: workout.name, slug: workout.slug, description: workout.description ?? null, translations: workout.translations ?? {}, est_duration_min: workout.est_duration_min ?? null },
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
    blocks: workout.blocks ?? {},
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
    blocks: readBlocks(s.blocks),
    day: s.day ?? null,
    program: s.program ?? null,
    abilities: s.abilities && typeof s.abilities === 'object' && !Array.isArray(s.abilities) ? s.abilities : null,
  }
}

/** Defensive reader for `workout_sessions.row_swaps`: position → the exercise done instead. */
export function readSwaps(raw: unknown): Map<number, SwappedExercise> {
  const out = new Map<number, SwappedExercise>()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const position = Number(k)
    const e = v as Partial<SwappedExercise> | null
    if (!Number.isInteger(position) || !e || typeof e.id !== 'string') continue
    out.set(position, {
      id: e.id, name: typeof e.name === 'string' ? e.name : '', load_type: typeof e.load_type === 'string' ? e.load_type : 'weight', movement_pattern: typeof e.movement_pattern === 'string' ? e.movement_pattern : 'other',
      ...(typeof e.one_rm_kg?.value === 'number' ? { one_rm_kg: e.one_rm_kg } : {}),
    })
  }
  return out
}

/** A prescription done in another exercise: its kilos were meant for the planned one, so every kg load is free. */
export function withoutKilos(p: Prescription): Prescription {
  if (!Array.isArray(p?.sets)) return p
  return {
    ...p,
    sets: p.sets.map((s) => {
      const { women, ...set } = s
      const { kg: _kg, ...pair } = women ?? {}
      return { ...set, ...(Object.keys(pair).length > 0 ? { women: pair } : {}), load: s.load?.kind === 'kg' ? { kind: 'free' } : s.load }
    }),
  }
}

/**
 * The session as the person is doing it: the snapshot rows with the exercises swapped during the
 * session (the plan's exercise kept as `swapped_from`, its kilos gone) and the person's max in them
 * beside the frozen ones. Pure. The logs written for a swapped row carry the new exercise's id.
 */
export function applySwaps(snapshot: Snapshot, rawSwaps: unknown): Snapshot {
  const swaps = readSwaps(rawSwaps)
  if (swaps.size === 0) return snapshot
  const maxes = Object.fromEntries([...swaps.values()].flatMap((e) => (e.one_rm_kg ? [[e.id, e.one_rm_kg]] : [])))
  return {
    ...snapshot,
    rows: snapshot.rows.map((r) => {
      const to = swaps.get(r.position)
      if (!to) return r
      const { one_rm_kg: _max, ...exercise } = to
      return { ...r, exercise_id: to.id, exercise, swapped_from: r.exercise, prescription: withoutKilos(r.prescription) }
    }),
    abilities: Object.keys(maxes).length > 0 ? { ...snapshot.abilities, one_rm_kg: { ...maxes, ...snapshot.abilities?.one_rm_kg } } : snapshot.abilities,
  }
}

/** Defensive reader for `workout_sessions.row_order`: integers only, or null (the plan's order). */
export function readRowOrder(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null
  const order = raw.map(Number).filter((n) => Number.isInteger(n))
  return order.length > 0 ? order : null
}
