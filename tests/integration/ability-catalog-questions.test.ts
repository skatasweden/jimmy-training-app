import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const json = async <T>(r: Response) => (await r.json()) as T
type Entry = { key: string; storage: string; sided: boolean; is_standard: boolean; texts: Record<string, { name: string; instructions: string }>; current: { value: number | null; left: number | null; right: number | null; measured_on: string | null; retest_due_on: string | null } | null; own: boolean }
type Question = { kind: string; exercise: { id: string; name: string }; planned: { weight_kg: number } | null; estimate_kg: number; current_kg: number | null; suggested_kg: number; options: string[]; streak: number }
type Abilities = { exercises: Array<{ exercise: { id: string }; entered: { one_rm_kg: number } | null; in_use_one_rm_kg: number | null; suggestion: { reason: string } | null }> }

/**
 * The ability catalog, tests, test mode and the questions after a session (the owner's list
 * 2026-12-16 §2–5): every ability described once; a test is recorded on its own with sides and
 * history; a test session never counts; an ability never changes without the person's yes.
 */
describe('ability catalog, tests and the questions after a session', () => {
  let user: TestUser, other: TestUser
  let orgId: string, otherOrg: string, squatId: string, workoutId: string, key: string
  const stamp = crypto.randomUUID().slice(0, 6)

  /** One session of the workout with both sets logged at `kg` × 5, completed. */
  const session = async (kg: number, opts: { test?: boolean } = {}) => {
    const s = await json<{ id: string }>(await api('POST', `/api/sessions/${orgId}`, user.token, { workout_id: workoutId }))
    for (const n of [1, 2]) expect((await api('PUT', `/api/sessions/${orgId}/${s.id}/rows/0/sets/${n}`, user.token, { reps: 5, weight_kg: kg })).status).toBe(200)
    if (opts.test) expect((await api('PATCH', `/api/sessions/${orgId}/${s.id}`, user.token, { is_test: true })).status).toBe(200)
    expect((await api('POST', `/api/sessions/${orgId}/${s.id}/complete`, user.token, {})).status).toBe(200)
    return s.id
  }
  const questions = async (sid: string) => (await json<{ questions: Question[] }>(await api('GET', `/api/abilities/${orgId}/sessions/${sid}/questions`, user.token))).questions
  const squat = async () => (await json<Abilities>(await api('GET', `/api/abilities/${orgId}`, user.token))).exercises.find((e) => e.exercise.id === squatId)

  beforeAll(async () => {
    ;[user, other] = await Promise.all([createTestUser('abq'), createTestUser('abq-other')])
    orgId = (await createOrgAs(user, `ABQ ${stamp}`)).id
    otherOrg = (await createOrgAs(other, `ABQ2 ${stamp}`)).id
    squatId = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, user.token, { name: `Knäböj abq ${stamp}`, load_type: 'weight' }))).id
    workoutId = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, user.token, {
      name: 'Ben', rows: [{ exercise_id: squatId, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }, { reps: 5, load: { kind: 'kg', value: 100 } }] } }],
    }))).id
    key = (await json<{ key: string }>(await api('POST', `/api/api-keys/${orgId}`, user.token, { label: 'abq', scopes: ['read', 'write'] }))).key
  })
  afterAll(async () => {
    for (const id of [orgId, otherOrg]) await deleteOrg(id)
    await Promise.all([user, other].map((u) => deleteTestUser(u.id)))
  })

  it('the catalog describes every ability in sv/en/fi; never measured = null, not zero', async () => {
    const { abilities } = await json<{ abilities: Entry[] }>(await api('GET', `/api/abilities/${orgId}/catalog`, user.token))
    const standard = abilities.filter((a) => a.is_standard)
    expect(standard.length).toBeGreaterThanOrEqual(7)
    for (const a of abilities.filter((x) => x.key.indexOf('own_') !== 0)) for (const l of ['sv', 'en', 'fi']) expect(a.texts[l]?.name, `${a.key} ${l}`).toBeTruthy()
    expect(abilities.find((a) => a.key === 'vertical_jump_cm')!.current).toBeNull()
    expect(abilities.find((a) => a.key === 'knee_to_wall_cm')!.sided).toBe(true)
  })

  it('records a test with sides, refuses a value out of range, and keeps the history', async () => {
    const jump = await api('POST', `/api/abilities/${orgId}/tests`, user.token, { ability: 'vertical_jump_cm', value: 42.4, tested_on: '2026-12-01' })
    expect(jump.status).toBe(201)
    const j = await json<{ results: Array<{ id: string }>; entry: Entry }>(jump)
    expect(j.entry.current).toMatchObject({ value: 42, measured_on: '2026-12-01', retest_due_on: '2027-02-09' })

    const knee = await json<{ entry: Entry }>(await api('POST', `/api/abilities/${orgId}/tests`, user.token, { ability: 'knee_to_wall_cm', left: 9, right: 12 }))
    expect(knee.entry.current).toMatchObject({ left: 9, right: 12, value: null })

    const bad = await api('POST', `/api/abilities/${orgId}/tests`, user.token, { ability: 'vertical_jump_cm', value: 900 })
    expect(bad.status).toBe(400)
    expect((await json<{ message: string }>(bad)).message).toMatch(/outside/)
    expect((await api('POST', `/api/abilities/${orgId}/tests`, user.token, { ability: 'knee_to_wall_cm', value: 10 })).status).toBe(400)
    expect((await api('POST', `/api/abilities/${orgId}/tests`, user.token, { ability: 'nope' })).status).toBe(404)

    // delete + restore
    const id = j.results[0]!.id
    expect((await api('DELETE', `/api/abilities/${orgId}/tests/${id}`, user.token)).status).toBe(200)
    let list = await json<{ results: unknown[] }>(await api('GET', `/api/abilities/${orgId}/tests?ability=vertical_jump_cm`, user.token))
    expect(list.results).toHaveLength(0)
    expect((await api('POST', `/api/abilities/${orgId}/tests/${id}/restore`, user.token)).status).toBe(200)
    list = await json<{ results: unknown[] }>(await api('GET', `/api/abilities/${orgId}/tests?ability=vertical_jump_cm`, user.token))
    expect(list.results).toHaveLength(1)
    // somebody else cannot touch it
    expect((await api('DELETE', `/api/abilities/${otherOrg}/tests/${id}`, other.token)).status).toBe(404)
  })

  it('a test of an ability stored as one value sets that value (max HR)', async () => {
    expect((await api('POST', `/api/abilities/${orgId}/tests`, user.token, { ability: 'max_hr_bpm', value: 191 })).status).toBe(201)
    const a = await json<{ metrics: Record<string, { value: number } | null> }>(await api('GET', `/api/abilities/${orgId}`, user.token))
    expect(a.metrics.max_hr_bpm?.value).toBe(191)
  })

  it('an own test is private to its maker', async () => {
    const own = await json<Entry>(await api('POST', `/api/abilities/${orgId}/tests/own`, user.token, { name: 'Pucklar på 30 s', category: 'coordination', unit: 'st', better: 'higher', min: 0, max: 100 }))
    expect(own.own).toBe(true)
    const mine = await json<{ abilities: Entry[] }>(await api('GET', `/api/abilities/${orgId}/catalog`, user.token))
    const theirs = await json<{ abilities: Entry[] }>(await api('GET', `/api/abilities/${otherOrg}/catalog`, other.token))
    expect(mine.abilities.some((a) => a.key === own.key)).toBe(true)
    expect(theirs.abilities.some((a) => a.key === own.key)).toBe(false)
  })

  it('a first max is asked for, never used by itself; the answer saves it and the question is gone', async () => {
    const sid = await session(100)
    const before = await squat()
    expect(before?.in_use_one_rm_kg).toBeNull()
    expect(before?.suggestion?.reason).toBe('no_max_yet')
    const [q] = await questions(sid)
    expect(q).toMatchObject({ kind: 'first_max', estimate_kg: 116.5, current_kg: null })
    const ans = await api('POST', `/api/abilities/${orgId}/sessions/${sid}/questions/${squatId}`, user.token, { answer: 'update', value: 115 })
    expect(ans.status).toBe(200)
    expect((await squat())?.in_use_one_rm_kg).toBe(115)
    expect(await questions(sid)).toEqual([])
    expect((await api('POST', `/api/abilities/${orgId}/sessions/${sid}/questions/${squatId}`, user.token, { answer: 'keep' })).status).toBe(409)
  })

  it('far above the max: asked at once; "keep" changes nothing', async () => {
    const sid = await session(130)
    const [q] = await questions(sid)
    expect(q).toMatchObject({ kind: 'over', current_kg: 115 })
    expect(q!.options[0]).toBe('update')
    expect((await api('POST', `/api/abilities/${orgId}/sessions/${sid}/questions/${squatId}`, user.token, { answer: 'bogus' })).status).toBe(400)
    expect((await api('POST', `/api/abilities/${orgId}/sessions/${sid}/questions/${squatId}`, user.token, { answer: 'keep' })).status).toBe(200)
    expect((await squat())?.in_use_one_rm_kg).toBe(115)
  })

  it('skip: always allowed, closes the question and changes nothing', async () => {
    const sid = await session(132)
    const [q] = await questions(sid)
    expect(q!.options).not.toContain('skip')
    expect((await api('POST', `/api/abilities/${orgId}/sessions/${sid}/questions/${squatId}`, user.token, { answer: 'skip' })).status).toBe(200)
    expect(await questions(sid)).toEqual([])
    expect((await squat())?.in_use_one_rm_kg).toBe(115)
  })

  it('a test session raises no question and is marked as a test', async () => {
    const sid = await session(140, { test: true })
    expect(await questions(sid)).toEqual([])
    const s = await json<{ is_test: boolean }>(await api('GET', `/api/sessions/${orgId}/${sid}`, user.token))
    expect(s.is_test).toBe(true)
    expect((await api('PATCH', `/api/sessions/${orgId}/${sid}`, user.token, { is_test: 'yes' })).status).toBe(400)
  })

  it('under the plan: "a heavy day" first, no "lower" the first time; pain never changes the max', async () => {
    const sid = await session(80)
    const [q] = await questions(sid)
    expect(q).toMatchObject({ kind: 'under', streak: 1 })
    expect(q!.options[0]).toBe('heavy_day')
    expect(q!.options).not.toContain('lower')
    const r = await json<{ advice: string | null }>(await api('POST', `/api/abilities/${orgId}/sessions/${sid}/questions/${squatId}`, user.token, { answer: 'pain' }))
    expect(r.advice).toBe('see_care')
    expect((await squat())?.in_use_one_rm_kg).toBe(115)
  })

  describe('compared with the right plan', () => {
    const kg = (value: number, women?: number) => ({ reps: 5, load: { kind: 'kg', value }, ...(women ? { women: { kg: women } } : {}) })
    const exercise = async (name: string, max: number | null) => {
      const id = (await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, user.token, { name: `${name} abq ${stamp}`, load_type: 'weight' }))).id
      if (max !== null) expect((await api('PUT', `/api/abilities/${orgId}/exercises/${id}`, user.token, { one_rm_kg: max })).status).toBe(200)
      return id
    }
    /** A session of one row: `kilos` logged × 5 in order; before set `swap.at` the exercise is swapped. */
    const train = async (exerciseId: string, sets: unknown[], kilos: number[], swap?: { at: number; to: string }) => {
      const w = await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, user.token, { name: 'Ett pass', rows: [{ exercise_id: exerciseId, prescription: { sets } }] }))
      const s = await json<{ id: string }>(await api('POST', `/api/sessions/${orgId}`, user.token, { workout_id: w.id }))
      for (const [i, weight_kg] of kilos.entries()) {
        if (swap?.at === i + 1) expect((await api('PUT', `/api/sessions/${orgId}/${s.id}/rows/0/exercise`, user.token, { exercise_id: swap.to })).status).toBe(200)
        expect((await api('PUT', `/api/sessions/${orgId}/${s.id}/rows/0/sets/${i + 1}`, user.token, { reps: 5, weight_kg })).status).toBe(200)
      }
      expect((await api('POST', `/api/sessions/${orgId}/${s.id}/complete`, user.token, {})).status).toBe(200)
      return s.id
    }

    it('a pair: the women\'s number done as written is no question; clearly under it is compared with that number', async () => {
      const clean = await exercise('Frivändning', 60)
      const pair = [kg(60, 42.5), kg(60, 42.5)]
      expect(await questions(await train(clean, pair, [42.5, 42.5]))).toEqual([])
      expect(await questions(await train(clean, pair, [60, 60]))).toMatchObject([{ kind: 'over' }]) // 60 × 5 against a max of 60
      expect(await questions(await train(clean, pair, [35, 35]))).toMatchObject([{ kind: 'under', planned: { weight_kg: 42.5 } }])
    })

    it('a swapped exercise is never compared with the plan of the one it replaced; a set done before the swap keeps its plan', async () => {
      const [back, goblet, front] = [await exercise('Baksquat', 125), await exercise('Goblet', 40), await exercise('Frontsquat', null)]
      expect(await questions(await train(back, [kg(100), kg(100)], [32, 32], { at: 1, to: goblet }))).toEqual([])
      // set 1 in the back squat, clearly under its 100 kg; set 2 in the goblet squat
      const mixed = await questions(await train(back, [kg(100), kg(100)], [80, 32], { at: 2, to: goblet }))
      expect(mixed).toMatchObject([{ kind: 'under', exercise: { id: back }, planned: { weight_kg: 100 } }])
      // a question about the swapped-in exercise has its name, and no plan
      const [q] = await questions(await train(back, [kg(100)], [60], { at: 1, to: front }))
      expect(q).toMatchObject({ kind: 'first_max', exercise: { id: front, name: `Frontsquat abq ${stamp}` }, planned: null })
    })

    it('"lighter start" lowers the kilos and says so — until a max is saved after it', async () => {
      const press = await exercise('Militärpress', 110)
      const sid = await train(press, [kg(100)], [80])
      const [q] = await questions(sid)
      expect(q).toMatchObject({ kind: 'under' })
      expect(q!.options).toContain('lighter_start') // never trained before = a long break
      const w = await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, user.token, { name: 'Procent', rows: [{ exercise_id: press, prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80 } }] } }] }))
      const guide = async () => (await json<{ coach: { steps: Array<{ guide: { kg: number; from: unknown } | null }> } }>(await api('GET', `/api/workouts/${orgId}/${w.id}`, user.token))).coach.steps[0]!.guide
      expect(await guide()).toMatchObject({ kg: 87.5, from: { one_rm_kg: { value: 110, source: 'entered' } } })
      expect((await api('POST', `/api/abilities/${orgId}/sessions/${sid}/questions/${press}`, user.token, { answer: 'lighter_start' })).status).toBe(200)
      expect(await guide()).toMatchObject({ kg: 80, from: { one_rm_kg: { value: 100, source: 'entered', lighter_start: true } } }) // 110 × 0.9 = 99 → 100
      // the same number saved again is a max the person stands by now: the lighter start is over
      expect((await api('PUT', `/api/abilities/${orgId}/exercises/${press}`, user.token, { one_rm_kg: 110 })).status).toBe(200)
      const after = await guide()
      expect(after?.kg).toBe(87.5)
      expect(after?.from).toEqual({ one_rm_kg: { value: 110, source: 'entered' } })
    })
  })

  it('the check at the set: 900 kg is asked about once, and kept when confirmed', async () => {
    const s = await json<{ id: string }>(await api('POST', `/api/sessions/${orgId}`, user.token, { workout_id: workoutId }))
    const path = `/api/sessions/${orgId}/${s.id}/rows/0/sets/1`
    const refused = await api('PUT', path, user.token, { reps: 5, weight_kg: 900 })
    expect(refused.status).toBe(409)
    expect((await json<{ error: string }>(refused)).error).toBe('weight_unlikely')
    expect((await api('PUT', path, user.token, { reps: 5, weight_kg: 105 })).status).toBe(200)
    expect((await api('PUT', path, user.token, { reps: 5, weight_kg: 900, confirmed: true })).status).toBe(200)
    await api('POST', `/api/sessions/${orgId}/${s.id}/abandon`, user.token)
  })

  it('the open API reads the catalog, records a test and lists the questions', async () => {
    const h = { Authorization: `Bearer ${key}` }
    const base = 'http://localhost/api/v1'
    const { SELF } = await import('cloudflare:test')
    const cat = await SELF.fetch(`${base}/abilities/catalog`, { headers: h })
    expect(cat.status).toBe(200)
    expect((await json<{ data: { abilities: Entry[] } }>(cat)).data.abilities.length).toBeGreaterThan(10)
    const rec = await SELF.fetch(`${base}/abilities/tests`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ ability: 'standing_long_jump_cm', value: 240 }) })
    expect(rec.status).toBe(201)
    const q = await SELF.fetch(`${base}/abilities/questions`, { headers: h })
    expect(q.status).toBe(200)
  })
})
