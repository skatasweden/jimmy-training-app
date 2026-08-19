import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const json = async <T,>(res: Response) => (await res.json()) as T

interface ExportBody {
  exported_at: string
  profile: { id: string }
  memberships: Array<{ org_id: string; role: string; org_name: string | null }>
  events: Array<{ event_type: string }>
  assignments: Array<{ id: string; org_id: string; org_name: string | null; program_id: string; program_name: string | null; status: string; athlete_user_id?: unknown }>
  sessions: Array<{ id: string; org_id: string; org_name: string | null; status: string; deleted_at: string | null; prescription_snapshot: unknown }>
  set_logs: Array<{ id: string; session_id: string; outcome: string; reps: number | null }>
  favorites: Array<{ org_id: string; org_name: string | null; workout_id: string; workout_name: string | null; created_at: string }>
}

/**
 * JT-F007 — the GDPR export carries EVERY athlete-owned table: assignments, sessions (incl. the
 * soft-deleted ones — they are still the person's data), set logs and favourites, with org /
 * program / workout names resolved. Another member's rows never leak in.
 */
describe('GDPR export completeness (JT-F007)', () => {
  let owner: TestUser, alva: TestUser, bo: TestUser, orgId: string
  let workoutId: string, programId: string, dayId: string, assignmentId: string, sessionId: string, correctedId: string
  beforeAll(async () => {
    ;[owner, alva, bo] = await Promise.all([createTestUser('gdpr-own'), createTestUser('gdpr-alva', 'Alva'), createTestUser('gdpr-bo', 'Bo')])
    orgId = (await createOrgAs(owner, 'GDPR Org')).id
    await addMember(orgId, alva.id, 'athlete')
    await addMember(orgId, bo.id, 'athlete')
    const ex = await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, owner.token, { name: 'GDPR squat' }))
    const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'GDPR pass', rows: [{ exercise_id: ex.id, prescription: P }] }))).id
    const p = await json<{ id: string; days: Array<{ id: string }> }>(await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'GDPR program', days: [{ workout_id: workoutId }, { workout_id: workoutId }] }))
    programId = p.id
    dayId = p.days[0].id
    // Alva: follows the program, completes a pass with one logged row, corrects it (the source becomes soft-deleted), stars the pass
    assignmentId = (await json<{ id: string }>(await api('POST', `/api/assignments/${orgId}/self`, alva.token, { program_id: programId }))).id
    sessionId = (await json<{ id: string }>(await api('POST', `/api/sessions/${orgId}`, alva.token, { assignment_id: assignmentId, program_day_id: dayId }))).id
    expect((await api('PUT', `/api/sessions/${orgId}/${sessionId}/rows/0`, alva.token, { outcome: 'adjusted', sets: [{ reps: 4, weight_kg: 82.5 }], adjustment_note: 'tungt' })).status).toBe(200)
    expect((await api('POST', `/api/sessions/${orgId}/${sessionId}/complete`, alva.token, { rpe_session: 8, athlete_notes: 'bra pass' })).status).toBe(200)
    correctedId = (await json<{ id: string }>(await api('POST', `/api/sessions/${orgId}/${sessionId}/correct`, alva.token))).id
    expect((await api('POST', `/api/sessions/${orgId}/${correctedId}/complete`, alva.token, {})).status).toBe(200)
    expect((await api('PUT', `/api/favorites/${orgId}/${workoutId}`, alva.token)).status).toBe(200)
    // Bo: his own rows must never appear in Alva's export
    await api('POST', `/api/assignments/${orgId}/self`, bo.token, { program_id: programId })
    const boSession = (await json<{ id: string }>(await api('POST', `/api/sessions/${orgId}`, bo.token, { workout_id: workoutId }))).id
    await api('PUT', `/api/sessions/${orgId}/${boSession}/rows/0`, bo.token, { outcome: 'done' })
    await api('PUT', `/api/favorites/${orgId}/${workoutId}`, bo.token)
  })
  afterAll(async () => { await deleteOrg(orgId); await Promise.all([owner, alva, bo].map((u) => deleteTestUser(u.id))) })

  it('exports assignments, sessions (incl. soft-deleted), set logs and favourites — own rows only, names resolved, counts logged', async () => {
    const res = await api('GET', '/api/user/gdpr-export', alva.token)
    expect(res.status).toBe(200)
    const body = await json<ExportBody>(res)
    expect(body.profile.id).toBe(alva.id)
    expect(body.memberships.map((m) => m.org_name)).toEqual(['GDPR Org'])

    expect(body.assignments).toHaveLength(1)
    expect(body.assignments[0]).toMatchObject({ id: assignmentId, org_id: orgId, org_name: 'GDPR Org', program_id: programId, program_name: 'GDPR program', status: 'active' })

    const ids = body.sessions.map((s) => s.id).sort()
    expect(ids).toEqual([sessionId, correctedId].sort())
    const source = body.sessions.find((s) => s.id === sessionId)!
    expect(source.deleted_at).not.toBeNull() // superseded by the correction, still the person's data
    expect(source.org_name).toBe('GDPR Org')
    expect(source.prescription_snapshot).toBeTruthy()

    expect(body.set_logs.length).toBe(2) // one adjusted log per session (the correction copied it)
    expect(body.set_logs.every((l) => [sessionId, correctedId].includes(l.session_id))).toBe(true)
    expect(body.set_logs.map((l) => l.reps)).toEqual([4, 4])

    expect(body.favorites).toHaveLength(1)
    expect(body.favorites[0]).toMatchObject({ org_id: orgId, org_name: 'GDPR Org', workout_id: workoutId, workout_name: 'GDPR pass' })

    // the export event carries the counts
    const ev = await admin.from('user_events').select('details').eq('user_id', alva.id).eq('event_type', 'gdpr_data_exported').order('occurred_at', { ascending: false }).limit(1).maybeSingle()
    expect(ev.data?.details).toMatchObject({ assignments_count: 1, sessions_count: 2, set_logs_count: 2, favorites_count: 1 })
  })

  it('a member with no training data gets empty arrays, never someone else\'s rows', async () => {
    const body = await json<ExportBody>(await api('GET', '/api/user/gdpr-export', owner.token))
    expect(body.assignments).toEqual([])
    expect(body.sessions).toEqual([])
    expect(body.set_logs).toEqual([])
    expect(body.favorites).toEqual([])
  })
})
