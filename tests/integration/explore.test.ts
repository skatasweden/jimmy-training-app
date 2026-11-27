import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Publish (PATCH visibility) + the ONE public-read engine /api/explore (spec 2026-08-28 §2.1–2.3). */
describe('publish + explore', () => {
  let owner: TestUser, athlete: TestUser, outsider: TestUser
  let orgId: string
  let exerciseId: string, workoutId: string, programId: string, privateProgramId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, athlete, outsider] = await Promise.all([
      createTestUser('ex-owner', 'Coach Cia'),
      createTestUser('ex-ath', 'Atlet Alva'),
      createTestUser('ex-out', 'Utomstående Uno'),
    ])
    orgId = (await createOrgAs(owner, `Explore ${stamp}`)).id
    created.push(orgId)
    await admin.from('organization_memberships').insert({ org_id: orgId, user_id: athlete.id, role: 'athlete' })

    const ex = await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${stamp}`, description: 'Djup och kontrollerad.' })
    exerciseId = ((await ex.json()) as { id: string }).id
    const w = await api('POST', `/api/workouts/${orgId}`, owner.token, {
      name: `Benpass ${stamp}`,
      est_duration_min: 45,
      rows: [{ exercise_id: exerciseId, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }] } }],
    })
    workoutId = ((await w.json()) as { id: string }).id
    const p = await api('POST', `/api/programs/${orgId}`, owner.token, {
      name: `Basblock ${stamp}`,
      category: 'Skidor',
      days: [{ workout_id: workoutId }, { label: 'Vila' }],
    })
    programId = ((await p.json()) as { id: string }).id
    const p2 = await api('POST', `/api/programs/${orgId}`, owner.token, { name: `Hemligt ${stamp}`, days: [{ workout_id: workoutId }] })
    privateProgramId = ((await p2.json()) as { id: string }).id
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([owner, athlete, outsider].map((u) => deleteTestUser(u.id)))
  })

  it('publish gate: athlete 403, empty program 400, owner 200; DTO carries visibility', async () => {
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, athlete.token, { visibility: 'public' })).status).toBe(403)
    const empty = await api('POST', `/api/programs/${orgId}`, owner.token, { name: `Tomt ${stamp}` })
    const emptyId = ((await empty.json()) as { id: string }).id
    const refuse = await api('PATCH', `/api/programs/${orgId}/${emptyId}`, owner.token, { visibility: 'public' })
    expect(refuse.status).toBe(400)
    expect(((await refuse.json()) as { error: string }).error).toBe('empty_program')
    const ok = await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'public' })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { visibility: string }).visibility).toBe('public')
  })

  it('a signed-in non-member lists public programs (creator = org name) and reads the full closure', async () => {
    const res = await api('GET', '/api/explore/programs', outsider.token)
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{ id: string; name: string; category: string | null; day_count: number; creator: { org_id: string; name: string } }>
    const hit = list.find((r) => r.id === programId)
    expect(hit).toBeTruthy()
    expect(hit!.creator).toEqual({ org_id: orgId, user_id: null, name: `Explore ${stamp}`, avatar_url: null })
    expect(hit!.day_count).toBe(2)
    expect(list.find((r) => r.id === privateProgramId)).toBeUndefined()

    const detail = await api('GET', `/api/explore/programs/${programId}`, outsider.token)
    expect(detail.status).toBe(200)
    const d = (await detail.json()) as {
      id: string; name: string; days: Array<{ label: string | null; workout: { name: string; rows: Array<{ prescription: unknown; exercise: { name: string; description: string | null } | null }> } | null }>
    }
    expect(d.days.length).toBe(2)
    const dayWithWorkout = d.days.find((x) => x.workout)!
    expect(dayWithWorkout.workout!.name).toBe(`Benpass ${stamp}`)
    expect(dayWithWorkout.workout!.rows[0]!.exercise!.name).toBe(`Knäböj ${stamp}`)
    expect(dayWithWorkout.workout!.rows[0]!.exercise!.description).toBe('Djup och kontrollerad.')
    expect((dayWithWorkout.workout!.rows[0]!.prescription as { sets: unknown[] }).sets.length).toBe(1)
    expect(d.days.find((x) => !x.workout)?.label).toBe('Vila')
  })

  it('filters: q, category, creator; unknown creator matches nothing', async () => {
    const byQ = (await (await api('GET', `/api/explore/programs?q=Basblock ${stamp}`, outsider.token)).json()) as Array<{ id: string }>
    expect(byQ.some((r) => r.id === programId)).toBe(true)
    const byCat = (await (await api('GET', '/api/explore/programs?category=Skidor', outsider.token)).json()) as Array<{ id: string }>
    expect(byCat.some((r) => r.id === programId)).toBe(true)
    const byCreator = (await (await api('GET', `/api/explore/programs?creator=${orgId}`, outsider.token)).json()) as Array<{ id: string }>
    expect(byCreator.some((r) => r.id === programId)).toBe(true)
    const none = (await (await api('GET', `/api/explore/programs?creator=00000000-0000-0000-0000-000000000000`, outsider.token)).json()) as Array<{ id: string }>
    expect(none.length).toBe(0)
  })

  it('a personal-space creator is named by display name', async () => {
    const po = (await (await api('POST', '/api/user/personal-org', outsider.token)).json()) as { org: { id: string } }
    created.push(po.org.id)
    const w = await api('POST', `/api/workouts/${po.org.id}`, outsider.token, { name: `Eget pass ${stamp}` })
    const wid = ((await w.json()) as { id: string }).id
    const p = await api('POST', `/api/programs/${po.org.id}`, outsider.token, { name: `Eget program ${stamp}`, days: [{ workout_id: wid }] })
    const pid = ((await p.json()) as { id: string }).id
    expect((await api('PATCH', `/api/programs/${po.org.id}/${pid}`, outsider.token, { visibility: 'public' })).status).toBe(200)
    const list = (await (await api('GET', `/api/explore/programs?creator=${po.org.id}`, owner.token)).json()) as Array<{ id: string; creator: { name: string } }>
    expect(list.find((r) => r.id === pid)?.creator.name).toBe('Utomstående Uno')
  })

  it('unpublish hides immediately: list excludes it and detail answers 404', async () => {
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'private' })).status).toBe(200)
    const list = (await (await api('GET', '/api/explore/programs', outsider.token)).json()) as Array<{ id: string }>
    expect(list.find((r) => r.id === programId)).toBeUndefined()
    expect((await api('GET', `/api/explore/programs/${programId}`, outsider.token)).status).toBe(404)
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'public' })).status).toBe(200)
  })
})
