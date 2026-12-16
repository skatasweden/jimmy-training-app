/**
 * Posts (spec 2026-11-26 social §5.5, §8.3) — the read side of the feed. A post is either the one
 * beside a completed session (`kind: 'session'`, id = the session's id) or a free post
 * (`kind: 'free'`: text and/or images/videos, no workout — not training, so no stats). ONE builder
 * (`buildPosts`) turns post rows into cards for every read:
 *
 *   readFeed          the posts of everybody who accepted you + your own, newest first, 20 a page
 *   readAuthorPosts   one person's posts (their profile) — only when canSeeAuthor says so
 *   readPost          one post (a notification opens it); the author also reads their own free
 *                     post before it is shared (a draft being put together)
 *   readOwnPost       the author's own post in any state — what the free-post writes answer
 *   loadVisiblePost   the gate the likes and comments go through: the post is shown and the
 *                     viewer may see its (active) author — else 404.
 *
 * Which posts are visible is decided in ONE place for all of them: `visiblePosts()`
 * (server/social/visibility.ts — the database filters on `follows`, never an id list in a URL).
 *
 * A card carries the description (never the secret `athlete_notes`), the media (signed URLs), for a
 * session post the stats (time, sets, kilos — server/social/stats.ts), the like count + whether you
 * liked it, and the comment count. A soft-deleted session hides its post; an inactive author hides
 * theirs from others.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanTranslations, type Translations } from '../lib/translations.js'
import { readPostMedia, type PostMediaDto } from './media.js'
import { readProfileRows, signAvatars, toPersonDto, type PersonDto } from './people.js'
import { sessionTotals, type SessionTotals } from './stats.js'
import { canSeeAuthor, visiblePosts } from './visibility.js'

export const FEED_PAGE_SIZE = 20

export type PostKind = 'session' | 'free'

export interface PostDto {
  /** The post's id — for a session post the id of its session. */
  id: string
  /** session = beside a completed session; free = text and/or media with no workout (not training). */
  kind: PostKind
  /** The session of a session post; null for a free post. */
  session_id: string | null
  author: PersonDto
  /** true when the viewer wrote it (may change it; a free post may also be deleted). */
  is_own: boolean
  /** Session posts: the workout as logged; null for a free post. */
  workout: { name: string; translations: Translations } | null
  /** The name in other languages comes from the program it was trained from (the reader may not see that space's names). */
  program: { name: string; translations: Translations } | null
  description: string | null
  /** Session posts: when the session was finished; null for a free post. */
  completed_at: string | null
  /** When it was shared — the feed's order; null for a free post not shared yet (its author's draft). */
  published_at: string | null
  created_at: string
  updated_at: string
  /** Session posts: time · sets · kilos; null for a free post (it is not training). */
  stats: SessionTotals | null
  media: PostMediaDto[]
  /** Names of the exercises the media sit on (exercise id → name). */
  exercise_names: Record<string, string>
  likes: { count: number; liked_by_me: boolean }
  comments: { count: number }
}

export interface PostPageDto {
  posts: PostDto[]
  /** Pass as `cursor` for the next page; null at the end. */
  next_cursor: string | null
}

interface SessionEmbed {
  started_at: string
  completed_at: string | null
  corrects_session_id: string | null
  is_test?: boolean
  workout_name: string | null
  program_name: string | null
  workouts: { translations: unknown } | { translations: unknown }[] | null
  program_assignments: { programs: { translations: unknown } | { translations: unknown }[] | null } | { programs: { translations: unknown } | { translations: unknown }[] | null }[] | null
}

const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

export interface PostRow {
  id: string
  author_id: string
  session_id: string | null
  description: string | null
  published_at: string | null
  created_at: string
  updated_at: string
  workout_sessions: SessionEmbed | SessionEmbed[] | null
}

const POST_SELECT =
  'id, author_id, session_id, description, published_at, created_at, updated_at, workout_sessions(started_at, completed_at, corrects_session_id, is_test, workout_name:prescription_snapshot->workout->>name, program_name:prescription_snapshot->program->>name, workouts(translations), program_assignments(programs(translations)))'

/** The post rows with their session (if any). Which of them may be seen is decided before. */
function postsQuery(supabase: SupabaseClient) {
  return supabase.from('posts').select(POST_SELECT)
}

type Failure = { ok: false; status: 400 | 404 | 500; error: string }

// ── cursor ──────────────────────────────────────────────────────────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isPostId(v: string): boolean {
  return UUID_RE.test(v)
}

