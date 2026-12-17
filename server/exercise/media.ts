/**
 * Exercise media — the exercise adapter over THE media engine (server/media/engine.ts, G8 reference,
 * docs/security/ACCESS-CONTROL-GATE.md §5).
 *
 *   uploadExerciseMedia  raw bytes → engine check (magic bytes, caps) → Storage object under an
 *                        path in the PRIVATE bucket → atomic merge into exercises.media
 *                        (RPC exercise_set_media) → the previous object of that kind is removed.
 *   removeExerciseMedia  atomic key removal + Storage delete.
 *   setExerciseMedia     THE entry for both callers (app route + /api/v1): read the row, check the
 *                        actor added it, then upload or remove — answers the exercise DTO.
 *   signExerciseMedia    short-lived signed URLs (1 h) for the objects the row references — the
 *                        only way a client ever reads an object; minted after requireMembership.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { canEditExercise, toExerciseDto, type ExerciseDto, type ExerciseMedia, type ExerciseRow } from './shared.js'
import { readExerciseRow } from './read.js'
import { checkBytes, MEDIA_KINDS, MEDIA_LIMITS, putObject, removeObjects, signObjectUrls, SIGNED_URL_TTL_S, type MediaKind, type MediaObject } from '../media/engine.js'
export { MEDIA_KINDS, isMediaKind, MEDIA_LIMITS, sniffMediaType, SIGNED_URL_TTL_S, type MediaKind, type SniffedType } from '../media/engine.js'

export const EXERCISE_MEDIA_BUCKET = 'exercise-media'

/** Org-scoped object key. The uuid makes every upload a new object (no CDN staleness, safe replace). */
/** Shared-list layout. Objects uploaded before 2026-11-22 keep their stored `orgs/<id>/…` path — the path lives in the row, never derived. */
export function mediaObjectPath(exerciseId: string, kind: MediaKind, ext: string): string {
  return `shared/exercises/${exerciseId}/${kind}-${crypto.randomUUID()}.${ext}`
}

export type UploadMediaResult =
  | { ok: true; media: ExerciseMedia }
  | { ok: false; status: 400 | 404 | 413 | 415 | 500; error: string }

export async function uploadExerciseMedia(
  supabase: SupabaseClient,
  input: { exerciseId: string; kind: MediaKind; bytes: ArrayBuffer; previous: ExerciseMedia },
): Promise<UploadMediaResult> {
  const { exerciseId, kind, bytes } = input
  const check = checkBytes(bytes, kind)
  if (!check.ok) return check

  const path = mediaObjectPath(exerciseId, kind, check.sniffed.ext)
  if (!(await putObject(supabase, EXERCISE_MEDIA_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }

  const object: MediaObject = { path, mime: check.sniffed.mime, size_bytes: bytes.byteLength }
  const { data, error } = await supabase.rpc('exercise_set_media', {
    p_exercise_id: exerciseId,
    p_kind: kind,
    p_object: object,
  })
  if (error) {
    console.error('[exercise-media] media merge failed', error.message)
    await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [path])
    return { ok: false, status: 500, error: 'upload_failed' }
  }
  if (data === null || data === undefined) {
    // No live row — the object we just wrote is an orphan; clean it up.
    await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [path])
    return { ok: false, status: 404, error: 'not_found' }
  }

  // Best effort: the replaced object goes away. A failure here leaves an orphan, never a broken row.
  const old = input.previous[kind]
  if (old?.path && old.path !== path) await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [old.path])
  return { ok: true, media: data as ExerciseMedia }
}

export type RemoveMediaResult = { ok: true; media: ExerciseMedia } | { ok: false; status: 404 | 500; error: string }

export async function removeExerciseMedia(
  supabase: SupabaseClient,
  input: { exerciseId: string; kind: MediaKind; previous: ExerciseMedia },
): Promise<RemoveMediaResult> {
  const { exerciseId, kind } = input
  const { data, error } = await supabase.rpc('exercise_set_media', {
    p_exercise_id: exerciseId,
    p_kind: kind,
    p_object: null,
  })
  if (error) {
    console.error('[exercise-media] media removal failed', error.message)
    return { ok: false, status: 500, error: 'remove_failed' }
  }
  if (data === null || data === undefined) return { ok: false, status: 404, error: 'not_found' }
  const old = input.previous[kind]
  if (old?.path) await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [old.path])
  return { ok: true, media: data as ExerciseMedia }
}

