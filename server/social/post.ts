/**
 * Post writes (spec 2026-11-26 social §5.4, §8.3). The app (/api/social, /api/sessions) and
 * /api/v1 call these functions — there is no second write path.
 *
 * A SESSION post is CREATED by `completeSession()` inside the session_complete RPC (same
 * transaction as the completion); afterwards its author may change the description
 * (`updateSessionPostDescription`) — nothing else of the post or the session is writable, and it is
 * never deleted on its own (it is part of the training record).
 *
 * A FREE post ("posta utan att behöva göra ett pass") is text and/or up to 10 images/videos, no
 * workout. It is not training: no stats, never in Historik. Its life:
 *
 *   createFreePost          `{ description }` → shared at once; `{ draft: true }` → put together
 *                           first (media upload one by one), then `publishFreePost`.
 *   updateFreePost          change the description and/or the whole media list (`media`: the ids
 *                           after the change, in order — the post's own, or media uploaded onto one
 *                           of your drafts, which move over) in ONE step (social_post_edit). The edit
 *                           sheet uploads new files onto a draft of its own, so nobody sees them
 *                           before Spara, and Spara is this one call: all of it lands or none of it.
 *   publishFreePost         share a draft (optionally with its final description).
 *   addFreePostMedia / setFreePostMediaPoster / removeFreePostMedia — its images and videos.
 *   deleteFreePost          real deletion (social_post_delete: the row locked, its media read, the
 *                           row deleted — media rows, likes, comments, notifications by cascade —
 *                           in one transaction), then its Storage objects.
 *   discardSessionDraft     an ABANDONED session's never-shared post (created by its first media
 *                           upload) goes with its files — called by abandonSession().
 *   sweepStaleDrafts        a draft never shared and never thrown away (the composer deletes its draft
 *                           on "Släng", on leaving the page and — with a keepalive request — when the
 *                           page itself unloads; what still slips through: the phone offline, the
 *                           tab killed before the draft's create answered) goes with its files once
 *                           it is DRAFT_TTL_MS old — swept when the same person writes a new post.
 *                           The never-shared post of a session that is no longer in progress (its
 *                           discard on abandon failed) is swept the same way.
 *
 * THE rule of a free post: once shared it always has text or at least one image/video
 * (`post_needs_content` otherwise). The secret note (`workout_sessions.athlete_notes`) never
 * touches a post.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { MediaKind } from '../media/engine.js'
import { removeObjects } from '../media/engine.js'
import { addPostMedia, isMediaId, mediaPaths, POST_MEDIA_MAX, readMediaRows, removeMedia, setMediaPoster, SOCIAL_BUCKET, type MediaResult, type PostMediaRecord, type SessionPostDto } from './media.js'
import { isPostId, readOwnPost, type PostDto } from './posts.js'

export const POST_LIMITS = { descriptionMax: 2000 } as const
/** How long a free-post draft (never shared) may stay before sweepStaleDrafts throws it away. */
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

/** A string ≤ 2000 characters, trimmed; empty / null → null. Anything else → invalid_description. */
export function normalizeDescription(raw: unknown): Validation<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_description' }
  const v = raw.trim()
  if (v.length > POST_LIMITS.descriptionMax) return { ok: false, error: 'invalid_description' }
  return { ok: true, value: v === '' ? null : v }
}

/** The description of one session's post, or null (no post / a DB error). */
export async function readPostDescription(supabase: SupabaseClient, sessionId: string): Promise<string | null> {
  const { data } = await supabase.from('posts').select('description').eq('id', sessionId).maybeSingle()
  return (data as { description: string | null } | null)?.description ?? null
}

type Failure = { ok: false; status: 400 | 404 | 409 | 500; error: string }

export type SessionPostResult = { ok: true; post: SessionPostDto } | Failure

/**
 * Change the description of the post of a COMPLETED session. `sessionId` is a live session the
 * route already bound to its author; a session that is not completed has no post yet (409).
 */