/** The opaque cursor of the last post of a page: its published_at (as the DB wrote it) + id. Pure. */
export function encodeCursor(publishedAt: string, id: string): string {
  return btoa(JSON.stringify([publishedAt, id])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Undefined/empty = the first page; anything that is not a cursor we made = invalid_cursor. Pure. */
export function decodeCursor(raw: string | undefined): { ok: true; value: { publishedAt: string; id: string } | null } | { ok: false; error: string } {
  if (raw === undefined || raw === '') return { ok: true, value: null }
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/')
    const parsed = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as unknown
    if (Array.isArray(parsed) && parsed.length === 2) {
      const [publishedAt, id] = parsed as [unknown, unknown]
      if (typeof publishedAt === 'string' && typeof id === 'string' && UUID_RE.test(id) && !Number.isNaN(Date.parse(publishedAt)) && /^[0-9T:.+\- Z]+$/.test(publishedAt)) {
        return { ok: true, value: { publishedAt, id } }
      }
    }
  } catch {
    // falls through
  }
  return { ok: false, error: 'invalid_cursor' }
}

// ── the card builder ────────────────────────────────────────────────────────────────────────
const embedOf = (r: PostRow): SessionEmbed | null => (Array.isArray(r.workout_sessions) ? r.workout_sessions[0] ?? null : r.workout_sessions)

/** Post rows → cards, for `viewerId` (who already may see every author). Drops posts of inactive authors (except your own). null on a DB error. */
async function buildPosts(supabase: SupabaseClient, viewerId: string, rows: PostRow[]): Promise<PostDto[] | null> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const sessionRows = rows.filter((r) => r.session_id !== null)
  const [profiles, totals, media, likesRes, commentsRes] = await Promise.all([
    readProfileRows(supabase, rows.map((r) => r.author_id)),
    sessionTotals(supabase, sessionRows.map((r) => {
      const s = embedOf(r)
      return { id: r.session_id!, started_at: s?.started_at ?? r.created_at, completed_at: s?.completed_at ?? null, corrects_session_id: s?.corrects_session_id ?? null }
    })),
    readPostMedia(supabase, ids),
    supabase.from('post_likes').select('post_id, user_id').in('post_id', ids),
    supabase.from('post_comments').select('post_id').in('post_id', ids).is('deleted_at', null),
  ])
  if (!profiles || !totals || likesRes.error || commentsRes.error) {
    if (likesRes.error || commentsRes.error) console.error('[social] post counts failed', likesRes.error?.message ?? commentsRes.error?.message)
    return null
  }
  const urls = await signAvatars(supabase, profiles)
  const people = new Map(profiles.filter((p) => p.is_active || p.id === viewerId).map((p) => [p.id, toPersonDto(p, urls)]))

  const likeCount = new Map<string, number>()
  const likedByMe = new Set<string>()
  for (const l of (likesRes.data ?? []) as Array<{ post_id: string; user_id: string }>) {
    likeCount.set(l.post_id, (likeCount.get(l.post_id) ?? 0) + 1)
    if (l.user_id === viewerId) likedByMe.add(l.post_id)
  }
  const commentCount = new Map<string, number>()
  for (const c of (commentsRes.data ?? []) as Array<{ post_id: string }>) commentCount.set(c.post_id, (commentCount.get(c.post_id) ?? 0) + 1)

  const exerciseIds = [...new Set([...media.values()].flatMap((list) => list.flatMap((m) => (m.exercise_id ? [m.exercise_id] : []))))]
  const names = new Map<string, string>()
  if (exerciseIds.length > 0) {
    const { data, error } = await supabase.from('exercises').select('id, name').in('id', exerciseIds)
    if (error) console.error('[social] exercise names failed', error.message)
    for (const e of (data ?? []) as Array<{ id: string; name: string }>) names.set(e.id, e.name)
  }

  return rows.flatMap((r): PostDto[] => {
    const author = people.get(r.author_id)
    if (!author) return []
    const s = embedOf(r)
    if (r.session_id !== null && !s) return []
    // a session marked as a test never reaches the feed (the owner's list 2026-12-16 §2)
    if (s?.is_test) return []
    const list = media.get(r.id) ?? []
    const exerciseNames: Record<string, string> = {}
    for (const m of list) if (m.exercise_id && names.has(m.exercise_id)) exerciseNames[m.exercise_id] = names.get(m.exercise_id)!
    return [{
      id: r.id,
      kind: r.session_id !== null ? 'session' : 'free',
      session_id: r.session_id,
      author,
      is_own: r.author_id === viewerId,
      workout: s ? { name: s.workout_name ?? '', translations: cleanTranslations(one(s.workouts)?.translations) } : null,
      program: s?.program_name ? { name: s.program_name, translations: cleanTranslations(one(one(s.program_assignments)?.programs)?.translations) } : null,
      description: r.description ?? null,
      completed_at: s ? s.completed_at ?? r.published_at ?? r.created_at : null,
      published_at: r.published_at,
      created_at: r.created_at,
      updated_at: r.updated_at,
      stats: r.session_id !== null ? totals.get(r.session_id) ?? { duration_s: null, sets: 0, kg_lifted: 0 } : null,
      media: list,
      exercise_names: exerciseNames,
      likes: { count: likeCount.get(r.id) ?? 0, liked_by_me: likedByMe.has(r.id) },
      comments: { count: commentCount.get(r.id) ?? 0 },
    }]
  })
}

