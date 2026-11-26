/**
 * Notifications (spec 2026-11-26 social §5.3) — read side. The rows are written ONLY by the social
 * engines inside the RPC of the action (a follow request, an accepted request, a like, a
 * comment); here they are listed, counted and marked read.
 *
 *   readNotifications  the pending follow requests on top (from `follows` — the source of truth,
 *                      each with Acceptera / Avböj in the app), then everything else newest first,
 *                      and the unread count.
 *   unreadCount        what the badge on the bell shows.
 *   markAllRead        opening the notification page reads everything.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { listFollowers } from './follow.js'
import { personSummaries, type PersonDto } from './people.js'

export const NOTIFICATION_KINDS = ['follow_request', 'follow_accepted', 'like', 'comment'] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]
export const NOTIFICATIONS_LIST_MAX = 50

export interface NotificationDto {
  id: string
  kind: NotificationKind
  actor: PersonDto
  /** like / comment: the post (a session post has its session's id). */
  post_id: string | null
  comment_id: string | null
  /** comment: the text of the comment (a deleted comment takes its notification with it). */
  comment_body: string | null
  /**
   * like / comment: which of your posts it was, so two "gillade ditt pass" in a row can be told
   * apart — a session post by the workout's name as it was logged and when it was finished, a free
   * post by the start of its text. null when the post is gone.
   */
  post: NotificationPostDto | null
  created_at: string
  read_at: string | null
}

export interface FollowRequestDto {
  person: PersonDto
  requested_at: string
}

export interface NotificationsDto {
  /** Pending follow requests to you, newest first — answer each with accept / decline. */
  requests: FollowRequestDto[]
  /** Everything else (accepted requests, likes, comments), newest first, at most 50. */
  items: NotificationDto[]
  unread: number
}

interface NotificationRow {
  id: string
  kind: NotificationKind
  actor_id: string
  post_id: string | null
  comment_id: string | null
  created_at: string
  read_at: string | null
}

export interface NotificationPostDto {
  kind: 'session' | 'free'
  /** Session posts: the workout as logged; null for a free post. */
  workout_name: string | null
  /** Session posts: when it was finished; null for a free post. */
  completed_at: string | null
  /** Free posts: the first characters of the text (null without text). */
  excerpt: string | null
  /** How many images and videos the post has — what names a free post that has no text. */
  images: number
  videos: number
}

/** How much of a free post's text names it in a notification. */
export const EXCERPT_MAX = 80

interface PostNameRow {
  id: string
  session_id: string | null
  description: string | null
  post_media: Array<{ kind: 'image' | 'video' }> | null
  workout_sessions: { completed_at: string | null; deleted_at: string | null; workout_name: string | null } | Array<{ completed_at: string | null; deleted_at: string | null; workout_name: string | null }> | null
}

/** The start of a text, on one line, cut at a word when it can be. Pure. */
export function excerptOf(text: string | null, max = EXCERPT_MAX): string | null {
  if (!text) return null
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat || null
  const cut = flat.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

function toNotificationPost(r: PostNameRow): NotificationPostDto | null {
  const media = r.post_media ?? []
  const images = media.filter((m) => m.kind === 'image').length
  const videos = media.length - images
  if (r.session_id === null) return { kind: 'free', workout_name: null, completed_at: null, excerpt: excerptOf(r.description), images, videos }
  const s = Array.isArray(r.workout_sessions) ? r.workout_sessions[0] ?? null : r.workout_sessions
  if (!s || s.deleted_at !== null) return null
  return { kind: 'session', workout_name: s.workout_name ?? '', completed_at: s.completed_at, excerpt: null, images, videos }
}

type Failure = { ok: false; status: 500; error: string }

export async function unreadCount(supabase: SupabaseClient, userId: string): Promise<number | null> {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('recipient_id', userId).is('read_at', null)
  if (error) {
    console.error('[social] unread count failed', error.message)
    return null
  }
  return count ?? 0
}

export async function readNotifications(supabase: SupabaseClient, userId: string): Promise<{ ok: true; notifications: NotificationsDto } | Failure> {
  const [requests, itemsRes, unread] = await Promise.all([
    listFollowers(supabase, userId, 'pending'),
    supabase
      .from('notifications')
      .select('id, kind, actor_id, post_id, comment_id, created_at, read_at')
      .eq('recipient_id', userId)
      .neq('kind', 'follow_request')
      .order('created_at', { ascending: false })
      .limit(NOTIFICATIONS_LIST_MAX),
    unreadCount(supabase, userId),
  ])
  if (!requests.ok || itemsRes.error || unread === null) {
    if (itemsRes.error) console.error('[social] notifications read failed', itemsRes.error.message)
    return { ok: false, status: 500, error: 'notifications_read_failed' }
  }
  const rows = (itemsRes.data ?? []) as NotificationRow[]
  const commentIds = rows.flatMap((r) => (r.comment_id ? [r.comment_id] : []))
  // A post is the recipient's OWN (likes and comments land on your posts), so naming it reveals nothing new.
  const postIds = [...new Set(rows.flatMap((r) => (r.post_id ? [r.post_id] : [])))]
  const [actors, commentsRes, postsRes] = await Promise.all([
    personSummaries(supabase, rows.map((r) => r.actor_id)),
    commentIds.length > 0
      ? supabase.from('post_comments').select('id, body').in('id', commentIds).is('deleted_at', null)
      : Promise.resolve({ data: [] as Array<{ id: string; body: string }>, error: null }),
    postIds.length > 0
      ? supabase
          .from('posts')
          .select('id, session_id, description, post_media(kind), workout_sessions(completed_at, deleted_at, workout_name:prescription_snapshot->workout->>name)')
          .in('id', postIds)
          .eq('author_id', userId)
      : Promise.resolve({ data: [] as PostNameRow[], error: null }),
  ])
  if (!actors || commentsRes.error || postsRes.error) {
    if (postsRes.error) console.error('[social] notification posts read failed', postsRes.error.message)
    return { ok: false, status: 500, error: 'notifications_read_failed' }
  }
  const bodies = new Map(((commentsRes.data ?? []) as Array<{ id: string; body: string }>).map((c) => [c.id, c.body]))
  const posts = new Map(((postsRes.data ?? []) as unknown as PostNameRow[]).flatMap((p) => {
    const named = toNotificationPost(p)
    return named ? [[p.id, named] as const] : []
  }))
  return {
    ok: true,
    notifications: {
      requests: requests.follows.map((f) => ({ person: f.person, requested_at: f.created_at })),
      items: rows.flatMap((r) => {
        const actor = actors.get(r.actor_id)
        return actor ? [{ id: r.id, kind: r.kind, actor, post_id: r.post_id, comment_id: r.comment_id, comment_body: r.comment_id ? bodies.get(r.comment_id) ?? null : null, post: r.post_id ? posts.get(r.post_id) ?? null : null, created_at: r.created_at, read_at: r.read_at }] : []
      }),
      unread,
    },
  }
}

/** Mark every unread notification of the person read. Answers how many it marked. */
export async function markAllRead(supabase: SupabaseClient, userId: string): Promise<{ ok: true; marked: number } | Failure> {
  const { data, error } = await supabase
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('recipient_id', userId)
    .is('read_at', null)
    .select('id')
  if (error) {
    console.error('[social] mark read failed', error.message)
    return { ok: false, status: 500, error: 'notifications_update_failed' }
  }
  return { ok: true, marked: (data ?? []).length }
}
