/**
 * Post media (spec 2026-11-26 social §5.4, §8.3) — the images and videos of a post: a session's
 * post (on the whole session or on one exercise of it) or a free post. The adapter over THE media
 * engine (server/media/engine.ts: magic bytes, caps, private bucket, signed URLs):
 *
 *   addSessionMedia     a session's media: the session must be in progress or completed; the post
 *                       row (id = session id, not shown until the completion) is created on the
 *                       first upload, so media added during the session hang on the same post.
 *   addPostMedia        raw bytes → engine check → object in the private bucket `social` → one
 *                       post_media row (max POST_MEDIA_MAX per post). Free posts come through
 *                       server/social/post.ts, which checks the post is the caller's own.
 *   setMediaPoster      the poster frame (JPEG) of a video, captured in the browser.
 *   removeMedia         the row goes, then its objects (best effort — an orphan, never a broken row).
 *   readPostMedia       the media of many posts in one query and ONE signing call — what the
 *                       session read and the feed embed.
 *   readSessionSocial   a session read's post (once shown) + media.
 *
 * Only the post's own author writes (the routes check it). The browser converts video to ≤ 48 MB
 * mp4 and images to ≤ 1600 px JPEG before upload; the engine's caps (image 8 MB, video 50 MB) decide.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkBytes, isMediaKind, MEDIA_LIMITS, putObject, removeObjects, signObjectUrls, type MediaKind, type MediaObject } from '../media/engine.js'
import { imageSize } from '../media/dimensions.js'
import { readSnapshot } from '../session/snapshot.js'
import type { SessionRowRecord } from '../session/shared.js'

export const SOCIAL_BUCKET = 'social'
export const POST_MEDIA_MAX = 10
export const POST_MEDIA_COLUMNS = 'id, post_id, author_id, exercise_id, kind, object, poster, position, created_at'

export interface PostMediaRecord {
  id: string
  post_id: string
  author_id: string
  exercise_id: string | null
  kind: MediaKind
  object: MediaObject
  poster: MediaObject | null
  position: number
  created_at: string
}

/** What a DTO exposes: never the Storage path — a signed URL (1 h) instead. */
export interface PostMediaDto {
  id: string
  /** The post it belongs to (a session's post has the session's id). */
  post_id: string
  exercise_id: string | null
  kind: MediaKind
  mime: string
  size_bytes: number
  position: number
  /** Signed URL (1 h); null when Storage could not sign it right now. */
  url: string | null
  /** Video only: the signed URL of the poster frame; null without one. */
  poster_url: string | null
  /** The pixel size (an image's, a video's poster's) read at upload — the feed frames by it; null when not known. */
  width: number | null
  height: number | null
  created_at: string
}

export interface SessionPostDto {
  description: string | null
  created_at: string
  updated_at: string
}

export interface SessionSocial {
  /** null until the session is completed (the completion shows the post). */
  post: SessionPostDto | null
  media: PostMediaDto[]
}

export type MediaResult =
  | { ok: true; media: PostMediaDto }
  | { ok: false; status: 400 | 404 | 409 | 413 | 415 | 500; error: string }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The query of an upload (`?kind=image|video&exercise_id=<uuid>`) and its declared length — the
 * same parsing for the app route and /api/v1. The engine re-checks the real bytes.
 */
export function parseMediaUpload(kind: string | undefined, exerciseId: string | undefined, contentLength: string | undefined):
  | { ok: true; kind: MediaKind; exerciseId: string | null }
  | { ok: false; status: 400 | 413; error: string } {
  if (!isMediaKind(kind)) return { ok: false, status: 400, error: 'invalid_kind' }
  if (exerciseId !== undefined && exerciseId !== '' && !UUID_RE.test(exerciseId)) return { ok: false, status: 400, error: 'invalid_exercise' }
  const declared = Number(contentLength ?? '0')
  if (Number.isFinite(declared) && declared > MEDIA_LIMITS[kind]) return { ok: false, status: 413, error: 'payload_too_large' }
  return { ok: true, kind, exerciseId: exerciseId ? exerciseId : null }
}

export function isMediaId(v: string): boolean {
  return UUID_RE.test(v)
}

/** Object key: under the author, then the post; the uuid makes every upload a new object. */
export function postMediaPath(authorId: string, postId: string, ext: string, suffix = ''): string {
  return `users/${authorId}/posts/${postId}/${crypto.randomUUID()}${suffix}.${ext}`
}

/** The stored object (+ its pixel size when the header tells it). */
function mediaObject(path: string, mime: string, bytes: ArrayBuffer): MediaObject {
  const size = mime.startsWith('image/') ? imageSize(new Uint8Array(bytes), mime) : null
  return { path, mime, size_bytes: bytes.byteLength, ...(size && size.width > 0 && size.height > 0 ? { width: size.width, height: size.height } : {}) }
}

