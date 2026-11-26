import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { API_KEY_PREFIX } from '../../server/api-keys/generate'

interface KeyRecord { id: string; label: string; token_prefix: string; scopes: string[]; user_id: string; revoked_at: string | null; expires_at: string | null }
interface MintResponse { key: string; record: KeyRecord }
interface ErrorBody { error: string; code: string; message: string; details?: { reason?: string }; request_id: string }

const json = async <T,>(res: Response) => (await res.json()) as T
const NIL = '00000000-0000-0000-0000-000000000000'

async function mint(orgId: string, token: string, body: Record<string, unknown>): Promise<MintResponse> {
  const res = await api('POST', `/api/api-keys/${orgId}`, token, body)
  if (res.status !== 201) throw new Error(`mint: ${res.status} ${await res.text()}`)
  return json<MintResponse>(res)
}

/**
 * Slice 8 — the API-key auth branch + confinement + scope + tenant/athlete boundaries on /api/v1
 * (spec D3–D7, D11; docs/EXTERNAL-API.md §4). Denials are uniform: ONE 401 for every credential
 * miss, 403 with a stable code for policy, 404 for any object outside the caller's view.
 */
describe('API keys — auth branch and boundaries', () => {
  let owner: TestUser, coach: TestUser, alva: TestUser, bo: TestUser, outsider: TestUser
  let orgA: string, orgB: string
  let exerciseA: string, exerciseB: string, workoutB: string
  let alvaSession: string, boSession: string
  let workoutA: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, coach, alva, bo, outsider] = await Promise.all([
      createTestUser('ak-owner', 'Jimmy'), createTestUser('ak-coach', 'Coach'), createTestUser('ak-alva', 'Alva'), createTestUser('ak-bo', 'Bo'), createTestUser('ak-out', 'Out'),
    ])
    orgA = (await createOrgAs(owner, `KeysA ${stamp}`)).id
    orgB = (await createOrgAs(outsider, `KeysB ${stamp}`)).id
    await addMember(orgA, coach.id, 'coach')
    await addMember(orgA, alva.id, 'athlete')
    await addMember(orgA, bo.id, 'athlete')
    exerciseA = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgA}`, owner.token, { name: `Knäböj ${stamp}` }))).id
    exerciseB = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgB}`, outsider.token, { name: `Marklyft ${stamp}` }))).id
    workoutB = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgB}`, outsider.token, { name: 'B pass', rows: [] }))).id
    workoutA = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgA}`, owner.token, {
      name: 'Pass', rows: [{ exercise_id: exerciseA, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 60 } }] } }],
    }))).id
    // Two athletes each log one ad hoc session (slice 7 path) — the G6 fixtures.
    const s1 = await json<{ id: string }>(await api('POST', `/api/sessions/${orgA}`, alva.token, { workout_id: workoutA }))
    alvaSession = s1.id
    await api('POST', `/api/sessions/${orgA}/${alvaSession}/complete`, alva.token, {})
    const s2 = await json<{ id: string }>(await api('POST', `/api/sessions/${orgA}`, bo.token, { workout_id: workoutA }))
    boSession = s2.id
    await api('POST', `/api/sessions/${orgA}/${boSession}/complete`, bo.token, {})
  })
  afterAll(async () => {
    await deleteOrg(orgA)
    await deleteOrg(orgB)
    await Promise.all([owner, coach, alva, bo, outsider].map((u) => deleteTestUser(u.id)))
  })

  // ── mint rules ──
  it('owner mints a write key: raw key returned ONCE with the prefix, only the hash stored, event logged', async () => {
    const m = await mint(orgA, owner.token, { label: 'Sheets importer', scopes: ['write', 'read'] })
    expect(m.key.startsWith(API_KEY_PREFIX)).toBe(true)
    expect(m.record.token_prefix).toBe(m.key.slice(0, m.record.token_prefix.length))
    expect(m.record.scopes).toEqual(['read', 'write'])
    const { data } = await admin.from('api_keys').select('token_hash, token_prefix').eq('id', m.record.id).single()
    expect(data?.token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(data?.token_hash).not.toContain(m.key)
    const { data: ev } = await admin.from('user_events').select('event_type, details').eq('user_id', owner.id).eq('event_type', 'api_key_created').order('occurred_at', { ascending: false }).limit(1).maybeSingle()
    expect(ev?.details).toMatchObject({ key_id: m.record.id, label: 'Sheets importer' })
    // the list never carries the hash
    const list = await json<{ keys: Array<Record<string, unknown>> }>(await api('GET', `/api/api-keys/${orgA}`, owner.token))
    expect(list.keys.find((k) => k.id === m.record.id)).toBeDefined()
    expect(list.keys.every((k) => !('token_hash' in k))).toBe(true)
  })

  it('an athlete may mint read scopes + sessions:write (own sessions) but no coach-only write scope (403); label/scopes validated', async () => {
    expect((await api('POST', `/api/api-keys/${orgA}`, alva.token, { label: 'Min export', scopes: ['sessions:read', 'sessions:write'] })).status).toBe(201)
    for (const scopes of [['exercises:write'], ['write'], ['read', 'assignments:write']]) {
      const denied = await api('POST', `/api/api-keys/${orgA}`, alva.token, { label: 'Skriv', scopes })
      expect(denied.status, scopes.join()).toBe(403)
      expect((await denied.json() as { error: string }).error).toBe('write_key_requires_coach')
    }
    expect((await api('POST', `/api/api-keys/${orgA}`, owner.token, { label: '', scopes: ['read'] })).status).toBe(400)
    expect((await api('POST', `/api/api-keys/${orgA}`, owner.token, { label: 'x', scopes: ['admin'] })).status).toBe(400)
    expect((await api('POST', `/api/api-keys/${orgA}`, owner.token, { label: 'x', expires_at: '2000-01-01T00:00:00Z' })).status).toBe(400)
    // non-member / athlete listing scope
    expect((await api('POST', `/api/api-keys/${orgA}`, outsider.token, { label: 'x' })).status).toBe(403)
    const alvaList = await json<{ keys: Array<{ user_id: string }> }>(await api('GET', `/api/api-keys/${orgA}`, alva.token))
    expect(alvaList.keys.every((k) => k.user_id === alva.id)).toBe(true)
  })

  // ── auth branch ──
  it('a valid key authenticates on /api/v1/me as the owner inside the key org', async () => {
    const m = await mint(orgA, owner.token, { label: 'me', scopes: ['read'] })
    const res = await api('GET', '/api/v1/me', m.key)
    expect(res.status).toBe(200)
    const body = await json<{ data: { organization: { id: string }; user_id: string; role: string; auth: string; key: { id: string; scopes: string[] } } }>(res)
    expect(body.data.organization.id).toBe(orgA)
    expect(body.data.user_id).toBe(owner.id)
    expect(body.data.role).toBe('owner')
    expect(body.data.auth).toBe('api')
    expect(body.data.key).toMatchObject({ id: m.record.id, scopes: ['read'] })
    // the touch runs after the response (waitUntil) — wait for it instead of racing it
    await expect.poll(async () => (await admin.from('api_keys').select('last_used_at').eq('id', m.record.id).single()).data?.last_used_at ?? null, { timeout: 5000, interval: 100 }).not.toBeNull()
  })

  it('unknown, revoked and expired keys all answer the SAME 401 invalid_api_key', async () => {
    const unknown = await api('GET', '/api/v1/me', `${API_KEY_PREFIX}${'A'.repeat(43)}`)
    expect(unknown.status).toBe(401)
    const unknownBody = await json<ErrorBody>(unknown)
    expect(unknownBody.code).toBe('invalid_api_key')

    const revoked = await mint(orgA, owner.token, { label: 'revoked', scopes: ['read'] })
    expect((await api('DELETE', `/api/api-keys/${orgA}/${revoked.record.id}`, owner.token)).status).toBe(200)
    const r2 = await api('GET', '/api/v1/me', revoked.key)
    expect(r2.status).toBe(401)
    expect((await json<ErrorBody>(r2)).code).toBe('invalid_api_key')

    const expired = await mint(orgA, owner.token, { label: 'expires', scopes: ['read'], expires_at: new Date(Date.now() + 60_000).toISOString() })
    await admin.from('api_keys').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', expired.record.id)
    const r3 = await api('GET', '/api/v1/me', expired.key)
    expect(r3.status).toBe(401)
    expect((await json<ErrorBody>(r3)).code).toBe('invalid_api_key')
    expect((await json<ErrorBody>(await api('GET', '/api/v1/me', `${API_KEY_PREFIX}${'A'.repeat(43)}`))).message).toBe(unknownBody.message)
  })

  it('confinement: a key on an in-app route answers 403 endpoint_not_allowed', async () => {
    const m = await mint(orgA, owner.token, { label: 'confined', scopes: ['read', 'write'] })
    for (const path of [`/api/exercises/${orgA}`, '/api/user/profile', `/api/api-keys/${orgA}`, '/api/organizations']) {
      const res = await api('GET', path, m.key)
      expect(res.status, path).toBe(403)
      expect((await json<ErrorBody>(res)).code).toBe('endpoint_not_allowed')
    }
  })

  it('scope: a read key on POST → 403 scope_denied; a granular key stays inside its resource', async () => {
    const read = await mint(orgA, owner.token, { label: 'read', scopes: ['read'] })
    const r1 = await api('POST', '/api/v1/exercises', read.key, { name: 'Nope' })
    expect(r1.status).toBe(403)
    expect((await json<ErrorBody>(r1)).code).toBe('scope_denied')
    const granular = await mint(orgA, owner.token, { label: 'granular', scopes: ['exercises:read'] })
    expect((await api('GET', '/api/v1/exercises', granular.key)).status).toBe(200)
    const r2 = await api('GET', '/api/v1/workouts', granular.key)
    expect(r2.status).toBe(403)
    expect((await json<ErrorBody>(r2)).code).toBe('scope_denied')
    expect((await api('GET', '/api/v1/openapi.json', granular.key)).status).toBe(200)
  })

  it('org_mismatch: a body/query org id other than the key\'s is refused before any engine', async () => {
    const m = await mint(orgA, owner.token, { label: 'mismatch', scopes: ['read'] })
    const res = await api('GET', `/api/v1/exercises?org_id=${orgB}`, m.key)
    expect(res.status).toBe(403)
    expect((await json<ErrorBody>(res)).code).toBe('org_mismatch')
    expect((await api('GET', `/api/v1/exercises?org_id=${orgA}`, m.key)).status).toBe(200)
  })

  it('cross-space: A\'s key cannot read, write or delete B\'s workouts by id (uniform 404); exercises are ONE shared list — readable and usable by all, changeable only by who added them', async () => {
    const m = await mint(orgA, owner.token, { label: 'xorg', scopes: ['read', 'write'] })
    // B's workout does not exist from A's point of view
    const get = await api('GET', `/api/v1/workouts/${workoutB}`, m.key)
    expect(get.status).toBe(404)
    expect((await json<ErrorBody>(get)).code).toBe('not_found')
    expect((await api('PATCH', `/api/v1/workouts/${workoutB}`, m.key, { name: 'Hijack' })).status).toBe(404)
    expect((await api('DELETE', `/api/v1/workouts/${workoutB}`, m.key)).status).toBe(404)
    const workouts = await json<{ data: Array<{ id: string }> }>(await api('GET', '/api/v1/workouts', m.key))
    expect(workouts.data.some((w) => w.id === workoutB)).toBe(false)
    // the shared exercise list: B's exercise is readable and usable from A …
    expect((await api('GET', `/api/v1/exercises/${exerciseB}`, m.key)).status).toBe(200)
    const list = await json<{ data: Array<{ id: string }> }>(await api('GET', `/api/v1/exercises?q=${stamp}`, m.key))
    expect(list.data.map((e) => e.id).sort()).toEqual([exerciseA, exerciseB].sort())
    const uses = await api('POST', '/api/v1/workouts', m.key, { name: 'X', rows: [{ exercise_id: exerciseB, prescription: { sets: [{ reps: 5, load: { kind: 'bodyweight' } }] } }] })
    expect(uses.status).toBe(201)
    // … but only the account that added it may change it
    const patch = await api('PATCH', `/api/v1/exercises/${exerciseB}`, m.key, { name: 'Hijack' })
    expect(patch.status).toBe(403)
    expect((await json<ErrorBody>(patch)).details?.reason).toBe('not_your_exercise')
    expect((await api('DELETE', `/api/v1/exercises/${exerciseB}`, m.key)).status).toBe(403)
    expect((await api('GET', `/api/v1/exercises/${NIL}`, m.key)).status).toBe(404)
    expect((await api('GET', '/api/v1/exercises/not-a-uuid', m.key)).status).toBe(404)
  })

  it('athlete key (G6): sees only own sessions/assignments; another athlete\'s session is 404; coach writes are role_denied', async () => {
    const alvaKey = await mint(orgA, alva.token, { label: 'alva', scopes: ['read'] })
    const sessions = await json<{ data: Array<{ id: string; athlete_user_id: string }> }>(await api('GET', '/api/v1/sessions', alvaKey.key))
    expect(sessions.data.length).toBeGreaterThan(0)
    expect(sessions.data.every((s) => s.athlete_user_id === alva.id)).toBe(true)
    expect(sessions.data.some((s) => s.id === alvaSession)).toBe(true)
    expect((await api('GET', `/api/v1/sessions/${alvaSession}`, alvaKey.key)).status).toBe(200)
    const other = await api('GET', `/api/v1/sessions/${boSession}`, alvaKey.key)
    expect(other.status).toBe(404)
    expect((await api('GET', `/api/v1/sessions?athlete_user_id=${bo.id}`, alvaKey.key)).status).toBe(404)
    expect((await api('GET', `/api/v1/assignments?athlete_user_id=${bo.id}`, alvaKey.key)).status).toBe(404)
    const members = await api('GET', '/api/v1/members', alvaKey.key)
    expect(members.status).toBe(403)
    expect((await json<ErrorBody>(members)).code).toBe('role_denied')
    // an athlete read key on a catalog write is scope_denied (before the role gate)
    expect((await json<ErrorBody>(await api('POST', '/api/v1/exercises', alvaKey.key, { name: 'x' }))).code).toBe('scope_denied')
    // a coach key sees both athletes' sessions
    const coachKey = await mint(orgA, coach.token, { label: 'coach', scopes: ['read'] })
    const all = await json<{ data: Array<{ id: string }> }>(await api('GET', '/api/v1/sessions', coachKey.key))
    expect(all.data.some((s) => s.id === boSession)).toBe(true)
    expect(all.data.some((s) => s.id === alvaSession)).toBe(true)
    expect((await api('GET', `/api/v1/sessions/${boSession}`, coachKey.key)).status).toBe(200)
  })

  it('membership lost: the trigger revokes the keys; a role downgrade to athlete revokes write keys only', async () => {
    const temp = await createTestUser('ak-temp', 'Temp')
    await addMember(orgA, temp.id, 'coach')
    const write = await mint(orgA, temp.token, { label: 'temp-write', scopes: ['write'] })
    const granular = await mint(orgA, temp.token, { label: 'temp-granular', scopes: ['exercises:write'] })
    const read = await mint(orgA, temp.token, { label: 'temp-read', scopes: ['read', 'sessions:write'] })
    expect((await api('GET', '/api/v1/me', write.key)).status).toBe(200)

    // downgrade → coach-only write keys die, read + sessions:write lives
    await admin.from('organization_memberships').update({ role: 'athlete' }).eq('org_id', orgA).eq('user_id', temp.id)
    expect((await api('GET', '/api/v1/me', write.key)).status).toBe(401)
    expect((await api('GET', '/api/v1/me', granular.key)).status).toBe(401)
    expect((await api('GET', '/api/v1/me', read.key)).status).toBe(200)

    // removal → everything dies
    await admin.from('organization_memberships').delete().eq('org_id', orgA).eq('user_id', temp.id)
    const res = await api('GET', '/api/v1/me', read.key)
    expect(res.status).toBe(401)
    const { data } = await admin.from('api_keys').select('revoked_at').eq('user_id', temp.id)
    expect((data ?? []).every((k) => k.revoked_at !== null)).toBe(true)
    await deleteTestUser(temp.id)
  })

  it('membership re-check per request: a live key whose owner is gone (trigger bypassed) → 403 membership_revoked', async () => {
    const temp = await createTestUser('ak-temp2', 'Temp2')
    await addMember(orgA, temp.id, 'coach')
    const m = await mint(orgA, temp.token, { label: 'temp2', scopes: ['read'] })
    // Remove the membership, then un-revoke the key to simulate a trigger that has not fired.
    await admin.from('organization_memberships').delete().eq('org_id', orgA).eq('user_id', temp.id)
    await admin.from('api_keys').update({ revoked_at: null }).eq('id', m.record.id)
    const res = await api('GET', '/api/v1/me', m.key)
    expect(res.status).toBe(403)
    expect((await json<ErrorBody>(res)).code).toBe('membership_revoked')
    await deleteTestUser(temp.id)
  })

  it('revoke: key owner may revoke own; owner/coach any; another athlete not; foreign/missing → 404', async () => {
    const alvaKey = await mint(orgA, alva.token, { label: 'alva-rev', scopes: ['read'] })
    expect((await api('DELETE', `/api/api-keys/${orgA}/${alvaKey.record.id}`, bo.token)).status).toBe(403)
    expect((await api('DELETE', `/api/api-keys/${orgA}/${alvaKey.record.id}`, alva.token)).status).toBe(200)
    expect((await api('DELETE', `/api/api-keys/${orgA}/${alvaKey.record.id}`, alva.token)).status).toBe(404) // already revoked
    const boKey = await mint(orgA, bo.token, { label: 'bo-rev', scopes: ['read'] })
    expect((await api('DELETE', `/api/api-keys/${orgA}/${boKey.record.id}`, coach.token)).status).toBe(200)
    const ownerKey = await mint(orgA, owner.token, { label: 'o', scopes: ['read'] })
    expect((await api('DELETE', `/api/api-keys/${orgB}/${ownerKey.record.id}`, outsider.token)).status).toBe(404) // B's owner, A's key
    expect((await api('DELETE', `/api/api-keys/${orgA}/${NIL}`, owner.token)).status).toBe(404)
    expect((await api('DELETE', `/api/api-keys/${orgA}/nope`, owner.token)).status).toBe(404)
    expect((await api('DELETE', `/api/api-keys/${orgA}/${ownerKey.record.id}`, outsider.token)).status).toBe(403) // non-member
  })

  it('JWT on /api/v1 needs ?org_id= and membership; the service bypass is local-only', async () => {
    expect((await json<ErrorBody>(await api('GET', '/api/v1/me', owner.token))).code).toBe('validation_error')
    expect((await json<ErrorBody>(await api('GET', `/api/v1/me?org_id=${orgB}`, owner.token))).code).toBe('forbidden')
    const me = await json<{ data: { auth: string; key: null; role: string } }>(await api('GET', `/api/v1/me?org_id=${orgA}`, owner.token))
    expect(me.data).toMatchObject({ auth: 'jwt', key: null, role: 'owner' })
    expect((await api('GET', '/api/v1/me', null)).status).toBe(401)
  })
})
