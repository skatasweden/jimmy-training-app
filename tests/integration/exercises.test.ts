import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  addMember, admin, api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser,
  listExerciseObjects, purgeOrgMedia, type TestUser,
} from '../helpers/users'
import { GIF_STUB, HEIC_STUB, JPEG_STUB, MKV_STUB, MOV_STUB, MP4_STUB, PNG_1X1, SVG_TEXT, WEBM_STUB } from '../helpers/media'

interface Dto {
  id: string
  org_id: string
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
 * Slice 3 — exercise library (docs/ROADMAP.md row 3): CRUD + soft delete for owner/coach, read for
 * every member, media upload through the Worker (magic bytes, caps, private bucket) + signed URLs.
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
    await purgeOrgMedia(orgId)
    await deleteOrg(orgId)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('POST creates an exercise with defaults, a slug from the name and created_by; media empty', async () => {
    const res = await api('POST', `/api/exercises/${orgId}`, owner.token, {
      name: '  Knäböj  ', description: 'Djup, hälarna i golvet.', movement_pattern: 'squat', load_type: 'weight',
      equipment: ['barbell', 'barbell'], primary_muscles: ['quadriceps', ' glutes '], video_url: 'https://youtu.be/abc',
      org_id: '00000000-0000-0000-0000-000000000000', slug: 'hacked', is_global: true, code: '1100', media: { image: { path: 'x' } },
    })
    expect(res.status).toBe(201)
    const ex = (await res.json()) as Dto
    squatId = ex.id
    expect(ex.name).toBe('Knäböj')
    expect(ex.slug).toBe('knaboj')
    expect(ex.org_id).toBe(orgId)
    expect(ex.movement_pattern).toBe('squat')
    expect(ex.load_type).toBe('weight')
    expect(ex.equipment).toEqual(['barbell'])
    expect(ex.primary_muscles).toEqual(['quadriceps', 'glutes'])
    expect(ex.secondary_muscles).toEqual([])
    expect(ex.video_url).toBe('https://youtu.be/abc')
    expect(ex.media).toEqual({ image: null, video: null })
    expect(ex.code).toBeNull()
    expect(ex.created_by).toBe(owner.id)
    // is_global could not be forced from the body (G5)
    const { data } = await admin.from('exercises').select('is_global, media').eq('id', squatId).single()
    expect(data?.is_global).toBe(false)
    expect(data?.media).toEqual({})
  })

