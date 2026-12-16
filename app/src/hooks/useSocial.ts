import type { Translations } from '@/lib/content-name'
import { useEffect } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import { apiJson, sendWhileUnloading } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import { onUserTableChange } from '@/lib/realtime'
import { uploadMedia, type MediaUpload, type Session, type SessionListItem, type SessionMedia } from '@/hooks/useSessions'

/**
 * People, follows and notifications (spec 2026-11-26 social §5.2, §5.3) — user-scoped like the
 * profile: `/api/social/*`, no org in the path or the query key. Every follow write invalidates the
 * whole `social` root (search results, profiles, notifications and the badge all show follow state).
 */
export type FollowStatus = 'none' | 'pending' | 'accepted'

export interface Person { id: string; display_name: string; avatar_url: string | null; bio: string | null }
export interface PersonResult extends Person { following: FollowStatus }
export interface PersonProfile {
  person: Person
  is_self: boolean
  following: FollowStatus
  follows_you: FollowStatus
  can_see: boolean
  content: ProfileContent | null
}

/** A lift's best estimated 1RM from the person's logs (server/ability — the last 90 days). */
export interface BestLift { exercise: { id: string; name: string }; one_rm_kg: number; from: { weight_kg: number; reps: number; date: string } }
export interface PublicExerciseAbility {
  exercise: { id: string; name: string }
  effective_one_rm_kg: number
  entered: { one_rm_kg: number; source: 'entered' | 'from_set'; basis: { weight_kg: number; reps: number; formula: 'epley' | 'brzycki' | 'lombardi' | 'oconner' } | null; measured_on: string | null } | null
  estimated: { one_rm_kg: number; from: { weight_kg: number; reps: number; date: string } } | null
}
/** What an accepted follower (and the person themselves) sees on a profile — server/social/profile.ts. */
export interface ProfileContent {
  /** null when the person does not share their statistics with you. */
  stats: { followers: number; following: number; sessions_completed: number; sessions_last_30_days: number; total_time_s: number; total_kg: number } | null
  best_lifts: BestLift[]
  /** null when the abilities are not shared with you; body weight null unless shared. */
  abilities: { metrics: Record<string, { value: number; measured_on: string | null } | null>; exercises: PublicExerciseAbility[] } | null
  /** May you read their sessions in detail (`usePersonSessions`)? */
  sessions_shared: boolean
}

/**
 * A feed card (server/social/posts.ts): a completed session (`kind: 'session'`, id = the session's
 * id, with its stats) or a free post (`kind: 'free'` — text and/or media, no workout, no stats: it
 * is not training). Never the secret note.
 */
export interface Post {
  id: string
  kind: 'session' | 'free'
  session_id: string | null
  author: Person
  is_own: boolean
  workout: { name: string; translations?: Translations } | null
  program: { name: string; translations?: Translations } | null
  description: string | null
  /** Session posts: when it was finished; null for a free post. */
  completed_at: string | null
  /** When it was shared; null for your free post's draft. */
  published_at: string | null
  created_at: string
  updated_at: string
  stats: { duration_s: number | null; sets: number; kg_lifted: number } | null
  media: SessionMedia[]
  exercise_names: Record<string, string>
  likes: { count: number; liked_by_me: boolean }
  comments: { count: number }
}
export interface PostPage { posts: Post[]; next_cursor: string | null }
export interface PostComment { id: string; post_id: string; author: Person; body: string; created_at: string; can_delete: boolean }
/** Mirrors server/social/reactions.ts COMMENT_LIMITS. */
export const COMMENT_MAX = 500
export type NotificationKind = 'follow_request' | 'follow_accepted' | 'like' | 'comment'
/** Which of your posts a like / comment is on: a session by its workout and day, a free post by the start of its text. */
export interface NotificationPost { kind: 'session' | 'free'; workout_name: string | null; completed_at: string | null; excerpt: string | null; images: number; videos: number }
export interface NotificationItem { id: string; kind: NotificationKind; actor: Person; post_id: string | null; comment_id: string | null; comment_body: string | null; post: NotificationPost | null; created_at: string; read_at: string | null }
export interface FollowRequest { person: Person; requested_at: string }
export interface Notifications { requests: FollowRequest[]; items: NotificationItem[]; unread: number }

