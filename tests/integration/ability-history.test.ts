import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface Entry {
  metric: string; exercise_id: string | null; exercise_name: string | null
  value: number | null; source: string | null; basis: Record<string, unknown> | null
  measured_on: string | null; note: string | null; recorded_at: string
}
interface Page<T> { data: T[]; pagination: { limit: number; offset: number; has_more: boolean } }
interface ErrorBody { code: string; details?: { reason?: string } }

const json = async <T,>(res: Response) => (await res.json()) as T

async function v1(method: 'GET' | 'PUT' | 'DELETE', path: string, key: string, body?: unknown): Promise<Response> {
  const h: Record<string, string> = { Authorization: `Bearer ${key}` }
  if (body !== undefined) h['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
}

/**
 * Ability history (2026-11-26, migration 20261126500005): the trigger on athlete_abilities appends
 * one row per change — set, changed, removed — in the same statement; an unchanged re-save adds
 * nothing. Read through /api/abilities/:orgId/history and /api/v1/abilities/history, own rows only.
 */
describe('ability history', () => {
  let erik: TestUser, other: TestUser
  let space: string, otherSpace: string
  let key: string, otherKey: string
  let squat: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const base = () => `/api/abilities/${space}`
  const history = async (query = '') => (await json<{ entries: Entry[] }>(await api('GET', `${base()}/history${query}`, erik.token))).entries

  beforeAll(async () => {
    ;[erik, other] = await Promise.all([createTestUser('hist-erik', 'Erik'), createTestUser('hist-other', 'Other')])
    const spaceOf = async (u: TestUser) => (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', u.token))).org.id
    ;[space, otherSpace] = await Promise.all([spaceOf(erik), spaceOf(other)])
    const mint = async (u: TestUser, s: string) => (await json<{ key: string }>(await api('POST', `/api/api-keys/${s}`, u.token, { label: 'hist', scopes: ['read', 'write'] }))).key
    ;[key, otherKey] = await Promise.all([mint(erik, space), mint(other, otherSpace)])
    squat = (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, erik.token, { name: `Knäböj hist ${stamp}`, movement_pattern: 'squat', load_type: 'weight' }))).id
  })
  afterAll(async () => {
    await deleteOrg(space)
    await deleteOrg(otherSpace)
    await Promise.all([erik, other].map((u) => deleteTestUser(u.id)))
  })

  it('every change is a row, newest first: set, changed, removed — an unchanged re-save adds nothing', async () => {
    expect(await history()).toEqual([])
    expect((await api('PUT', `${base()}/metrics/ftp_w`, erik.token, { value: 250 })).status).toBe(200)
    expect((await api('PUT', `${base()}/metrics/ftp_w`, erik.token, { value: 250 })).status).toBe(200) // the same again
    expect((await api('PUT', `${base()}/metrics/ftp_w`, erik.token, { value: 262, measured_on: '2026-11-20', note: 'Rampen' })).status).toBe(200)
    expect((await api('DELETE', `${base()}/metrics/ftp_w`, erik.token)).status).toBe(200)

    const ftp = await history('?metric=ftp_w')
    expect(ftp.map((e) => e.value)).toEqual([null, 262, 250])
    expect(ftp[1]).toMatchObject({ metric: 'ftp_w', exercise_id: null, source: 'entered', measured_on: '2026-11-20', note: 'Rampen' })
    expect(ftp[0]).toMatchObject({ value: null, source: null, basis: null }) // a removal carries only when
    expect(Date.parse(ftp[0].recorded_at)).toBeGreaterThanOrEqual(Date.parse(ftp[2].recorded_at))
  })

  it('the max in a lift keeps its history per exercise, with the name and the heavy set it came from', async () => {
    expect((await api('PUT', `${base()}/exercises/${squat}`, erik.token, { one_rm_kg: 80 })).status).toBe(200)
    expect((await api('PUT', `${base()}/exercises/${squat}`, erik.token, { from_set: { weight_kg: 75, reps: 5 } })).status).toBe(200)
    const lift = await history(`?exercise_id=${squat}`)
    expect(lift).toHaveLength(2)
    expect(lift[0]).toMatchObject({ metric: 'one_rm_kg', exercise_id: squat, exercise_name: `Knäböj hist ${stamp}`, source: 'from_set', basis: { weight_kg: 75, reps: 5 } })
    expect(lift[1]).toMatchObject({ value: 80, source: 'entered' })
    // unfiltered: both abilities, all five changes
    expect(await history()).toHaveLength(5)
  })

  it('a bad filter is 400; somebody else sees none of it', async () => {
    expect((await api('GET', `${base()}/history?metric=shoe_size`, erik.token)).status).toBe(400)
    expect((await api('GET', `${base()}/history?exercise_id=nope`, erik.token)).status).toBe(400)
    expect((await api('GET', `${base()}/history`, other.token)).status).toBe(403) // not their space
    const theirs = await json<{ entries: Entry[] }>(await api('GET', `/api/abilities/${otherSpace}/history`, other.token))
    expect(theirs.entries).toEqual([])
  })

  it('GET /api/v1/abilities/history: the same entries in the page envelope, filters and paging; own rows only', async () => {
    const all = await json<Page<Entry>>(await v1('GET', '/abilities/history?limit=4', key))
    expect(all.data).toHaveLength(4)
    expect(all.pagination).toEqual({ limit: 4, offset: 0, has_more: true })
    const lift = await json<Page<Entry>>(await v1('GET', `/abilities/history?exercise_id=${squat}`, key))
    expect(lift.data).toHaveLength(2)
    expect(lift.data[0]).toMatchObject({ source: 'from_set', exercise_name: `Knäböj hist ${stamp}` })
    expect(lift.data[1].value).toBe(80)
    const bad = await v1('GET', '/abilities/history?metric=shoe_size', key)
    expect(bad.status).toBe(400)
    expect((await json<ErrorBody>(bad)).details?.reason).toBe('invalid_metric')
    expect((await json<Page<Entry>>(await v1('GET', '/abilities/history', otherKey))).data).toEqual([])
  })

  it('the GDPR export carries the whole history, with the exercise name', async () => {
    const res = await api('GET', '/api/user/gdpr-export', erik.token)
    expect(res.status).toBe(200)
    const body = await json<{ ability_history: Entry[]; abilities: unknown[] }>(res)
    expect(body.ability_history.map((e) => e.value)).toEqual([250, 262, null, 80, 87.5])
    expect(body.ability_history[3]).toMatchObject({ metric: 'one_rm_kg', exercise_name: `Knäböj hist ${stamp}` })
  })

  it('the history is append-only for the server: no UPDATE, no DELETE', async () => {
    const { data } = await admin.from('athlete_ability_history').select('id').eq('user_id', erik.id).limit(1)
    const id = (data ?? [])[0]?.id as string
    const upd = await admin.from('athlete_ability_history').update({ value: 1 }).eq('id', id)
    expect(upd.error).not.toBeNull()
    const del = await admin.from('athlete_ability_history').delete().eq('id', id)
    expect(del.error).not.toBeNull()
  })
})
