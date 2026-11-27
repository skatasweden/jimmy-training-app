import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface Person { id: string; display_name: string; avatar_url: string | null; bio: string | null }
interface Post {
  id: string
  kind: 'session' | 'free'
  session_id: string | null
  author: Person
  is_own: boolean
  workout: { name: string } | null
  program: { name: string } | null
  description: string | null
  completed_at: string | null
  published_at: string | null
  stats: { duration_s: number | null; sets: number; kg_lifted: number } | null
  media: Array<{ id: string; post_id: string; kind: string }>
  likes: { count: number; liked_by_me: boolean }
  comments: { count: number }
}
interface PostPage { posts: Post[]; next_cursor: string | null }
interface Comment { id: string; post_id: string; author: Person; body: string; can_delete: boolean }
interface Profile {
  can_see: boolean
  content: null | {
    stats: { sessions_completed: number; sessions_last_30_days: number; total_time_s: number; total_kg: number; followers: number; following: number }
    best_lifts: Array<{ exercise: { id: string; name: string }; one_rm_kg: number; from: { weight_kg: number; reps: number } }>
    abilities: null | { metrics: Record<string, { value: number } | null>; exercises: Array<{ exercise: { id: string }; effective_one_rm_kg: number }> }
  }
}
interface Notifications { items: Array<{ kind: string; actor: Person; post_id: string | null; comment_id: string | null; comment_body: string | null; post: { kind: 'session' | 'free'; workout_name: string | null; completed_at: string | null; excerpt: string | null } | null }> }
interface One<T> { data: T }
interface List<T> { data: T[]; pagination: { has_more: boolean } }
interface ErrorBody { code: string }

const json = async <T,>(res: Response) => (await res.json()) as T

async function spaceOf(user: TestUser): Promise<string> {
  return (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))).org.id
}

/**
 * Social part 4 (spec 2026-11-26 §5.5–5.7): the feed (accepted followees + yourself, cursor pages
 * of 20), post cards (stats, never the secret note), likes and comments with their notifications,
 * the profile content after acceptance, /api/v1 and the GDPR export — THE rule (canSeeAuthor) on
 * every read.
 */
