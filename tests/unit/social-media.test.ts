import { describe, it, expect } from 'vitest'
import { mediaPaths, parseMediaUpload, postMediaPath, POST_MEDIA_MAX, toPostMediaDto, type PostMediaRecord } from '../../server/social/media'
import { normalizeDescription, normalizeMediaList, POST_LIMITS } from '../../server/social/post'

const U = '11111111-1111-4111-8111-111111111111'
const P = '22222222-2222-4222-8222-222222222222'

/** server/social — the pure parts of posts + media (spec 2026-11-26 §5.4, §8.3). */
describe('social: post media + post rules', () => {
  it('normalizeMediaList: the media of an edit — distinct uuids (lower-cased), at most POST_MEDIA_MAX', () => {
    expect(normalizeMediaList([])).toEqual({ ok: true, value: [] })
    expect(normalizeMediaList([U.toUpperCase(), P])).toEqual({ ok: true, value: [U, P] })
    for (const bad of [null, 'x', [1], ['nope'], [U, U.toUpperCase()]]) expect(normalizeMediaList(bad)).toEqual({ ok: false, status: 400, error: 'invalid_media' })
    const many = Array.from({ length: POST_MEDIA_MAX + 1 }, () => crypto.randomUUID())
    expect(normalizeMediaList(many)).toEqual({ ok: false, status: 409, error: 'media_limit_reached' })
    expect(normalizeMediaList(many.slice(1))).toMatchObject({ ok: true })
  })

  it('parseMediaUpload: kind required, exercise_id a uuid when given, the declared length capped per kind', () => {
    expect(parseMediaUpload('image', undefined, '100')).toEqual({ ok: true, kind: 'image', exerciseId: null })
    expect(parseMediaUpload('video', U, undefined)).toEqual({ ok: true, kind: 'video', exerciseId: U })
    expect(parseMediaUpload('video', '', undefined)).toEqual({ ok: true, kind: 'video', exerciseId: null })
    expect(parseMediaUpload(undefined, undefined, undefined)).toEqual({ ok: false, status: 400, error: 'invalid_kind' })
    expect(parseMediaUpload('gif', undefined, undefined)).toEqual({ ok: false, status: 400, error: 'invalid_kind' })
    expect(parseMediaUpload('image', 'nope', undefined)).toEqual({ ok: false, status: 400, error: 'invalid_exercise' })
    expect(parseMediaUpload('image', undefined, String(9 * 1024 * 1024))).toEqual({ ok: false, status: 413, error: 'payload_too_large' })
    expect(parseMediaUpload('video', undefined, String(49 * 1024 * 1024))).toMatchObject({ ok: true })
    expect(parseMediaUpload('video', undefined, String(51 * 1024 * 1024))).toEqual({ ok: false, status: 413, error: 'payload_too_large' })
    expect(POST_MEDIA_MAX).toBe(10)
  })

  it('object paths live under the author and the post, a new uuid every time', () => {
    const a = postMediaPath(U, P, 'jpg')
    expect(a).toMatch(new RegExp(`^users/${U}/posts/${P}/[0-9a-f-]{36}\\.jpg$`))
    expect(postMediaPath(U, P, 'jpg', '-poster')).toMatch(/-poster\.jpg$/)
    expect(postMediaPath(U, P, 'jpg')).not.toBe(a)
  })

  it('mediaPaths: every object a delete removes — the files and the posters', () => {
    expect(mediaPaths([
      { object: { path: 'a.mp4', mime: 'video/mp4', size_bytes: 1 }, poster: { path: 'a.jpg', mime: 'image/jpeg', size_bytes: 1 } },
      { object: { path: 'b.jpg', mime: 'image/jpeg', size_bytes: 1 }, poster: null },
    ])).toEqual(['a.mp4', 'a.jpg', 'b.jpg'])
  })

  it('the DTO never carries the Storage path — signed URLs, null when a path did not sign', () => {
    const row: PostMediaRecord = {
      id: 'm1', post_id: P, author_id: U, exercise_id: null, kind: 'video',
      object: { path: 'users/x/a.mp4', mime: 'video/mp4', size_bytes: 10 }, poster: { path: 'users/x/a-poster.jpg', mime: 'image/jpeg', size_bytes: 2 },
      position: 0, created_at: '2026-11-26T10:00:00Z',
    }
    const dto = toPostMediaDto(row, new Map([['users/x/a.mp4', 'https://signed/a']]))
    expect(dto).toEqual({ id: 'm1', post_id: P, exercise_id: null, kind: 'video', mime: 'video/mp4', size_bytes: 10, position: 0, url: 'https://signed/a', poster_url: null, width: null, height: null, created_at: '2026-11-26T10:00:00Z' })
    expect(JSON.stringify(dto)).not.toContain('users/x')
  })

  it('the DTO carries the pixel size the feed frames by — an image\'s own, a video\'s poster\'s', () => {
    const base = { post_id: P, author_id: U, exercise_id: null, position: 0, created_at: '2026-11-26T10:00:00Z' }
    const image: PostMediaRecord = { ...base, id: 'i', kind: 'image', object: { path: 'p.jpg', mime: 'image/jpeg', size_bytes: 9, width: 1600, height: 900 }, poster: null }
    expect(toPostMediaDto(image, new Map())).toMatchObject({ width: 1600, height: 900 })
    const video: PostMediaRecord = { ...base, id: 'v', kind: 'video', object: { path: 'v.mp4', mime: 'video/mp4', size_bytes: 9 }, poster: { path: 'v.jpg', mime: 'image/jpeg', size_bytes: 2, width: 720, height: 1280 } }
    expect(toPostMediaDto(video, new Map())).toMatchObject({ width: 720, height: 1280 })
  })

  it('normalizeDescription: a string ≤ 2000, trimmed; empty / null → null; anything else refused', () => {
    expect(POST_LIMITS.descriptionMax).toBe(2000)
    expect(normalizeDescription(undefined)).toEqual({ ok: true, value: null })
    expect(normalizeDescription(null)).toEqual({ ok: true, value: null })
    expect(normalizeDescription('  ')).toEqual({ ok: true, value: null })
    expect(normalizeDescription(' Tungt! ')).toEqual({ ok: true, value: 'Tungt!' })
    expect(normalizeDescription('x'.repeat(2000))).toMatchObject({ ok: true })
    expect(normalizeDescription('x'.repeat(2001))).toEqual({ ok: false, error: 'invalid_description' })
    expect(normalizeDescription(['a'])).toEqual({ ok: false, error: 'invalid_description' })
  })
})
