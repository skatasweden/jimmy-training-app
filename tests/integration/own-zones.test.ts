import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const STAMP = crypto.randomUUID().slice(0, 6)
const json = async <T,>(res: Response) => (await res.json()) as T

interface Range { min: number; max: number }
interface ZoneRow { zone: number; bpm: Range | null; watts: Range | null; pace_s_per_km: Range | null; own: { bpm: boolean; watts: boolean; pace_s_per_km: boolean } }
interface Abilities { zones: ZoneRow[] }
interface Guide { zone: number | null; bpm: Range | null; watts: Range | null }
interface Coach { steps: Array<{ position: number; set_number: number; guide: Guide | null }> }
interface Session { id: string; coach: Coach; snapshot: { abilities: Record<string, unknown> | null } }

/**
 * Own zones (Erik 2026-12-17): a range set by hand replaces the worked-out one — in the zone
 * table, in the guide of a workout, frozen in a session started after it — and null / DELETE puts
 * it back. The same engine answers /api/v1 and MCP.
 */
describe('own zones', () => {
  let erik: TestUser, other: TestUser
  let space: string, otherSpace: string
  let run: string, workoutId: string, key: string
  const base = () => `/api/abilities/${space}`
  const zone2 = (a: Abilities) => a.zones.find((z) => z.zone === 2)!

  beforeAll(async () => {
    ;[erik, other] = await Promise.all([createTestUser('oz-erik', 'Erik'), createTestUser('oz-other', 'Other')])
    space = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', erik.token))).org.id
    otherSpace = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', other.token))).org.id
    run = (await json<{ id: string }>(await api('POST', `/api/exercises/${space}`, erik.token, { name: `Zonlöpning ${STAMP}`, load_type: 'time', movement_pattern: 'locomotion' }))).id
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${space}`, erik.token, {
      name: `Zonpass ${STAMP}`, rows: [{ exercise_id: run, prescription: { sets: [{ time_s: 600, load: { kind: 'zone', level: 'easy' } }], rest_s: 0 } }],
    }))).id
    key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${space}`, erik.token, { label: 'zones', scopes: ['read', 'write'] }))).key
    await api('PUT', `${base()}/metrics/max_hr_bpm`, erik.token, { value: 200 })
  })
  afterAll(async () => {
    await deleteOrg(space)
    await deleteOrg(otherSpace)
    await deleteTestUser(erik.id)
    await deleteTestUser(other.id)
  })

  it('before: zone 2 is worked out from the max heart rate (60–70 % of 200) and marked as not own', async () => {
    const a = await json<Abilities>(await api('GET', base(), erik.token))
    expect(zone2(a)).toMatchObject({ bpm: { min: 120, max: 140 }, watts: null, own: { bpm: false, watts: false, pace_s_per_km: false } })
  })

  it('PUT sets own ranges — even one the abilities cannot work out (watts without FTP); other zones stay worked out', async () => {
    const res = await api('PUT', `${base()}/zones/2`, erik.token, { bpm: { min: 135, max: 148 }, watts: { min: 150, max: 190 } })
    expect(res.status).toBe(200)
    const a = await json<Abilities>(res)
    expect(zone2(a)).toMatchObject({ bpm: { min: 135, max: 148 }, watts: { min: 150, max: 190 }, own: { bpm: true, watts: true, pace_s_per_km: false } })
    expect(a.zones.find((z) => z.zone === 3)).toMatchObject({ bpm: { min: 140, max: 160 }, own: { bpm: false } })
  })

  it('the workout guide and a session started now use the own range, and the session freezes it', async () => {
    const w = await json<{ coach: Coach }>(await api('GET', `/api/workouts/${space}/${workoutId}`, erik.token))
    expect(w.coach.steps[0]!.guide).toMatchObject({ zone: 2, bpm: { min: 135, max: 148 }, watts: { min: 150, max: 190 } })
    const s = await json<Session>(await api('POST', `/api/sessions/${space}`, erik.token, { workout_id: workoutId }))
    expect(s.coach.steps[0]!.guide).toMatchObject({ bpm: { min: 135, max: 148 } })
    expect(s.snapshot.abilities).toMatchObject({ own_zones: { 2: { bpm: { min: 135, max: 148 } } } })
    // a later change does not touch the started session
    await api('PUT', `${base()}/zones/2`, erik.token, { bpm: { min: 130, max: 145 } })
    const again = await json<Session>(await api('GET', `/api/sessions/${space}/${s.id}`, erik.token))
    expect(again.coach.steps[0]!.guide).toMatchObject({ bpm: { min: 135, max: 148 } })
    await api('POST', `/api/sessions/${space}/${s.id}/abandon`, erik.token)
  })

  it('bad input is refused and changes nothing', async () => {
    for (const [zone, body] of [
      ['6', { bpm: { min: 100, max: 120 } }],
      ['2', { bpm: { min: 150, max: 140 } }],
      ['2', { bpm: { min: 10, max: 140 } }],
      ['2', { heart: { min: 100, max: 120 } }],
      ['2', {}],
      ['2', { bpm: 140 }],
    ] as const) {
      const res = await api('PUT', `${base()}/zones/${zone}`, erik.token, body)
      expect(res.status).toBe(400)
    }
    expect(zone2(await json<Abilities>(await api('GET', base(), erik.token))).bpm).toEqual({ min: 130, max: 145 })
  })

  it('null puts one measure back; the open API sets and DELETE resets the whole zone', async () => {
    const a = await json<Abilities>(await api('PUT', `${base()}/zones/2`, erik.token, { watts: null }))
    expect(zone2(a)).toMatchObject({ bpm: { min: 130, max: 145 }, watts: null, own: { bpm: true, watts: false } })

    const v1 = await api('PUT', '/api/v1/abilities/zones/4', key, { pace_s_per_km: { min: 240, max: 260 } })
    expect(v1.status).toBe(200)
    const body = await json<{ data: Abilities }>(v1)
    expect(body.data.zones.find((z) => z.zone === 4)).toMatchObject({ pace_s_per_km: { min: 240, max: 260 }, own: { pace_s_per_km: true } })

    const reset = await json<Abilities>(await api('DELETE', `${base()}/zones/2`, erik.token))
    expect(zone2(reset)).toMatchObject({ bpm: { min: 120, max: 140 }, own: { bpm: false, watts: false } })
    expect((await api('DELETE', `${base()}/zones/2`, erik.token)).status).toBe(200)
  })

  it('only your own: another account sees its own worked-out table and cannot write into this space', async () => {
    const theirs = await json<Abilities>(await api('GET', `/api/abilities/${otherSpace}`, other.token))
    expect(theirs.zones.every((z) => !z.own.bpm && !z.own.watts && !z.own.pace_s_per_km)).toBe(true)
    expect((await api('PUT', `${base()}/zones/3`, other.token, { bpm: { min: 100, max: 120 } })).status).toBe(403)
  })
})
