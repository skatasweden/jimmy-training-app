/**
 * THE media engine (G8 reference, docs/security/ACCESS-CONTROL-GATE.md §5) — shared by exercise
 * media (server/exercise/media.ts) and cover images (server/media/cover.ts). Bytes are identified
 * by their magic numbers (never the client MIME), capped per kind, stored with the SNIFFED content
 * type in PRIVATE buckets, and read only through short-lived signed URLs minted after G2.
 *
 * Only whitelisted image/video types are ever stored, so inline rendering of a signed URL is
 * exactly what G8 permits (svg/html/xml can never get in). Limits: image 8 MB (the client
 * compresses to ≤1600 px JPEG first), video 50 MB (the exercise bucket + this stack's global limit).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** What a table column stores for one uploaded object. */
export interface MediaObject {
  path: string
  mime: string
  size_bytes: number
  /** Images (session media and posters): the pixel size read from the header at upload; absent when it was not known. */
  width?: number
  height?: number
}

/** What a DTO exposes (never the Storage path). */
export interface MediaSummary {
  mime: string
  size_bytes: number
}

export function toMediaSummary(o: MediaObject | null | undefined): MediaSummary | null {
  return o?.path ? { mime: o.mime, size_bytes: o.size_bytes } : null
}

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

export type BytesCheck =
  | { ok: true; sniffed: SniffedType }
  | { ok: false; status: 400 | 413 | 415; error: 'empty_body' | 'payload_too_large' | 'unsupported_media_type' }

/** Empty → 400, over the kind's cap → 413, not a whitelisted file of that kind → 415. */
export function checkBytes(bytes: ArrayBuffer, kind: MediaKind): BytesCheck {
  if (bytes.byteLength === 0) return { ok: false, status: 400, error: 'empty_body' }
  if (bytes.byteLength > MEDIA_LIMITS[kind]) return { ok: false, status: 413, error: 'payload_too_large' }
  const sniffed = sniffMediaType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 64)))
  if (!sniffed || sniffed.kind !== kind) return { ok: false, status: 415, error: 'unsupported_media_type' }
  return { ok: true, sniffed }
}

/** Stores bytes under `path` with the SNIFFED content type. false on a Storage error (logged). */
export async function putObject(supabase: SupabaseClient, bucket: string, path: string, bytes: ArrayBuffer, mime: string): Promise<boolean> {
  const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType: mime, upsert: false, cacheControl: '3600' })
  if (error) console.error('[media] storage upload failed', bucket, error.message)
  return !error
}

/** Best effort: a failure leaves an orphan object, never a broken row. */
export async function removeObjects(supabase: SupabaseClient, bucket: string, paths: string[]): Promise<void> {
  const list = paths.filter((p) => !!p)
  if (list.length === 0) return
  const { error } = await supabase.storage.from(bucket).remove(list)
  if (error) console.warn('[media] object removal failed', bucket, error.message)
}

export async function copyObject(supabase: SupabaseClient, bucket: string, from: string, to: string): Promise<boolean> {
  const { error } = await supabase.storage.from(bucket).copy(from, to)
  if (error) console.warn('[media] object copy failed', bucket, error.message)
  return !error
}

/**
 * path → signed URL (1 h) for every path that signed, in ONE Storage call. null when Storage
 * errored (callers decide: 500 for a dedicated media endpoint, degrade to null URLs inside a DTO).
 * Empty input → empty Map without a call.
 */
export async function signObjectUrls(supabase: SupabaseClient, bucket: string, paths: string[]): Promise<Map<string, string> | null> {
  const out = new Map<string, string>()
  const unique = [...new Set(paths.filter((p) => !!p))]
  if (unique.length === 0) return out
  const { data, error } = await supabase.storage.from(bucket).createSignedUrls(unique, SIGNED_URL_TTL_S)
  if (error || !data) {
    console.error('[media] sign failed', bucket, error?.message)
    return null
  }
  for (const d of data) if (d.path && d.signedUrl && !d.error) out.set(d.path, d.signedUrl)
  return out
}
