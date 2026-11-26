import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, apiUpload, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { JPEG_STUB, MP4_STUB, PNG_1X1, SVG_TEXT } from '../helpers/media'

interface Media { id: string; post_id: string; exercise_id: string | null; kind: string; mime: string; size_bytes: number; position: number; url: string | null; poster_url: string | null }
interface Post { description: string | null; created_at: string; updated_at: string }
interface Session { id: string; status: string; athlete_notes: string | null; rpe_session: number | null; post: Post | null; media: Media[]; corrects_session_id: string | null }
interface One<T> { data: T }
interface ErrorBody { code: string; details?: { reason?: string } }

const json = async <T,>(res: Response) => (await res.json()) as T

async function spaceOf(user: TestUser): Promise<string> {
  return (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))).org.id
}

/** Every object under users/<id>/posts/* in the social bucket. */
async function socialObjects(userId: string): Promise<string[]> {
  const bucket = admin.storage.from('social')
  const root = `users/${userId}/posts`
  const out: string[] = []
  const { data: dirs } = await bucket.list(root)
  for (const d of dirs ?? []) {
    const { data: files } = await bucket.list(`${root}/${d.name}`)
    for (const f of files ?? []) out.push(`${root}/${d.name}/${f.name}`)
  }
  return out
}

async function purgeSocial(userId: string): Promise<void> {
  const paths = await socialObjects(userId)
  if (paths.length > 0) await admin.storage.from('social').remove(paths)
}

/**
 * Social part 2 (spec 2026-11-26 §5.4, §8.3): the post beside a completed session (its id = the
 * session id; shown by the completion, editable by its author) and the images/videos of a session
 * — they hang on the same post, also while the session is in progress — through the app routes and
 * /api/v1, the same engines.
 */
