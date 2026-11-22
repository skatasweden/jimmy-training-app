import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, listCoverObjects, purgeOrgCovers, type TestUser } from '../helpers/users'
import { JPEG_STUB, MP4_STUB, PNG_1X1, SVG_TEXT } from '../helpers/media'

/** Exercises live in one shared list — a per-run stamp keeps this file's rows its own. */
const EX = crypto.randomUUID().slice(0, 6)

type Cover = { mime: string; size_bytes: number } | null
interface WorkoutDto { id: string; name: string; cover: Cover; cover_url: string | null; rows: unknown[] }
interface WorkoutSummaryDto { id: string; cover: Cover; cover_url: string | null }
interface ProgramDto { id: string; cover: Cover; cover_url: string | null; days: Array<{ id: string; workout: { cover_url: string | null } | null }> }

const HTTP = /^https?:\/\//

/**
 * Slice 3b — cover images on workouts and programs
 * (spec docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md): ONE image per owner
 * through the shared G8 engine, signed cover_url embedded in every read DTO, duplicate copies.
 */
describe('cover images', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let orgId: string, exId: string, woId: string, prId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('cv-owner', 'Jimmy'), createTestUser('cv-coach', 'Coach'), createTestUser('cv-ath', 'Alva')])
    orgId = (await createOrgAs(owner, `Covers ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, athlete.id, 'athlete')
    exId = ((await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${EX}` })).json()) as { id: string }).id
    woId = ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Benpass', rows: [{ exercise_id: exId, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] } }] })).json()) as { id: string }).id
    prId = ((await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: 'Grund', days: [{ workout_id: woId }] })).json()) as { id: string }).id
  })
  afterAll(async () => {
    await purgeOrgCovers(orgId)
    await deleteOrg(orgId)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('workout: a new workout has cover null / cover_url null in detail and list', async () => {
    const w = (await (await api('GET', `/api/workouts/${orgId}/${woId}`, athlete.token)).json()) as WorkoutDto
    expect(w.cover).toBeNull()
    expect(w.cover_url).toBeNull()
    const list = (await (await api('GET', `/api/workouts/${orgId}`, athlete.token)).json()) as WorkoutSummaryDto[]
    expect(list.find((x) => x.id === woId)).toMatchObject({ cover: null, cover_url: null })
  })

  it('workout: PNG upload (client MIME ignored) → cover + signed cover_url in detail, list and favourites; JPEG replace removes the old object', async () => {
    const up = await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, coach.token, PNG_1X1, { 'Content-Type': 'application/octet-stream' })
    expect(up.status).toBe(200)
    const dto = (await up.json()) as WorkoutDto
    expect(dto.cover).toEqual({ mime: 'image/png', size_bytes: PNG_1X1.byteLength })
    expect(dto.cover_url).toMatch(HTTP)
    // the signed URL serves the bytes; the bare object URL (no signature) does not
    const served = await fetch(dto.cover_url!)
    expect(served.status).toBe(200)
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_1X1)
    expect((await fetch(dto.cover_url!.split('?')[0]!.replace('/object/sign/', '/object/public/'))).ok).toBe(false)
    // list + favourites embed carry it
    const list = (await (await api('GET', `/api/workouts/${orgId}`, athlete.token)).json()) as WorkoutSummaryDto[]
    expect(list.find((x) => x.id === woId)?.cover_url).toMatch(HTTP)
    expect((await api('PUT', `/api/favorites/${orgId}/${woId}`, athlete.token)).status).toBe(200)
    const favs = (await (await api('GET', `/api/favorites/${orgId}/mine`, athlete.token)).json()) as Array<{ workout: WorkoutSummaryDto }>
    expect(favs[0]?.workout.cover_url).toMatch(HTTP)
    // replace: exactly one object, now a jpg
    expect((await listCoverObjects(orgId, 'workouts', woId)).length).toBe(1)
    const rep = await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, JPEG_STUB, { 'Content-Type': 'image/png' })
    expect(rep.status).toBe(200)
    expect(((await rep.json()) as WorkoutDto).cover).toEqual({ mime: 'image/jpeg', size_bytes: JPEG_STUB.byteLength })
    const names = await listCoverObjects(orgId, 'workouts', woId)
    expect(names.length).toBe(1)
    expect(names[0]).toMatch(/\.jpg$/)
  })

  it('workout: refused — video bytes, svg, empty, oversize header; athlete 403; PATCH cannot write cover', async () => {
    for (const [body, ct] of [[MP4_STUB, 'image/png'], [SVG_TEXT, 'image/svg+xml']] as const) {
      const r = await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, body, { 'Content-Type': ct })
      expect(r.status).toBe(415)
      expect(await r.json()).toEqual({ error: 'unsupported_media_type' })
    }
    const empty = await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, new Uint8Array(0))
    expect(empty.status).toBe(400)
    expect(await empty.json()).toEqual({ error: 'empty_body' })
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, PNG_1X1, { 'Content-Length': String(9 * 1024 * 1024) })).status).toBe(413)
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, athlete.token, PNG_1X1)).status).toBe(403)
    expect((await api('DELETE', `/api/workouts/${orgId}/${woId}/cover`, athlete.token)).status).toBe(403)
    const patched = (await (await api('PATCH', `/api/workouts/${orgId}/${woId}`, owner.token, { name: 'Benpass 2', cover: { path: 'evil', mime: 'image/png', size_bytes: 1 } })).json()) as WorkoutDto
    expect(patched.name).toBe('Benpass 2')
    expect(patched.cover?.mime).toBe('image/jpeg') // still the uploaded one
    // a cover on a soft-deleted / unknown id → uniform 404
    expect((await apiUpload(`/api/workouts/${orgId}/00000000-0000-0000-0000-000000000000/cover`, owner.token, PNG_1X1)).status).toBe(404)
  })

  it('workout: DELETE clears the cover and removes the object; idempotent', async () => {
    const del = await api('DELETE', `/api/workouts/${orgId}/${woId}/cover`, coach.token)
    expect(del.status).toBe(200)
    expect(((await del.json()) as WorkoutDto).cover).toBeNull()
    expect((await listCoverObjects(orgId, 'workouts', woId)).length).toBe(0)
    expect((await api('DELETE', `/api/workouts/${orgId}/${woId}/cover`, coach.token)).status).toBe(200)
  })

  it('program: upload → cover_url in detail + list; the day embeds its workout cover_url; assignment + session carry it', async () => {
    // put a workout cover back (the previous test removed it)
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, PNG_1X1)).status).toBe(200)
    const up = await apiUpload(`/api/programs/${orgId}/${prId}/cover`, coach.token, JPEG_STUB)
    expect(up.status).toBe(200)
    const p = (await up.json()) as ProgramDto
    expect(p.cover).toEqual({ mime: 'image/jpeg', size_bytes: JPEG_STUB.byteLength })
    expect(p.cover_url).toMatch(HTTP)
    expect(p.days[0]?.workout?.cover_url).toMatch(HTTP)
    const list = (await (await api('GET', `/api/programs/${orgId}`, athlete.token)).json()) as Array<{ id: string; cover_url: string | null }>
    expect(list.find((x) => x.id === prId)?.cover_url).toMatch(HTTP)
    // assignment (self) → program summary cover_url; one assignment → days embed
    const asg = (await (await api('POST', `/api/assignments/${orgId}/self`, athlete.token, { program_id: prId })).json()) as { id: string; program: { cover_url: string | null } }
    expect(asg.program.cover_url).toMatch(HTTP)
    const one = (await (await api('GET', `/api/assignments/${orgId}/${asg.id}`, athlete.token)).json()) as { days: Array<{ workout: { cover_url: string | null } | null }> }
    expect(one.days[0]?.workout?.cover_url).toMatch(HTTP)
    // session detail → workout_cover_url
    const asgPlan = (await (await api('GET', `/api/assignments/${orgId}/${asg.id}/plan`, athlete.token)).json()) as { next: { id: string } }
    const s = (await (await api('POST', `/api/sessions/${orgId}`, athlete.token, { assignment_id: asg.id, plan_item_id: asgPlan.next.id })).json()) as { id: string }
    const detail = (await (await api('GET', `/api/sessions/${orgId}/${s.id}`, athlete.token)).json()) as { workout_cover_url: string | null }
    expect(detail.workout_cover_url).toMatch(HTTP)
    expect((await api('POST', `/api/sessions/${orgId}/${s.id}/abandon`, athlete.token)).status).toBe(200)
  })

  it('program: refusals + DELETE', async () => {
    expect((await apiUpload(`/api/programs/${orgId}/${prId}/cover`, owner.token, MP4_STUB)).status).toBe(415)
    expect((await apiUpload(`/api/programs/${orgId}/${prId}/cover`, athlete.token, PNG_1X1)).status).toBe(403)
    expect((await api('DELETE', `/api/programs/${orgId}/${prId}/cover`, athlete.token)).status).toBe(403)
    const patched = (await (await api('PATCH', `/api/programs/${orgId}/${prId}`, owner.token, { name: 'Grund 2', cover: null })).json()) as ProgramDto
    expect(patched.cover?.mime).toBe('image/jpeg')
    const del = await api('DELETE', `/api/programs/${orgId}/${prId}/cover`, owner.token)
    expect(del.status).toBe(200)
    expect(((await del.json()) as ProgramDto).cover).toBeNull()
    expect((await listCoverObjects(orgId, 'programs', prId)).length).toBe(0)
  })

  it('duplicate: the copy carries its own cover object (workout + program); the source is untouched', async () => {
    const dupW = (await (await api('POST', `/api/workouts/${orgId}/${woId}/duplicate`, owner.token)).json()) as WorkoutDto
    expect(dupW.cover).toEqual({ mime: 'image/png', size_bytes: PNG_1X1.byteLength })
    expect(dupW.cover_url).toMatch(HTTP)
    expect((await listCoverObjects(orgId, 'workouts', dupW.id)).length).toBe(1)
    expect((await listCoverObjects(orgId, 'workouts', woId)).length).toBe(1)
    expect((await apiUpload(`/api/programs/${orgId}/${prId}/cover`, owner.token, JPEG_STUB)).status).toBe(200)
    const dupP = (await (await api('POST', `/api/programs/${orgId}/${prId}/duplicate`, owner.token)).json()) as ProgramDto
    expect(dupP.cover?.mime).toBe('image/jpeg')
    expect(dupP.cover_url).toMatch(HTTP)
    expect((await listCoverObjects(orgId, 'programs', dupP.id)).length).toBe(1)
    expect((await listCoverObjects(orgId, 'programs', prId)).length).toBe(1)
  })
})