describe('social: feed, posts, likes, comments', () => {
  const stamp = crypto.randomUUID().slice(0, 6)
  let alva: TestUser, bo: TestUser, cleo: TestUser
  let alvaSpace: string, boSpace: string, cleoSpace: string
  let squat: string
  let postId: string
  let boComment: string

  async function finishSession(user: TestUser, space: string, workoutId: string, body: Record<string, unknown>, logSet = true): Promise<string> {
    const started = await json<{ id: string }>(await api('POST', `/api/sessions/${space}`, user.token, { workout_id: workoutId }))
    if (logSet) expect((await api('PUT', `/api/sessions/${space}/${started.id}/rows/0/sets/1`, user.token, {})).status).toBe(200)
    expect((await api('POST', `/api/sessions/${space}/${started.id}/complete`, user.token, body)).status).toBe(200)
    return started.id
  }

  beforeAll(async () => {
    ;[alva, bo, cleo] = await Promise.all([
      createTestUser('feed-alva', `Alva Feed ${stamp}`),
      createTestUser('feed-bo', `Bo Feed ${stamp}`),
      createTestUser('feed-cleo', `Cleo Feed ${stamp}`),
    ])
    ;[alvaSpace, boSpace, cleoSpace] = await Promise.all([spaceOf(alva), spaceOf(bo), spaceOf(cleo)])
    squat = (await json<{ id: string }>(await api('POST', `/api/exercises/${alvaSpace}`, alva.token, { name: `Knäböj feed ${stamp}`, load_type: 'weight' }))).id
    const workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${alvaSpace}`, alva.token, {
      name: `Ben feed ${stamp}`, rows: [{ exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }], rest_s: 90 } }],
    }))).id
    postId = await finishSession(alva, alvaSpace, workoutId, { description: 'Tunga ben', athlete_notes: 'HEMLIG anteckning', rpe_session: 8 })

    // bo follows alva (accepted); cleo only asked (pending)
    await api('POST', `/api/social/people/${alva.id}/follow`, bo.token)
    expect((await api('POST', `/api/social/followers/${bo.id}/accept`, alva.token)).status).toBe(200)
    await api('POST', `/api/social/people/${alva.id}/follow`, cleo.token)
  })
  afterAll(async () => {
    for (const s of [alvaSpace, boSpace, cleoSpace]) await deleteOrg(s)
    await Promise.all([alva, bo, cleo].map((u) => deleteTestUser(u.id)))
  })

  it('GET /api/social/feed: an accepted follower sees the post as a card — stats, counts, never the secret note', async () => {
    const res = await api('GET', '/api/social/feed', bo.token)
    expect(res.status).toBe(200)
    const page = await json<PostPage>(res)
    const post = page.posts.find((p) => p.id === postId)!
    expect(post).toMatchObject({
      kind: 'session',
      session_id: postId,
      author: { id: alva.id, display_name: `Alva Feed ${stamp}` },
      is_own: false,
      workout: { name: `Ben feed ${stamp}` },
      description: 'Tunga ben',
      stats: { sets: 1, kg_lifted: 500 },
      likes: { count: 0, liked_by_me: false },
      comments: { count: 0 },
    })
    expect(post.stats!.duration_s).toBeGreaterThanOrEqual(0)
    expect(post.published_at).toEqual(expect.any(String))
    expect(JSON.stringify(page)).not.toContain('HEMLIG')
    expect(post).not.toHaveProperty('athlete_notes')
    expect(post).not.toHaveProperty('rpe_session')
  })

  it('THE rule: a pending follower and a stranger see nothing; the author sees their own post (is_own)', async () => {
    const cleoFeed = await json<PostPage>(await api('GET', '/api/social/feed', cleo.token))
    expect(cleoFeed.posts.map((p) => p.id)).not.toContain(postId)
    expect((await api('GET', `/api/social/posts/${postId}`, cleo.token)).status).toBe(404)
    expect((await api('GET', `/api/social/people/${alva.id}/posts`, cleo.token)).status).toBe(404)
    expect((await api('POST', `/api/social/posts/${postId}/like`, cleo.token)).status).toBe(404)
    expect((await api('GET', `/api/social/posts/${postId}/comments`, cleo.token)).status).toBe(404)
    expect((await api('POST', `/api/social/posts/${postId}/comments`, cleo.token, { body: 'hej' })).status).toBe(404)
    const own = await json<PostPage>(await api('GET', '/api/social/feed', alva.token))
    expect(own.posts.find((p) => p.id === postId)).toMatchObject({ is_own: true })
    expect((await api('GET', '/api/social/feed', null)).status).toBe(401)
  })

  it('an inactive author: the post is gone for a follower on every read and write — the feed, the post, its likes and comments — but not for the author', async () => {
    expect((await admin.from('user_profiles').update({ is_active: false }).eq('id', alva.id)).error).toBeNull()
    try {
      const boFeed = await json<PostPage>(await api('GET', '/api/social/feed', bo.token))
      expect(boFeed.posts.map((p) => p.id)).not.toContain(postId)
      expect((await api('GET', `/api/social/posts/${postId}`, bo.token)).status).toBe(404)
      expect((await api('POST', `/api/social/posts/${postId}/like`, bo.token)).status).toBe(404)
      expect((await api('GET', `/api/social/posts/${postId}/likes`, bo.token)).status).toBe(404)
      expect((await api('GET', `/api/social/posts/${postId}/comments`, bo.token)).status).toBe(404)
      expect((await api('POST', `/api/social/posts/${postId}/comments`, bo.token, { body: 'hej' })).status).toBe(404)
      // the author's own view does not depend on is_active
      const { data: own, error } = await admin.rpc('social_visible_posts', { p_viewer: alva.id, p_post: postId })
      expect(error).toBeNull()
      expect((own as Array<{ id: string }>).map((r) => r.id)).toEqual([postId])
    } finally {
      await admin.from('user_profiles').update({ is_active: true }).eq('id', alva.id)
    }
    expect((await api('GET', `/api/social/posts/${postId}`, bo.token)).status).toBe(200)
  })

  it('the feed filters on follows in the database: 250 accepted follows still answer 200 (no author list in the URL)', async () => {
    const ids: string[] = []
    try {
      for (let batch = 0; batch < 10; batch++) {
        const created = await Promise.all(Array.from({ length: 25 }, async () => {
          const r = await admin.auth.admin.createUser({ email: `feed-many-${crypto.randomUUID().slice(0, 12)}@test.local`, email_confirm: true, user_metadata: { display_name: `Många ${stamp}` } })
          if (r.error || !r.data.user) throw new Error(r.error?.message ?? 'no user')
          return r.data.user.id
        }))
        ids.push(...created)
      }
      const now = new Date().toISOString()
      const { error } = await admin.from('follows').insert(ids.map((id) => ({ follower_id: bo.id, followee_id: id, status: 'accepted', accepted_at: now })))
      expect(error).toBeNull()
      const res = await api('GET', '/api/social/feed', bo.token)
      expect(res.status).toBe(200)
      expect((await json<PostPage>(res)).posts.map((p) => p.id)).toContain(postId)
    } finally {
      for (let i = 0; i < ids.length; i += 25) await Promise.all(ids.slice(i, i + 25).map((id) => admin.auth.admin.deleteUser(id)))
    }
  }, 120_000)

  it('likes: idempotent, counted, notify the author once; unlike removes the notification', async () => {
    const like = await api('POST', `/api/social/posts/${postId}/like`, bo.token)
    expect(like.status).toBe(201)
    expect(await json(like)).toEqual({ post_id: postId, liked: true, likes: 1 })
    const again = await api('POST', `/api/social/posts/${postId}/like`, bo.token)
    expect(again.status).toBe(200)
    expect((await json<{ likes: number }>(again)).likes).toBe(1)
    // the author liking their own post: counted, no notification
    await api('POST', `/api/social/posts/${postId}/like`, alva.token)
    const post = await json<Post>(await api('GET', `/api/social/posts/${postId}`, bo.token))
    expect(post.likes).toEqual({ count: 2, liked_by_me: true })
    const likers = await json<Person[]>(await api('GET', `/api/social/posts/${postId}/likes`, bo.token))
    expect(likers.map((p) => p.id).sort()).toEqual([alva.id, bo.id].sort())

    let n = await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))
    expect(n.items.filter((i) => i.kind === 'like')).toEqual([expect.objectContaining({ actor: expect.objectContaining({ id: bo.id }), post_id: postId, post: { kind: 'session', workout_name: `Ben feed ${stamp}`, completed_at: expect.any(String), excerpt: null, images: expect.any(Number), videos: expect.any(Number) } })])
    const un = await api('DELETE', `/api/social/posts/${postId}/like`, bo.token)
    expect(await json(un)).toEqual({ post_id: postId, liked: false, likes: 1 })
    n = await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))
    expect(n.items.filter((i) => i.kind === 'like')).toEqual([])
    await api('POST', `/api/social/posts/${postId}/like`, bo.token)
  })

  it('comments: add (trimmed, ≤ 500, never empty), list oldest first, notify the author with the text', async () => {
    expect((await api('POST', `/api/social/posts/${postId}/comments`, bo.token, { body: '   ' })).status).toBe(400)
    expect((await api('POST', `/api/social/posts/${postId}/comments`, bo.token, { body: 'x'.repeat(501) })).status).toBe(400)
    const add = await api('POST', `/api/social/posts/${postId}/comments`, bo.token, { body: '  Starkt jobbat!  ' })
    expect(add.status).toBe(201)
    const c = await json<Comment>(add)
    boComment = c.id
    expect(c).toMatchObject({ post_id: postId, body: 'Starkt jobbat!', can_delete: true, author: { id: bo.id } })
    await api('POST', `/api/social/posts/${postId}/comments`, alva.token, { body: 'Tack!' })
    const list = await json<Comment[]>(await api('GET', `/api/social/posts/${postId}/comments`, bo.token))
    expect(list.map((x) => x.body)).toEqual(['Starkt jobbat!', 'Tack!'])
    // bo may delete his own, not alva's on alva's post
    expect(list.map((x) => x.can_delete)).toEqual([true, false])
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))
    expect(n.items.filter((i) => i.kind === 'comment')).toEqual([expect.objectContaining({ comment_id: c.id, comment_body: 'Starkt jobbat!', post_id: postId })])
    expect((await json<Post>(await api('GET', `/api/social/posts/${postId}`, bo.token))).comments.count).toBe(2)
  })

  it('delete a comment: its author or the post\'s author; anybody else 403; the notification goes', async () => {
    const list = await json<Comment[]>(await api('GET', `/api/social/posts/${postId}/comments`, alva.token))
    expect(list.every((x) => x.can_delete)).toBe(true)
    const alvasOwn = list.find((x) => x.author.id === alva.id)!
    expect((await api('DELETE', `/api/social/posts/${postId}/comments/${alvasOwn.id}`, bo.token)).status).toBe(403)
    // the post's author deletes bo's comment
    expect((await api('DELETE', `/api/social/posts/${postId}/comments/${boComment}`, alva.token)).status).toBe(204)
    expect((await api('DELETE', `/api/social/posts/${postId}/comments/${boComment}`, alva.token)).status).toBe(404)
    const after = await json<Comment[]>(await api('GET', `/api/social/posts/${postId}/comments`, bo.token))
    expect(after.map((x) => x.id)).toEqual([alvasOwn.id])
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))
    expect(n.items.filter((i) => i.kind === 'comment')).toEqual([])
    // soft-deleted: the row stays with deleted_at
    const { data } = await admin.from('post_comments').select('deleted_at').eq('id', boComment).single()
    expect((data as { deleted_at: string | null }).deleted_at).not.toBeNull()
  })

  it('profile content after acceptance: totals, best estimated 1RM from the logs, abilities, and the sessions as posts', async () => {
    await api('PUT', `/api/abilities/${alvaSpace}/metrics/max_hr_bpm`, alva.token, { value: 190, note: 'privat anteckning' })
    const profile = await json<Profile>(await api('GET', `/api/social/people/${alva.id}`, bo.token))
    expect(profile.can_see).toBe(true)
    const content = profile.content!
    expect(content.stats).toMatchObject({ sessions_completed: 1, sessions_last_30_days: 1, total_kg: 500, followers: 1 })
    expect(content.stats.total_time_s).toBeGreaterThanOrEqual(0)
    // 5 × 100 kg (Epley): 100 × (1 + 5/30) = 116.67 → 116.5
    expect(content.best_lifts).toEqual([expect.objectContaining({ exercise: { id: squat, name: `Knäböj feed ${stamp}` }, one_rm_kg: 116.5, from: expect.objectContaining({ weight_kg: 100, reps: 5 }) })])
    expect(content.abilities!.metrics.max_hr_bpm).toMatchObject({ value: 190 })
    expect(JSON.stringify(content)).not.toContain('privat anteckning')
    const posts = await json<PostPage>(await api('GET', `/api/social/people/${alva.id}/posts`, bo.token))
    expect(posts.posts.map((p) => p.id)).toEqual([postId])
    // before acceptance: nothing
    expect((await json<Profile>(await api('GET', `/api/social/people/${alva.id}`, cleo.token))).content).toBeNull()
  })

  it('cursor pagination: 20 a page, newest first, no post twice, next_cursor null at the end; a bad cursor is 400', async () => {
    const snapshot = { workout: { id: crypto.randomUUID(), name: 'Bulk', slug: 'bulk', description: null, est_duration_min: null }, rows: [], day: null, program: null, abilities: null }
    const base = Date.now() - 3 * 86_400_000
    const sessions = Array.from({ length: 22 }, (_, i) => ({
      org_id: cleoSpace, athlete_user_id: cleo.id, status: 'completed', prescription_snapshot: { ...snapshot, workout: { ...snapshot.workout, name: `Bulk ${i}` } },
      started_at: new Date(base + i * 60_000).toISOString(), completed_at: new Date(base + i * 60_000 + 30_000).toISOString(),
    }))
    const { data: rows, error } = await admin.from('workout_sessions').insert(sessions).select('id, completed_at')
    expect(error).toBeNull()
    // two posts share one published_at — the id breaks the tie
    const same = new Date(base).toISOString()
    const { error: postError } = await admin.from('posts').insert((rows as Array<{ id: string; completed_at: string }>).map((r, i) => ({
      id: r.id, session_id: r.id, author_id: cleo.id, published_at: i < 2 ? same : r.completed_at,
    })))
    expect(postError).toBeNull()

    const first = await json<PostPage>(await api('GET', '/api/social/feed', cleo.token))
    expect(first.posts).toHaveLength(20)
    expect(first.next_cursor).toEqual(expect.any(String))
    expect(first.posts[0]!.workout?.name).toBe('Bulk 21')
    const second = await json<PostPage>(await api('GET', `/api/social/feed?cursor=${encodeURIComponent(first.next_cursor!)}`, cleo.token))
    expect(second.posts).toHaveLength(2)
    expect(second.next_cursor).toBeNull()
    const ids = [...first.posts, ...second.posts].map((p) => p.id)
    expect(new Set(ids).size).toBe(22)
    expect((rows as Array<{ id: string }>).every((r) => ids.includes(r.id))).toBe(true)
    expect((await api('GET', '/api/social/feed?cursor=nope', cleo.token)).status).toBe(400)
  })

  it('a corrected session keeps its post\'s place, likes and comments; a soft-deleted session hides its post', async () => {
    const corr = await json<{ id: string }>(await api('POST', `/api/sessions/${alvaSpace}/${postId}/correct`, alva.token))
    expect((await api('POST', `/api/sessions/${alvaSpace}/${corr.id}/complete`, alva.token, {})).status).toBe(200)
    expect((await api('GET', `/api/social/posts/${postId}`, bo.token)).status).toBe(404)
    const post = await json<Post>(await api('GET', `/api/social/posts/${corr.id}`, bo.token))
    expect(post).toMatchObject({ description: 'Tunga ben', likes: { count: 2, liked_by_me: true }, comments: { count: 1 }, stats: { sets: 1, kg_lifted: 500 } })
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))
    expect(n.items.filter((i) => i.kind === 'like').map((i) => i.post_id)).toEqual([corr.id])
    postId = corr.id
  })

  describe('/api/v1 — the same engines', () => {
    let boKey: string
    const v1 = (method: Parameters<typeof api>[0], path: string, body?: unknown) => api(method, `/api/v1${path}`, boKey, body)

    beforeAll(async () => {
      boKey = (await json<{ key: string }>(await api('POST', `/api/api-keys/${boSpace}`, bo.token, { label: 'feed', scopes: ['sessions:read', 'sessions:write'] }))).key
    })

    it('GET /feed, /posts/:id, /people/:id/posts; like, comment, delete comment', async () => {
      const feed = (await json<One<PostPage>>(await v1('GET', '/feed'))).data
      expect(feed.posts.map((p) => p.id)).toContain(postId)
      expect((await json<One<Post>>(await v1('GET', `/posts/${postId}`))).data.id).toBe(postId)
      expect((await json<One<PostPage>>(await v1('GET', `/people/${alva.id}/posts`))).data.posts.map((p) => p.id)).toEqual([postId])

      const unlike = await v1('DELETE', `/posts/${postId}/like`)
      expect((await json<One<{ liked: boolean }>>(unlike)).data.liked).toBe(false)
      const like = await v1('POST', `/posts/${postId}/like`)
      expect(like.status).toBe(201)
      const likers = await json<List<Person>>(await v1('GET', `/posts/${postId}/likes`))
      expect(likers.data.map((p) => p.id)).toContain(bo.id)

      const add = await v1('POST', `/posts/${postId}/comments`, { body: 'Via API' })
      expect(add.status).toBe(201)
      const c = (await json<One<Comment>>(add)).data
      const list = await json<List<Comment>>(await v1('GET', `/posts/${postId}/comments`))
      expect(list.data.map((x) => x.body)).toContain('Via API')
      const del = await v1('DELETE', `/posts/${postId}/comments/${c.id}`)
      expect(await json(del)).toEqual({ data: { id: c.id, deleted: true } })
      expect((await json<ErrorBody>(await v1('POST', `/posts/${postId}/comments`, { body: '' }))).code).toBe('validation_error')
      expect((await json<ErrorBody>(await v1('GET', `/posts/${crypto.randomUUID()}`))).code).toBe('not_found')
    })

    it('a key without the sessions scope cannot read the feed', async () => {
      const ro = (await json<{ key: string }>(await api('POST', `/api/api-keys/${boSpace}`, bo.token, { label: 'ro', scopes: ['programs:read'] }))).key
      expect((await api('GET', '/api/v1/feed', ro)).status).toBe(403)
      expect((await api('POST', `/api/v1/posts/${postId}/like`, ro)).status).toBe(403)
    })
  })

  it('GDPR export: the likes the person gave and the comments they wrote', async () => {
    const res = await api('GET', '/api/user/gdpr-export', bo.token)
    expect(res.status).toBe(200)
    const body = await json<{ likes: Array<{ post_id: string }>; comments: Array<{ body: string; deleted_at: string | null }> }>(res)
    expect(body.likes.map((l) => l.post_id)).toContain(postId)
    expect(body.comments.map((c) => c.body)).toEqual(expect.arrayContaining(['Starkt jobbat!', 'Via API']))
    expect(body.comments.every((c) => c.deleted_at !== null)).toBe(true)
  })
})

/**
 * Training time (2026-11-27): a session that stood open overnight shows the training, not the
 * night — on the post card and in the profile's total time.
 */
describe('social: training time leaves out a session standing open', () => {
  const stamp = crypto.randomUUID().slice(0, 6)
  let dana: TestUser
  let space: string

  beforeAll(async () => {
    dana = await createTestUser('feed-dana', `Dana Feed ${stamp}`)
    space = await spaceOf(dana)
  })
  afterAll(async () => {
    await deleteOrg(space)
    await deleteTestUser(dana.id)
  })

  it('started yesterday, trained and finished today: the post and the profile count today only', async () => {
    const press = (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, dana.token, { name: `Press tid ${stamp}`, load_type: 'weight' }))).id
    const workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, dana.token, {
      name: `Press tid ${stamp}`, rows: [{ exercise_id: press, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 40 } }], rest_s: 90 } }],
    }))).id
    const sessionId = (await json<{ id: string }>(await api('POST', `/api/sessions/${space}`, dana.token, { workout_id: workoutId }))).id
    const yesterday = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    expect((await admin.from('workout_sessions').update({ started_at: yesterday }).eq('id', sessionId)).error).toBeNull()
    expect((await api('PUT', `/api/sessions/${space}/${sessionId}/rows/0/sets/1`, dana.token, {})).status).toBe(200)
    expect((await api('POST', `/api/sessions/${space}/${sessionId}/complete`, dana.token, {})).status).toBe(200)

    const post = await json<Post>(await api('GET', `/api/social/posts/${sessionId}`, dana.token))
    expect(post.stats!.duration_s).not.toBeNull()
    expect(post.stats!.duration_s!).toBeLessThan(5 * 60)
    const profile = await json<Profile>(await api('GET', `/api/social/people/${dana.id}`, dana.token))
    expect(profile.content!.stats.total_time_s).toBeLessThan(5 * 60)

    // a correction (opened now, its logs fresh copies) keeps the original's training time
    const corr = await json<{ id: string }>(await api('POST', `/api/sessions/${space}/${sessionId}/correct`, dana.token))
    expect((await api('POST', `/api/sessions/${space}/${corr.id}/complete`, dana.token, {})).status).toBe(200)
    const corrected = await json<Post>(await api('GET', `/api/social/posts/${corr.id}`, dana.token))
    expect(corrected.stats!.duration_s).toBe(post.stats!.duration_s)
  })
})
