/**
 * Exercise input validation — the closed lists (mirrored 1:1 by the DB CHECKs in
 * supabase/migrations/20260818000005_exercises.sql) and the ONE normaliser used by create AND
 * update. Decisions live here (TS); the DB only refuses what slips past.
 *
 * `movement_pattern` is the Phase 1 stand-in for the top level of the Phase 2 exercise chart
 * (docs/DOMAIN-MODEL.md §5); `load_type` decides which set_log fields a logged set uses (§3.1).
 */

export const MOVEMENT_PATTERNS = ['squat', 'hinge', 'push_h', 'push_v', 'pull_h', 'pull_v', 'carry', 'core', 'locomotion', 'other'] as const
export type MovementPattern = (typeof MOVEMENT_PATTERNS)[number]

export const LOAD_TYPES = ['weight', 'bodyweight', 'time', 'distance', 'reps_only'] as const
export type LoadType = (typeof LOAD_TYPES)[number]

export const EQUIPMENT = [
  'barbell', 'dumbbell', 'kettlebell', 'bodyweight', 'machine', 'cable', 'band',
  'sled', 'bike', 'rower', 'ski_erg', 'trx', 'box', 'medicine_ball', 'other',
] as const
export type Equipment = (typeof EQUIPMENT)[number]

export const EXERCISE_NAME_MAX = 120
export const EXERCISE_DESCRIPTION_MAX = 4000
export const TAG_MAX_COUNT = 20
export const TAG_MAX_LENGTH = 40
export const VIDEO_URL_MAX = 500

/** The client-writable fields (G5 positive allow-list). Server-owned: id, org_id, slug, media.image/video, is_global, code, created_by, timestamps, deleted_at. */
export const WRITABLE_FIELDS = [
  'name', 'name_en', 'translations', 'description', 'movement_pattern', 'load_type', 'equipment',
  'primary_muscles', 'secondary_muscles', 'video_url',
] as const
export type WritableField = (typeof WRITABLE_FIELDS)[number]

export interface ExerciseInput {
  name: string
  name_en: string | null
  description: string | null
  movement_pattern: MovementPattern
  load_type: LoadType
  equipment: Equipment[]
  primary_muscles: string[]
  secondary_muscles: string[]
  /** External https link (YouTube/Vimeo/…). Stored under media.video_url. */
  video_url: string | null
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string }

function isIn<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}

function optionalText(v: unknown, max: number, field: string): ValidationResult<string | null> {
  if (v === undefined || v === null) return { ok: true, value: null }
  if (typeof v !== 'string') return { ok: false, error: `invalid_${field}` }
  const t = v.trim()
  if (t.length === 0) return { ok: true, value: null }
  if (t.length > max) return { ok: false, error: `invalid_${field}` }
  return { ok: true, value: t }
}

/** Free tags: array of trimmed, non-empty, de-duplicated strings, capped in count and length. */
function tags(v: unknown, field: string): ValidationResult<string[]> {
  if (v === undefined || v === null) return { ok: true, value: [] }
  if (!Array.isArray(v)) return { ok: false, error: `invalid_${field}` }
  const out: string[] = []
  for (const item of v) {
    if (typeof item !== 'string') return { ok: false, error: `invalid_${field}` }
    const t = item.trim()
    if (t.length === 0) continue
    if (t.length > TAG_MAX_LENGTH) return { ok: false, error: `invalid_${field}` }
    if (!out.includes(t)) out.push(t)
  }
  if (out.length > TAG_MAX_COUNT) return { ok: false, error: `invalid_${field}` }
  return { ok: true, value: out }
}

/** https only, no credentials, bounded length — a link the athlete's browser will open. */
export function normalizeVideoUrl(v: unknown): ValidationResult<string | null> {
  if (v === undefined || v === null) return { ok: true, value: null }
  if (typeof v !== 'string') return { ok: false, error: 'invalid_video_url' }
  const t = v.trim()
  if (t.length === 0) return { ok: true, value: null }
  if (t.length > VIDEO_URL_MAX) return { ok: false, error: 'invalid_video_url' }
  let url: URL
  try {
    url = new URL(t)
  } catch {
    return { ok: false, error: 'invalid_video_url' }
  }
  if (url.protocol !== 'https:' || url.username || url.password) return { ok: false, error: 'invalid_video_url' }
  return { ok: true, value: url.toString() }
}

/**
 * Full validation for CREATE: every field resolved (defaults applied). Unknown keys are ignored
 * here — the routes copy through WRITABLE_FIELDS first, so nothing else ever reaches this point.
 */
