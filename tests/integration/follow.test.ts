import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, listCoverObjects, listExerciseObjects, purgeOrgCovers, purgeOrgMedia, type TestUser } from '../helpers/users'
import { PNG_1X1 } from '../helpers/media'

/** Follow = deep copy into the personal space + self-assign, ONE transaction (spec 2026-08-28 §2.4). */
describe('follow a public program', () => {
  let creator: TestUser, follower: TestUser
  let orgId: string
  let personalOrgId: string
  let exerciseId: string, workoutId: string, programId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  async function counts(org: string) {
    const [p, w, e] = await Promise.all([
      admin.from('programs').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
      admin.from('workouts').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
      admin.from('exercises').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
    ])
    return { programs: p.count ?? 0, workouts: w.count ?? 0, exercises: e.count ?? 0 }
  }

  beforeAll(async () => {
    ;[creator, follower] = await Promise.all([createTestUser('fo-creator', 'Coach Cia'), createTestUser('fo-follower', 'Följaren Fia')])
    orgId = (await createOrgAs(creator, `Källa ${stamp}`)).id
    created.push(orgId)
    exerciseId = ((await (await api('POST', `/api/exercises/${orgId}`, creator.token, { name: `Frontböj ${stamp}`, description: 'Upprätt.' })).json()) as { id: string }).id
    expect((await apiUpload(`/api/exercises/${orgId}/${exerciseId}/media/image`, creator.token, PNG_1X1.slice().buffer as ArrayBuffer)).status).toBe(200)
    workoutId = ((await (await api('POST', `/api/workouts/${orgId}`, creator.token, {
      name: `Underkropp ${stamp}`, est_duration_min: 40,
      rows: [{ exercise_id: exerciseId, superset_group: 'A', prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80, rm_reps: 1 } }] } }],
    })).json()) as { id: string }).id
    expect((await apiUpload(`/api/workouts/${orgId}/${workoutId}/cover`, creator.token, PNG_1X1.slice().buffer as ArrayBuffer)).status).toBe(200)
    programId = ((await (await api('POST', `/api/programs/${orgId}`, creator.token, {
      name: `Vinterblock ${stamp}`, category: 'Skidor',
      days: [{ workout_id: workoutId }, { label: 'Vila' }, { workout_id: workoutId }],
    })).json()) as { id: string }).id
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, creator.token, { visibility: 'public' })).status).toBe(200)
  })
  afterAll(async () => {
    for (const id of created) {
      await purgeOrgMedia(id)
      await purgeOrgCovers(id)
      await deleteOrg(id)
    }
    await Promise.all([creator, follower].map((u) => deleteTestUser(u.id)))
  })

  it('happy path: 201 → private copy with provenance + plan-backed assignment in the personal space', async () => {
    const res = await api('POST', `/api/explore/programs/${programId}/follow`, follower.token)
    expect(res.status).toBe(201)
    const r = (await res.json()) as { org_id: string; program_id: string; assignment_id: string }
    personalOrgId = r.org_id
    created.push(personalOrgId)

    const { data: org } = await admin.from('organizations').select('is_personal, created_by').eq('id', r.org_id).single()
    expect(org).toEqual({ is_personal: true, created_by: follower.id })

    const copy = (await (await api('GET', `/api/programs/${r.org_id}/${r.program_id}`, follower.token)).json()) as {
      name: string; visibility: string; category: string | null; days: Array<{ workout: { name: string } | null; label: string | null }>
    }
    expect(copy.name).toBe(`Vinterblock ${stamp}`)
    expect(copy.visibility).toBe('private')
    expect(copy.category).toBe('Skidor')
    expect(copy.days.length).toBe(3)
    expect(copy.days.filter((d) => d.workout).length).toBe(2)
    expect(copy.days[1]!.label).toBe('Vila')

    const { data: progRow } = await admin.from('programs').select('source_program_id').eq('id', r.program_id).single()
    expect(progRow!.source_program_id).toBe(programId)
    // ONE workout copy referenced by both days (dedupe within the follow)
    const c = await counts(r.org_id)
    expect(c).toEqual({ programs: 1, workouts: 1, exercises: 1 })

    const mine = (await (await api('GET', `/api/assignments/${r.org_id}/mine`, follower.token)).json()) as Array<{ id: string; program_id: string; status: string; plan: { next: unknown } | null }>
    expect(mine.length).toBe(1)
    expect(mine[0]!.program_id).toBe(r.program_id)
    expect(mine[0]!.status).toBe('active')
    expect(mine[0]!.plan?.next).toBeTruthy()
  })

  it('media followed along: copied exercise answers signed URLs from the personal org paths; source untouched', async () => {
    const { data: exCopy } = await admin.from('exercises').select('id, media').eq('org_id', personalOrgId).eq('source_exercise_id', exerciseId).single()
    expect(exCopy).toBeTruthy()
    const media = (exCopy!.media ?? {}) as { image?: { path?: string } }
    expect(media.image?.path ?? '').toContain(`orgs/${personalOrgId}/`)
    const urls = (await (await api('GET', `/api/exercises/${personalOrgId}/${exCopy!.id}/media-urls`, follower.token)).json()) as { image: string | null }
    expect(urls.image).toBeTruthy()
    expect((await listExerciseObjects(orgId, exerciseId)).length).toBe(1)
    const { data: wCopy } = await admin.from('workouts').select('id, cover').eq('org_id', personalOrgId).eq('source_workout_id', workoutId).single()
    expect(((wCopy!.cover ?? {}) as { path?: string }).path ?? '').toContain(`orgs/${personalOrgId}/`)
    expect((await listCoverObjects(personalOrgId, 'workouts', wCopy!.id as string)).length).toBe(1)
  })

  it('re-follow with an OPEN assignment → 409 already_assigned, and nothing new is created', async () => {
    const before = await counts(personalOrgId)
    const res = await api('POST', `/api/explore/programs/${programId}/follow`, follower.token)
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('already_assigned')
    expect(await counts(personalOrgId)).toEqual(before)
  })

  it('re-follow after cancel reuses the existing copy (dedupe) and assigns afresh', async () => {
    const mine = (await (await api('GET', `/api/assignments/${personalOrgId}/mine`, follower.token)).json()) as Array<{ id: string }>
    expect((await api('POST', `/api/assignments/${personalOrgId}/${mine[0]!.id}/cancel`, follower.token)).status).toBe(200)
    const before = await counts(personalOrgId)
    const res = await api('POST', `/api/explore/programs/${programId}/follow`, follower.token)
    expect(res.status).toBe(201)
    const r = (await res.json()) as { program_id: string }
    expect(await counts(personalOrgId)).toEqual(before)
    const again = (await (await api('GET', `/api/assignments/${personalOrgId}/mine`, follower.token)).json()) as Array<{ program_id: string; status: string }>
    expect(again.length).toBe(1)
    expect(again[0]!.program_id).toBe(r.program_id)
  })

  it('the follower owns the copy (may edit it); the creator sees nothing new', async () => {
    const { data: progRow } = await admin.from('programs').select('id').eq('org_id', personalOrgId).eq('source_program_id', programId).is('deleted_at', null).single()
    expect((await api('PATCH', `/api/programs/${personalOrgId}/${progRow!.id}`, follower.token, { name: 'Min variant' })).status).toBe(200)
    expect(await counts(orgId)).toEqual({ programs: 1, workouts: 1, exercises: 1 })
    expect((await api('GET', `/api/organizations/${personalOrgId}`, creator.token)).status).toBe(403)
    expect((await api('GET', `/api/sessions/${personalOrgId}`, creator.token)).status).toBe(403)
  })

  it('unknown / private / unauthenticated', async () => {
    expect((await api('POST', '/api/explore/programs/00000000-0000-0000-0000-000000000000/follow', follower.token)).status).toBe(404)
    const priv = ((await (await api('POST', `/api/programs/${orgId}`, creator.token, { name: `Priv ${stamp}`, days: [{ workout_id: workoutId }] })).json()) as { id: string }).id
    expect((await api('POST', `/api/explore/programs/${priv}/follow`, follower.token)).status).toBe(404)
    expect((await api('POST', `/api/explore/programs/${programId}/follow`, null)).status).toBe(401)
  })
})