export type SetExerciseMediaResult =
  | { ok: true; exercise: ExerciseDto }
  | { ok: false; status: 400 | 403 | 404 | 413 | 415 | 500; error: string }

/** The declared Content-Length is over the kind's cap — the cheap pre-check before reading a body. */
export function declaredTooLarge(kind: MediaKind, contentLength: string | undefined): boolean {
  const declared = Number(contentLength ?? '0')
  return Number.isFinite(declared) && declared > MEDIA_LIMITS[kind]
}

/**
 * THE way an exercise gets or loses its image / video — the app route and /api/v1 both call it.
 * `bytes` = upload (replaces the kind's previous object); `null` = remove. Only the account that
 * added the exercise may change it (403 not_your_exercise); a missing one is the uniform 404.
 */
export async function setExerciseMedia(
  supabase: SupabaseClient,
  input: { exerciseId: string; actorUserId: string | null; kind: MediaKind; bytes: ArrayBuffer | null },
): Promise<SetExerciseMediaResult> {
  const row = await readExerciseRow(supabase, input.exerciseId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (!canEditExercise(row, input.actorUserId)) return { ok: false, status: 403, error: 'not_your_exercise' }
  const previous = row.media ?? {}
  const r = input.bytes === null
    ? await removeExerciseMedia(supabase, { exerciseId: row.id, kind: input.kind, previous })
    : await uploadExerciseMedia(supabase, { exerciseId: row.id, kind: input.kind, bytes: input.bytes, previous })
  if (!r.ok) return r
  return { ok: true, exercise: toExerciseDto({ ...row, media: r.media }) }
}

export interface SignedMediaUrls {
  image: string | null
  video: string | null
  expires_in: number
}

/** null on a Storage error (route answers 500). Missing kinds are null, not errors. */
export async function signExerciseMedia(supabase: SupabaseClient, row: Pick<ExerciseRow, 'media'>): Promise<SignedMediaUrls | null> {
  const out: SignedMediaUrls = { image: null, video: null, expires_in: SIGNED_URL_TTL_S }
  const urls = await signObjectUrls(supabase, EXERCISE_MEDIA_BUCKET, MEDIA_KINDS.flatMap((k) => (row.media?.[k]?.path ? [row.media[k]!.path] : [])))
  if (!urls) return null
  for (const kind of MEDIA_KINDS) {
    const obj = row.media?.[kind]
    if (!obj?.path) continue
    const url = urls.get(obj.path)
    if (!url) {
      console.error('[exercise-media] sign missed', kind)
      return null
    }
    out[kind] = url
  }
  return out
}

export interface SignedImageMap {
  /** exercise id → signed image URL (1 h). Exercises without an image are absent. */
  images: Record<string, string>
  expires_in: number
}

/**
 * The image of EVERY live exercise in ONE Storage call — the gallery's thumbnails (2026-12-17).
 * One DB read (id + media only) and one `createSignedUrls`, instead of one request per tile.
 * null on a DB or Storage error (route answers 500).
 */
export async function signAllExerciseImages(supabase: SupabaseClient): Promise<SignedImageMap | null> {
  const { data, error } = await supabase
    .from('exercises')
    .select('id, media')
    .is('org_id', null)
    .is('deleted_at', null)
    .not('media->image', 'is', null)
    .limit(5000)
  if (error) {
    console.error('[exercise-media] image list failed', error.message)
    return null
  }
  const rows = (data ?? []) as Array<{ id: string; media: ExerciseRow['media'] | null }>
  const urls = await signObjectUrls(supabase, EXERCISE_MEDIA_BUCKET, rows.flatMap((r) => (r.media?.image?.path ? [r.media.image.path] : [])))
  if (!urls) return null
  const images: Record<string, string> = {}
  for (const r of rows) {
    const url = r.media?.image?.path ? urls.get(r.media.image.path) : undefined
    if (url) images[r.id] = url
  }
  return { images, expires_in: SIGNED_URL_TTL_S }
}
