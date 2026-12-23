/**
 * Row shapes, DTOs and the shared select lists for workouts. Every engine in this folder reads
 * through these and answers `toWorkoutDto()` / `toWorkoutSummaryDto()` so the API shape has ONE
 * definition (in-app routes now, /api/v1 later).
 */
import { buildCoachScript, type CoachScript } from '../coach/script.js'
import { readBlocks, type WorkoutBlocks } from './blocks.js'
import type { Prescription } from './prescription.js'
import { toMediaSummary, type MediaObject, type MediaSummary } from '../media/engine.js'
import { cleanTranslations, type Translations } from '../lib/translations.js'

export const WORKOUT_COLUMNS = 'id, org_id, slug, name, description, translations, est_duration_min, tags, blocks, cover, created_by, created_at, updated_at, deleted_at'

/** Rows with an embedded exercise summary (PostgREST resource embedding over the FK). */
export const ROW_SELECT = 'id, position, exercise_id, superset_group, prescription, exercise:exercises(id, name, load_type, movement_pattern, deleted_at)'

/** The full read: workout + ordered rows. */
export const WORKOUT_WITH_ROWS_SELECT = `${WORKOUT_COLUMNS}, rows:workout_exercises(${ROW_SELECT})`

/** The list read: workout + row count. */
export const WORKOUT_SUMMARY_SELECT = `${WORKOUT_COLUMNS}, rows:workout_exercises(count)`

export interface WorkoutRowRecord {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  translations?: unknown
  est_duration_min: number | null
  tags: string[]
  /** How each superset block runs (blocks.ts) — written with the rows. */
  blocks?: unknown
  /** Server-owned (server/media/cover.ts) — never writable through PATCH. */
  cover: MediaObject | null
  created_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface ExerciseSummary {
  id: string
  name: string
  load_type: string
  movement_pattern: string
  deleted_at: string | null
}

export interface WorkoutExerciseRecord {
  id: string
  position: number
  exercise_id: string
  superset_group: string | null
  prescription: Prescription
  /** PostgREST embeds a single object for a to-one FK (typed loosely: it may come back as an array in some client versions). */
  exercise: ExerciseSummary | ExerciseSummary[] | null
}

export interface WorkoutRowDto {
  id: string
  position: number
  exercise_id: string
  superset_group: string | null
  prescription: Prescription
  exercise: { id: string; name: string; load_type: string; movement_pattern: string; deleted: boolean } | null
}

export interface WorkoutDto {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  /** The name/description in other languages — `name` is the original (Swedish). */
  translations: Translations
  est_duration_min: number | null
  tags: string[]
  cover: MediaSummary | null
  /** Signed URL (1 h) minted at read time — null without a cover (or if signing failed). */
  cover_url: string | null
  rows: WorkoutRowDto[]
  /** How a block runs, by superset letter: for time, amrap, emom (server/workout/blocks.ts). {} = ordinary sets. */
  blocks: WorkoutBlocks
  /** How the training page will run these rows: the ordered steps with their clocks, totals and warnings (server/coach/script.ts). */
  coach: CoachScript
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface WorkoutSummaryDto {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  translations: Translations
  est_duration_min: number | null
  tags: string[]
  cover: MediaSummary | null
  /** Signed URL (1 h) minted at read time — null without a cover (or if signing failed). */
  cover_url: string | null
  exercise_count: number
  created_by: string | null
  created_at: string
  updated_at: string
}

const NO_URLS: ReadonlyMap<string, string> = new Map()

/** The signed URL of a stored cover from a path → url map (server/media/cover.ts signCovers). */
export function coverUrlOf(cover: MediaObject | null | undefined, urls: ReadonlyMap<string, string>): string | null {
  return cover?.path ? urls.get(cover.path) ?? null : null
}

function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

export function toRowDto(r: WorkoutExerciseRecord): WorkoutRowDto {
  const ex = one(r.exercise)
  return {
    id: r.id,
    position: r.position,
    exercise_id: r.exercise_id,
    superset_group: r.superset_group ?? null,
    prescription: r.prescription,
    exercise: ex ? { id: ex.id, name: ex.name, load_type: ex.load_type, movement_pattern: ex.movement_pattern, deleted: !!ex.deleted_at } : null,
  }
}

export function toWorkoutDto(row: WorkoutRowRecord & { rows?: WorkoutExerciseRecord[] | null }, urls: ReadonlyMap<string, string> = NO_URLS): WorkoutDto {
  const rows = [...(row.rows ?? [])].sort((a, b) => a.position - b.position).map(toRowDto)
  const blocks = readBlocks(row.blocks)
  return {
    id: row.id,
    org_id: row.org_id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    translations: cleanTranslations(row.translations),
    est_duration_min: row.est_duration_min,
    tags: row.tags ?? [],
    cover: toMediaSummary(row.cover),
    cover_url: coverUrlOf(row.cover, urls),
    rows,
    blocks,
    coach: buildCoachScript(rows, null, undefined, null, blocks),
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function toWorkoutSummaryDto(row: WorkoutRowRecord & { rows?: Array<{ count: number }> | null }, urls: ReadonlyMap<string, string> = NO_URLS): WorkoutSummaryDto {
  return {
    id: row.id,
    org_id: row.org_id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    translations: cleanTranslations(row.translations),
    est_duration_min: row.est_duration_min,
    tags: row.tags ?? [],
    cover: toMediaSummary(row.cover),
    cover_url: coverUrlOf(row.cover, urls),
    exercise_count: row.rows?.[0]?.count ?? 0,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}
