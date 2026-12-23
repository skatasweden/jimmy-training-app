import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * The explore surface is the project's first read-without-membership: these are the closure's
 * fail-closed regressions (spec 2026-08-28 §3). Private/deleted content must be indistinguishable
 * from missing; DTOs must not leak org internals or storage paths.
 */
describe('explore access (fail-closed closure)', () => {
  let owner: TestUser, outsider: TestUser
  let orgId: string, workoutId: string, deadWorkoutId: string, exerciseId: string, programId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, outsider] = await Promise.all([createTestUser('sec-owner', 'Ägare'), createTestUser('sec-out', 'Utanför')])
    orgId = (await createOrgAs(owner, `Sec ${stamp}`)).id
    created.push(orgId)
    exerciseId = ((await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Marklyft ${stamp}` })).json()) as { id: string }).id
    workoutId = ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, {
      name: `Pass A ${stamp}`, rows: [{ exercise_id: exerciseId, prescription: { sets: [{ reps: 3, load: { kind: 'kg', value: 120 } }] } }],
    })).json()) as { id: string }).id
    deadWorkoutId = ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: `Pass B ${stamp}` })).json()) as { id: string }).id
    programId = ((await (await api('POST', `/api/programs/${orgId}`, owner.token, {
      name: `Sec program ${stamp}`, days: [{ workout_id: workoutId }, { workout_id: deadWorkoutId }],
    })).json()) as { id: string }).id
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'public' })).status).toBe(200)
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([owner, outsider].map((u) => deleteTestUser(u.id)))
  })

  it('401 unauthenticated on both routes', async () => {
    expect((await api('GET', '/api/explore/programs', null)).status).toBe(401)
    expect((await api('GET', `/api/explore/programs/${programId}`, null)).status).toBe(401)
  })

  it('the detail DTO is exactly the allow-list — no org internals, no storage paths, no foreign ids', async () => {
    const d = (await (await api('GET', `/api/explore/programs/${programId}`, outsider.token)).json()) as Record<string, unknown>
    expect(Object.keys(d).sort()).toEqual(['category', 'cover_url', 'creator', 'day_count', 'days', 'description', 'id', 'length_weeks', 'name', 'rating', 'schedule_mode', 'translations'])
    expect(Object.keys(d.creator as object).sort()).toEqual(['avatar_url', 'name', 'org_id', 'user_id'])
    const day = (d.days as Array<Record<string, unknown>>).find((x) => x.workout)!
    expect(Object.keys(day).sort()).toEqual(['is_optional', 'label', 'notes', 'sequence_index', 'slot', 'translations', 'week_number', 'weekday', 'workout'])
    const workout = day.workout as Record<string, unknown>
    expect(Object.keys(workout).sort()).toEqual(['blocks', 'cover_url', 'est_duration_min', 'name', 'rows', 'translations'])
    const row = (workout.rows as Array<Record<string, unknown>>)[0]!
    expect(Object.keys(row).sort()).toEqual(['exercise', 'position', 'prescription', 'superset_group'])
    // The exercise's id is the shared list's (everybody reads every exercise) — it names it in every language.
    expect(Object.keys(row.exercise as object).sort()).toEqual(['description', 'id', 'media', 'name', 'translations', 'video_url'])
    expect(JSON.stringify(d)).not.toContain('orgs/') // storage paths never leak
  })

  it('private and soft-deleted are indistinguishable from missing (uniform 404)', async () => {
    const p2 = ((await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: `Priv ${stamp}`, days: [{ workout_id: workoutId }] })).json()) as { id: string }).id
    expect((await api('GET', `/api/explore/programs/${p2}`, outsider.token)).status).toBe(404)
    expect((await api('GET', '/api/explore/programs/00000000-0000-0000-0000-000000000000', outsider.token)).status).toBe(404)
    expect((await api('GET', '/api/explore/programs/not-a-uuid', outsider.token)).status).toBe(404)
  })

  it('soft-deleting a referenced workout drops its day from the closure (fail closed, no error)', async () => {
    expect((await api('DELETE', `/api/workouts/${orgId}/${deadWorkoutId}`, owner.token)).status).toBe(204)
    const d = (await (await api('GET', `/api/explore/programs/${programId}`, outsider.token)).json()) as { days: Array<{ workout: { name: string } | null }> }
    expect(d.days.length).toBe(1)
    expect(d.days[0]!.workout!.name).toBe(`Pass A ${stamp}`)
  })

  it('soft-deleting the org hides its public programs entirely', async () => {
    const ghostOwner = await createTestUser('sec-ghost', 'Spöke')
    const ghostOrg = (await createOrgAs(ghostOwner, `Ghost ${stamp}`)).id
    created.push(ghostOrg)
    const w = ((await (await api('POST', `/api/workouts/${ghostOrg}`, ghostOwner.token, { name: `G ${stamp}` })).json()) as { id: string }).id
    const p = ((await (await api('POST', `/api/programs/${ghostOrg}`, ghostOwner.token, { name: `G-prog ${stamp}`, days: [{ workout_id: w }] })).json()) as { id: string }).id
    expect((await api('PATCH', `/api/programs/${ghostOrg}/${p}`, ghostOwner.token, { visibility: 'public' })).status).toBe(200)
    await admin.from('organizations').update({ deleted_at: new Date().toISOString() }).eq('id', ghostOrg)
    const list = (await (await api('GET', `/api/explore/programs?creator=${ghostOrg}`, outsider.token)).json()) as Array<{ id: string }>
    expect(list.length).toBe(0)
    expect((await api('GET', `/api/explore/programs/${p}`, outsider.token)).status).toBe(404)
    await deleteTestUser(ghostOwner.id)
  })

  it('explore never widens org-scoped routes: the outsider still cannot read the org itself', async () => {
    expect((await api('GET', `/api/organizations/${orgId}`, outsider.token)).status).toBe(403)
    expect((await api('GET', `/api/programs/${orgId}`, outsider.token)).status).toBe(403)
    expect((await api('GET', `/api/programs/${orgId}/${programId}`, outsider.token)).status).toBe(403)
  })

  it('follow: 401 unauthenticated, uniform 404 on unknown, and the creator never reaches the copy', async () => {
    expect((await api('POST', `/api/explore/programs/${programId}/follow`, null)).status).toBe(401)
    expect((await api('POST', '/api/explore/programs/00000000-0000-0000-0000-000000000000/follow', outsider.token)).status).toBe(404)
    const followRes = await api('POST', `/api/explore/programs/${programId}/follow`, outsider.token)
    expect(followRes.status).toBe(201)
    const r = (await followRes.json()) as { org_id: string; program_id: string }
    created.push(r.org_id)
    // cross-org denial BOTH directions: the creator is no member of the follower's space
    expect((await api('GET', `/api/organizations/${r.org_id}`, owner.token)).status).toBe(403)
    expect((await api('GET', `/api/programs/${r.org_id}/${r.program_id}`, owner.token)).status).toBe(403)
    expect((await api('GET', `/api/sessions/${r.org_id}`, owner.token)).status).toBe(403)
    expect((await api('GET', `/api/assignments/${r.org_id}`, owner.token)).status).toBe(403)
  })
})
