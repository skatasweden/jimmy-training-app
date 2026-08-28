/**
 * Explore DTOs — the allow-list shapes any signed-in user may see of PUBLISHED content
 * (spec 2026-08-28 §2.2–2.3, G8). Deliberately minimal: no org internals, no storage paths, no
 * timestamps, and no internal ids except the program's own id and the creator org id (the
 * filterable creator identity). Everything else is closed by construction.
 */
import type { ScheduleMode } from '../program/validate.js'
import type { Prescription } from '../workout/prescription.js'

export const EXPLORE_LIMIT_DEFAULT = 100
export const EXPLORE_LIMIT_MAX = 200

export interface ExploreCreator {
  org_id: string
  name: string
}

export interface ExploreProgramSummaryDto {
  id: string
  name: string
  description: string | null
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  day_count: number
  cover_url: string | null
  creator: ExploreCreator
}

export interface ExploreExerciseDto {
  name: string
  description: string | null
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
  est_duration_min: number | null
  cover_url: string | null
  rows: ExploreRowDto[]
}

export interface ExploreDayDto {
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  workout: ExploreWorkoutDto | null
}

export interface ExploreProgramDto extends ExploreProgramSummaryDto {
  days: ExploreDayDto[]
}
