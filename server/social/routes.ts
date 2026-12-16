/**
 * /api/social — people, follows, notifications, the feed, likes and comments (spec 2026-11-26
 * social §5.2, §5.3, §5.5). USER-scoped
 * like /api/user: a person acts as themselves, there is no org in the path. Every handler is a thin
 * shell over the engines in this folder — /api/v1 calls the same functions.
 *
 *   GET    /people?q=                 search by name
 *   GET    /people/:userId            a profile (content only when canSeeAuthor)
 *   POST   /people/:userId/follow     ask to follow
 *   DELETE /people/:userId/follow     cancel the request / stop following
 *   GET    /followers?status=         who follows you (or asked to)
 *   GET    /following?status=         whom you follow (or asked to)
 *   POST   /followers/:userId/accept  accept a request
 *   POST   /followers/:userId/decline decline a request
 *   DELETE /followers/:userId         remove a follower
 *   GET    /notifications             requests + the list + unread
 *   GET    /notifications/unread      the badge
 *   POST   /notifications/read        mark everything read
 *   GET    /feed?cursor=              the feed: accepted followees + yourself, 20 a page (part 4)
 *   GET    /people/:userId/posts      one person's posts (canSeeAuthor)
 *   GET    /people/:userId/sessions[/:sessionId]   their sessions in detail, when shared (person-sessions.ts, 1.12.0)
 *   POST   /posts                     a free post { description, draft? } (no workout — §8.3)
 *   GET    /posts/:postId             one post (a session post has its session's id)
 *   PATCH  /posts/:postId             your free post's description · DELETE deletes it (for real)
 *   POST   /posts/:postId/publish     share your free post's draft { description? }
 *   POST   /posts/:postId/media       raw body (?kind=image|video) on your free post
 *   PUT    /posts/:postId/media/:mediaId/poster · DELETE /posts/:postId/media/:mediaId
 *   POST   /posts/:postId/like        like · DELETE takes it back
 *   GET    /posts/:postId/likes       who liked it
 *   GET    /posts/:postId/comments    the comments · POST { body } adds one
 *   DELETE /posts/:postId/comments/:commentId   the comment's author or the post's author
 *
 * A SESSION post's description and media are changed where the session lives:
 * PUT /api/sessions/:orgId/:id/post, …/media.
 */