export const SEARCH_MIN = 2

/**
 * What the search actually looks for — the same rule as the server's `normalizeSearch()`: the LIKE
 * wildcards (`%`, `_`, `*`) and `\` are dropped, then trimmed. "%%" is therefore too short, and
 * the page says "Skriv minst två bokstäver" instead of sending it and showing an error.
 */
export function searchTerm(q: string): string {
  return q.replace(/[%_*\\]/g, '').trim()
}

/** Search people by name; idle (no request) under two characters. */
export function usePeopleSearch(q: string) {
  const term = searchTerm(q)
  return useQuery({
    queryKey: qk.peopleSearch(term),
    queryFn: () => apiJson<PersonResult[]>(`/api/social/people?q=${encodeURIComponent(term)}`),
    enabled: term.length >= SEARCH_MIN,
    staleTime: 30_000,
  })
}

export function usePerson(userId: string | undefined) {
  return useQuery({
    queryKey: qk.person(userId ?? ''),
    queryFn: () => apiJson<PersonProfile>(`/api/social/people/${userId}`),
    enabled: !!userId,
  })
}

/** A person's completed sessions, newest first — when they share sessions with you (never the note). */
export function usePersonSessions(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.personSessions(userId ?? ''),
    queryFn: () => apiJson<SessionListItem[]>(`/api/social/people/${userId}/sessions`),
    enabled: !!userId && enabled,
    retry: false,
  })
}

/** One of their sessions, set by set (never the note). */
export function usePersonSession(userId: string | undefined, sessionId: string | undefined) {
  return useQuery({
    queryKey: qk.personSession(userId ?? '', sessionId ?? ''),
    queryFn: () => apiJson<Session>(`/api/social/people/${userId}/sessions/${sessionId}`),
    enabled: !!userId && !!sessionId,
    retry: false,
  })
}

function useSocialWrite<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ queryKey: qk.socialRoot() }),
  })
}

/** Ask to follow / cancel the request or stop following. */
export function useFollow() {
  return useSocialWrite((userId: string) => apiJson(`/api/social/people/${userId}/follow`, { method: 'POST' }))
}
export function useUnfollow() {
  return useSocialWrite((userId: string) => apiJson(`/api/social/people/${userId}/follow`, { method: 'DELETE' }))
}

/** Answer a follow request to you, or remove a follower. */
export function useAcceptFollower() {
  return useSocialWrite((userId: string) => apiJson(`/api/social/followers/${userId}/accept`, { method: 'POST' }))
}
export function useDeclineFollower() {
  return useSocialWrite((userId: string) => apiJson(`/api/social/followers/${userId}/decline`, { method: 'POST' }))
}
export function useRemoveFollower() {
  return useSocialWrite((userId: string) => apiJson(`/api/social/followers/${userId}`, { method: 'DELETE' }))
}

export function useNotifications() {
  return useQuery({ queryKey: qk.notifications(), queryFn: () => apiJson<Notifications>('/api/social/notifications') })
}

/**
 * Opening the notification page reads everything. The badge goes to zero and the cached list gets
 * its read_at, so a later visit that starts from the cache never shows an old item as new again;
 * the open page keeps its own note of what was new on this visit.
 */
export function useMarkNotificationsRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => apiJson<{ marked: number; unread: number }>('/api/social/notifications/read', { method: 'POST' }),
    onSuccess: () => {
      qc.setQueryData(qk.unreadNotifications(), { unread: 0 })
      const now = new Date().toISOString()
      qc.setQueryData<Notifications>(qk.notifications(), (old) => old
        ? { ...old, unread: 0, items: old.items.map((n) => (n.read_at === null ? { ...n, read_at: now } : n)) }
        : old)
    },
  })
}

