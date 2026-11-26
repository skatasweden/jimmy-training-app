import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, apiUpload, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { PNG_1X1, SVG_TEXT } from '../helpers/media'

interface Person { id: string; display_name: string; avatar_url: string | null; bio: string | null }
interface PersonResult extends Person { following: 'none' | 'pending' | 'accepted' }
interface Profile {
  person: Person
  is_self: boolean
  following: 'none' | 'pending' | 'accepted'
  follows_you: 'none' | 'pending' | 'accepted'
  can_see: boolean
  content: { stats: { followers: number; following: number; sessions_completed: number; sessions_last_30_days: number } } | null
}
interface OwnProfile { id: string; display_name: string; bio: string | null; avatar_url: string | null }
interface Notifications {
  requests: Array<{ person: Person; requested_at: string }>
  items: Array<{ id: string; kind: string; actor: Person; post_id: string | null; read_at: string | null }>
  unread: number
}

const json = async <T,>(res: Response) => (await res.json()) as T

async function spaceOf(user: TestUser): Promise<string> {
  return (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))).org.id
}

async function purgeAvatars(userId: string): Promise<void> {
  const bucket = admin.storage.from('social')
  const { data } = await bucket.list(`users/${userId}/avatar`)
  const paths = (data ?? []).map((f) => `users/${userId}/avatar/${f.name}`)
  if (paths.length > 0) await bucket.remove(paths)
}

/**
 * Social part 3 (spec 2026-11-26 §5.2, §5.3): profiles (bio, picture), people search, one-way
 * follow requests that the other person accepts, notifications — the app routes and /api/v1, the
 * same engines. THE rule: a person who has not accepted you shows nothing but who they are.
 */
