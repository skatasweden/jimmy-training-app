/**
 * Cover images — ONE image per workout / program (slice 3b, spec
 * docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md). The engine
 * (server/media/engine.ts) owns G8 (sniff, caps, private bucket, signed URLs); this module owns
 * the owner table + path layout and the single-column atomic update. `cover` is server-owned:
 * never in any WRITABLE_FIELDS — the only writers are uploadCover / removeCover / copyCover.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkBytes, copyObject, putObject, removeObjects, signObjectUrls, type MediaObject } from './engine.js'

export const COVERS_BUCKET = 'covers'
export type CoverOwner = 'workout' | 'program'
export const COVER_OWNERS: Record<CoverOwner, { table: 'workouts' | 'programs'; folder: 'workouts' | 'programs' }> = {
  workout: { table: 'workouts', folder: 'workouts' },
  program: { table: 'programs', folder: 'programs' },
}

/** Org-scoped object key; the uuid makes every upload a new object (safe replace, no CDN staleness). */
export function coverPath(owner: CoverOwner, orgId: string, id: string, ext: string): string {
  return `orgs/${orgId}/${COVER_OWNERS[owner].folder}/${id}/cover-${crypto.randomUUID()}.${ext}`
}

export type CoverResult =
  | { ok: true; cover: MediaObject | null }
  | { ok: false; status: 400 | 404 | 413 | 415 | 500; error: string }

/** The live row's cover inside the org: MediaObject | null, or undefined when there is no such live row (or a DB error). */
async function readCover(supabase: SupabaseClient, owner: CoverOwner, orgId: string, id: string): Promise<MediaObject | null | undefined> {
  const { data, error } = await supabase.from(COVER_OWNERS[owner].table).select('cover').eq('id', id).eq('org_id', orgId).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[cover] read failed', error.message)
    return undefined
  }
  if (!data) return undefined
  return (data as { cover: MediaObject | null }).cover ?? null
}

/** ONE atomic UPDATE of the single column, org + live filtered. The stored value, or undefined when no live row / DB error. */
async function writeCover(supabase: SupabaseClient, owner: CoverOwner, orgId: string, id: string, cover: MediaObject | null): Promise<MediaObject | null | undefined> {
  const { data, error } = await supabase.from(COVER_OWNERS[owner].table).update({ cover }).eq('id', id).eq('org_id', orgId).is('deleted_at', null).select('cover').maybeSingle()
  if (error) {
    console.error('[cover] update failed', error.message)
    return undefined
  }
  if (!data) return undefined
  return (data as { cover: MediaObject | null }).cover ?? null
}

export async function uploadCover(supabase: SupabaseClient, input: { owner: CoverOwner; orgId: string; id: string; bytes: ArrayBuffer }): Promise<CoverResult> {
  const { owner, orgId, id, bytes } = input
  const previous = await readCover(supabase, owner, orgId, id)
  if (previous === undefined) return { ok: false, status: 404, error: 'not_found' }
  const check = checkBytes(bytes, 'image')
  if (!check.ok) return check
  const path = coverPath(owner, orgId, id, check.sniffed.ext)
  if (!(await putObject(supabase, COVERS_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }
  const object: MediaObject = { path, mime: check.sniffed.mime, size_bytes: bytes.byteLength }
  const stored = await writeCover(supabase, owner, orgId, id, object)
  if (stored === undefined) {
    // The row vanished (lost race with a soft delete) or the DB failed — the object we wrote is an orphan; clean it up.
    await removeObjects(supabase, COVERS_BUCKET, [path])
    return { ok: false, status: 404, error: 'not_found' }
  }
  // Best effort: the replaced object goes away. A failure leaves an orphan, never a broken row.
  if (previous?.path && previous.path !== path) await removeObjects(supabase, COVERS_BUCKET, [previous.path])
  return { ok: true, cover: stored }
}

export async function removeCover(supabase: SupabaseClient, input: { owner: CoverOwner; orgId: string; id: string }): Promise<CoverResult> {
  const { owner, orgId, id } = input
  const previous = await readCover(supabase, owner, orgId, id)
  if (previous === undefined) return { ok: false, status: 404, error: 'not_found' }
  const stored = await writeCover(supabase, owner, orgId, id, null)
  if (stored === undefined) return { ok: false, status: 500, error: 'remove_failed' }
  if (previous?.path) await removeObjects(supabase, COVERS_BUCKET, [previous.path])
  return { ok: true, cover: null }
}

/**
 * Duplicate support (spec D7) + follow support (2026-08-28 §2.4.5): copy the source's object to
 * the target's own path and write the target row. `fromOrgId` (default: `orgId`) lets the follow
 * engine copy across orgs — the new object ALWAYS lands under the TARGET org's path. Best effort
 * — null on any failure (warned), never throws; the duplicate/follow itself never fails because
 * of an image.
 */
export async function copyCover(supabase: SupabaseClient, input: { owner: CoverOwner; orgId: string; fromId: string; toId: string; fromOrgId?: string }): Promise<MediaObject | null> {
  const { owner, orgId, fromId, toId } = input
  const source = await readCover(supabase, owner, input.fromOrgId ?? orgId, fromId)
  if (!source?.path) return null
  const dot = source.path.lastIndexOf('.')
  const ext = dot > 0 ? source.path.slice(dot + 1) : 'jpg'
  const path = coverPath(owner, orgId, toId, ext)
  if (!(await copyObject(supabase, COVERS_BUCKET, source.path, path))) return null
  const object: MediaObject = { path, mime: source.mime, size_bytes: source.size_bytes }
  const stored = await writeCover(supabase, owner, orgId, toId, object)
  if (stored === undefined) {
    await removeObjects(supabase, COVERS_BUCKET, [path])
    return null
  }
  return stored
}

/**
 * path → signed URL for every non-null cover, ONE Storage call per request. NEVER null: a Storage
 * error logs (inside the engine) and yields an empty map — a list or detail read never fails
 * because of an image (spec D5); the DTO simply carries cover_url: null until the next refetch.
 */
export async function signCovers(supabase: SupabaseClient, covers: Array<MediaObject | null | undefined>): Promise<Map<string, string>> {
  const paths = covers.flatMap((c) => (c?.path ? [c.path] : []))
  return (await signObjectUrls(supabase, COVERS_BUCKET, paths)) ?? new Map()
}