export function normalizeExerciseInput(body: unknown): ValidationResult<ExerciseInput> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  if (typeof b.name !== 'string') return { ok: false, error: 'invalid_name' }
  const name = b.name.trim()
  if (name.length === 0 || name.length > EXERCISE_NAME_MAX) return { ok: false, error: 'invalid_name' }

  const nameEn = optionalText(b.name_en, EXERCISE_NAME_MAX, 'name_en')
  if (!nameEn.ok) return nameEn
  const description = optionalText(b.description, EXERCISE_DESCRIPTION_MAX, 'description')
  if (!description.ok) return description

  const movement = b.movement_pattern === undefined || b.movement_pattern === null ? 'other' : b.movement_pattern
  if (!isIn(MOVEMENT_PATTERNS, movement)) return { ok: false, error: 'invalid_movement_pattern' }
  const loadType = b.load_type === undefined || b.load_type === null ? 'weight' : b.load_type
  if (!isIn(LOAD_TYPES, loadType)) return { ok: false, error: 'invalid_load_type' }

  const equipment = tags(b.equipment, 'equipment')
  if (!equipment.ok) return equipment
  for (const e of equipment.value) if (!isIn(EQUIPMENT, e)) return { ok: false, error: 'invalid_equipment' }

  const primary = tags(b.primary_muscles, 'primary_muscles')
  if (!primary.ok) return primary
  const secondary = tags(b.secondary_muscles, 'secondary_muscles')
  if (!secondary.ok) return secondary
  const videoUrl = normalizeVideoUrl(b.video_url)
  if (!videoUrl.ok) return videoUrl

  return {
    ok: true,
    value: {
      name,
      name_en: nameEn.value,
      description: description.value,
      movement_pattern: movement,
      load_type: loadType,
      equipment: equipment.value as Equipment[],
      primary_muscles: primary.value,
      secondary_muscles: secondary.value,
      video_url: videoUrl.value,
    },
  }
}

/**
 * Partial validation for PATCH: only the keys present are validated and returned. `name` may not
 * be cleared. Returns `no_valid_fields` when nothing writable was sent.
 */
export function normalizeExercisePatch(body: unknown): ValidationResult<Partial<ExerciseInput>> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const out: Partial<ExerciseInput> = {}

  if ('name' in b) {
    if (typeof b.name !== 'string') return { ok: false, error: 'invalid_name' }
    const name = b.name.trim()
    if (name.length === 0 || name.length > EXERCISE_NAME_MAX) return { ok: false, error: 'invalid_name' }
    out.name = name
  }
  if ('name_en' in b) {
    const r = optionalText(b.name_en, EXERCISE_NAME_MAX, 'name_en')
    if (!r.ok) return r
    out.name_en = r.value
  }
  if ('description' in b) {
    const r = optionalText(b.description, EXERCISE_DESCRIPTION_MAX, 'description')
    if (!r.ok) return r
    out.description = r.value
  }
  if ('movement_pattern' in b) {
    if (!isIn(MOVEMENT_PATTERNS, b.movement_pattern)) return { ok: false, error: 'invalid_movement_pattern' }
    out.movement_pattern = b.movement_pattern
  }
  if ('load_type' in b) {
    if (!isIn(LOAD_TYPES, b.load_type)) return { ok: false, error: 'invalid_load_type' }
    out.load_type = b.load_type
  }
  if ('equipment' in b) {
    const r = tags(b.equipment, 'equipment')
    if (!r.ok) return r
    for (const e of r.value) if (!isIn(EQUIPMENT, e)) return { ok: false, error: 'invalid_equipment' }
    out.equipment = r.value as Equipment[]
  }
  if ('primary_muscles' in b) {
    const r = tags(b.primary_muscles, 'primary_muscles')
    if (!r.ok) return r
    out.primary_muscles = r.value
  }
  if ('secondary_muscles' in b) {
    const r = tags(b.secondary_muscles, 'secondary_muscles')
    if (!r.ok) return r
    out.secondary_muscles = r.value
  }
  if ('video_url' in b) {
    const r = normalizeVideoUrl(b.video_url)
    if (!r.ok) return r
    out.video_url = r.value
  }
  if (Object.keys(out).length === 0) return { ok: false, error: 'no_valid_fields' }
  return { ok: true, value: out }
}

/** name_en is stored as translations.en (a generated column mirrors it) — strip it before a write. */
export function withoutNameEn<T extends { name_en?: string | null }>(v: T): Omit<T, 'name_en'> {
  const { name_en: _drop, ...rest } = v
  return rest
}
