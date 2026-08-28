import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { PNG_1X1 } from '../helpers/media'

/** Cross-org denial (Definition of Done): a full member of org A must get uniform 403/404 on org B. */
describe('cross-org denial', () => {
  let a: TestUser, b: TestUser, orgA: string, orgB: string, exB: string, exA: string, woB: string, woA: string, rowB: string, prB: string, prA: string, dayB: string, asB: string, seB: string, itemB: string
  const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
  beforeAll(async () => {
    ;[a, b] = await Promise.all([createTestUser('xa'), createTestUser('xb')])
    orgA = (await createOrgAs(a, 'Org A')).id
    orgB = (await createOrgAs(b, 'Org B')).id
    exB = ((await (await api('POST', `/api/exercises/${orgB}`, b.token, { name: 'B lift' })).json()) as { id: string }).id
    exA = ((await (await api('POST', `/api/exercises/${orgA}`, a.token, { name: 'A lift' })).json()) as { id: string }).id
    // slice 4 — a workout in each org; B's has one row
    const wb = (await (await api('POST', `/api/workouts/${orgB}`, b.token, { name: 'B pass', rows: [{ exercise_id: exB, prescription: P }] })).json()) as { id: string; rows: Array<{ id: string }> }
    woB = wb.id
    rowB = wb.rows[0].id
    woA = ((await (await api('POST', `/api/workouts/${orgA}`, a.token, { name: 'A pass' })).json()) as { id: string }).id
    // slice 5 — a program in each org; B's has one day
    const pb = (await (await api('POST', `/api/programs/${orgB}`, b.token, { name: 'B program', days: [{ workout_id: woB }] })).json()) as { id: string; days: Array<{ id: string }> }
    prB = pb.id
    dayB = pb.days[0].id
    prA = ((await (await api('POST', `/api/programs/${orgA}`, a.token, { name: 'A program' })).json()) as { id: string }).id
    // slice 6 — B follows B's program
    asB = ((await (await api('POST', `/api/assignments/${orgB}/self`, b.token, { program_id: prB })).json()) as { id: string }).id
    // the plan queue — B's first (only) plan item, copied from the program day at assign time
    itemB = ((await (await api('GET', `/api/assignments/${orgB}/${asB}/plan`, b.token)).json()) as { next: { id: string } }).next.id
    // slice 7 — B has a session in progress, started from B's next plan item
    seB = ((await (await api('POST', `/api/sessions/${orgB}`, b.token, { assignment_id: asB, plan_item_id: itemB })).json()) as { id: string }).id
  })
  afterAll(async () => { await deleteOrg(orgA); await deleteOrg(orgB); await deleteTestUser(a.id); await deleteTestUser(b.id) })

  it('owner of A gets 403 {forbidden} on every B route', async () => {
    const probes: Array<['GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/organizations/${orgB}`],
      ['GET', `/api/organizations/${orgB}/my-role`],
      ['PATCH', `/api/organizations/${orgB}`, { name: 'pwned' }],
      ['GET', `/api/organizations/${orgB}/members`],
      ['PATCH', `/api/organizations/${orgB}/members/${b.id}`, { role: 'athlete' }],
      ['DELETE', `/api/organizations/${orgB}/members/${b.id}`],
      // slice 3 — the exercise library
      ['GET', `/api/exercises/${orgB}`],
      ['POST', `/api/exercises/${orgB}`, { name: 'A plants an exercise in B' }],
      ['GET', `/api/exercises/${orgB}/${exB}`],
      ['PATCH', `/api/exercises/${orgB}/${exB}`, { name: 'pwned' }],
      ['DELETE', `/api/exercises/${orgB}/${exB}`],
      ['GET', `/api/exercises/${orgB}/${exB}/media-urls`],
      ['DELETE', `/api/exercises/${orgB}/${exB}/media/image`],
      // slice 4 — workouts
      ['GET', `/api/workouts/${orgB}`],
      ['POST', `/api/workouts/${orgB}`, { name: 'A plants a workout in B' }],
      ['GET', `/api/workouts/${orgB}/${woB}`],
      ['PATCH', `/api/workouts/${orgB}/${woB}`, { name: 'pwned' }],
      ['PUT', `/api/workouts/${orgB}/${woB}/rows`, { rows: [] }],
      ['DELETE', `/api/workouts/${orgB}/${woB}`],
      ['POST', `/api/workouts/${orgB}/${woB}/duplicate`],
      ['DELETE', `/api/workouts/${orgB}/${woB}/cover`],
      // slice 5 — programs
      ['GET', `/api/programs/${orgB}`],
      ['POST', `/api/programs/${orgB}`, { name: 'A plants a program in B' }],
      ['GET', `/api/programs/${orgB}/${prB}`],
      ['PATCH', `/api/programs/${orgB}/${prB}`, { name: 'pwned' }],
      ['PUT', `/api/programs/${orgB}/${prB}/days`, { days: [] }],
      ['DELETE', `/api/programs/${orgB}/${prB}`],
      ['POST', `/api/programs/${orgB}/${prB}/duplicate`],
      ['DELETE', `/api/programs/${orgB}/${prB}/cover`],
      // slice 6 — assignments
      ['GET', `/api/assignments/${orgB}`],
      ['GET', `/api/assignments/${orgB}/mine`],
      ['POST', `/api/assignments/${orgB}`, { program_id: prB, athlete_user_id: b.id }],
      ['POST', `/api/assignments/${orgB}/self`, { program_id: prB }],
      ['GET', `/api/assignments/${orgB}/${asB}`],
      ['PATCH', `/api/assignments/${orgB}/${asB}`, { notes: 'pwned' }],
      ['POST', `/api/assignments/${orgB}/${asB}/pause`],
      ['POST', `/api/assignments/${orgB}/${asB}/resume`],
      ['POST', `/api/assignments/${orgB}/${asB}/complete`],
      ['POST', `/api/assignments/${orgB}/${asB}/cancel`],
      // the plan queue
      ['GET', `/api/assignments/${orgB}/${asB}/plan`],
      ['POST', `/api/assignments/${orgB}/${asB}/plan/reorder`, { item_ids: [itemB], plan_version: 1 }],
      ['POST', `/api/assignments/${orgB}/${asB}/plan/items`, { workout_id: woB }],
      ['POST', `/api/assignments/${orgB}/${asB}/plan/items/${itemB}/skip`],
      ['POST', `/api/assignments/${orgB}/${asB}/plan/items/${itemB}/done`],
      ['POST', `/api/assignments/${orgB}/${asB}/plan/items/${itemB}/move`, { scheduled_date: '2026-08-26' }],
      ['DELETE', `/api/assignments/${orgB}/${asB}/plan/items/${itemB}`],
      ['GET', `/api/assignments/${orgB}/skipped?athlete_user_id=${b.id}`],
      // slice 7 — sessions
      ['GET', `/api/sessions/${orgB}`],
      ['GET', `/api/sessions/${orgB}/mine`],
      ['POST', `/api/sessions/${orgB}`, { workout_id: woB }],
      ['POST', `/api/sessions/${orgB}`, { assignment_id: asB, plan_item_id: itemB }],
      ['GET', `/api/sessions/${orgB}/${seB}`],
      ['PUT', `/api/sessions/${orgB}/${seB}/rows/0`, { outcome: 'done' }],
      ['POST', `/api/sessions/${orgB}/${seB}/complete`, {}],
      ['POST', `/api/sessions/${orgB}/${seB}/abandon`],
      ['POST', `/api/sessions/${orgB}/${seB}/correct`],
      // slice 7b — favourites
      ['GET', `/api/favorites/${orgB}/mine`],
      ['PUT', `/api/favorites/${orgB}/${woB}`],
      ['DELETE', `/api/favorites/${orgB}/${woB}`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    }
    const up = await apiUpload(`/api/exercises/${orgB}/${exB}/media/image`, a.token, PNG_1X1)
    expect(up.status).toBe(403)
    expect((await apiUpload(`/api/workouts/${orgB}/${woB}/cover`, a.token, PNG_1X1)).status).toBe(403)
    expect((await apiUpload(`/api/programs/${orgB}/${prB}/cover`, a.token, PNG_1X1)).status).toBe(403)
    // B untouched
    expect(((await (await api('GET', `/api/organizations/${orgB}`, b.token)).json()) as { name: string }).name).toBe('Org B')
  })

  it('an owner of A cannot address B\'s member inside A (G3 bind → 404 uniform)', async () => {
    const r1 = await api('PATCH', `/api/organizations/${orgA}/members/${b.id}`, a.token, { role: 'owner' })
    expect(r1.status).toBe(404)
    expect(await r1.json()).toEqual({ error: 'not_found' })
    const r2 = await api('DELETE', `/api/organizations/${orgA}/members/${b.id}`, a.token)
    expect(r2.status).toBe(404)
    // b still owner of B
    expect(((await (await api('GET', `/api/organizations/${orgB}/my-role`, b.token)).json()) as { role: string }).role).toBe('owner')
  })

  it("an owner of A cannot address B's exercise inside A on any verb (G3 bind → 404 uniform)", async () => {
    const probes: Array<['GET' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/exercises/${orgA}/${exB}`],
      ['PATCH', `/api/exercises/${orgA}/${exB}`, { name: 'pwned' }],
      ['DELETE', `/api/exercises/${orgA}/${exB}`],
      ['GET', `/api/exercises/${orgA}/${exB}/media-urls`],
      ['DELETE', `/api/exercises/${orgA}/${exB}/media/image`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    expect((await apiUpload(`/api/exercises/${orgA}/${exB}/media/image`, a.token, PNG_1X1)).status).toBe(404)
    // B's exercise is untouched
    const still = (await (await api('GET', `/api/exercises/${orgB}/${exB}`, b.token)).json()) as { name: string; media: { image: unknown } }
    expect(still.name).toBe('B lift')
    expect(still.media.image).toBeNull()
    // and A's list never contains it
    const listA = (await (await api('GET', `/api/exercises/${orgA}`, a.token)).json()) as Array<{ id: string }>
    expect(listA.find((e) => e.id === exB)).toBeUndefined()
  })

  it("an owner of A cannot address B's workout inside A on any verb (G3 bind → 404), nor plant B's exercise / row id in A's rows (400)", async () => {
    const probes: Array<['GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/workouts/${orgA}/${woB}`],
      ['PATCH', `/api/workouts/${orgA}/${woB}`, { name: 'pwned' }],
      ['PUT', `/api/workouts/${orgA}/${woB}/rows`, { rows: [] }],
      ['DELETE', `/api/workouts/${orgA}/${woB}`],
      ['POST', `/api/workouts/${orgA}/${woB}/duplicate`],
      ['DELETE', `/api/workouts/${orgA}/${woB}/cover`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    expect((await apiUpload(`/api/workouts/${orgA}/${woB}/cover`, a.token, PNG_1X1)).status).toBe(404)
    // B's exercise id inside A's rows → 400 invalid_exercise (create + replace); nothing written
    const plantCreate = await api('POST', `/api/workouts/${orgA}`, a.token, { name: 'Steal', rows: [{ exercise_id: exB, prescription: P }] })
    expect(plantCreate.status).toBe(400)
    expect(await plantCreate.json()).toEqual({ error: 'invalid_exercise' })
    const plantRows = await api('PUT', `/api/workouts/${orgA}/${woA}/rows`, a.token, { rows: [{ exercise_id: exA, prescription: P }, { exercise_id: exB, prescription: P }] })
    expect(plantRows.status).toBe(400)
    expect(await plantRows.json()).toEqual({ error: 'invalid_exercise' })
    // B's ROW id inside A's workout → 400 invalid_row_id; B's row untouched
    const plantRowId = await api('PUT', `/api/workouts/${orgA}/${woA}/rows`, a.token, { rows: [{ id: rowB, exercise_id: exA, prescription: P }] })
    expect(plantRowId.status).toBe(400)
    expect(await plantRowId.json()).toEqual({ error: 'invalid_row_id' })
    const stillB = (await (await api('GET', `/api/workouts/${orgB}/${woB}`, b.token)).json()) as { name: string; rows: Array<{ id: string; exercise_id: string }> }
    expect(stillB.name).toBe('B pass')
    expect(stillB.rows).toEqual([expect.objectContaining({ id: rowB, exercise_id: exB })])
    const stillA = (await (await api('GET', `/api/workouts/${orgA}/${woA}`, a.token)).json()) as { rows: unknown[] }
    expect(stillA.rows).toEqual([])
    const listA = (await (await api('GET', `/api/workouts/${orgA}`, a.token)).json()) as Array<{ id: string }>
    expect(listA.find((w) => w.id === woB)).toBeUndefined()
  })

  it("an owner of A cannot address B's program inside A on any verb (G3 bind → 404), nor plant B's workout / day id in A's days (400)", async () => {
    const probes: Array<['GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/programs/${orgA}/${prB}`],
      ['PATCH', `/api/programs/${orgA}/${prB}`, { name: 'pwned' }],
      ['PUT', `/api/programs/${orgA}/${prB}/days`, { days: [] }],
      ['DELETE', `/api/programs/${orgA}/${prB}`],
      ['POST', `/api/programs/${orgA}/${prB}/duplicate`],
      ['DELETE', `/api/programs/${orgA}/${prB}/cover`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    expect((await apiUpload(`/api/programs/${orgA}/${prB}/cover`, a.token, PNG_1X1)).status).toBe(404)
    // B's workout id inside A's days → 400 invalid_workout (create + replace); nothing written
    const plantCreate = await api('POST', `/api/programs/${orgA}`, a.token, { name: 'Steal', days: [{ workout_id: woB }] })
    expect(plantCreate.status).toBe(400)
    expect(await plantCreate.json()).toEqual({ error: 'invalid_workout' })
    const plantDays = await api('PUT', `/api/programs/${orgA}/${prA}/days`, a.token, { days: [{ workout_id: woA }, { workout_id: woB }] })
    expect(plantDays.status).toBe(400)
    expect(await plantDays.json()).toEqual({ error: 'invalid_workout' })
    // B's DAY id inside A's program → 400 invalid_day_id; B's day untouched
    const plantDayId = await api('PUT', `/api/programs/${orgA}/${prA}/days`, a.token, { days: [{ id: dayB, workout_id: woA }] })
    expect(plantDayId.status).toBe(400)
    expect(await plantDayId.json()).toEqual({ error: 'invalid_day_id' })
    const stillB = (await (await api('GET', `/api/programs/${orgB}/${prB}`, b.token)).json()) as { name: string; days: Array<{ id: string; workout_id: string | null }> }
    expect(stillB.name).toBe('B program')
    expect(stillB.days).toEqual([expect.objectContaining({ id: dayB, workout_id: woB })])
    const stillA = (await (await api('GET', `/api/programs/${orgA}/${prA}`, a.token)).json()) as { days: unknown[] }
    expect(stillA.days).toEqual([])
    const listA = (await (await api('GET', `/api/programs/${orgA}`, a.token)).json()) as Array<{ id: string }>
    expect(listA.find((p) => p.id === prB)).toBeUndefined()
  })

  it("an owner of A cannot address B's assignment inside A on any verb (G3 bind → 404), nor assign B's program / B's user inside A (400)", async () => {
    const probes: Array<['GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/assignments/${orgA}/${asB}`],
      ['PATCH', `/api/assignments/${orgA}/${asB}`, { notes: 'pwned' }],
      ['POST', `/api/assignments/${orgA}/${asB}/pause`],
      ['POST', `/api/assignments/${orgA}/${asB}/complete`],
      ['POST', `/api/assignments/${orgA}/${asB}/cancel`],
      // the plan queue
      ['GET', `/api/assignments/${orgA}/${asB}/plan`],
      ['POST', `/api/assignments/${orgA}/${asB}/plan/reorder`, { item_ids: [itemB], plan_version: 1 }],
      ['POST', `/api/assignments/${orgA}/${asB}/plan/items`, { workout_id: woB }],
      ['POST', `/api/assignments/${orgA}/${asB}/plan/items/${itemB}/skip`],
      ['POST', `/api/assignments/${orgA}/${asB}/plan/items/${itemB}/done`],
      ['POST', `/api/assignments/${orgA}/${asB}/plan/items/${itemB}/move`, { scheduled_date: '2026-08-26' }],
      ['DELETE', `/api/assignments/${orgA}/${asB}/plan/items/${itemB}`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    // B's program planted in A's assign body → 400 invalid_program (bound to A, live)
    const plantProgram = await api('POST', `/api/assignments/${orgA}`, a.token, { program_id: prB, athlete_user_id: a.id })
    expect(plantProgram.status).toBe(400)
    expect(((await plantProgram.json()) as { error: string }).error).toBe('invalid_program')
    const plantSelf = await api('POST', `/api/assignments/${orgA}/self`, a.token, { program_id: prB })
    expect(plantSelf.status).toBe(400)
    // B's user (not a member of A) as athlete → 400 invalid_athlete
    const plantUser = await api('POST', `/api/assignments/${orgA}`, a.token, { program_id: prA, athlete_user_id: b.id })
    expect(plantUser.status).toBe(400)
    expect(((await plantUser.json()) as { error: string }).error).toBe('invalid_athlete')
    // filtering A's list by B's user id / program id yields nothing
    const byUser = (await (await api('GET', `/api/assignments/${orgA}?athlete_user_id=${b.id}`, a.token)).json()) as unknown[]
    expect(byUser).toEqual([])
    const byProgram = (await (await api('GET', `/api/assignments/${orgA}?program_id=${prB}`, a.token)).json()) as unknown[]
    expect(byProgram).toEqual([])
    // B's assignment is untouched
    const still = (await (await api('GET', `/api/assignments/${orgB}/${asB}`, b.token)).json()) as { status: string; notes: string | null }
    expect(still.status).toBe('active')
    expect(still.notes).toBeNull()
  })

  it("an owner of A cannot address B's session inside A on any verb (G3 bind → 404), nor start on B's assignment/workout inside A (404/400)", async () => {
    const probes: Array<['GET' | 'POST' | 'PUT', string, unknown?]> = [
      ['GET', `/api/sessions/${orgA}/${seB}`],
      ['PUT', `/api/sessions/${orgA}/${seB}/rows/0`, { outcome: 'done' }],
      ['POST', `/api/sessions/${orgA}/${seB}/complete`, {}],
      ['POST', `/api/sessions/${orgA}/${seB}/abandon`],
      ['POST', `/api/sessions/${orgA}/${seB}/correct`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    // B's assignment planted in A's start body → 404 (bound to A + owner)
    const plantAssignment = await api('POST', `/api/sessions/${orgA}`, a.token, { assignment_id: asB, plan_item_id: itemB })
    expect(plantAssignment.status).toBe(404)
    expect(await plantAssignment.json()).toEqual({ error: 'not_found' })
    // B's workout planted in A's ad hoc start → 400 invalid_workout
    const plantWorkout = await api('POST', `/api/sessions/${orgA}`, a.token, { workout_id: woB })
    expect(plantWorkout.status).toBe(400)
    expect(((await plantWorkout.json()) as { error: string }).error).toBe('invalid_workout')
    // filtering A's list by B's user / assignment yields nothing
    expect((await (await api('GET', `/api/sessions/${orgA}?athlete_user_id=${b.id}`, a.token)).json()) as unknown[]).toEqual([])
    expect((await (await api('GET', `/api/sessions/${orgA}?assignment_id=${asB}`, a.token)).json()) as unknown[]).toEqual([])
    // B's session is untouched
    const still = (await (await api('GET', `/api/sessions/${orgB}/${seB}`, b.token)).json()) as { status: string; summary: { rows_logged: number } }
    expect(still.status).toBe('in_progress')
    expect(still.summary.rows_logged).toBe(0)
  })

  it("an owner of A cannot star / unstar B's workout inside A (G3 bind → 404 uniform); B's favourites untouched", async () => {
    expect((await api('PUT', `/api/favorites/${orgB}/${woB}`, b.token)).status).toBe(200)
    for (const m of ['PUT', 'DELETE'] as const) {
      const res = await api(m, `/api/favorites/${orgA}/${woB}`, a.token)
      expect(res.status, `${m}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
    // A's own list shows nothing of B's; B still has the star
    expect((await (await api('GET', `/api/favorites/${orgA}/mine`, a.token)).json()) as unknown[]).toEqual([])
    expect(((await (await api('GET', `/api/favorites/${orgB}/mine`, b.token)).json()) as Array<{ workout_id: string }>).map((f) => f.workout_id)).toEqual([woB])
  })

  it('a non-existent org id answers exactly like a foreign one (no existence oracle)', async () => {
    const res = await api('GET', '/api/organizations/00000000-0000-0000-0000-000000000000', a.token)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
  })
})

/** Personal-org isolation (spec 2026-08-28 §1): a foreign user gets the SAME uniform denials on a personal space as on any org, and can never become its member. */
describe('personal org isolation', () => {
  let userA: TestUser, userB: TestUser
  let personalOrgId: string
  beforeAll(async () => {
    ;[userA, userB] = await Promise.all([createTestUser('po-a'), createTestUser('po-b')])
    const res = await api('POST', '/api/user/personal-org', userA.token)
    personalOrgId = ((await res.json()) as { org: { id: string } }).org.id
  })
  afterAll(async () => {
    await deleteOrg(personalOrgId)
    await Promise.all([userA, userB].map((u) => deleteTestUser(u.id)))
  })

  it("a foreign user gets uniform denials on someone else's personal org", async () => {
    expect((await api('GET', `/api/organizations/${personalOrgId}`, userB.token)).status).toBe(403)
    expect((await api('GET', `/api/organizations/${personalOrgId}/my-role`, userB.token)).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${personalOrgId}`, userB.token, { name: 'x' })).status).toBe(403)
    expect((await api('GET', `/api/organizations/${personalOrgId}/members`, userB.token)).status).toBe(403)
    expect((await api('POST', `/api/organizations/${personalOrgId}/join`, userB.token)).status).toBe(403)
    expect((await api('GET', `/api/programs/${personalOrgId}`, userB.token)).status).toBe(403)
    expect((await api('GET', `/api/sessions/${personalOrgId}`, userB.token)).status).toBe(403)
  })
})