export function toPostMediaDto(r: PostMediaRecord, urls: Map<string, string>): PostMediaDto {
  const framed = r.kind === 'video' ? r.poster : r.object
  return {
    id: r.id,
    post_id: r.post_id,
    exercise_id: r.exercise_id ?? null,
    kind: r.kind,
    mime: r.object.mime,
    size_bytes: r.object.size_bytes,
    position: r.position,
    url: urls.get(r.object.path) ?? null,
    poster_url: r.poster?.path ? urls.get(r.poster.path) ?? null : null,
    width: framed?.width ?? null,
    height: framed?.height ?? null,
    created_at: r.created_at,
  }
}

/** Every Storage object of these media rows (files and posters) — what a delete removes. */
export function mediaPaths(rows: Array<Pick<PostMediaRecord, 'object' | 'poster'>>): string[] {
  return rows.flatMap((r) => [r.object.path, ...(r.poster?.path ? [r.poster.path] : [])])
}

/** path → signed URL for every object + poster, ONE Storage call; never null (a signing failure degrades to null URLs). */
async function signMedia(supabase: SupabaseClient, rows: PostMediaRecord[]): Promise<Map<string, string>> {
  return (await signObjectUrls(supabase, SOCIAL_BUCKET, mediaPaths(rows))) ?? new Map()
}

/** The media rows of these posts, in order. null on a DB error. */
export async function readMediaRows(supabase: SupabaseClient, postIds: string[]): Promise<PostMediaRecord[] | null> {
  if (postIds.length === 0) return []
  const { data, error } = await supabase.from('post_media').select(POST_MEDIA_COLUMNS).in('post_id', postIds).order('position').order('created_at')
  if (error) {
    console.error('[social] media read failed', error.message)
    return null
  }
  return (data ?? []) as unknown as PostMediaRecord[]
}

/**
 * The media of many posts (the caller already decided who may see them), signed. A DB error
 * answers no media for every post — a read never fails because of its photos.
 */
export async function readPostMedia(supabase: SupabaseClient, postIds: string[]): Promise<Map<string, PostMediaDto[]>> {
  const ids = [...new Set(postIds)]
  const out = new Map<string, PostMediaDto[]>(ids.map((id) => [id, []]))
  const rows = (await readMediaRows(supabase, ids)) ?? []
  const urls = await signMedia(supabase, rows)
  for (const r of rows) out.get(r.post_id)?.push(toPostMediaDto(r, urls))
  return out
}

/**
 * The post + media of many sessions (a session's post has the session's id). The post is there
 * once it is shown (the session completed); before that only the media.
 */
export async function readSessionSocial(supabase: SupabaseClient, sessionIds: string[]): Promise<Map<string, SessionSocial>> {
  const ids = [...new Set(sessionIds)]
  const out = new Map<string, SessionSocial>(ids.map((id) => [id, { post: null, media: [] }]))
  if (ids.length === 0) return out
  const [postsRes, media] = await Promise.all([
    supabase.from('posts').select('id, description, created_at, updated_at').in('id', ids).not('published_at', 'is', null),
    readPostMedia(supabase, ids),
  ])
  if (postsRes.error) console.error('[social] posts read failed', postsRes.error.message)
  for (const p of (postsRes.data ?? []) as Array<SessionPostDto & { id: string }>) {
    out.get(p.id)!.post = { description: p.description ?? null, created_at: p.created_at, updated_at: p.updated_at }
  }
  for (const [id, list] of media) out.get(id)!.media = list
  return out
}

/** One media row of the post, or null (missing, another post's, or a DB error). */
async function readMediaRow(supabase: SupabaseClient, postId: string, mediaId: string): Promise<PostMediaRecord | null> {
  const { data, error } = await supabase.from('post_media').select(POST_MEDIA_COLUMNS).eq('id', mediaId).eq('post_id', postId).maybeSingle()
  if (error) {
    console.error('[social] media row read failed', error.message)
    return null
  }
  return (data as unknown as PostMediaRecord | null) ?? null
}

async function withUrls(supabase: SupabaseClient, row: PostMediaRecord): Promise<PostMediaDto> {
  return toPostMediaDto(row, await signMedia(supabase, [row]))
}

/** A session takes media while it runs and once it is completed — never abandoned. */
function acceptsMedia(session: Pick<SessionRowRecord, 'status'>): boolean {
  return session.status === 'in_progress' || session.status === 'completed'
}

/**
 * Attach one image or video to a post the caller already owns (`postId`, `authorId`). The bytes
 * are checked before anything is written; at most POST_MEDIA_MAX per post.
 */
