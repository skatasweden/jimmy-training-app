import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, listExerciseObjects, purgeExerciseMedia, type TestUser } from '../helpers/users'
import { JPEG_STUB, MP4_STUB, SVG_TEXT } from '../helpers/media'

interface One<T> { data: T }
interface ErrorBody { code: string; details?: { reason?: string } }
interface Summary { mime: string; size_bytes: number }
interface Exercise { id: string; name: string; media: { image: Summary | null; video: Summary | null } }

const json = async <T,>(res: Response) => (await res.json()) as T

async function spaceAndKey(user: TestUser): Promise<{ spaceId: string; key: string }> {
  const { org } = await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))
  const minted = await json<{ key: string }>(await api('POST', `/api/api-keys/${org.id}`, user.token, { label: 'Claude', scopes: ['read', 'write'] }))
  return { spaceId: org.id, key: minted.key }
}

/**
 * 1.10.0 — an exercise's own image and video through /api/v1 (the app's media slot, the ONE engine
 * setExerciseMedia): the account that added the exercise sets and removes them with its key;
 * everybody else's key gets role_denied (not_your_exercise).
 */
describe('/api/v1 — exercise media', () => {
  let jimmy: TestUser, erik: TestUser
  let jimmySpace: string, erikSpace: string, jimmyKey: string, erikKey: string
  let exerciseId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  const v1 = (method: 'GET' | 'POST' | 'DELETE', path: string, key: string, body?: unknown) =>
    SELF.fetch(`http://app.local/api/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const upload = (path: string, key: string, bytes: Uint8Array) =>
    SELF.fetch(`http://app.local/api/v1${path}`, { method: 'PUT', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/octet-stream' }, body: bytes })

  beforeAll(async () => {
    ;[jimmy, erik] = await Promise.all([createTestUser('exmedia-jimmy', 'Jimmy'), createTestUser('exmedia-erik', 'Erik')])
    ;({ spaceId: jimmySpace, key: jimmyKey } = await spaceAndKey(jimmy))
    ;({ spaceId: erikSpace, key: erikKey } = await spaceAndKey(erik))
    const created = await v1('POST', '/exercises', jimmyKey, { name: `Enarms hantelrodd ${stamp}`, movement_pattern: 'pull_h', load_type: 'weight', equipment: ['dumbbell'] })
    expect(created.status).toBe(201)
    exerciseId = (await json<One<Exercise>>(created)).data.id
  })
  afterAll(async () => {
    await purgeExerciseMedia([exerciseId])
    if (exerciseId) await admin.from('exercises').delete().eq('id', exerciseId)
    await deleteOrg(erikSpace)
    await deleteOrg(jimmySpace)
    await Promise.all([jimmy, erik].map((u) => deleteTestUser(u.id)))
  })

  it('the account that added the exercise sets its video and image with a key; GET shows both', async () => {
    const video = await upload(`/exercises/${exerciseId}/media/video`, jimmyKey, MP4_STUB)
    expect(video.status).toBe(200)
    expect((await json<One<Exercise>>(video)).data.media).toEqual({ image: null, video: { mime: 'video/mp4', size_bytes: MP4_STUB.byteLength } })

    const image = await upload(`/exercises/${exerciseId}/media/image`, jimmyKey, JPEG_STUB)
    expect(image.status).toBe(200)
    expect((await json<One<Exercise>>(image)).data.media.image).toEqual({ mime: 'image/jpeg', size_bytes: JPEG_STUB.byteLength })

    const read = (await json<One<Exercise>>(await v1('GET', `/exercises/${exerciseId}`, erikKey))).data
    expect(read.media.video?.mime).toBe('video/mp4')
    expect(read.media.image?.mime).toBe('image/jpeg')
    expect(await listExerciseObjects(exerciseId)).toHaveLength(2)
  })

  it('somebody else\'s key may read the exercise but not change its media: role_denied, not_your_exercise', async () => {
    for (const res of [await upload(`/exercises/${exerciseId}/media/video`, erikKey, MP4_STUB), await v1('DELETE', `/exercises/${exerciseId}/media/video`, erikKey)]) {
      expect(res.status).toBe(403)
      expect(await json<ErrorBody>(res)).toMatchObject({ code: 'role_denied', details: { reason: 'not_your_exercise' } })
    }
    expect((await json<One<Exercise>>(await v1('GET', `/exercises/${exerciseId}`, jimmyKey))).data.media.video).not.toBeNull()
  })

  it('refuses a kind that is not image|video and bytes that are not an allowed file', async () => {
    const kind = await upload(`/exercises/${exerciseId}/media/audio`, jimmyKey, MP4_STUB)
    expect(kind.status).toBe(400)
    expect(await json<ErrorBody>(kind)).toMatchObject({ code: 'validation_error', details: { reason: 'invalid_kind' } })
    const svg = await upload(`/exercises/${exerciseId}/media/image`, jimmyKey, SVG_TEXT)
    expect(svg.status).toBe(400)
    expect(await json<ErrorBody>(svg)).toMatchObject({ code: 'validation_error', details: { reason: 'unsupported_media_type' } })
  })

  it('DELETE removes one kind (the stored object too) and is idempotent', async () => {
    const del = await v1('DELETE', `/exercises/${exerciseId}/media/video`, jimmyKey)
    expect(del.status).toBe(200)
    expect((await json<One<Exercise>>(del)).data.media).toMatchObject({ video: null, image: { mime: 'image/jpeg' } })
    expect(await listExerciseObjects(exerciseId)).toHaveLength(1)
    const again = await v1('DELETE', `/exercises/${exerciseId}/media/video`, jimmyKey)
    expect(again.status).toBe(200)
  })
})
