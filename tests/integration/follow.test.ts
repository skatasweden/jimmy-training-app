import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, listCoverObjects, listExerciseObjects, purgeExerciseMedia, purgeOrgCovers, type TestUser } from '../helpers/users'
import { PNG_1X1 } from '../helpers/media'

/** Follow = your own copy of the program + workouts in your space + self-assign, ONE transaction (spec 2026-08-28 §2.4). Exercises are shared, never copied (spec 2026-11-22 §4.4). */
describe('follow a public program', () => {
  let creator: TestUser, follower: TestUser
  let orgId: string
  let personalOrgId: string
  let exerciseId: string, workoutId: string, programId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  async function counts(org: string) {
    const [p, w] = await Promise.all([
      admin.from('programs').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
      admin.from('workouts').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
    ])
    return { programs: p.count ?? 0, workouts: w.count ?? 0 }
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
    await purgeExerciseMedia([exerciseId])
    for (const id of created) {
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
    expect(c).toEqual({ programs: 1, workouts: 1 })

    const mine = (await (await api('GET', `/api/assignments/${r.org_id}/mine`, follower.token)).json()) as Array<{ id: string; program_id: string; status: string; plan: { next: unknown } | null }>
    expect(mine.length).toBe(1)
    expect(mine[0]!.program_id).toBe(r.program_id)
    expect(mine[0]!.status).toBe('active')
    expect(mine[0]!.plan?.next).toBeTruthy()
  })

  it('exercises are shared, not copied: the copy\'s rows point at the SAME exercise (media and all); the workout cover is copied', async () => {
    const { data: wCopy } = await admin.from('workouts').select('id, cover').eq('org_id', personalOrgId).eq('source_workout_id', workoutId).single()
    const { data: rows } = await admin.from('workout_exercises').select('exercise_id').eq('workout_id', wCopy!.id)
    expect((rows ?? []).map((x) => x.exercise_id)).toEqual([exerciseId])
    const { count } = await admin.from('exercises').select('id', { count: 'exact', head: true }).eq('source_exercise_id', exerciseId)
    expect(count).toBe(0)
    const urls = (await (await api('GET', `/api/exercises/${personalOrgId}/${exerciseId}/media-urls`, follower.token)).json()) as { image: string | null }
    expect(urls.image).toBeTruthy()
    expect((await listExerciseObjects(exerciseId)).length).toBe(1)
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

  it('one program at a time: following another one pauses the first and names it', async () => {
    const other = ((await (await api('POST', `/api/programs/${orgId}`, creator.token, { name: `Annat ${stamp}`, days: [{ workout_id: workoutId }] })).json()) as { id: string }).id
    expect((await api('PATCH', `/api/programs/${orgId}/${other}`, creator.token, { visibility: 'public' })).status).toBe(200)
    const mine = async () => (await (await api('GET', `/api/assignments/${personalOrgId}/mine`, follower.token)).json()) as Array<{ id: string; program_id: string; status: string }>
    const [first] = await mine()
    const res = await api('POST', `/api/explore/programs/${other}/follow`, follower.token)
    expect(res.status).toBe(201)
    const r = (await res.json()) as { assignment_id: string; paused_assignments: unknown }
    expect(r.paused_assignments).toEqual([{ id: first.id, program_id: first.program_id, program_name: `Vinterblock ${stamp}` }])
    expect(Object.fromEntries((await mine()).map((a) => [a.id, a.status]))).toEqual({ [first.id]: 'paused', [r.assignment_id]: 'active' })
    // following the one that is paused is refused (the app resumes it) and pauses nothing
    expect((await api('POST', `/api/explore/programs/${programId}/follow`, follower.token)).status).toBe(409)
    expect((await mine()).find((a) => a.id === r.assignment_id)?.status).toBe('active')
    expect((await api('POST', `/api/assignments/${personalOrgId}/${r.assignment_id}/cancel`, follower.token)).status).toBe(200)
    // nothing active left: nothing is paused
    expect((await api('POST', `/api/assignments/${personalOrgId}/${first.id}/cancel`, follower.token)).status).toBe(200)
    const again = (await (await api('POST', `/api/explore/programs/${other}/follow`, follower.token)).json()) as { assignment_id: string; paused_assignments: unknown }
    expect(again.paused_assignments).toEqual([])
    expect((await api('POST', `/api/assignments/${personalOrgId}/${again.assignment_id}/cancel`, follower.token)).status).toBe(200)
    expect((await api('DELETE', `/api/programs/${orgId}/${other}`, creator.token)).status).toBe(204)
  })

  it('?date= is today, not the start: a weekly program whose Monday has passed starts next Monday, by the days of the copy that is followed', async () => {
    const weekly = ((await (await api('POST', `/api/programs/${orgId}`, creator.token, {
      name: `Vecka ${stamp}`, schedule_mode: 'weekly', length_weeks: 2, days: [{ workout_id: workoutId, week_number: 1, weekday: 1 }, { workout_id: workoutId, week_number: 1, weekday: 5 }],
    })).json()) as { id: string }).id
    expect((await api('PATCH', `/api/programs/${orgId}/${weekly}`, creator.token, { visibility: 'public' })).status).toBe(200)
    const follow = async (date: string) => {
      const r = (await (await api('POST', `/api/explore/programs/${weekly}/follow?date=${date}`, follower.token)).json()) as { program_id: string; assignment_id: string }
      const a = (await (await api('GET', `/api/assignments/${personalOrgId}/${r.assignment_id}?date=${date}`, follower.token)).json()) as { start_date: string; plan: { phase: string; next: { scheduled_date: string } } }
      expect((await api('POST', `/api/assignments/${personalOrgId}/${r.assignment_id}/cancel`, follower.token)).status).toBe(200)
      return { ...a, program_id: r.program_id }
    }
    const friday = await follow('2026-12-25')
    expect(friday).toMatchObject({ start_date: '2026-12-28', plan: { phase: 'upcoming', next: { scheduled_date: '2026-12-28' } } })
    expect((await follow('2026-12-21')).start_date).toBe('2026-12-21')
    // the follower took Monday out of their copy: that copy is followed again, and Friday is not late
    expect((await api('PUT', `/api/programs/${personalOrgId}/${friday.program_id}/days`, follower.token, { days: [{ workout_id: null, label: 'Vila', week_number: 1, weekday: 1 }, { label: 'Vila', week_number: 1, weekday: 5 }] })).status).toBe(200)
    expect((await follow('2026-12-25')).start_date).toBe('2026-12-25')
    expect((await api('DELETE', `/api/programs/${orgId}/${weekly}`, creator.token)).status).toBe(204)
  })

  it('the follower owns the copy (may edit it); the creator sees nothing new', async () => {
    const { data: progRow } = await admin.from('programs').select('id').eq('org_id', personalOrgId).eq('source_program_id', programId).is('deleted_at', null).single()
    expect((await api('PATCH', `/api/programs/${personalOrgId}/${progRow!.id}`, follower.token, { name: 'Min variant' })).status).toBe(200)
    expect(await counts(orgId)).toEqual({ programs: 1, workouts: 1 })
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
