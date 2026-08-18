import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { env } from 'cloudflare:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { addMember, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * D6/JT-F004 regression: the server enforces GET /members = owner|coach only, but the server
 * runs on the service-role key, which bypasses RLS entirely — RLS is the ONLY thing standing
 * between an athlete and PostgREST directly. This test bypasses the Worker on purpose and talks
 * to PostgREST with the athlete's own JWT (createOrgAs/addMember still use the service-role
 * helpers to set up fixtures) to prove `organization_memberships_select_own`
 * (20260818000003_rls_grants_hardening.sql) actually narrows what an athlete's own Authorization
 * header can read, independent of any app-layer check.
 */
describe('RLS — organization_memberships scoped to own row (D6, JT-F004)', () => {
  let owner: TestUser, athlete: TestUser, orgId: string
  let asAthlete: SupabaseClient

  beforeAll(async () => {
    ;[owner, athlete] = await Promise.all([createTestUser('rls-own'), createTestUser('rls-ath')])
    orgId = (await createOrgAs(owner, 'RLS Membership Org')).id
    await addMember(orgId, athlete.id, 'athlete')

    // PostgREST derives the Postgres role from the Authorization JWT — the apikey header only
    // passes Kong. Using the service key as the client apikey (Kong gate) with the athlete's own
    // access token (Authorization) is what makes this a genuine "acting as the athlete" client.
    asAthlete = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${athlete.token}` } },
    })
  })

  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('the athlete reads exactly their own membership row, not the owner\'s', async () => {
    const { data, error } = await asAthlete.from('organization_memberships').select('user_id').eq('org_id', orgId)
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
    expect(data?.[0]?.user_id).toBe(athlete.id)
  })

  it('the athlete can still read the org itself (is_org_member() is SECURITY DEFINER)', async () => {
    const { data, error } = await asAthlete.from('organizations').select('id').eq('id', orgId)
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
    expect(data?.[0]?.id).toBe(orgId)
  })

  it('the athlete can read their own profile', async () => {
    const { data, error } = await asAthlete.from('user_profiles').select('id')
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
    expect(data?.[0]?.id).toBe(athlete.id)
  })
})
