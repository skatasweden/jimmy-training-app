import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface Rating { average: number | null; count: number }
interface Review { id: string; rating: number; body: string | null; author: { id: string; display_name: string; avatar_url: string | null } }
interface Reviews { rating: Rating; mine: Review | null; can_review: boolean; reason: string | null; items: Review[]; has_more: boolean }
interface Summary { id: string; name: string; category: string | null; rating: Rating; creator: { org_id: string; user_id: string | null; name: string; avatar_url: string | null } }

const json = async <T,>(res: Response) => (await res.json()) as T

async function v1(method: 'GET' | 'PUT' | 'DELETE', path: string, key: string, body?: unknown): Promise<Response> {
  const h: Record<string, string> = { Authorization: `Bearer ${key}` }
  if (body !== undefined) h['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
}

/**
 * The program feed (spec 2026-11-27): reviews of public programs (one per person, only from people
 * who follow or have followed it, never your own), the rating on every program, the friends scope,
 * the rating sort, the categories, and the content of your own programs.
 */
describe('program reviews + the program feed', () => {
  let creator: TestUser, follower: TestUser, stranger: TestUser
  let creatorSpace: string, followerSpace: string, strangerSpace: string
  let workoutId: string, programA: string, programB: string, programC: string, privateId: string
  let copyA: string, assignmentA: string
  const stamp = crypto.randomUUID().slice(0, 6)

  const spaceOf = async (u: TestUser) => (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', u.token))).org.id
  const list = async (u: TestUser, query: string) => {
    const res = await api('GET', `/api/explore/programs?q=${stamp}${query}`, u.token)
    expect(res.status).toBe(200)
    return json<Summary[]>(res)
  }

  beforeAll(async () => {
    ;[creator, follower, stranger] = await Promise.all([
      createTestUser('rv-creator', 'Coach Cia'),
      createTestUser('rv-follower', 'Följaren Fia'),
      createTestUser('rv-stranger', 'Främlingen Frans'),
    ])
    ;[creatorSpace, followerSpace, strangerSpace] = await Promise.all([spaceOf(creator), spaceOf(follower), spaceOf(stranger)])
    const ex = await json<{ id: string }>(await api('POST', `/api/exercises/${creatorSpace}`, creator.token, { name: `Marklyft ${stamp}` }))
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${creatorSpace}`, creator.token, {
      name: `Ryggpass ${stamp}`, est_duration_min: 30,
      rows: [{ exercise_id: ex.id, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }] } }],
    }))).id
    const make = async (name: string, category: string | null, publish: boolean) => {
      const p = await json<{ id: string }>(await api('POST', `/api/programs/${creatorSpace}`, creator.token, { name: `${name} ${stamp}`, category, days: [{ workout_id: workoutId }] }))
      if (publish) expect((await api('PATCH', `/api/programs/${creatorSpace}/${p.id}`, creator.token, { visibility: 'public' })).status).toBe(200)
      return p.id
    }
    programA = await make('Alfa', 'Skidor', true)
    programB = await make('Beta', 'Skidor', true)
    programC = await make('Gamma', 'Simning', true)
    privateId = await make('Hemlig', null, false)
  })
  afterAll(async () => {
    for (const id of [followerSpace, strangerSpace, creatorSpace]) await deleteOrg(id)
    await Promise.all([creator, follower, stranger].map((u) => deleteTestUser(u.id)))
  })

  it('a program carries its rating and its maker (the person, with user id)', async () => {
    const hit = (await list(stranger, '')).find((p) => p.id === programA)!
    expect(hit.rating).toEqual({ average: null, count: 0 })
    expect(hit.creator.user_id).toBe(creator.id)
    expect(hit.creator.name).toBe('Coach Cia')
    expect(hit.creator.org_id).toBe(creatorSpace)
  })

  it('only somebody who follows (or followed) it may review — never the maker', async () => {
    const asStranger = await json<Reviews>(await api('GET', `/api/explore/programs/${programA}/reviews`, stranger.token))
    expect(asStranger).toMatchObject({ can_review: false, reason: 'not_followed', mine: null, items: [] })
    const refused = await api('PUT', `/api/explore/programs/${programA}/reviews/mine`, stranger.token, { rating: 5 })
    expect(refused.status).toBe(403)
    expect((await json<{ error: string }>(refused)).error).toBe('not_followed')

    const own = await api('PUT', `/api/explore/programs/${programA}/reviews/mine`, creator.token, { rating: 5 })
    expect(own.status).toBe(403)
    expect((await json<{ error: string }>(own)).error).toBe('own_program')
    expect((await json<Reviews>(await api('GET', `/api/explore/programs/${programA}/reviews`, creator.token))).reason).toBe('own_program')

    expect((await api('PUT', `/api/explore/programs/${privateId}/reviews/mine`, follower.token, { rating: 5 })).status).toBe(404)
  })

  it('a follower writes, changes and removes one review; the rating follows', async () => {
    const f = await json<{ program_id: string; assignment_id: string }>(await api('POST', `/api/explore/programs/${programA}/follow`, follower.token))
    copyA = f.program_id
    assignmentA = f.assignment_id

    for (const bad of [{ rating: 6 }, { rating: 2.5 }, { rating: 0 }, {}, { rating: 3, body: 'x'.repeat(1001) }]) {
      expect((await api('PUT', `/api/explore/programs/${programA}/reviews/mine`, follower.token, bad)).status).toBe(400)
    }

    const first = await api('PUT', `/api/explore/programs/${programA}/reviews/mine`, follower.token, { rating: 4, body: '  Tungt men bra  ' })
    expect(first.status).toBe(201)
    const w = await json<{ review: Review; rating: Rating }>(first)
    expect(w.review).toMatchObject({ rating: 4, body: 'Tungt men bra', author: { id: follower.id, display_name: 'Följaren Fia' } })
    expect(w.rating).toEqual({ average: 4, count: 1 })

    const again = await api('PUT', `/api/explore/programs/${programA}/reviews/mine`, follower.token, { rating: 5, body: '' })
    expect(again.status).toBe(200)
    expect((await json<{ review: Review }>(again)).review.body).toBeNull()

    const read = await json<Reviews>(await api('GET', `/api/explore/programs/${programA}/reviews`, stranger.token))
    expect(read.rating).toEqual({ average: 5, count: 1 })
    expect(read.items.map((r) => r.author.display_name)).toEqual(['Följaren Fia'])
    expect(read.mine).toBeNull()
    const mine = await json<Reviews>(await api('GET', `/api/explore/programs/${programA}/reviews`, follower.token))
    expect(mine).toMatchObject({ can_review: true, reason: null, mine: { rating: 5 } })

    expect((await list(stranger, '')).find((p) => p.id === programA)!.rating).toEqual({ average: 5, count: 1 })
  })

  it('"have followed" counts: after stopping, the follower still may review', async () => {
    expect((await api('POST', `/api/assignments/${followerSpace}/${assignmentA}/cancel`, follower.token)).status).toBe(200)
    expect((await json<Reviews>(await api('GET', `/api/explore/programs/${programA}/reviews`, follower.token))).can_review).toBe(true)
  })

  it('sort=rating: best average first, unrated last; category matches without case; scope=friends', async () => {
    await api('POST', `/api/explore/programs/${programB}/follow`, follower.token)
    expect((await api('PUT', `/api/explore/programs/${programB}/reviews/mine`, follower.token, { rating: 2 })).status).toBe(201)

    const byRating = (await list(stranger, '&sort=rating')).map((p) => p.id)
    expect(byRating).toEqual([programA, programB, programC])
    expect((await api('GET', '/api/explore/programs?sort=best', stranger.token)).status).toBe(400)

    const skidor = (await list(stranger, '&category=skidor')).map((p) => p.id).sort()
    expect(skidor).toEqual([programA, programB].sort())
    const cats = await json<Array<{ name: string; count: number }>>(await api('GET', '/api/explore/categories', stranger.token))
    expect(cats.find((c) => c.name === 'Skidor')!.count).toBeGreaterThanOrEqual(2)

    expect(await list(stranger, '&scope=friends')).toEqual([])
    await admin.from('follows').insert({ follower_id: stranger.id, followee_id: creator.id, status: 'accepted', accepted_at: new Date().toISOString() })
    expect((await list(stranger, '&scope=friends')).map((p) => p.id).sort()).toEqual([programA, programB, programC].sort())
    expect((await api('GET', '/api/explore/programs?scope=everyone', stranger.token)).status).toBe(400)
  })

  it('removing a review is idempotent and updates the rating', async () => {
    const del = await json<{ removed: boolean; rating: Rating }>(await api('DELETE', `/api/explore/programs/${programB}/reviews/mine`, follower.token))
    expect(del).toEqual({ removed: true, rating: { average: null, count: 0 } })
    expect((await json<{ removed: boolean }>(await api('DELETE', `/api/explore/programs/${programB}/reviews/mine`, follower.token))).removed).toBe(false)
  })

  it('the content of your own program, any visibility; a copy shows the rating of its source', async () => {
    const own = await api('GET', `/api/programs/${creatorSpace}/${privateId}/content`, creator.token)
    expect(own.status).toBe(200)
    const c = await json<{ visibility: string; days: Array<{ workout: { name: string; rows: Array<{ exercise: { name: string } }> } | null }> }>(own)
    expect(c.visibility).toBe('private')
    expect(c.days[0]!.workout!.rows[0]!.exercise.name).toBe(`Marklyft ${stamp}`)
    expect((await api('GET', `/api/programs/${creatorSpace}/${privateId}/content`, stranger.token)).status).toBe(403)

    const copy = await json<{ source_program_id: string; rating: Rating }>(await api('GET', `/api/programs/${followerSpace}/${copyA}/content`, follower.token))
    expect(copy.source_program_id).toBe(programA)
    expect((copy as unknown as { source_creator: { user_id: string } }).source_creator.user_id).toBe(creator.id)
    expect(copy.rating).toEqual({ average: 5, count: 1 })
  })

  it('/api/v1: the same reviews, categories and content with a key', async () => {
    const minted = await json<{ key: string }>(await api('POST', `/api/api-keys/${followerSpace}`, follower.token, { label: 'Claude', scopes: ['read', 'write'] }))
    const key = minted.key
    const put = await v1('PUT', `/explore/programs/${programB}/reviews/mine`, key, { rating: 3, body: 'Okej' })
    expect(put.status).toBe(201)
    expect((await json<{ data: { rating: Rating } }>(put)).data.rating).toEqual({ average: 3, count: 1 })
    const read = await json<{ data: Reviews }>(await v1('GET', `/explore/programs/${programB}/reviews`, key))
    expect(read.data.mine?.body).toBe('Okej')
    const refused = await v1('PUT', `/explore/programs/${programC}/reviews/mine`, key, { rating: 3 })
    expect(refused.status).toBe(403)
    expect((await json<{ code: string; details: { reason: string } }>(refused))).toMatchObject({ code: 'forbidden', details: { reason: 'not_followed' } })
    const sorted = await json<{ data: Summary[] }>(await v1('GET', `/explore/programs?q=${stamp}&sort=rating`, key))
    expect(sorted.data.map((p) => p.id)).toEqual([programA, programB, programC])
    expect((await v1('GET', '/explore/categories', key)).status).toBe(200)
    expect((await v1('GET', `/programs/${copyA}/content`, key)).status).toBe(200)
    expect((await v1('DELETE', `/explore/programs/${programB}/reviews/mine`, key)).status).toBe(200)
  })
})
