import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const json = async <T>(r: Response) => (await r.json()) as T
type Content = { stats: { sessions_completed: number } | null; abilities: { metrics: Record<string, { value: number } | null> } | null; sessions_shared: boolean } | null
type Profile = { can_see: boolean; content: Content }

/**
 * What a person shares, item by item (the owner's list 2026-12-16 §7): body weight private by
 * default and then indistinguishable from never entered; abilities and statistics to followers;
 * sessions private until shared — then a follower reads them set by set, never the secret note.
 * "public" lets anybody signed in see the item.
 */
describe('sharing, item by item', () => {
  let alva: TestUser, bo: TestUser, cia: TestUser
  let orgId: string, sessionId: string
  const orgs: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)
  const profile = async (viewer: TestUser) => json<Profile>(await api('GET', `/api/social/people/${alva.id}`, viewer.token))

  beforeAll(async () => {
    ;[alva, bo, cia] = await Promise.all([createTestUser('sh-alva'), createTestUser('sh-bo'), createTestUser('sh-cia')])
    orgId = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', alva.token))).org.id
    orgs.push(orgId)
    await api('PUT', `/api/abilities/${orgId}/metrics/body_weight_kg`, alva.token, { value: 72 })
    await api('PUT', `/api/abilities/${orgId}/metrics/max_hr_bpm`, alva.token, { value: 190 })
    const ex = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, alva.token, { name: `Marklyft sh ${stamp}`, load_type: 'weight' }))).id
    const w = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, alva.token, { name: 'Rygg', rows: [{ exercise_id: ex, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }] } }] }))).id
    sessionId = (await json<{ id: string }>(await api('POST', `/api/sessions/${orgId}`, alva.token, { workout_id: w }))).id
    await api('PUT', `/api/sessions/${orgId}/${sessionId}/rows/0/sets/1`, alva.token, {})
    await api('POST', `/api/sessions/${orgId}/${sessionId}/complete`, alva.token, { athlete_notes: 'hemligt', rpe_session: 7 })
    // bo follows alva (accepted); cia does not
    await api('POST', `/api/social/people/${alva.id}/follow`, bo.token)
    expect((await api('POST', `/api/social/followers/${bo.id}/accept`, alva.token)).status).toBe(200)
  })
  afterAll(async () => {
    for (const id of orgs) await deleteOrg(id)
    await Promise.all([alva, bo, cia].map((u) => deleteTestUser(u.id)))
  })

  it('the defaults: followers see statistics and abilities without the body weight; others nothing; sessions private', async () => {
    const own = await json<{ sharing: Record<string, string> }>(await api('GET', '/api/user/profile', alva.token))
    expect(own.sharing).toEqual({ body_weight: 'private', abilities: 'followers', stats: 'followers', sessions: 'private' })
    const b = await profile(bo)
    expect(b.content?.stats?.sessions_completed).toBe(1)
    expect(b.content?.abilities?.metrics.max_hr_bpm?.value).toBe(190)
    expect(b.content?.abilities?.metrics.body_weight_kg).toBeNull()
    expect(b.content?.sessions_shared).toBe(false)
    expect((await profile(cia)).content).toBeNull()
    expect((await api('GET', `/api/social/people/${alva.id}/sessions`, bo.token)).status).toBe(404)
  })

  it('sharing sessions with followers: set by set, never the note; a stranger still sees nothing', async () => {
    const patched = await api('PATCH', '/api/user/profile', alva.token, { sharing: { sessions: 'followers' } })
    expect(patched.status).toBe(200)
    expect((await json<{ sharing: Record<string, string> }>(patched)).sharing).toMatchObject({ sessions: 'followers', abilities: 'followers', body_weight: 'private' })
    const list = await json<Array<{ id: string; athlete_notes: string | null }>>(await api('GET', `/api/social/people/${alva.id}/sessions`, bo.token))
    expect(list.map((s) => s.id)).toEqual([sessionId])
    expect(list[0]!.athlete_notes).toBeNull()
    const one = await json<{ athlete_notes: string | null; rpe_session: number; logs: unknown[] }>(await api('GET', `/api/social/people/${alva.id}/sessions/${sessionId}`, bo.token))
    expect(one).toMatchObject({ athlete_notes: null, rpe_session: 7 })
    expect(one.logs).toHaveLength(1)
    expect((await api('GET', `/api/social/people/${alva.id}/sessions/${sessionId}`, cia.token)).status).toBe(404)
  })

  it('public: anybody signed in sees that item, and only that one', async () => {
    await api('PATCH', '/api/user/profile', alva.token, { sharing: { abilities: 'public', body_weight: 'public' } })
    const c = await profile(cia)
    expect(c.can_see).toBe(false)
    expect(c.content?.abilities?.metrics.body_weight_kg?.value).toBe(72)
    expect(c.content?.stats).toBeNull()
    expect(c.content?.sessions_shared).toBe(false)
  })

  it('refuses a level or an item that does not exist', async () => {
    expect((await api('PATCH', '/api/user/profile', alva.token, { sharing: { sessions: 'everyone' } })).status).toBe(400)
    expect((await api('PATCH', '/api/user/profile', alva.token, { sharing: { email: 'public' } })).status).toBe(400)
  })
})