describe('session posts + media', () => {
  let alva: TestUser, bo: TestUser
  let space: string, boSpace: string
  let squat: string, other: string
  let workoutId: string
  let sessionId: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const base = () => `/api/sessions/${space}/${sessionId}`
  const upload = (path: string, token: string, bytes: Uint8Array, type = 'application/octet-stream', method: 'PUT' | 'POST' = 'POST') =>
    apiUpload(path, token, bytes, { 'Content-Type': type }, method)

  beforeAll(async () => {
    ;[alva, bo] = await Promise.all([createTestUser('post-alva', 'Alva'), createTestUser('post-bo', 'Bo')])
    ;[space, boSpace] = await Promise.all([spaceOf(alva), spaceOf(bo)])
    squat = (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, alva.token, { name: `Knäböj post ${stamp}`, load_type: 'weight' }))).id
    other = (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, alva.token, { name: `Annan post ${stamp}`, load_type: 'weight' }))).id
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, alva.token, {
      name: 'Ben', rows: [{ exercise_id: squat, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 60 } }], rest_s: 90 } }],
    }))).id
    const started = await api('POST', `/api/sessions/${space}`, alva.token, { workout_id: workoutId })
    sessionId = (await json<Session>(started)).id
  })
  afterAll(async () => {
    await Promise.all([purgeSocial(alva.id), purgeSocial(bo.id)])
    await deleteOrg(space)
    await deleteOrg(boSpace)
    await Promise.all([alva, bo].map((u) => deleteTestUser(u.id)))
  })

  it('a session in progress has no post and no media yet', async () => {
    const s = await json<Session>(await api('GET', base(), alva.token))
    expect(s.post).toBeNull()
    expect(s.media).toEqual([])
  })

  it('POST …/media: an image on the session and one on an exercise of it — signed URLs in the answer and in the session read', async () => {
    const res = await upload(`${base()}/media?kind=image`, alva.token, PNG_1X1, 'image/png')
    expect(res.status).toBe(201)
    const m = await json<Media>(res)
    expect(m).toMatchObject({ post_id: sessionId, exercise_id: null, kind: 'image', mime: 'image/png', size_bytes: PNG_1X1.byteLength, position: 0, poster_url: null })
    expect(m.url).toMatch(/^http.*\/storage\/v1\/object\/sign\/social\//)
    expect(m).not.toHaveProperty('path')

    const onExercise = await json<Media>(await upload(`${base()}/media?kind=image&exercise_id=${squat}`, alva.token, JPEG_STUB, 'image/jpeg'))
    expect(onExercise).toMatchObject({ exercise_id: squat, mime: 'image/jpeg', position: 1 })

    const s = await json<Session>(await api('GET', base(), alva.token))
    expect(s.media.map((x) => [x.position, x.exercise_id])).toEqual([[0, null], [1, squat]])
    expect(s.media.every((x) => typeof x.url === 'string')).toBe(true)
    expect(await socialObjects(alva.id)).toHaveLength(2)
    // the media hang on the session's post — created by the first upload, not shown before the completion
    const row = await admin.from('posts').select('id, session_id, author_id, published_at').eq('id', sessionId).single()
    expect(row.data).toEqual({ id: sessionId, session_id: sessionId, author_id: alva.id, published_at: null })
    expect(s.post).toBeNull()
    expect((await api('GET', `/api/social/posts/${sessionId}`, alva.token)).status).toBe(404)
  })

  it('refusals: bytes that are not the kind (415), svg (415), an exercise not in the session (400), a bad kind (400), somebody else (404), no token (401)', async () => {
    expect((await upload(`${base()}/media?kind=video`, alva.token, PNG_1X1)).status).toBe(415)
    expect((await upload(`${base()}/media?kind=image`, alva.token, SVG_TEXT, 'image/svg+xml')).status).toBe(415)
    const bad = await upload(`${base()}/media?kind=image&exercise_id=${other}`, alva.token, PNG_1X1)
    expect(bad.status).toBe(400)
    expect(await json<{ error: string }>(bad)).toEqual({ error: 'invalid_exercise' })
    expect((await upload(`${base()}/media?kind=gif`, alva.token, PNG_1X1)).status).toBe(400)
    expect((await upload(`/api/sessions/${boSpace}/${sessionId}/media?kind=image`, bo.token, PNG_1X1)).status).toBe(404)
    expect((await upload(`/api/sessions/${space}/${sessionId}/media?kind=image`, bo.token, PNG_1X1)).status).toBe(403)
    expect((await apiUpload(`${base()}/media?kind=image`, null, PNG_1X1, {}, 'POST')).status).toBe(401)
    expect((await json<Session>(await api('GET', base(), alva.token))).media).toHaveLength(2)
  })

  it('a video takes a poster frame (an image); an image does not', async () => {
    const video = await json<Media>(await upload(`${base()}/media?kind=video`, alva.token, MP4_STUB, 'video/mp4'))
    expect(video).toMatchObject({ kind: 'video', mime: 'video/mp4', poster_url: null })
    const poster = await upload(`${base()}/media/${video.id}/poster`, alva.token, JPEG_STUB, 'image/jpeg', 'PUT')
    expect(poster.status).toBe(200)
    expect((await json<Media>(poster)).poster_url).toMatch(/^http/)
    // replacing the poster leaves one poster object
    await upload(`${base()}/media/${video.id}/poster`, alva.token, PNG_1X1, 'image/png', 'PUT')
    expect((await socialObjects(alva.id)).filter((p) => p.includes('-poster'))).toHaveLength(1)
    const image = (await json<Session>(await api('GET', base(), alva.token))).media[0]!
    const refused = await upload(`${base()}/media/${image.id}/poster`, alva.token, PNG_1X1, 'image/png', 'PUT')
    expect(refused.status).toBe(400)
    expect((await upload(`${base()}/media/${crypto.randomUUID()}/poster`, alva.token, PNG_1X1, 'image/png', 'PUT')).status).toBe(404)
  })

  it('DELETE …/media/:id removes the row and its objects (poster too)', async () => {
    const before = await json<Session>(await api('GET', base(), alva.token))
    const video = before.media.find((m) => m.kind === 'video')!
    const objectsBefore = (await socialObjects(alva.id)).length
    expect((await api('DELETE', `${base()}/media/${video.id}`, alva.token)).status).toBe(204)
    expect((await api('DELETE', `${base()}/media/${video.id}`, alva.token)).status).toBe(404)
    const after = await json<Session>(await api('GET', base(), alva.token))
    expect(after.media.map((m) => m.id)).not.toContain(video.id)
    expect(await socialObjects(alva.id)).toHaveLength(objectsBefore - 2)
  })

  it('at most 10 per session (409 media_limit_reached)', async () => {
    const have = (await json<Session>(await api('GET', base(), alva.token))).media.length
    for (let i = have; i < 10; i++) expect((await upload(`${base()}/media?kind=image`, alva.token, PNG_1X1)).status).toBe(201)
    const over = await upload(`${base()}/media?kind=image`, alva.token, PNG_1X1)
    expect(over.status).toBe(409)
    expect(await json<{ error: string }>(over)).toEqual({ error: 'media_limit_reached' })
    // back to two, for the rest of the file
    const s = await json<Session>(await api('GET', base(), alva.token))
    for (const m of s.media.slice(2)) await api('DELETE', `${base()}/media/${m.id}`, alva.token)
  })

  it('PUT …/post before completion → 409 session_not_completed', async () => {
    const res = await api('PUT', `${base()}/post`, alva.token, { description: 'för tidigt' })
    expect(res.status).toBe(409)
    expect(await json<{ error: string }>(res)).toEqual({ error: 'session_not_completed' })
  })

  it('complete creates the post with the description in the same call; the secret note stays on the session only', async () => {
    expect((await api('POST', `${base()}/complete`, alva.token, { description: 'x'.repeat(2001) })).status).toBe(400)
    const res = await api('POST', `${base()}/complete`, alva.token, { description: '  Tunga ben idag  ', athlete_notes: 'Knät kändes', rpe_session: 8 })
    expect(res.status).toBe(200)
    const s = await json<Session>(res)
    expect(s.status).toBe('completed')
    expect(s.post).toMatchObject({ description: 'Tunga ben idag' })
    expect(s.athlete_notes).toBe('Knät kändes')
    const row = await admin.from('posts').select('author_id, session_id, description, published_at').eq('id', sessionId).single()
    expect(row.data).toMatchObject({ author_id: alva.id, session_id: sessionId, description: 'Tunga ben idag', published_at: expect.any(String) })
    // the media added while it ran are on the post the feed shows now
    const shown = await json<{ id: string; kind: string; media: Media[] }>(await api('GET', `/api/social/posts/${sessionId}`, alva.token))
    expect(shown).toMatchObject({ id: sessionId, kind: 'session' })
    expect(shown.media).toHaveLength(2)
    // media can still be added to a completed session
    expect((await upload(`${base()}/media?kind=image`, alva.token, PNG_1X1)).status).toBe(201)
  })

  it('PUT …/post changes the description (and only that); a bad body is 400', async () => {
    const res = await api('PUT', `${base()}/post`, alva.token, { description: 'Nytt rekord!' })
    expect(res.status).toBe(200)
    expect(await json<Post>(res)).toMatchObject({ description: 'Nytt rekord!' })
    expect((await api('PUT', `${base()}/post`, alva.token, { description: 42 })).status).toBe(400)
    expect((await api('PUT', `${base()}/post`, alva.token, {})).status).toBe(400)
    const s = await json<Session>(await api('GET', base(), alva.token))
    expect(s.post?.description).toBe('Nytt rekord!')
    expect(s.athlete_notes).toBe('Knät kändes')
    // empty clears it
    expect(await json<Post>(await api('PUT', `${base()}/post`, alva.token, { description: '' }))).toMatchObject({ description: null })
    await api('PUT', `${base()}/post`, alva.token, { description: 'Nytt rekord!' })
  })

  it('a correction keeps the description and takes over the images; the original is gone', async () => {
    const original = await json<Session>(await api('GET', base(), alva.token))
    const corr = await json<Session>(await api('POST', `${base()}/correct`, alva.token))
    expect(corr.status).toBe('in_progress')
    const done = await json<Session>(await api('POST', `/api/sessions/${space}/${corr.id}/complete`, alva.token, {}))
    expect(done.post?.description).toBe('Nytt rekord!')
    expect(done.media.map((m) => m.id).sort()).toEqual(original.media.map((m) => m.id).sort())
    expect((await api('GET', base(), alva.token)).status).toBe(404)
    sessionId = corr.id
  })

  it('abandoning a session throws its never-shared post away with the media added during it', async () => {
    const s = await json<Session>(await api('POST', `/api/sessions/${space}`, alva.token, { workout_id: workoutId }))
    expect((await upload(`/api/sessions/${space}/${s.id}/media?kind=image`, alva.token, PNG_1X1, 'image/png')).status).toBe(201)
    expect((await socialObjects(alva.id)).filter((p) => p.includes(`/posts/${s.id}/`))).toHaveLength(1)
    expect((await api('POST', `/api/sessions/${space}/${s.id}/abandon`, alva.token)).status).toBe(200)
    expect((await admin.from('posts').select('id').eq('id', s.id)).data).toEqual([])
    expect((await admin.from('post_media').select('id').eq('post_id', s.id)).data).toEqual([])
    expect((await socialObjects(alva.id)).filter((p) => p.includes(`/posts/${s.id}/`))).toEqual([])
    const read = await json<Session>(await api('GET', `/api/sessions/${space}/${s.id}`, alva.token))
    expect(read).toMatchObject({ status: 'abandoned', post: null, media: [] })
  })

  it('a never-shared post left behind by an abandoned session is swept a day later, when the person writes a post; a session in progress keeps its own', async () => {
    const left = await json<Session>(await api('POST', `/api/sessions/${space}`, alva.token, { workout_id: workoutId }))
    expect((await upload(`/api/sessions/${space}/${left.id}/media?kind=image`, alva.token, PNG_1X1, 'image/png')).status).toBe(201)
    // the abandon's own clean-up never ran (it failed, or the row predates it)
    await admin.from('workout_sessions').update({ status: 'abandoned' }).eq('id', left.id)
    const open = await json<Session>(await api('POST', `/api/sessions/${space}`, alva.token, { workout_id: workoutId }))
    expect((await upload(`/api/sessions/${space}/${open.id}/media?kind=image`, alva.token, PNG_1X1, 'image/png')).status).toBe(201)
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString()
    await admin.from('posts').update({ created_at: twoDaysAgo }).in('id', [left.id, open.id])
    const text = await json<{ id: string }>(await api('POST', '/api/social/posts', alva.token, { description: 'Bara text' }))
    expect((await admin.from('posts').select('id').eq('id', left.id)).data).toEqual([])
    expect((await socialObjects(alva.id)).filter((p) => p.includes(`/posts/${left.id}/`))).toEqual([])
    expect((await admin.from('posts').select('id').eq('id', open.id)).data).toHaveLength(1)
    expect((await api('POST', `/api/sessions/${space}/${open.id}/abandon`, alva.token)).status).toBe(200)
    await api('DELETE', `/api/social/posts/${text.id}`, alva.token)
  })

  it('an abandoned session takes no media (409)', async () => {
    const s = await json<Session>(await api('POST', `/api/sessions/${space}`, alva.token, { workout_id: workoutId }))
    await api('POST', `/api/sessions/${space}/${s.id}/abandon`, alva.token)
    const res = await upload(`/api/sessions/${space}/${s.id}/media?kind=image`, alva.token, PNG_1X1)
    expect(res.status).toBe(409)
    expect(await json<{ error: string }>(res)).toEqual({ error: 'session_not_open_for_media' })
  })

  it('the GDPR export lists the posts and the media (no Storage paths)', async () => {
    const res = await api('GET', '/api/user/gdpr-export', alva.token)
    expect(res.status).toBe(200)
    const body = await json<{ posts: Array<{ session_id: string; description: string | null }>; media: Array<Record<string, unknown>> }>(res)
    expect(body.posts.find((p) => p.session_id === sessionId)?.description).toBe('Nytt rekord!')
    expect(body.media.length).toBeGreaterThanOrEqual(3)
    expect(body.media[0]).toMatchObject({ kind: 'image', mime: expect.any(String), size_bytes: expect.any(Number) })
    expect(JSON.stringify(body.media)).not.toContain('users/')
  })

  // ── /api/v1 1.7.0 — the same engines with a key ──
  describe('/api/v1', () => {
    let key: string
    let v1Session: string
    const v1 = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}) =>
      SELF.fetch(`http://app.local/api/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    const v1Upload = (method: 'POST' | 'PUT', path: string, bytes: Uint8Array, headers: Record<string, string> = {}) =>
      SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/octet-stream', ...headers }, body: bytes })

    beforeAll(async () => {
      key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${space}`, alva.token, { label: 'social', scopes: ['read', 'write'] }))).key
      v1Session = (await json<One<Session>>(await v1('POST', '/sessions/start', { workout_id: workoutId }))).data.id
    })

    it('POST /sessions/:id/media (raw bytes) → 201 { data }; Idempotency-Key replays the same answer; 415 → validation_error', async () => {
      const first = await v1Upload('POST', `/sessions/${v1Session}/media?kind=image&exercise_id=${squat}`, PNG_1X1, { 'Idempotency-Key': `media-${stamp}` })
      expect(first.status).toBe(201)
      const m = (await json<One<Media>>(first)).data
      expect(m).toMatchObject({ kind: 'image', exercise_id: squat })
      const again = await v1Upload('POST', `/sessions/${v1Session}/media?kind=image&exercise_id=${squat}`, PNG_1X1, { 'Idempotency-Key': `media-${stamp}` })
      expect(again.headers.get('Idempotency-Replayed')).toBe('true')
      expect((await json<One<Media>>(again)).data.id).toBe(m.id)
      const svg = await v1Upload('POST', `/sessions/${v1Session}/media?kind=image`, SVG_TEXT)
      expect(svg.status).toBe(400)
      expect(await json<ErrorBody>(svg)).toMatchObject({ code: 'validation_error', details: { reason: 'unsupported_media_type' } })
      expect((await json<One<Session>>(await v1('GET', `/sessions/${v1Session}`))).data.media).toHaveLength(1)
    })

    it('complete { description } → the post; PUT /sessions/:id/post changes it; DELETE media → { deleted: true }', async () => {
      const early = await v1('PUT', `/sessions/${v1Session}/post`, { description: 'x' })
      expect(early.status).toBe(409)
      expect((await json<ErrorBody>(early)).details?.reason).toBe('session_not_completed')
      const done = (await json<One<Session>>(await v1('POST', `/sessions/${v1Session}/complete`, { description: 'Via API' }))).data
      expect(done.post?.description).toBe('Via API')
      const put = await v1('PUT', `/sessions/${v1Session}/post`, { description: 'Ändrad' })
      expect(put.status).toBe(200)
      expect((await json<One<Post>>(put)).data.description).toBe('Ändrad')
      const media = (await json<One<Session>>(await v1('GET', `/sessions/${v1Session}`))).data.media[0]!
      const del = await v1('DELETE', `/sessions/${v1Session}/media/${media.id}`)
      expect(del.status).toBe(200)
      expect((await json<One<{ id: string; deleted: boolean }>>(del)).data).toEqual({ id: media.id, deleted: true })
    })

    it('POST /sessions (import) takes a description too', async () => {
      const res = await v1('POST', '/sessions', { workout_id: workoutId, rows: [{ position: 0, outcome: 'done' }], description: 'Importerat pass' })
      expect(res.status).toBe(201)
      expect((await json<One<Session>>(res)).data.post?.description).toBe('Importerat pass')
    })
  })
})
