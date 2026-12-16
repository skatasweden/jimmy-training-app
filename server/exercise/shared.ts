/**
 * Row shape, DTO and the shared column list for the exercise library. Every engine in this
 * folder reads through `EXERCISE_COLUMNS` and answers `toExerciseDto()` so the API shape has ONE
 * definition (in-app routes now, /api/v1 later).
 */
import type { Equipment, LoadType, MovementPattern } from './validate.js'
import { cleanTranslations, type ExerciseTranslations } from './translations.js'

export const EXERCISE_COLUMNS =
  'id, org_id, slug, name, name_en, translations, description, movement_pattern, primary_muscles, secondary_muscles, equipment, load_type, video_url, media, code, created_by, created_at, updated_at, deleted_at'

/** A stored media object (server-owned — written only by media.ts). */
export type { MediaObject } from '../media/engine.js'
import type { MediaObject } from '../media/engine.js'

/** The `exercises.media` jsonb — uploaded objects only (the external link is the `video_url` column). */
export interface ExerciseMedia {
  image?: MediaObject | null
  video?: MediaObject | null
}

export interface ExerciseRow {
  id: string
  org_id: string | null
  slug: string
  name: string
  name_en: string | null
  translations: unknown
  description: string | null
  movement_pattern: MovementPattern
  primary_muscles: string[]
  secondary_muscles: string[]
  equipment: Equipment[]
  load_type: LoadType
  video_url: string | null
  media: ExerciseMedia
  code: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

/** What the API returns. Storage paths stay internal — clients get signed URLs from /media-urls. */
export interface ExerciseDto {
  id: string
  org_id: string | null
  slug: string
  name: string
  /** The English name (= translations.en.name) — kept for existing clients. */
  name_en: string | null
  /** The exercise in other languages: { "<code>": { name, description? } }. name/description are Swedish. */
  translations: ExerciseTranslations
  description: string | null
  movement_pattern: MovementPattern
  primary_muscles: string[]
  secondary_muscles: string[]
  equipment: Equipment[]
  load_type: LoadType
  /** External https link (YouTube/Vimeo/…) — the alternative to an uploaded video. */
  video_url: string | null
  media: {
    image: { mime: string; size_bytes: number } | null
    video: { mime: string; size_bytes: number } | null
  }
  code: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export function toExerciseDto(row: ExerciseRow): ExerciseDto {
  const media = row.media && typeof row.media === 'object' ? row.media : {}
  return {
    id: row.id,
    org_id: row.org_id,
    slug: row.slug,
    name: row.name,
    name_en: row.name_en,
    translations: cleanTranslations(row.translations),
    description: row.description,
    movement_pattern: row.movement_pattern,
    primary_muscles: row.primary_muscles ?? [],
    secondary_muscles: row.secondary_muscles ?? [],
    equipment: row.equipment ?? [],
    load_type: row.load_type,
    video_url: row.video_url ?? null,
    media: {
      image: media.image ? { mime: media.image.mime, size_bytes: media.image.size_bytes } : null,
      video: media.video ? { mime: media.video.mime, size_bytes: media.video.size_bytes } : null,
    },
    code: row.code,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

/**
 * Who may change a shared exercise: the account that added it (spec 2026-11-22 §4.4). Everybody
 * else uses it as it is — a rename or delete would change it under every program that uses it.
 * The local service caller (no person) may always.
 */
export function canEditExercise(row: Pick<ExerciseRow, 'created_by'>, actorUserId: string | null): boolean {
  return actorUserId === null || (!!row.created_by && row.created_by.toLowerCase() === actorUserId.toLowerCase())
}