/** One page of the posts the viewer may see (optionally one author's), newest first, after the cursor. */
async function pageOf(supabase: SupabaseClient, viewerId: string, authorId: string | undefined, rawCursor: string | undefined): Promise<{ ok: true; page: PostPageDto } | Failure> {
  const cursor = decodeCursor(rawCursor)
  if (!cursor.ok) return { ok: false, status: 400, error: cursor.error }
  const refs = await visiblePosts(supabase, viewerId, { authorId, before: cursor.value, limit: FEED_PAGE_SIZE + 1 })
  if (!refs) return { ok: false, status: 500, error: 'feed_read_failed' }
  const more = refs.length > FEED_PAGE_SIZE
  const pageRefs = refs.slice(0, FEED_PAGE_SIZE)
  if (pageRefs.length === 0) return { ok: true, page: { posts: [], next_cursor: null } }
  const { data, error } = await postsQuery(supabase).in('id', pageRefs.map((r) => r.id))
  if (error) {
    console.error('[social] posts read failed', error.message)
    return { ok: false, status: 500, error: 'feed_read_failed' }
  }
  const byId = new Map(((data ?? []) as unknown as PostRow[]).map((r) => [r.id, r]))
  const posts = await buildPosts(supabase, viewerId, pageRefs.flatMap((r) => byId.get(r.id) ?? []))
  if (!posts) return { ok: false, status: 500, error: 'feed_read_failed' }
  const last = pageRefs[pageRefs.length - 1]
  return { ok: true, page: { posts, next_cursor: more && last ? encodeCursor(last.published_at, last.id) : null } }
}

/** The feed: everybody who accepted `viewerId` as a follower, and `viewerId` themselves. */
export async function readFeed(supabase: SupabaseClient, viewerId: string, cursor: string | undefined): Promise<{ ok: true; page: PostPageDto } | Failure> {
  return pageOf(supabase, viewerId, undefined, cursor)
}

/** One person's posts (their profile). 404 unless the viewer may see them (canSeeAuthor). */
export async function readAuthorPosts(supabase: SupabaseClient, viewerId: string, authorId: string, cursor: string | undefined): Promise<{ ok: true; page: PostPageDto } | Failure> {
  if (!(await canSeeAuthor(supabase, viewerId, authorId))) return { ok: false, status: 404, error: 'not_found' }
  return pageOf(supabase, viewerId, authorId, cursor)
}

async function postRow(supabase: SupabaseClient, postId: string): Promise<PostRow | null | 'error'> {
  const { data, error } = await postsQuery(supabase).eq('id', postId).maybeSingle()
  if (error) {
    console.error('[social] post read failed', error.message)
    return 'error'
  }
  return (data as unknown as PostRow | null) ?? null
}

/** The post row if visiblePosts lets the viewer see it (shown, live, an author they may see who is active); null otherwise; 'error' on a DB error. */
async function visiblePostRow(supabase: SupabaseClient, viewerId: string, postId: string): Promise<PostRow | null | 'error'> {
  if (!UUID_RE.test(postId)) return null
  const refs = await visiblePosts(supabase, viewerId, { postId, limit: 1 })
  if (!refs) return 'error'
  if (refs.length === 0) return null
  return postRow(supabase, postId)
}

/** The gate of every read/write on one post (likes, comments): the same rule as readPost — else 404, never "exists but hidden". */
export async function loadVisiblePost(supabase: SupabaseClient, viewerId: string, postId: string): Promise<{ ok: true; post: { id: string; author_id: string } } | Failure> {
  const row = await visiblePostRow(supabase, viewerId, postId)
  if (row === 'error') return { ok: false, status: 500, error: 'post_read_failed' }
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, post: { id: row.id, author_id: row.author_id } }
}

/** The author's own post as a card, in any state (a free post not shared yet included). 404 for anybody else's. */
export async function readOwnPost(supabase: SupabaseClient, authorId: string, postId: string): Promise<{ ok: true; post: PostDto } | Failure> {
  if (!UUID_RE.test(postId)) return { ok: false, status: 404, error: 'not_found' }
  const row = await postRow(supabase, postId)
  if (row === 'error') return { ok: false, status: 500, error: 'post_read_failed' }
  if (!row || row.author_id !== authorId) return { ok: false, status: 404, error: 'not_found' }
  const posts = await buildPosts(supabase, authorId, [row])
  if (!posts) return { ok: false, status: 500, error: 'post_read_failed' }
  if (posts.length === 0) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, post: posts[0]! }
}

/** One post as a card (a notification opens it). The author also reads their own free post before it is shared. */
export async function readPost(supabase: SupabaseClient, viewerId: string, postId: string): Promise<{ ok: true; post: PostDto } | Failure> {
  const row = await visiblePostRow(supabase, viewerId, postId)
  if (row === 'error') return { ok: false, status: 500, error: 'post_read_failed' }
  if (!row) {
    // a draft is the author's own business: their free post, not shared yet
    const own = UUID_RE.test(postId) ? await postRow(supabase, postId) : null
    if (own === 'error') return { ok: false, status: 500, error: 'post_read_failed' }
    if (own && own.author_id === viewerId && own.session_id === null) return readOwnPost(supabase, viewerId, postId)
    return { ok: false, status: 404, error: 'not_found' }
  }
  const posts = await buildPosts(supabase, viewerId, [row])
  if (!posts) return { ok: false, status: 500, error: 'post_read_failed' }
  if (posts.length === 0) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, post: posts[0]! }
}