/**
 * The badge on the bell. Realtime on `notifications` (the person's own rows) invalidates it — and
 * every other social answer — the moment something happens; a slow poll covers a dropped socket.
 */
export function useUnreadNotifications(userId: string | null | undefined) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!userId) return
    // A notification means a follow changed (a request, a yes) — so every social answer may be
    // stale: the badge, the list, and a profile that is open right now (Förfrågan skickad → Följer).
    return onUserTableChange('notifications', 'recipient_id', userId, () => {
      void qc.invalidateQueries({ queryKey: qk.socialRoot() })
    })
  }, [qc, userId])
  return useQuery({
    queryKey: qk.unreadNotifications(),
    queryFn: () => apiJson<{ unread: number }>('/api/social/notifications/unread'),
    enabled: !!userId,
    refetchInterval: 120_000,
    select: (d) => d.unread,
  })
}

// ── the feed, posts, likes, comments (spec §5.5) ────────────────────────────────────────────

function postPages(key: readonly unknown[], url: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => apiJson<PostPage>(pageParam ? `${url}?cursor=${encodeURIComponent(pageParam)}` : url),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled,
  })
}

/** The feed: the people who accepted you + yourself, 20 a page. */
export function useFeed() {
  return postPages(qk.feed(), '/api/social/feed')
}

/** One person's sessions as posts — only asked for once they can be seen (`enabled`). */
export function usePersonPosts(userId: string | undefined, enabled: boolean) {
  return postPages(qk.personPosts(userId ?? ''), `/api/social/people/${userId}/posts`, enabled && !!userId)
}

export function usePost(postId: string | undefined) {
  return useQuery({ queryKey: qk.post(postId ?? ''), queryFn: () => apiJson<Post>(`/api/social/posts/${postId}`), enabled: !!postId })
}

/** Change one post wherever it is cached (the feed, a profile, the single post). */
export function patchPost(qc: QueryClient, postId: string, patch: (p: Post) => Post) {
  for (const [key, data] of qc.getQueriesData<InfiniteData<PostPage> | Post>({ queryKey: qk.postsRoot() })) {
    if (!data) continue
    if ('pages' in data) {
      qc.setQueryData<InfiniteData<PostPage>>(key, { ...data, pages: data.pages.map((pg) => ({ ...pg, posts: pg.posts.map((p) => (p.id === postId ? patch(p) : p)) })) })
    } else if (data.id === postId) {
      qc.setQueryData<Post>(key, patch(data))
    }
  }
}

/** Like / take the like back — the flame fills at once; the server's count settles it. */
export function useLikePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ postId, liked }: { postId: string; liked: boolean }) =>
      apiJson<{ post_id: string; liked: boolean; likes: number }>(`/api/social/posts/${postId}/like`, { method: liked ? 'POST' : 'DELETE' }),
    onMutate: ({ postId, liked }) => {
      patchPost(qc, postId, (p) => (p.likes.liked_by_me === liked ? p : { ...p, likes: { liked_by_me: liked, count: Math.max(0, p.likes.count + (liked ? 1 : -1)) } }))
    },
    onError: (_e, { postId, liked }) => {
      patchPost(qc, postId, (p) => ({ ...p, likes: { liked_by_me: !liked, count: Math.max(0, p.likes.count + (liked ? -1 : 1)) } }))
    },
    onSuccess: (state) => {
      patchPost(qc, state.post_id, (p) => ({ ...p, likes: { liked_by_me: state.liked, count: state.likes } }))
      void qc.invalidateQueries({ queryKey: qk.likers(state.post_id) })
    },
  })
}

export function useLikers(postId: string, enabled: boolean) {
  return useQuery({ queryKey: qk.likers(postId), queryFn: () => apiJson<Person[]>(`/api/social/posts/${postId}/likes`), enabled })
}

export function useComments(postId: string, enabled = true) {
  return useQuery({ queryKey: qk.comments(postId), queryFn: () => apiJson<PostComment[]>(`/api/social/posts/${postId}/comments`), enabled })
}