describe('social: profiles, people search, follows, notifications', () => {
  const stamp = crypto.randomUUID().slice(0, 6)
  let alva: TestUser, bo: TestUser, cleo: TestUser
  let alvaSpace: string, boSpace: string, cleoSpace: string

  beforeAll(async () => {
    ;[alva, bo, cleo] = await Promise.all([
      createTestUser('soc-alva', `Alva Social ${stamp}`),
      createTestUser('soc-bo', `Bo Social ${stamp}`),
      createTestUser('soc-cleo', `Cleo Social ${stamp}`),
    ])
    ;[alvaSpace, boSpace, cleoSpace] = await Promise.all([spaceOf(alva), spaceOf(bo), spaceOf(cleo)])
  })
  afterAll(async () => {
    await Promise.all([alva, bo, cleo].map((u) => purgeAvatars(u.id)))
    for (const s of [alvaSpace, boSpace, cleoSpace]) await deleteOrg(s)
    await Promise.all([alva, bo, cleo].map((u) => deleteTestUser(u.id)))
  })

  const profileOf = (viewer: TestUser, who: TestUser) => api('GET', `/api/social/people/${who.id}`, viewer.token)

  it('PATCH /api/user/profile sets and clears the bio (≤ 160); a longer one is 400', async () => {
    const set = await api('PATCH', '/api/user/profile', bo.token, { bio: '  Skidåkare från Åre  ' })
    expect(set.status).toBe(200)
    expect((await json<OwnProfile>(set)).bio).toBe('Skidåkare från Åre')
    expect((await api('PATCH', '/api/user/profile', bo.token, { bio: 'x'.repeat(161) })).status).toBe(400)
    expect((await api('PATCH', '/api/user/profile', bo.token, { bio: 42 })).status).toBe(400)
    const own = await json<OwnProfile>(await api('GET', '/api/user/profile', bo.token))
    expect(own.bio).toBe('Skidåkare från Åre')
    expect(own).not.toHaveProperty('avatar')
  })

  it('PUT /api/user/profile/avatar stores the picture (signed URL, never the path); an SVG is 415; DELETE removes it', async () => {
    const put = await apiUpload('/api/user/profile/avatar', bo.token, PNG_1X1, { 'Content-Type': 'image/png' })
    expect(put.status).toBe(200)
    const p = await json<OwnProfile>(put)
    expect(p.avatar_url).toMatch(/\/storage\/v1\/object\/sign\/social\/users\//)
    expect((await apiUpload('/api/user/profile/avatar', bo.token, SVG_TEXT, { 'Content-Type': 'image/svg+xml' })).status).toBe(415)
    // a 4K picture (its header says 3840 × 2160) is refused — every 40 px circle in the feed would load it
    const big = PNG_1X1.slice()
    new DataView(big.buffer).setUint32(16, 3840)
    new DataView(big.buffer).setUint32(20, 2160)
    const tooBig = await apiUpload('/api/user/profile/avatar', bo.token, big, { 'Content-Type': 'image/png' })
    expect(tooBig.status).toBe(413)
    expect((await json<{ error: string }>(tooBig)).error).toBe('avatar_too_large')
    // replace: the old object goes
    await apiUpload('/api/user/profile/avatar', bo.token, PNG_1X1, { 'Content-Type': 'image/png' })
    const { data: files } = await admin.storage.from('social').list(`users/${bo.id}/avatar`)
    expect(files ?? []).toHaveLength(1)
    const del = await api('DELETE', '/api/user/profile/avatar', cleo.token)
    expect(del.status).toBe(200)
    expect((await json<OwnProfile>(del)).avatar_url).toBeNull()
  })

  it('GET /api/social/people: by name, case-insensitive, never yourself; under 2 characters is 400', async () => {
    const res = await api('GET', `/api/social/people?q=${encodeURIComponent(`social ${stamp}`)}`, alva.token)
    expect(res.status).toBe(200)
    const people = await json<PersonResult[]>(res)
    const ids = people.map((p) => p.id)
    expect(ids).toContain(bo.id)
    expect(ids).toContain(cleo.id)
    expect(ids).not.toContain(alva.id)
    const boHit = people.find((p) => p.id === bo.id)!
    expect(boHit).toMatchObject({ display_name: `Bo Social ${stamp}`, bio: 'Skidåkare från Åre', following: 'none' })
    expect(boHit.avatar_url).toMatch(/sign\/social/)
    // the same picture keeps the same URL between reads, so the browser cache hits
    const again = await json<PersonResult[]>(await api('GET', `/api/social/people?q=${encodeURIComponent(`social ${stamp}`)}`, alva.token))
    expect(again.find((p) => p.id === bo.id)!.avatar_url).toBe(boHit.avatar_url)
    expect(Object.keys(boHit).sort()).toEqual(['avatar_url', 'bio', 'display_name', 'following', 'id'])
    expect((await api('GET', '/api/social/people?q=a', alva.token)).status).toBe(400)
    // LIKE wildcards are dropped, never "match everything"
    expect((await api('GET', '/api/social/people?q=%25%25%25', alva.token)).status).toBe(400)
  })

  it('THE rule: before a request is accepted the profile shows who they are and nothing else', async () => {
    const before = await json<Profile>(await profileOf(alva, bo))
    expect(before).toMatchObject({ is_self: false, following: 'none', follows_you: 'none', can_see: false, content: null })
    expect(before.person).toMatchObject({ id: bo.id, display_name: `Bo Social ${stamp}`, bio: 'Skidåkare från Åre' })

    const req = await api('POST', `/api/social/people/${bo.id}/follow`, alva.token)
    expect(req.status).toBe(201)
    expect(await json<{ following: string }>(req)).toEqual({ following: 'pending' })
    // asking again is the same state, not a second request
    const again = await api('POST', `/api/social/people/${bo.id}/follow`, alva.token)
    expect(again.status).toBe(200)
    expect(await json<{ following: string }>(again)).toEqual({ following: 'pending' })

    const pending = await json<Profile>(await profileOf(alva, bo))
    expect(pending).toMatchObject({ following: 'pending', can_see: false, content: null })
  })

  it('you cannot follow yourself; an unknown person is 404', async () => {
    expect((await api('POST', `/api/social/people/${alva.id}/follow`, alva.token)).status).toBe(400)
    expect((await api('POST', `/api/social/people/${crypto.randomUUID()}/follow`, alva.token)).status).toBe(404)
    expect((await api('GET', '/api/social/people/not-a-uuid', alva.token)).status).toBe(404)
  })

  it('the request reaches Bo: on top of his notifications, counted as unread; his view of Alva says she asked', async () => {
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', bo.token))
    expect(n.requests.map((r) => r.person.id)).toEqual([alva.id])
    expect(n.items).toEqual([])
    expect(n.unread).toBe(1)
    expect(await json<{ unread: number }>(await api('GET', '/api/social/notifications/unread', bo.token))).toEqual({ unread: 1 })
    expect(await json<Profile>(await profileOf(bo, alva))).toMatchObject({ following: 'none', follows_you: 'pending', can_see: false })
    const followers = await json<Array<{ person: Person; status: string }>>(await api('GET', '/api/social/followers?status=pending', bo.token))
    expect(followers.map((f) => [f.person.id, f.status])).toEqual([[alva.id, 'pending']])
  })

  it('decline: the request and its notification are gone; Alva can ask again', async () => {
    expect((await api('POST', `/api/social/followers/${alva.id}/decline`, bo.token)).status).toBe(200)
    expect((await api('POST', `/api/social/followers/${alva.id}/decline`, bo.token)).status).toBe(404)
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', bo.token))
    expect(n.requests).toEqual([])
    expect(n.unread).toBe(0)
    expect((await json<Profile>(await profileOf(alva, bo))).following).toBe('none')
    expect((await api('POST', `/api/social/people/${bo.id}/follow`, alva.token)).status).toBe(201)
  })

  it('accept: Alva sees Bo\'s content and is told; one way only — Bo still sees nothing of Alva', async () => {
    expect((await api('POST', `/api/social/followers/${alva.id}/accept`, bo.token)).status).toBe(200)
    expect((await api('POST', `/api/social/followers/${alva.id}/accept`, bo.token)).status).toBe(404)

    const after = await json<Profile>(await profileOf(alva, bo))
    expect(after).toMatchObject({ following: 'accepted', can_see: true })
    expect(after.content!.stats).toEqual({ followers: 1, following: 0, sessions_completed: 0, sessions_last_30_days: 0, total_time_s: 0, total_kg: 0 })

    const bosRequests = await json<Notifications>(await api('GET', '/api/social/notifications', bo.token))
    expect(bosRequests.requests).toEqual([])

    const alvas = await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))
    expect(alvas.items.map((i) => [i.kind, i.actor.id])).toEqual([['follow_accepted', bo.id]])
    expect(alvas.unread).toBe(1)

    const reverse = await json<Profile>(await profileOf(bo, alva))
    expect(reverse).toMatchObject({ following: 'none', follows_you: 'accepted', can_see: false, content: null })

    const following = await json<Array<{ person: Person; status: string }>>(await api('GET', '/api/social/following', alva.token))
    expect(following.map((f) => [f.person.id, f.status])).toEqual([[bo.id, 'accepted']])
  })

  it('POST /notifications/read marks everything read', async () => {
    const r = await api('POST', '/api/social/notifications/read', alva.token)
    expect(await json<{ marked: number; unread: number }>(r)).toEqual({ marked: 1, unread: 0 })
    expect(await json<{ unread: number }>(await api('GET', '/api/social/notifications/unread', alva.token))).toEqual({ unread: 0 })
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))
    expect(n.items[0]!.read_at).not.toBeNull()
  })

  it('your own profile always shows its content', async () => {
    const self = await json<Profile>(await profileOf(bo, bo))
    expect(self).toMatchObject({ is_self: true, can_see: true, following: 'none' })
    expect(self.content!.stats.followers).toBe(1)
  })

  it('remove follower: Alva sees nothing of Bo again; unfollow is idempotent', async () => {
    expect((await api('DELETE', `/api/social/followers/${alva.id}`, bo.token)).status).toBe(200)
    expect(await json<Profile>(await profileOf(alva, bo))).toMatchObject({ following: 'none', can_see: false, content: null })
    // the "accepted" notification went with the follow
    expect((await json<Notifications>(await api('GET', '/api/social/notifications', alva.token))).items).toEqual([])
    expect((await api('DELETE', `/api/social/people/${bo.id}/follow`, alva.token)).status).toBe(200)
  })

  it('cancel a request: the pending row and Bo\'s notification go', async () => {
    await api('POST', `/api/social/people/${bo.id}/follow`, alva.token)
    expect((await json<Notifications>(await api('GET', '/api/social/notifications', bo.token))).requests).toHaveLength(1)
    expect((await api('DELETE', `/api/social/people/${bo.id}/follow`, alva.token)).status).toBe(200)
    const n = await json<Notifications>(await api('GET', '/api/social/notifications', bo.token))
    expect(n.requests).toEqual([])
    expect(n.unread).toBe(0)
  })

  it('an inactive account cannot be found, opened or followed', async () => {
    await admin.from('user_profiles').update({ is_active: false }).eq('id', cleo.id)
    try {
      const people = await json<PersonResult[]>(await api('GET', `/api/social/people?q=${encodeURIComponent(`Cleo Social ${stamp}`)}`, alva.token))
      expect(people).toEqual([])
      expect((await profileOf(alva, cleo)).status).toBe(404)
      expect((await api('POST', `/api/social/people/${cleo.id}/follow`, alva.token)).status).toBe(404)
    } finally {
      await admin.from('user_profiles').update({ is_active: true }).eq('id', cleo.id)
    }
  })

  it('the database refuses a self-follow and a second row for the same pair', async () => {
    expect((await admin.from('follows').insert({ follower_id: alva.id, followee_id: alva.id })).error).not.toBeNull()
    await admin.from('follows').insert({ follower_id: cleo.id, followee_id: alva.id })
    expect((await admin.from('follows').insert({ follower_id: cleo.id, followee_id: alva.id })).error).not.toBeNull()
    await admin.from('follows').delete().eq('follower_id', cleo.id)
  })

  it('every /api/social route needs a person', async () => {
    expect((await api('GET', '/api/social/people?q=abc', null)).status).toBe(401)
    expect((await api('GET', '/api/social/notifications', null)).status).toBe(401)
  })

  it('the GDPR export lists the follows (both directions) and the notifications', async () => {
    await api('POST', `/api/social/people/${bo.id}/follow`, alva.token)
    expect((await apiUpload('/api/user/profile/avatar', bo.token, PNG_1X1, { 'Content-Type': 'image/png' })).status).toBe(200)
    const res = await api('GET', '/api/user/gdpr-export', bo.token)
    const body = await json<{ profile: { bio: string | null; avatar_mime: string | null; avatar_size_bytes: number | null }; follows: Array<{ direction: string; other_display_name: string; status: string }>; notifications: Array<{ kind: string; actor_display_name: string }> }>(res)
    expect(body.profile.bio).toBe('Skidåkare från Åre')
    // the profile picture as metadata — its type and size, never the Storage path
    expect(body.profile.avatar_mime).toBe('image/png')
    expect(body.profile.avatar_size_bytes).toBe(PNG_1X1.byteLength)
    expect(JSON.stringify(body.profile)).not.toContain(`users/${bo.id}`)
    expect((await api('DELETE', '/api/user/profile/avatar', bo.token)).status).toBe(200)
    expect(body.follows).toEqual([expect.objectContaining({ direction: 'follows_you', other_display_name: `Alva Social ${stamp}`, status: 'pending' })])
    expect(body.notifications).toEqual([expect.objectContaining({ kind: 'follow_request', actor_display_name: `Alva Social ${stamp}` })])
    await api('DELETE', `/api/social/people/${bo.id}/follow`, alva.token)
  })

  // ── /api/v1 1.7.0 — the same engines with a key ──
  describe('/api/v1', () => {
    let alvaKey: string, boKey: string
    const v1 = (key: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown) =>
      SELF.fetch(`http://app.local/api/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })

    beforeAll(async () => {
      alvaKey = (await json<{ key: string }>(await api('POST', `/api/api-keys/${alvaSpace}`, alva.token, { label: 'social', scopes: ['read', 'write'] }))).key
      boKey = (await json<{ key: string }>(await api('POST', `/api/api-keys/${boSpace}`, bo.token, { label: 'social', scopes: ['sessions:read', 'sessions:write'] }))).key
    })

    it('GET/PATCH /profile through the same engine', async () => {
      const patched = await v1(alvaKey, 'PATCH', '/profile', { bio: 'Via API' })
      expect(patched.status).toBe(200)
      expect((await json<{ data: OwnProfile }>(patched)).data.bio).toBe('Via API')
      expect((await json<{ data: OwnProfile }>(await v1(alvaKey, 'GET', '/profile'))).data).toMatchObject({ id: alva.id, bio: 'Via API' })
      const bad = await v1(alvaKey, 'PATCH', '/profile', { bio: 'x'.repeat(200) })
      expect(bad.status).toBe(400)
      expect((await json<{ code: string; details: { reason: string } }>(bad)).details.reason).toBe('invalid_bio')
    })

    it('search → follow → Bo answers from his notifications → Alva sees the content', async () => {
      const found = await json<{ data: PersonResult[] }>(await v1(alvaKey, 'GET', `/people?q=${encodeURIComponent(`Bo Social ${stamp}`)}`))
      expect(found.data.map((p) => p.id)).toEqual([bo.id])

      const locked = await json<{ data: Profile }>(await v1(alvaKey, 'GET', `/people/${bo.id}`))
      expect(locked.data).toMatchObject({ can_see: false, content: null })

      const req = await v1(alvaKey, 'POST', `/people/${bo.id}/follow`)
      expect(req.status).toBe(201)
      expect((await json<{ data: { following: string } }>(req)).data.following).toBe('pending')

      const n = await json<{ data: Notifications }>(await v1(boKey, 'GET', '/notifications'))
      expect(n.data.requests.map((r) => r.person.id)).toEqual([alva.id])
      expect((await json<{ data: { unread: number } }>(await v1(boKey, 'GET', '/notifications/unread'))).data.unread).toBe(1)

      const acc = await v1(boKey, 'POST', `/followers/${alva.id}/accept`)
      expect(acc.status).toBe(200)
      expect((await json<{ data: { follows_you: string } }>(acc)).data.follows_you).toBe('accepted')

      const open = await json<{ data: Profile }>(await v1(alvaKey, 'GET', `/people/${bo.id}`))
      expect(open.data).toMatchObject({ can_see: true, following: 'accepted' })
      expect(open.data.content).not.toBeNull()

      const list = await json<{ data: Array<{ person: Person }>; pagination: { has_more: boolean } }>(await v1(boKey, 'GET', '/followers?status=accepted'))
      expect(list.data.map((f) => f.person.id)).toEqual([alva.id])

      expect((await json<{ data: { unread: number } }>(await v1(alvaKey, 'POST', '/notifications/read'))).data.unread).toBe(0)
      expect((await v1(boKey, 'DELETE', `/followers/${alva.id}`)).status).toBe(200)
      expect((await json<{ data: Profile }>(await v1(alvaKey, 'GET', `/people/${bo.id}`))).data.can_see).toBe(false)
    })

    it('errors in the envelope: unknown person 404, self-follow 400, bad status filter 400, decline without a request 404', async () => {
      expect((await v1(alvaKey, 'GET', `/people/${crypto.randomUUID()}`)).status).toBe(404)
      const self = await v1(alvaKey, 'POST', `/people/${alva.id}/follow`)
      expect(self.status).toBe(400)
      expect((await json<{ details: { reason: string } }>(self)).details.reason).toBe('cannot_follow_self')
      expect((await v1(alvaKey, 'GET', '/followers?status=maybe')).status).toBe(400)
      expect((await v1(boKey, 'POST', `/followers/${cleo.id}/decline`)).status).toBe(404)
      expect((await v1(alvaKey, 'GET', '/people?q=x')).status).toBe(400)
    })

    it('a key without the sessions scope is refused', async () => {
      const readOnly = (await json<{ key: string }>(await api('POST', `/api/api-keys/${alvaSpace}`, alva.token, { label: 'ro', scopes: ['programs:read'] }))).key
      expect((await v1(readOnly, 'GET', '/notifications')).status).toBe(403)
    })
  })
})