export async function updateSessionPostDescription(supabase: SupabaseClient, input: { sessionId: string; status: string; body: unknown }): Promise<SessionPostResult> {
  const { sessionId, status, body } = input
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  if (!('description' in body)) return { ok: false, status: 400, error: 'invalid_description' }
  const v = normalizeDescription((body as { description: unknown }).description)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  if (status !== 'completed') return { ok: false, status: 409, error: 'session_not_completed' }
  const { data, error } = await supabase
    .from('posts')
    .update({ description: v.value })
    .eq('id', sessionId)
    .eq('session_id', sessionId)
    .select('description, created_at, updated_at')
    .maybeSingle()
  if (error) {
    console.error('[social] post update failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  const row = data as SessionPostDto
  return { ok: true, post: { description: row.description ?? null, created_at: row.created_at, updated_at: row.updated_at } }
}

// ── free posts ──────────────────────────────────────────────────────────────────────────────

export type FreePostResult = { ok: true; post: PostDto } | Failure

interface FreePostRow {
  id: string
  author_id: string
  session_id: string | null
  description: string | null
  published_at: string | null
}

const isObject = (b: unknown): b is Record<string, unknown> => !!b && typeof b === 'object' && !Array.isArray(b)

/**
 * The caller's own FREE post, or why not: 404 for a missing post or somebody else's (never "exists
 * but not yours"), 409 not_a_free_post for the caller's own session post (it is changed on the
 * session: PUT …/sessions/:id/post).
 */
async function loadOwnFreePost(supabase: SupabaseClient, authorId: string, postId: string): Promise<{ ok: true; post: FreePostRow } | Failure> {
  if (!isPostId(postId)) return { ok: false, status: 404, error: 'not_found' }
  const { data, error } = await supabase.from('posts').select('id, author_id, session_id, description, published_at').eq('id', postId).maybeSingle()
  if (error) {
    console.error('[social] post read failed', error.message)
    return { ok: false, status: 500, error: 'post_read_failed' }
  }
  const row = data as FreePostRow | null
  if (!row || row.author_id !== authorId) return { ok: false, status: 404, error: 'not_found' }
  if (row.session_id !== null) return { ok: false, status: 409, error: 'not_a_free_post' }
  return { ok: true, post: row }
}

async function mediaCount(supabase: SupabaseClient, postId: string): Promise<number | null> {
  const rows = await readMediaRows(supabase, [postId])
  return rows ? rows.length : null
}

/**
 * Create a free post. `{ description }` shares it at once (text is then required: with no media
 * yet, an empty post is `post_needs_content`). `{ draft: true, description? }` creates it unshared:
 * upload its images/videos, then publishFreePost.
 */
export async function createFreePost(supabase: SupabaseClient, authorId: string, body: unknown): Promise<FreePostResult> {
  const raw = body === null || body === undefined ? {} : body
  if (!isObject(raw)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeDescription(raw.description)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  if (raw.draft !== undefined && typeof raw.draft !== 'boolean') return { ok: false, status: 400, error: 'invalid_draft' }
  const draft = raw.draft === true
  if (!draft && v.value === null) return { ok: false, status: 400, error: 'post_needs_content' }
  await sweepStaleDrafts(supabase, authorId)
  const { data, error } = await supabase
    .from('posts')
    .insert({ author_id: authorId, description: v.value, published_at: draft ? null : new Date().toISOString() })
    .select('id')
    .single()
  if (error || !data) {
    console.error('[social] post create failed', error?.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }
  return readOwnPost(supabase, authorId, (data as { id: string }).id)
}

/**
 * The `media` of an edit: the ids the post has after it, in order — distinct media ids, at most
 * POST_MEDIA_MAX (409 media_limit_reached, the same answer as an upload past the cap).
 */
export function normalizeMediaList(raw: unknown): { ok: true; value: string[] } | { ok: false; status: 400 | 409; error: string } {
  if (!Array.isArray(raw) || !raw.every((x): x is string => typeof x === 'string' && isMediaId(x))) return { ok: false, status: 400, error: 'invalid_media' }
  const ids = raw.map((x) => x.toLowerCase())
  if (new Set(ids).size !== ids.length) return { ok: false, status: 400, error: 'invalid_media' }
  if (ids.length > POST_MEDIA_MAX) return { ok: false, status: 409, error: 'media_limit_reached' }
  return { ok: true, value: ids }
}

/**
 * Change your free post: `{ description?, media? }`, at least one. `media` is the whole list after
 * the change, in order: ids of the post's own media (one left out is deleted, files and all) and/or
 * of media uploaded onto one of your own drafts (they move onto the post — how the edit sheet adds
 * a file nobody sees before Spara). Everything lands in one transaction or nothing does, so a retry
 * of the same body is safe. Shared, the post keeps text or at least one image/video.
 */
export async function updateFreePost(supabase: SupabaseClient, authorId: string, postId: string, body: unknown): Promise<FreePostResult> {
  if (!isObject(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const hasText = 'description' in body
  if (!hasText && !('media' in body)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = hasText ? normalizeDescription(body.description) : null
  if (v && !v.ok) return { ok: false, status: 400, error: v.error }
  const list = 'media' in body ? normalizeMediaList(body.media) : null
  if (list && !list.ok) return { ok: false, status: list.status, error: list.error }
  const own = await loadOwnFreePost(supabase, authorId, postId)
  if (!own.ok) return own
  const description = v?.ok ? v.value : own.post.description
  if (description === null && own.post.published_at !== null) {
    const n = list?.ok ? list.value.length : await mediaCount(supabase, postId)
    if (n === null) return { ok: false, status: 500, error: 'update_failed' }
    if (n === 0) return { ok: false, status: 409, error: 'post_needs_content' }
  }
  if (!list?.ok) {
    const { error } = await supabase.from('posts').update({ description }).eq('id', postId).is('session_id', null)
    if (error) {
      console.error('[social] post update failed', error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    return readOwnPost(supabase, authorId, postId)
  }
  const { data, error } = await supabase.rpc('social_post_edit', { p_post: postId, p_author: authorId, p_description: description, p_media: list.value })
  if (error) {
    if (error.message.includes('invalid_media')) return { ok: false, status: 400, error: 'invalid_media' }
    if (error.message.includes('post_not_found')) return { ok: false, status: 404, error: 'not_found' }
    console.error('[social] post edit failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  await removeObjects(supabase, SOCIAL_BUCKET, mediaPaths((data ?? []) as Array<Pick<PostMediaRecord, 'object' | 'poster'>>))
  return readOwnPost(supabase, authorId, postId)
}

/**
 * Share your draft (a no-op for a post already shared). `{ description }` in the body sets its
 * final text in the same call. It needs text or at least one image/video.
 */
export async function publishFreePost(supabase: SupabaseClient, authorId: string, postId: string, body: unknown): Promise<FreePostResult> {
  const raw = body === null || body === undefined ? {} : body
  if (!isObject(raw)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeDescription(raw.description)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const own = await loadOwnFreePost(supabase, authorId, postId)
  if (!own.ok) return own
  const description = 'description' in raw ? v.value : own.post.description
  if (description === null) {
    const n = await mediaCount(supabase, postId)
    if (n === null) return { ok: false, status: 500, error: 'publish_failed' }
    if (n === 0) return { ok: false, status: 409, error: 'post_needs_content' }
  }
  const { error } = await supabase
    .from('posts')
    .update({ description, published_at: own.post.published_at ?? new Date().toISOString() })
    .eq('id', postId)
    .is('session_id', null)
  if (error) {
    console.error('[social] post publish failed', error.message)
    return { ok: false, status: 500, error: 'publish_failed' }
  }
  return readOwnPost(supabase, authorId, postId)
}

/**
 * Delete a post for real through social_post_delete (the row locked, its media read and the row
 * deleted in ONE transaction — an upload landing at the same moment either is among the media
 * read or fails on the foreign key), then its Storage objects. `sessionDraft`: the never-shared
 * post of a session instead of a free post. 'missing' = no such post; 'failed' = a DB error (logged).
 */
async function deletePostRow(supabase: SupabaseClient, authorId: string, postId: string, sessionDraft: boolean): Promise<'deleted' | 'missing' | 'failed'> {
  const { data, error } = await supabase.rpc('social_post_delete', { p_post: postId, p_author: authorId, p_session_draft: sessionDraft })
  if (error) {
    console.error('[social] post delete failed', error.message)
    return 'failed'
  }
  if (data === null) return 'missing'
  await removeObjects(supabase, SOCIAL_BUCKET, mediaPaths(data as Array<Pick<PostMediaRecord, 'object' | 'poster'>>))
  return 'deleted'
}

/** Delete your free post for real — its images/videos, likes, comments and their notifications with it. */
export async function deleteFreePost(supabase: SupabaseClient, authorId: string, postId: string): Promise<{ ok: true } | Failure> {
  const own = await loadOwnFreePost(supabase, authorId, postId)
  if (!own.ok) return own
  const r = await deletePostRow(supabase, authorId, postId, false)
  if (r === 'failed') return { ok: false, status: 500, error: 'delete_failed' }
  if (r === 'missing') return { ok: false, status: 404, error: 'not_found' }
  return { ok: true }
}

/**
 * An abandoned session's post goes with its images/videos: the post was never shown (only the
 * completion shows it) and an abandoned session takes no media, so they would only pile up. Best
 * effort — a failure is logged, and sweepStaleDrafts takes it later.
 */
export async function discardSessionDraft(supabase: SupabaseClient, authorId: string, sessionId: string): Promise<void> {
  await deletePostRow(supabase, authorId, sessionId, true)
}

/**
 * Throw away the person's own free-post drafts older than DRAFT_TTL_MS (never shared, invisible to
 * everybody) with their files. Called when they write a new post; a draft younger than that may
 * still be open in another tab and is left alone. Best effort: a failure is logged and the next
 * draft tries again — it never stops the new post. `now` is for tests.
 */
export async function sweepStaleDrafts(supabase: SupabaseClient, authorId: string, now = Date.now()): Promise<number> {
  const before = new Date(now - DRAFT_TTL_MS).toISOString()
  const { data, error } = await supabase
    .from('posts')
    .select('id, session_id')
    .eq('author_id', authorId)
    .is('published_at', null)
    .lt('created_at', before)
  if (error) {
    console.error('[social] stale draft read failed', error.message)
    return 0
  }
  const rows = (data ?? []) as Array<{ id: string; session_id: string | null }>
  if (rows.length === 0) return 0
  // A session's never-shared post goes only once the session is no longer in progress.
  const sessionIds = rows.filter((r) => r.session_id !== null).map((r) => r.id)
  let open = new Set<string>()
  if (sessionIds.length > 0) {
    const { data: live, error: sErr } = await supabase.from('workout_sessions').select('id').in('id', sessionIds).eq('status', 'in_progress').is('deleted_at', null)
    if (sErr) {
      console.error('[social] stale draft session read failed', sErr.message)
      return 0
    }
    open = new Set(((live ?? []) as Array<{ id: string }>).map((r) => r.id))
  }
  let deleted = 0
  // One at a time through social_post_delete: only what is STILL a never-shared draft goes (one
  // shared in between keeps its row and its files).
  for (const r of rows) {
    if (open.has(r.id)) continue
    if ((await deletePostRow(supabase, authorId, r.id, r.session_id !== null)) === 'deleted') deleted++
  }
  return deleted
}

/** One image or video on your free post (never on an exercise — a free post has none). */
export async function addFreePostMedia(
  supabase: SupabaseClient,
  input: { authorId: string; postId: string; kind: MediaKind; exerciseId: string | null; bytes: ArrayBuffer },
): Promise<MediaResult> {
  if (input.exerciseId !== null) return { ok: false, status: 400, error: 'invalid_exercise' }
  const own = await loadOwnFreePost(supabase, input.authorId, input.postId)
  if (!own.ok) return own
  return addPostMedia(supabase, { postId: input.postId, authorId: input.authorId, kind: input.kind, exerciseId: null, bytes: input.bytes })
}

/** The poster frame of a video on your free post. */
export async function setFreePostMediaPoster(supabase: SupabaseClient, input: { authorId: string; postId: string; mediaId: string; bytes: ArrayBuffer }): Promise<MediaResult> {
  const own = await loadOwnFreePost(supabase, input.authorId, input.postId)
  if (!own.ok) return own
  return setMediaPoster(supabase, { postId: input.postId, mediaId: input.mediaId, bytes: input.bytes })
}

/** Remove an image/video of your free post. A shared post without text keeps at least one. */
export async function removeFreePostMedia(supabase: SupabaseClient, input: { authorId: string; postId: string; mediaId: string }): Promise<{ ok: true } | Failure> {
  const own = await loadOwnFreePost(supabase, input.authorId, input.postId)
  if (!own.ok) return own
  if (own.post.published_at !== null && own.post.description === null) {
    const rows = await readMediaRows(supabase, [input.postId])
    if (!rows) return { ok: false, status: 500, error: 'remove_failed' }
    if (rows.some((r) => r.id === input.mediaId) && rows.length === 1) return { ok: false, status: 409, error: 'post_needs_content' }
  }
  return removeMedia(supabase, { postId: input.postId, mediaId: input.mediaId })
}
