import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  addMember, admin, api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser,
  listExerciseObjects, purgeExerciseMedia, type TestUser,
} from '../helpers/users'
import { GIF_STUB, HEIC_STUB, JPEG_STUB, MKV_STUB, MOV_STUB, MP4_STUB, PNG_1X1, SVG_TEXT, WEBM_STUB } from '../helpers/media'

interface Dto {
  id: string
  org_id: string | null
  slug: string
  name: string
  name_en: string | null
  description: string | null
  movement_pattern: string
  load_type: string
  equipment: string[]
  primary_muscles: string[]
  secondary_muscles: string[]
  video_url: string | null
  media: { image: { mime: string; size_bytes: number } | null; video: { mime: string; size_bytes: number } | null }
  code: string | null
  created_by: string | null
}

/**
 * The ONE shared exercise list (spec 2026-11-22 §4.4): everybody reads the same list, a name
 * exists once (get-or-create), a rename cannot take another name, an exercise in use cannot be
 * deleted; media upload through the Worker (magic bytes, caps, private bucket) + signed URLs.
 * Names carry a per-run stamp because the list is shared with every other test file.
 */
describe('exercise library', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let orgId: string
  let squatId: string
  let squat2Id: string
  let runId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('ex-owner', 'Jimmy'), createTestUser('ex-coach', 'Coach'), createTestUser('ex-ath', 'Alva')])
    orgId = (await createOrgAs(owner, `Lib ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, athlete.id, 'athlete')
  })
  afterAll(async () => {
    await purgeExerciseMedia([squatId, squat2Id, runId])
    await deleteOrg(orgId)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('POST adds an exercise to the shared list: defaults, a slug from the name, created_by; media empty', async () => {
    const res = await api('POST', `/api/exercises/${orgId}`, owner.token, {
      name: `  Knäböj ${stamp}  `, description: 'Djup, hälarna i golvet.', movement_pattern: 'squat', load_type: 'weight',
      equipment: ['barbell', 'barbell'], primary_muscles: ['quadriceps', ' glutes '], video_url: 'https://youtu.be/abc',
      org_id: '00000000-0000-0000-0000-000000000000', slug: 'hacked', is_global: true, code: '1100', media: { image: { path: 'x' } },
    })
    expect(res.status).toBe(201)
    const ex = (await res.json()) as Dto
    squatId = ex.id
    expect(ex.name).toBe(`Knäböj ${stamp}`)
    expect(ex.slug).toBe(`knaboj-${stamp}`)
    expect(ex.org_id).toBeNull()
    expect(ex.movement_pattern).toBe('squat')
    expect(ex.load_type).toBe('weight')
    expect(ex.equipment).toEqual(['barbell'])
    expect(ex.primary_muscles).toEqual(['quadriceps', 'glutes'])
    expect(ex.secondary_muscles).toEqual([])
    expect(ex.video_url).toBe('https://youtu.be/abc')
    expect(ex.media).toEqual({ image: null, video: null })
    expect(ex.code).toBeNull()
    expect(ex.created_by).toBe(owner.id)
    // every exercise is part of the shared list; media could not be forced from the body
    const { data } = await admin.from('exercises').select('is_global, media').eq('id', squatId).single()
    expect(data?.is_global).toBe(true)
    expect(data?.media).toEqual({})
  })

  it('a name exists once: asking for it again (any case, anybody) answers the existing exercise and changes nothing', async () => {
    const res = await api('POST', `/api/exercises/${orgId}`, coach.token, { name: `KNÄBÖJ ${stamp}`, description: 'Annan text', movement_pattern: 'hinge' })
    expect(res.status).toBe(200)
    const same = (await res.json()) as Dto
    expect(same.id).toBe(squatId)
    expect(same.name).toBe(`Knäböj ${stamp}`)
    expect(same.movement_pattern).toBe('squat')
    expect(same.description).toBe('Djup, hälarna i golvet.')

    const second = await api('POST', `/api/exercises/${orgId}`, coach.token, { name: `Frontböj ${stamp}` })
    expect(second.status).toBe(201)
    const ex = (await second.json()) as Dto
    squat2Id = ex.id
    expect(ex.slug).toBe(`frontboj-${stamp}`)
    expect(ex.movement_pattern).toBe('other')
    expect(ex.load_type).toBe('weight')
    expect(ex.equipment).toEqual([])
    const run = (await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Löpning ${stamp}`, movement_pattern: 'locomotion', load_type: 'time', equipment: ['bodyweight'] })).json()) as Dto
    runId = run.id
  })

  it('validation: 400 with a fixed error string per field', async () => {
    const cases: Array<[unknown, string]> = [
      [{}, 'invalid_name'],
      [{ name: '' }, 'invalid_name'],
      [{ name: 'x'.repeat(121) }, 'invalid_name'],
      [{ name: 'A', movement_pattern: 'jump' }, 'invalid_movement_pattern'],
      [{ name: 'A', load_type: 'kg' }, 'invalid_load_type'],
      [{ name: 'A', equipment: ['laser'] }, 'invalid_equipment'],
      [{ name: 'A', equipment: 'barbell' }, 'invalid_equipment'],
      [{ name: 'A', primary_muscles: ['x'.repeat(41)] }, 'invalid_primary_muscles'],
      [{ name: 'A', video_url: 'http://insecure.example/v' }, 'invalid_video_url'],
      [{ name: 'A', video_url: 'javascript:alert(1)' }, 'invalid_video_url'],
      [{ name: 'A', description: 'd'.repeat(4001) }, 'invalid_description'],
    ]
    for (const [body, error] of cases) {
      const res = await api('POST', `/api/exercises/${orgId}`, owner.token, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await res.json()).toEqual({ error })
    }
    expect((await api('POST', `/api/exercises/${orgId}`, owner.token, undefined)).status).toBe(400)
  })

  it('GET list: the shared list, ordered by name, search + filters; unknown filter values → empty, never an error', async () => {
    const all = (await (await api('GET', `/api/exercises/${orgId}`, owner.token)).json()) as Dto[]
    expect(all.map((e) => e.id)).toEqual(expect.arrayContaining([squatId, squat2Id, runId]))
    const mine = (await (await api('GET', `/api/exercises/${orgId}?q=${stamp}`, owner.token)).json()) as Dto[]
    expect(mine.map((e) => e.id).sort()).toEqual([squatId, squat2Id, runId].sort())
    expect(mine.map((e) => e.name)).toEqual([`Frontböj ${stamp}`, `Knäböj ${stamp}`, `Löpning ${stamp}`])
    const q = (await (await api('GET', `/api/exercises/${orgId}?q=${encodeURIComponent(`knäböj ${stamp}`)}`, owner.token)).json()) as Dto[]
    expect(q.map((e) => e.id)).toEqual([squatId])
    const bySlug = (await (await api('GET', `/api/exercises/${orgId}?q=frontboj-${stamp}`, owner.token)).json()) as Dto[]
    expect(bySlug.map((e) => e.id)).toEqual([squat2Id])
    const loco = (await (await api('GET', `/api/exercises/${orgId}?q=${stamp}&movement_pattern=locomotion`, owner.token)).json()) as Dto[]
    expect(loco.map((e) => e.id)).toEqual([runId])
    const time = (await (await api('GET', `/api/exercises/${orgId}?q=${stamp}&load_type=time`, owner.token)).json()) as Dto[]
    expect(time.map((e) => e.id)).toEqual([runId])
    const bb = (await (await api('GET', `/api/exercises/${orgId}?q=${stamp}&equipment=barbell`, owner.token)).json()) as Dto[]
    expect(bb.map((e) => e.id)).toEqual([squatId])
    const bogus = await api('GET', `/api/exercises/${orgId}?movement_pattern=jump`, owner.token)
    expect(bogus.status).toBe(200)
    expect(await bogus.json()).toEqual([])
    // a search string full of PostgREST syntax is harmless
    expect((await api('GET', `/api/exercises/${orgId}?q=${encodeURIComponent('a,b(c)%_\\')}`, owner.token)).status).toBe(200)
  })

  it('the list is the same for everybody: an account in another space reads and uses the same exercise', async () => {
    const other = await createTestUser('ex-other', 'Olle')
    const otherOrg = (await createOrgAs(other, `Other ${stamp}`)).id
    try {
      const got = await api('GET', `/api/exercises/${otherOrg}/${squatId}`, other.token)
      expect(got.status).toBe(200)
      expect(((await got.json()) as Dto).name).toBe(`Knäböj ${stamp}`)
      const again = await api('POST', `/api/exercises/${otherOrg}`, other.token, { name: `Knäböj ${stamp}` })
      expect(again.status).toBe(200)
      expect(((await again.json()) as Dto).id).toBe(squatId)
    } finally {
      await deleteOrg(otherOrg)
      await deleteTestUser(other.id)
    }
  })

  it('GET one: 200; unknown / malformed id → uniform 404', async () => {
    const res = await api('GET', `/api/exercises/${orgId}/${squatId}`, coach.token)
    expect(res.status).toBe(200)
    expect(((await res.json()) as Dto).slug).toBe(`knaboj-${stamp}`)
    const missing = await api('GET', `/api/exercises/${orgId}/00000000-0000-0000-0000-000000000000`, coach.token)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'not_found' })
    expect((await api('GET', `/api/exercises/${orgId}/not-a-uuid`, coach.token)).status).toBe(404)
  })

  it('PATCH: allow-listed fields only, slug stable, video_url set + cleared, no valid fields → 400, another exercise\'s name → 409', async () => {
    const res = await api('PATCH', `/api/exercises/${orgId}/${squatId}`, owner.token, {
      name: `Knäböj med stång ${stamp}`, name_en: 'Back squat', equipment: ['barbell', 'box'], video_url: null,
      slug: 'nope', org_id: '00000000-0000-0000-0000-000000000000', media: { image: { path: 'evil' } }, is_global: true, deleted_at: '2020-01-01', code: '1',
    })
    expect(res.status).toBe(200)
    const ex = (await res.json()) as Dto
    expect(ex.name).toBe(`Knäböj med stång ${stamp}`)
    expect(ex.name_en).toBe('Back squat')
    expect(ex.slug).toBe(`knaboj-${stamp}`)
    expect(ex.org_id).toBeNull()
    expect(ex.equipment).toEqual(['barbell', 'box'])
    expect(ex.video_url).toBeNull()
    expect(ex.media).toEqual({ image: null, video: null })
    expect(ex.code).toBeNull()
    const again = (await (await api('PATCH', `/api/exercises/${orgId}/${squatId}`, owner.token, { video_url: 'https://vimeo.com/1' })).json()) as Dto
    expect(again.video_url).toBe('https://vimeo.com/1')
    expect((await api('PATCH', `/api/exercises/${orgId}/${squatId}`, owner.token, { slug: 'x' })).status).toBe(400)
    expect(await (await api('PATCH', `/api/exercises/${orgId}/${squatId}`, owner.token, { slug: 'x' })).json()).toEqual({ error: 'no_valid_fields' })
    expect((await api('PATCH', `/api/exercises/${orgId}/${squatId}`, owner.token, { name: '' })).status).toBe(400)
    expect((await api('PATCH', `/api/exercises/${orgId}/${squatId}`, owner.token, { load_type: 'nope' })).status).toBe(400)
    const clash = await api('PATCH', `/api/exercises/${orgId}/${squatId}`, owner.token, { name: `frontböj ${stamp}` })
    expect(clash.status).toBe(409)
    expect(await clash.json()).toEqual({ error: 'exercise_exists' })
  })

  it('only the account that added an exercise changes it: somebody else gets 403 not_your_exercise on PATCH, DELETE and media — and may still read and use it', async () => {
    // squat was added by the owner; the coach is somebody else
    const denied: Array<Promise<Response>> = [
      api('PATCH', `/api/exercises/${orgId}/${squatId}`, coach.token, { name: `Kapad ${stamp}` }),
      api('DELETE', `/api/exercises/${orgId}/${squatId}`, coach.token),
      apiUpload(`/api/exercises/${orgId}/${squatId}/media/image`, coach.token, PNG_1X1),
      api('DELETE', `/api/exercises/${orgId}/${squatId}/media/image`, coach.token),
    ]
    for (const p of denied) {
      const res = await p
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'not_your_exercise' })
    }
    expect(((await (await api('GET', `/api/exercises/${orgId}/${squatId}`, coach.token)).json()) as Dto).name).toBe(`Knäböj med stång ${stamp}`)
    const uses = await api('POST', `/api/workouts/${orgId}`, coach.token, { name: `Lånar ${stamp}`, rows: [{ exercise_id: squatId, prescription: { sets: [{ reps: 5, load: { kind: 'bodyweight' } }] } }] })
    expect(uses.status).toBe(201)
    expect((await api('DELETE', `/api/workouts/${orgId}/${((await uses.json()) as { id: string }).id}`, coach.token)).status).toBe(204)
  })

  it('athlete: reads the catalog (list, one, media-urls) but every mutation is 403', async () => {
    expect((await api('GET', `/api/exercises/${orgId}`, athlete.token)).status).toBe(200)
    expect((await api('GET', `/api/exercises/${orgId}/${squatId}`, athlete.token)).status).toBe(200)
    expect((await api('GET', `/api/exercises/${orgId}/${squatId}/media-urls`, athlete.token)).status).toBe(200)
    const denied: Array<Promise<Response>> = [
      api('POST', `/api/exercises/${orgId}`, athlete.token, { name: `Athlete lift ${stamp}` }),
      api('PATCH', `/api/exercises/${orgId}/${squatId}`, athlete.token, { name: 'x' }),
      api('DELETE', `/api/exercises/${orgId}/${squatId}`, athlete.token),
      apiUpload(`/api/exercises/${orgId}/${squatId}/media/image`, athlete.token, PNG_1X1, { 'Content-Type': 'image/png' }),
      api('DELETE', `/api/exercises/${orgId}/${squatId}/media/image`, athlete.token),
    ]
    for (const p of denied) {
      const res = await p
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    }
    // and unauthenticated → 401 on the wall
    expect((await api('GET', `/api/exercises/${orgId}`, null)).status).toBe(401)
  })

  it('media: PNG upload → stored with the sniffed type, signed URL serves it; JPEG replaces (old object gone)', async () => {
    // client MIME is ignored — the bytes decide
    const up = await apiUpload(`/api/exercises/${orgId}/${squatId}/media/image`, owner.token, PNG_1X1, { 'Content-Type': 'application/octet-stream' })
    expect(up.status).toBe(200)
    const dto = (await up.json()) as Dto
    expect(dto.media.image).toEqual({ mime: 'image/png', size_bytes: PNG_1X1.byteLength })
    expect(dto.media.video).toBeNull()
    const objects1 = await listExerciseObjects(squatId)
    expect(objects1).toHaveLength(1)
    expect(objects1[0]).toMatch(/^image-[0-9a-f-]{36}\.png$/)

    const urls = (await (await api('GET', `/api/exercises/${orgId}/${squatId}/media-urls`, athlete.token)).json()) as { image: string | null; video: string | null; expires_in: number }
    expect(urls.video).toBeNull()
    expect(urls.expires_in).toBe(3600)
    expect(urls.image).toMatch(/^http/)
    const served = await fetch(urls.image!)
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toContain('image/png')
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_1X1)
    // the same path WITHOUT the signature is not readable
    const bare = urls.image!.split('?')[0]!.replace('/object/sign/', '/object/')
    expect((await fetch(bare)).status).toBeGreaterThanOrEqual(400)

    const rep = await apiUpload(`/api/exercises/${orgId}/${squatId}/media/image`, owner.token, JPEG_STUB, { 'Content-Type': 'image/png' })
    expect(rep.status).toBe(200)
    expect(((await rep.json()) as Dto).media.image).toEqual({ mime: 'image/jpeg', size_bytes: JPEG_STUB.byteLength })
    const objects2 = await listExerciseObjects(squatId)
    expect(objects2).toHaveLength(1)
    expect(objects2[0]).toMatch(/^image-[0-9a-f-]{36}\.jpg$/)
    // the DTO on GET carries the same media summary
    expect(((await (await api('GET', `/api/exercises/${orgId}/${squatId}`, owner.token)).json()) as Dto).media.image?.mime).toBe('image/jpeg')
    // the gallery's ONE call: every exercise's image, keyed by id, signed and served
    const all = (await (await api('GET', `/api/exercises/${orgId}/images`, athlete.token)).json()) as { images: Record<string, string>; expires_in: number }
    expect(all.expires_in).toBe(3600)
    expect(all.images[squatId]).toMatch(/^http/)
    expect((await fetch(all.images[squatId]!)).status).toBe(200)
  })

  it('media: video upload (mp4 / mov / webm accepted), image and video coexist', async () => {
    const mp4 = await apiUpload(`/api/exercises/${orgId}/${squatId}/media/video`, owner.token, MP4_STUB)
    expect(mp4.status).toBe(200)
    const dto = (await mp4.json()) as Dto
    expect(dto.media.video).toEqual({ mime: 'video/mp4', size_bytes: MP4_STUB.byteLength })
    expect(dto.media.image?.mime).toBe('image/jpeg')
    expect(((await (await apiUpload(`/api/exercises/${orgId}/${squatId}/media/video`, owner.token, MOV_STUB)).json()) as Dto).media.video?.mime).toBe('video/quicktime')
    expect(((await (await apiUpload(`/api/exercises/${orgId}/${squatId}/media/video`, owner.token, WEBM_STUB)).json()) as Dto).media.video?.mime).toBe('video/webm')
    const objects = await listExerciseObjects(squatId)
    expect(objects).toHaveLength(2)
    const urls = (await (await api('GET', `/api/exercises/${orgId}/${squatId}/media-urls`, owner.token)).json()) as { image: string | null; video: string | null }
    expect(urls.image).toMatch(/^http/)
    expect(urls.video).toMatch(/^http/)
  })

  it('media: refused — wrong kind for the bytes, svg/gif/heic/mkv, unknown kind, empty, oversize (413 by header and by body)', async () => {
    const r415 = [
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, coach.token, MP4_STUB, { 'Content-Type': 'image/png' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/video`, coach.token, PNG_1X1, { 'Content-Type': 'video/mp4' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, coach.token, SVG_TEXT, { 'Content-Type': 'image/svg+xml' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, coach.token, GIF_STUB, { 'Content-Type': 'image/gif' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, coach.token, HEIC_STUB, { 'Content-Type': 'image/heic' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/video`, coach.token, MKV_STUB, { 'Content-Type': 'video/x-matroska' }),
    ]
    for (const p of r415) {
      const res = await p
      expect(res.status).toBe(415)
      expect(await res.json()).toEqual({ error: 'unsupported_media_type' })
    }
    expect((await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/gif`, coach.token, PNG_1X1)).status).toBe(400)
    expect((await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, coach.token, new Uint8Array(0))).status).toBe(400)
    // 8 MB + 1 image → 413 (a real body over the cap)
    const big = new Uint8Array(8 * 1024 * 1024 + 1)
    big.set(PNG_1X1, 0)
    const tooBig = await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, coach.token, big)
    expect(tooBig.status).toBe(413)
    expect(await tooBig.json()).toEqual({ error: 'payload_too_large' })
    // nothing was stored for squat2
    expect(await listExerciseObjects(squat2Id)).toEqual([])
    expect(((await (await api('GET', `/api/exercises/${orgId}/${squat2Id}`, coach.token)).json()) as Dto).media).toEqual({ image: null, video: null })
  })

  it('media: DELETE removes the key + object; idempotent; the other kind survives', async () => {
    const res = await api('DELETE', `/api/exercises/${orgId}/${squatId}/media/image`, owner.token)
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    expect(dto.media.image).toBeNull()
    expect(dto.media.video?.mime).toBe('video/webm')
    const objects = await listExerciseObjects(squatId)
    expect(objects).toHaveLength(1)
    expect(objects[0]).toMatch(/^video-/)
    expect((await api('DELETE', `/api/exercises/${orgId}/${squatId}/media/image`, owner.token)).status).toBe(200)
    expect((await api('DELETE', `/api/exercises/${orgId}/${squatId}/media/gif`, owner.token)).status).toBe(400)
    const urls = (await (await api('GET', `/api/exercises/${orgId}/${squatId}/media-urls`, owner.token)).json()) as { image: string | null; video: string | null }
    expect(urls.image).toBeNull()
    expect(urls.video).toMatch(/^http/)
  })

  it('DELETE: refused while a workout uses the exercise (409); otherwise soft-deletes → uniform 404 on every verb, gone from the list, row kept', async () => {
    const w = (await (await api('POST', `/api/workouts/${orgId}`, coach.token, { name: `Använder ${stamp}`, rows: [{ exercise_id: squat2Id, prescription: { sets: [{ reps: 5, load: { kind: 'bodyweight' } }] } }] })).json()) as { id: string }
    const inUse = await api('DELETE', `/api/exercises/${orgId}/${squat2Id}`, coach.token)
    expect(inUse.status).toBe(409)
    expect(await inUse.json()).toEqual({ error: 'exercise_in_use' })
    expect((await api('PUT', `/api/workouts/${orgId}/${w.id}/rows`, coach.token, { rows: [] })).status).toBe(200)

    expect((await api('DELETE', `/api/exercises/${orgId}/${squat2Id}`, coach.token)).status).toBe(204)
    expect((await api('GET', `/api/exercises/${orgId}/${squat2Id}`, coach.token)).status).toBe(404)
    expect((await api('PATCH', `/api/exercises/${orgId}/${squat2Id}`, coach.token, { name: 'zombie' })).status).toBe(404)
    expect((await api('DELETE', `/api/exercises/${orgId}/${squat2Id}`, coach.token)).status).toBe(404)
    expect((await api('GET', `/api/exercises/${orgId}/${squat2Id}/media-urls`, coach.token)).status).toBe(404)
    expect((await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, coach.token, PNG_1X1)).status).toBe(404)
    const list = (await (await api('GET', `/api/exercises/${orgId}?q=${stamp}`, coach.token)).json()) as Dto[]
    expect(list.find((e) => e.id === squat2Id)).toBeUndefined()
    const { data } = await admin.from('exercises').select('deleted_at, slug').eq('id', squat2Id).single()
    expect(data?.deleted_at).toBeTruthy()
    // the name is free again: adding it creates a new exercise
    const re = await api('POST', `/api/exercises/${orgId}`, coach.token, { name: `Frontböj ${stamp}` })
    expect(re.status).toBe(201)
    expect(((await re.json()) as Dto).id).not.toBe(squat2Id)
  })
})