import { Hono, type Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { UNAUTHORIZED_BODY } from '../middleware/auth.js'
import { acceptFollower, declineFollower, listFollowers, listFollowing, parseFollowStatusFilter, removeFollower, requestFollow, unfollow } from './follow.js'
import { markAllRead, readNotifications, unreadCount } from './notifications.js'
import { isPersonId, searchPeople } from './people.js'
import { readPersonProfile } from './profile.js'
import { listPersonSessions, readPersonSession } from './person-sessions.js'
import { isMediaId, parseMediaUpload } from './media.js'
import { addFreePostMedia, createFreePost, deleteFreePost, publishFreePost, removeFreePostMedia, setFreePostMediaPoster, updateFreePost } from './post.js'
import { readAuthorPosts, readFeed, readPost } from './posts.js'
import { addComment, deleteComment, likePost, listComments, listLikes, unlikePost } from './reactions.js'

export function createSocialRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const me = (c: Context<AppEnv>) => c.get('userId') as string
  const NOT_FOUND = { error: 'not_found' } as const

  // Every route here needs a person (the local service bypass has none).
  app.use('*', async (c, next) => {
    if (!c.get('userId')) return c.json(UNAUTHORIZED_BODY, 401)
    await next()
  })

  app.get('/people', async (c) => {
    const r = await searchPeople(supabase, me(c), c.req.query('q'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.people)
  })

  app.get('/people/:userId', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await readPersonProfile(supabase, me(c), userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.profile)
  })

  // 1.12.0 — their sessions in detail, when they share sessions with you (sharing.ts)
  app.get('/people/:userId/sessions', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await listPersonSessions(supabase, me(c), userId, Number(c.req.query('limit') ?? 50) || 50, Number(c.req.query('offset') ?? 0) || 0)
    return r.ok ? c.json(r.sessions) : c.json({ error: r.error }, r.status)
  })
  app.get('/people/:userId/sessions/:sessionId', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await readPersonSession(supabase, me(c), userId, c.req.param('sessionId'))
    return r.ok ? c.json(r.session) : c.json({ error: r.error }, r.status)
  })

  app.post('/people/:userId/follow', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await requestFollow(supabase, me(c), userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ following: r.following }, r.created ? 201 : 200)
  })

  app.delete('/people/:userId/follow', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await unfollow(supabase, me(c), userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ following: 'none' })
  })

  for (const side of ['followers', 'following'] as const) {
    app.get(`/${side}`, async (c) => {
      const status = parseFollowStatusFilter(c.req.query('status'))
      if (!status.ok) return c.json({ error: status.error }, 400)
      const r = side === 'followers' ? await listFollowers(supabase, me(c), status.value) : await listFollowing(supabase, me(c), status.value)
      if (!r.ok) return c.json({ error: r.error }, r.status)
      return c.json(r.follows)
    })
  }

  app.post('/followers/:userId/accept', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await acceptFollower(supabase, me(c), userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ follows_you: 'accepted' })
  })

  app.post('/followers/:userId/decline', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await declineFollower(supabase, me(c), userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ follows_you: 'none' })
  })

  app.delete('/followers/:userId', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await removeFollower(supabase, me(c), userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ follows_you: 'none' })
  })

  app.get('/notifications', async (c) => {
    const r = await readNotifications(supabase, me(c))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.notifications)
  })

  app.get('/notifications/unread', async (c) => {
    const n = await unreadCount(supabase, me(c))
    if (n === null) return c.json({ error: 'notifications_read_failed' }, 500)
    return c.json({ unread: n })
  })

  app.post('/notifications/read', async (c) => {
    const r = await markAllRead(supabase, me(c))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ marked: r.marked, unread: 0 })
  })

  // ── the feed, posts, likes, comments (part 4) ──
  app.get('/feed', async (c) => {
    const r = await readFeed(supabase, me(c), c.req.query('cursor'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.page)
  })

  app.get('/people/:userId/posts', async (c) => {
    const userId = c.req.param('userId')
    if (!isPersonId(userId)) return c.json(NOT_FOUND, 404)
    const r = await readAuthorPosts(supabase, me(c), userId, c.req.query('cursor'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.page)
  })

  // ── free posts (§8.3) — the author's own; every write through server/social/post.ts ──
  app.post('/posts', async (c) => {
    const r = await createFreePost(supabase, me(c), await c.req.json().catch(() => null))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.post, 201)
  })

  app.patch('/posts/:postId', async (c) => {
    const r = await updateFreePost(supabase, me(c), c.req.param('postId'), await c.req.json().catch(() => null))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.post)
  })

  app.post('/posts/:postId/publish', async (c) => {
    const r = await publishFreePost(supabase, me(c), c.req.param('postId'), await c.req.json().catch(() => null))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.post)
  })

  app.delete('/posts/:postId', async (c) => {
    const r = await deleteFreePost(supabase, me(c), c.req.param('postId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  app.post('/posts/:postId/media', async (c) => {
    const q = parseMediaUpload(c.req.query('kind'), c.req.query('exercise_id'), c.req.header('content-length'))
    if (!q.ok) return c.json({ error: q.error }, q.status)
    const r = await addFreePostMedia(supabase, { authorId: me(c), postId: c.req.param('postId'), kind: q.kind, exerciseId: q.exerciseId, bytes: await c.req.arrayBuffer() })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.media, 201)
  })

  app.put('/posts/:postId/media/:mediaId/poster', async (c) => {
    if (!isMediaId(c.req.param('mediaId'))) return c.json(NOT_FOUND, 404)
    const q = parseMediaUpload('image', undefined, c.req.header('content-length'))
    if (!q.ok) return c.json({ error: q.error }, q.status)
    const r = await setFreePostMediaPoster(supabase, { authorId: me(c), postId: c.req.param('postId'), mediaId: c.req.param('mediaId'), bytes: await c.req.arrayBuffer() })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.media)
  })

  app.delete('/posts/:postId/media/:mediaId', async (c) => {
    if (!isMediaId(c.req.param('mediaId'))) return c.json(NOT_FOUND, 404)
    const r = await removeFreePostMedia(supabase, { authorId: me(c), postId: c.req.param('postId'), mediaId: c.req.param('mediaId') })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  app.get('/posts/:postId', async (c) => {
    const r = await readPost(supabase, me(c), c.req.param('postId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.post)
  })

  app.post('/posts/:postId/like', async (c) => {
    const r = await likePost(supabase, me(c), c.req.param('postId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.state, r.changed ? 201 : 200)
  })

  app.delete('/posts/:postId/like', async (c) => {
    const r = await unlikePost(supabase, me(c), c.req.param('postId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.state)
  })

  app.get('/posts/:postId/likes', async (c) => {
    const r = await listLikes(supabase, me(c), c.req.param('postId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.people)
  })

  app.get('/posts/:postId/comments', async (c) => {
    const r = await listComments(supabase, me(c), c.req.param('postId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.comments)
  })

  app.post('/posts/:postId/comments', async (c) => {
    const r = await addComment(supabase, me(c), c.req.param('postId'), await c.req.json().catch(() => null))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.comment, 201)
  })

  app.delete('/posts/:postId/comments/:commentId', async (c) => {
    const r = await deleteComment(supabase, me(c), c.req.param('postId'), c.req.param('commentId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  return app
}
