/**
 * Exercise media — THE upload engine (G8 reference, docs/security/ACCESS-CONTROL-GATE.md §5).
 *
 *   uploadExerciseMedia  raw bytes → magic-byte sniff (never the client MIME) → whitelist + size
 *                        cap → Storage object under an org-scoped path in the PRIVATE bucket,
 *                        stored with the SNIFFED content type → atomic merge into exercises.media
 *                        (RPC exercise_set_media) → the previous object of that kind is removed.
 *   removeExerciseMedia  atomic key removal + Storage delete.
 *   signExerciseMedia    short-lived signed URLs (1 h) for the objects the row references — the
 *                        only way a client ever reads an object; minted after requireMembership.
 *
 * Only whitelisted image/video types are ever stored, so inline rendering of a signed URL is
 * exactly what G8 permits (svg/html/xml can never get in). Limits: image 8 MB (the client
 * compresses to ≤1600 px JPEG first), video 50 MB (the bucket + this stack's global limit).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExerciseMedia, ExerciseRow, MediaObject } from './shared.js'

export const EXERCISE_MEDIA_BUCKET = 'exercise-media'
export const SIGNED_URL_TTL_S = 3600

export const MEDIA_KINDS = ['image', 'video'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]
export function isMediaKind(v: unknown): v is MediaKind {
  return typeof v === 'string' && (MEDIA_KINDS as readonly string[]).includes(v)
}

export const MEDIA_LIMITS: Record<MediaKind, number> = {
  image: 8 * 1024 * 1024,
  video: 50 * 1024 * 1024,
}

export interface SniffedType {
  kind: MediaKind
  mime: string
  ext: string
}

const MP4_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'mp71', 'avc1', 'M4V ', 'dash', 'MSNV', 'NDAS'])

function ascii(bytes: Uint8Array, start: number, len: number): string {
  let s = ''
  for (let i = start; i < start + len && i < bytes.length; i++) s += String.fromCharCode(bytes[i]!)
  return s
}

/**
 * Identifies a file by its leading bytes. Returns null for anything outside the whitelist —
 * including HEIC/AVIF (ftyp brands that are not video), MKV (EBML without a webm doctype),
 * SVG, GIF, PDF, HTML — those are refused with 415 and never stored.
 */
export function sniffMediaType(bytes: Uint8Array): SniffedType | null {
  if (bytes.length < 12) return null
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a)
    return { kind: 'image', mime: 'image/png', ext: 'png' }
  // WebP: RIFF....WEBP
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' }
  // ISO BMFF (MP4 / MOV / …): size(4) 'ftyp' brand(4)
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4)
    if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime', ext: 'mov' }
    if (MP4_BRANDS.has(brand)) return { kind: 'video', mime: 'video/mp4', ext: 'mp4' }
    return null
  }
  // EBML (WebM / Matroska): 1A 45 DF A3 — accept only when the doctype says webm
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const head = ascii(bytes, 0, Math.min(bytes.length, 64))
    if (head.includes('webm')) return { kind: 'video', mime: 'video/webm', ext: 'webm' }
    return null
  }
  return null
}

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
  const limit = MEDIA_LIMITS[kind]
  if (bytes.byteLength === 0) return { ok: false, status: 400, error: 'empty_body' }
  if (bytes.byteLength > limit) return { ok: false, status: 413, error: 'payload_too_large' }

  const sniffed = sniffMediaType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 64)))
  if (!sniffed || sniffed.kind !== kind) return { ok: false, status: 415, error: 'unsupported_media_type' }

  const path = mediaObjectPath(orgId, exerciseId, kind, sniffed.ext)
  const up = await supabase.storage.from(EXERCISE_MEDIA_BUCKET).upload(path, bytes, {
    contentType: sniffed.mime,
    upsert: false,
    cacheControl: '3600',
  })
  if (up.error) {
    console.error('[exercise-media] storage upload failed', up.error.message)
    return { ok: false, status: 500, error: 'upload_failed' }
  }

  const object: MediaObject = { path, mime: sniffed.mime, size_bytes: bytes.byteLength }
  const { data, error } = await supabase.rpc('exercise_set_media', {
    p_exercise_id: exerciseId,
    p_org_id: orgId,
    p_kind: kind,
    p_object: object,
  })
  if (error) {
    console.error('[exercise-media] media merge failed', error.message)
    await supabase.storage.from(EXERCISE_MEDIA_BUCKET).remove([path])
    return { ok: false, status: 500, error: 'upload_failed' }
  }
  if (data === null || data === undefined) {
    // No live row of this org — the object we just wrote is an orphan; clean it up.
    await supabase.storage.from(EXERCISE_MEDIA_BUCKET).remove([path])
    return { ok: false, status: 404, error: 'not_found' }
  }

  // Best effort: the replaced object goes away. A failure here leaves an orphan, never a broken row.
  const old = input.previous[kind]
  if (old?.path && old.path !== path) {
    const rm = await supabase.storage.from(EXERCISE_MEDIA_BUCKET).remove([old.path])
    if (rm.error) console.warn('[exercise-media] old object removal failed', rm.error.message)
  }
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
  if (old?.path) {
    const rm = await supabase.storage.from(EXERCISE_MEDIA_BUCKET).remove([old.path])
    if (rm.error) console.warn('[exercise-media] object removal failed', rm.error.message)
  }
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
  for (const kind of MEDIA_KINDS) {
    const obj = row.media?.[kind]
    if (!obj?.path) continue
    const { data, error } = await supabase.storage.from(EXERCISE_MEDIA_BUCKET).createSignedUrl(obj.path, SIGNED_URL_TTL_S)
    if (error || !data?.signedUrl) {
      console.error('[exercise-media] sign failed', error?.message)
      return null
    }
    out[kind] = data.signedUrl
  }
  return out
}