export function useAddComment(postId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: string) => apiJson<PostComment>(`/api/social/posts/${postId}/comments`, { method: 'POST', body: JSON.stringify({ body }) }),
    onSuccess: (comment) => {
      qc.setQueryData<PostComment[]>(qk.comments(postId), (old) => (old ? [...old, comment] : [comment]))
      patchPost(qc, postId, (p) => ({ ...p, comments: { count: p.comments.count + 1 } }))
      void qc.invalidateQueries({ queryKey: qk.comments(postId) })
    },
  })
}

export function useDeleteComment(postId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (commentId: string) => apiJson<void>(`/api/social/posts/${postId}/comments/${commentId}`, { method: 'DELETE' }),
    onSuccess: (_v, commentId) => {
      qc.setQueryData<PostComment[]>(qk.comments(postId), (old) => old?.filter((c) => c.id !== commentId))
      patchPost(qc, postId, (p) => ({ ...p, comments: { count: Math.max(0, p.comments.count - 1) } }))
      void qc.invalidateQueries({ queryKey: qk.comments(postId) })
    },
  })
}

// ── free posts (spec §8.3): a post without a session ─────────────────────────────────────────

/** When a time is the moment a post was shared: a session post's finish, a free post's "Dela". */
export function postTime(p: Pick<Post, 'completed_at' | 'published_at' | 'created_at'>): string {
  return p.completed_at ?? p.published_at ?? p.created_at
}

/** Every list of posts, the profiles (their counts) and the notifications may have changed. */
function refreshPosts(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.postsRoot() })
}

/**
 * Write a free post. `{ description }` shares it at once; `{ draft: true }` creates it unshared so
 * its images/videos can upload one by one (the composer does this on the first file), then
 * `usePublishPost` shares it.
 */
export function useCreatePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { description?: string | null; draft?: boolean }) => apiJson<Post>('/api/social/posts', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (post) => { if (post.published_at) refreshPosts(qc) },
  })
}

/** Share a draft, with its final text. */
export function usePublishPost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ postId, description }: { postId: string; description: string | null }) =>
      apiJson<Post>(`/api/social/posts/${postId}/publish`, { method: 'POST', body: JSON.stringify({ description }) }),
    onSuccess: () => refreshPosts(qc),
  })
}

/**
 * Change your free post — its text and/or its whole media list (`media`: the ids after the change,
 * in order; new files come from a draft — the edit sheet's), in one call that lands whole or not at
 * all. The server's answer is patched into every cached list at once.
 */
export function useUpdateFreePost(postId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { description?: string | null; media?: string[] }) => apiJson<Post>(`/api/social/posts/${postId}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (post) => patchPost(qc, postId, () => post),
  })
}

/** Delete a free post or a draft, media included (the plain call — `useDeletePost` wraps it). */
export function deletePost(postId: string): Promise<void> {
  return apiJson<void>(`/api/social/posts/${postId}`, { method: 'DELETE' })
}

/**
 * Throw a draft away while the page goes away (a reload, the tab closed, a back button out of the
 * app) — sent with `keepalive` so it still reaches the server; nothing can be awaited then.
 */
export function deleteDraftWhileUnloading(postId: string): void {
  sendWhileUnloading(`/api/social/posts/${postId}`, 'DELETE')
}

export function useDeletePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: deletePost,
    onSuccess: (_v, postId) => {
      qc.removeQueries({ queryKey: qk.post(postId) })
      refreshPosts(qc)
    },
  })
}

/** Upload one file onto a free post (the same media engine as a session's). */
export function uploadPostMedia(postId: string, p: MediaUpload): Promise<SessionMedia> {
  return uploadMedia(`/api/social/posts/${postId}`, p)
}

/** Take one image/video off a free post. */
export function removePostMedia(postId: string, mediaId: string): Promise<void> {
  return apiJson<void>(`/api/social/posts/${postId}/media/${mediaId}`, { method: 'DELETE' })
}
