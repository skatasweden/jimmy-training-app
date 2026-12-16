import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { TOOL_RESULT_MAX_CHARS } from '../../server/mcp/routes'
import { VIDEO_PRIORITY } from '../../server/exercise/read'

interface Page<T> { data: T[]; pagination: { limit: number; offset: number; has_more: boolean } }
interface ErrorBody { code: string; message: string; hint: string; details?: { reason?: string } }
interface Exercise { id: string; slug: string; name: string; video_url: string | null; media: { video: unknown } }

const json = async <T,>(res: Response) => (await res.json()) as T

async function v1(method: 'GET' | 'POST' | 'DELETE', path: string, key: string, body?: unknown): Promise<Response> {
  const h: Record<string, string> = { Authorization: `Bearer ${key}` }
  if (body !== undefined) h['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
}

/**
 * 1.12.0 (owner's requirements 2026-12-16 §8–9): the exercise list in short, the exercises that
 * still lack a video in the order to film them, the API description in parts, and errors that say
 * what to do instead.
 */
describe('/api/v1 1.12.0 — compact lists, the API description in parts, errors that help', () => {
  let user: TestUser
  let space: string, key: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const createdExercises: string[] = []
  let usedId: string, unusedId: string, linkedId: string
  const priority: Exercise[] = []

  async function addExercise(body: Record<string, unknown>): Promise<Exercise> {
    const res = await v1('POST', '/exercises', key, body)
    const ex = (await json<{ data: Exercise }>(res)).data
    if (res.status === 201) createdExercises.push(ex.id)
    return ex
  }

  beforeAll(async () => {
    user = await createTestUser('compact', 'Compact')
    space = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))).org.id
    key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${space}`, user.token, { label: 'Claude', scopes: ['read', 'write'] }))).key
    // "Aa…" sorts before "Zz…" by name; the used one must still come first among those without video
    unusedId = (await addExercise({ name: `Aa oanvänd ${stamp}`, movement_pattern: 'core', translations: { en: { name: `Aa unused ${stamp}` } } })).id
    usedId = (await addExercise({ name: `Zz använd ${stamp}`, movement_pattern: 'core' })).id
    linkedId = (await addExercise({ name: `Med länk ${stamp}`, video_url: 'https://example.com/demo.mp4' })).id
    for (const name of ['Planka', 'Armhävningar']) priority.push(await addExercise({ name, movement_pattern: name === 'Planka' ? 'core' : 'push_h' }))
    const row = { exercise_id: usedId, prescription: { sets: [{ reps: 10 }], rest_s: 60 } }
    expect((await v1('POST', '/workouts', key, { name: `Pass ${stamp}`, rows: [row, row] })).status).toBe(201)
  })
  afterAll(async () => {
    await deleteOrg(space)
    if (createdExercises.length > 0) await admin.from('exercises').delete().in('id', createdExercises)
    await deleteTestUser(user.id)
  })

  // ── the compact exercise list ──
  it('view=compact answers id, name, movement_pattern, load_type and equipment only — 200 fit in one MCP answer', async () => {
    const full = await json<Page<Exercise>>(await v1('GET', '/exercises?limit=200', key))
    const res = await v1('GET', '/exercises?view=compact&limit=200', key)
    expect(res.status).toBe(200)
    const compact = await json<Page<Record<string, unknown>>>(res)
    expect(compact.data.length).toBe(full.data.length)
    for (const ex of compact.data) expect(Object.keys(ex).sort()).toEqual(['equipment', 'id', 'load_type', 'movement_pattern', 'name'])
    // the rule it protects: a page of 200 fits in one tool answer (measured per row, so it holds for a full page)
    const perRow = JSON.stringify(compact.data).length / compact.data.length
    expect(perRow * 200).toBeLessThan(TOOL_RESULT_MAX_CHARS / 3)
  })

  it('lang names each exercise in that language, else English, else Swedish; the default stays the full Exercise', async () => {
    const en = await json<Page<{ id: string; name: string }>>(await v1('GET', `/exercises?view=compact&lang=en&q=${stamp}`, key))
    expect(en.data.find((e) => e.id === unusedId)?.name).toBe(`Aa unused ${stamp}`)
    expect(en.data.find((e) => e.id === usedId)?.name).toBe(`Zz använd ${stamp}`)
    const fi = await json<Page<{ id: string; name: string }>>(await v1('GET', `/exercises?view=compact&lang=fi&q=${stamp}`, key))
    expect(fi.data.find((e) => e.id === unusedId)?.name).toBe(`Aa unused ${stamp}`)
    const plain = await json<Page<Exercise>>(await v1('GET', `/exercises?q=${stamp}`, key))
    expect(plain.data[0]).toHaveProperty('translations')
    expect(plain.data[0]).toHaveProperty('media')
  })

  it('an unknown view, has_video or lang is a validation_error with a hint', async () => {
    for (const [query, reason] of [['view=short', 'invalid_view'], ['has_video=maybe', 'invalid_has_video'], ['lang=English', 'invalid_language']] as const) {
      const res = await v1('GET', `/exercises?${query}`, key)
      expect(res.status, query).toBe(400)
      const body = await json<ErrorBody>(res)
      expect(body).toMatchObject({ code: 'validation_error', details: { reason } })
      expect(body.hint.length).toBeGreaterThan(5)
    }
  })

  // ── the exercises without a video ──
  it('has_video=false lists only exercises without a video: plank and push-ups first, then the most used', async () => {
    const res = await json<Page<Exercise>>(await v1('GET', '/exercises?has_video=false&limit=200', key))
    expect(res.data.every((e) => !e.video_url && !e.media.video)).toBe(true)
    const ids = res.data.map((e) => e.id)
    expect(ids).not.toContain(linkedId)
    expect(ids.indexOf(usedId)).toBeGreaterThanOrEqual(0)
    expect(ids.indexOf(usedId)).toBeLessThan(ids.indexOf(unusedId))
    // plank and push-ups lead the list whenever they still lack a video
    const lacking = new Set(priority.filter((e) => !e.video_url && !e.media.video).map((e) => e.slug))
    const expected = VIDEO_PRIORITY.filter((slug) => lacking.has(slug))
    expect(res.data.slice(0, expected.length).map((e) => e.slug)).toEqual(expected)
  })

  it('has_video=true lists only exercises with a video, the linked one included', async () => {
    const res = await json<Page<Exercise>>(await v1('GET', '/exercises?has_video=true&limit=200', key))
    expect(res.data.every((e) => !!e.video_url || !!e.media.video)).toBe(true)
    expect(res.data.map((e) => e.id)).toContain(linkedId)
  })

  it('the in-app list takes the same filter (one read engine)', async () => {
    const res = await api('GET', `/api/exercises/${space}?has_video=false&q=${stamp}`, user.token)
    expect(res.status).toBe(200)
    const ids = (await json<Exercise[]>(res)).map((e) => e.id)
    expect(ids).toEqual([usedId, unusedId])
  })

  // ── the API description in parts ──
  it('openapi.json?view=index is a small table of contents of every endpoint', async () => {
    const res = await v1('GET', '/openapi.json?view=index', key)
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text.length).toBeLessThan(TOOL_RESULT_MAX_CHARS / 4)
    const index = JSON.parse(text) as { tags: Array<{ name: string; endpoints: Array<{ method: string; path: string; summary: string }> }> }
    const all = index.tags.flatMap((t) => t.endpoints)
    expect(all).toContainEqual(expect.objectContaining({ method: 'GET', path: '/exercises' }))
    expect(all).toContainEqual(expect.objectContaining({ method: 'POST', path: '/sessions/{id}/complete' }))
  })

  it('?tag= and ?path= answer one part, a valid document with the schemas it uses, under one MCP answer', async () => {
    const res = await v1('GET', '/openapi.json?tag=sessions', key)
    const text = await res.text()
    expect(text.length).toBeLessThan(TOOL_RESULT_MAX_CHARS)
    const doc = JSON.parse(text) as { openapi: string; paths: Record<string, unknown>; components: { schemas: Record<string, unknown> } }
    expect(doc.openapi).toBe('3.1.0')
    expect(Object.keys(doc.paths).every((p) => p.startsWith('/sessions'))).toBe(true)
    expect(doc.components.schemas).toHaveProperty('ErrorEnvelope')
    expect(doc.components.schemas).not.toHaveProperty('ExploreProgram')
    const one = await json<{ paths: Record<string, unknown> }>(await v1('GET', `/openapi.json?path=${encodeURIComponent('/exercises/:id')}`, key))
    expect(Object.keys(one.paths)).toEqual(['/exercises/{id}'])
  })

  it('an unknown tag or path is a validation_error that names what exists', async () => {
    const tag = await v1('GET', '/openapi.json?tag=nope', key)
    expect(tag.status).toBe(400)
    const body = await json<ErrorBody>(tag)
    expect(body).toMatchObject({ details: { reason: 'invalid_tag' } })
    expect(body.message).toContain('workouts')
    const path = await json<ErrorBody>(await v1('GET', '/openapi.json?path=/nope', key))
    expect(path.details?.reason).toBe('invalid_path')
    expect((await v1('GET', '/openapi.json?view=nope', key)).status).toBe(400)
    // the whole document is still the default
    const whole = await json<{ paths: Record<string, unknown> }>(await v1('GET', '/openapi.json', key))
    expect(Object.keys(whole.paths).length).toBeGreaterThan(50)
  })

  // ── errors that help ──
  it('every error says what to do instead: a hint for the reason, else for the code', async () => {
    const missing = await json<ErrorBody>(await v1('GET', `/workouts/${crypto.randomUUID()}`, key))
    expect(missing.code).toBe('not_found')
    expect(missing.hint).toContain('GET /workouts')
    const noRoute = await json<ErrorBody>(await v1('GET', '/nope', key))
    expect(noRoute.hint).toContain('view=index')
    const badRow = await json<ErrorBody>(await v1('POST', '/workouts', key, { name: 'X', rows: [{ exercise_id: crypto.randomUUID(), prescription: { sets: [{ reps: 5 }] } }] }))
    expect(badRow.details?.reason).toBe('invalid_exercise')
    expect(badRow.hint).toContain('GET /exercises')
    const noKey = await SELF.fetch('http://app.local/api/v1/me', { headers: { Authorization: 'Bearer fs_live_nope' } })
    expect(((await noKey.json()) as ErrorBody).hint).toContain('Bearer')
  })
})
