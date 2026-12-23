/**
 * Explore DTOs — the allow-list shapes any signed-in user may see of PUBLISHED content
 * (spec 2026-08-28 §2.2–2.3, G8). Deliberately minimal: no org internals, no storage paths, no
 * timestamps, and no internal ids except the program's own id, the creator org id (the
 * filterable creator identity) and an exercise's id on the shared list (2026-12-16 — public anyway). Everything else is closed by construction.
 */
import type { ScheduleMode } from '../program/validate.js'
import type { WorkoutBlocks } from '../workout/blocks.js'
import type { Prescription } from '../workout/prescription.js'
import type { RatingSummaryDto } from '../review/engine.js'
import type { Translations } from '../lib/translations.js'

export const EXPLORE_LIMIT_DEFAULT = 100
export const EXPLORE_LIMIT_MAX = 200
/** How many public programs a sort on rating (and the category list) reads at most. */
export const EXPLORE_RATING_SORT_WINDOW = 1000

export interface ExploreCreator {
  org_id: string
  /** The person behind a personal space (opens their profile); null for an old shared organization. */
  user_id: string | null
  name: string
  /** Signed URL (1 h) of their profile picture; null without one. */
  avatar_url: string | null
}

/** A category in use among the public programs, with how many use it. */
export interface ExploreCategoryDto {
  name: string
  count: number
}

export interface ExploreProgramSummaryDto {
  id: string
  name: string
  description: string | null
  /** The name/description in other languages (`name` is the original). */
  translations: Translations
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  day_count: number
  cover_url: string | null
  creator: ExploreCreator
  /** Calculated on read from program_reviews (server/review/). */
  rating: RatingSummaryDto
}

export interface ExploreExerciseDto {
  /** The exercise of the shared list (its names in every language: GET /exercises/names). */
  id: string
  name: string
  description: string | null
  translations: Translations
  /** External https link (YouTube/Vimeo …). */
  video_url: string | null
  /** 1 h signed URLs for uploaded media — null when absent or signing failed. */
  media: { image_url: string | null; video_url: string | null }
}

export interface ExploreRowDto {
  position: number
  superset_group: string | null
  prescription: Prescription
  exercise: ExploreExerciseDto
}

export interface ExploreWorkoutDto {
  name: string
  translations: Translations
  est_duration_min: number | null
  cover_url: string | null
  /** How a block runs, by superset letter (server/workout/blocks.ts). {} = ordinary sets. */
  blocks: WorkoutBlocks
  rows: ExploreRowDto[]
}

export interface ExploreDayDto {
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  /** The label in other languages (`name` = the label). */
  translations: Translations
  notes: string | null
  is_optional: boolean
  workout: ExploreWorkoutDto | null
}

export interface ExploreProgramDto extends ExploreProgramSummaryDto {
  days: ExploreDayDto[]
}

/** The closure of one of YOUR programs (any visibility) — `rating` is the public program's (yours, or the one your copy came from). */
export interface OwnProgramContentDto extends ExploreProgramDto {
  visibility: 'private' | 'public'
  /** The public program this is your copy of; null when you built it. */
  source_program_id: string | null
  /** Who made the program your copy came from (while it is live); null otherwise. */
  source_creator: ExploreCreator | null
}
