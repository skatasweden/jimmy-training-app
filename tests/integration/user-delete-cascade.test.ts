import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

/**
 * JT-F010 (PENDING-SECURITY-REVIEW.md): deleting an auth user who STILL HAS memberships, keys,
 * assignments, sessions and favourites must succeed through GoTrue's admin API (the role GoTrue
 * runs as, supabase_auth_admin, has no grants on public tables — every user-defined trigger the
 * FK cascade fires must therefore be SECURITY DEFINER or touch nothing). This is the path the
 * future delete-account / GDPR-erase slice and operator cleanup rely on. Seen failing in prod
 * 2026-08-20 ("Database error deleting user") because api_keys_membership_revoke() was INVOKER.
 */
describe('deleting an auth user cascades through every athlete-owned row (JT-F010)', () => {
  let owner: TestUser, athlete: TestUser
  let orgId: string
  const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }

  beforeAll(async () => {
    ;[owner, athlete] = await Promise.all([createTestUser('del-owner', 'Jimmy'), createTestUser('del-ath', 'Alva')])
    orgId = (await createOrgAs(owner, 'Delete cascade')).id
    await addMember(orgId, athlete.id, 'athlete')
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await deleteTestUser(owner.id)
    // the athlete is deleted by the test itself; a second delete is harmless if it already failed
    await deleteTestUser(athlete.id).catch(() => undefined)
  })

  it('athlete with membership + live api key + assignment + completed session + favourite + abilities: admin deleteUser succeeds and every row is gone', async () => {
    // seed the athlete's footprint through the real API (the engines, not SQL)
    const ex = (await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${EX}` })).json()) as { id: string }
    const wo = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Pass', rows: [{ exercise_id: ex.id, prescription: P }] })).json()) as { id: string }
    const pr = (await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Program', days: [{ workout_id: wo.id }] })).json()) as { id: string; days: Array<{ id: string }> }
    const mint = await api('POST', `/api/api-keys/${orgId}`, athlete.token, { label: 'Alva', scopes: ['sessions:read', 'sessions:write'] })
    expect(mint.status).toBe(201)
    const asg = (await (await api('POST', `/api/assignments/${orgId}/self`, athlete.token, { program_id: pr.id })).json()) as { id: string }
    const asgPlan = (await (await api('GET', `/api/assignments/${orgId}/${asg.id}/plan`, athlete.token)).json()) as { next: { id: string } }
    const session = (await (await api('POST', `/api/sessions/${orgId}`, athlete.token, { assignment_id: asg.id, plan_item_id: asgPlan.next.id })).json()) as { id: string }
    expect((await api('PUT', `/api/sessions/${orgId}/${session.id}/rows/0`, athlete.token, { outcome: 'done' })).status).toBe(200)
    expect((await api('POST', `/api/sessions/${orgId}/${session.id}/complete`, athlete.token, { rpe_session: 7 })).status).toBe(200)
    expect((await api('PUT', `/api/favorites/${orgId}/${wo.id}`, athlete.token)).status).toBe(200)
    expect((await api('PUT', `/api/abilities/${orgId}/metrics/max_hr_bpm`, athlete.token, { value: 190 })).status).toBe(200)
    expect((await api('PUT', `/api/abilities/${orgId}/exercises/${ex.id}`, athlete.token, { one_rm_kg: 100 })).status).toBe(200)

    const before = await Promise.all([
      admin.from('organization_memberships').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id),
      admin.from('api_keys').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id).is('revoked_at', null),
      admin.from('program_assignments').select('id', { count: 'exact', head: true }).eq('athlete_user_id', athlete.id),
      admin.from('workout_sessions').select('id', { count: 'exact', head: true }).eq('athlete_user_id', athlete.id),
      admin.from('workout_favorites').select('id', { count: 'exact', head: true }).eq('athlete_user_id', athlete.id),
      admin.from('athlete_abilities').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id),
      admin.from('athlete_ability_history').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id),
    ])
    expect(before.map((r) => r.count)).toEqual([1, 1, 1, 1, 1, 2, 2])

    // THE act: GoTrue admin delete — the same call the future delete-account route and every cleanup uses
    const { error } = await admin.auth.admin.deleteUser(athlete.id)
    expect(error).toBeNull()

    const after = await Promise.all([
      admin.from('organization_memberships').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id),
      admin.from('api_keys').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id),
      admin.from('program_assignments').select('id', { count: 'exact', head: true }).eq('athlete_user_id', athlete.id),
      admin.from('workout_sessions').select('id', { count: 'exact', head: true }).eq('athlete_user_id', athlete.id),
      admin.from('workout_favorites').select('id', { count: 'exact', head: true }).eq('athlete_user_id', athlete.id),
      admin.from('athlete_abilities').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id),
      // the history goes with the account — and its trigger never writes during the cascade (JT-F010)
      admin.from('athlete_ability_history').select('id', { count: 'exact', head: true }).eq('user_id', athlete.id),
      admin.from('user_profiles').select('id', { count: 'exact', head: true }).eq('id', athlete.id),
    ])
    expect(after.map((r) => r.count)).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
    const { data: gone } = await admin.auth.admin.getUserById(athlete.id)
    expect(gone?.user ?? null).toBeNull()
  })
})
