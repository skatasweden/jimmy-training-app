import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

type Tr = Record<string, { name: string; description?: string }>
type Workout = { id: string; name: string; translations: Tr }
type Program = { id: string; name: string; translations: Tr; days: Array<{ id: string; label: string | null; translations: Tr; workout: { id: string; translations: Tr } | null }> }
type Names = { workouts: Record<string, Record<string, string>>; programs: Record<string, Record<string, string>>; days: Record<string, Record<string, string>> }
const json = async <T>(r: Response) => (await r.json()) as T

/**
 * What a person writes, in every language (2026-12-16): a workout's, a program's and a day's
 * name in other languages — written in the editor (create / PATCH / PUT days), read back on the
 * object, in the space's name list, on the public page, and carried along when someone follows.
 */
describe('content translations', () => {
  let creator: TestUser, follower: TestUser
  let orgId: string, exId: string, workoutId: string, programId: string
  let followerSpace: string, followerProgram: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[creator, follower] = await Promise.all([createTestUser('ct-creator'), createTestUser('ct-follower')])
    orgId = (await createOrgAs(creator, `CT ${stamp}`)).id
    created.push(orgId)
    exId = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, creator.token, { name: `Boxhopp ${stamp}`, load_type: 'bodyweight' }))).id
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([creator, follower].map((u) => deleteTestUser(u.id)))
  })

  it('a workout carries its name in other languages (create, PATCH)', async () => {
    const res = await api('POST', `/api/workouts/${orgId}`, creator.token, {
      name: 'Ben & explosivitet', translations: { fi: { name: 'Jalat ja räjähtävyys' } },
      rows: [{ exercise_id: exId, prescription: { sets: [{ reps: 5, load: { kind: 'bodyweight' } }] } }],
    })
    expect(res.status).toBe(201)
    const w = await json<Workout>(res)
    workoutId = w.id
    expect(w.translations).toEqual({ fi: { name: 'Jalat ja räjähtävyys' } })
    const patched = await json<Workout>(await api('PATCH', `/api/workouts/${orgId}/${workoutId}`, creator.token, { translations: { fi: { name: 'Jalat ja räjähtävyys' }, en: { name: 'Legs & power', description: 'Jumps' } } }))
    expect(patched.translations.en).toEqual({ name: 'Legs & power', description: 'Jumps' })
    expect((await api('PATCH', `/api/workouts/${orgId}/${workoutId}`, creator.token, { translations: { sv: { name: 'x' } } })).status).toBe(400)
  })

  it('a program and its days carry translations; the space name list has them all', async () => {
    const res = await api('POST', `/api/programs/${orgId}`, creator.token, {
      name: 'Friåkaren', translations: { fi: { name: 'Vapaalaskija', description: 'Laskettelijan voima' } },
      days: [{ workout_id: workoutId, label: 'Dag 1 — Ben', translations: { fi: { name: 'Päivä 1 — Jalat' } } }],
    })
    expect(res.status).toBe(201)
    const p = await json<Program>(res)
    programId = p.id
    expect(p.translations.fi?.name).toBe('Vapaalaskija')
    expect(p.days[0]!.translations).toEqual({ fi: { name: 'Päivä 1 — Jalat' } })
    expect(p.days[0]!.workout!.translations.fi?.name).toBe('Jalat ja räjähtävyys')

    const names = await json<Names>(await api('GET', `/api/names/${orgId}`, creator.token))
    expect(names.workouts[workoutId]).toEqual({ sv: 'Ben & explosivitet', fi: 'Jalat ja räjähtävyys', en: 'Legs & power' })
    expect(names.programs[programId]).toEqual({ sv: 'Friåkaren', fi: 'Vapaalaskija' })
    expect(names.days[p.days[0]!.id]).toEqual({ sv: 'Dag 1 — Ben', fi: 'Päivä 1 — Jalat' })
    expect((await api('GET', `/api/names/${orgId}`, follower.token)).status).toBe(403)
  })

  it('the public page and a follower\'s copy keep every language', async () => {
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, creator.token, { visibility: 'public' })).status).toBe(200)
    const pub = await json<{ translations: Tr; days: Array<{ translations: Tr; workout: { translations: Tr; rows: Array<{ exercise: { id: string } }> } }> }>(
      await api('GET', `/api/explore/programs/${programId}`, follower.token))
    expect(pub.translations.fi?.name).toBe('Vapaalaskija')
    expect(pub.days[0]!.translations.fi?.name).toBe('Päivä 1 — Jalat')
    expect(pub.days[0]!.workout.translations.en?.name).toBe('Legs & power')
    expect(pub.days[0]!.workout.rows[0]!.exercise.id).toBe(exId)

    const f = await json<{ org_id: string; program_id: string }>(await api('POST', `/api/explore/programs/${programId}/follow`, follower.token))
    created.push(f.org_id)
    followerSpace = f.org_id
    followerProgram = f.program_id
    const copy = await json<Program>(await api('GET', `/api/programs/${f.org_id}/${f.program_id}`, follower.token))
    expect(copy.translations.fi?.name).toBe('Vapaalaskija')
    expect(copy.days[0]!.translations.fi?.name).toBe('Päivä 1 — Jalat')
    expect(copy.days[0]!.workout!.translations.fi?.name).toBe('Jalat ja räjähtävyys')
  })
  it('a session post carries the workout\'s and the program\'s translations (readers may see another space)', async () => {
    const plan = await json<Array<{ id: string; program_id: string }>>(await api('GET', `/api/assignments/${followerSpace}/mine`, follower.token))
    const a = plan.find((x) => x.program_id === followerProgram)!
    const next = (await json<{ next: { id: string } }>(await api('GET', `/api/assignments/${followerSpace}/${a.id}/plan`, follower.token))).next
    const startRes = await api('POST', `/api/sessions/${followerSpace}`, follower.token, { assignment_id: a.id, plan_item_id: next.id })
    expect(startRes.status).toBe(201)
    const started = await json<{ id: string }>(startRes)
    expect((await api('PUT', `/api/sessions/${followerSpace}/${started.id}/rows/0/sets/1`, follower.token, {})).status).toBe(200)
    expect((await api('POST', `/api/sessions/${followerSpace}/${started.id}/complete`, follower.token, { share: true })).status).toBe(200)
    const posts = await json<{ posts: Array<{ session_id: string | null; workout: { translations: Tr } | null; program: { translations: Tr } | null }> }>(
      await api('GET', `/api/social/people/${follower.id}/posts`, follower.token))
    const post = posts.posts.find((p) => p.session_id === started.id)!
    expect(post.workout!.translations.fi?.name).toBe('Jalat ja räjähtävyys')
    expect(post.program!.translations.fi?.name).toBe('Vapaalaskija')
  })
})
