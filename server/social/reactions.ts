/**
 * Likes and comments on a post (spec 2026-11-26 social §5.5). Every call first passes
 * `loadVisiblePost()` (server/social/posts.ts — the post is live and the viewer may see its author,
 * canSeeAuthor) and then writes through ONE RPC that also writes or removes the notification
 * (supabase/migrations/20261126500003). The app (/api/social) and /api/v1 call these functions.
 *
 *   likePost / unlikePost   idempotent; answers the fresh count
 *   listLikes               who liked it
 *   listComments            oldest first, each with whether the viewer may delete it
 *   addComment              ≤ 500 characters, trimmed, never empty
 *   deleteComment           by the comment's author or by the post's author (soft)
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { personSummaries, type PersonDto } from './people.js'
import { loadVisiblePost } from './posts.js'

export const COMMENT_LIMITS = { bodyMax: 500, listMax: 500 } as const
const LIKES_LIST_MAX = 500
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Failure = { ok: false; status: 400 | 403 | 404 | 500; error: string }

export interface LikeStateDto {
  post_id: string
  liked: boolean
  likes: number
}

export interface CommentDto {
  id: string
  post_id: string
  author: PersonDto
  body: string
  created_at: string
  /** The viewer wrote it, or wrote the post. */
  can_delete: boolean
}

async function likeCount(supabase: SupabaseClient, postId: string): Promise<number | null> {
  const { count, error } = await supabase.from('post_likes').select('user_id', { count: 'exact', head: true }).eq('post_id', postId)
  if (error) {
    console.error('[social] like count failed', error.message)
    return null
  }
  return count ?? 0
}

async function setLike(supabase: SupabaseClient, viewerId: string, postId: string, liked: boolean): Promise<{ ok: true; state: LikeStateDto; changed: boolean } | Failure> {
  const post = await loadVisiblePost(supabase, viewerId, postId)
  if (!post.ok) return post
  const { data, error } = await supabase.rpc(liked ? 'social_post_like' : 'social_post_unlike', { p_user: viewerId, p_post: post.post.id })
  if (error) {
    console.error('[social] like write failed', error.message)
    return { ok: false, status: 500, error: 'like_failed' }
  }
  const n = await likeCount(supabase, post.post.id)
  if (n === null) return { ok: false, status: 500, error: 'like_failed' }
  return { ok: true, state: { post_id: post.post.id, liked, likes: n }, changed: data === true }
}

/** Like a post (idempotent: `changed` false when it was already liked). The author gets a notification. */
export function likePost(supabase: SupabaseClient, viewerId: string, postId: string) {
  return setLike(supabase, viewerId, postId, true)
}

/** Take a like back (idempotent). Its notification goes too. */
export function unlikePost(supabase: SupabaseClient, viewerId: string, postId: string) {
  return setLike(supabase, viewerId, postId, false)
}

