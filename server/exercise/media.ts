/**
 * Exercise media — the exercise adapter over THE media engine (server/media/engine.ts, G8 reference,
 * docs/security/ACCESS-CONTROL-GATE.md §5).
 *
 *   uploadExerciseMedia  raw bytes → engine check (magic bytes, caps) → Storage object under an
 *                        org-scoped path in the PRIVATE bucket → atomic merge into exercises.media
 *                        (RPC exercise_set_media) → the previous object of that kind is removed.
 *   removeExerciseMedia  atomic key removal + Storage delete.
 *   signExerciseMedia    short-lived signed URLs (1 h) for the objects the row references — the
 *                        only way a client ever reads an object; minted after requireMembership.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExerciseMedia, ExerciseRow } from './shared.js'
import { checkBytes, copyObject, MEDIA_KINDS, putObject, removeObjects, signObjectUrls, SIGNED_URL_TTL_S, type MediaKind, type MediaObject } from '../media/engine.js'
export { MEDIA_KINDS, isMediaKind, MEDIA_LIMITS, sniffMediaType, SIGNED_URL_TTL_S, type MediaKind, type SniffedType } from '../media/engine.js'

export const EXERCISE_MEDIA_BUCKET = 'exercise-media'

/** Org-scoped object key. The uuid makes every upload a new object (no CDN staleness, safe replace). */
export function mediaObjectPath(orgId: string, exerciseId: string, kind: MediaKind, ext: string): string {
  return `orgs/${orgId}/exercises/${exerciseId}/${kind}-${crypto.randomUUID()}.${ext}`
}

export type UploadMediaResult =
  | { ok: true; media: ExerciseMedia }
  | { ok: false; status: 400 | 404 | 413 | 415 | 500; error: string }

export async function uploadExerciseMedia(
  supabase: SupabaseClient,
  input: { orgId: string; exerciseId: string; kind: MediaKind; bytes: ArrayBuffer; previous: ExerciseMedia },
): Promise<UploadMediaResult> {
  const { orgId, exerciseId, kind, bytes } = input
  const check = checkBytes(bytes, kind)
  if (!check.ok) return check

  const path = mediaObjectPath(orgId, exerciseId, kind, check.sniffed.ext)
  if (!(await putObject(supabase, EXERCISE_MEDIA_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }

  const object: MediaObject = { path, mime: check.sniffed.mime, size_bytes: bytes.byteLength }
  const { data, error } = await supabase.rpc('exercise_set_media', {
    p_exercise_id: exerciseId,
    p_org_id: orgId,
    p_kind: kind,
    p_object: object,
  })
  if (error) {
    console.error('[exercise-media] media merge failed', error.message)
    await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [path])
    return { ok: false, status: 500, error: 'upload_failed' }
  }
  if (data === null || data === undefined) {
    // No live row of this org — the object we just wrote is an orphan; clean it up.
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
  input: { orgId: string; exerciseId: string; kind: MediaKind; previous: ExerciseMedia },
): Promise<RemoveMediaResult> {
  const { orgId, exerciseId, kind } = input
  const { data, error } = await supabase.rpc('exercise_set_media', {
    p_exercise_id: exerciseId,
    p_org_id: orgId,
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

/**
 * Follow support (spec 2026-08-28 §2.4.5): duplicate a source exercise's uploaded objects into
 * the copy's own org paths and merge them via the SAME exercise_set_media RPC. Best effort —
 * every failure logs and continues (rows are the record, media is convenience); never throws.
 */
export async function copyExerciseMediaAcrossOrgs(
  supabase: SupabaseClient,
  p: { fromOrgId: string; toOrgId: string; fromId: string; toId: string },
): Promise<void> {
  const { data, error } = await supabase.from('exercises').select('media').eq('id', p.fromId).eq('org_id', p.fromOrgId).maybeSingle()
  if (error || !data) {
    console.warn('[exercise-media] copy source read failed', error?.message)
    return
  }
  const media = ((data as { media: ExerciseMedia | null }).media ?? {}) as ExerciseMedia
  for (const kind of MEDIA_KINDS) {
    const obj = media[kind]
    if (!obj?.path) continue
    const dot = obj.path.lastIndexOf('.')
    const ext = dot > 0 ? obj.path.slice(dot + 1) : kind === 'image' ? 'jpg' : 'mp4'
    const path = mediaObjectPath(p.toOrgId, p.toId, kind, ext)
    if (!(await copyObject(supabase, EXERCISE_MEDIA_BUCKET, obj.path, path))) continue
    const object: MediaObject = { path, mime: obj.mime, size_bytes: obj.size_bytes }
    const { error: setErr } = await supabase.rpc('exercise_set_media', { p_exercise_id: p.toId, p_org_id: p.toOrgId, p_kind: kind, p_object: object })
    if (setErr) {
      console.warn('[exercise-media] copy merge failed', setErr.message)
      await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [path])
    }
  }
}