  it('a second exercise with the same name gets a suffixed slug (per-org unique); defaults apply', async () => {
    const res = await api('POST', `/api/exercises/${orgId}`, coach.token, { name: 'Knäböj' })
    expect(res.status).toBe(201)
    const ex = (await res.json()) as Dto
    squat2Id = ex.id
    expect(ex.slug).toMatch(/^knaboj-[0-9a-f]{4}$/)
    expect(ex.movement_pattern).toBe('other')
    expect(ex.load_type).toBe('weight')
    expect(ex.equipment).toEqual([])
    const run = (await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: 'Löpning', movement_pattern: 'locomotion', load_type: 'time', equipment: ['bodyweight'] })).json()) as Dto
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

  it('GET list: ordered by name, search + filters; unknown filter values → empty, never an error', async () => {
    const all = (await (await api('GET', `/api/exercises/${orgId}`, owner.token)).json()) as Dto[]
    expect(all.map((e) => e.id)).toEqual(expect.arrayContaining([squatId, squat2Id, runId]))
    expect(all.map((e) => e.name)).toEqual([...all.map((e) => e.name)].sort((a, b) => a.localeCompare(b, 'sv')))
    const q = (await (await api('GET', `/api/exercises/${orgId}?q=kn%C3%A4b`, owner.token)).json()) as Dto[]
    expect(q.map((e) => e.id).sort()).toEqual([squatId, squat2Id].sort())
    const bySlug = (await (await api('GET', `/api/exercises/${orgId}?q=knaboj-`, owner.token)).json()) as Dto[]
    expect(bySlug.map((e) => e.id)).toEqual([squat2Id])
    const loco = (await (await api('GET', `/api/exercises/${orgId}?movement_pattern=locomotion`, owner.token)).json()) as Dto[]
    expect(loco.map((e) => e.id)).toEqual([runId])
    const time = (await (await api('GET', `/api/exercises/${orgId}?load_type=time`, owner.token)).json()) as Dto[]
    expect(time.map((e) => e.id)).toEqual([runId])
    const bb = (await (await api('GET', `/api/exercises/${orgId}?equipment=barbell`, owner.token)).json()) as Dto[]
    expect(bb.map((e) => e.id)).toEqual([squatId])
    const combo = (await (await api('GET', `/api/exercises/${orgId}?q=kn%C3%A4&equipment=barbell&load_type=weight`, owner.token)).json()) as Dto[]
    expect(combo.map((e) => e.id)).toEqual([squatId])
    const bogus = await api('GET', `/api/exercises/${orgId}?movement_pattern=jump`, owner.token)
    expect(bogus.status).toBe(200)
    expect(await bogus.json()).toEqual([])
    // a search string full of PostgREST syntax is harmless
    expect((await api('GET', `/api/exercises/${orgId}?q=${encodeURIComponent('a,b(c)%_\\')}`, owner.token)).status).toBe(200)
  })

  it('GET one: 200 inside the org; unknown / malformed id → uniform 404', async () => {
    const res = await api('GET', `/api/exercises/${orgId}/${squatId}`, coach.token)
    expect(res.status).toBe(200)
    expect(((await res.json()) as Dto).slug).toBe('knaboj')
    const missing = await api('GET', `/api/exercises/${orgId}/00000000-0000-0000-0000-000000000000`, coach.token)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'not_found' })
    expect((await api('GET', `/api/exercises/${orgId}/not-a-uuid`, coach.token)).status).toBe(404)
  })

  it('PATCH: allow-listed fields only, slug stable, video_url set + cleared, no valid fields → 400', async () => {
    const res = await api('PATCH', `/api/exercises/${orgId}/${squatId}`, coach.token, {
      name: 'Knäböj med stång', name_en: 'Back squat', equipment: ['barbell', 'box'], video_url: null,
      slug: 'nope', org_id: '00000000-0000-0000-0000-000000000000', media: { image: { path: 'evil' } }, is_global: true, deleted_at: '2020-01-01', code: '1',
    })
    expect(res.status).toBe(200)
    const ex = (await res.json()) as Dto
    expect(ex.name).toBe('Knäböj med stång')
    expect(ex.name_en).toBe('Back squat')
    expect(ex.slug).toBe('knaboj')
    expect(ex.org_id).toBe(orgId)
    expect(ex.equipment).toEqual(['barbell', 'box'])
    expect(ex.video_url).toBeNull()
    expect(ex.media).toEqual({ image: null, video: null })
    expect(ex.code).toBeNull()
    const again = (await (await api('PATCH', `/api/exercises/${orgId}/${squatId}`, coach.token, { video_url: 'https://vimeo.com/1' })).json()) as Dto
    expect(again.video_url).toBe('https://vimeo.com/1')
    expect((await api('PATCH', `/api/exercises/${orgId}/${squatId}`, coach.token, { slug: 'x' })).status).toBe(400)
    expect(await (await api('PATCH', `/api/exercises/${orgId}/${squatId}`, coach.token, { slug: 'x' })).json()).toEqual({ error: 'no_valid_fields' })
    expect((await api('PATCH', `/api/exercises/${orgId}/${squatId}`, coach.token, { name: '' })).status).toBe(400)
    expect((await api('PATCH', `/api/exercises/${orgId}/${squatId}`, coach.token, { load_type: 'nope' })).status).toBe(400)
  })

  it('athlete: reads the catalog (list, one, media-urls) but every mutation is 403', async () => {
    expect((await api('GET', `/api/exercises/${orgId}`, athlete.token)).status).toBe(200)
    expect((await api('GET', `/api/exercises/${orgId}/${squatId}`, athlete.token)).status).toBe(200)
    expect((await api('GET', `/api/exercises/${orgId}/${squatId}/media-urls`, athlete.token)).status).toBe(200)
    const denied: Array<Promise<Response>> = [
      api('POST', `/api/exercises/${orgId}`, athlete.token, { name: 'Athlete lift' }),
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
    const up = await apiUpload(`/api/exercises/${orgId}/${squatId}/media/image`, coach.token, PNG_1X1, { 'Content-Type': 'application/octet-stream' })
    expect(up.status).toBe(200)
    const dto = (await up.json()) as Dto
    expect(dto.media.image).toEqual({ mime: 'image/png', size_bytes: PNG_1X1.byteLength })
    expect(dto.media.video).toBeNull()
    const objects1 = await listExerciseObjects(orgId, squatId)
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
    const objects2 = await listExerciseObjects(orgId, squatId)
    expect(objects2).toHaveLength(1)
    expect(objects2[0]).toMatch(/^image-[0-9a-f-]{36}\.jpg$/)
    // the DTO on GET carries the same media summary
    expect(((await (await api('GET', `/api/exercises/${orgId}/${squatId}`, owner.token)).json()) as Dto).media.image?.mime).toBe('image/jpeg')
  })

  it('media: video upload (mp4 / mov / webm accepted), image and video coexist', async () => {
    const mp4 = await apiUpload(`/api/exercises/${orgId}/${squatId}/media/video`, coach.token, MP4_STUB)
    expect(mp4.status).toBe(200)
    const dto = (await mp4.json()) as Dto
    expect(dto.media.video).toEqual({ mime: 'video/mp4', size_bytes: MP4_STUB.byteLength })
    expect(dto.media.image?.mime).toBe('image/jpeg')
    expect(((await (await apiUpload(`/api/exercises/${orgId}/${squatId}/media/video`, coach.token, MOV_STUB)).json()) as Dto).media.video?.mime).toBe('video/quicktime')
    expect(((await (await apiUpload(`/api/exercises/${orgId}/${squatId}/media/video`, coach.token, WEBM_STUB)).json()) as Dto).media.video?.mime).toBe('video/webm')
    const objects = await listExerciseObjects(orgId, squatId)
    expect(objects).toHaveLength(2)
    const urls = (await (await api('GET', `/api/exercises/${orgId}/${squatId}/media-urls`, owner.token)).json()) as { image: string | null; video: string | null }
    expect(urls.image).toMatch(/^http/)
    expect(urls.video).toMatch(/^http/)
  })

  it('media: refused — wrong kind for the bytes, svg/gif/heic/mkv, unknown kind, empty, oversize (413 by header and by body)', async () => {
    const r415 = [
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, owner.token, MP4_STUB, { 'Content-Type': 'image/png' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/video`, owner.token, PNG_1X1, { 'Content-Type': 'video/mp4' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, owner.token, SVG_TEXT, { 'Content-Type': 'image/svg+xml' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, owner.token, GIF_STUB, { 'Content-Type': 'image/gif' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, owner.token, HEIC_STUB, { 'Content-Type': 'image/heic' }),
      apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/video`, owner.token, MKV_STUB, { 'Content-Type': 'video/x-matroska' }),
    ]
    for (const p of r415) {
      const res = await p
      expect(res.status).toBe(415)
      expect(await res.json()).toEqual({ error: 'unsupported_media_type' })
    }
    expect((await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/gif`, owner.token, PNG_1X1)).status).toBe(400)
    expect((await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, owner.token, new Uint8Array(0))).status).toBe(400)
    // 8 MB + 1 image → 413 (a real body over the cap)
    const big = new Uint8Array(8 * 1024 * 1024 + 1)
    big.set(PNG_1X1, 0)
    const tooBig = await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, owner.token, big)
    expect(tooBig.status).toBe(413)
    expect(await tooBig.json()).toEqual({ error: 'payload_too_large' })
    // nothing was stored for squat2
    expect(await listExerciseObjects(orgId, squat2Id)).toEqual([])
    expect(((await (await api('GET', `/api/exercises/${orgId}/${squat2Id}`, owner.token)).json()) as Dto).media).toEqual({ image: null, video: null })
  })

  it('media: DELETE removes the key + object; idempotent; the other kind survives', async () => {
    const res = await api('DELETE', `/api/exercises/${orgId}/${squatId}/media/image`, owner.token)
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    expect(dto.media.image).toBeNull()
    expect(dto.media.video?.mime).toBe('video/webm')
    const objects = await listExerciseObjects(orgId, squatId)
    expect(objects).toHaveLength(1)
    expect(objects[0]).toMatch(/^video-/)
    expect((await api('DELETE', `/api/exercises/${orgId}/${squatId}/media/image`, owner.token)).status).toBe(200)
    expect((await api('DELETE', `/api/exercises/${orgId}/${squatId}/media/gif`, owner.token)).status).toBe(400)
    const urls = (await (await api('GET', `/api/exercises/${orgId}/${squatId}/media-urls`, owner.token)).json()) as { image: string | null; video: string | null }
    expect(urls.image).toBeNull()
    expect(urls.video).toMatch(/^http/)
  })

  it('DELETE soft-deletes: 204, then uniform 404 on every verb, gone from the list, row + media kept', async () => {
    expect((await api('DELETE', `/api/exercises/${orgId}/${squat2Id}`, coach.token)).status).toBe(204)
    expect((await api('GET', `/api/exercises/${orgId}/${squat2Id}`, owner.token)).status).toBe(404)
    expect((await api('PATCH', `/api/exercises/${orgId}/${squat2Id}`, owner.token, { name: 'zombie' })).status).toBe(404)
    expect((await api('DELETE', `/api/exercises/${orgId}/${squat2Id}`, owner.token)).status).toBe(404)
    expect((await api('GET', `/api/exercises/${orgId}/${squat2Id}/media-urls`, owner.token)).status).toBe(404)
    expect((await apiUpload(`/api/exercises/${orgId}/${squat2Id}/media/image`, owner.token, PNG_1X1)).status).toBe(404)
    const list = (await (await api('GET', `/api/exercises/${orgId}`, owner.token)).json()) as Dto[]
    expect(list.find((e) => e.id === squat2Id)).toBeUndefined()
    const { data } = await admin.from('exercises').select('deleted_at, slug').eq('id', squat2Id).single()
    expect(data?.deleted_at).toBeTruthy()
    // the slug stays taken (a re-created "Knäböj" gets a fresh suffix, no collision with the tombstone)
    const re = (await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: 'Knäböj' })).json()) as Dto
    expect(re.slug).toMatch(/^knaboj-[0-9a-f]{4}$/)
  })
})