/** The people who liked a post, newest like first. */
export async function listLikes(supabase: SupabaseClient, viewerId: string, postId: string): Promise<{ ok: true; people: PersonDto[] } | Failure> {
  const post = await loadVisiblePost(supabase, viewerId, postId)
  if (!post.ok) return post
  const { data, error } = await supabase.from('post_likes').select('user_id').eq('post_id', post.post.id).order('created_at', { ascending: false }).limit(LIKES_LIST_MAX)
  if (error) {
    console.error('[social] likes read failed', error.message)
    return { ok: false, status: 500, error: 'likes_read_failed' }
  }
  const ids = ((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)
  const people = await personSummaries(supabase, ids)
  if (!people) return { ok: false, status: 500, error: 'likes_read_failed' }
  return { ok: true, people: ids.flatMap((id) => (people.has(id) ? [people.get(id)!] : [])) }
}

interface CommentRow {
  id: string
  post_id: string
  author_id: string
  body: string
  created_at: string
}
const COMMENT_COLUMNS = 'id, post_id, author_id, body, created_at'

async function toCommentDtos(supabase: SupabaseClient, viewerId: string, postAuthorId: string, rows: CommentRow[]): Promise<CommentDto[] | null> {
  const people = await personSummaries(supabase, rows.map((r) => r.author_id))
  if (!people) return null
  return rows.flatMap((r) => {
    const author = people.get(r.author_id)
    return author ? [{ id: r.id, post_id: r.post_id, author, body: r.body, created_at: r.created_at, can_delete: r.author_id === viewerId || postAuthorId === viewerId }] : []
  })
}

/** The live comments of a post, oldest first. */
export async function listComments(supabase: SupabaseClient, viewerId: string, postId: string): Promise<{ ok: true; comments: CommentDto[] } | Failure> {
  const post = await loadVisiblePost(supabase, viewerId, postId)
  if (!post.ok) return post
  const { data, error } = await supabase
    .from('post_comments')
    .select(COMMENT_COLUMNS)
    .eq('post_id', post.post.id)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(COMMENT_LIMITS.listMax)
  if (error) {
    console.error('[social] comments read failed', error.message)
    return { ok: false, status: 500, error: 'comments_read_failed' }
  }
  const comments = await toCommentDtos(supabase, viewerId, post.post.author_id, (data ?? []) as CommentRow[])
  if (!comments) return { ok: false, status: 500, error: 'comments_read_failed' }
  return { ok: true, comments }
}

/** `{ body }`: a string, trimmed, 1–500 characters. Pure. */
export function normalizeCommentBody(body: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' }
  const raw = (body as { body?: unknown }).body
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_comment' }
  const v = raw.trim()
  if (v.length === 0 || v.length > COMMENT_LIMITS.bodyMax) return { ok: false, error: 'invalid_comment' }
  return { ok: true, value: v }
}

/** Comment on a post. The post's author gets a notification (not for a comment on your own post). */
export async function addComment(supabase: SupabaseClient, viewerId: string, postId: string, body: unknown): Promise<{ ok: true; comment: CommentDto } | Failure> {
  const v = normalizeCommentBody(body)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const post = await loadVisiblePost(supabase, viewerId, postId)
  if (!post.ok) return post
  const { data: id, error } = await supabase.rpc('social_comment_add', { p_author: viewerId, p_post: post.post.id, p_body: v.value })
  if (error || typeof id !== 'string') {
    console.error('[social] comment add failed', error?.message)
    return { ok: false, status: 500, error: 'comment_failed' }
  }
  const { data, error: readError } = await supabase.from('post_comments').select(COMMENT_COLUMNS).eq('id', id).single()
  if (readError || !data) return { ok: false, status: 500, error: 'comment_failed' }
  const dtos = await toCommentDtos(supabase, viewerId, post.post.author_id, [data as CommentRow])
  if (!dtos || dtos.length === 0) return { ok: false, status: 500, error: 'comment_failed' }
  return { ok: true, comment: dtos[0]! }
}

/**
 * Delete a comment: its own author may, and so may the post's author (their post, their
 * conversation). The comment's author may delete it even after losing sight of the post — it is
 * their text. Anybody else: 403 when they can see the post, else 404.
 */
export async function deleteComment(supabase: SupabaseClient, viewerId: string, postId: string, commentId: string): Promise<{ ok: true } | Failure> {
  if (!UUID_RE.test(postId) || !UUID_RE.test(commentId)) return { ok: false, status: 404, error: 'not_found' }
  const { data, error } = await supabase
    .from('post_comments')
    .select('id, author_id, posts!inner(author_id)')
    .eq('id', commentId)
    .eq('post_id', postId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[social] comment read failed', error.message)
    return { ok: false, status: 500, error: 'comment_failed' }
  }
  const row = data as unknown as { id: string; author_id: string; posts: { author_id: string } | Array<{ author_id: string }> } | null
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const postAuthor = Array.isArray(row.posts) ? row.posts[0]?.author_id : row.posts.author_id
  if (row.author_id !== viewerId && postAuthor !== viewerId) {
    const visible = await loadVisiblePost(supabase, viewerId, postId)
    if (!visible.ok) return visible
    return { ok: false, status: 403, error: 'not_your_comment' }
  }
  const { error: delError } = await supabase.rpc('social_comment_delete', { p_comment: row.id })
  if (delError) {
    console.error('[social] comment delete failed', delError.message)
    return { ok: false, status: 500, error: 'comment_failed' }
  }
  return { ok: true }
}