export async function addPostMedia(
  supabase: SupabaseClient,
  input: { postId: string; authorId: string; kind: MediaKind; exerciseId: string | null; bytes: ArrayBuffer; beforeWrite?: () => Promise<boolean> },
): Promise<MediaResult> {
  const { postId, authorId, kind, exerciseId, bytes } = input
  const check = checkBytes(bytes, kind)
  if (!check.ok) return check
  if (input.beforeWrite && !(await input.beforeWrite())) return { ok: false, status: 500, error: 'upload_failed' }

  const existing = await readMediaRows(supabase, [postId])
  if (!existing) return { ok: false, status: 500, error: 'upload_failed' }
  if (existing.length >= POST_MEDIA_MAX) return { ok: false, status: 409, error: 'media_limit_reached' }

  const path = postMediaPath(authorId, postId, check.sniffed.ext)
  if (!(await putObject(supabase, SOCIAL_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }
  const object = mediaObject(path, check.sniffed.mime, bytes)
  const position = existing.reduce((max, r) => Math.max(max, r.position + 1), 0)
  const { data, error } = await supabase
    .from('post_media')
    .insert({ post_id: postId, author_id: authorId, exercise_id: exerciseId, kind, object, position })
    .select(POST_MEDIA_COLUMNS)
    .single()
  if (error || !data) {
    console.error('[social] media insert failed', error?.message)
    await removeObjects(supabase, SOCIAL_BUCKET, [path])
    return { ok: false, status: 500, error: 'upload_failed' }
  }
  return { ok: true, media: await withUrls(supabase, data as unknown as PostMediaRecord) }
}

/**
 * Attach one image or video to a session. `session` is the live row the route already bound to
 * the caller; `exerciseId` (optional) must be an exercise of the session's snapshot. The session's
 * post (id = session id) is created on the first upload, not shown until the completion.
 */
export async function addSessionMedia(
  supabase: SupabaseClient,
  input: { session: SessionRowRecord; authorId: string; kind: MediaKind; exerciseId: string | null; bytes: ArrayBuffer },
): Promise<MediaResult> {
  const { session, authorId, exerciseId } = input
  if (!acceptsMedia(session)) return { ok: false, status: 409, error: 'session_not_open_for_media' }
  if (exerciseId !== null) {
    const inSession = readSnapshot(session.prescription_snapshot).rows.some((r) => r.exercise_id.toLowerCase() === exerciseId.toLowerCase())
    if (!inSession) return { ok: false, status: 400, error: 'invalid_exercise' }
  }
  return addPostMedia(supabase, {
    postId: session.id,
    authorId,
    kind: input.kind,
    exerciseId,
    bytes: input.bytes,
    beforeWrite: async () => {
      const { error } = await supabase
        .from('posts')
        .upsert({ id: session.id, session_id: session.id, author_id: authorId }, { onConflict: 'id', ignoreDuplicates: true })
      if (error) console.error('[social] session post create failed', error.message)
      return !error
    },
  })
}

/** The poster frame of a video (an image) of the post. Replaces the previous poster. */
export async function setMediaPoster(
  supabase: SupabaseClient,
  input: { postId: string; mediaId: string; bytes: ArrayBuffer },
): Promise<MediaResult> {
  const { postId, mediaId, bytes } = input
  const row = await readMediaRow(supabase, postId, mediaId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.kind !== 'video') return { ok: false, status: 400, error: 'poster_video_only' }
  const check = checkBytes(bytes, 'image')
  if (!check.ok) return check
  const path = postMediaPath(row.author_id, postId, check.sniffed.ext, '-poster')
  if (!(await putObject(supabase, SOCIAL_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }
  const poster = mediaObject(path, check.sniffed.mime, bytes)
  const { data, error } = await supabase.from('post_media').update({ poster }).eq('id', row.id).eq('post_id', postId).select(POST_MEDIA_COLUMNS).maybeSingle()
  if (error || !data) {
    if (error) console.error('[social] poster update failed', error.message)
    await removeObjects(supabase, SOCIAL_BUCKET, [path])
    return { ok: false, status: error ? 500 : 404, error: error ? 'upload_failed' : 'not_found' }
  }
  if (row.poster?.path) await removeObjects(supabase, SOCIAL_BUCKET, [row.poster.path])
  return { ok: true, media: await withUrls(supabase, data as unknown as PostMediaRecord) }
}

/** Remove one image/video of the post (the row first, then its objects). */
export async function removeMedia(
  supabase: SupabaseClient,
  input: { postId: string; mediaId: string },
): Promise<{ ok: true } | { ok: false; status: 404 | 500; error: string }> {
  const row = await readMediaRow(supabase, input.postId, input.mediaId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const { error } = await supabase.from('post_media').delete().eq('id', row.id).eq('post_id', input.postId)
  if (error) {
    console.error('[social] media delete failed', error.message)
    return { ok: false, status: 500, error: 'remove_failed' }
  }
  await removeObjects(supabase, SOCIAL_BUCKET, mediaPaths([row]))
  return { ok: true }
}
