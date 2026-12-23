import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface One<T> { data: T }
interface Page<T> { data: T[]; pagination: { limit: number; offset: number; has_more: boolean } }
interface ErrorBody { code: string; hint?: string; message?: string; details?: { reason?: string; session_id?: string } }
interface PlanItem { id: string; status: string; workout: { id: string; name: string } | null }
interface Plan { plan_version: number; next: PlanItem | null; upcoming: PlanItem[]; finished: PlanItem[] }
interface Paused { id: string; program_id: string; program_name: string }
interface Assignment { id: string; status: string; program_id: string; plan: Plan | null; plan_version: number; paused_at: string | null; paused_assignments?: Paused[]; open_session_id?: string | null }

const json = async <T,>(res: Response) => (await res.json()) as T
const SETS = { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80 } }], rest_s: 120 }

async function v1(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, key: string, body?: unknown): Promise<Response> {
  const h: Record<string, string> = { Authorization: `Bearer ${key}` }
  if (body !== undefined) h['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
}

async function spaceAndKey(user: TestUser): Promise<{ spaceId: string; key: string }> {
  const { org } = await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', user.token))
  const minted = await json<{ key: string }>(await api('POST', `/api/api-keys/${org.id}`, user.token, { label: 'Claude', scopes: ['read', 'write'] }))
  return { spaceId: org.id, key: minted.key }
}

/**
 * The open API (spec 2026-11-22 §4.3): with ONE key per account, an external AI can do what the
 * app does — build, publish, find, follow, change its own copy, steer the plan, stop following.
 * Two accounts, each in their own space, each acting only through /api/v1 with their key.
 */
describe('/api/v1 — the open API, one account = one space', () => {
  let jimmy: TestUser, erik: TestUser
  let jimmySpace: string, erikSpace: string, jimmyKey: string, erikKey: string
  let exerciseId: string, workoutA: string, workoutB: string, programId: string
  let copyId: string, assignmentId: string
  const stamp = crypto.randomUUID().slice(0, 6)
  const programName = `Friåkaren ${stamp}`

  beforeAll(async () => {
    ;[jimmy, erik] = await Promise.all([createTestUser('open-jimmy', 'Jimmy'), createTestUser('open-erik', 'Erik')])
    ;({ spaceId: jimmySpace, key: jimmyKey } = await spaceAndKey(jimmy))
    ;({ spaceId: erikSpace, key: erikKey } = await spaceAndKey(erik))
  })
  afterAll(async () => {
    await deleteOrg(erikSpace)
    await deleteOrg(jimmySpace)
    await Promise.all([jimmy, erik].map((u) => deleteTestUser(u.id)))
  })

  it('a key acts as its person in their own space (role owner)', async () => {
    const me = await json<One<{ organization: { id: string }; user_id: string; role: string }>>(await v1('GET', '/me', jimmyKey))
    expect(me.data).toMatchObject({ organization: { id: jimmySpace }, user_id: jimmy.id, role: 'owner' })
  })

  it('build: exercise → workouts → program, all with the key', async () => {
    exerciseId = (await json<One<{ id: string }>>(await v1('POST', '/exercises', jimmyKey, { name: `Knäböj ${stamp}`, movement_pattern: 'squat' }))).data.id
    const row = { exercise_id: exerciseId, prescription: SETS }
    workoutA = (await json<One<{ id: string }>>(await v1('POST', '/workouts', jimmyKey, { name: 'Ben A', rows: [row] }))).data.id
    workoutB = (await json<One<{ id: string }>>(await v1('POST', '/workouts', jimmyKey, { name: 'Ben B', rows: [row] }))).data.id
    const res = await v1('POST', '/programs', jimmyKey, { name: programName, category: 'Skidor', schedule_mode: 'sequence', days: [{ workout_id: workoutA }, { workout_id: null, label: 'Vila' }, { workout_id: workoutB }] })
    expect(res.status).toBe(201)
    const program = (await json<One<{ id: string; visibility: string; source_program_id: string | null; category: string }>>(res)).data
    programId = program.id
    expect(program).toMatchObject({ visibility: 'private', source_program_id: null, category: 'Skidor' })
  })

  it('exercises are one shared list: Erik asking for the same name gets Jimmy\'s exercise (200), can use it, cannot change it', async () => {
    const res = await v1('POST', '/exercises', erikKey, { name: `knäböj ${stamp}`, movement_pattern: 'hinge' })
    expect(res.status).toBe(200)
    const same = (await json<One<{ id: string; org_id: string | null; movement_pattern: string }>>(res)).data
    expect(same).toMatchObject({ id: exerciseId, org_id: null, movement_pattern: 'squat' })
    const found = await json<Page<{ id: string }>>(await v1('GET', `/exercises?q=${stamp}`, erikKey))
    expect(found.data.map((e) => e.id)).toEqual([exerciseId])
    const patch = await v1('PATCH', `/exercises/${exerciseId}`, erikKey, { name: 'Mitt namn' })
    expect(patch.status).toBe(403)
    expect((await json<ErrorBody>(patch)).details?.reason).toBe('not_your_exercise')
    const del = await v1('DELETE', `/exercises/${exerciseId}`, jimmyKey) // in use by Jimmy's workouts
    expect(del.status).toBe(409)
    expect((await json<ErrorBody>(del)).details?.reason).toBe('exercise_in_use')
  })

  it('a private program is not under /explore; publishing with PATCH visibility lists it for everybody', async () => {
    const before = await json<Page<{ id: string }>>(await v1('GET', `/explore/programs?q=${encodeURIComponent(programName)}`, erikKey))
    expect(before.data).toEqual([])
    expect((await v1('GET', `/explore/programs/${programId}`, erikKey)).status).toBe(404)

    const pub = await v1('PATCH', `/programs/${programId}`, jimmyKey, { visibility: 'public' })
    expect(pub.status).toBe(200)
    expect((await json<One<{ visibility: string }>>(pub)).data.visibility).toBe('public')

    const after = await json<Page<{ id: string; day_count: number; creator: { org_id: string; name: string } }>>(await v1('GET', `/explore/programs?q=${encodeURIComponent(programName)}`, erikKey))
    expect(after.data).toHaveLength(1)
    expect(after.data[0]).toMatchObject({ id: programId, day_count: 3, creator: { org_id: jimmySpace, name: 'Jimmy' } })
    expect(after.pagination).toEqual({ limit: 50, offset: 0, has_more: false })

    const detail = await json<One<{ name: string; days: Array<{ workout: { name: string; rows: Array<{ exercise: { name: string } }> } | null }> }>>(await v1('GET', `/explore/programs/${programId}`, erikKey))
    expect(detail.data.days.map((d) => d.workout?.name ?? null)).toEqual(['Ben A', null, 'Ben B'])
    expect(detail.data.days[0]!.workout!.rows[0]!.exercise.name).toBe(`Knäböj ${stamp}`)
  })

  it('follow: Erik gets his OWN copy in his space and an assignment with a plan', async () => {
    const res = await v1('POST', `/explore/programs/${programId}/follow`, erikKey)
    expect(res.status).toBe(201)
    const followed = (await json<One<{ program_id: string; assignment_id: string; paused_assignments: Paused[] }>>(res)).data
    expect(followed.paused_assignments).toEqual([]) // nothing was active before
    copyId = followed.program_id
    assignmentId = followed.assignment_id
    expect(copyId).not.toBe(programId)

    const copy = (await json<One<{ org_id: string; visibility: string; source_program_id: string; days: Array<{ workout_id: string | null }> }>>(await v1('GET', `/programs/${copyId}`, erikKey))).data
    expect(copy).toMatchObject({ org_id: erikSpace, visibility: 'private', source_program_id: programId })
    expect(copy.days).toHaveLength(3)
    expect(copy.days[0]!.workout_id).not.toBe(workoutA) // the workouts are copies too

    // following twice is refused, and Jimmy never sees Erik's copy or assignment
    const again = await v1('POST', `/explore/programs/${programId}/follow`, erikKey)
    expect(again.status).toBe(409)
    expect((await v1('GET', `/programs/${copyId}`, jimmyKey)).status).toBe(404)
    expect((await v1('GET', `/assignments/${assignmentId}`, jimmyKey)).status).toBe(404)
  })

  it('change your copy: Erik rewrites a workout of the copy; Jimmy\'s original is untouched', async () => {
    const copy = (await json<One<{ days: Array<{ workout_id: string | null }> }>>(await v1('GET', `/programs/${copyId}`, erikKey))).data
    const myWorkout = copy.days[0]!.workout_id!
    const w = (await json<One<{ rows: Array<{ id: string; exercise_id: string }> }>>(await v1('GET', `/workouts/${myWorkout}`, erikKey))).data
    const lighter = { sets: [{ reps: 8, load: { kind: 'percent_rm', value: 60 } }, { reps: 8, load: { kind: 'percent_rm', value: 60 } }] }
    const put = await v1('PUT', `/workouts/${myWorkout}/rows`, erikKey, { rows: [{ id: w.rows[0]!.id, exercise_id: w.rows[0]!.exercise_id, prescription: lighter }] })
    expect(put.status).toBe(200)
    expect((await json<One<{ rows: Array<{ prescription: { sets: unknown[] } }> }>>(put)).data.rows[0]!.prescription.sets).toHaveLength(2)
    const original = (await json<One<{ rows: Array<{ prescription: { sets: unknown[] } }> }>>(await v1('GET', `/workouts/${workoutA}`, jimmyKey))).data
    expect(original.rows[0]!.prescription.sets).toHaveLength(1)
    // …and Erik cannot touch Jimmy's original
    expect((await v1('PATCH', `/workouts/${workoutA}`, erikKey, { name: 'pwned' })).status).toBe(404)
  })

  it('the plan: read it, skip the next item, add a workout, mark done, reorder, remove', async () => {
    const plan = (await json<One<Plan>>(await v1('GET', `/assignments/${assignmentId}/plan`, erikKey))).data
    expect(plan.next?.workout?.name).toBe('Ben A')
    expect(plan.upcoming).toHaveLength(2)

    const skipped = await json<One<Assignment>>(await v1('POST', `/assignments/${assignmentId}/plan/items/${plan.next!.id}/skip`, erikKey, { reason: 'Förkyld' }))
    expect(skipped.data.plan!.next!.workout).toBeNull() // the rest day is next now

    const done = await json<One<Assignment>>(await v1('POST', `/assignments/${assignmentId}/plan/items/${skipped.data.plan!.next!.id}/done`, erikKey))
    expect(done.data.plan!.next!.workout!.name).toBe('Ben B')

    // add one of Erik's own workouts last, then move it first, then remove it again
    const extra = (await json<One<{ id: string }>>(await v1('POST', '/workouts', erikKey, { name: 'Extra', rows: [] }))).data.id
    const added = await v1('POST', `/assignments/${assignmentId}/plan/items`, erikKey, { workout_id: extra })
    expect(added.status).toBe(201)
    const a = (await json<One<Assignment>>(added)).data
    const planned = [a.plan!.next!, ...a.plan!.upcoming]
    expect(planned.map((i) => i.workout?.name)).toEqual(['Ben B', 'Extra'])

    const reordered = await v1('POST', `/assignments/${assignmentId}/plan/reorder`, erikKey, { item_ids: [planned[1]!.id, planned[0]!.id], plan_version: a.plan_version })
    expect(reordered.status).toBe(200)
    expect((await json<One<Assignment>>(reordered)).data.plan!.next!.workout!.name).toBe('Extra')
    const stale = await v1('POST', `/assignments/${assignmentId}/plan/reorder`, erikKey, { item_ids: [planned[0]!.id, planned[1]!.id], plan_version: a.plan_version })
    expect(stale.status).toBe(409)

    const removed = await v1('DELETE', `/assignments/${assignmentId}/plan/items/${planned[1]!.id}`, erikKey)
    expect(removed.status).toBe(200)
    expect((await json<One<Assignment>>(removed)).data.plan!.next!.workout!.name).toBe('Ben B')

    const bad = await v1('POST', `/assignments/${assignmentId}/plan/items`, erikKey, { workout_id: workoutA }) // Jimmy's workout, not in Erik's space
    expect(bad.status).toBe(400)
    expect((await json<ErrorBody>(bad)).details?.reason).toBe('invalid_workout')
  })

  it('favourites and duplicate', async () => {
    const copy = (await json<One<{ days: Array<{ workout_id: string | null }> }>>(await v1('GET', `/programs/${copyId}`, erikKey))).data
    const w = copy.days[0]!.workout_id!
    expect((await json<One<{ favorite: boolean }>>(await v1('PUT', `/favorites/${w}`, erikKey))).data.favorite).toBe(true)
    const favs = await json<Page<{ workout_id: string; workout: { name: string } }>>(await v1('GET', '/favorites', erikKey))
    expect(favs.data.map((f) => f.workout_id)).toEqual([w])
    expect((await json<One<{ favorite: boolean }>>(await v1('DELETE', `/favorites/${w}`, erikKey))).data.favorite).toBe(false)
    expect((await json<Page<unknown>>(await v1('GET', '/favorites', erikKey))).data).toEqual([])
    expect((await v1('PUT', `/favorites/${workoutA}`, erikKey)).status).toBe(404) // not in Erik's space

    const dupW = await v1('POST', `/workouts/${w}/duplicate`, erikKey)
    expect(dupW.status).toBe(201)
    expect((await json<One<{ id: string }>>(dupW)).data.id).not.toBe(w)
    const dupP = await v1('POST', `/programs/${copyId}/duplicate`, erikKey)
    expect(dupP.status).toBe(201)
    expect((await json<One<{ id: string; visibility: string }>>(dupP)).data).toMatchObject({ visibility: 'private' })
  })

  it('favourite programs (1.17.0): keep a public program without following it; somebody else\'s private one is 404', async () => {
    const mark = async (method: 'PUT' | 'DELETE', id: string, key: string) => v1(method, `/favorites/programs/${id}`, key)
    const list = async () => (await json<Page<{ program_id: string; own: boolean; program: { id: string; name: string } }>>(await v1('GET', '/favorites/programs', erikKey))).data
    for (let i = 0; i < 2; i++) {
      const put = await mark('PUT', programId, erikKey)
      expect(put.status).toBe(200)
      expect((await json<One<unknown>>(put)).data).toEqual({ program_id: programId, favorite: true })
    }
    expect((await mark('PUT', copyId, erikKey)).status).toBe(200) // his own private copy
    expect((await mark('PUT', copyId, jimmyKey)).status).toBe(404) // not Jimmy's, and not public
    const rows = await list()
    expect(rows.map((f) => [f.program_id, f.own]).sort()).toEqual([[programId, false], [copyId, true]].sort())
    expect(rows.find((f) => f.program_id === programId)!.program).toMatchObject({ id: programId, name: programName })
    const one = await json<Page<unknown>>(await v1('GET', '/favorites/programs?limit=1', erikKey))
    expect(one.data).toHaveLength(1)
    expect(one.pagination.has_more).toBe(true)
    for (const id of [programId, copyId, copyId]) expect((await json<One<unknown>>(await mark('DELETE', id, erikKey))).data).toEqual({ program_id: id, favorite: false })
    expect(await list()).toEqual([])
  })

  it('one program at a time (1.17.0): beginning or resuming one pauses the active one, and the answer says which', async () => {
    const w = (await json<One<{ days: Array<{ workout_id: string | null }> }>>(await v1('GET', `/programs/${copyId}`, erikKey))).data.days[0]!.workout_id!
    const other = (await json<One<{ id: string }>>(await v1('POST', '/programs', erikKey, { name: `Annat ${stamp}`, schedule_mode: 'sequence', days: [{ workout_id: w }] }))).data.id
    const begun = await v1('POST', '/assignments', erikKey, { program_id: other, athlete_user_id: erik.id })
    expect(begun.status).toBe(201)
    const b = (await json<One<Assignment>>(begun)).data
    expect(b).toMatchObject({ status: 'active', paused_at: null, paused_assignments: [{ id: assignmentId, program_id: copyId }] })
    const first = (await json<One<Assignment>>(await v1('GET', `/assignments/${assignmentId}`, erikKey))).data
    expect(first.status).toBe('paused')
    expect(first.paused_at).not.toBeNull()

    // the paused one is still followed: assigning it again is refused, and the hint says how to go on
    const again = await v1('POST', '/assignments', erikKey, { program_id: copyId, athlete_user_id: erik.id })
    expect(again.status).toBe(409)
    const err = await json<ErrorBody>(again)
    expect(err.details?.reason).toBe('already_assigned')
    expect(err.hint).toContain('/resume')

    const back = (await json<One<Assignment>>(await v1('POST', `/assignments/${assignmentId}/resume`, erikKey))).data
    expect(back).toMatchObject({ status: 'active', paused_at: null, paused_assignments: [{ id: b.id, program_id: other }] })
    expect((await json<One<Assignment>>(await v1('GET', `/assignments/${b.id}`, erikKey))).data.status).toBe('paused')
    expect((await json<One<Assignment>>(await v1('POST', `/assignments/${b.id}/cancel`, erikKey))).data.open_session_id).toBeNull()
  })

  it('a session started over, thrown away and brought back (1.17.0)', async () => {
    type S = { id: string; status: string; logs: unknown[]; assignment_id: string | null; plan_item_id: string | null }
    const plan = (await json<One<Assignment>>(await v1('GET', `/assignments/${assignmentId}`, erikKey))).data.plan!
    const item = [plan.next, ...plan.upcoming].find((i) => i?.workout)!
    const old = (await json<One<S>>(await v1('POST', '/sessions/start', erikKey, { assignment_id: assignmentId, plan_item_id: item.id }))).data
    expect((await v1('PUT', `/sessions/${old.id}/rows/0/sets/1`, erikKey, { reps: 5, weight_kg: 60 })).status).toBe(200)

    const restarted = await v1('POST', `/sessions/${old.id}/restart`, erikKey)
    expect(restarted.status).toBe(201)
    const fresh = (await json<One<S>>(restarted)).data
    expect(fresh).toMatchObject({ status: 'in_progress', logs: [], assignment_id: assignmentId, plan_item_id: item.id })
    expect(fresh.id).not.toBe(old.id)
    expect((await v1('POST', `/sessions/${old.id}/restart`, erikKey)).status).toBe(404)
    expect((await v1('POST', `/sessions/${fresh.id}/restart`, jimmyKey)).status).toBe(404) // somebody else's

    // stopping the program leaves the open session, and says which one it is
    expect((await json<One<Assignment>>(await v1('POST', `/assignments/${assignmentId}/pause`, erikKey))).data.open_session_id).toBeUndefined()
    await v1('POST', `/assignments/${assignmentId}/resume`, erikKey)

    // an unfinished session comes back in progress, but only when no other session is open
    expect((await v1('POST', `/sessions/${fresh.id}/discard`, erikKey)).status).toBe(200)
    const open = (await json<One<S>>(await v1('POST', '/sessions/start', erikKey, { workout_id: item.workout!.id }))).data
    const blocked = await v1('POST', `/sessions/${fresh.id}/restore`, erikKey)
    expect(blocked.status).toBe(409)
    expect((await json<ErrorBody>(blocked)).details).toMatchObject({ reason: 'session_in_progress', session_id: open.id })
    await v1('POST', `/sessions/${open.id}/discard`, erikKey)
    const restored = await v1('POST', `/sessions/${fresh.id}/restore`, erikKey)
    expect(restored.status).toBe(200)
    expect((await json<One<S>>(restored)).data).toMatchObject({ id: fresh.id, status: 'in_progress' })
  })

  it('stop following: cancel the assignment — the copy stays in the space and can be followed again', async () => {
    const res = await v1('POST', `/assignments/${assignmentId}/cancel`, erikKey)
    expect(res.status).toBe(200)
    const stopped = (await json<One<Assignment>>(res)).data
    expect(stopped.status).toBe('cancelled')
    // the session from the test above is still open: it is named, not thrown away
    expect(stopped.open_session_id).toEqual(expect.any(String))
    expect((await json<One<{ status: string }>>(await v1('GET', `/sessions/${stopped.open_session_id}`, erikKey))).data.status).toBe('in_progress')
    expect((await v1('GET', `/programs/${copyId}`, erikKey)).status).toBe(200)
    // following your own program (the copy) = a normal assignment for yourself
    const again = await v1('POST', '/assignments', erikKey, { program_id: copyId, athlete_user_id: erik.id })
    expect(again.status).toBe(201)
  })

  it('the prompt and the OpenAPI document describe the open API', async () => {
    const text = await (await v1('GET', '/prompt', erikKey)).text()
    for (const needle of ['One account = one space', '/explore/programs', '/follow', '/plan/items', 'visibility', erikSpace]) expect(text).toContain(needle)
    const doc = await json<{ info: { version: string }; paths: Record<string, Record<string, { parameters?: Array<{ name: string; in: string }> }>> }>(await v1('GET', '/openapi.json', erikKey))
    expect(doc.info.version).toBe('1.17.0')
    for (const p of ['/explore/programs', '/explore/programs/{id}/follow', '/assignments/{id}/plan', '/assignments/{id}/plan/items/{itemId}/skip', '/favorites/{id}', '/programs/{id}/duplicate']) expect(doc.paths[p], p).toBeDefined()
    const skip = doc.paths['/assignments/{id}/plan/items/{itemId}/skip']!.post!
    expect(skip.parameters!.filter((x) => x.in === 'path').map((x) => x.name)).toEqual(['id', 'itemId'])
  })
})
