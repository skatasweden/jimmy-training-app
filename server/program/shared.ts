/**
 * Row shapes, DTOs and the shared select lists for programs. Every engine in this folder reads
 * through these and answers `toProgramDto()` / `toProgramSummaryDto()` so the API shape has ONE
 * definition (in-app routes now, /api/v1 later).
 */
import type { ProgramVisibility, ScheduleMode } from './validate.js'
import { toMediaSummary, type MediaObject, type MediaSummary } from '../media/engine.js'
import { coverUrlOf } from '../workout/shared.js'
import { cleanTranslations, type Translations } from '../lib/translations.js'

export const PROGRAM_COLUMNS = 'id, org_id, slug, name, description, translations, category, schedule_mode, length_weeks, is_template, visibility, source_program_id, cover, created_by, created_at, updated_at, deleted_at'

/** Days with an embedded workout summary (PostgREST resource embedding over the FK) incl. its row count. */
export const DAY_SELECT = 'id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional, translations, workout:workouts(id, name, translations, est_duration_min, deleted_at, cover, rows:workout_exercises(count))'

/** The full read: program + days. */
export const PROGRAM_WITH_DAYS_SELECT = `${PROGRAM_COLUMNS}, days:program_days(${DAY_SELECT})`

/** The list read: program + day count. */
export const PROGRAM_SUMMARY_SELECT = `${PROGRAM_COLUMNS}, days:program_days(count)`

export interface ProgramRowRecord {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  translations?: unknown
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  /** private (default) | public — published through the PATCH engine only (spec 2026-08-28 §2.1). */
  visibility: ProgramVisibility
  /** Set only by the follow copy: the public program this one was copied from (null = built here). */
  source_program_id?: string | null
  /** Server-owned (server/media/cover.ts) — never writable through PATCH. */
  cover: MediaObject | null
  created_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface WorkoutSummaryEmbed {
  id: string
  name: string
  translations?: unknown
  est_duration_min: number | null
  deleted_at: string | null
  cover?: MediaObject | null
  rows?: Array<{ count: number }> | null
}

export interface ProgramDayRecord {
  id: string
  workout_id: string | null
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  translations?: unknown
  /** PostgREST embeds a single object for a to-one FK (typed loosely: it may come back as an array in some client versions). */
  workout: WorkoutSummaryEmbed | WorkoutSummaryEmbed[] | null
}

export interface ProgramDayDto {
  id: string
  workout_id: string | null
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  /** The label in other languages (`name` = the label). */
  translations: Translations
  workout: { id: string; name: string; translations: Translations; est_duration_min: number | null; exercise_count: number; deleted: boolean; cover_url: string | null } | null
}

export interface ProgramDto {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  /** The name/description in other languages — `name` is the original (Swedish). */
  translations: Translations
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  visibility: ProgramVisibility
  /** The public program this one is your copy of (set when you followed it) — null when you built it yourself. */
  source_program_id: string | null
  cover: MediaSummary | null
  /** Signed URL (1 h) minted at read time — null without a cover (or if signing failed). */
  cover_url: string | null
  days: ProgramDayDto[]
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface ProgramSummaryDto {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  translations: Translations
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  visibility: ProgramVisibility
  /** The public program this one is your copy of (set when you followed it) — null when you built it yourself. */
  source_program_id: string | null
  cover: MediaSummary | null
  /** Signed URL (1 h) minted at read time — null without a cover (or if signing failed). */
  cover_url: string | null
  day_count: number
  created_by: string | null
  created_at: string
  updated_at: string
}

const NO_URLS: ReadonlyMap<string, string> = new Map()

function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

export function toDayDto(d: ProgramDayRecord, urls: ReadonlyMap<string, string> = NO_URLS): ProgramDayDto {
  const w = one(d.workout)
  return {
    id: d.id,
    workout_id: d.workout_id ?? null,
    sequence_index: d.sequence_index ?? null,
    week_number: d.week_number ?? null,
    weekday: d.weekday ?? null,
    slot: d.slot,
    label: d.label ?? null,
    notes: d.notes ?? null,
    is_optional: !!d.is_optional,
    translations: cleanTranslations(d.translations),
    workout: w ? { id: w.id, name: w.name, translations: cleanTranslations(w.translations), est_duration_min: w.est_duration_min ?? null, exercise_count: w.rows?.[0]?.count ?? 0, deleted: !!w.deleted_at, cover_url: coverUrlOf(w.cover, urls) } : null,
  }
}

/** Every cover a program read references (its own + each day's workout) — input for signCovers, ONE call per request. */
export function programCovers(row: ProgramRowRecord & { days?: ProgramDayRecord[] | null }): Array<MediaObject | null | undefined> {
  return [row.cover, ...(row.days ?? []).map((d) => one(d.workout)?.cover)]
}

/** Sequence days by index; weekly days by (week, weekday, slot). Rows of the "wrong" shape sort last (cannot happen — trigger — but never crash). */
export function sortDays(days: ProgramDayDto[]): ProgramDayDto[] {
  return [...days].sort((a, b) =>
    (a.sequence_index ?? Number.MAX_SAFE_INTEGER) - (b.sequence_index ?? Number.MAX_SAFE_INTEGER) ||
    (a.week_number ?? 0) - (b.week_number ?? 0) ||
    (a.weekday ?? 0) - (b.weekday ?? 0) ||
    a.slot - b.slot,
  )
}

export function toProgramDto(row: ProgramRowRecord & { days?: ProgramDayRecord[] | null }, urls: ReadonlyMap<string, string> = NO_URLS): ProgramDto {
  return {
    id: row.id,
    org_id: row.org_id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    translations: cleanTranslations(row.translations),
    category: row.category ?? null,
    schedule_mode: row.schedule_mode,
    length_weeks: row.length_weeks ?? null,
    is_template: !!row.is_template,
    visibility: row.visibility,
    source_program_id: row.source_program_id ?? null,
    cover: toMediaSummary(row.cover),
    cover_url: coverUrlOf(row.cover, urls),
    days: sortDays((row.days ?? []).map((d) => toDayDto(d, urls))),
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function toProgramSummaryDto(row: ProgramRowRecord & { days?: Array<{ count: number }> | null }, urls: ReadonlyMap<string, string> = NO_URLS): ProgramSummaryDto {
  return {
    id: row.id,
    org_id: row.org_id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    translations: cleanTranslations(row.translations),
    category: row.category ?? null,
    schedule_mode: row.schedule_mode,
    length_weeks: row.length_weeks ?? null,
    is_template: !!row.is_template,
    visibility: row.visibility,
    source_program_id: row.source_program_id ?? null,
    cover: toMediaSummary(row.cover),
    cover_url: coverUrlOf(row.cover, urls),
    day_count: row.days?.[0]?.count ?? 0,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}
