import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, apiUpload, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { MP4_STUB, PNG_1X1 } from '../helpers/media'

interface Media { id: string; post_id: string; exercise_id: string | null; kind: string; url: string | null }
interface Post {
  id: string
  kind: 'session' | 'free'
  session_id: string | null
  author: { id: string }
  is_own: boolean
  workout: { name: string } | null
  description: string | null
  completed_at: string | null
  published_at: string | null
  stats: unknown
  media: Media[]
  likes: { count: number; liked_by_me: boolean }
  comments: { count: number }
}
interface PostPage { posts: Post[]; next_cursor: string | null }
interface Profile { can_see: boolean; content: null | { stats: { sessions_completed: number; sessions_last_30_days: number; total_time_s: number; total_kg: number } } }
interface Notifications { items: Array<{ kind: string; post_id: string | null; post: { kind: string; workout_name: string | null; completed_at: string | null; excerpt: string | null; images: number; videos: number } | null }> }
interface One<T> { data: T }
interface ErrorBody { code: string; details?: { reason?: string } }

const json = async <T,>(res: Response) => (await res.json()) as T

async function spaceOf(user: TestUser): Promise<string> {
  return (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))).org.id
}

/** Every object under users/<id>/posts/<postId>/ in the social bucket. */
async function postObjects(userId: string, postId: string): Promise<string[]> {
  const { data } = await admin.storage.from('social').list(`users/${userId}/posts/${postId}`)
  return (data ?? []).map((f) => `users/${userId}/posts/${postId}/${f.name}`)
}

async function purgeSocial(userId: string): Promise<void> {
  const bucket = admin.storage.from('social')
  const { data: dirs } = await bucket.list(`users/${userId}/posts`)
  for (const d of dirs ?? []) {
    const paths = await postObjects(userId, d.name)
    if (paths.length > 0) await bucket.remove(paths)
  }
}

/**
 * Social §8.3 (spec 2026-11-26): a post without a session — text and/or images/videos, no workout.
 * It is not training (no stats, never in Historik or the person's numbers), it follows THE
 * visibility rule (author + accepted followers), it needs text or media once shared, and its
 * author can change it and delete it for real. App routes and /api/v1, the same engines.
 */
describe('social: free posts', () => {
  const stamp = crypto.randomUUID().slice(0, 6)
  let ada: TestUser, ben: TestUser, cia: TestUser
  let adaSpace: string, benSpace: string, ciaSpace: string
  let sessionId: string
  let textPost: string
  let mediaPost: string
  const upload = (path: string, token: string, bytes: Uint8Array, type = 'application/octet-stream', method: 'PUT' | 'POST' = 'POST') =>
    apiUpload(path, token, bytes, { 'Content-Type': type }, method)

  beforeAll(async () => {
    ;[ada, ben, cia] = await Promise.all([
      createTestUser('free-ada', `Ada Fri ${stamp}`),
      createTestUser('free-ben', `Ben Fri ${stamp}`),
      createTestUser('free-cia', `Cia Fri ${stamp}`),
    ])
    ;[adaSpace, benSpace, ciaSpace] = await Promise.all([spaceOf(ada), spaceOf(ben), spaceOf(cia)])
    // ada has trained once: one completed session
    const squat = (await json<{ id: string }>(await api('POST', `/api/exercises/${adaSpace}`, ada.token, { name: `Knäböj fri ${stamp}`, load_type: 'weight' }))).id
    const workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${adaSpace}`, ada.token, {
      name: `Ben fri ${stamp}`, rows: [{ exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }], rest_s: 90 } }],
    }))).id
    sessionId = (await json<{ id: string }>(await api('POST', `/api/sessions/${adaSpace}`, ada.token, { workout_id: workoutId }))).id
    expect((await api('PUT', `/api/sessions/${adaSpace}/${sessionId}/rows/0/sets/1`, ada.token, {})).status).toBe(200)
    expect((await api('POST', `/api/sessions/${adaSpace}/${sessionId}/complete`, ada.token, { description: 'Passet' })).status).toBe(200)
    // ben follows ada (accepted); cia only asked
    await api('POST', `/api/social/people/${ada.id}/follow`, ben.token)
    expect((await api('POST', `/api/social/followers/${ben.id}/accept`, ada.token)).status).toBe(200)
    await api('POST', `/api/social/people/${ada.id}/follow`, cia.token)
  })
  afterAll(async () => {
    await purgeSocial(ada.id)
    for (const s of [adaSpace, benSpace, ciaSpace]) await deleteOrg(s)
    await Promise.all([ada, ben, cia].map((u) => deleteTestUser(u.id)))
  })

  it('POST /api/social/posts: text shares it at once; an empty post, a bad description or a bad draft flag is 400', async () => {
    for (const [body, error] of [[{}, 'post_needs_content'], [{ description: '   ' }, 'post_needs_content'], [{ description: 'x'.repeat(2001) }, 'invalid_description'], [{ description: 'hej', draft: 'ja' }, 'invalid_draft']] as const) {
      const res = await api('POST', '/api/social/posts', ada.token, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await json<{ error: string }>(res)).toEqual({ error })
    }
    const res = await api('POST', '/api/social/posts', ada.token, { description: '  Ny skidsäsong imorgon – vem hänger med?  ' })
    expect(res.status).toBe(201)
    const post = await json<Post>(res)
    textPost = post.id
    expect(post).toMatchObject({
      kind: 'free', session_id: null, workout: null, stats: null, completed_at: null, is_own: true,
      author: { id: ada.id }, description: 'Ny skidsäsong imorgon – vem hänger med?', media: [], likes: { count: 0 }, comments: { count: 0 },
    })
    expect(post.published_at).toEqual(expect.any(String))
    expect(post.id).not.toBe(sessionId)
    expect((await api('POST', '/api/social/posts', null, { description: 'x' })).status).toBe(401)
  })

  it('THE rule: the author and an accepted follower see it in the feed and on the profile; a pending follower sees nothing', async () => {
    const benFeed = await json<PostPage>(await api('GET', '/api/social/feed', ben.token))
    expect(benFeed.posts.map((p) => p.id)).toEqual(expect.arrayContaining([textPost, sessionId]))
    expect(benFeed.posts.find((p) => p.id === textPost)).toMatchObject({ kind: 'free', is_own: false, stats: null })
    expect((await api('GET', `/api/social/posts/${textPost}`, ben.token)).status).toBe(200)
    const profilePosts = await json<PostPage>(await api('GET', `/api/social/people/${ada.id}/posts`, ben.token))
    expect(profilePosts.posts.map((p) => p.kind).sort()).toEqual(['free', 'session'])

    const ciaFeed = await json<PostPage>(await api('GET', '/api/social/feed', cia.token))
    expect(ciaFeed.posts.map((p) => p.id)).not.toContain(textPost)
    expect((await api('GET', `/api/social/posts/${textPost}`, cia.token)).status).toBe(404)
    expect((await api('POST', `/api/social/posts/${textPost}/like`, cia.token)).status).toBe(404)
    expect((await api('POST', `/api/social/posts/${textPost}/comments`, cia.token, { body: 'hej' })).status).toBe(404)
  })

  it('a draft: hidden from everybody but its author until shared; media upload onto it; sharing needs text or media', async () => {
    const res = await api('POST', '/api/social/posts', ada.token, { draft: true })
    expect(res.status).toBe(201)
    const draft = await json<Post>(res)
    mediaPost = draft.id
    expect(draft).toMatchObject({ kind: 'free', published_at: null, description: null })
    expect((await api('GET', `/api/social/posts/${mediaPost}`, ada.token)).status).toBe(200)
    expect((await api('GET', `/api/social/posts/${mediaPost}`, ben.token)).status).toBe(404)
    expect((await json<PostPage>(await api('GET', '/api/social/feed', ada.token))).posts.map((p) => p.id)).not.toContain(mediaPost)

    const empty = await api('POST', `/api/social/posts/${mediaPost}/publish`, ada.token, {})
    expect(empty.status).toBe(409)
    expect(await json<{ error: string }>(empty)).toEqual({ error: 'post_needs_content' })

    // media: not on an exercise (a free post has none), not on somebody else's post
    expect((await upload(`/api/social/posts/${mediaPost}/media?kind=image&exercise_id=${crypto.randomUUID()}`, ada.token, PNG_1X1)).status).toBe(400)
    expect((await upload(`/api/social/posts/${mediaPost}/media?kind=image`, ben.token, PNG_1X1)).status).toBe(404)
    const image = await upload(`/api/social/posts/${mediaPost}/media?kind=image`, ada.token, PNG_1X1, 'image/png')
    expect(image.status).toBe(201)
    expect(await json<Media>(image)).toMatchObject({ post_id: mediaPost, exercise_id: null, kind: 'image', url: expect.stringMatching(/^http/) })
    const video = await json<Media>(await upload(`/api/social/posts/${mediaPost}/media?kind=video`, ada.token, MP4_STUB, 'video/mp4'))
    expect((await upload(`/api/social/posts/${mediaPost}/media/${video.id}/poster`, ada.token, PNG_1X1, 'image/png', 'PUT')).status).toBe(200)
    expect(await postObjects(ada.id, mediaPost)).toHaveLength(3)

    const shared = await api('POST', `/api/social/posts/${mediaPost}/publish`, ada.token, {})
    expect(shared.status).toBe(200)
    const post = await json<Post>(shared)
    expect(post.published_at).toEqual(expect.any(String))
    expect(post.media.map((m) => m.kind)).toEqual(['image', 'video'])
    const seen = await json<Post>(await api('GET', `/api/social/posts/${mediaPost}`, ben.token))
    expect(seen).toMatchObject({ kind: 'free', description: null, is_own: false })
    expect(seen.media).toHaveLength(2)
  })

  it('not training: never in Historik, the session list or the stats', async () => {
    const mine = await json<Array<{ id: string }>>(await api('GET', `/api/sessions/${adaSpace}/mine`, ada.token))
    expect(mine.map((s) => s.id)).toEqual([sessionId])
    const all = await json<Array<{ id: string }>>(await api('GET', `/api/sessions/${adaSpace}`, ada.token))
    expect(all.map((s) => s.id)).toEqual([sessionId])
    const profile = await json<Profile>(await api('GET', `/api/social/people/${ada.id}`, ben.token))
    expect(profile.content!.stats).toMatchObject({ sessions_completed: 1, sessions_last_30_days: 1, total_kg: 500 })
    expect((await api('GET', `/api/sessions/${adaSpace}/${textPost}`, ada.token)).status).toBe(404)
  })

  it('PATCH: only the author; a shared post keeps text or media; a session\'s post is changed on the session', async () => {
    expect((await api('PATCH', `/api/social/posts/${textPost}`, ben.token, { description: 'kapad' })).status).toBe(404)
    expect((await api('PATCH', `/api/social/posts/${textPost}`, ada.token, {})).status).toBe(400)
    const emptied = await api('PATCH', `/api/social/posts/${textPost}`, ada.token, { description: '' })
    expect(emptied.status).toBe(409)
    expect(await json<{ error: string }>(emptied)).toEqual({ error: 'post_needs_content' })
    const edited = await api('PATCH', `/api/social/posts/${textPost}`, ada.token, { description: 'Ny skidsäsong på lördag!' })
    expect(edited.status).toBe(200)
    expect((await json<Post>(edited)).description).toBe('Ny skidsäsong på lördag!')
    // a post with media may lose its text
    expect((await json<Post>(await api('PATCH', `/api/social/posts/${mediaPost}`, ada.token, { description: 'Bilder från backen' }))).description).toBe('Bilder från backen')
    const session = await api('PATCH', `/api/social/posts/${sessionId}`, ada.token, { description: 'x' })
    expect(session.status).toBe(409)
    expect(await json<{ error: string }>(session)).toEqual({ error: 'not_a_free_post' })
  })

  it('PATCH { media }: the whole list in one step — files from your own draft move over (unseen until then), the ones left out go; a full post can swap items', async () => {
    const full = await json<Post>(await api('POST', '/api/social/posts', ada.token, { draft: true }))
    for (let i = 0; i < 10; i++) expect((await upload(`/api/social/posts/${full.id}/media?kind=image`, ada.token, PNG_1X1, 'image/png')).status).toBe(201)
    await api('POST', `/api/social/posts/${full.id}/publish`, ada.token, { description: 'Tio bilder' })
    const before = (await json<Post>(await api('GET', `/api/social/posts/${full.id}`, ada.token))).media.map((m) => m.id)
    // the edit sheet: new files go onto a draft of its own — nobody sees them there
    const staging = await json<Post>(await api('POST', '/api/social/posts', ada.token, { draft: true }))
    const fresh: string[] = []
    for (let i = 0; i < 2; i++) fresh.push((await json<Media>(await upload(`/api/social/posts/${staging.id}/media?kind=image`, ada.token, PNG_1X1, 'image/png'))).id)
    expect((await json<Post>(await api('GET', `/api/social/posts/${full.id}`, ben.token))).media.map((m) => m.id)).toEqual(before)
    // Spara: drop two, add two → still ten, in the order given
    const after = [fresh[0]!, ...before.slice(2), fresh[1]!]
    const res = await api('PATCH', `/api/social/posts/${full.id}`, ada.token, { description: 'Tio nya', media: after })
    expect(res.status).toBe(200)
    const saved = await json<Post>(res)
    expect(saved.description).toBe('Tio nya')
    expect(saved.media.map((m) => m.id)).toEqual(after)
    expect(saved.media.every((m) => m.post_id === full.id && m.url)).toBe(true)
    expect((await json<Post>(await api('GET', `/api/social/posts/${full.id}`, ben.token))).media.map((m) => m.id)).toEqual(after)
    expect((await admin.from('post_media').select('id').in('id', before.slice(0, 2))).data).toEqual([])
    expect(await postObjects(ada.id, full.id)).toHaveLength(8)
    // the same body again (a retry) changes nothing and still answers 200
    expect((await json<Post>(await api('PATCH', `/api/social/posts/${full.id}`, ada.token, { description: 'Tio nya', media: after }))).media.map((m) => m.id)).toEqual(after)
    // refused, and nothing changes: an id of somebody else's / a session's / a gone medium, a duplicate, more than ten, an empty post
    const sessionMedia = await json<Media>(await upload(`/api/sessions/${adaSpace}/${sessionId}/media?kind=image`, ada.token, PNG_1X1, 'image/png'))
    for (const [media, status, error] of [
      [[...after.slice(0, 9), sessionMedia.id], 400, 'invalid_media'],
      [[...after.slice(0, 9), before[0]!], 400, 'invalid_media'],
      [[after[0]!, after[0]!], 400, 'invalid_media'],
      [['nope'], 400, 'invalid_media'],
      [[...after, crypto.randomUUID()], 409, 'media_limit_reached'],
    ] as const) {
      const r = await api('PATCH', `/api/social/posts/${full.id}`, ada.token, { media })
      expect(r.status).toBe(status)
      expect(await json<{ error: string }>(r)).toEqual({ error })
    }
    expect((await api('PATCH', `/api/social/posts/${full.id}`, ada.token, { description: null, media: [] })).status).toBe(409)
    expect((await api('PATCH', `/api/social/posts/${full.id}`, ben.token, { media: [] })).status).toBe(404)
    expect((await json<Post>(await api('GET', `/api/social/posts/${full.id}`, ada.token))).media.map((m) => m.id)).toEqual(after)
    // the emptied draft goes when the sheet closes; the text alone may go with media left
    expect((await api('DELETE', `/api/social/posts/${staging.id}`, ada.token)).status).toBe(204)
    expect((await json<Post>(await api('PATCH', `/api/social/posts/${full.id}`, ada.token, { description: null, media: after.slice(0, 1) }))).media).toHaveLength(1)
    expect(await postObjects(ada.id, full.id)).toHaveLength(0)
    expect(await postObjects(ada.id, staging.id)).toHaveLength(1)
    await api('DELETE', `/api/social/posts/${full.id}`, ada.token)
    expect(await postObjects(ada.id, staging.id)).toHaveLength(0)
    await api('DELETE', `/api/sessions/${adaSpace}/${sessionId}/media/${sessionMedia.id}`, ada.token)
  })

  it('media of a shared post: removable while text or another item remains, never the last one of a post without text', async () => {
    const post = await json<Post>(await api('GET', `/api/social/posts/${mediaPost}`, ada.token))
    const [first, second] = post.media
    expect((await api('DELETE', `/api/social/posts/${mediaPost}/media/${second!.id}`, ben.token)).status).toBe(404)
    expect((await api('DELETE', `/api/social/posts/${mediaPost}/media/${second!.id}`, ada.token)).status).toBe(204)
    expect(await postObjects(ada.id, mediaPost)).toHaveLength(1)
    await api('PATCH', `/api/social/posts/${mediaPost}`, ada.token, { description: null })
    const last = await api('DELETE', `/api/social/posts/${mediaPost}/media/${first!.id}`, ada.token)
    expect(last.status).toBe(409)
    expect(await json<{ error: string }>(last)).toEqual({ error: 'post_needs_content' })
    expect((await json<Post>(await api('GET', `/api/social/posts/${mediaPost}`, ada.token))).media).toHaveLength(1)
  })

  it('likes and comments work on a free post; the notification names it by its text, or by its media without text', async () => {
    expect((await api('POST', `/api/social/posts/${textPost}/like`, ben.token)).status).toBe(201)
    expect((await api('POST', `/api/social/posts/${textPost}/comments`, ben.token, { body: 'Jag är med!' })).status).toBe(201)
    expect((await api('POST', `/api/social/posts/${mediaPost}/like`, ben.token)).status).toBe(201)
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', ada.token))
    const onText = n.items.filter((i) => i.post_id === textPost)
    expect(onText.map((i) => i.kind).sort()).toEqual(['comment', 'like'])
    expect(onText[0]!.post).toEqual({ kind: 'free', workout_name: null, completed_at: null, excerpt: 'Ny skidsäsong på lördag!', images: 0, videos: 0 })
    expect(n.items.find((i) => i.post_id === mediaPost)?.post).toEqual({ kind: 'free', workout_name: null, completed_at: null, excerpt: null, images: 1, videos: 0 })
    const post = await json<Post>(await api('GET', `/api/social/posts/${textPost}`, ben.token))
    expect(post).toMatchObject({ likes: { count: 1, liked_by_me: true }, comments: { count: 1 } })
  })

  it('a draft never shared is thrown away with its files after a day — when the person writes a new post; younger drafts and shared posts stay', async () => {
    const draftOf = async () => (await json<Post>(await api('POST', '/api/social/posts', ada.token, { draft: true }))).id
    const stale = await draftOf()
    expect((await upload(`/api/social/posts/${stale}/media?kind=image`, ada.token, PNG_1X1, 'image/png')).status).toBe(201)
    expect(await postObjects(ada.id, stale)).toHaveLength(1)
    const young = await draftOf()
    // the first one was left two days ago (the tab closed without "Släng" reaching the server)
    await admin.from('posts').update({ created_at: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString() }).eq('id', stale)
    // an old shared post is never swept
    await admin.from('posts').update({ created_at: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString() }).eq('id', mediaPost)
    const next = await draftOf()
    expect((await admin.from('posts').select('id').eq('id', stale)).data).toEqual([])
    expect(await postObjects(ada.id, stale)).toEqual([])
    expect((await admin.from('posts').select('id').in('id', [young, next, mediaPost])).data).toHaveLength(3)
    expect(await postObjects(ada.id, mediaPost)).toHaveLength(1)
    // a text post (no draft) sweeps too
    await admin.from('posts').update({ created_at: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString() }).eq('id', young)
    const text = await json<Post>(await api('POST', '/api/social/posts', ada.token, { description: 'Bara text' }))
    expect((await admin.from('posts').select('id').eq('id', young)).data).toEqual([])
    await api('DELETE', `/api/social/posts/${next}`, ada.token)
    await api('DELETE', `/api/social/posts/${text.id}`, ada.token)
  })

  it('DELETE: real deletion of a free post — its media files, likes, comments and notifications go; a session\'s post cannot be deleted', async () => {
    expect((await api('DELETE', `/api/social/posts/${mediaPost}`, ben.token)).status).toBe(404)
    const session = await api('DELETE', `/api/social/posts/${sessionId}`, ada.token)
    expect(session.status).toBe(409)
    expect(await json<{ error: string }>(session)).toEqual({ error: 'not_a_free_post' })

    expect((await api('DELETE', `/api/social/posts/${mediaPost}`, ada.token)).status).toBe(204)
    expect((await api('DELETE', `/api/social/posts/${mediaPost}`, ada.token)).status).toBe(404)
    expect((await api('GET', `/api/social/posts/${mediaPost}`, ada.token)).status).toBe(404)
    expect((await admin.from('posts').select('id').eq('id', mediaPost)).data).toEqual([])
    expect((await admin.from('post_media').select('id').eq('post_id', mediaPost)).data).toEqual([])
    expect((await admin.from('post_likes').select('user_id').eq('post_id', mediaPost)).data).toEqual([])
    expect((await admin.from('notifications').select('id').eq('post_id', mediaPost)).data).toEqual([])
    expect(await postObjects(ada.id, mediaPost)).toEqual([])
    const feed = await json<PostPage>(await api('GET', '/api/social/feed', ben.token))
    expect(feed.posts.map((p) => p.id)).not.toContain(mediaPost)
  })

  describe('/api/v1 — the same engines', () => {
    let key: string
    const v1 = (method: Parameters<typeof api>[0], path: string, body?: unknown) => api(method, `/api/v1${path}`, key, body)

    beforeAll(async () => {
      key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${adaSpace}`, ada.token, { label: 'free', scopes: ['sessions:read', 'sessions:write'] }))).key
    })

    it('POST /posts → PATCH → DELETE; a draft with media → publish; errors in the v1 envelope', async () => {
      const created = await v1('POST', '/posts', { description: 'Via API' })
      expect(created.status).toBe(201)
      const post = (await json<One<Post>>(created)).data
      expect(post).toMatchObject({ kind: 'free', description: 'Via API', published_at: expect.any(String) })
      expect((await json<ErrorBody>(await v1('POST', '/posts', {}))).code).toBe('validation_error')
      expect((await json<One<Post>>(await v1('PATCH', `/posts/${post.id}`, { description: 'Ändrad via API' }))).data.description).toBe('Ändrad via API')
      const notFree = await v1('PATCH', `/posts/${sessionId}`, { description: 'x' })
      expect(await json<ErrorBody>(notFree)).toMatchObject({ code: 'resource_conflict', details: { reason: 'not_a_free_post' } })
      expect(await json(await v1('DELETE', `/posts/${post.id}`))).toEqual({ data: { id: post.id, deleted: true } })
      expect((await json<ErrorBody>(await v1('GET', `/posts/${post.id}`))).code).toBe('not_found')

      const draft = (await json<One<Post>>(await v1('POST', '/posts', { draft: true }))).data
      const media = await apiUpload(`/api/v1/posts/${draft.id}/media?kind=image`, key, PNG_1X1, { 'Content-Type': 'image/png' }, 'POST')
      expect(media.status).toBe(201)
      expect((await json<One<Media>>(media)).data.post_id).toBe(draft.id)
      const shared = (await json<One<Post>>(await v1('POST', `/posts/${draft.id}/publish`, { description: 'Bild via API' }))).data
      expect(shared).toMatchObject({ description: 'Bild via API', published_at: expect.any(String) })
      expect(shared.media).toHaveLength(1)
      expect((await json<One<PostPage>>(await api('GET', '/api/v1/feed', key))).data.posts.map((p) => p.id)).toContain(draft.id)
    })

    it('a key without the sessions write scope cannot write a post', async () => {
      const ro = (await json<{ key: string }>(await api('POST', `/api/api-keys/${adaSpace}`, ada.token, { label: 'ro', scopes: ['sessions:read'] }))).key
      expect((await api('POST', '/api/v1/posts', ro, { description: 'nej' })).status).toBe(403)
    })
  })

  it('GDPR export: the free posts are among the person\'s posts', async () => {
    const body = await json<{ posts: Array<{ id: string; kind: string; session_id: string | null; description: string | null }> }>(await api('GET', '/api/user/gdpr-export', ada.token))
    expect(body.posts.find((p) => p.id === textPost)).toMatchObject({ kind: 'free', session_id: null, description: 'Ny skidsäsong på lördag!' })
    expect(body.posts.find((p) => p.id === sessionId)).toMatchObject({ kind: 'session', session_id: sessionId, description: 'Passet' })
  })
})
